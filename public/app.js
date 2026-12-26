/* 墨纸日报 · ReaderPad 前端逻辑
 * - 双 Wi-Fi（公司 / 家里）并行自动发现
 * - 离线优先缓存 + 离线修改队列（文章阅读评价 + 待办勾选）联网自动回补
 * - 每 5 / 10 分钟联网自动同步 + 亮屏 / 网络恢复自动同步
 * - Lee 日程（AI / Lee 来源标记） + 白阁老待办与在办任务
 */

const STORAGE_EDITION_KEY = 'readerpad_cached_edition_v2';
const STORAGE_HOSTS_KEY = 'readerpad_hosts_v2';
const STORAGE_OUTBOX_KEY = 'readerpad_outbox_v2';
const STORAGE_INTERVAL_KEY = 'readerpad_sync_interval_min_v2';
const STORAGE_DEVICE_ID_KEY = 'readerpad_device_id_v2';

const DEFAULT_HOSTS = [
  { id: 'current', label: '当前来源', url: window.location.origin },
  { id: 'office', label: '公司 Wi-Fi', url: '' },
  { id: 'home', label: '家里 Wi-Fi', url: '' },
  { id: 'adb-local', label: '本地隧道', url: 'http://127.0.0.1:8788' }
];

const RATING_META = {
  deep: { label: '精读', short: '精读', hint: '后续将深入推送同主题进阶内容' },
  good: { label: '不错', short: '不错', hint: '难度与风格合适，保持该节奏' },
  too_hard: { label: '未理解·太难', short: '太难未懂', hint: '后续将拆解前置概念并用更通俗类比补讲' },
  too_easy: { label: '太浅·已知', short: '太浅', hint: '后续将跳过基础概念、提升深度' },
  bad: { label: '不好', short: '不好', hint: '后续将降低此类主题或写法权重' }
};

const WEATHER_SVGS = {
  sun: `<svg viewBox="0 0 40 40" fill="none" stroke="#000" stroke-width="2.2">
    <circle cx="20" cy="20" r="8"/>
    <line x1="20" y1="3" x2="20" y2="8"/><line x1="20" y1="32" x2="20" y2="37"/>
    <line x1="3" y1="20" x2="8" y2="20"/><line x1="32" y1="20" x2="37" y2="20"/>
    <line x1="8" y1="8" x2="11.5" y2="11.5"/><line x1="28.5" y1="28.5" x2="32" y2="32"/>
    <line x1="32" y1="8" x2="28.5" y2="11.5"/><line x1="11.5" y1="28.5" x2="8" y2="32"/>
  </svg>`,
  partly: `<svg viewBox="0 0 40 40" fill="none" stroke="#000" stroke-width="2.1">
    <circle cx="15" cy="14" r="5.5"/>
    <line x1="15" y1="4" x2="15" y2="6.5"/><line x1="5" y1="14" x2="7.5" y2="14"/>
    <line x1="8" y1="7" x2="10" y2="9"/><line x1="22" y1="7" x2="20" y2="9"/>
    <path d="M12 31h18a6 6 0 0 0 1-11.9A8 8 0 0 0 15.5 18a5.5 5.5 0 0 0-3.5 13z" fill="#fff"/>
  </svg>`,
  cloud: `<svg viewBox="0 0 40 40" fill="none" stroke="#000" stroke-width="2.2">
    <path d="M10 30h20a6.5 6.5 0 0 0 1.2-12.9A9 9 0 0 0 13.8 15 6 6 0 0 0 10 30z"/>
  </svg>`,
  rain: `<svg viewBox="0 0 40 40" fill="none" stroke="#000" stroke-width="2.1">
    <path d="M10 24h20a5.5 5.5 0 0 0 1-10.9A8 8 0 0 0 14.2 11a5.5 5.5 0 0 0-4.2 13z"/>
    <line x1="14" y1="28" x2="12" y2="34"/><line x1="21" y1="28" x2="19" y2="34"/><line x1="28" y1="28" x2="26" y2="34"/>
  </svg>`,
  snow: `<svg viewBox="0 0 40 40" fill="none" stroke="#000" stroke-width="2">
    <path d="M10 23h20a5.5 5.5 0 0 0 1-10.9A8 8 0 0 0 14.2 10a5.5 5.5 0 0 0-4.2 13z"/>
    <circle cx="14" cy="30" r="1.8" fill="#000"/><circle cx="21" cy="33" r="1.8" fill="#000"/><circle cx="28" cy="30" r="1.8" fill="#000"/>
  </svg>`,
  fog: `<svg viewBox="0 0 40 40" fill="none" stroke="#000" stroke-width="2.2">
    <line x1="6" y1="14" x2="34" y2="14"/><line x1="10" y1="21" x2="30" y2="21"/><line x1="6" y1="28" x2="34" y2="28"/>
  </svg>`,
  storm: `<svg viewBox="0 0 40 40" fill="none" stroke="#000" stroke-width="2.1">
    <path d="M10 22h20a5.5 5.5 0 0 0 1-10.9A8 8 0 0 0 14.2 9a5.5 5.5 0 0 0-4.2 13z"/>
    <polyline points="21,23 16,30 22,30 18,37"/>
  </svg>`
};

const EDITORIAL_ARTS = {
  constellation: `<svg viewBox="0 0 140 100" fill="none" stroke="#000" stroke-width="1.3">
    <rect x="4" y="4" width="132" height="92" stroke-width="1"/>
    <path d="M8 78 Q38 58 70 72 T132 66" stroke-width="1.4"/>
    <path d="M8 86 Q45 72 82 82 T132 76" stroke-width="0.9" stroke-dasharray="3 2"/>
    <circle cx="32" cy="28" r="3" fill="#000"/>
    <circle cx="66" cy="20" r="4" fill="#fff" stroke-width="1.8"/>
    <circle cx="102" cy="30" r="3" fill="#000"/>
    <circle cx="82" cy="48" r="2.6" fill="#000"/>
    <circle cx="46" cy="50" r="2.4" fill="#fff" stroke-width="1.6"/>
    <line x1="32" y1="28" x2="66" y2="20"/>
    <line x1="66" y1="20" x2="102" y2="30"/>
    <line x1="66" y1="20" x2="82" y2="48"/>
    <line x1="32" y1="28" x2="46" y2="50"/>
    <line x1="46" y1="50" x2="82" y2="48"/>
    <line x1="82" y1="48" x2="102" y2="30"/>
    <circle cx="116" cy="18" r="7" stroke-width="1.4"/>
    <path d="M119 12 A6 6 0 1 0 119 24 A4.5 4.5 0 1 1 119 12 Z" fill="#000"/>
  </svg>`,
  mountain: `<svg viewBox="0 0 140 100" fill="none" stroke="#000" stroke-width="1.4">
    <rect x="4" y="4" width="132" height="92" stroke-width="1"/>
    <circle cx="104" cy="26" r="10" stroke-width="1.6"/>
    <polygon points="10,88 52,28 94,88" fill="#fff" stroke="#000" stroke-width="1.8"/>
    <line x1="52" y1="28" x2="52" y2="88" stroke-width="1"/>
    <line x1="52" y1="42" x2="66" y2="88" stroke-width="0.9"/>
    <line x1="52" y1="54" x2="76" y2="88" stroke-width="0.9"/>
    <line x1="52" y1="66" x2="85" y2="88" stroke-width="0.9"/>
    <polygon points="62,88 94,44 130,88" fill="#fff" stroke="#000" stroke-width="1.6"/>
    <line x1="94" y1="44" x2="112" y2="88" stroke-width="1"/>
    <line x1="10" y1="88" x2="130" y2="88" stroke-width="2"/>
  </svg>`,
  geometry: `<svg viewBox="0 0 140 100" fill="none" stroke="#000" stroke-width="1.4">
    <rect x="4" y="4" width="132" height="92" stroke-width="1"/>
    <circle cx="48" cy="50" r="28" stroke-width="1.8"/>
    <circle cx="48" cy="50" r="16" stroke-dasharray="3 2"/>
    <rect x="64" y="22" width="54" height="56" fill="#fff" stroke="#000" stroke-width="1.8"/>
    <line x1="64" y1="22" x2="118" y2="78" stroke-width="1.2"/>
    <line x1="118" y1="22" x2="64" y2="78" stroke-width="1.2"/>
    <circle cx="91" cy="50" r="7" fill="#000"/>
    <circle cx="48" cy="50" r="4" fill="#000"/>
  </svg>`,
  desk: `<svg viewBox="0 0 140 100" fill="none" stroke="#000" stroke-width="1.5">
    <rect x="4" y="4" width="132" height="92" stroke-width="1"/>
    <path d="M22 76 L22 30 Q46 24 70 32 Q94 24 118 30 L118 76 Q94 70 70 78 Q46 70 22 76 Z" fill="#fff" stroke-width="1.8"/>
    <line x1="70" y1="32" x2="70" y2="78" stroke-width="1.6"/>
    <line x1="30" y1="42" x2="62" y2="42" stroke-width="1"/>
    <line x1="30" y1="50" x2="62" y2="50" stroke-width="1"/>
    <line x1="30" y1="58" x2="56" y2="58" stroke-width="1"/>
    <line x1="78" y1="42" x2="110" y2="42" stroke-width="1"/>
    <line x1="78" y1="50" x2="110" y2="50" stroke-width="1"/>
    <line x1="78" y1="58" x2="104" y2="58" stroke-width="1"/>
    <line x1="112" y1="16" x2="88" y2="62" stroke-width="2.2"/>
    <circle cx="113" cy="14" r="2" fill="#000"/>
  </svg>`
};

let syncTimerId = null;

let state = {
  activeBaseUrl: window.location.origin.startsWith('http') ? window.location.origin : '',
  activeHostLabel: '检测中...',
  offline: false,
  syncing: false,
  lastSyncAt: 0,
  syncIntervalMinutes: getSavedIntervalMinutes(),
  edition: null,
  articleIndex: 0,
  userSelectedArticle: false,
  quoteIndex: 0,
  readerPages: [],
  readerPageIdx: 0
};

function getDeviceId() {
  try {
    let id = localStorage.getItem(STORAGE_DEVICE_ID_KEY);
    if (!id) {
      id = 'eink-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem(STORAGE_DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'eink-device';
  }
}

function getSavedIntervalMinutes() {
  try {
    const v = Number(localStorage.getItem(STORAGE_INTERVAL_KEY));
    if (v === 5 || v === 10) return v;
  } catch {}
  return 5;
}

function setSyncIntervalMinutes(minutes) {
  const m = minutes === 10 ? 10 : 5;
  state.syncIntervalMinutes = m;
  try {
    localStorage.setItem(STORAGE_INTERVAL_KEY, String(m));
  } catch {}
  restartSyncTimer();
}

function getOutbox() {
  try {
    const raw = localStorage.getItem(STORAGE_OUTBOX_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        feedback: parsed.feedback || {},
        todos: parsed.todos || {}
      };
    }
  } catch {}
  return { feedback: {}, todos: {} };
}

function saveOutbox(outbox) {
  try {
    localStorage.setItem(STORAGE_OUTBOX_KEY, JSON.stringify(outbox));
  } catch {}
  updatePendingBadge();
}

function getOutboxCount() {
  const ob = getOutbox();
  return Object.keys(ob.feedback).length + Object.keys(ob.todos).length;
}

function updatePendingBadge() {
  const el = document.getElementById('pending-sync-badge');
  if (!el) return;
  const count = getOutboxCount();
  if (count > 0) {
    el.textContent = `待同步 ${count}`;
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

function getSavedHosts() {
  try {
    const raw = localStorage.getItem(STORAGE_HOSTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    }
  } catch {}
  return DEFAULT_HOSTS.map((h) => ({ ...h }));
}

function saveHosts(hosts) {
  try {
    localStorage.setItem(STORAGE_HOSTS_KEY, JSON.stringify(hosts));
  } catch {}
}

function mergeServerHosts(serverHosts) {
  if (!Array.isArray(serverHosts) || !serverHosts.length) return;
  const current = getSavedHosts();
  const byId = new Map(current.map((h) => [h.id, h]));
  for (const sh of serverHosts) {
    if (!sh.url || !sh.url.startsWith('http')) continue;
    const prev = byId.get(sh.id);
    if (!prev || !prev.url) {
      byId.set(sh.id, sh);
    }
  }
  saveHosts([...byId.values()]);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 2200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal, cache: 'no-store' });
  } finally {
    clearTimeout(timer);
  }
}

async function discoverActiveHost() {
  const hosts = getSavedHosts();
  const seen = new Set();
  const candidates = [];

  if (window.location.origin.startsWith('http')) {
    seen.add(window.location.origin.replace(/\/$/, ''));
    candidates.push({ id: 'current', label: '当前来源', url: window.location.origin.replace(/\/$/, '') });
  }
  for (const h of hosts) {
    const clean = (h.url || '').trim().replace(/\/$/, '');
    if (!clean.startsWith('http') || seen.has(clean)) continue;
    seen.add(clean);
    candidates.push({ ...h, url: clean });
  }

  // 并行探测全部候选主机，大幅降低跨公司/家里 Wi-Fi 切换延迟
  const results = await Promise.all(
    candidates.map(async (h) => {
      const t0 = Date.now();
      try {
        const res = await fetchWithTimeout(`${h.url}/api/health`, {}, 1800);
        const ms = Date.now() - t0;
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok) {
            return { ok: true, host: h, data, ms, log: `[OK ${ms}ms] ${data.hostLabel || h.label} (${h.url})` };
          }
        }
        return { ok: false, host: h, ms, log: `[ERR ${res.status}] ${h.label} (${h.url})` };
      } catch {
        const ms = Date.now() - t0;
        return { ok: false, host: h, ms, log: `[不可达 ${ms}ms] ${h.label} (${h.url})` };
      }
    })
  );

  const logs = results.map((r) => r.log);
  const winner = results.find((r) => r.ok);
  if (winner) {
    state.activeBaseUrl = winner.host.url;
    state.activeHostLabel = winner.data.hostLabel || winner.host.label;
    state.offline = false;
    return { ok: true, logs };
  }

  state.offline = true;
  state.activeHostLabel = '离线缓存';
  return { ok: false, logs };
}

async function flushOutbox() {
  const outbox = getOutbox();
  const feedbackList = Object.values(outbox.feedback);
  const todoList = Object.values(outbox.todos);
  if (!feedbackList.length && !todoList.length) return { flushed: 0, ok: true };
  if (state.offline || !state.activeBaseUrl) return { flushed: 0, ok: false };

  try {
    const res = await fetchWithTimeout(
      `${state.activeBaseUrl}/api/sync/push`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: getDeviceId(),
          feedback: feedbackList,
          todos: todoList
        })
      },
      6000
    );
    if (res.ok) {
      saveOutbox({ feedback: {}, todos: {} });
      return { flushed: feedbackList.length + todoList.length, ok: true };
    }
  } catch {}
  return { flushed: 0, ok: false };
}

function applyOutboxOntoEdition(edition) {
  if (!edition) return;
  const outbox = getOutbox();
  for (const art of edition.articles || []) {
    const pending = outbox.feedback[art.id];
    if (pending && (!art.feedback?.updatedAt || pending.updatedAt >= art.feedback.updatedAt)) {
      art.feedback = {
        ...art.feedback,
        readStatus: pending.readStatus,
        rating: pending.rating,
        note: pending.note || '',
        updatedAt: pending.updatedAt,
        pendingSync: true
      };
    }
  }
  for (const todo of edition.todos || []) {
    const pending = outbox.todos[todo.id];
    if (pending && (!todo.updated_at || pending.updatedAt >= todo.updated_at)) {
      todo.done = pending.done;
      todo.updated_at = pending.updatedAt;
    }
  }
}

function triggerGhostClean() {
  const flash = document.getElementById('ghost-flash');
  flash.classList.remove('hidden');
  setTimeout(() => {
    flash.classList.add('hidden');
  }, 220);
}

async function loadEdition(force = false) {
  if (state.syncing) return;
  state.syncing = true;

  // 先渲染本地缓存，确保零白屏
  if (!state.edition) {
    try {
      const cached = localStorage.getItem(STORAGE_EDITION_KEY);
      if (cached) {
        state.edition = JSON.parse(cached);
        applyOutboxOntoEdition(state.edition);
        renderAll();
      }
    } catch {}
  }

  try {
    const probe = await discoverActiveHost();
    if (probe.ok) {
      // 1. 先回补离线队列（阅读反馈 + 待办勾选）
      await flushOutbox();

      // 2. 拉取最新一期（含最新天气、Lee 日程、白阁老待办与在办任务、文章及反馈态）
      const url = `${state.activeBaseUrl}/api/edition${force ? '?force=1' : ''}`;
      const res = await fetchWithTimeout(url, {}, 12000);
      if (res.ok) {
        const edition = await res.json();
        const prevArtId = state.edition?.articles?.[state.articleIndex]?.id;
        state.edition = edition;
        applyOutboxOntoEdition(state.edition);

        if (state.userSelectedArticle && prevArtId) {
          const keepIdx = (edition.articles || []).findIndex((a) => a.id === prevArtId);
          state.articleIndex = keepIdx >= 0 ? keepIdx : (edition.featuredArticleIndex ?? 0);
        } else {
          state.articleIndex = edition.featuredArticleIndex ?? 0;
        }

        const quotes = edition.quotes || [];
        const qIdx = quotes.findIndex((q) => q.text === edition.quote?.text);
        if (!state.lastSyncAt) state.quoteIndex = qIdx >= 0 ? qIdx : 0;

        mergeServerHosts(edition.meta?.hosts);
        state.lastSyncAt = Date.now();
        try {
          localStorage.setItem(STORAGE_EDITION_KEY, JSON.stringify(edition));
        } catch {}
        renderAll();
        return;
      }
    }

    if (state.edition) {
      state.offline = true;
      state.activeHostLabel = '离线缓存';
      renderAll();
    }
  } finally {
    state.syncing = false;
    updatePendingBadge();
  }
}

function renderAll() {
  const ed = state.edition;
  if (!ed) return;

  const no = String(ed.meta?.editionNo || 2).padStart(3, '0');
  document.getElementById('edition-no').textContent = `第 ${no} 期`;
  document.getElementById('date-text').textContent = ed.meta?.date?.dateText || '';
  document.getElementById('weekday-text').textContent = ed.meta?.date?.weekday || '';
  document.getElementById('paper-name').textContent = ed.meta?.paperName || '墨纸日报';
  document.getElementById('paper-subtitle').textContent = ed.meta?.paperSubtitle || '';
  document.getElementById('host-badge').textContent = state.offline ? '○ 离线缓存' : `● ${state.activeHostLabel}`;
  document.getElementById('sync-time').textContent = `同步 ${ed.meta?.date?.timeText || '--:--'} · ${state.syncIntervalMinutes}m`;

  const articles = ed.articles || [];
  const unreadCount = articles.filter((a) => a.feedback?.readStatus !== 'read').length;
  const readCount = articles.length - unreadCount;
  document.getElementById('reading-progress-meta').textContent = `未读 ${unreadCount} / 已读 ${readCount}`;
  updatePendingBadge();

  // Weather
  const w = ed.weather || {};
  document.getElementById('weather-icon').innerHTML = WEATHER_SVGS[w.icon] || WEATHER_SVGS.cloud;
  document.getElementById('weather-temp').textContent = `${w.temp}°`;
  document.getElementById('weather-cond').textContent = `${w.city || ''} · ${w.condition || '--'}`;
  const airText = w.quality ? ` · 空气${w.quality}` : (w.windText ? ` · ${w.windText}` : '');
  document.getElementById('weather-meta').textContent = `${w.low}°~${w.high}° · 湿${w.humidity}%${airText}`;

  renderArticle();
  renderSchedule(ed.schedule || []);
  renderTodos(ed.todos || []);
  renderAgentTasks(ed.agentTasks || [], ed.meta);
  renderQuote();
}

function formatReadBadge(fb) {
  if (!fb || fb.readStatus !== 'read') {
    return { text: fb?.pendingSync ? '○ 未读*' : '○ 未读', isRead: false };
  }
  const r = RATING_META[fb.rating];
  const suffix = r ? ` · ${r.short}` : '';
  return { text: `● 已读${suffix}${fb.pendingSync ? '*' : ''}`, isRead: true };
}

function renderArticle() {
  const articles = state.edition?.articles || [];
  if (!articles.length) return;
  const idx = ((state.articleIndex % articles.length) + articles.length) % articles.length;
  state.articleIndex = idx;
  const art = articles[idx];
  const fb = art.feedback || { readStatus: 'unread', rating: '' };

  document.getElementById('art-category').textContent = art.category || 'AI 科普';
  document.getElementById('art-readtime').textContent = art.readTime || '';
  document.getElementById('art-index').textContent = `${idx + 1}/${articles.length}`;
  document.getElementById('art-title').textContent = art.title || '';
  document.getElementById('art-subtitle').textContent = art.subtitle || '';
  document.getElementById('art-lead').textContent = art.lead || '';

  const badgeInfo = formatReadBadge(fb);
  const badgeEl = document.getElementById('art-status-badge');
  badgeEl.textContent = badgeInfo.text;
  badgeEl.className = `read-badge ${badgeInfo.isRead ? 'read' : 'unread'}`;

  // 高亮当前文章的反馈按钮
  document.querySelectorAll('#front-feedback-btns .fb-btn').forEach((btn) => {
    const st = btn.dataset.status;
    const rt = btn.dataset.rating || '';
    const active =
      (st === 'unread' && fb.readStatus !== 'read') ||
      (st === 'read' && fb.readStatus === 'read' && fb.rating === rt);
    btn.classList.toggle('active', active);
  });

  const kpEl = document.getElementById('art-keypoints');
  kpEl.innerHTML = '';
  (art.keyPoints || []).slice(0, 3).forEach((pt, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="kp-num">0${i + 1}</span><span>${escapeHtml(pt)}</span>`;
    kpEl.appendChild(li);
  });

  document.getElementById('art-diagram-title').textContent = art.diagramTitle || '结构简图';
  document.getElementById('art-diagram').textContent = art.diagram || '';

  const moreEl = document.getElementById('more-list');
  moreEl.innerHTML = '';
  const others = articles
    .map((a, i) => ({ a, i }))
    .filter((x) => x.i !== idx)
    .slice(0, 2);
  for (const item of others) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'more-chip';
    const mark = item.a.feedback?.readStatus === 'read' ? '● ' : '○ ';
    btn.textContent = mark + item.a.title.replace(/：.*$/, '');
    btn.addEventListener('click', () => {
      state.articleIndex = item.i;
      state.userSelectedArticle = true;
      renderArticle();
    });
    moreEl.appendChild(btn);
  }
}

async function submitArticleFeedback(articleId, readStatus, rating = '') {
  const articles = state.edition?.articles || [];
  const art = articles.find((a) => a.id === articleId);
  if (!art) return;

  const updatedAt = new Date().toISOString();
  const payload = {
    articleId,
    readStatus,
    rating: readStatus === 'unread' ? '' : rating,
    note: '',
    deviceId: getDeviceId(),
    updatedAt
  };

  // 立即更新本地状态与缓存（墨水屏零等待体验）
  art.feedback = {
    ...art.feedback,
    readStatus: payload.readStatus,
    rating: payload.rating,
    updatedAt,
    pendingSync: true
  };

  const outbox = getOutbox();
  outbox.feedback[articleId] = payload;
  saveOutbox(outbox);

  try {
    localStorage.setItem(STORAGE_EDITION_KEY, JSON.stringify(state.edition));
  } catch {}
  renderAll();
  if (!document.getElementById('reader-overlay').classList.contains('hidden')) {
    renderReaderPage();
  }

  // 若在线，立即同步到服务端 SQLite
  if (!state.offline && state.activeBaseUrl) {
    try {
      const res = await fetchWithTimeout(
        `${state.activeBaseUrl}/api/articles/${encodeURIComponent(articleId)}/feedback`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        },
        4000
      );
      if (res.ok) {
        const data = await res.json();
        const ob = getOutbox();
        if (ob.feedback[articleId]?.updatedAt === updatedAt) {
          delete ob.feedback[articleId];
          saveOutbox(ob);
        }
        art.feedback = { ...data.feedback, pendingSync: false };
        try {
          localStorage.setItem(STORAGE_EDITION_KEY, JSON.stringify(state.edition));
        } catch {}
        renderAll();
        if (!document.getElementById('reader-overlay').classList.contains('hidden')) {
          renderReaderPage();
        }
      }
    } catch {}
  }
}

function renderSchedule(list) {
  const el = document.getElementById('schedule-list');
  el.innerHTML = '';
  if (!list.length) {
    el.innerHTML = '<li class="empty-hint">今日暂无日程，等待伙伴 Lee 写入…</li>';
    return;
  }
  list.slice(0, 6).forEach((s) => {
    const li = document.createElement('li');
    li.className = `schedule-item${s.status === 'done' ? ' done' : ''}`;
    const srcLabel = s.source === 'lee' ? 'Lee' : 'AI';
    const timeText = s.end_time ? `${s.time}` : s.time;
    li.innerHTML = `
      <span class="sch-time">${escapeHtml(timeText)}</span>
      <span class="sch-title">${escapeHtml(s.title)}</span>
      <span class="sch-src ${s.source === 'lee' ? 'src-lee' : 'src-ai'}">${srcLabel}</span>
      ${s.tag ? `<span class="sch-tag">${escapeHtml(s.tag)}</span>` : ''}
    `;
    el.appendChild(li);
  });
}

function renderTodos(list) {
  const el = document.getElementById('todo-list');
  el.innerHTML = '';
  const doneCount = list.filter((t) => t.done).length;
  document.getElementById('todo-progress').textContent = `${doneCount}/${list.length}`;

  if (!list.length) {
    el.innerHTML = '<li class="empty-hint">暂无待办（由白阁老统一维护）</li>';
    return;
  }

  list.slice(0, 6).forEach((t) => {
    const li = document.createElement('li');
    li.className = `todo-item${t.done ? ' done' : ''}`;
    const projBadge = t.project ? `<span class="todo-proj">${escapeHtml(t.project)}</span>` : '';
    li.innerHTML = `
      <span class="todo-box">${t.done ? '✓' : ''}</span>
      <span class="todo-text">${projBadge}${escapeHtml(t.text)}</span>
      <span class="todo-pri">${escapeHtml(t.priority || '')}</span>
    `;
    li.addEventListener('click', () => toggleTodo(t.id, !t.done));
    el.appendChild(li);
  });
}

async function toggleTodo(id, nextDone) {
  const todos = state.edition?.todos || [];
  const item = todos.find((t) => t.id === id);
  if (!item) return;

  const updatedAt = new Date().toISOString();
  item.done = nextDone;
  item.status = nextDone ? 'DONE' : 'TODO';
  item.updated_at = updatedAt;

  const outbox = getOutbox();
  outbox.todos[id] = { id, done: nextDone, updatedAt };
  saveOutbox(outbox);

  renderTodos(todos);
  try {
    localStorage.setItem(STORAGE_EDITION_KEY, JSON.stringify(state.edition));
  } catch {}

  if (!state.offline && state.activeBaseUrl) {
    try {
      const res = await fetchWithTimeout(
        `${state.activeBaseUrl}/api/todos/toggle`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, done: nextDone, by: 'user', updatedAt })
        },
        3500
      );
      if (res.ok) {
        const ob = getOutbox();
        if (ob.todos[id]?.updatedAt === updatedAt) {
          delete ob.todos[id];
          saveOutbox(ob);
        }
      }
    } catch {}
  }
}

function renderAgentTasks(list, meta) {
  const el = document.getElementById('ai-task-list');
  el.innerHTML = '';
  document.getElementById('uptime-label').textContent = state.offline
    ? 'OFFLINE'
    : `进行中 ${list.length} · UP ${meta?.uptimeMin || 1}M`;

  if (!list.length) {
    el.innerHTML = '<li class="empty-hint">白阁老当前无在办任务</li>';
    return;
  }

  list.slice(0, 4).forEach((t) => {
    const li = document.createElement('li');
    li.className = 'ai-task-item';
    const pill = t.stage || t.status || 'RUNNING';
    const subParts = [];
    if (t.project) subParts.push(t.project);
    if (t.assignee) subParts.push(t.assignee);
    if (t.detail) subParts.push(t.detail);
    const subText = subParts.join(' · ');

    li.innerHTML = `
      <div class="ai-task-top">
        <span class="ai-task-title">■ ${escapeHtml(t.title || t.name || '')}</span>
        <span class="ai-status-pill ${t.status === 'RUNNING' ? 'running' : ''}">${escapeHtml(pill)}</span>
      </div>
      ${subText ? `<div class="ai-task-sub">${escapeHtml(subText)}</div>` : ''}
    `;
    el.appendChild(li);
  });
}

function renderQuote() {
  const quotes = state.edition?.quotes || [];
  const q = quotes.length ? quotes[state.quoteIndex % quotes.length] : state.edition?.quote;
  if (!q) return;
  document.getElementById('quote-text').textContent = `“${q.text}”`;
  document.getElementById('quote-author').textContent = `—— ${q.author || 'ReaderPad'}`;
  document.getElementById('daily-art').innerHTML = EDITORIAL_ARTS[q.art] || EDITORIAL_ARTS.constellation;
}

/* 翻页式全文阅读器（按语义块分页 + 末页内嵌读完反馈卡片） */
function openFullReader() {
  const art = state.edition?.articles?.[state.articleIndex];
  if (!art) return;

  const pages = [];
  pages.push({
    type: 'content',
    html: `
      <h1 class="reader-h1">${escapeHtml(art.title)}</h1>
      <div class="reader-sub">${escapeHtml(art.subtitle || '')}</div>
      <p class="reader-p">${escapeHtml(art.lead || '')}</p>
      ${art.diagram ? `<div class="reader-diagram">${escapeHtml(art.diagram)}</div>` : ''}
    `
  });

  for (const sec of art.sections || []) {
    const paras = sec.paragraphs || [];
    let html = `<h2 class="reader-h2">${escapeHtml(sec.heading)}</h2>`;
    let charCount = sec.heading.length;
    for (const p of paras) {
      if (charCount + p.length > 460 && html.includes('reader-p')) {
        pages.push({ type: 'content', html });
        html = `<h2 class="reader-h2">${escapeHtml(sec.heading)}（续）</h2>`;
        charCount = 0;
      }
      html += `<p class="reader-p">${escapeHtml(p)}</p>`;
      charCount += p.length;
    }
    pages.push({ type: 'content', html });
  }

  // 末页：读完反馈与自进化评价页
  pages.push({ type: 'feedback', articleId: art.id });

  state.readerPages = pages;
  state.readerPageIdx = 0;
  document.getElementById('reader-cat').textContent = art.category || 'AI 科普';
  document.getElementById('reader-title-mini').textContent =
    art.title.slice(0, 22) + (art.title.length > 22 ? '…' : '');
  renderReaderPage();
  document.getElementById('reader-overlay').classList.remove('hidden');
}

function renderReaderPage() {
  const art = state.edition?.articles?.[state.articleIndex];
  const fb = art?.feedback || { readStatus: 'unread', rating: '' };
  const badgeInfo = formatReadBadge(fb);
  const miniBadge = document.getElementById('reader-status-mini');
  if (miniBadge) {
    miniBadge.textContent = badgeInfo.text;
    miniBadge.className = `read-badge ${badgeInfo.isRead ? 'read' : 'unread'}`;
  }

  const total = state.readerPages.length || 1;
  const idx = Math.max(0, Math.min(total - 1, state.readerPageIdx));
  state.readerPageIdx = idx;
  const page = state.readerPages[idx];
  const bodyEl = document.getElementById('reader-page-body');

  if (page && page.type === 'feedback' && art) {
    const currentHint =
      fb.readStatus === 'read' && RATING_META[fb.rating]
        ? `当前评价：已读 · ${RATING_META[fb.rating].label}（${RATING_META[fb.rating].hint}）`
        : fb.readStatus === 'read'
          ? '当前状态：已读（未选择细分评价）'
          : '当前状态：未读 —— 点选下方任一评价即自动标记为「已读」';

    const syncHint = fb.pendingSync
      ? '已保存在本机离线队列，联网后将自动同步用于内容自进化。'
      : fb.syncedAt
        ? `已同步至本地 SQLite（${fb.syncedAt.slice(0, 16).replace('T', ' ')} UTC）`
        : '联网状态自动同步至 SQLite，供 AI 根据评价自进化选题与深度。';

    bodyEl.innerHTML = `
      <div class="reader-feedback-card">
        <div class="rf-kicker">READING FEEDBACK · 读完评价驱动 AI 自进化</div>
        <h2 class="rf-title">《${escapeHtml(art.title)}》读完了吗？</h2>
        <p class="rf-status">${escapeHtml(currentHint)}</p>
        <div class="rf-grid">
          <button type="button" class="rf-btn ${fb.readStatus === 'read' && fb.rating === 'deep' ? 'active' : ''}" data-status="read" data-rating="deep">
            <span class="rf-btn-title">★ 精读 · 收获很大</span>
            <span class="rf-btn-desc">后续沿该方向继续深入推送进阶原理与实战</span>
          </button>
          <button type="button" class="rf-btn ${fb.readStatus === 'read' && fb.rating === 'good' ? 'active' : ''}" data-status="read" data-rating="good">
            <span class="rf-btn-title">✓ 不错 · 刚好理解</span>
            <span class="rf-btn-desc">节奏与深度合适，保持类似质量与篇幅</span>
          </button>
          <button type="button" class="rf-btn ${fb.readStatus === 'read' && fb.rating === 'too_hard' ? 'active' : ''}" data-status="read" data-rating="too_hard">
            <span class="rf-btn-title">? 未理解 · 太难了</span>
            <span class="rf-btn-desc">后续自动拆解前置知识，用通俗类比再讲一遍</span>
          </button>
          <button type="button" class="rf-btn ${fb.readStatus === 'read' && fb.rating === 'too_easy' ? 'active' : ''}" data-status="read" data-rating="too_easy">
            <span class="rf-btn-title">↑ 太浅 · 已经懂了</span>
            <span class="rf-btn-desc">跳过入门概念，提高后续文章信息密度</span>
          </button>
          <button type="button" class="rf-btn ${fb.readStatus === 'read' && fb.rating === 'bad' ? 'active' : ''}" data-status="read" data-rating="bad">
            <span class="rf-btn-title">✕ 不好 · 不感兴趣</span>
            <span class="rf-btn-desc">降低同类主题权重，减少此类推送</span>
          </button>
          <button type="button" class="rf-btn ${fb.readStatus !== 'read' ? 'active' : ''}" data-status="unread" data-rating="">
            <span class="rf-btn-title">○ 标回未读</span>
            <span class="rf-btn-desc">稍后再读，保留在未读队列中</span>
          </button>
        </div>
        <div class="rf-sync-note">${escapeHtml(syncHint)}</div>
      </div>
    `;

    bodyEl.querySelectorAll('.rf-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        submitArticleFeedback(art.id, btn.dataset.status, btn.dataset.rating || '');
      });
    });
  } else {
    bodyEl.innerHTML = page?.html || '';
  }

  document.getElementById('reader-page-indicator').textContent = `第 ${idx + 1} / ${total} 页`;
}

function openHostsModal() {
  const hosts = getSavedHosts();
  const listEl = document.getElementById('hosts-list');
  listEl.innerHTML = '';
  for (const h of hosts) {
    if (!h.url) continue;
    const div = document.createElement('div');
    const isActive = h.url.replace(/\/$/, '') === state.activeBaseUrl;
    div.className = `host-row${isActive ? ' active' : ''}`;
    div.innerHTML = `<span>${isActive ? '● ' : '○ '}${escapeHtml(h.label)}</span><span>${escapeHtml(h.url)}</span>`;
    listEl.appendChild(div);
  }
  const officeHost = hosts.find((h) => h.id === 'office');
  const homeHost = hosts.find((h) => h.id === 'home');
  document.getElementById('input-office-url').value = officeHost?.url || '';
  document.getElementById('input-home-url').value = homeHost?.url || '';

  document.querySelectorAll('.interval-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.min) === state.syncIntervalMinutes);
  });

  document.getElementById('host-probe-log').textContent =
    `当前主机：${state.activeHostLabel} (${state.activeBaseUrl || '离线'})\n待同步离线队列：${getOutboxCount()} 条`;
  document.getElementById('hosts-overlay').classList.remove('hidden');
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function restartSyncTimer() {
  if (syncTimerId) clearInterval(syncTimerId);
  const ms = state.syncIntervalMinutes * 60 * 1000;
  syncTimerId = setInterval(() => {
    if (document.visibilityState === 'visible') {
      loadEdition(false);
    }
  }, ms);
}

// 供 Android WebView 亮屏或切换 Wi-Fi 时主动唤醒同步
window.__readerPadWakeSync = function (force = false) {
  const ageMs = Date.now() - state.lastSyncAt;
  if (force || state.offline || getOutboxCount() > 0 || ageMs > 60 * 1000) {
    loadEdition(force);
  }
};

function bindEvents() {
  document.getElementById('btn-prev-art').addEventListener('click', () => {
    state.articleIndex -= 1;
    state.userSelectedArticle = true;
    renderArticle();
  });
  document.getElementById('btn-next-art').addEventListener('click', () => {
    state.articleIndex += 1;
    state.userSelectedArticle = true;
    renderArticle();
  });

  document.querySelectorAll('#front-feedback-btns .fb-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const art = state.edition?.articles?.[state.articleIndex];
      if (!art) return;
      submitArticleFeedback(art.id, btn.dataset.status, btn.dataset.rating || '');
    });
  });

  document.getElementById('btn-read-full').addEventListener('click', openFullReader);
  document.getElementById('btn-close-reader').addEventListener('click', () => {
    document.getElementById('reader-overlay').classList.add('hidden');
  });
  document.getElementById('btn-page-prev').addEventListener('click', () => {
    state.readerPageIdx -= 1;
    renderReaderPage();
  });
  document.getElementById('btn-page-next').addEventListener('click', () => {
    state.readerPageIdx += 1;
    renderReaderPage();
  });
  document.getElementById('btn-reader-clean').addEventListener('click', triggerGhostClean);

  document.getElementById('btn-next-quote').addEventListener('click', () => {
    state.quoteIndex += 1;
    renderQuote();
  });

  document.getElementById('btn-refresh').addEventListener('click', async () => {
    document.getElementById('host-badge').textContent = '同步中...';
    await loadEdition(true);
  });
  document.getElementById('btn-clean').addEventListener('click', triggerGhostClean);
  document.getElementById('btn-fullscreen').addEventListener('click', toggleFullscreen);
  document.getElementById('btn-hosts').addEventListener('click', openHostsModal);
  document.getElementById('btn-close-hosts').addEventListener('click', () => {
    document.getElementById('hosts-overlay').classList.add('hidden');
  });

  document.querySelectorAll('.interval-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSyncIntervalMinutes(Number(btn.dataset.min));
      document.querySelectorAll('.interval-btn').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.min) === state.syncIntervalMinutes);
      });
      renderAll();
    });
  });

  document.getElementById('btn-save-hosts').addEventListener('click', async () => {
    const officeVal = document.getElementById('input-office-url').value.trim().replace(/\/$/, '');
    const homeVal = document.getElementById('input-home-url').value.trim().replace(/\/$/, '');
    const hosts = getSavedHosts();

    const upsertHost = (id, label, url) => {
      if (!url) return;
      if (!url.startsWith('http://') && !url.startsWith('https://')) return;
      const existing = hosts.find((h) => h.id === id);
      if (existing) existing.url = url;
      else hosts.push({ id, label, url });
    };

    upsertHost('office', '公司 Wi-Fi', officeVal);
    upsertHost('home', '家里 Wi-Fi', homeVal);
    saveHosts(hosts);

    if (window.ReaderPadNative?.saveHosts) {
      window.ReaderPadNative.saveHosts(officeVal, homeVal);
    }

    document.getElementById('host-probe-log').textContent = '正在并行探测并同步...';
    const probe = await discoverActiveHost();
    document.getElementById('host-probe-log').textContent = probe.logs.join('\n');
    await loadEdition(true);
  });

  document.getElementById('btn-probe-hosts').addEventListener('click', async () => {
    document.getElementById('host-probe-log').textContent = '并行探测中...';
    const probe = await discoverActiveHost();
    document.getElementById('host-probe-log').textContent = probe.logs.join('\n');
  });

  window.addEventListener('online', () => {
    loadEdition(false);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      window.__readerPadWakeSync(false);
    }
  });

  // 实体翻页键支持（汉王 N10 Pro 二代侧键 / 音量键翻页）
  window.addEventListener('keydown', (e) => {
    const readerOpen = !document.getElementById('reader-overlay').classList.contains('hidden');
    if (e.key === 'PageDown' || e.key === 'ArrowRight' || e.key === 'VolumeDown') {
      if (readerOpen) {
        state.readerPageIdx += 1;
        renderReaderPage();
      } else {
        state.articleIndex += 1;
        state.userSelectedArticle = true;
        renderArticle();
      }
    } else if (e.key === 'PageUp' || e.key === 'ArrowLeft' || e.key === 'VolumeUp') {
      if (readerOpen) {
        state.readerPageIdx -= 1;
        renderReaderPage();
      } else {
        state.articleIndex -= 1;
        state.userSelectedArticle = true;
        renderArticle();
      }
    }
  });
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

bindEvents();
restartSyncTimer();
loadEdition(false);
