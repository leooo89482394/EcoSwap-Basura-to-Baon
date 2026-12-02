# EcoSwap Canteen (Basura-to-Baon)

EcoSwap is a role-separated campus recycling rewards system. Students submit recyclable materials, Point Managers verify submissions and award points, and students redeem points for canteen items from participating Stall Owners. A single Point Leader oversees the system.

## Project layout

```text
ecoswap/
├── backend/
│   ├── app.py                     # Flask REST API
│   ├── requirements.txt
│   ├── .python-version            # Vercel Python runtime
│   ├── .env.example               # Safe template; copy to .env locally
│   ├── supabase_schema.sql        # Complete first-time database schema
│   ├── account_lifecycle.sql      # Reference copy of lifecycle SQL
│   ├── seed_point_leader.py
│   └── test_smoke.py
├── frontend/
│   ├── student/
│   ├── stall-owner/
│   ├── point-manager/
│   ├── point-leader/
│   └── shared/                    # Canonical shared assets
├── sync_shared.py
├── run_all.bat
├── run_all.sh
├── README.md
└── VERCEL_DEPLOYMENT_GUIDE.md
```

Each portal has its own `index.html`, CSS, JavaScript, and `config.js`. The four portals use one shared Flask API and one Supabase PostgreSQL database.

## Requirements

- Python 3.11 or newer (Python 3.12 is configured for Vercel)
- A Supabase project
- Windows PowerShell/Command Prompt, macOS Terminal, or Linux shell

## Supabase first-time setup

1. Create a new Supabase project.
2. In Supabase, open **SQL Editor → New query**.
3. Open `backend/supabase_schema.sql`, copy the entire file, paste it into SQL Editor, and run it once on the new empty project.
4. In **Table Editor**, confirm the schema tables exist: `users`, `students`, `stall_owners`, `items`, `submissions`, `redemptions`, `point_transactions`, `feedback_reports`, `generated_reports`, and `account_termination_logs`.
5. In **Project Settings → API Keys**, copy the Project URL and the server-side **Secret key** (`sb_secret_...`). The old `service_role` key is also accepted by the code for backward compatibility.
6. Never put a Supabase Secret/service-role key in browser code, HTML, JavaScript, GitHub, screenshots, or chat. Use it only as a backend environment variable.

Do not run `account_lifecycle.sql` after running the complete `supabase_schema.sql`; the full schema already includes those account lifecycle objects. The separate file is retained as a reference/migration copy. Do not run the first-time schema over a database that already contains production data without reviewing the SQL first.

## Local setup on Windows

From the main `ecoswap` directory:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r backend\requirements.txt
```

Copy `backend/.env.example` to `backend/.env` and fill in:

```dotenv
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_SECRET_KEY=sb_secret_YOUR_SECRET_KEY
FLASK_SECRET_KEY=YOUR_LONG_RANDOM_PRIVATE_SECRET
POINT_LEADER_USERNAME=Ecoswap
POINT_LEADER_PASSWORD=CHANGE-THIS-INITIAL-PASSWORD
FLASK_DEBUG=0
```

Change the initial Point Leader password before creating the account. Then run:

```powershell
python backend\seed_point_leader.py
python backend\app.py
```

Check the API at `http://127.0.0.1:5000/api/health`.

For the complete local experience, stop the standalone backend and run `run_all.bat` from the project root. It starts the API and the four local portals:

| Service | Local URL |
|---|---|
| API | http://127.0.0.1:5000 |
| Student | http://127.0.0.1:5001 |
| Stall Owner | http://127.0.0.1:5002 |
| Point Manager | http://127.0.0.1:5003 |
| Point Leader | http://127.0.0.1:5004 |

## Production deployment

Follow `VERCEL_DEPLOYMENT_GUIDE.md`. Deploy the backend as one Vercel project with Root Directory `backend`. Deploy each static portal as its own Vercel project with its matching Root Directory under `frontend/`. All five projects connect to the same GitHub repository and the same Supabase database.

Before deploying each portal, set `window.ECOSWAP_API_URL` in that portal's `config.js` to the deployed backend URL ending in `/api`. Set the backend's `FRONTEND_ORIGINS` environment variable to the four exact frontend origins, comma-separated, with no paths or trailing slashes.

Vercel runs Flask as a serverless function. The in-process APScheduler job is only started by the local `python backend/app.py` entry point and does not run as a persistent scheduler in Vercel. The code also has request-time weekly rollover checks; if a guaranteed Monday 00:05 UTC scheduled job is required, configure a durable external scheduler or Supabase Cron rather than relying on the Flask process staying alive.

## Security checklist

- Keep real `.env` files out of Git; `.gitignore` excludes them.
- Use `SUPABASE_SECRET_KEY` only in the backend environment variables.
- Set a unique, long `FLASK_SECRET_KEY` in Vercel.
- Change the initial Point Leader password before seeding and before public launch.
- Configure only the four real frontend origins in `FRONTEND_ORIGINS`.
- Use HTTPS production domains and test each role's permissions before public use.
- Enable Supabase backups appropriate to the importance of your data.
- Do not share environment-variable screenshots containing secret values.
