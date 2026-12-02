-- EcoSwap Canteen / Basura-to-Baon
-- Run this whole file in Supabase SQL Editor using the project owner role.

create extension if not exists pgcrypto;

create table if not exists public.users (
    id uuid primary key default gen_random_uuid(),
    role text not null check (role in ('student','stall_owner','point_manager','point_leader')),
    username text not null unique,
    name text not null,
    password_hash text not null,
    status text not null default 'active' check (status in ('active','pending','rejected','terminated')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- Enforce a single Point Leader account at the database level.
create unique index if not exists one_point_leader_only
    on public.users ((role)) where role = 'point_leader';

create table if not exists public.students (
    user_id uuid primary key references public.users(id) on delete cascade,
    student_id text not null unique,
    balance integer not null default 0 check (balance >= 0),
    created_at timestamptz not null default now()
);

create table if not exists public.stall_owners (
    user_id uuid primary key references public.users(id) on delete cascade,
    stall_number text not null unique,
    status text not null default 'pending' check (status in ('pending','approved','rejected','terminated')),
    weekly_capital integer not null default 0 check (weekly_capital between 0 and 5000),
    week_start date,
    created_at timestamptz not null default now()
);

create table if not exists public.items (
    id uuid primary key default gen_random_uuid(),
    type text not null check (type in ('recyclable','stall_item')),
    name text not null,
    points integer not null check (points > 0),
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique(type, name)
);

create table if not exists public.submissions (
    id uuid primary key default gen_random_uuid(),
    student_id uuid references public.users(id) on delete set null,
    student_name text not null,
    recyclable_item_id uuid references public.items(id) on delete set null,
    material_name text not null,
    quantity integer not null check (quantity > 0),
    points_per_unit integer check (points_per_unit is null or points_per_unit > 0),
    points_awarded integer not null default 0 check (points_awarded >= 0),
    status text not null default 'pending' check (status in ('pending','verified','rejected')),
    verified_by uuid references public.users(id) on delete set null,
    verifier_name text,
    created_at timestamptz not null default now(),
    verified_at timestamptz
);

create table if not exists public.redemptions (
    id uuid primary key default gen_random_uuid(),
    student_id uuid references public.users(id) on delete set null,
    student_name text not null,
    stall_owner_id uuid references public.users(id) on delete set null,
    stall_label text not null,
    item_id uuid references public.items(id) on delete set null,
    item_name text not null,
    quantity integer not null check (quantity > 0),
    points_cost_snapshot integer not null check (points_cost_snapshot > 0),
    status text not null default 'pending' check (status in ('pending','fulfilled','cancelled')),
    created_at timestamptz not null default now(),
    fulfilled_at timestamptz
);

-- Each wallet movement is immutable audit history. wallet_user_id / actor_id become NULL
-- when a user is permanently deleted; labels preserve the historical record.
create table if not exists public.point_transactions (
    id uuid primary key default gen_random_uuid(),
    wallet_type text not null check (wallet_type in ('student','stall')),
    wallet_user_id uuid references public.users(id) on delete set null,
    wallet_label text not null,
    points_delta integer not null check (points_delta <> 0),
    cause text not null,
    actor_id uuid references public.users(id) on delete set null,
    actor_name text,
    related_type text,
    related_id uuid,
    created_at timestamptz not null default now()
);

create table if not exists public.feedback_reports (
    id uuid primary key default gen_random_uuid(),
    submitted_by uuid references public.users(id) on delete set null,
    sender_name text not null,
    sender_role text not null check (sender_role in ('student','stall_owner')),
    subject text not null,
    message text not null,
    status text not null default 'unread' check (status in ('unread','read','resolved')),
    created_at timestamptz not null default now()
);

create table if not exists public.generated_reports (
    id uuid primary key default gen_random_uuid(),
    generated_by uuid references public.users(id) on delete set null,
    generated_by_name text not null,
    report_type text not null check (report_type in ('overview','students','stalls')),
    start_date date,
    end_date date,
    summary jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

create index if not exists idx_users_role_status on public.users(role, status);
create index if not exists idx_submissions_status_created on public.submissions(status, created_at desc);
create index if not exists idx_redemptions_stall_status on public.redemptions(stall_owner_id, status, created_at desc);
create index if not exists idx_transactions_wallet_created on public.point_transactions(wallet_user_id, created_at desc);
create index if not exists idx_feedback_created on public.feedback_reports(created_at desc);
create index if not exists idx_reports_created on public.generated_reports(created_at desc);

-- updated_at helper
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

drop trigger if exists trg_users_updated_at on public.users;
create trigger trg_users_updated_at before update on public.users
for each row execute function public.set_updated_at();
drop trigger if exists trg_items_updated_at on public.items;
create trigger trg_items_updated_at before update on public.items
for each row execute function public.set_updated_at();

-- Weekly capital resets on Monday 00:00 UTC. Unused capital never stacks.
-- A transaction is logged for the difference between the old and refreshed balance.
create or replace function public.refresh_weekly_capital(p_manager_id uuid default null, p_force boolean default false)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    v_week_start date := date_trunc('week', now())::date;
    v_stall record;
    v_delta integer;
    v_count integer := 0;
    v_actor_name text := 'System';
begin
    if p_manager_id is not null then
        select name into v_actor_name from public.users
        where id = p_manager_id and role = 'point_manager' and status = 'active';
        if v_actor_name is null then
            raise exception 'Only an active Point Manager can manually refresh capital';
        end if;
    end if;

    for v_stall in
        select so.user_id, so.stall_number, so.weekly_capital, so.week_start, u.name
        from public.stall_owners so
        join public.users u on u.id = so.user_id
        where so.status = 'approved' and u.status = 'active'
        for update of so
    loop
        if p_force or v_stall.week_start is null or v_stall.week_start < v_week_start then
            v_delta := 5000 - v_stall.weekly_capital;
            update public.stall_owners
                set weekly_capital = 5000, week_start = v_week_start
                where user_id = v_stall.user_id;
            if v_delta <> 0 then
                insert into public.point_transactions
                    (wallet_type, wallet_user_id, wallet_label, points_delta, cause, actor_id, actor_name, related_type)
                values
                    ('stall', v_stall.user_id, 'Stall ' || v_stall.stall_number,
                     v_delta, 'Weekly capital refresh to 5,000 points', p_manager_id, v_actor_name, 'weekly_refresh');
            end if;
            v_count := v_count + 1;
        end if;
    end loop;
    return v_count;
end;
$$;

-- Verify a student submission atomically using the current rate. The rate and awarded
-- points are snapshotted so later rate edits do not rewrite history.
create or replace function public.verify_recyclable_submission(p_submission_id uuid, p_manager_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_submission public.submissions%rowtype;
    v_item public.items%rowtype;
    v_manager_name text;
    v_student_name text;
    v_points integer;
    v_balance integer;
begin
    select name into v_manager_name from public.users
      where id = p_manager_id and role = 'point_manager' and status = 'active';
    if v_manager_name is null then raise exception 'Only an active Point Manager can verify materials'; end if;

    select * into v_submission from public.submissions where id = p_submission_id for update;
    if not found then raise exception 'Submission not found'; end if;
    if v_submission.status <> 'pending' then raise exception 'This submission has already been processed'; end if;
    if v_submission.student_id is null then raise exception 'Student account is no longer available'; end if;

    select * into v_item from public.items
      where id = v_submission.recyclable_item_id and type = 'recyclable' and active = true;
    if not found then raise exception 'This recyclable type is inactive or unavailable'; end if;

    select name into v_student_name from public.users where id = v_submission.student_id and role = 'student' and status = 'active';
    if v_student_name is null then raise exception 'Student account is not active'; end if;

    select balance into v_balance from public.students where user_id = v_submission.student_id for update;
    if not found then raise exception 'Student wallet not found'; end if;

    v_points := v_item.points * v_submission.quantity;
    update public.students set balance = balance + v_points where user_id = v_submission.student_id returning balance into v_balance;
    update public.submissions
      set status = 'verified', points_per_unit = v_item.points, points_awarded = v_points,
          verified_by = p_manager_id, verifier_name = v_manager_name, verified_at = now()
      where id = p_submission_id;
    insert into public.point_transactions
      (wallet_type, wallet_user_id, wallet_label, points_delta, cause, actor_id, actor_name, related_type, related_id)
    values
      ('student', v_submission.student_id, v_student_name, v_points,
       '+' || v_points || ' pts: ' || v_submission.quantity || ' ' || v_item.name || ' verified by ' || v_manager_name,
       p_manager_id, v_manager_name, 'submission', p_submission_id);

    return jsonb_build_object('submission_id', p_submission_id, 'points_awarded', v_points, 'student_balance', v_balance);
end;
$$;

-- A redemption reserves stall capital immediately to prevent overspending while an
-- order is waiting to be handed over. Both wallets are updated in one DB transaction.
create or replace function public.create_redemption(
    p_student_id uuid, p_stall_owner_id uuid, p_item_id uuid, p_quantity integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_student public.users%rowtype;
    v_stall_user public.users%rowtype;
    v_student_wallet public.students%rowtype;
    v_stall public.stall_owners%rowtype;
    v_item public.items%rowtype;
    v_cost integer;
    v_redemption_id uuid;
    v_new_student_balance integer;
    v_new_stall_capital integer;
begin
    if p_quantity is null or p_quantity < 1 or p_quantity > 100 then raise exception 'Quantity must be between 1 and 100'; end if;
    perform public.refresh_weekly_capital(null);

    select * into v_student from public.users where id = p_student_id and role = 'student' and status = 'active';
    if not found then raise exception 'Student account is not active'; end if;
    select * into v_stall_user from public.users where id = p_stall_owner_id and role = 'stall_owner' and status = 'active';
    if not found then raise exception 'Stall Owner account is not approved'; end if;
    select * into v_item from public.items where id = p_item_id and type = 'stall_item' and active = true;
    if not found then raise exception 'This item is unavailable'; end if;

    select * into v_student_wallet from public.students where user_id = p_student_id for update;
    select * into v_stall from public.stall_owners where user_id = p_stall_owner_id and status = 'approved' for update;
    if not found then raise exception 'Stall is not approved'; end if;

    v_cost := v_item.points * p_quantity;
    if v_student_wallet.balance < v_cost then raise exception 'Not enough points'; end if;
    if v_stall.weekly_capital < v_cost then raise exception 'This stall has insufficient weekly capital'; end if;

    update public.students set balance = balance - v_cost where user_id = p_student_id returning balance into v_new_student_balance;
    update public.stall_owners set weekly_capital = weekly_capital - v_cost where user_id = p_stall_owner_id returning weekly_capital into v_new_stall_capital;

    insert into public.redemptions
      (student_id, student_name, stall_owner_id, stall_label, item_id, item_name, quantity, points_cost_snapshot, status)
    values
      (p_student_id, v_student.name, p_stall_owner_id, 'Stall ' || v_stall.stall_number,
       p_item_id, v_item.name, p_quantity, v_cost, 'pending')
    returning id into v_redemption_id;

    insert into public.point_transactions
      (wallet_type, wallet_user_id, wallet_label, points_delta, cause, actor_id, actor_name, related_type, related_id)
    values
      ('student', p_student_id, v_student.name, -v_cost,
       '-' || v_cost || ' pts: redeemed ' || v_item.name || ' at Stall ' || v_stall.stall_number,
       p_student_id, v_student.name, 'redemption', v_redemption_id),
      ('stall', p_stall_owner_id, 'Stall ' || v_stall.stall_number, -v_cost,
       '-' || v_cost || ' pts: reserved for ' || v_item.name || ' redemption by ' || v_student.name,
       p_student_id, v_student.name, 'redemption', v_redemption_id);

    return jsonb_build_object('redemption_id', v_redemption_id, 'points_spent', v_cost,
        'student_balance', v_new_student_balance, 'stall_capital', v_new_stall_capital);
end;
$$;

create or replace function public.fulfill_redemption(p_redemption_id uuid, p_stall_owner_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_redemption public.redemptions%rowtype;
    v_stall_name text;
begin
    select name into v_stall_name from public.users
      where id = p_stall_owner_id and role = 'stall_owner' and status = 'active';
    if v_stall_name is null then raise exception 'Stall Owner account is not active'; end if;
    select * into v_redemption from public.redemptions where id = p_redemption_id for update;
    if not found then raise exception 'Redemption not found'; end if;
    if v_redemption.stall_owner_id <> p_stall_owner_id then raise exception 'You cannot process another stall''s redemption'; end if;
    if v_redemption.status <> 'pending' then raise exception 'This redemption has already been processed'; end if;
    update public.redemptions set status = 'fulfilled', fulfilled_at = now() where id = p_redemption_id;
    return jsonb_build_object('redemption_id', p_redemption_id, 'status', 'fulfilled');
end;
$$;

-- Keep direct RPC access restricted to the backend service role.
revoke all on function public.refresh_weekly_capital(uuid, boolean) from public, anon, authenticated;
revoke all on function public.verify_recyclable_submission(uuid, uuid) from public, anon, authenticated;
revoke all on function public.create_redemption(uuid, uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.fulfill_redemption(uuid, uuid) from public, anon, authenticated;
grant execute on function public.refresh_weekly_capital(uuid, boolean) to service_role;
grant execute on function public.verify_recyclable_submission(uuid, uuid) to service_role;
grant execute on function public.create_redemption(uuid, uuid, uuid, integer) to service_role;
grant execute on function public.fulfill_redemption(uuid, uuid) to service_role;

-- RLS is enabled on every application table. The backend uses the service_role key;
-- never expose that key in a browser or commit a real .env file.
alter table public.users enable row level security;
alter table public.students enable row level security;
alter table public.stall_owners enable row level security;
alter table public.items enable row level security;
alter table public.submissions enable row level security;
alter table public.redemptions enable row level security;
alter table public.point_transactions enable row level security;
alter table public.feedback_reports enable row level security;
alter table public.generated_reports enable row level security;

-- The service-role backend requires SQL privileges as well as RLS bypass.
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;

-- Sample recyclable types and canteen items. These are editable by the Point Leader.
insert into public.items(type, name, points, active) values
    ('recyclable','Plastic bottles',5,true),
    ('recyclable','Aluminum cans',8,true),
    ('recyclable','Paper',2,true),
    ('recyclable','Cartons',3,true),
    ('stall_item','Water',10,true),
    ('stall_item','Softdrinks',15,true),
    ('stall_item','Biscuits',10,true),
    ('stall_item','Chips',12,true),
    ('stall_item','Notebook',35,true),
    ('stall_item','Pencil',5,true),
    ('stall_item','Pen',8,true),
    ('stall_item','Ruler',12,true),
    ('stall_item','Eraser',5,true)
on conflict(type, name) do nothing;

comment on table public.point_transactions is 'Immutable audit ledger for student and stall wallet changes; points_delta is signed.';
comment on table public.redemptions is 'Stall capital is reserved at redemption time; fulfillment only confirms item handover.';


-- Account lifecycle audit. Permanent deletion detaches the account FK but keeps snapshots.
create table if not exists public.account_termination_logs (
    id uuid primary key default gen_random_uuid(),
    target_user_id uuid references public.users(id) on delete set null,
    target_role text not null check (target_role in ('student','stall_owner','point_manager')),
    target_username text not null,
    target_name text not null,
    action_type text not null default 'terminated' check (action_type in ('terminated','permanently_deleted')),
    reason text not null check (length(btrim(reason)) between 10 and 1000),
    terminated_by uuid references public.users(id) on delete set null,
    terminated_by_name text not null,
    created_at timestamptz not null default now()
);
create index if not exists idx_account_termination_logs_created on public.account_termination_logs(created_at desc);
create index if not exists idx_account_termination_logs_target on public.account_termination_logs(target_user_id, created_at desc);
alter table public.account_termination_logs enable row level security;
grant all privileges on public.account_termination_logs to service_role;

-- One lifecycle function enforces who can manage which account type.
-- Point Managers may terminate/delete Stall Owners; Point Leaders may terminate/delete Point Managers
-- and terminate other non-leader accounts through the leader account-management endpoint.
-- Users may permanently delete only their own Stall Owner or Point Manager account.
create or replace function public.manage_account_lifecycle(
    p_target_user_id uuid,
    p_actor_id uuid,
    p_action text,
    p_reason text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    v_actor public.users%rowtype;
    v_target public.users%rowtype;
    v_reason text := btrim(coalesce(p_reason,''));
    v_action_type text;
begin
    if p_action not in ('terminate','delete','self_delete') then raise exception 'Invalid account action'; end if;
    if length(v_reason) < 10 or length(v_reason) > 1000 then raise exception 'Termination reason must be between 10 and 1000 characters'; end if;
    select * into v_actor from public.users where id=p_actor_id and status='active' for update;
    if not found then raise exception 'Actor account not found or inactive'; end if;
    select * into v_target from public.users where id=p_target_user_id for update;
    if not found then raise exception 'Account not found'; end if;
    if v_target.role='point_leader' then raise exception 'The Point Leader account is protected'; end if;

    if p_action='self_delete' then
        if v_actor.id <> v_target.id or v_actor.role not in ('stall_owner','point_manager') then
            raise exception 'Only Stall Owners and Point Managers may delete their own accounts';
        end if;
        if v_target.role='stall_owner' and exists(select 1 from public.redemptions where stall_owner_id=v_target.id and status='pending') then
            raise exception 'Resolve all pending redemptions before deleting this Stall Owner account';
        end if;
        v_action_type := 'permanently_deleted';
    else
        if v_actor.id=v_target.id then raise exception 'You cannot manage your own account through this action'; end if;
        if v_actor.role='point_manager' and v_target.role='stall_owner' then
            null;
        elsif v_actor.role='point_leader' and v_target.role in ('student','stall_owner','point_manager') then
            null;
        else
            raise exception 'You are not authorized to manage this account type';
        end if;
        if p_action='terminate' and v_target.status='terminated' then raise exception 'This account is already terminated'; end if;
        if p_action='delete' and v_target.role='stall_owner' and exists(select 1 from public.redemptions where stall_owner_id=v_target.id and status='pending') then
            raise exception 'Resolve all pending redemptions before permanently deleting this Stall Owner account';
        end if;
        v_action_type := case when p_action='terminate' then 'terminated' else 'permanently_deleted' end;
    end if;

    insert into public.account_termination_logs(target_user_id,target_role,target_username,target_name,action_type,reason,terminated_by,terminated_by_name)
    values(v_target.id,v_target.role,v_target.username,v_target.name,v_action_type,v_reason,v_actor.id,v_actor.name);

    if p_action='terminate' then
        update public.users set status='terminated',updated_at=now() where id=v_target.id;
        if v_target.role='stall_owner' then update public.stall_owners set status='terminated' where user_id=v_target.id; end if;
    else
        delete from public.users where id=v_target.id;
    end if;
    return jsonb_build_object('user_id',v_target.id,'role',v_target.role,'username',v_target.username,'name',v_target.name,'action',v_action_type);
end;
$$;
revoke all on function public.manage_account_lifecycle(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.manage_account_lifecycle(uuid,uuid,text,text) to service_role;

-- Protect the single Point Leader identity from profile/password edits and deletion.
create or replace function public.protect_point_leader_identity()
returns trigger language plpgsql as $$
begin
    if tg_op='DELETE' then
        if old.role='point_leader' then raise exception 'The Point Leader account cannot be deleted'; end if;
        return old;
    end if;
    if old.role='point_leader' and (
        new.name is distinct from old.name or
        new.username is distinct from old.username or
        new.password_hash is distinct from old.password_hash
    ) then
        raise exception 'The Point Leader name, username, and password cannot be changed through account management';
    end if;
    return new;
end;
$$;
drop trigger if exists trg_protect_point_leader_identity on public.users;
create trigger trg_protect_point_leader_identity before update or delete on public.users
for each row execute function public.protect_point_leader_identity();
