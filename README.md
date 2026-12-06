# Avenor

**A personal chief of staff for everyone.**

Built for the Homingo Hackathon, Track A3: *A personal staff for everyone*.

Wealthy people have assistants who handle bills, appointments, forms and deadlines. Everyone else handles it alone, badly and late. Avenor is an AI agent that turns plain-language requests into prioritised tasks, conflict-free schedules and smart reminders, and it never acts without the user's approval.

- **Demo video:** [[add link here](https://drive.google.com/file/d/1_EWqfWGjf_YczMdId7HI-BQv9wpPe12Q/view?usp=sharing)]
- **Pitch deck:** [[add link here](https://canva.link/ykv9gkdswcwh4fm)]

## What Avenor does

| Capability | What it does |
| --- | --- |
| Priority intelligence | Ranks tasks by deadline, time needed and the cost of delay, and explains the reason in one sentence |
| Planning | Turns "organise my week" into a proposed schedule that avoids existing events |
| Approval flow | Anything consequential becomes an approval card. Nothing happens until the user taps Approve |
| Smart reminders | Contextual messages such as "Your bill is due today at 17:00 and is still not done", with a Help me button and Read aloud |
| Conflict detection | Finds overlapping events and highlights them |
| Urgency calendar | Month view where red means within 2 days, yellow means this week and green means you are safe. Click a day to see its details |
| Trust and control | A panel showing what Avenor does alone, what it always asks about, and what it never does without you, plus an activity log |

## How it works

```mermaid
flowchart TD
    A[User] --> B[Dashboard and chat]
    B --> C[Flask backend]
    C --> D[Gemini agent with function calling]
    D --> E[Safe tools: read, rank, check conflicts, add task]
    D --> F[Proposals: create event, create schedule, delete task]
    F --> G[Approval card]
    G -->|User approves| H[Execute action]
    G -->|User rejects| I[Nothing changes]
    C --> J[(SQLite)]
    E --> J
    H --> J
```

Avenor uses Gemini function calling in a loop. Read-only and low-risk tools run immediately. Consequential tools are never executed by the model. They are stored as pending approvals, and only the user's approval triggers them.

If one Gemini model is busy, retired or rate-limited, Avenor automatically tries the next model in the list, so it does not depend on a single model.

## Trust and safety

- Avenor never pays, sends, books or submits anything on its own.
- Every calendar change and deletion needs explicit approval.
- No card numbers, passwords or private data are requested or stored.
- The API key lives in `.env` and is never committed.

## Tech stack

- **Frontend:** HTML, CSS and JavaScript
- **Backend:** Python and Flask
- **AI:** Google Gemini API (`google-genai`) with function calling
- **Database:** SQLite

## Run it locally

You need Python 3.10 or newer and a Gemini API key from Google AI Studio.

```powershell
git clone https://github.com/Falakmuzaffar-AI12/avenor.git
cd avenor
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
```

Create a file named `.env` in the project folder:

```
GEMINI_API_KEY=your_key_here
GEMINI_MODELS=gemini-3.5-flash-lite
```

`GEMINI_MODELS` is optional. It accepts a comma-separated list, and Avenor tries each model in order. Then start the app:

```powershell
python app.py
```

Open `http://127.0.0.1:5000`. The app starts with a clean state, so add your own tasks, or tell Avenor, for example: *"I need to pay my electricity bill by Tuesday and renew my car insurance this week. Organise my week."*

## Project structure

```
avenor/
├── app.py            Flask routes
├── ai_agent.py       Gemini agent, tools and approval logic
├── database.py       SQLite data layer
├── requirements.txt
├── templates/
│   └── index.html    Dashboard
└── static/
    ├── style.css
    ├── script.js
    └── daydetail.js  Calendar day details
```

## What is real and what is simulated

Working today: task management, AI prioritisation with reasons, schedule planning, conflict detection, approvals, reminders and the activity log.

Simulated for the prototype: the inbox is a placeholder, and there are no live email, bank or calendar integrations yet.

## What's next

- Email in: forward a bill, and Avenor creates the task and drafts a reply for approval
- Real calendar and email integrations
- Bill, refund and appointment workflows with approval at every money step
- Spoken morning briefing and phone push notifications
- Remembered preferences such as "no meetings before 10"

## Team

Built by Falak Muzaffar with AI assistants.
