-- Existing sessions can predate the personal-password requirement, even if their daily grant is gone.
alter table circle_private.daily_login_settings
  add column sessions_valid_after timestamptz not null default clock_timestamp();

create table circle_private.member_session_cutoffs (
  user_id uuid primary key,
  valid_after timestamptz not null
);
alter table circle_private.member_session_cutoffs enable row level security;
revoke all on circle_private.member_session_cutoffs from public, anon, authenticated, service_role;

create function circle_private.advance_mode_session_cutoff() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.sessions_valid_after := greatest(old.sessions_valid_after, clock_timestamp());
  return new;
end
$$;

create trigger daily_login_mode_session_cutoff
before update of enabled on circle_private.daily_login_settings
for each row when (old.enabled is distinct from new.enabled)
execute function circle_private.advance_mode_session_cutoff();

create function circle_private.revoke_member_sessions() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    -- An existing cutoff marks a returning member. First-time approvals keep their normal flow.
    update circle_private.member_session_cutoffs
      set valid_after = greatest(valid_after, clock_timestamp())
      where user_id = new.user_id;
  else
    insert into circle_private.member_session_cutoffs(user_id, valid_after)
      values (old.user_id, clock_timestamp())
    on conflict (user_id) do update
      set valid_after = greatest(circle_private.member_session_cutoffs.valid_after, excluded.valid_after);
  end if;
  return null;
end
$$;

create trigger daily_login_mapping_session_cutoff
after delete on circle_private.daily_login_accounts
for each row execute function circle_private.revoke_member_sessions();

create trigger daily_login_mapping_reassignment_cutoff
after update of user_id on circle_private.daily_login_accounts
for each row when (old.user_id is distinct from new.user_id)
execute function circle_private.revoke_member_sessions();

create trigger circle_membership_status_session_cutoff
after update of status on public.circle_members
for each row when (old.status is distinct from new.status)
execute function circle_private.revoke_member_sessions();

create trigger circle_membership_session_cutoff
after insert or delete on public.circle_members
for each row execute function circle_private.revoke_member_sessions();

create function circle_private.session_is_current(account_id uuid, session_uuid uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from auth.sessions s
    cross join circle_private.daily_login_settings settings
    left join circle_private.member_session_cutoffs m on m.user_id = s.user_id
    where settings.singleton and s.id = session_uuid and s.user_id = account_id
      and s.created_at > greatest(settings.sessions_valid_after, m.valid_after)
      and (s.not_after is null or s.not_after > now())
      and not exists (select 1 from circle_private.revoked_sessions r where r.session_id = s.id)
  );
$$;

revoke execute on function circle_private.advance_mode_session_cutoff(),
  circle_private.revoke_member_sessions(), circle_private.session_is_current(uuid,uuid)
  from public, anon, authenticated, service_role;

create or replace function circle_private.member_role(require_gate boolean default true)
returns public.circle_role language sql stable security definer set search_path = '' as $$
  select m.role from public.circle_members m
  where m.user_id = auth.uid() and m.status = 'active'
    and circle_private.session_is_current(m.user_id, circle_private.session_id())
    and (not require_gate or case when (select enabled from circle_private.daily_login_settings where singleton)
      then exists (select 1 from circle_private.daily_login_sessions d
        where d.session_id = circle_private.session_id() and d.user_id = m.user_id and d.expires_at > now())
      else not exists (select 1 from circle_private.gate_settings) or exists (
        select 1 from circle_private.gate_sessions g join circle_private.gate_settings settings
          on settings.phrase_hash = g.gate_hash where g.session_id = circle_private.session_id()
          and g.access_day = (now() at time zone 'Asia/Shanghai')::date)
      end);
$$;

-- Legacy refresh also rejects superseded sessions. Membership approval stays a separate check.
create function public.circle_session_current() returns boolean
language sql stable security definer set search_path = '' as $$
  select circle_private.session_is_current(auth.uid(), circle_private.session_id());
$$;
revoke execute on function public.circle_session_current() from public, anon, service_role;
grant execute on function public.circle_session_current() to authenticated;

create or replace function public.circle_check_daily_login(login_name text, password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  checked_at timestamptz := statement_timestamp();
  current_day date := circle_private.daily_login_day(checked_at);
  account_id uuid;
  account_email text;
  attempts_used integer;
begin
  if (select enabled from circle_private.daily_login_settings where singleton) is distinct from true then
    raise sqlstate 'PT503' using message = 'Username sign-in is unavailable.';
  end if;
  if login_name is null or login_name !~ '^[a-z0-9][a-z0-9_.-]{2,31}$'
    or password is null or octet_length(password) not between 1 and 1024 then return null; end if;
  select a.user_id, u.email into account_id, account_email
    from circle_private.daily_login_accounts a
    join public.circle_members m on m.user_id = a.user_id and m.status = 'active'
    join auth.users u on u.id = a.user_id and u.email_confirmed_at is not null
    where a.username = login_name
    for share of a, m, u;
  if account_email is null then return null; end if;

  insert into circle_private.daily_login_attempts(user_id, opened_at, attempts) values (account_id, now(), 1)
  on conflict (user_id) do update set
    attempts = case when circle_private.daily_login_attempts.opened_at <= now() - interval '15 minutes'
                    then 1 else least(circle_private.daily_login_attempts.attempts + 1, 6) end,
    opened_at = case when circle_private.daily_login_attempts.opened_at <= now() - interval '15 minutes'
                     then now() else circle_private.daily_login_attempts.opened_at end
  returning attempts into attempts_used;
  if attempts_used > 5 then return jsonb_build_object('limited',true); end if;
  if circle_private.verify_daily_password(password,current_day) is distinct from true then return null; end if;
  return jsonb_build_object('user_id',account_id,'email',account_email,'checked_at',checked_at);
end
$$;

-- Retire the signature used by the former shared-password-only server.
drop function public.circle_grant_daily_session(uuid,uuid,date,text);

create function public.circle_grant_daily_session(
  target_user uuid, target_session uuid, login_name text, checked_at timestamptz
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  access_day date := circle_private.daily_login_day(checked_at);
  mode_cutoff timestamptz;
begin
  -- Hold the mode row through grant commit so switching modes cannot miss an in-flight grant.
  select sessions_valid_after into mode_cutoff
    from circle_private.daily_login_settings where singleton and enabled for share;
  if not found or checked_at is null or checked_at <= mode_cutoff
    or access_day is distinct from circle_private.daily_login_day(clock_timestamp())
    then return false; end if;

  perform 1 from circle_private.daily_login_accounts a
    join public.circle_members m on m.user_id = a.user_id and m.status = 'active'
    join auth.users u on u.id = a.user_id and u.email is not null and u.email_confirmed_at is not null
    join auth.sessions s on s.user_id = a.user_id
    where a.username = login_name and a.user_id = target_user and s.id = target_session
      and s.created_at >= checked_at
    for share of a, m, u, s;
  if not found then return false; end if;

  -- Re-read the cutoff once the mapping and membership are locked, including a delete/re-add.
  if exists (select 1 from circle_private.member_session_cutoffs
      where user_id = target_user and valid_after >= checked_at)
    or not circle_private.session_is_current(target_user, target_session)
    or access_day is distinct from circle_private.daily_login_day(clock_timestamp())
    then return false; end if;

  insert into circle_private.daily_login_sessions(session_id,user_id,expires_at)
  values (target_session,target_user,(access_day + 1)::timestamp at time zone 'Asia/Shanghai')
  on conflict (session_id) do nothing;
  delete from circle_private.daily_login_attempts where user_id = target_user;
  return true;
end
$$;

revoke execute on function public.circle_check_daily_login(text,text),
  public.circle_grant_daily_session(uuid,uuid,text,timestamptz) from public, anon, authenticated;
grant execute on function public.circle_check_daily_login(text,text),
  public.circle_grant_daily_session(uuid,uuid,text,timestamptz) to service_role;
