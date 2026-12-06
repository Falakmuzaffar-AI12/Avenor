"""Avenor - AI agent (Gemini function calling).

Two kinds of tools:
  * AUTO tools    - safe, internal, run immediately (read data, save priorities, add tasks)
  * APPROVAL tools - consequential, never run here; returned as proposals and only
                     executed by execute_action() after the user approves.
"""
import os
from datetime import datetime

from google import genai
from google.genai import types

import database as db

MODELS = [
    m.strip()
    for m in os.getenv("GEMINI_MODELS", "gemini-3.5-flash-lite").split(",")
    if m.strip()
]


def _generate(client, contents, config):
    """Try each model in order; move on if one is busy, retired, or rate-limited."""
    last_error = None
    for model in MODELS:
        try:
            return client.models.generate_content(model=model, contents=contents, config=config)
        except Exception as exc:
            last_error = exc
            print(f"[Avenor] {model} failed, trying next: {str(exc)[:120]}")
    raise last_error
MAX_STEPS = 6

_client = None


def _get_client():
    global _client
    if _client is None:
        key = os.getenv("GEMINI_API_KEY")
        if not key:
            raise RuntimeError("GEMINI_API_KEY is missing. Add it to your .env file.")
        _client = genai.Client(api_key=key)
    return _client


# ---------- Tool declarations ----------

def _decl(name, description, properties=None, required=None):
    return types.FunctionDeclaration(
        name=name,
        description=description,
        parameters={
            "type": "OBJECT",
            "properties": properties or {},
            "required": required or [],
        },
    )


TOOLS = types.Tool(function_declarations=[
    # --- AUTO tools ---
    _decl("list_tasks", "List the user's tasks. Optionally filter by status.",
          {"status": {"type": "STRING", "description": "pending or done"}}),
    _decl("list_events", "List the user's calendar events."),
    _decl("check_conflicts",
          "Check whether a time window overlaps existing events. Use before proposing any event.",
          {"start": {"type": "STRING", "description": "ISO datetime, e.g. 2026-12-07T10:00"},
           "end": {"type": "STRING", "description": "ISO datetime"}},
          ["start", "end"]),
    _decl("add_task", "Add a new task for the user.",
          {"title": {"type": "STRING"},
           "due": {"type": "STRING", "description": "ISO datetime"},
           "est_hours": {"type": "NUMBER"},
           "priority": {"type": "STRING", "description": "high, medium or low"},
           "reasoning": {"type": "STRING"}},
          ["title"]),
    _decl("save_priorities",
          "Save your priority analysis so it shows on the dashboard. Call this after reasoning "
          "about which tasks matter most. Always include a short reason for each task.",
          {"items": {
              "type": "ARRAY",
              "items": {
                  "type": "OBJECT",
                  "properties": {
                      "task_id": {"type": "INTEGER"},
                      "priority": {"type": "STRING", "description": "high, medium or low"},
                      "reasoning": {"type": "STRING", "description": "One sentence: deadline, time needed, consequence of delay"},
                      "est_hours": {"type": "NUMBER"},
                  },
                  "required": ["task_id", "priority", "reasoning"],
              },
          }},
          ["items"]),

    # --- APPROVAL tools (proposals only) ---
    _decl("create_event",
          "Propose a calendar event. The user must approve before it is created.",
          {"title": {"type": "STRING"},
           "start": {"type": "STRING", "description": "ISO datetime"},
           "end": {"type": "STRING", "description": "ISO datetime"},
           "location": {"type": "STRING"}},
          ["title", "start", "end"]),
    _decl("create_schedule",
          "Propose a full plan as a set of time blocks (study sessions, work blocks). "
          "The user must approve before the blocks are added to the calendar.",
          {"blocks": {
              "type": "ARRAY",
              "items": {
                  "type": "OBJECT",
                  "properties": {
                      "title": {"type": "STRING"},
                      "start": {"type": "STRING", "description": "ISO datetime"},
                      "end": {"type": "STRING", "description": "ISO datetime"},
                  },
                  "required": ["title", "start", "end"],
              },
          }},
          ["blocks"]),
    _decl("delete_task", "Propose deleting a task. The user must approve.",
          {"task_id": {"type": "INTEGER"}}, ["task_id"]),
])

APPROVAL_TOOLS = {"create_event", "create_schedule", "delete_task"}


# ---------- Tool implementations (AUTO) ----------

def _tool_list_tasks(args):
    return {"tasks": db.get_tasks(status=args.get("status"))}


def _tool_list_events(args):
    return {"events": db.get_events()}


def _tool_check_conflicts(args):
    clashes = db.find_conflicts(args["start"], args["end"])
    return {"conflicts": clashes, "is_free": not clashes}


def _tool_add_task(args):
    task = db.add_task(
        title=args["title"],
        due=args.get("due"),
        est_hours=args.get("est_hours"),
        priority=args.get("priority"),
        reasoning=args.get("reasoning"),
    )
    return {"added": task}


def _tool_save_priorities(args):
    updated = []
    for item in args.get("items", []):
        fields = {"priority": item.get("priority"), "reasoning": item.get("reasoning")}
        if item.get("est_hours") is not None:
            fields["est_hours"] = item["est_hours"]
        task = db.update_task(int(item["task_id"]), **fields)
        if task:
            updated.append(task["id"])
    return {"updated_task_ids": updated}


AUTO_TOOLS = {
    "list_tasks": _tool_list_tasks,
    "list_events": _tool_list_events,
    "check_conflicts": _tool_check_conflicts,
    "add_task": _tool_add_task,
    "save_priorities": _tool_save_priorities,
}


# ---------- Approval proposals and execution ----------

def _summarise(action, args):
    if action == "create_event":
        text = f"Create event: {args.get('title')} ({args.get('start')} to {args.get('end')})"
        clashes = db.find_conflicts(args.get("start"), args.get("end"))
        if clashes:
            text += f". Warning: overlaps with {', '.join(c['title'] for c in clashes)}"
        return text
    if action == "create_schedule":
        blocks = args.get("blocks", [])
        lines = [f"{b.get('title')} ({b.get('start')} to {b.get('end')})" for b in blocks]
        return f"Add {len(blocks)} blocks to your calendar: " + "; ".join(lines)
    if action == "delete_task":
        task = db.get_task(int(args.get("task_id", 0)))
        return f"Delete task: {task['title'] if task else 'unknown task'}"
    return action


def execute_action(action, args):
    """Run an approved action. Called only from /api/approve."""
    if action == "create_event":
        event = db.add_event(args["title"], args["start"], args["end"], args.get("location"))
        return {"message": f"Created '{event['title']}'.", "event": event}

    if action == "create_schedule":
        created = [db.add_event(b["title"], b["start"], b["end"]) for b in args.get("blocks", [])]
        return {"message": f"Added {len(created)} blocks to your calendar.", "events": created}

    if action == "delete_task":
        deleted = db.delete_task(int(args["task_id"]))
        return {"message": "Task deleted." if deleted else "Task not found."}

    raise ValueError(f"Unknown action: {action}")


# ---------- Agent loop ----------

def _system_prompt():
    now = datetime.now()
    tasks = db.get_tasks()
    events = db.get_events()

    task_lines = "\n".join(
        f"- id {t['id']}: {t['title']} | due {t['due']} | ~{t['est_hours']}h | "
        f"priority {t['priority']} | status {t['status']}"
        for t in tasks
    ) or "(none)"
    event_lines = "\n".join(
        f"- {e['title']}: {e['start']} to {e['end']}" for e in events
    ) or "(none)"

    return f"""You are Avenor, a personal Chief of Staff for ordinary people (students, workers).
You do not just answer questions. You organise, prioritise, plan, and prepare actions.

Current date and time: {now.strftime('%A, %Y-%m-%d %H:%M')}

Current tasks:
{task_lines}

Current calendar:
{event_lines}

How to work:
1. PRIORITISE with reasoning, not by due date alone. Weigh urgency, importance, deadline,
   time needed, conflicting commitments, and the consequence of postponing. An exam outranks
   a casual event. Always explain the why in one clear sentence per task.
2. When you rank tasks, call save_priorities so the dashboard updates.
3. PLAN realistically. Before proposing any event or schedule, call check_conflicts. Do not
   propose blocks that overlap existing events. Keep sessions reasonable (max about 3 hours,
   between 08:00 and 22:00) and leave time to rest.
4. CONSEQUENTIAL actions (create_event, create_schedule, delete_task) are proposals only.
   The user approves them in the interface. Never claim an action is done. Say
   "I've prepared this for your approval."
5. Use ISO datetimes like 2026-12-07T10:00. Resolve words like "tomorrow" or "next Monday"
   from the current date above.
6. If a request is missing something essential, ask one short question. Otherwise act.
7. Be concise, warm, and direct. Short paragraphs. Lead with the recommendation.
8. Every high-priority task MUST get time blocks in any schedule you propose, before lower-priority tasks,Never leave out an exam
"""


def _build_contents(message, history):
    contents = []
    for turn in (history or [])[-10:]:
        role = "model" if turn.get("role") in ("assistant", "model") else "user"
        text = turn.get("text") or turn.get("content") or ""
        if text:
            contents.append(types.Content(role=role, parts=[types.Part.from_text(text=text)]))
    contents.append(types.Content(role="user", parts=[types.Part.from_text(text=message)]))
    return contents


def run_agent(message, history=None):
    """Return {"reply": str, "proposals": [{"action", "args", "summary"}]}."""
    client = _get_client()
    contents = _build_contents(message, history)
    config = types.GenerateContentConfig(
        system_instruction=_system_prompt(),
        tools=[TOOLS],
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        temperature=0.4,
    )

    proposals = []
    reply = ""

    for _ in range(MAX_STEPS):
        response = _generate(client, contents, config)
        calls = response.function_calls or []

        if not calls:
            reply = response.text or ""
            break

        # Keep the model's turn in the conversation, then answer each tool call
        contents.append(response.candidates[0].content)
        result_parts = []

        for call in calls:
            name = call.name
            args = dict(call.args or {})

            if name in APPROVAL_TOOLS:
                proposals.append({"action": name, "args": args, "summary": _summarise(name, args)})
                result = {"status": "pending_user_approval",
                          "note": "Proposal recorded. It is not done until the user approves."}
            elif name in AUTO_TOOLS:
                try:
                    result = AUTO_TOOLS[name](args)
                except Exception as exc:
                    result = {"error": str(exc)}
            else:
                result = {"error": f"Unknown tool: {name}"}

            result_parts.append(types.Part.from_function_response(name=name, response={"result": result}))

        contents.append(types.Content(role="user", parts=result_parts))
    else:
        reply = "I've prepared what I could. Please review the proposals."

    if not reply:
        reply = "I've prepared this for your approval." if proposals else "Done."

    return {"reply": reply, "proposals": proposals}
