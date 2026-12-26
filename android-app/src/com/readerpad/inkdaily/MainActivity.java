package com.readerpad.inkdaily;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

public class MainActivity extends Activity {

    private static final String PREFS_NAME = "readerpad_prefs";
    private static final String KEY_LAST_URL = "last_good_url";
    private static final String KEY_OFFICE_URL = "office_host_url";
    private static final String KEY_HOME_URL = "home_host_url";
    private static final String KEY_CUSTOM_URL = "custom_host_url";
    private static final String OFFLINE_ASSET_URL = "file:///android_asset/offline.html";

    private WebView webView;
    private SharedPreferences prefs;
    private ExecutorService probeExecutor;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private BroadcastReceiver batteryReceiver;

    private volatile boolean showingOffline = false;
    private volatile boolean probing = false;
    private volatile boolean isCharging = false;
    private volatile String activeHostUrl = "";
    private volatile String lastProbeLogsJson = "[]";
    private volatile String lastErrorMessage = "";

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        probeExecutor = Executors.newCachedThreadPool();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.WHITE);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setTextZoom(100);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUserAgentString(settings.getUserAgentString() + " ReaderPadApp/2.0");

        webView.addJavascriptInterface(new NativeBridge(), "ReaderPadNative");
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null && url.startsWith(OFFLINE_ASSET_URL)) {
                    showingOffline = true;
                    pushOfflineStateToPage();
                } else {
                    showingOffline = false;
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    String failingUrl = request.getUrl() != null ? request.getUrl().toString() : "";
                    if (!failingUrl.startsWith("file://")) {
                        lastErrorMessage = "无法加载 " + failingUrl + " (" + error.getDescription() + ")";
                        showOfflinePage();
                    }
                }
            }
        });

        setContentView(webView);
        applyImmersiveMode();
        registerBatteryReceiver();
        registerNetworkCallback();
        probeAndLoad(false);
    }

    private void registerBatteryReceiver() {
        batteryReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                updateChargingWakeLock(intent);
            }
        };
        IntentFilter filter = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
        Intent sticky = registerReceiver(batteryReceiver, filter);
        updateChargingWakeLock(sticky);
    }

    private void updateChargingWakeLock(Intent batteryIntent) {
        if (batteryIntent == null) return;
        int plugged = batteryIntent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
        int status = batteryIntent.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        boolean chargingNow = (plugged != 0)
                || (status == BatteryManager.BATTERY_STATUS_CHARGING)
                || (status == BatteryManager.BATTERY_STATUS_FULL && plugged != 0);
        isCharging = chargingNow;

        runOnUiThread(() -> {
            if (chargingNow) {
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                    setShowWhenLocked(true);
                } else {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
                }
            } else {
                getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                    setShowWhenLocked(false);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
                }
            }
        });
    }

    private void registerNetworkCallback() {
        try {
            connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (connectivityManager == null) return;
            NetworkRequest req = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    runOnUiThread(() -> {
                        if (showingOffline) {
                            probeAndLoad(true);
                        } else {
                            // 切换公司/家里 Wi-Fi 时自动检测是否需要切主机并唤醒同步
                            probeAndLoad(false);
                        }
                    });
                }
            };
            connectivityManager.registerNetworkCallback(req, networkCallback);
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyImmersiveMode();
        Intent sticky = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        updateChargingWakeLock(sticky);
        if (showingOffline && !probing) {
            probeAndLoad(true);
        } else if (!showingOffline && webView != null) {
            webView.evaluateJavascript("window.__readerPadWakeSync && window.__readerPadWakeSync(false);", null);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyImmersiveMode();
        }
    }

    private void applyImmersiveMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                controller.setSystemBarsBehavior(
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                );
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
            );
        }
    }

    private List<String> buildCandidateHosts() {
        Set<String> set = new LinkedHashSet<>();
        addIfValid(set, prefs.getString(KEY_LAST_URL, ""));
        addIfValid(set, prefs.getString(KEY_OFFICE_URL, ""));
        addIfValid(set, prefs.getString(KEY_HOME_URL, ""));
        addIfValid(set, prefs.getString(KEY_CUSTOM_URL, ""));
        for (String h : BuildHosts.DEFAULT_HOSTS) {
            addIfValid(set, h);
        }
        return new ArrayList<>(set);
    }

    private void addIfValid(Set<String> set, String raw) {
        if (raw == null) return;
        String clean = raw.trim().replaceAll("/+$", "");
        if (clean.startsWith("http://") || clean.startsWith("https://")) {
            set.add(clean);
        }
    }

    private static class ProbeResult {
        final String base;
        final boolean ok;
        final long ms;

        ProbeResult(String base, boolean ok, long ms) {
            this.base = base;
            this.ok = ok;
            this.ms = ms;
        }
    }

    private void probeAndLoad(final boolean forceReload) {
        if (probing) return;
        probing = true;
        final List<String> candidates = buildCandidateHosts();

        probeExecutor.execute(() -> {
            JSONArray logs = new JSONArray();
            String winner = null;
            try {
                List<Future<ProbeResult>> futures = new ArrayList<>();
                for (final String base : candidates) {
                    futures.add(probeExecutor.submit((Callable<ProbeResult>) () -> {
                        long t0 = System.currentTimeMillis();
                        String body = checkHealth(base);
                        long ms = System.currentTimeMillis() - t0;
                        return new ProbeResult(base, body != null, ms);
                    }));
                }

                for (Future<ProbeResult> f : futures) {
                    try {
                        ProbeResult r = f.get();
                        if (r.ok) {
                            logs.put("[OK " + r.ms + "ms] " + r.base);
                            if (winner == null) winner = r.base;
                        } else {
                            logs.put("[不可达 " + r.ms + "ms] " + r.base);
                        }
                    } catch (Exception ignored) {
                    }
                }
            } finally {
                lastProbeLogsJson = logs.toString();
                probing = false;
            }

            final String target = winner;
            runOnUiThread(() -> {
                if (target != null) {
                    lastErrorMessage = "";
                    prefs.edit().putString(KEY_LAST_URL, target).apply();
                    boolean hostChanged = !target.equals(activeHostUrl);
                    activeHostUrl = target;
                    if (showingOffline || forceReload || hostChanged) {
                        showingOffline = false;
                        webView.loadUrl(target + "/");
                    } else {
                        webView.evaluateJavascript("window.__readerPadWakeSync && window.__readerPadWakeSync(true);", null);
                    }
                } else if (showingOffline || activeHostUrl.isEmpty()) {
                    showOfflinePage();
                }
            });
        });
    }

    private String checkHealth(String baseUrl) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(baseUrl + "/api/health");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(1800);
            conn.setReadTimeout(1800);
            conn.setUseCaches(false);
            int code = conn.getResponseCode();
            if (code == 200) {
                BufferedReader br = new BufferedReader(
                        new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) {
                    sb.append(line);
                }
                br.close();
                String body = sb.toString();
                if (body.contains("\"ok\":true") || body.contains("\"ok\": true")) {
                    return body;
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
        return null;
    }

    private void showOfflinePage() {
        showingOffline = true;
        webView.loadUrl(OFFLINE_ASSET_URL);
    }

    private void pushOfflineStateToPage() {
        try {
            JSONObject payload = new JSONObject();
            payload.put("officeUrl", prefs.getString(KEY_OFFICE_URL, BuildHosts.OFFICE_URL));
            payload.put("homeUrl", prefs.getString(KEY_HOME_URL, BuildHosts.HOME_URL));
            payload.put("lastUrl", prefs.getString(KEY_LAST_URL, ""));
            payload.put("error", lastErrorMessage);
            payload.put("logs", new JSONArray(lastProbeLogsJson));
            String js = "window.__setProbeState && window.__setProbeState(" + payload.toString() + ");";
            webView.evaluateJavascript(js, null);
        } catch (Exception ignored) {
        }
    }

    private void dispatchJsKey(String keyName) {
        String js = "window.dispatchEvent(new KeyboardEvent('keydown', { key: '" + keyName + "' }));";
        webView.evaluateJavascript(js, null);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_PAGE_DOWN || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) {
            if (!showingOffline) {
                dispatchJsKey("PageDown");
                return true;
            }
        } else if (keyCode == KeyEvent.KEYCODE_PAGE_UP || keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
            if (!showingOffline) {
                dispatchJsKey("PageUp");
                return true;
            }
        } else if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (!showingOffline) {
                String checkJs =
                        "(function(){" +
                        "var r=document.getElementById('reader-overlay');" +
                        "if(r && !r.classList.contains('hidden')){r.classList.add('hidden');return true;}" +
                        "var h=document.getElementById('hosts-overlay');" +
                        "if(h && !h.classList.contains('hidden')){h.classList.add('hidden');return true;}" +
                        "return false;})()";
                webView.evaluateJavascript(checkJs, value -> {
                    if (!"true".equals(value)) {
                        if (webView.canGoBack()) {
                            webView.goBack();
                        } else {
                            finish();
                        }
                    }
                });
                return true;
            }
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        if (batteryReceiver != null) {
            try {
                unregisterReceiver(batteryReceiver);
            } catch (Exception ignored) {
            }
        }
        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
            }
        }
        if (probeExecutor != null) {
            probeExecutor.shutdownNow();
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    private class NativeBridge {
        @JavascriptInterface
        public void retry() {
            runOnUiThread(() -> {
                if (!probing) {
                    probeAndLoad(true);
                }
            });
        }

        @JavascriptInterface
        public void saveHost(String url) {
            if (url == null) return;
            String clean = url.trim().replaceAll("/+$", "");
            if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
                return;
            }
            prefs.edit().putString(KEY_CUSTOM_URL, clean).putString(KEY_LAST_URL, clean).apply();
            runOnUiThread(() -> {
                if (!probing) {
                    probeAndLoad(true);
                }
            });
        }

        @JavascriptInterface
        public void saveHosts(String officeUrl, String homeUrl) {
            SharedPreferences.Editor ed = prefs.edit();
            if (officeUrl != null) {
                String c = officeUrl.trim().replaceAll("/+$", "");
                if (c.isEmpty() || c.startsWith("http://") || c.startsWith("https://")) {
                    ed.putString(KEY_OFFICE_URL, c);
                }
            }
            if (homeUrl != null) {
                String c = homeUrl.trim().replaceAll("/+$", "");
                if (c.isEmpty() || c.startsWith("http://") || c.startsWith("https://")) {
                    ed.putString(KEY_HOME_URL, c);
                }
            }
            ed.apply();
            runOnUiThread(() -> {
                if (!probing) {
                    probeAndLoad(true);
                }
            });
        }

        @JavascriptInterface
        public boolean isCharging() {
            return isCharging;
        }

        @JavascriptInterface
        public void exitFullscreen() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowInsetsController c = getWindow().getInsetsController();
                    if (c != null) {
                        c.show(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    }
                }
            });
        }
    }
}
