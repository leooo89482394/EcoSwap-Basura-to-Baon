"""Create the single Point Leader account from backend/.env (idempotent)."""
import os
import sys
import uuid
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client
from werkzeug.security import generate_password_hash

BASE = Path(__file__).resolve().parent
load_dotenv(BASE / ".env")
url = os.getenv("SUPABASE_URL", "").strip()
key = os.getenv("SUPABASE_SECRET_KEY", os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")).strip()
username = os.getenv("POINT_LEADER_USERNAME", "Ecoswap").strip()
password = os.getenv("POINT_LEADER_PASSWORD", "Baon-to-Basura")
if not url or not key or "YOUR_" in url or "YOUR_" in key:
    print("ERROR: Configure SUPABASE_URL and SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY) in backend/.env first.")
    sys.exit(1)
if len(password) < 6:
    print("ERROR: POINT_LEADER_PASSWORD must be at least 6 characters.")
    sys.exit(1)

client = create_client(url, key)
existing = client.table("users").select("id,username,name").eq("role", "point_leader").limit(1).execute().data or []
if existing:
    leader = existing[0]
    print(f"Point Leader already exists (username: {leader['username']}). No second account was created.")
    sys.exit(0)

row = {
    "id": str(uuid.uuid4()), "role": "point_leader", "username": username,
    "name": "EcoSwap Point Leader", "password_hash": generate_password_hash(password, method="scrypt"),
    "status": "active",
}
client.table("users").insert(row).execute()
print(f"Point Leader created successfully. Username: {username}")
print("The password was stored as a Werkzeug scrypt hash.")
