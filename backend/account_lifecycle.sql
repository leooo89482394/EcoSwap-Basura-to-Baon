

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
