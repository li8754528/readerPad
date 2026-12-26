import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { ReaderPadStore, FEEDBACK_RATINGS, todayLocalDate } from './lib/db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'config.json');
const CONFIG_EXAMPLE_PATH = path.join(__dirname, 'config.example.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const APK_PATH = path.join(__dirname, 'ReaderPad-InkDaily.apk');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const WEATHER_CODE_MAP = {
  0: { label: '晴朗', icon: 'sun' },
  1: { label: '大部晴朗', icon: 'sun' },
  2: { label: '局部多云', icon: 'partly' },
  3: { label: '阴天', icon: 'cloud' },
  45: { label: '有雾', icon: 'fog' },
  48: { label: '冻雾', icon: 'fog' },
  51: { label: '毛毛雨', icon: 'rain' },
  53: { label: '小雨', icon: 'rain' },
  55: { label: '细雨', icon: 'rain' },
  61: { label: '小雨', icon: 'rain' },
  63: { label: '中雨', icon: 'rain' },
  65: { label: '大雨', icon: 'rain' },
  71: { label: '小雪', icon: 'snow' },
  73: { label: '中雪', icon: 'snow' },
  75: { label: '大雪', icon: 'snow' },
  80: { label: '阵雨', icon: 'rain' },
  81: { label: '强阵雨', icon: 'rain' },
  95: { label: '雷阵雨', icon: 'storm' }
};

let cache = {
  weather: null,
  weatherAt: 0
};

const startedAt = Date.now();

async function readConfig() {
  const target = fsSync.existsSync(CONFIG_PATH) ? CONFIG_PATH : CONFIG_EXAMPLE_PATH;
  const raw = await fs.readFile(target, 'utf-8');
  return JSON.parse(raw);
}

function getLocalLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    if (/vEthernet|WSL|Loopback|Virtual|utun|awdl|llw/i.test(name)) continue;
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function mapCnWeatherIcon(type = '') {
  if (/雷/.test(type)) return 'storm';
  if (/雪/.test(type)) return 'snow';
  if (/雨/.test(type)) return 'rain';
  if (/雾|霾/.test(type)) return 'fog';
  if (/多云/.test(type)) return 'partly';
  if (/阴/.test(type)) return 'cloud';
  if (/晴/.test(type)) return 'sun';
  return 'cloud';
}

function parseTempNum(str = '') {
  const m = String(str).match(/-?\d+(\.\d+)?/);
  return m ? Math.round(Number(m[0])) : '--';
}

async function fetchWeather(city, force = false) {
  const TTL = 20 * 60 * 1000;
  if (!force && cache.weather && Date.now() - cache.weatherAt < TTL) {
    return cache.weather;
  }

  const cityCode = city?.cityCode || '101020100';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`http://t.weather.itboy.net/api/weather/city/${cityCode}`, {
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.status === 200 && json.data) {
      const d = json.data;
      const today = d.forecast?.[0] || {};
      const result = {
        city: city?.name || json.cityInfo?.parent || '上海',
        temp: Math.round(Number(d.wendu ?? 0)),
        humidity: String(d.shidu || '--').replace('%', ''),
        quality: d.quality || '',
        pm25: d.pm25 ?? '',
        windText: `${today.fx || ''}${today.fl || ''}`.trim() || '--',
        condition: today.type || '晴',
        icon: mapCnWeatherIcon(today.type),
        high: parseTempNum(today.high),
        low: parseTempNum(today.low),
        live: true,
        updatedAt: new Date().toISOString()
      };
      cache.weather = result;
      cache.weatherAt = Date.now();
      return result;
    }
  } catch (err) {
    console.warn('[ReaderPad] CN weather fetch failed:', err.message);
  }

  const lat = city?.latitude ?? 31.2304;
  const lon = city?.longitude ?? 121.4737;
  const tz = city?.timezone || 'Asia/Shanghai';
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m` +
    `&daily=temperature_2m_max,temperature_2m_min,weather_code&timezone=${encodeURIComponent(tz)}&forecast_days=3`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const cur = data.current || {};
    const daily = data.daily || {};
    const wInfo = WEATHER_CODE_MAP[cur.weather_code] || { label: '多云', icon: 'cloud' };
    const result = {
      city: city?.name || '上海',
      temp: Math.round(cur.temperature_2m ?? 0),
      humidity: Math.round(cur.relative_humidity_2m ?? 0),
      quality: '',
      windText: `${Math.round(cur.wind_speed_10m ?? 0)}km/h`,
      condition: wInfo.label,
      icon: wInfo.icon,
      high: Math.round(daily.temperature_2m_max?.[0] ?? cur.temperature_2m ?? 0),
      low: Math.round(daily.temperature_2m_min?.[0] ?? cur.temperature_2m ?? 0),
      live: true,
      updatedAt: new Date().toISOString()
    };
    cache.weather = result;
    cache.weatherAt = Date.now();
    return result;
  } catch (err) {
    console.warn('[ReaderPad] Open-Meteo fetch failed:', err.message);
    return (
      cache.weather || {
        city: city?.name || '上海',
        temp: '--',
        humidity: '--',
        quality: '',
        windText: '--',
        condition: '离线缓存',
        icon: 'cloud',
        high: '--',
        low: '--',
        live: false,
        error: err.message
      }
    );
  }
}

function getDateMeta() {
  const now = new Date();
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const dayOfYear = Math.floor((now - new Date(y, 0, 0)) / 86400000);
  return {
    iso: now.toISOString(),
    ymd: `${y}-${m}-${d}`,
    dateText: `${y}年${m}月${d}日`,
    weekday: weekdays[now.getDay()],
    timeText: `${hh}:${mm}`,
    dayOfYear
  };
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf-8');
  return raw ? JSON.parse(raw) : {};
}

const configInit = await readConfig();
const DB_PATH = path.resolve(__dirname, process.env.READERPAD_DB || configInit.dbPath || 'data/readerpad.db');
const store = new ReaderPadStore(DB_PATH, __dirname);
const PORT = Number(process.env.PORT || configInit.port || 8787);

async function buildEdition(force = false) {
  const config = await readConfig();
  const weather = await fetchWeather(config.city, force);
  const dateMeta = getDateMeta();
  const metaMap = store.getMetaMap();
  const articles = store.listArticlesWithFeedback();
  const schedule = store.listSchedule(dateMeta.ymd);
  const todos = store.listTodos({ includeDone: true });
  const agentTasks = store.listAgentTasks({ includeDone: false });
  const quotes = store.listQuotes();
  const feedbackSummary = store.getFeedbackSummary();

  // 优先展示未读文章，全部已读则按日期轮播
  const firstUnreadIdx = articles.findIndex((a) => a.feedback?.readStatus !== 'read');
  const featuredIndex = firstUnreadIdx >= 0 ? firstUnreadIdx : dateMeta.dayOfYear % (articles.length || 1);
  const quoteIndex = dateMeta.dayOfYear % (quotes.length || 1);
  const uptimeMin = Math.max(1, Math.floor((Date.now() - startedAt) / 60000));

  return {
    meta: {
      paperName: metaMap.paperName || '墨纸日报',
      paperSubtitle: metaMap.paperSubtitle || 'READERPAD GAZETTE · AI 学习与个人副屏',
      editionNo: Number(metaMap.editionNo || 2),
      hostId: config.hostId || os.hostname(),
      hostLabel: config.hostLabel || os.hostname(),
      lanIps: getLocalLanIps(),
      port: config.port || 8787,
      hosts: config.hosts || [],
      uptimeMin,
      refreshIntervalMinutes: Number(config.refreshIntervalMinutes || 5),
      date: dateMeta
    },
    weather,
    schedule,
    todos,
    agentTasks,
    feedbackSummary: feedbackSummary.counts,
    feedbackRatings: FEEDBACK_RATINGS,
    quote: quotes[quoteIndex] || { text: '快思考交给算力，慢思考留给纸面。', author: '墨纸日报', art: 'constellation' },
    quotes,
    featuredArticleIndex: featuredIndex,
    articles
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      res.end();
      return;
    }

    if (pathname === '/api/health') {
      const cfg = await readConfig();
      return sendJson(res, 200, {
        ok: true,
        hostId: cfg.hostId,
        hostLabel: cfg.hostLabel,
        lanIps: getLocalLanIps(),
        refreshIntervalMinutes: Number(cfg.refreshIntervalMinutes || 5),
        time: new Date().toISOString()
      });
    }

    if (pathname === '/api/edition' && req.method === 'GET') {
      const force = urlObj.searchParams.get('force') === '1';
      const edition = await buildEdition(force);
      return sendJson(res, 200, edition);
    }

    if (pathname === '/api/refresh' && req.method === 'POST') {
      const edition = await buildEdition(true);
      return sendJson(res, 200, edition);
    }

    // 离线队列批量回补接口（联网时自动调用，幂等 LWW）
    if (pathname === '/api/sync/push' && req.method === 'POST') {
      const body = await readBody(req);
      const result = store.applyClientSyncPush(body);
      return sendJson(res, 200, { ok: true, ...result });
    }

    // 跨主机私有数据导出/导入（供 Lee / 脚本同步使用）
    if (pathname === '/api/sync/export' && req.method === 'GET') {
      const since = urlObj.searchParams.get('since') || null;
      return sendJson(res, 200, store.exportSnapshot({ since }));
    }

    if (pathname === '/api/sync/import' && req.method === 'POST') {
      const body = await readBody(req);
      const applied = store.importSnapshot(body, body.peer || 'http-import');
      return sendJson(res, 200, { ok: true, applied });
    }

    // 文章阅读状态与评价反馈
    const fbMatch = pathname.match(/^\/api\/articles\/([^/]+)\/feedback$/);
    if (fbMatch && req.method === 'POST') {
      const articleId = decodeURIComponent(fbMatch[1]);
      const body = await readBody(req);
      const saved = store.upsertArticleFeedback(articleId, body);
      return sendJson(res, 200, { ok: true, feedback: saved, summary: store.getFeedbackSummary().counts });
    }

    if (pathname === '/api/feedback/summary' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, ...store.getFeedbackSummary() });
    }

    // 待办接口（白阁老负责）
    if (pathname === '/api/todos' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, todos: store.listTodos({ includeDone: true }) });
    }

    if (pathname === '/api/todos' && req.method === 'POST') {
      const body = await readBody(req);
      const saved = store.upsertTodo(body);
      return sendJson(res, 200, { ok: true, todo: saved });
    }

    if (pathname === '/api/todos/toggle' && req.method === 'POST') {
      const body = await readBody(req);
      const todo = store.toggleTodo(body.id, body.done, {
        by: body.by || 'user',
        updatedAt: body.updatedAt || new Date().toISOString()
      });
      if (!todo) return sendJson(res, 404, { ok: false, error: 'Todo not found' });
      return sendJson(res, 200, { ok: true, todo, todos: store.listTodos({ includeDone: true }) });
    }

    // 日程接口（Lee 负责）
    if (pathname === '/api/schedule' && req.method === 'GET') {
      const date = urlObj.searchParams.get('date') || todayLocalDate();
      return sendJson(res, 200, { ok: true, date, schedule: store.listSchedule(date) });
    }

    if (pathname === '/api/schedule' && req.method === 'POST') {
      const body = await readBody(req);
      const saved = store.upsertScheduleItem(body);
      return sendJson(res, 200, { ok: true, item: saved });
    }

    // 白阁老在办任务接口
    if (pathname === '/api/agent-tasks' && req.method === 'GET') {
      const includeDone = urlObj.searchParams.get('includeDone') === '1';
      return sendJson(res, 200, { ok: true, tasks: store.listAgentTasks({ includeDone }) });
    }

    if (pathname === '/api/agent-tasks' && req.method === 'POST') {
      const body = await readBody(req);
      const saved = store.upsertAgentTask(body);
      return sendJson(res, 200, { ok: true, task: saved });
    }

    // 下载最新 APK
    if (pathname === '/download/ReaderPad-InkDaily.apk' && req.method === 'GET') {
      const apkBuf = await fs.readFile(APK_PATH);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Disposition': 'attachment; filename="ReaderPad-InkDaily.apk"',
        'Content-Length': apkBuf.length,
        'Cache-Control': 'no-store'
      });
      res.end(apkBuf);
      return;
    }

    // Static files
    const relPath = pathname === '/' ? '/index.html' : pathname;
    const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(PUBLIC_DIR, safePath);
    if (!fullPath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const content = await fs.readFile(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600'
    });
    res.end(content);
  } catch (err) {
    if (err.code === 'ENOENT') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    console.error('[ReaderPad Error]', err);
    sendJson(res, 500, { ok: false, error: err.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalLanIps();
  console.log(`[ReaderPad] Server running (${configInit.hostLabel})`);
  console.log(`  SQLite: ${DB_PATH}`);
  console.log(`  Local : http://127.0.0.1:${PORT}`);
  for (const ip of ips) {
    console.log(`  LAN   : http://${ip}:${PORT}`);
  }
  fetchWeather(configInit.city, true)
    .then((w) => {
      console.log(`[ReaderPad] Warmed up: weather=${w.city} ${w.temp}C (live=${w.live})`);
    })
    .catch(() => {});

  setInterval(async () => {
    try {
      const cfg = await readConfig();
      await fetchWeather(cfg.city, true);
    } catch {}
  }, 15 * 60 * 1000);
});
