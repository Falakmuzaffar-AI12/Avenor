"""Avenor - SQLite data layer.

Tasks, events, and approvals. Dates are ISO strings: 'YYYY-MM-DDTHH:MM'.
"""
import json
import sqlite3
from datetime import datetime, timedelta

DB_PATH = "avenor.db"

TASK_FIELDS = {"title", "due", "est_hours", "priority", "reasoning", "status"}


def _connect():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _row(row):
    return dict(row) if row else None


# ---------- Auto priority (used when a task has no priority yet) ----------

def _auto_priority(due):
    if not due:
        return "low", "No deadline, so it can wait for a free gap."
    try:
        hours = (datetime.fromisoformat(due) - datetime.now()).total_seconds() / 3600
    except ValueError:
        return "medium", "Check the deadline for this one."
    if hours <= 48:
        return "high", "Due within 2 days, so it needs attention soon."
    if hours <= 168:
        return "medium", "Due this week. Plan a slot for it."
    return "low", "Due later, so you have time."


def _with_auto_priority(task):
    if task and not task.get("priority"):
        priority, reason = _auto_priority(task.get("due"))
        task["priority"] = priority
        if not task.get("reasoning"):
            task["reasoning"] = reason
    return task


# ---------- Setup ----------

def init_db():
    with _connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                due TEXT,
                est_hours REAL,
                priority TEXT,
                reasoning TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                start TEXT NOT NULL,
                end TEXT NOT NULL,
                location TEXT
            );

            CREATE TABLE IF NOT EXISTS approvals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                action TEXT NOT NULL,
                args TEXT NOT NULL,
                summary TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TEXT NOT NULL
            );
            """
        )


def reset_db():
    with _connect() as conn:
        conn.executescript(
            "DROP TABLE IF EXISTS tasks;"
            "DROP TABLE IF EXISTS events;"
            "DROP TABLE IF EXISTS approvals;"
        )
    init_db()


# ---------- Tasks ----------

def get_tasks(status=None):
    query = "SELECT * FROM tasks"
    params = []
    if status:
        query += " WHERE status = ?"
        params.append(status)
    # pending first, then soonest due date; tasks with no due date go last
    query += " ORDER BY (status = 'done'), due IS NULL, due"
    with _connect() as conn:
        rows = [dict(r) for r in conn.execute(query, params).fetchall()]
    return [_with_auto_priority(r) for r in rows]


def get_task(task_id):
    with _connect() as conn:
        row = _row(conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())
    return _with_auto_priority(row)


def add_task(title, due=None, est_hours=None, priority=None, reasoning=None):
    with _connect() as conn:
        cur = conn.execute(
            "INSERT INTO tasks (title, due, est_hours, priority, reasoning, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (title, due, est_hours, priority, reasoning, datetime.now().isoformat()),
        )
        task_id = cur.lastrowid
    return get_task(task_id)


def update_task(task_id, **fields):
    fields = {k: v for k, v in fields.items() if k in TASK_FIELDS}
    if not fields:
        return get_task(task_id)
    assignments = ", ".join(f"{k} = ?" for k in fields)
    with _connect() as conn:
        cur = conn.execute(
            f"UPDATE tasks SET {assignments} WHERE id = ?",
            (*fields.values(), task_id),
        )
        if cur.rowcount == 0:
            return None
    return get_task(task_id)


def delete_task(task_id):
    with _connect() as conn:
        cur = conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
        return cur.rowcount > 0


# ---------- Events ----------

def get_events():
    with _connect() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM events ORDER BY start").fetchall()]


def add_event(title, start, end, location=None):
    with _connect() as conn:
        cur = conn.execute(
            "INSERT INTO events (title, start, end, location) VALUES (?, ?, ?, ?)",
            (title, start, end, location),
        )
        event_id = cur.lastrowid
        return _row(conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone())


def find_conflicts(start=None, end=None):
    """Return overlapping event pairs.

    If start and end are given, return existing events that overlap that window
    (useful for checking a proposed slot before creating an event).
    """
    events = get_events()

    if start and end:
        return [e for e in events if e["start"] < end and start < e["end"]]

    clashes = []
    for i, a in enumerate(events):
        for b in events[i + 1:]:
            if a["start"] < b["end"] and b["start"] < a["end"]:
                clashes.append({"event_a": a, "event_b": b})
    return clashes


# ---------- Approvals ----------

def create_approval(action, args, summary=""):
    with _connect() as conn:
        cur = conn.execute(
            "INSERT INTO approvals (action, args, summary, created_at) VALUES (?, ?, ?, ?)",
            (action, json.dumps(args), summary, datetime.now().isoformat()),
        )
        return cur.lastrowid


def get_approval(approval_id):
    with _connect() as conn:
        row = conn.execute("SELECT * FROM approvals WHERE id = ?", (approval_id,)).fetchone()
    if not row:
        return None
    approval = dict(row)
    approval["args"] = json.loads(approval["args"])
    return approval


def set_approval_status(approval_id, status):
    with _connect() as conn:
        conn.execute("UPDATE approvals SET status = ? WHERE id = ?", (status, approval_id))


# ---------- Optional demo data (not loaded automatically) ----------

def _at(days_from_now, hour, minute=0):
    day = datetime.now() + timedelta(days=days_from_now)
    return day.replace(hour=hour, minute=minute, second=0, microsecond=0).isoformat(timespec="minutes")


def seed_demo_data():
    """Everyday persona: work deadline, bills, a refund, an insurance renewal, and a clash."""
    tasks = [
        ("Pay electricity bill", _at(2, 17), 0.25,
         "high", "Due in 2 days. A late payment means a fee and a risk of disconnection. I'll ask before paying anything."),
        ("Prepare slides for Monday team review", _at(2, 23, 59), 3,
         "high", "Work deadline in 2 days, about 3 hours of focused time needed. Your manager is waiting on it."),
        ("Renew car insurance", _at(5, 12), 1,
         "high", "Your policy expires in 5 days. Driving uninsured is a legal and financial risk, so book time for this."),
        ("Chase refund for faulty headphones", _at(4, 18), 0.5,
         "medium", "The refund window closes in 4 days. A short message to the seller now avoids losing the money."),
        ("Reply to landlord about lease renewal", _at(3, 12), 0.5,
         "medium", "They asked for an answer this week. A quick reply keeps your options open."),
        ("Book annual health check-up", None, 0.25,
         "low", "No deadline. Can be done in any free gap."),
    ]
    for title, due, hours, priority, reasoning in tasks:
        add_task(title, due, hours, priority, reasoning)

    events = [
        ("Team stand-up", _at(1, 10), _at(1, 10, 30), "Office"),
        ("Dentist appointment", _at(1, 10, 15), _at(1, 11), "City Dental"),
        ("Lunch with Priya", _at(2, 13), _at(2, 14), "Cafe Verde"),
        ("Quarterly review", _at(3, 15), _at(3, 16, 30), "Office"),
        ("Sam's birthday dinner", _at(4, 19), _at(4, 21), "Luigi's"),
    ]
    for title, start, end, location in events:
        add_event(title, start, end, location)