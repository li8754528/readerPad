#!/usr/bin/env python3
"""
ReaderPad pure-script SQLite CLI (zero external dependencies, Python 3 stdlib).

Shared interface for:
- Lee (home): schedule_items (AI + Lee info), articles, article_feedback self-evolution
- 白阁老 (office): todos, agent_tasks, todo-changes / todo-ack
- Cross-host private data sync: export / import (LWW by ISO-8601 UTC updated_at + soft deletes)
"""

import argparse
import datetime
import json
import os
import sqlite3
import sys
import uuid

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DB = os.path.join(ROOT_DIR, "data", "readerpad.db")

RATINGS = {
    "deep": "deepen",
    "good": "keep",
    "too_hard": "simplify",
    "too_easy": "advance",
    "bad": "avoid",
}

SCHEMA_SQL = """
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
"""


def now_iso() -> str:
    return (
        datetime.datetime.now(datetime.timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def today_local() -> str:
    return datetime.date.today().isoformat()


def make_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:12]}"


def connect(db_path: str) -> sqlite3.Connection:
    os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA_SQL)
    return conn


def rows_to_dicts(rows):
    return [dict(r) for r in rows]


def emit(data, as_json: bool):
    if as_json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        if isinstance(data, list):
            for item in data:
                print(json.dumps(item, ensure_ascii=False))
        elif isinstance(data, dict):
            print(json.dumps(data, ensure_ascii=False, indent=2))
        else:
            print(data)


# --- Schedule commands (Lee) ---

def cmd_schedule_list(conn, args):
    date = args.date or today_local()
    clauses = ["date = ?"]
    params = [date]
    if not args.include_deleted:
        clauses.append("deleted_at IS NULL")
    if args.source:
        clauses.append("source = ?")
        params.append(args.source)
    rows = conn.execute(
        f"SELECT * FROM schedule_items WHERE {' AND '.join(clauses)} ORDER BY time ASC, priority ASC, id ASC",
        params,
    ).fetchall()
    emit(rows_to_dicts(rows), args.json)


def cmd_schedule_upsert(conn, args):
    now = now_iso()
    date = args.date or today_local()
    item_id = args.id or ""
    source = args.source or "lee"
    source_ref = args.source_ref or ""

    if not item_id and source_ref:
        hit = conn.execute(
            "SELECT id FROM schedule_items WHERE date = ? AND source = ? AND source_ref = ?",
            (date, source, source_ref),
        ).fetchone()
        if hit:
            item_id = hit["id"]
    if not item_id:
        item_id = make_id("sch")

    conn.execute(
        """INSERT INTO schedule_items
           (id, date, time, end_time, title, tag, source, source_ref, priority, status, note, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
           ON CONFLICT(id) DO UPDATE SET
             date=excluded.date, time=excluded.time, end_time=excluded.end_time,
             title=excluded.title, tag=excluded.tag, source=excluded.source,
             source_ref=excluded.source_ref, priority=excluded.priority,
             status=excluded.status, note=excluded.note, updated_at=excluded.updated_at,
             deleted_at=NULL""",
        (
            item_id,
            date,
            args.time,
            args.end_time or "",
            args.title,
            args.tag or "",
            source,
            source_ref,
            args.priority,
            args.status or "planned",
            args.note or "",
            now,
        ),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM schedule_items WHERE id = ?", (item_id,)).fetchone()
    emit(dict(row), args.json)


def cmd_schedule_delete(conn, args):
    now = now_iso()
    cur = conn.execute(
        "UPDATE schedule_items SET deleted_at = ?, updated_at = ? WHERE id = ?",
        (now, now, args.id),
    )
    conn.commit()
    emit({"ok": cur.rowcount > 0, "id": args.id, "deleted_at": now}, args.json)


# --- Todo commands (白阁老) ---

def cmd_todo_list(conn, args):
    clauses = ["deleted_at IS NULL"]
    params = []
    if args.only_open:
        clauses.append("done = 0")
    if args.owner:
        clauses.append("owner = ?")
        params.append(args.owner)
    if args.project:
        clauses.append("project = ?")
        params.append(args.project)
    rows = conn.execute(
        f"""SELECT * FROM todos WHERE {' AND '.join(clauses)}
            ORDER BY done ASC,
              CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 ELSE 3 END ASC,
              sort_order ASC, updated_at DESC""",
        params,
    ).fetchall()
    emit(rows_to_dicts(rows), args.json)


def cmd_todo_upsert(conn, args):
    now = now_iso()
    item_id = args.id or make_id("todo")
    prev = conn.execute("SELECT * FROM todos WHERE id = ?", (item_id,)).fetchone()
    done = 1 if args.done else 0
    status = args.status or ("DONE" if done else "TODO")
    done_at = (prev["done_at"] if prev and prev["done_at"] else now) if done else None
    completed_by = args.completed_by if args.completed_by is not None else ("agent" if done else "")

    conn.execute(
        """INSERT INTO todos
           (id, text, priority, done, status, owner, project, due_at, sort_order, done_at, completed_by, session_url, source, source_ref, note, user_changed_at, agent_ack_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
           ON CONFLICT(id) DO UPDATE SET
             text=excluded.text, priority=excluded.priority, done=excluded.done,
             status=excluded.status, owner=excluded.owner, project=excluded.project,
             due_at=excluded.due_at, sort_order=excluded.sort_order,
             done_at=excluded.done_at, completed_by=excluded.completed_by,
             session_url=excluded.session_url, source=excluded.source,
             source_ref=excluded.source_ref, note=excluded.note,
             updated_at=excluded.updated_at, deleted_at=NULL""",
        (
            item_id,
            args.text,
            args.priority or "P1",
            done,
            status,
            args.owner or "白阁老",
            args.project or "",
            args.due_at or "",
            args.sort_order,
            done_at,
            completed_by,
            args.session_url or "",
            args.source or "bai-gelao",
            args.source_ref or "",
            args.note or "",
            prev["user_changed_at"] if prev else None,
            prev["agent_ack_at"] if prev else None,
            now,
        ),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM todos WHERE id = ?", (item_id,)).fetchone()
    emit(dict(row), args.json)


def cmd_todo_toggle(conn, args):
    now = now_iso()
    prev = conn.execute("SELECT * FROM todos WHERE id = ? AND deleted_at IS NULL", (args.id,)).fetchone()
    if not prev:
        emit({"ok": False, "error": "Todo not found", "id": args.id}, args.json)
        sys.exit(1)
    next_done = 1 if args.done == "true" else (0 if args.done == "false" else (0 if prev["done"] else 1))
    next_status = "DONE" if next_done else "TODO"
    done_at = now if next_done else None
    completed_by = args.by if next_done else ""
    user_changed_at = now if args.by == "user" else prev["user_changed_at"]
    conn.execute(
        "UPDATE todos SET done=?, status=?, done_at=?, completed_by=?, user_changed_at=?, updated_at=? WHERE id=?",
        (next_done, next_status, done_at, completed_by, user_changed_at, now, args.id),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM todos WHERE id = ?", (args.id,)).fetchone()
    emit(dict(row), args.json)


def cmd_todo_changes(conn, args):
    rows = conn.execute(
        """SELECT * FROM todos
           WHERE deleted_at IS NULL
             AND user_changed_at IS NOT NULL
             AND user_changed_at > COALESCE(agent_ack_at, '')
           ORDER BY user_changed_at ASC"""
    ).fetchall()
    emit(rows_to_dicts(rows), args.json)


def cmd_todo_ack(conn, args):
    now = now_iso()
    if args.all:
        cur = conn.execute(
            """UPDATE todos SET agent_ack_at = ?, updated_at = ?
               WHERE user_changed_at IS NOT NULL AND user_changed_at > COALESCE(agent_ack_at, '')""",
            (now, now),
        )
        conn.commit()
        emit({"ok": True, "acked": cur.rowcount, "agent_ack_at": now}, args.json)
    else:
        cur = conn.execute(
            "UPDATE todos SET agent_ack_at = ?, updated_at = ? WHERE id = ?",
            (now, now, args.id),
        )
        conn.commit()
        emit({"ok": cur.rowcount > 0, "id": args.id, "agent_ack_at": now}, args.json)


def cmd_todo_delete(conn, args):
    now = now_iso()
    cur = conn.execute(
        "UPDATE todos SET deleted_at = ?, updated_at = ? WHERE id = ?",
        (now, now, args.id),
    )
    conn.commit()
    emit({"ok": cur.rowcount > 0, "id": args.id, "deleted_at": now}, args.json)


# --- Agent Task commands (白阁老在办任务) ---

def cmd_task_list(conn, args):
    clauses = ["deleted_at IS NULL"]
    params = []
    if args.agent:
        clauses.append("agent_name = ?")
        params.append(args.agent)
    if not args.include_done:
        clauses.append("status != 'DONE'")
    rows = conn.execute(
        f"""SELECT * FROM agent_tasks WHERE {' AND '.join(clauses)}
            ORDER BY CASE status WHEN 'RUNNING' THEN 0 WHEN 'BLOCKED' THEN 1 WHEN 'WAITING' THEN 2 WHEN 'READY' THEN 3 ELSE 4 END ASC,
              priority ASC, updated_at DESC""",
        params,
    ).fetchall()
    emit(rows_to_dicts(rows), args.json)


def cmd_task_upsert(conn, args):
    now = now_iso()
    item_id = args.id or make_id("task")
    conn.execute(
        """INSERT INTO agent_tasks
           (id, agent_name, title, status, stage, assignee, detail, project, progress, next_action, device, session_url, priority, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
           ON CONFLICT(id) DO UPDATE SET
             agent_name=excluded.agent_name, title=excluded.title, status=excluded.status,
             stage=excluded.stage, assignee=excluded.assignee, detail=excluded.detail,
             project=excluded.project, progress=excluded.progress, next_action=excluded.next_action,
             device=excluded.device, session_url=excluded.session_url, priority=excluded.priority,
             updated_at=excluded.updated_at, deleted_at=NULL""",
        (
            item_id,
            args.agent or "白阁老",
            args.title,
            args.status or "RUNNING",
            args.stage or "",
            args.assignee or "",
            args.detail or "",
            args.project or "",
            args.progress,
            args.next_action or "",
            args.device or "",
            args.session_url or "",
            args.priority,
            now,
        ),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM agent_tasks WHERE id = ?", (item_id,)).fetchone()
    emit(dict(row), args.json)


def cmd_task_delete(conn, args):
    now = now_iso()
    cur = conn.execute(
        "UPDATE agent_tasks SET deleted_at = ?, updated_at = ? WHERE id = ?",
        (now, now, args.id),
    )
    conn.commit()
    emit({"ok": cur.rowcount > 0, "id": args.id, "deleted_at": now}, args.json)


# --- Articles & Feedback Self-Evolution ---

def cmd_article_upsert(conn, args):
    now = now_iso()
    with open(args.file, "r", encoding="utf-8-sig") as f:
        data = json.load(f)
    items = data if isinstance(data, list) else [data]
    saved = []
    for a in items:
        art_id = a.get("id") or make_id("art")
        conn.execute(
            """INSERT INTO articles
               (id, category, read_time, title, subtitle, lead, key_points_json, diagram_title, diagram, sections_json, source, tags_json, difficulty, created_at, updated_at, deleted_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
               ON CONFLICT(id) DO UPDATE SET
                 category=excluded.category, read_time=excluded.read_time, title=excluded.title,
                 subtitle=excluded.subtitle, lead=excluded.lead, key_points_json=excluded.key_points_json,
                 diagram_title=excluded.diagram_title, diagram=excluded.diagram, sections_json=excluded.sections_json,
                 source=excluded.source, tags_json=excluded.tags_json, difficulty=excluded.difficulty,
                 updated_at=excluded.updated_at, deleted_at=NULL""",
            (
                art_id,
                a.get("category", "AI 科普"),
                a.get("readTime") or a.get("read_time", "4 分钟精读"),
                a.get("title", ""),
                a.get("subtitle", ""),
                a.get("lead", ""),
                json.dumps(a.get("keyPoints") or a.get("key_points") or [], ensure_ascii=False),
                a.get("diagramTitle") or a.get("diagram_title", ""),
                a.get("diagram", ""),
                json.dumps(a.get("sections") or [], ensure_ascii=False),
                a.get("source", "evolved"),
                json.dumps(a.get("tags") or [], ensure_ascii=False),
                a.get("difficulty", "medium"),
                a.get("created_at") or now,
                now,
            ),
        )
        saved.append(art_id)
    conn.commit()
    emit({"ok": True, "count": len(saved), "ids": saved}, args.json)


def cmd_feedback_set(conn, args):
    now = now_iso()
    rating = args.rating or ""
    if rating and rating not in RATINGS:
        emit({"ok": False, "error": f"Invalid rating: {rating}. Allowed: {list(RATINGS.keys())}"}, args.json)
        sys.exit(1)
    read_status = args.status or ("read" if rating else "unread")
    if read_status == "unread":
        rating = ""
    conn.execute(
        """INSERT INTO article_feedback (article_id, read_status, rating, note, device_id, updated_at, synced_at, evolved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
           ON CONFLICT(article_id) DO UPDATE SET
             read_status=excluded.read_status, rating=excluded.rating,
             note=excluded.note, device_id=excluded.device_id,
             updated_at=excluded.updated_at, synced_at=excluded.synced_at,
             evolved_at=NULL""",
        (args.article_id, read_status, rating, args.note or "", args.device_id or "cli", now, now),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM article_feedback WHERE article_id = ?", (args.article_id,)).fetchone()
    emit(dict(row), args.json)


def cmd_feedback_summary(conn, args):
    rows = conn.execute(
        """SELECT a.id, a.title, a.category, a.difficulty,
                  COALESCE(f.read_status, 'unread') AS read_status,
                  COALESCE(f.rating, '') AS rating,
                  COALESCE(f.note, '') AS note,
                  f.updated_at, f.synced_at, f.evolved_at
           FROM articles a
           LEFT JOIN article_feedback f ON f.article_id = a.id
           WHERE a.deleted_at IS NULL
           ORDER BY a.created_at DESC"""
    ).fetchall()
    counts = {"total": len(rows), "unread": 0, "read": 0, "byRating": {k: 0 for k in RATINGS}}
    counts["byRating"]["unrated"] = 0
    pending_evolution = []
    for r in rows:
        if r["read_status"] == "read":
            counts["read"] += 1
            rt = r["rating"]
            if rt in RATINGS:
                counts["byRating"][rt] += 1
                if not r["evolved_at"]:
                    pending_evolution.append(
                        {
                            "article_id": r["id"],
                            "title": r["title"],
                            "category": r["category"],
                            "difficulty": r["difficulty"],
                            "rating": rt,
                            "action": RATINGS[rt],
                            "note": r["note"],
                            "updated_at": r["updated_at"],
                        }
                    )
            else:
                counts["byRating"]["unrated"] += 1
        else:
            counts["unread"] += 1
    emit({"generated_at": now_iso(), "counts": counts, "pending_evolution": pending_evolution}, args.json)


def cmd_feedback_mark_evolved(conn, args):
    now = now_iso()
    cur = conn.execute(
        "UPDATE article_feedback SET evolved_at = ? WHERE article_id = ?",
        (now, args.article_id),
    )
    conn.commit()
    emit({"ok": cur.rowcount > 0, "article_id": args.article_id, "evolved_at": now}, args.json)


# --- Cross-host Export / Import (LWW merge) ---

def cmd_export(conn, args):
    tables = ["schedule_items", "todos", "agent_tasks", "articles", "article_feedback", "quotes"]
    snap = {"version": 2, "exportedAt": now_iso(), "since": args.since}
    for t in tables:
        if args.since:
            rows = conn.execute(f"SELECT * FROM {t} WHERE updated_at >= ?", (args.since,)).fetchall()
        else:
            rows = conn.execute(f"SELECT * FROM {t}").fetchall()
        snap[t] = rows_to_dicts(rows)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(snap, f, ensure_ascii=False, indent=2)
        emit({"ok": True, "out": args.out, "counts": {t: len(snap[t]) for t in tables}}, args.json)
    else:
        print(json.dumps(snap, ensure_ascii=False, indent=2))


def cmd_import(conn, args):
    with open(args.file, "r", encoding="utf-8-sig") as f:
        snap = json.load(f)
    table_pk = {
        "schedule_items": "id",
        "todos": "id",
        "agent_tasks": "id",
        "articles": "id",
        "article_feedback": "article_id",
        "quotes": "id",
    }
    applied = {}
    for table, pk in table_pk.items():
        count = 0
        cols = [r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()]
        for item in snap.get(table, []):
            key = item.get(pk)
            if not key:
                continue
            prev = conn.execute(f"SELECT updated_at FROM {table} WHERE {pk} = ?", (key,)).fetchone()
            incoming_ts = item.get("updated_at") or now_iso()
            if prev and prev["updated_at"] > incoming_ts:
                continue
            valid_cols = [c for c in cols if c in item]
            placeholders = ",".join(["?"] * len(valid_cols))
            updates = ",".join([f"{c}=excluded.{c}" for c in valid_cols if c != pk])
            conn.execute(
                f"INSERT INTO {table} ({','.join(valid_cols)}) VALUES ({placeholders}) "
                f"ON CONFLICT({pk}) DO UPDATE SET {updates}",
                [item[c] for c in valid_cols],
            )
            count += 1
        applied[table] = count
    conn.execute(
        "INSERT INTO sync_log(direction, peer, summary, created_at) VALUES (?, ?, ?, ?)",
        ("import", args.peer or os.path.basename(args.file), json.dumps(applied), now_iso()),
    )
    conn.commit()
    emit({"ok": True, "applied": applied}, args.json)


def build_parser():
    p = argparse.ArgumentParser(description="ReaderPad SQLite pure-script CLI")
    p.add_argument("--db", default=DEFAULT_DB, help="Path to readerpad.db")
    p.add_argument("--json", action="store_true", help="Machine-readable JSON output")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("init", help="Initialize database schema")

    # Schedule
    s_list = sub.add_parser("schedule-list", help="List schedule items for a date")
    s_list.add_argument("--date", default="", help="YYYY-MM-DD (default today)")
    s_list.add_argument("--source", default="", help="Filter by source (lee|ai)")
    s_list.add_argument("--include-deleted", action="store_true")

    s_up = sub.add_parser("schedule-upsert", help="Upsert a schedule item")
    s_up.add_argument("--id", default="")
    s_up.add_argument("--date", default="")
    s_up.add_argument("--time", required=True)
    s_up.add_argument("--end-time", default="")
    s_up.add_argument("--title", required=True)
    s_up.add_argument("--tag", default="")
    s_up.add_argument("--source", default="lee", choices=["lee", "ai"])
    s_up.add_argument("--source-ref", default="")
    s_up.add_argument("--priority", type=int, default=50)
    s_up.add_argument("--status", default="planned")
    s_up.add_argument("--note", default="")

    s_del = sub.add_parser("schedule-delete", help="Soft-delete a schedule item")
    s_del.add_argument("id")

    # Todos
    t_list = sub.add_parser("todo-list", help="List todos")
    t_list.add_argument("--only-open", action="store_true")
    t_list.add_argument("--owner", default="")
    t_list.add_argument("--project", default="")

    t_up = sub.add_parser("todo-upsert", help="Upsert a todo item")
    t_up.add_argument("--id", default="")
    t_up.add_argument("--text", required=True)
    t_up.add_argument("--priority", default="P1", choices=["P0", "P1", "P2", "P3"])
    t_up.add_argument("--done", action="store_true")
    t_up.add_argument("--status", default="")
    t_up.add_argument("--owner", default="白阁老")
    t_up.add_argument("--project", default="")
    t_up.add_argument("--due-at", default="")
    t_up.add_argument("--sort-order", type=int, default=50)
    t_up.add_argument("--completed-by", default=None)
    t_up.add_argument("--session-url", default="")
    t_up.add_argument("--source", default="bai-gelao")
    t_up.add_argument("--source-ref", default="")
    t_up.add_argument("--note", default="")

    t_tog = sub.add_parser("todo-toggle", help="Toggle a todo done state")
    t_tog.add_argument("id")
    t_tog.add_argument("--done", choices=["true", "false"], default=None)
    t_tog.add_argument("--by", default="agent", choices=["user", "agent"])

    sub.add_parser("todo-changes", help="List todos changed on e-ink device not yet acked by agent")

    t_ack = sub.add_parser("todo-ack", help="Acknowledge user-changed todos")
    t_ack.add_argument("id", nargs="?", default="")
    t_ack.add_argument("--all", action="store_true")

    t_del = sub.add_parser("todo-delete", help="Soft-delete a todo")
    t_del.add_argument("id")

    # Agent tasks
    a_list = sub.add_parser("task-list", help="List agent active tasks")
    a_list.add_argument("--agent", default="")
    a_list.add_argument("--include-done", action="store_true")

    a_up = sub.add_parser("task-upsert", help="Upsert an agent active task")
    a_up.add_argument("--id", default="")
    a_up.add_argument("--agent", default="白阁老")
    a_up.add_argument("--title", required=True)
    a_up.add_argument("--status", default="RUNNING", choices=["RUNNING", "WAITING", "BLOCKED", "READY", "DONE"])
    a_up.add_argument("--stage", default="")
    a_up.add_argument("--assignee", default="")
    a_up.add_argument("--detail", default="")
    a_up.add_argument("--project", default="")
    a_up.add_argument("--progress", type=int, default=None)
    a_up.add_argument("--next-action", default="")
    a_up.add_argument("--device", default="")
    a_up.add_argument("--session-url", default="")
    a_up.add_argument("--priority", type=int, default=50)

    a_del = sub.add_parser("task-delete", help="Soft-delete an agent task")
    a_del.add_argument("id")

    # Articles & feedback
    ar_up = sub.add_parser("article-upsert", help="Upsert article(s) from a JSON file")
    ar_up.add_argument("file")

    fb_set = sub.add_parser("feedback-set", help="Set article read status and rating")
    fb_set.add_argument("article_id")
    fb_set.add_argument("--status", choices=["unread", "read"], default=None)
    fb_set.add_argument("--rating", default="")
    fb_set.add_argument("--note", default="")
    fb_set.add_argument("--device-id", default="cli")

    sub.add_parser("feedback-summary", help="Summarize reading feedback for AI self-evolution")

    fb_ev = sub.add_parser("feedback-mark-evolved", help="Mark an article's feedback as evolved")
    fb_ev.add_argument("article_id")

    # Sync
    ex = sub.add_parser("export", help="Export LWW JSON snapshot")
    ex.add_argument("--since", default=None)
    ex.add_argument("--out", default="")

    im = sub.add_parser("import", help="Import and merge LWW JSON snapshot")
    im.add_argument("file")
    im.add_argument("--peer", default="")

    return p


def main():
    parser = build_parser()
    args = parser.parse_args()
    conn = connect(args.db)
    try:
        if args.cmd == "init":
            emit({"ok": True, "db": os.path.abspath(args.db)}, args.json)
        elif args.cmd == "schedule-list":
            cmd_schedule_list(conn, args)
        elif args.cmd == "schedule-upsert":
            cmd_schedule_upsert(conn, args)
        elif args.cmd == "schedule-delete":
            cmd_schedule_delete(conn, args)
        elif args.cmd == "todo-list":
            cmd_todo_list(conn, args)
        elif args.cmd == "todo-upsert":
            cmd_todo_upsert(conn, args)
        elif args.cmd == "todo-toggle":
            cmd_todo_toggle(conn, args)
        elif args.cmd == "todo-changes":
            cmd_todo_changes(conn, args)
        elif args.cmd == "todo-ack":
            cmd_todo_ack(conn, args)
        elif args.cmd == "todo-delete":
            cmd_todo_delete(conn, args)
        elif args.cmd == "task-list":
            cmd_task_list(conn, args)
        elif args.cmd == "task-upsert":
            cmd_task_upsert(conn, args)
        elif args.cmd == "task-delete":
            cmd_task_delete(conn, args)
        elif args.cmd == "article-upsert":
            cmd_article_upsert(conn, args)
        elif args.cmd == "feedback-set":
            cmd_feedback_set(conn, args)
        elif args.cmd == "feedback-summary":
            cmd_feedback_summary(conn, args)
        elif args.cmd == "feedback-mark-evolved":
            cmd_feedback_mark_evolved(conn, args)
        elif args.cmd == "export":
            cmd_export(conn, args)
        elif args.cmd == "import":
            cmd_import(conn, args)
    finally:
        conn.close()


if __name__ == "__main__":
    main()
