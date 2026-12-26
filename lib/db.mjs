import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const FEEDBACK_RATINGS = {
  deep: { label: '精读', short: '精读', action: 'deepen' },
  good: { label: '不错', short: '不错', action: 'keep' },
  too_hard: { label: '未理解·太难', short: '太难', action: 'simplify' },
  too_easy: { label: '太浅·已知', short: '太浅', action: 'advance' },
  bad: { label: '不好', short: '不好', action: 'avoid' }
};

export function nowIso() {
  return new Date().toISOString();
}

export function todayLocalDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function makeId(prefix = 'id') {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schedule_items (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  end_time TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  tag TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'lee',
  source_ref TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 50,
  status TEXT NOT NULL DEFAULT 'planned',
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  deleted_at TEXT DEFAULT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_schedule_source_ref
  ON schedule_items(date, source, source_ref)
  WHERE source_ref != '';

CREATE INDEX IF NOT EXISTS idx_schedule_date
  ON schedule_items(date, deleted_at, time, priority);

CREATE TABLE IF NOT EXISTS todos (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'P1',
  done INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'TODO',
  owner TEXT NOT NULL DEFAULT '白阁老',
  project TEXT NOT NULL DEFAULT '',
  due_at TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 50,
  done_at TEXT DEFAULT NULL,
  completed_by TEXT NOT NULL DEFAULT '',
  session_url TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'bai-gelao',
  source_ref TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  user_changed_at TEXT DEFAULT NULL,
  agent_ack_at TEXT DEFAULT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_todos_active
  ON todos(deleted_at, done, priority, sort_order);

CREATE TABLE IF NOT EXISTS agent_tasks (
  id TEXT PRIMARY KEY,
  agent_name TEXT NOT NULL DEFAULT '白阁老',
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'RUNNING',
  stage TEXT NOT NULL DEFAULT '',
  assignee TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  project TEXT NOT NULL DEFAULT '',
  progress INTEGER DEFAULT NULL,
  next_action TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
  session_url TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 50,
  updated_at TEXT NOT NULL,
  deleted_at TEXT DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_tasks_active
  ON agent_tasks(deleted_at, status, priority);

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'AI 科普',
  read_time TEXT NOT NULL DEFAULT '4 分钟精读',
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  lead TEXT NOT NULL DEFAULT '',
  key_points_json TEXT NOT NULL DEFAULT '[]',
  diagram_title TEXT NOT NULL DEFAULT '',
  diagram TEXT NOT NULL DEFAULT '',
  sections_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'builtin',
  tags_json TEXT NOT NULL DEFAULT '[]',
  difficulty TEXT NOT NULL DEFAULT 'medium',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS article_feedback (
  article_id TEXT PRIMARY KEY,
  read_status TEXT NOT NULL DEFAULT 'unread',
  rating TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  device_id TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  synced_at TEXT DEFAULT NULL,
  evolved_at TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS quotes (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  art TEXT NOT NULL DEFAULT 'constellation',
  updated_at TEXT NOT NULL,
  deleted_at TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  direction TEXT NOT NULL,
  peer TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`;

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export class ReaderPadStore {
  constructor(dbPath, rootDir) {
    this.dbPath = dbPath;
    this.rootDir = rootDir;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SCHEMA_SQL);
    this.seedIfEmpty();
  }

  seedIfEmpty() {
    const now = nowIso();
    const today = todayLocalDate();

    const metaCount = this.db.prepare('SELECT COUNT(*) AS c FROM meta').get().c;
    const seedPath = path.join(this.rootDir, 'data', 'seed.example.json');
    const seed = fs.existsSync(seedPath) ? safeJsonParse(fs.readFileSync(seedPath, 'utf-8'), {}) : {};

    if (metaCount === 0) {
      const setMeta = this.db.prepare(
        'INSERT OR REPLACE INTO meta(key, value, updated_at) VALUES (?, ?, ?)'
      );
      setMeta.run('paperName', seed.paperName || '墨纸日报', now);
      setMeta.run('paperSubtitle', seed.paperSubtitle || 'READERPAD GAZETTE · AI 学习与个人副屏', now);
      setMeta.run('editionNo', String(seed.editionNo || 2), now);
    }

    const artCount = this.db.prepare('SELECT COUNT(*) AS c FROM articles').get().c;
    if (artCount === 0) {
      const articlesPath = path.join(this.rootDir, 'data', 'ai_articles.json');
      if (fs.existsSync(articlesPath)) {
        const list = safeJsonParse(fs.readFileSync(articlesPath, 'utf-8'), []);
        for (const a of list) {
          this.upsertArticle({
            id: a.id || makeId('art'),
            category: a.category,
            read_time: a.readTime || a.read_time,
            title: a.title,
            subtitle: a.subtitle,
            lead: a.lead,
            key_points: a.keyPoints || a.key_points || [],
            diagram_title: a.diagramTitle || a.diagram_title,
            diagram: a.diagram,
            sections: a.sections || [],
            source: a.source || 'builtin',
            tags: a.tags || [],
            difficulty: a.difficulty || 'medium',
            created_at: now,
            updated_at: now
          });
        }
      }
    }

    const quoteCount = this.db.prepare('SELECT COUNT(*) AS c FROM quotes').get().c;
    if (quoteCount === 0 && Array.isArray(seed.quotes)) {
      const ins = this.db.prepare(
        'INSERT OR IGNORE INTO quotes(id, text, author, art, updated_at) VALUES (?, ?, ?, ?, ?)'
      );
      seed.quotes.forEach((q, idx) => {
        ins.run(q.id || `q-${idx + 1}`, q.text, q.author || '', q.art || 'constellation', now);
      });
    }

    const schCount = this.db.prepare('SELECT COUNT(*) AS c FROM schedule_items').get().c;
    if (schCount === 0 && Array.isArray(seed.schedule)) {
      for (const s of seed.schedule) {
        this.upsertScheduleItem({
          id: s.id || makeId('sch'),
          date: s.date || today,
          time: s.time,
          end_time: s.end_time || '',
          title: s.title,
          tag: s.tag || '',
          source: s.source || 'ai',
          source_ref: s.source_ref || '',
          priority: s.priority ?? 50,
          status: s.status || 'planned',
          note: s.note || '',
          updated_at: now
        });
      }
    }

    const todoCount = this.db.prepare('SELECT COUNT(*) AS c FROM todos').get().c;
    if (todoCount === 0 && Array.isArray(seed.todos)) {
      seed.todos.forEach((t, idx) => {
        this.upsertTodo({
          id: t.id || makeId('todo'),
          text: t.text,
          priority: t.priority || 'P1',
          done: Boolean(t.done),
          status: t.status || (t.done ? 'DONE' : 'TODO'),
          owner: t.owner || '白阁老',
          project: t.project || '',
          sort_order: t.sort_order ?? (idx + 1) * 10,
          source: t.source || 'seed',
          updated_at: now
        });
      });
    }

    const taskCount = this.db.prepare('SELECT COUNT(*) AS c FROM agent_tasks').get().c;
    if (taskCount === 0 && Array.isArray(seed.agentTasks)) {
      seed.agentTasks.forEach((t, idx) => {
        this.upsertAgentTask({
          id: t.id || makeId('task'),
          agent_name: t.agent_name || '白阁老',
          title: t.title,
          status: t.status || 'RUNNING',
          stage: t.stage || '',
          assignee: t.assignee || '',
          detail: t.detail || '',
          project: t.project || '',
          progress: t.progress ?? null,
          next_action: t.next_action || '',
          device: t.device || '',
          session_url: t.session_url || '',
          priority: t.priority ?? (idx + 1) * 10,
          updated_at: now
        });
      });
    }
  }

  getMetaMap() {
    const rows = this.db.prepare('SELECT key, value FROM meta').all();
    const out = {};
    for (const r of rows) out[r.key] = r.value;
    return out;
  }

  listSchedule(dateStr = todayLocalDate()) {
    let rows = this.db
      .prepare(
        `SELECT * FROM schedule_items
         WHERE date = ? AND deleted_at IS NULL
         ORDER BY time ASC, priority ASC, id ASC`
      )
      .all(dateStr);
    // 如果当天尚未写入日程，自动回退展示最近一天的有效日程（带 fallbackDate 标记）
    if (rows.length === 0) {
      const latest = this.db
        .prepare(
          `SELECT date FROM schedule_items WHERE deleted_at IS NULL ORDER BY date DESC LIMIT 1`
        )
        .get();
      if (latest?.date) {
        rows = this.db
          .prepare(
            `SELECT * FROM schedule_items
             WHERE date = ? AND deleted_at IS NULL
             ORDER BY time ASC, priority ASC, id ASC`
          )
          .all(latest.date);
      }
    }
    return rows;
  }

  upsertScheduleItem(item) {
    const now = item.updated_at || nowIso();
    const date = item.date || todayLocalDate();
    const source = item.source || 'lee';
    const sourceRef = item.source_ref || '';

    let id = item.id || '';
    if (!id && sourceRef) {
      const existing = this.db
        .prepare(
          'SELECT id FROM schedule_items WHERE date = ? AND source = ? AND source_ref = ?'
        )
        .get(date, source, sourceRef);
      if (existing) id = existing.id;
    }
    if (!id) id = makeId('sch');

    const prev = this.db.prepare('SELECT updated_at FROM schedule_items WHERE id = ?').get(id);
    if (prev && prev.updated_at > now && !item.force) {
      return this.db.prepare('SELECT * FROM schedule_items WHERE id = ?').get(id);
    }

    this.db
      .prepare(
        `INSERT INTO schedule_items
          (id, date, time, end_time, title, tag, source, source_ref, priority, status, note, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          date = excluded.date,
          time = excluded.time,
          end_time = excluded.end_time,
          title = excluded.title,
          tag = excluded.tag,
          source = excluded.source,
          source_ref = excluded.source_ref,
          priority = excluded.priority,
          status = excluded.status,
          note = excluded.note,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .run(
        id,
        date,
        item.time || '09:00',
        item.end_time || '',
        item.title || '',
        item.tag || '',
        source,
        sourceRef,
        Number.isFinite(Number(item.priority)) ? Number(item.priority) : 50,
        item.status || 'planned',
        item.note || '',
        now,
        item.deleted_at ?? null
      );

    return this.db.prepare('SELECT * FROM schedule_items WHERE id = ?').get(id);
  }

  listTodos({ includeDone = true } = {}) {
    const where = includeDone ? 'deleted_at IS NULL' : 'deleted_at IS NULL AND done = 0';
    return this.db
      .prepare(
        `SELECT * FROM todos
         WHERE ${where}
         ORDER BY done ASC,
           CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 ELSE 3 END ASC,
           sort_order ASC,
           updated_at DESC`
      )
      .all()
      .map((r) => ({ ...r, done: Boolean(r.done) }));
  }

  upsertTodo(item) {
    const now = item.updated_at || nowIso();
    const id = item.id || makeId('todo');
    const prev = this.db.prepare('SELECT * FROM todos WHERE id = ?').get(id);
    if (prev && prev.updated_at > now && !item.force) {
      return { ...prev, done: Boolean(prev.done) };
    }
    const doneInt = item.done ? 1 : 0;
    const status = item.status || (doneInt ? 'DONE' : 'TODO');
    const doneAt = doneInt ? item.done_at || prev?.done_at || now : null;
    this.db
      .prepare(
        `INSERT INTO todos
          (id, text, priority, done, status, owner, project, due_at, sort_order, done_at, completed_by, session_url, source, source_ref, note, user_changed_at, agent_ack_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          text = excluded.text,
          priority = excluded.priority,
          done = excluded.done,
          status = excluded.status,
          owner = excluded.owner,
          project = excluded.project,
          due_at = excluded.due_at,
          sort_order = excluded.sort_order,
          done_at = excluded.done_at,
          completed_by = excluded.completed_by,
          session_url = excluded.session_url,
          source = excluded.source,
          source_ref = excluded.source_ref,
          note = excluded.note,
          user_changed_at = COALESCE(excluded.user_changed_at, todos.user_changed_at),
          agent_ack_at = COALESCE(excluded.agent_ack_at, todos.agent_ack_at),
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .run(
        id,
        item.text ?? prev?.text ?? '',
        item.priority ?? prev?.priority ?? 'P1',
        doneInt,
        status,
        item.owner ?? prev?.owner ?? '白阁老',
        item.project ?? prev?.project ?? '',
        item.due_at ?? prev?.due_at ?? '',
        Number.isFinite(Number(item.sort_order)) ? Number(item.sort_order) : prev?.sort_order ?? 50,
        doneAt,
        item.completed_by ?? prev?.completed_by ?? '',
        item.session_url ?? prev?.session_url ?? '',
        item.source ?? prev?.source ?? 'bai-gelao',
        item.source_ref ?? prev?.source_ref ?? '',
        item.note ?? prev?.note ?? '',
        item.user_changed_at ?? prev?.user_changed_at ?? null,
        item.agent_ack_at ?? prev?.agent_ack_at ?? null,
        now,
        item.deleted_at ?? null
      );
    const row = this.db.prepare('SELECT * FROM todos WHERE id = ?').get(id);
    return { ...row, done: Boolean(row.done) };
  }

  toggleTodo(id, done, { by = 'user', updatedAt = nowIso() } = {}) {
    const prev = this.db.prepare('SELECT * FROM todos WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!prev) return null;
    if (prev.updated_at > updatedAt) {
      return { ...prev, done: Boolean(prev.done), skippedStale: true };
    }
    const nextDone = typeof done === 'boolean' ? (done ? 1 : 0) : prev.done ? 0 : 1;
    const nextStatus = nextDone ? 'DONE' : 'TODO';
    const doneAt = nextDone ? updatedAt : null;
    const completedBy = nextDone ? by : '';
    const userChangedAt = by === 'user' ? updatedAt : prev.user_changed_at;

    this.db
      .prepare(
        `UPDATE todos
         SET done = ?, status = ?, done_at = ?, completed_by = ?, user_changed_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(nextDone, nextStatus, doneAt, completedBy, userChangedAt, updatedAt, id);

    const row = this.db.prepare('SELECT * FROM todos WHERE id = ?').get(id);
    return { ...row, done: Boolean(row.done) };
  }

  listAgentTasks({ agentName = null, includeDone = false } = {}) {
    const clauses = ['deleted_at IS NULL'];
    const params = [];
    if (agentName) {
      clauses.push('agent_name = ?');
      params.push(agentName);
    }
    if (!includeDone) {
      clauses.push("status != 'DONE'");
    }
    return this.db
      .prepare(
        `SELECT * FROM agent_tasks
         WHERE ${clauses.join(' AND ')}
         ORDER BY
           CASE status WHEN 'RUNNING' THEN 0 WHEN 'BLOCKED' THEN 1 WHEN 'WAITING' THEN 2 WHEN 'READY' THEN 3 ELSE 4 END ASC,
           priority ASC,
           updated_at DESC`
      )
      .all(...params);
  }

  upsertAgentTask(item) {
    const now = item.updated_at || nowIso();
    const id = item.id || makeId('task');
    const prev = this.db.prepare('SELECT * FROM agent_tasks WHERE id = ?').get(id);
    if (prev && prev.updated_at > now && !item.force) {
      return prev;
    }
    this.db
      .prepare(
        `INSERT INTO agent_tasks
          (id, agent_name, title, status, stage, assignee, detail, project, progress, next_action, device, session_url, priority, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          agent_name = excluded.agent_name,
          title = excluded.title,
          status = excluded.status,
          stage = excluded.stage,
          assignee = excluded.assignee,
          detail = excluded.detail,
          project = excluded.project,
          progress = excluded.progress,
          next_action = excluded.next_action,
          device = excluded.device,
          session_url = excluded.session_url,
          priority = excluded.priority,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .run(
        id,
        item.agent_name ?? prev?.agent_name ?? '白阁老',
        item.title ?? prev?.title ?? '',
        item.status ?? prev?.status ?? 'RUNNING',
        item.stage ?? prev?.stage ?? '',
        item.assignee ?? prev?.assignee ?? '',
        item.detail ?? prev?.detail ?? '',
        item.project ?? prev?.project ?? '',
        item.progress === undefined ? prev?.progress ?? null : item.progress,
        item.next_action ?? prev?.next_action ?? '',
        item.device ?? prev?.device ?? '',
        item.session_url ?? prev?.session_url ?? '',
        Number.isFinite(Number(item.priority)) ? Number(item.priority) : prev?.priority ?? 50,
        now,
        item.deleted_at ?? null
      );
    return this.db.prepare('SELECT * FROM agent_tasks WHERE id = ?').get(id);
  }

  upsertArticle(item) {
    const now = item.updated_at || nowIso();
    const id = item.id || makeId('art');
    const prev = this.db.prepare('SELECT * FROM articles WHERE id = ?').get(id);
    if (prev && prev.updated_at > now && !item.force) {
      return prev;
    }
    const keyPointsJson =
      typeof item.key_points_json === 'string'
        ? item.key_points_json
        : JSON.stringify(item.key_points || item.keyPoints || []);
    const sectionsJson =
      typeof item.sections_json === 'string'
        ? item.sections_json
        : JSON.stringify(item.sections || []);
    const tagsJson =
      typeof item.tags_json === 'string'
        ? item.tags_json
        : JSON.stringify(item.tags || []);

    this.db
      .prepare(
        `INSERT INTO articles
          (id, category, read_time, title, subtitle, lead, key_points_json, diagram_title, diagram, sections_json, source, tags_json, difficulty, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          category = excluded.category,
          read_time = excluded.read_time,
          title = excluded.title,
          subtitle = excluded.subtitle,
          lead = excluded.lead,
          key_points_json = excluded.key_points_json,
          diagram_title = excluded.diagram_title,
          diagram = excluded.diagram,
          sections_json = excluded.sections_json,
          source = excluded.source,
          tags_json = excluded.tags_json,
          difficulty = excluded.difficulty,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .run(
        id,
        item.category || 'AI 科普',
        item.read_time || item.readTime || '4 分钟精读',
        item.title || '',
        item.subtitle || '',
        item.lead || '',
        keyPointsJson,
        item.diagram_title || item.diagramTitle || '',
        item.diagram || '',
        sectionsJson,
        item.source || 'builtin',
        tagsJson,
        item.difficulty || 'medium',
        item.created_at || prev?.created_at || now,
        now,
        item.deleted_at ?? null
      );
    return this.db.prepare('SELECT * FROM articles WHERE id = ?').get(id);
  }

  listArticlesWithFeedback() {
    const rows = this.db
      .prepare(
        `SELECT
           a.*,
           f.read_status AS fb_read_status,
           f.rating AS fb_rating,
           f.note AS fb_note,
           f.device_id AS fb_device_id,
           f.updated_at AS fb_updated_at,
           f.synced_at AS fb_synced_at,
           f.evolved_at AS fb_evolved_at
         FROM articles a
         LEFT JOIN article_feedback f ON f.article_id = a.id
         WHERE a.deleted_at IS NULL
         ORDER BY a.created_at DESC, a.rowid ASC`
      )
      .all();

    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      readTime: r.read_time,
      title: r.title,
      subtitle: r.subtitle,
      lead: r.lead,
      keyPoints: safeJsonParse(r.key_points_json, []),
      diagramTitle: r.diagram_title,
      diagram: r.diagram,
      sections: safeJsonParse(r.sections_json, []),
      source: r.source,
      tags: safeJsonParse(r.tags_json, []),
      difficulty: r.difficulty,
      createdAt: r.created_at,
      feedback: {
        readStatus: r.fb_read_status || 'unread',
        rating: r.fb_rating || '',
        note: r.fb_note || '',
        updatedAt: r.fb_updated_at || null,
        syncedAt: r.fb_synced_at || null,
        evolvedAt: r.fb_evolved_at || null
      }
    }));
  }

  upsertArticleFeedback(articleId, payload = {}) {
    const now = payload.updatedAt || payload.updated_at || nowIso();
    const syncedAt = payload.syncedAt || payload.synced_at || nowIso();
    const prev = this.db
      .prepare('SELECT * FROM article_feedback WHERE article_id = ?')
      .get(articleId);

    if (prev && prev.updated_at > now && !payload.force) {
      return {
        articleId: prev.article_id,
        readStatus: prev.read_status,
        rating: prev.rating,
        note: prev.note,
        updatedAt: prev.updated_at,
        syncedAt: prev.synced_at,
        evolvedAt: prev.evolved_at,
        skippedStale: true
      };
    }

    const rawRating = String(payload.rating ?? '').trim();
    const validRating = Object.hasOwn(FEEDBACK_RATINGS, rawRating) ? rawRating : '';
    let readStatus = payload.readStatus || payload.read_status || (validRating ? 'read' : 'unread');
    if (readStatus !== 'read' && readStatus !== 'unread') readStatus = 'unread';
    const finalRating = readStatus === 'unread' ? '' : validRating;
    const note = String(payload.note ?? prev?.note ?? '').trim();
    const deviceId = String(payload.deviceId || payload.device_id || prev?.device_id || '').trim();
    const evolvedAt =
      payload.evolvedAt !== undefined
        ? payload.evolvedAt
        : payload.evolved_at !== undefined
          ? payload.evolved_at
          : prev && prev.rating === finalRating && prev.read_status === readStatus
            ? prev.evolved_at
            : null;

    this.db
      .prepare(
        `INSERT INTO article_feedback
          (article_id, read_status, rating, note, device_id, updated_at, synced_at, evolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(article_id) DO UPDATE SET
          read_status = excluded.read_status,
          rating = excluded.rating,
          note = excluded.note,
          device_id = excluded.device_id,
          updated_at = excluded.updated_at,
          synced_at = excluded.synced_at,
          evolved_at = excluded.evolved_at`
      )
      .run(articleId, readStatus, finalRating, note, deviceId, now, syncedAt, evolvedAt);

    const row = this.db
      .prepare('SELECT * FROM article_feedback WHERE article_id = ?')
      .get(articleId);
    return {
      articleId: row.article_id,
      readStatus: row.read_status,
      rating: row.rating,
      note: row.note,
      updatedAt: row.updated_at,
      syncedAt: row.synced_at,
      evolvedAt: row.evolved_at
    };
  }

  getFeedbackSummary() {
    const articles = this.listArticlesWithFeedback();
    const counts = {
      total: articles.length,
      unread: 0,
      read: 0,
      byRating: { deep: 0, good: 0, too_hard: 0, too_easy: 0, bad: 0, unrated: 0 }
    };
    const pendingEvolution = [];
    const preferences = { deepen: [], simplify: [], advance: [], avoid: [] };

    for (const a of articles) {
      const fb = a.feedback;
      if (fb.readStatus === 'read') {
        counts.read += 1;
        if (fb.rating && counts.byRating[fb.rating] !== undefined) {
          counts.byRating[fb.rating] += 1;
          const action = FEEDBACK_RATINGS[fb.rating]?.action;
          if (action && preferences[action]) {
            preferences[action].push({
              id: a.id,
              title: a.title,
              category: a.category,
              rating: fb.rating,
              note: fb.note,
              updatedAt: fb.updatedAt
            });
          }
        } else {
          counts.byRating.unrated += 1;
        }
        if (!fb.evolvedAt && fb.rating) {
          pendingEvolution.push({
            articleId: a.id,
            title: a.title,
            category: a.category,
            difficulty: a.difficulty,
            rating: fb.rating,
            action: FEEDBACK_RATINGS[fb.rating]?.action || 'keep',
            note: fb.note,
            updatedAt: fb.updatedAt
          });
        }
      } else {
        counts.unread += 1;
      }
    }
    return { generatedAt: nowIso(), counts, pendingEvolution, preferences };
  }

  listQuotes() {
    return this.db
      .prepare('SELECT id, text, author, art FROM quotes WHERE deleted_at IS NULL ORDER BY id ASC')
      .all();
  }

  recordSync(direction, peer, summary) {
    this.db
      .prepare('INSERT INTO sync_log(direction, peer, summary, created_at) VALUES (?, ?, ?, ?)')
      .run(direction, peer || '', summary || '', nowIso());
  }

  applyClientSyncPush(payload = {}) {
    const results = { feedback: [], todos: [], syncedAt: nowIso() };
    const feedbackList = Array.isArray(payload.feedback) ? payload.feedback : [];
    for (const fb of feedbackList) {
      if (!fb.articleId) continue;
      results.feedback.push(
        this.upsertArticleFeedback(fb.articleId, {
          readStatus: fb.readStatus,
          rating: fb.rating,
          note: fb.note,
          deviceId: fb.deviceId || payload.deviceId || 'readerpad',
          updatedAt: fb.updatedAt || nowIso(),
          syncedAt: results.syncedAt
        })
      );
    }
    const todoList = Array.isArray(payload.todos) ? payload.todos : [];
    for (const td of todoList) {
      if (!td.id) continue;
      const updated = this.toggleTodo(td.id, td.done, {
        by: 'user',
        updatedAt: td.updatedAt || nowIso()
      });
      if (updated) results.todos.push(updated);
    }
    if (results.feedback.length || results.todos.length) {
      this.recordSync(
        'push',
        payload.deviceId || 'eink-client',
        `feedback=${results.feedback.length}, todos=${results.todos.length}`
      );
    }
    return results;
  }

  exportSnapshot({ since = null } = {}) {
    const queryTable = (table) => {
      if (since) {
        return this.db.prepare(`SELECT * FROM ${table} WHERE updated_at >= ?`).all(since);
      }
      return this.db.prepare(`SELECT * FROM ${table}`).all();
    };
    return {
      version: 2,
      exportedAt: nowIso(),
      since,
      schedule_items: queryTable('schedule_items'),
      todos: queryTable('todos'),
      agent_tasks: queryTable('agent_tasks'),
      articles: queryTable('articles'),
      article_feedback: queryTable('article_feedback'),
      quotes: queryTable('quotes')
    };
  }

  importSnapshot(snapshot = {}, peer = 'sync-import') {
    let applied = { schedule_items: 0, todos: 0, agent_tasks: 0, articles: 0, article_feedback: 0, quotes: 0 };
    for (const s of snapshot.schedule_items || []) {
      const prev = this.db.prepare('SELECT updated_at FROM schedule_items WHERE id = ?').get(s.id);
      if (!prev || s.updated_at >= prev.updated_at) {
        this.upsertScheduleItem({ ...s, force: true });
        applied.schedule_items += 1;
      }
    }
    for (const t of snapshot.todos || []) {
      const prev = this.db.prepare('SELECT updated_at FROM todos WHERE id = ?').get(t.id);
      if (!prev || t.updated_at >= prev.updated_at) {
        this.upsertTodo({ ...t, done: Boolean(t.done), force: true });
        applied.todos += 1;
      }
    }
    for (const a of snapshot.agent_tasks || []) {
      const prev = this.db.prepare('SELECT updated_at FROM agent_tasks WHERE id = ?').get(a.id);
      if (!prev || a.updated_at >= prev.updated_at) {
        this.upsertAgentTask({ ...a, force: true });
        applied.agent_tasks += 1;
      }
    }
    for (const art of snapshot.articles || []) {
      const prev = this.db.prepare('SELECT updated_at FROM articles WHERE id = ?').get(art.id);
      if (!prev || art.updated_at >= prev.updated_at) {
        this.upsertArticle({ ...art, force: true });
        applied.articles += 1;
      }
    }
    for (const fb of snapshot.article_feedback || []) {
      const prev = this.db
        .prepare('SELECT updated_at FROM article_feedback WHERE article_id = ?')
        .get(fb.article_id);
      if (!prev || fb.updated_at >= prev.updated_at) {
        this.upsertArticleFeedback(fb.article_id, {
          read_status: fb.read_status,
          rating: fb.rating,
          note: fb.note,
          device_id: fb.device_id,
          updated_at: fb.updated_at,
          synced_at: fb.synced_at || nowIso(),
          evolved_at: fb.evolved_at,
          force: true
        });
        applied.article_feedback += 1;
      }
    }
    for (const q of snapshot.quotes || []) {
      const prev = this.db.prepare('SELECT updated_at FROM quotes WHERE id = ?').get(q.id);
      if (!prev || q.updated_at >= prev.updated_at) {
        this.db
          .prepare(
            `INSERT INTO quotes(id, text, author, art, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               text=excluded.text, author=excluded.author, art=excluded.art,
               updated_at=excluded.updated_at, deleted_at=excluded.deleted_at`
          )
          .run(q.id, q.text, q.author || '', q.art || 'constellation', q.updated_at || nowIso(), q.deleted_at ?? null);
        applied.quotes += 1;
      }
    }
    this.recordSync('import', peer, JSON.stringify(applied));
    return applied;
  }
}
