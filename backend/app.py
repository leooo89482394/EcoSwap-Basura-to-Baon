"""EcoSwap Canteen REST API (Flask + Supabase/PostgreSQL)."""
from __future__ import annotations

import csv
import io
import logging
import os
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from functools import wraps
from typing import Any, Callable

import jwt
from dotenv import load_dotenv
from flask import Flask, Response, g, jsonify, request
from flask_cors import CORS
from supabase import Client, create_client
from apscheduler.schedulers.background import BackgroundScheduler
from werkzeug.security import check_password_hash, generate_password_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))

FLASK_SECRET_KEY = os.getenv("FLASK_SECRET_KEY", "").strip()

if not FLASK_SECRET_KEY:
    raise RuntimeError("FLASK_SECRET_KEY is required")

app = Flask(__name__)
app.config["SECRET_KEY"] = FLASK_SECRET_KEY
app.config["JSON_SORT_KEYS"] = False
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

LOCAL_ORIGINS = [
    "http://localhost:5001", "http://localhost:5002", "http://localhost:5003", "http://localhost:5004",
    "http://127.0.0.1:5001", "http://127.0.0.1:5002", "http://127.0.0.1:5003", "http://127.0.0.1:5004",
]
# Set FRONTEND_ORIGINS in Vercel to the comma-separated production origins of
# the Student, Stall Owner, Point Manager, and Point Leader websites.
DEPLOYED_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv("FRONTEND_ORIGINS", "").split(",")
    if origin.strip()
]
ALLOWED_ORIGINS = LOCAL_ORIGINS + DEPLOYED_ORIGINS
CORS(app, resources={r"/api/*": {"origins": ALLOWED_ORIGINS}}, allow_headers=["Content-Type", "Authorization"],
     methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"], max_age=3600)

SUPABASE_URL = os.getenv("SUPABASE_URL", "").strip()
# Supabase's current server-side key is the Secret key (sb_secret_...).
# The legacy SERVICE_ROLE variable remains supported for existing projects.
SUPABASE_KEY = os.getenv("SUPABASE_SECRET_KEY", os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")).strip()
JWT_SECRET = FLASK_SECRET_KEY
DB: Client | None = None
if SUPABASE_URL and SUPABASE_KEY and "YOUR_" not in SUPABASE_URL and "YOUR_" not in SUPABASE_KEY:
    try:
        DB = create_client(SUPABASE_URL, SUPABASE_KEY)
    except Exception:
        logging.exception("Could not initialize Supabase client")


class APIError(Exception):
    def __init__(self, message: str, status: int = 400):
        self.message = message
        self.status = status
        super().__init__(message)


def ok(data: Any = None, status: int = 200, message: str | None = None):
    body: dict[str, Any] = {"success": True}
    if data is not None:
        body["data"] = data
    if message:
        body["message"] = message
    return jsonify(body), status


def fail(message: str, status: int = 400):
    return jsonify({"success": False, "error": message}), status


def get_db() -> Client:
    if DB is None:
        raise APIError("Supabase is not configured. Set SUPABASE_URL and SUPABASE_SECRET_KEY (or the legacy SUPABASE_SERVICE_ROLE_KEY).", 503)
    return DB


def execute(query):
    try:
        return query.execute().data or []
    except APIError:
        raise
    except Exception as exc:
        logging.exception("Supabase query failed")
        message = str(exc)
        if "duplicate key" in message.lower() or "23505" in message:
            raise APIError("That username, student ID, or stall number is already registered.", 409)
        lowered = message.lower()
        if "foreign key" in lowered:
            raise APIError("The selected record is no longer available.", 409)
        if "termination reason must" in lowered:
            raise APIError("Termination reason must be between 10 and 1000 characters.", 400)
        if "account not found" in lowered:
            raise APIError("Account not found.", 404)
        if "already terminated" in lowered:
            raise APIError("This account is already terminated.", 409)
        if "only the active point leader" in lowered:
            raise APIError("Only the active Point Leader can terminate accounts.", 403)
        if "point leader account cannot be terminated" in lowered or "point leader account is protected" in lowered:
            raise APIError("The Point Leader account is protected and cannot be edited or deleted.", 403)
        if "resolve all pending redemptions" in lowered:
            raise APIError("This Stall Owner has pending student redemptions. Fulfill or resolve them before terminating or permanently deleting the account.", 409)
        if "only stall owners and point managers" in lowered:
            raise APIError("Only Stall Owner and Point Manager accounts can self-delete.", 403)
        if "not authorized to manage this account type" in lowered:
            raise APIError("You are not authorized to manage this account type.", 403)
        raise APIError("The database request could not be completed. Check the Supabase setup and try again.", 500)


def one(table: str, **filters):
    query = get_db().table(table).select("*")
    for key, value in filters.items():
        query = query.eq(key, value)
    rows = execute(query.limit(1))
    return rows[0] if rows else None


def all_rows(table: str, order: str | None = None, descending: bool = True):
    query = get_db().table(table).select("*")
    if order:
        query = query.order(order, desc=descending)
    return execute(query)


def clean_text(value: Any, label: str, minimum: int = 1, maximum: int = 120) -> str:
    if not isinstance(value, str):
        raise APIError(f"{label} is required.")
    value = value.strip()
    if len(value) < minimum or len(value) > maximum:
        raise APIError(f"{label} must be between {minimum} and {maximum} characters.")
    return value


def clean_int(value: Any, label: str, minimum: int = 1, maximum: int = 100000) -> int:
    try:
        result = int(value)
    except (TypeError, ValueError):
        raise APIError(f"{label} must be a whole number.")
    if result < minimum or result > maximum:
        raise APIError(f"{label} must be between {minimum} and {maximum}.")
    return result


def password_hash(password: str) -> str:
    if not isinstance(password, str) or len(password) < 6 or len(password) > 128:
        raise APIError("Password must be at least 6 characters and no more than 128 characters.")
    return generate_password_hash(password, method="scrypt")


def make_token(user: dict[str, Any]) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user["id"], "role": user["role"], "iat": now,
        "exp": now + timedelta(hours=12), "iss": "ecoswap-canteen",
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def auth_required(*roles: str):
    def decorator(fn: Callable):
        @wraps(fn)
        def wrapped(*args, **kwargs):
            header = request.headers.get("Authorization", "")
            if not header.startswith("Bearer "):
                return fail("Please log in to continue.", 401)
            token = header[7:].strip()
            try:
                payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"], issuer="ecoswap-canteen")
            except jwt.ExpiredSignatureError:
                return fail("Your session has expired. Please log in again.", 401)
            except jwt.InvalidTokenError:
                return fail("Your session is invalid. Please log in again.", 401)
            try:
                user = one("users", id=payload.get("sub"))
            except APIError as exc:
                return fail(exc.message, exc.status)
            if not user or user.get("status") != "active":
                return fail("This account is no longer active. Please contact the Point Manager.", 401)
            if user.get("role") != payload.get("role"):
                return fail("Your session role is invalid. Please log in again.", 403)
            if roles and user.get("role") not in roles:
                return fail("You are not authorized to access this portal or action.", 403)
            g.current_user = user
            return fn(*args, **kwargs)
        return wrapped
    return decorator


def current_user() -> dict[str, Any]:
    return g.current_user


def user_profile(user_id: str):
    user = one("users", id=user_id)
    if not user:
        return None
    role = user["role"]
    profile = one("students", user_id=user_id) if role == "student" else None
    if role == "stall_owner":
        profile = one("stall_owners", user_id=user_id)
    # Never expose password_hash to a browser, even though it is one-way hashed.
    return {
        "id": user["id"],
        "role": user["role"],
        "username": user["username"],
        "name": user["name"],
        "status": user["status"],
        "created_at": user.get("created_at"),
        "profile": profile,
    }


def ensure_free_username(username: str):
    if one("users", username=username):
        raise APIError("That username is already in use.", 409)


def insert_user(role: str, username: str, name: str, password: str, status: str = "active"):
    user = {
        "id": str(uuid.uuid4()), "role": role, "username": username, "name": name,
        "password_hash": password_hash(password), "status": status,
    }
    rows = execute(get_db().table("users").insert(user))
    return rows[0] if rows else user


def rpc(name: str, params: dict[str, Any]):
    result = execute(get_db().rpc(name, params))
    # Supabase RPCs returning scalar or jsonb may not consistently be represented as lists.
    return result


def parse_iso_date(value: Any, label: str) -> str | None:
    if value in (None, ""):
        return None
    try:
        return date.fromisoformat(str(value)).isoformat()
    except ValueError:
        raise APIError(f"{label} must use YYYY-MM-DD format.")


def filter_by_range(table: str, date_field: str, start: str | None, end: str | None):
    query = get_db().table(table).select("*")
    if start:
        query = query.gte(date_field, f"{start}T00:00:00+00:00")
    if end:
        query = query.lte(date_field, f"{end}T23:59:59.999999+00:00")
    return execute(query.order(date_field, desc=True))


def build_report(report_type: str, start: str | None, end: str | None):
    if report_type not in ("overview", "students", "stalls"):
        raise APIError("Report type must be overview, students, or stalls.")
    submissions = filter_by_range("submissions", "verified_at", start, end)
    submissions = [r for r in submissions if r.get("status") == "verified"]
    redemptions = filter_by_range("redemptions", "created_at", start, end)
    redemptions = [r for r in redemptions if r.get("status") in ("pending", "fulfilled")]
    earned = sum(int(r.get("points_awarded") or 0) for r in submissions)
    redeemed = sum(int(r.get("points_cost_snapshot") or 0) for r in redemptions)
    materials = sum(int(r.get("quantity") or 0) for r in submissions)

    student_map: dict[str, dict[str, Any]] = {}
    for row in submissions:
        key = row.get("student_name") or "Former student"
        entry = student_map.setdefault(key, {"name": key, "materials_turned_in": 0, "points_earned": 0, "points_redeemed": 0, "redemptions": 0})
        entry["materials_turned_in"] += int(row.get("quantity") or 0)
        entry["points_earned"] += int(row.get("points_awarded") or 0)
    for row in redemptions:
        key = row.get("student_name") or "Former student"
        entry = student_map.setdefault(key, {"name": key, "materials_turned_in": 0, "points_earned": 0, "points_redeemed": 0, "redemptions": 0})
        entry["points_redeemed"] += int(row.get("points_cost_snapshot") or 0)
        entry["redemptions"] += 1

    stall_map: dict[str, dict[str, Any]] = {}
    for row in redemptions:
        key = row.get("stall_label") or "Former stall"
        entry = stall_map.setdefault(key, {"stall": key, "redemptions": 0, "items_distributed": 0, "points_redeemed": 0})
        entry["redemptions"] += 1
        entry["items_distributed"] += int(row.get("quantity") or 0) if row.get("status") == "fulfilled" else 0
        entry["points_redeemed"] += int(row.get("points_cost_snapshot") or 0)

    summary = {
        "report_type": report_type, "start_date": start, "end_date": end,
        "materials_collected": materials, "points_earned": earned,
        "points_redeemed": redeemed, "verified_submissions": len(submissions),
        "redemptions": len(redemptions), "students": list(student_map.values()),
        "stalls": list(stall_map.values()),
    }
    if report_type == "students":
        summary["stalls"] = []
    elif report_type == "stalls":
        summary["students"] = []
    return summary, submissions, redemptions


@app.errorhandler(APIError)
def handle_api_error(exc: APIError):
    return fail(exc.message, exc.status)


@app.errorhandler(404)
def not_found(_exc):
    return fail("The requested API endpoint was not found.", 404)


@app.errorhandler(405)
def method_not_allowed(_exc):
    return fail("This action is not available for the requested endpoint.", 405)


@app.errorhandler(Exception)
def handle_unexpected_error(exc: Exception):
    logging.exception("Unhandled API error", exc_info=exc)
    return fail("An unexpected server or database error occurred. Check the backend log and Supabase configuration.", 500)


@app.get("/api/health")
def health():
    if DB is None:
        return jsonify({"success": False, "api": "running", "supabase": "not_configured",
                        "message": "Add Supabase credentials to backend/.env."}), 503
    try:
        execute(DB.table("users").select("id").limit(1))
        return jsonify({"success": True, "api": "running", "supabase": "connected"})
    except APIError as exc:
        return jsonify({"success": False, "api": "running", "supabase": "error", "message": exc.message}), exc.status


# ------------------------------- Authentication -------------------------------
@app.post("/api/auth/register/student")
def register_student():
    data = request.get_json(silent=True) or {}
    student_id = clean_text(data.get("student_id"), "Student ID", 2, 40)
    name = clean_text(data.get("name"), "Full name", 2, 100)
    password = data.get("password")
    ensure_free_username(student_id)
    if one("students", student_id=student_id):
        raise APIError("That student ID is already registered.", 409)
    user = insert_user("student", student_id, name, password, "active")
    try:
        execute(get_db().table("students").insert({"user_id": user["id"], "student_id": student_id, "balance": 0}))
    except Exception:
        execute(get_db().table("users").delete().eq("id", user["id"]))
        raise
    return ok({"user": {"id": user["id"], "role": "student", "username": student_id}}, 201,
              "Student account created. You can now sign in.")


@app.post("/api/auth/register/stall-owner")
def register_stall_owner():
    data = request.get_json(silent=True) or {}
    username = clean_text(data.get("username"), "Username", 3, 40)
    name = clean_text(data.get("name"), "Full name", 2, 100)
    stall_number = clean_text(data.get("stall_number"), "Stall number", 1, 30)
    password = data.get("password")
    ensure_free_username(username)
    if one("stall_owners", stall_number=stall_number):
        raise APIError("That stall number is already registered.", 409)
    user = insert_user("stall_owner", username, name, password, "pending")
    try:
        execute(get_db().table("stall_owners").insert({
            "user_id": user["id"], "stall_number": stall_number, "status": "pending",
            "weekly_capital": 0, "week_start": None,
        }))
    except Exception:
        execute(get_db().table("users").delete().eq("id", user["id"]))
        raise
    return ok({"user": {"id": user["id"], "role": "stall_owner", "username": username}, "status": "pending"}, 201,
              "Registration submitted. Your account will be available after Point Manager approval.")


@app.post("/api/auth/login")
def login():
    data = request.get_json(silent=True) or {}
    username = clean_text(data.get("username"), "Username", 1, 120)
    password = data.get("password")
    portal_role = clean_text(data.get("portal_role"), "Portal role", 1, 30)
    if portal_role not in ("student", "stall_owner", "point_manager", "point_leader"):
        raise APIError("Invalid portal.")
    user = one("users", username=username)
    if not user or not isinstance(password, str) or not check_password_hash(user.get("password_hash", ""), password):
        raise APIError("Incorrect username or password.", 401)
    if user.get("role") != portal_role:
        raise APIError(f"This account is not authorized for the {portal_role.replace('_', ' ').title()} portal.", 403)
    if user.get("status") == "pending":
        raise APIError("Account pending approval. Please wait for the Point Manager.", 403)
    if user.get("status") != "active":
        raise APIError("This account is inactive. Please contact the Point Manager.", 403)
    return ok({"token": make_token(user), "user": {"id": user["id"], "username": user["username"],
              "name": user["name"], "role": user["role"]}}, message="Welcome back!")


@app.post("/api/auth/logout")
@auth_required("student", "stall_owner", "point_manager", "point_leader")
def logout():
    # JWTs are short-lived; the portal removes its token on logout.
    return ok(message="You have been logged out.")


@app.get("/api/me")
@auth_required("student", "stall_owner", "point_manager", "point_leader")
def me():
    user = current_user()
    return ok(user_profile(user["id"]))

# ------------------------- Stall Owner / Point Manager accounts -------------------------
@app.patch("/api/account/profile")
@auth_required("stall_owner", "point_manager")
def update_own_profile():
    data = request.get_json(silent=True) or {}
    name = clean_text(data.get("name"), "Full name", 2, 100)
    user = current_user()
    execute(get_db().table("users").update({"name": name}).eq("id", user["id"]))
    return ok({"name": name}, message="Your name has been updated.")


@app.patch("/api/account/password")
@auth_required("stall_owner", "point_manager")
def change_own_password():
    data = request.get_json(silent=True) or {}
    user = current_user()
    full = one("users", id=user["id"])
    old_password = data.get("current_password")
    if not isinstance(old_password, str) or not check_password_hash(full["password_hash"], old_password):
        raise APIError("Current password is incorrect.", 401)
    new_hash = password_hash(data.get("new_password"))
    execute(get_db().table("users").update({"password_hash": new_hash}).eq("id", user["id"]))
    return ok(message="Your password has been changed.")


@app.delete("/api/account/self")
@auth_required("stall_owner", "point_manager")
def delete_own_account():
    data = request.get_json(silent=True) or {}
    user = current_user()
    full = one("users", id=user["id"])
    password = data.get("current_password")
    if not isinstance(password, str) or not check_password_hash(full["password_hash"], password):
        raise APIError("Current password is incorrect.", 401)
    result = execute(get_db().rpc("manage_account_lifecycle", {
        "p_target_user_id": user["id"], "p_actor_id": user["id"],
        "p_action": "self_delete", "p_reason": "Account permanently deleted by its owner.",
    }))
    return ok(result, message="Your account has been permanently deleted.")


# ----------------------------------- Student -----------------------------------
@app.get("/api/student/dashboard")
@auth_required("student")
def student_dashboard():
    user = current_user()
    profile = one("students", user_id=user["id"]) or {}
    materials = execute(get_db().table("items").select("*").eq("type", "recyclable").eq("active", True).order("name"))
    stall_items = execute(get_db().table("items").select("*").eq("type", "stall_item").eq("active", True).order("name"))
    stalls = execute(get_db().table("stall_owners").select("*").eq("status", "approved"))
    users = execute(get_db().table("users").select("id,name").eq("role", "stall_owner").eq("status", "active"))
    user_names = {row["id"]: row["name"] for row in users}
    stalls_out = [{**s, "name": user_names.get(s["user_id"], "Canteen Stall")} for s in stalls]
    recent = execute(get_db().table("point_transactions").select("*").eq("wallet_user_id", user["id"]).order("created_at", desc=True).limit(5))
    pending = execute(get_db().table("submissions").select("id").eq("student_id", user["id"]).eq("status", "pending"))
    return ok({"profile": {"id": user["id"], "name": user["name"], "username": user["username"],
                           "student_id": profile.get("student_id"), "balance": profile.get("balance", 0)},
               "materials": materials, "stall_items": stall_items, "stalls": stalls_out,
               "recent_transactions": recent, "pending_submissions": len(pending)})


@app.post("/api/student/submissions")
@auth_required("student")
def student_create_submission():
    data = request.get_json(silent=True) or {}
    material_id = clean_text(data.get("material_id"), "Material", 1, 60)
    quantity = clean_int(data.get("quantity"), "Quantity", 1, 1000)
    item = one("items", id=material_id)
    if not item or item.get("type") != "recyclable" or not item.get("active"):
        raise APIError("Select an available recyclable material.")
    user = current_user()
    row = {
        "student_id": user["id"], "student_name": user["name"],
        "recyclable_item_id": item["id"], "material_name": item["name"],
        "quantity": quantity, "status": "pending", "points_awarded": 0,
    }
    result = execute(get_db().table("submissions").insert(row))
    return ok(result[0] if result else row, 201, "Turn-in recorded. Points will be added after Manager verification.")


@app.post("/api/student/redemptions")
@auth_required("student")
def student_redeem():
    data = request.get_json(silent=True) or {}
    stall_owner_id = clean_text(data.get("stall_owner_id"), "Stall", 1, 60)
    item_id = clean_text(data.get("item_id"), "Item", 1, 60)
    quantity = clean_int(data.get("quantity", 1), "Quantity", 1, 100)
    user = current_user()
    result = get_db().rpc("create_redemption", {
        "p_student_id": user["id"], "p_stall_owner_id": stall_owner_id,
        "p_item_id": item_id, "p_quantity": quantity,
    }).execute()
    payload = result.data
    return ok(payload, 201, "Redemption recorded. Show the pending order to the Stall Owner for item collection.")


@app.get("/api/student/transactions")
@auth_required("student")
def student_transactions():
    user = current_user()
    rows = execute(get_db().table("point_transactions").select("*").eq("wallet_user_id", user["id"]).eq("wallet_type", "student").order("created_at", desc=True))
    return ok(rows)


@app.get("/api/student/submissions")
@auth_required("student")
def student_submissions():
    user = current_user()
    return ok(execute(get_db().table("submissions").select("*").eq("student_id", user["id"]).order("created_at", desc=True)))


@app.patch("/api/student/profile")
@auth_required("student")
def student_update_profile():
    data = request.get_json(silent=True) or {}
    user = current_user()
    changes: dict[str, Any] = {}
    if "name" in data:
        changes["name"] = clean_text(data["name"], "Full name", 2, 100)
    if "student_id" in data:
        new_id = clean_text(data["student_id"], "Student ID", 2, 40)
        existing = one("users", username=new_id)
        if existing and existing["id"] != user["id"]:
            raise APIError("That student ID is already in use.", 409)
        changes["username"] = new_id
        execute(get_db().table("students").update({"student_id": new_id}).eq("user_id", user["id"]))
    if not changes:
        raise APIError("No profile changes were provided.")
    result = execute(get_db().table("users").update(changes).eq("id", user["id"]))
    return ok({"name": changes.get("name", user["name"]), "student_id": changes.get("username", user["username"])},
              message="Profile updated.")


@app.patch("/api/student/password")
@auth_required("student")
def student_change_password():
    data = request.get_json(silent=True) or {}
    old_password = data.get("current_password")
    new_password = data.get("new_password")
    user = current_user()
    full = one("users", id=user["id"])
    if not isinstance(old_password, str) or not check_password_hash(full["password_hash"], old_password):
        raise APIError("Current password is incorrect.", 401)
    new_hash = password_hash(new_password)
    execute(get_db().table("users").update({"password_hash": new_hash}).eq("id", user["id"]))
    return ok(message="Password changed successfully.")


@app.delete("/api/student/account")
@auth_required("student")
def student_delete_account():
    user = current_user()
    # Profile is physically deleted. Historical submissions/redemptions/ledger rows
    # retain their snapshots; their foreign keys are set to NULL by the schema.
    execute(get_db().table("users").delete().eq("id", user["id"]))
    return ok(message="Your account has been terminated and your student profile deleted.")


@app.post("/api/student/feedback")
@auth_required("student")
def student_feedback():
    return create_feedback("student")


def create_feedback(role: str):
    data = request.get_json(silent=True) or {}
    subject = clean_text(data.get("subject"), "Subject", 3, 120)
    message = clean_text(data.get("message"), "Message", 5, 3000)
    user = current_user()
    row = {"submitted_by": user["id"], "sender_name": user["name"], "sender_role": role,
           "subject": subject, "message": message, "status": "unread"}
    result = execute(get_db().table("feedback_reports").insert(row))
    return ok(result[0] if result else row, 201, "Feedback sent to the Point Manager and Point Leader.")


# ---------------------------------- Stall Owner ---------------------------------
@app.get("/api/stall/dashboard")
@auth_required("stall_owner")
def stall_dashboard():
    user = current_user()
    stall = one("stall_owners", user_id=user["id"]) or {}
    # Ensure a missed weekly rollover is applied before showing the wallet.
    execute(get_db().rpc("refresh_weekly_capital", {"p_manager_id": None, "p_force": False}))
    stall = one("stall_owners", user_id=user["id"]) or stall
    redemptions = execute(get_db().table("redemptions").select("*").eq("stall_owner_id", user["id"]).order("created_at", desc=True).limit(100))
    pending = sum(1 for r in redemptions if r.get("status") == "pending")
    return ok({"profile": {"id": user["id"], "name": user["name"], "username": user["username"],
                           "stall_number": stall.get("stall_number"), "status": stall.get("status"),
                           "weekly_capital": stall.get("weekly_capital", 0), "week_start": stall.get("week_start")},
               "redemptions": redemptions, "pending_redemptions": pending})


@app.get("/api/stall/redemptions")
@auth_required("stall_owner")
def stall_redemptions():
    user = current_user()
    return ok(execute(get_db().table("redemptions").select("*").eq("stall_owner_id", user["id"]).order("created_at", desc=True)))


@app.post("/api/stall/redemptions/<redemption_id>/fulfill")
@auth_required("stall_owner")
def stall_fulfill(redemption_id: str):
    result = get_db().rpc("fulfill_redemption", {"p_redemption_id": redemption_id, "p_stall_owner_id": current_user()["id"]}).execute()
    return ok(result.data, message="Item marked as handed over to the student.")


@app.post("/api/stall/feedback")
@auth_required("stall_owner")
def stall_feedback():
    return create_feedback("stall_owner")


# -------------------------------- Point Manager ---------------------------------
@app.get("/api/manager/dashboard")
@auth_required("point_manager")
def manager_dashboard():
    manager = current_user()
    execute(get_db().rpc("refresh_weekly_capital", {"p_manager_id": None, "p_force": False}))
    pending_stalls = execute(get_db().table("stall_owners").select("*").eq("status", "pending"))
    pending_submissions = execute(get_db().table("submissions").select("*").eq("status", "pending").order("created_at", desc=False))
    active_students = execute(get_db().table("users").select("id").eq("role", "student").eq("status", "active"))
    approved_stalls = execute(get_db().table("stall_owners").select("*").eq("status", "approved"))
    feedback = execute(get_db().table("feedback_reports").select("id").eq("status", "unread"))
    return ok({"manager": {"name": manager["name"]}, "pending_stalls": pending_stalls,
               "pending_submissions": pending_submissions, "active_students": len(active_students),
               "approved_stalls": approved_stalls, "unread_feedback": len(feedback)})


@app.get("/api/manager/stalls")
@auth_required("point_manager")
def manager_stalls():
    status = request.args.get("status")
    query = get_db().table("stall_owners").select("*").order("created_at", desc=True)
    if status in ("pending", "approved", "rejected", "terminated"):
        query = query.eq("status", status)
    stalls = execute(query)
    user_ids = [s["user_id"] for s in stalls]
    names = {}
    if user_ids:
        user_rows = execute(get_db().table("users").select("id,name,username,status").in_("id", user_ids))
        names = {u["id"]: u for u in user_rows}
    return ok([{**s, "user": names.get(s["user_id"], {})} for s in stalls])


@app.post("/api/manager/stalls/<stall_user_id>/decision")
@auth_required("point_manager")
def manager_stall_decision(stall_user_id: str):
    data = request.get_json(silent=True) or {}
    decision = data.get("decision")
    if decision not in ("approve", "reject"):
        raise APIError("Decision must be approve or reject.")
    stall = one("stall_owners", user_id=stall_user_id)
    if not stall or stall.get("status") != "pending":
        raise APIError("This stall registration is no longer pending.", 404)
    new_status = "approved" if decision == "approve" else "rejected"
    user_status = "active" if decision == "approve" else "rejected"
    execute(get_db().table("stall_owners").update({"status": new_status}).eq("user_id", stall_user_id))
    execute(get_db().table("users").update({"status": user_status}).eq("id", stall_user_id))
    if decision == "approve":
        execute(get_db().rpc("refresh_weekly_capital", {"p_manager_id": current_user()["id"], "p_force": False}))
    return ok(message=f"Stall registration {new_status}.")


@app.get("/api/manager/submissions")
@auth_required("point_manager")
def manager_submissions():
    status = request.args.get("status", "pending")
    query = get_db().table("submissions").select("*").order("created_at", desc=False)
    if status in ("pending", "verified", "rejected"):
        query = query.eq("status", status)
    return ok(execute(query))


@app.post("/api/manager/submissions/<submission_id>/verify")
@auth_required("point_manager")
def manager_verify_submission(submission_id: str):
    result = get_db().rpc("verify_recyclable_submission", {
        "p_submission_id": submission_id, "p_manager_id": current_user()["id"],
    }).execute()
    return ok(result.data, message="Materials verified and student points credited.")


@app.post("/api/manager/submissions/<submission_id>/reject")
@auth_required("point_manager")
def manager_reject_submission(submission_id: str):
    submission = one("submissions", id=submission_id)
    if not submission or submission.get("status") != "pending":
        raise APIError("This submission is no longer pending.", 404)
    execute(get_db().table("submissions").update({"status": "rejected", "verified_by": current_user()["id"],
        "verifier_name": current_user()["name"], "verified_at": datetime.now(timezone.utc).isoformat()}).eq("id", submission_id))
    return ok(message="Submission rejected. No points were awarded.")


@app.post("/api/manager/capital/refresh")
@auth_required("point_manager")
def manager_refresh_capital():
    result = get_db().rpc("refresh_weekly_capital", {"p_manager_id": current_user()["id"], "p_force": True}).execute()
    return ok({"refreshed_stalls": result.data}, message="Weekly stall capital refresh completed.")


@app.get("/api/manager/feedback")
@auth_required("point_manager")
def manager_feedback():
    return ok(all_rows("feedback_reports", "created_at"))


@app.post("/api/manager/feedback/<feedback_id>/status")
@auth_required("point_manager")
def manager_feedback_status(feedback_id: str):
    data = request.get_json(silent=True) or {}
    status = data.get("status")
    if status not in ("read", "resolved"):
        raise APIError("Status must be read or resolved.")
    if not one("feedback_reports", id=feedback_id):
        raise APIError("Feedback report not found.", 404)
    execute(get_db().table("feedback_reports").update({"status": status}).eq("id", feedback_id))
    return ok(message=f"Feedback marked as {status}.")


@app.post("/api/manager/reports")
@auth_required("point_manager")
def manager_generate_report():
    data = request.get_json(silent=True) or {}
    report_type = data.get("report_type", "overview")
    start = parse_iso_date(data.get("start_date"), "Start date")
    end = parse_iso_date(data.get("end_date"), "End date")
    if start and end and start > end:
        raise APIError("Start date cannot be after end date.")
    summary, _, _ = build_report(report_type, start, end)
    user = current_user()
    row = {"generated_by": user["id"], "generated_by_name": user["name"], "report_type": report_type,
           "start_date": start, "end_date": end, "summary": summary}
    result = execute(get_db().table("generated_reports").insert(row))
    return ok(result[0] if result else row, 201, "Report generated and saved.")


@app.get("/api/manager/reports")
@auth_required("point_manager")
def manager_reports():
    user = current_user()
    return ok(execute(get_db().table("generated_reports").select("*").eq("generated_by", user["id"]).order("created_at", desc=True)))


@app.get("/api/manager/reports.csv")
@auth_required("point_manager")
def manager_reports_csv():
    report_type = request.args.get("type", "overview")
    start = parse_iso_date(request.args.get("start_date"), "Start date")
    end = parse_iso_date(request.args.get("end_date"), "End date")
    summary, submissions, redemptions = build_report(report_type, start, end)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Activity", "Date", "Student", "Stall", "Item / Material", "Quantity", "Points", "Status", "Verified / Fulfilled By"])
    if report_type in ("overview", "students"):
        for row in submissions:
            writer.writerow(["Recyclable verification", row.get("verified_at", ""), row.get("student_name", ""), "",
                             row.get("material_name", ""), row.get("quantity", 0), row.get("points_awarded", 0),
                             row.get("status", ""), row.get("verifier_name", "")])
    if report_type in ("overview", "stalls"):
        for row in redemptions:
            writer.writerow(["Item redemption", row.get("created_at", ""), row.get("student_name", ""),
                             row.get("stall_label", ""), row.get("item_name", ""), row.get("quantity", 0),
                             row.get("points_cost_snapshot", 0), row.get("status", ""), ""])
    writer.writerow([])
    writer.writerow(["Summary", "Value"])
    for key in ("materials_collected", "points_earned", "points_redeemed", "verified_submissions", "redemptions"):
        writer.writerow([key, summary.get(key, 0)])
    filename = f"ecoswap-{report_type}-report-{date.today().isoformat()}.csv"
    return Response(output.getvalue(), mimetype="text/csv", headers={"Content-Disposition": f"attachment; filename={filename}"})


# -------------------------------- Point Leader ----------------------------------
@app.get("/api/leader/dashboard")
@auth_required("point_leader")
def leader_dashboard():
    managers = execute(get_db().table("users").select("id,name,username,status,created_at").eq("role", "point_manager").order("created_at", desc=True))
    items = all_rows("items", "type", False)
    stalls_pending = execute(get_db().table("stall_owners").select("user_id").eq("status", "pending"))
    unread = execute(get_db().table("feedback_reports").select("id").eq("status", "unread"))
    return ok({"managers": managers, "items": items, "pending_stalls": len(stalls_pending), "unread_feedback": len(unread)})


@app.get("/api/leader/items")
@auth_required("point_leader")
def leader_items():
    return ok(execute(get_db().table("items").select("*").order("type").order("name")))


@app.post("/api/leader/items")
@auth_required("point_leader")
def leader_create_item():
    data = request.get_json(silent=True) or {}
    item_type = data.get("type")
    if item_type not in ("recyclable", "stall_item"):
        raise APIError("Item type must be recyclable or stall_item.")
    name = clean_text(data.get("name"), "Item name", 2, 80)
    points = clean_int(data.get("points"), "Points", 1, 100000)
    if one("items", type=item_type, name=name):
        raise APIError("An item with that name already exists in this category.", 409)
    result = execute(get_db().table("items").insert({"type": item_type, "name": name, "points": points, "active": True}))
    return ok(result[0] if result else None, 201, "Item and point rate created.")


@app.patch("/api/leader/items/<item_id>")
@auth_required("point_leader")
def leader_update_item(item_id: str):
    data = request.get_json(silent=True) or {}
    item = one("items", id=item_id)
    if not item:
        raise APIError("Item not found.", 404)
    changes: dict[str, Any] = {}
    if "name" in data:
        changes["name"] = clean_text(data["name"], "Item name", 2, 80)
    if "points" in data:
        changes["points"] = clean_int(data["points"], "Points", 1, 100000)
    if "active" in data:
        if not isinstance(data["active"], bool):
            raise APIError("Active must be true or false.")
        changes["active"] = data["active"]
    if not changes:
        raise APIError("No item changes were provided.")
    result = execute(get_db().table("items").update(changes).eq("id", item_id))
    return ok(result[0] if result else None, message="Item updated. Existing transactions keep their recorded point values.")


@app.post("/api/leader/managers")
@auth_required("point_leader")
def leader_create_manager():
    data = request.get_json(silent=True) or {}
    username = clean_text(data.get("username"), "Username", 3, 40)
    name = clean_text(data.get("name"), "Full name", 2, 100)
    ensure_free_username(username)
    user = insert_user("point_manager", username, name, data.get("password"), "active")
    return ok({"id": user["id"], "username": user["username"], "name": user["name"]}, 201, "Point Manager account created.")


@app.get("/api/leader/managers")
@auth_required("point_leader")
def leader_managers():
    return ok(execute(get_db().table("users").select("id,name,username,status,created_at").eq("role", "point_manager").order("created_at", desc=True)))


@app.get("/api/leader/accounts")
@auth_required("point_leader")
def leader_accounts():
    """List non-Point-Leader accounts without exposing password hashes."""
    query = get_db().table("users").select("id,role,username,name,status,created_at").in_(
        "role", ["student", "stall_owner", "point_manager"]
    ).order("created_at", desc=True)
    accounts = execute(query)
    user_ids = [row["id"] for row in accounts]
    student_ids: dict[str, str] = {}
    stall_numbers: dict[str, str] = {}
    if user_ids:
        student_rows = execute(get_db().table("students").select("user_id,student_id").in_("user_id", user_ids))
        stall_rows = execute(get_db().table("stall_owners").select("user_id,stall_number,status,weekly_capital").in_("user_id", user_ids))
        student_ids = {row["user_id"]: row["student_id"] for row in student_rows}
        stall_numbers = {row["user_id"]: row["stall_number"] for row in stall_rows}
    return ok([
        {
            **row,
            "student_id": student_ids.get(row["id"]),
            "stall_number": stall_numbers.get(row["id"]),
        }
        for row in accounts
    ])


@app.get("/api/leader/termination-logs")
@auth_required("point_leader")
def leader_termination_logs():
    return ok(all_rows("account_termination_logs", "created_at"))


def manage_account_for_actor(target_user_id: str, data: dict[str, Any], action: str, allowed_actor: str, allowed_target: str):
    try:
        uuid.UUID(target_user_id)
    except (ValueError, TypeError, AttributeError):
        raise APIError("Invalid account ID.", 400)
    reason = clean_text(data.get("reason"), "Reason", 10, 1000)
    target = one("users", id=target_user_id)
    if not target or target.get("role") != allowed_target:
        raise APIError(f"{allowed_target.replace('_', ' ').title()} account not found.", 404)
    result = execute(get_db().rpc("manage_account_lifecycle", {
        "p_target_user_id": target_user_id, "p_actor_id": current_user()["id"],
        "p_action": action, "p_reason": reason,
    }))
    message = "Account terminated. Existing history is preserved." if action == "terminate" else "Account permanently deleted. Historical records retain their snapshots."
    return ok(result, message=message)


@app.post("/api/leader/accounts/<target_user_id>/terminate")
@auth_required("point_leader")
def leader_terminate_account(target_user_id: str):
    data = request.get_json(silent=True) or {}
    target = one("users", id=target_user_id)
    if not target or target.get("role") not in ("student", "stall_owner", "point_manager"):
        raise APIError("Account not found or cannot be managed.", 404)
    return manage_account_for_actor(target_user_id, data, "terminate", "point_leader", target["role"])


@app.post("/api/leader/managers/<manager_id>/terminate")
@auth_required("point_leader")
def leader_terminate_manager(manager_id: str):
    data = request.get_json(silent=True) or {}
    return manage_account_for_actor(manager_id, data, "terminate", "point_leader", "point_manager")


@app.delete("/api/leader/managers/<manager_id>")
@auth_required("point_leader")
def leader_delete_manager(manager_id: str):
    data = request.get_json(silent=True) or {}
    return manage_account_for_actor(manager_id, data, "delete", "point_leader", "point_manager")


@app.post("/api/manager/stalls/<stall_user_id>/terminate")
@auth_required("point_manager")
def manager_terminate_stall_owner(stall_user_id: str):
    data = request.get_json(silent=True) or {}
    return manage_account_for_actor(stall_user_id, data, "terminate", "point_manager", "stall_owner")


@app.delete("/api/manager/stalls/<stall_user_id>")
@auth_required("point_manager")
def manager_delete_stall_owner(stall_user_id: str):
    data = request.get_json(silent=True) or {}
    return manage_account_for_actor(stall_user_id, data, "delete", "point_manager", "stall_owner")


@app.get("/api/leader/reports")
@auth_required("point_leader")
def leader_reports():
    return ok(all_rows("generated_reports", "created_at"))


@app.get("/api/leader/feedback")
@auth_required("point_leader")
def leader_feedback():
    return ok(all_rows("feedback_reports", "created_at"))


@app.post("/api/leader/feedback/<feedback_id>/status")
@auth_required("point_leader")
def leader_feedback_status(feedback_id: str):
    data = request.get_json(silent=True) or {}
    status = data.get("status")
    if status not in ("read", "resolved"):
        raise APIError("Status must be read or resolved.")
    if not one("feedback_reports", id=feedback_id):
        raise APIError("Feedback report not found.", 404)
    execute(get_db().table("feedback_reports").update({"status": status}).eq("id", feedback_id))
    return ok(message=f"Feedback marked as {status}.")


@app.get("/api/leader/reports.csv")
@auth_required("point_leader")
def leader_reports_csv():
    report_type = request.args.get("type", "overview")
    start = parse_iso_date(request.args.get("start_date"), "Start date")
    end = parse_iso_date(request.args.get("end_date"), "End date")
    summary, submissions, redemptions = build_report(report_type, start, end)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Activity", "Date", "Student", "Stall", "Item / Material", "Quantity", "Points", "Status", "Verified By"])
    for row in submissions:
        writer.writerow(["Recyclable verification", row.get("verified_at", ""), row.get("student_name", ""), "", row.get("material_name", ""), row.get("quantity", 0), row.get("points_awarded", 0), row.get("status", ""), row.get("verifier_name", "")])
    for row in redemptions:
        writer.writerow(["Item redemption", row.get("created_at", ""), row.get("student_name", ""), row.get("stall_label", ""), row.get("item_name", ""), row.get("quantity", 0), row.get("points_cost_snapshot", 0), row.get("status", ""), ""])
    writer.writerow([])
    writer.writerow(["Summary", "Value"])
    for key in ("materials_collected", "points_earned", "points_redeemed", "verified_submissions", "redemptions"):
        writer.writerow([key, summary.get(key, 0)])
    return Response(output.getvalue(), mimetype="text/csv", headers={"Content-Disposition": f"attachment; filename=ecoswap-leader-{report_type}-{date.today().isoformat()}.csv"})


@app.get("/")
def root():
    return jsonify({"service": "EcoSwap Canteen API", "health": "/api/health"})


def start_weekly_scheduler():
    """Run the weekly capital reset every Monday, shortly after UTC week rollover.

    Request-time rollover checks are also kept in manager/stall dashboards and in
    the redemption RPC, so the rule still applies after a temporary API outage.
    """
    scheduler = BackgroundScheduler(timezone="UTC")

    def refresh_job():
        if DB is None:
            logging.warning("Weekly capital refresh skipped: Supabase is not configured")
            return
        try:
            result = DB.rpc("refresh_weekly_capital", {"p_manager_id": None, "p_force": False}).execute()
            logging.info("Weekly capital rollover completed; refreshed stalls: %s", result.data)
        except Exception:
            logging.exception("Scheduled weekly capital refresh failed")

    scheduler.add_job(refresh_job, "cron", day_of_week="mon", hour=0, minute=5,
                      id="ecoswap-weekly-capital", replace_existing=True)
    scheduler.start()
    return scheduler


if __name__ == "__main__":
    weekly_scheduler = start_weekly_scheduler()
    app.run(host="127.0.0.1", port=5000, debug=os.getenv("FLASK_DEBUG", "0") == "1", use_reloader=False)
