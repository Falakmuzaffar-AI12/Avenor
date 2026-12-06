"""Avenor - Flask backend.

Routes only. Data lives in database.py, AI logic in ai_agent.py.
"""
import os
from datetime import datetime

from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request

load_dotenv()

import database as db  # noqa: E402
import ai_agent  # noqa: E402

app = Flask(__name__)

# Create tables and seed the demo persona on first run
db.init_db()


def ok(data=None, **extra):
    payload = {"ok": True}
    if data is not None:
        payload["data"] = data
    payload.update(extra)
    return jsonify(payload)


def fail(message, status=400):
    return jsonify({"ok": False, "error": message}), status


# ---------- Pages ----------

@app.route("/")
def index():
    return render_template("index.html")


# ---------- Tasks ----------

@app.route("/api/tasks", methods=["GET"])
def list_tasks():
    status = request.args.get("status")  # optional: pending / done
    return ok(db.get_tasks(status=status))


@app.route("/api/tasks", methods=["POST"])
def create_task():
    body = request.get_json(silent=True) or {}
    title = (body.get("title") or "").strip()
    if not title:
        return fail("Title is required.")
    task = db.add_task(
        title=title,
        due=body.get("due"),
        est_hours=body.get("est_hours"),
        priority=body.get("priority"),
        reasoning=body.get("reasoning"),
    )
    return ok(task), 201


@app.route("/api/tasks/<int:task_id>", methods=["PUT"])
def edit_task(task_id):
    body = request.get_json(silent=True) or {}
    task = db.update_task(task_id, **body)
    if not task:
        return fail("Task not found.", 404)
    return ok(task)


@app.route("/api/tasks/<int:task_id>", methods=["DELETE"])
def remove_task(task_id):
    if not db.delete_task(task_id):
        return fail("Task not found.", 404)
    return ok()


# ---------- Events and conflicts ----------

@app.route("/api/events", methods=["GET"])
def list_events():
    return ok(db.get_events())


@app.route("/api/conflicts", methods=["GET"])
def conflicts():
    return ok(db.find_conflicts())


# ---------- Daily briefing ----------

@app.route("/api/briefing", methods=["GET"])
def briefing():
    tasks = db.get_tasks(status="pending")
    events = db.get_events()
    clashes = db.find_conflicts()
    now = datetime.now().isoformat(timespec="minutes")

    upcoming = [e for e in events if e["start"] >= now]
    priority_tasks = [t for t in tasks if t.get("priority") == "high"]

    return ok({
        "greeting": "Good morning!",
        "priority_task_count": len(priority_tasks),
        "upcoming_meeting_count": len(upcoming),
        "conflict_count": len(clashes),
        "urgent": priority_tasks[:3],
        "upcoming": upcoming[:3],
        "conflicts": clashes,
    })


# ---------- AI agent ----------

@app.route("/api/chat", methods=["POST"])
def chat():
    body = request.get_json(silent=True) or {}
    message = (body.get("message") or "").strip()
    if not message:
        return fail("Message is required.")

    try:
        # Expected return: {"reply": str, "proposals": [{"action": str, "args": dict, "summary": str}]}
        result = ai_agent.run_agent(message, history=body.get("history", []))
    except Exception as exc:  # keep the demo alive if Gemini fails
        app.logger.exception("Agent error")
        return jsonify({
            "ok": True,
            "reply": "I had trouble reaching my AI engine. Please try again in a moment.",
            "approvals": [],
            "error": str(exc) if app.debug else None,
        })

    # Consequential actions are stored as pending approvals, never executed here
    approvals = []
    for p in result.get("proposals", []):
        approval_id = db.create_approval(p["action"], p["args"], p.get("summary", ""))
        approvals.append({
            "id": approval_id,
            "action": p["action"],
            "args": p["args"],
            "summary": p.get("summary", ""),
        })

    return jsonify({"ok": True, "reply": result.get("reply", ""), "approvals": approvals})


@app.route("/api/approve/<int:approval_id>", methods=["POST"])
def approve(approval_id):
    approval = db.get_approval(approval_id)
    if not approval or approval["status"] != "pending":
        return fail("Approval not found or already handled.", 404)

    try:
        outcome = ai_agent.execute_action(approval["action"], approval["args"])
    except Exception as exc:
        app.logger.exception("Execution error")
        return fail(f"Could not complete the action: {exc}", 500)

    db.set_approval_status(approval_id, "approved")
    return ok(outcome)


@app.route("/api/reject/<int:approval_id>", methods=["POST"])
def reject(approval_id):
    approval = db.get_approval(approval_id)
    if not approval or approval["status"] != "pending":
        return fail("Approval not found or already handled.", 404)
    db.set_approval_status(approval_id, "rejected")
    return ok()


# ---------- Demo helper ----------

@app.route("/api/reset", methods=["POST"])
def reset_demo():
    """Wipe everything and start clean."""
    db.reset_db()
    return ok()


if __name__ == "__main__":
    app.run(debug=os.getenv("FLASK_DEBUG", "1") == "1", port=5000)
