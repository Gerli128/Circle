create table circle_private.daily_login_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into circle_private.daily_login_settings default values;

create table circle_private.daily_login_accounts (
  username text primary key check (username ~ '^[a-z0-9][a-z0-9_.-]{2,31}$'),
  user_id uuid not null unique references public.circle_members(user_id) on delete cascade
);
create table circle_private.daily_login_attempts (
  user_id uuid primary key references circle_private.daily_login_accounts(user_id) on delete cascade,
  opened_at timestamptz not null,
  attempts integer not null
);
create table circle_private.daily_login_sessions (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  user_id uuid not null references circle_private.daily_login_accounts(user_id) on delete cascade,
  expires_at timestamptz not null
);
alter table circle_private.daily_login_settings enable row level security;
alter table circle_private.daily_login_accounts enable row level security;
alter table circle_private.daily_login_attempts enable row level security;
alter table circle_private.daily_login_sessions enable row level security;
revoke all on circle_private.daily_login_settings, circle_private.daily_login_accounts,
  circle_private.daily_login_attempts, circle_private.daily_login_sessions from public, anon, authenticated;

-- Install the approved implementation privately before enabling username login.
create function circle_private.verify_daily_password(password text, shanghai_day date)
returns boolean language sql stable set search_path = '' as $$ select false $$;
revoke execute on function circle_private.verify_daily_password(text,date) from public, anon, authenticated;

create or replace function circle_private.member_role(require_gate boolean default true)
returns public.circle_role language sql stable security definer set search_path = '' as $$
  select m.role from public.circle_members m
  where m.user_id = auth.uid() and m.status = 'active'
    and exists (select 1 from auth.sessions s
      where s.id = circle_private.session_id() and s.user_id = m.user_id
        and (s.not_after is null or s.not_after > now()))
    and not exists (select 1 from circle_private.revoked_sessions r where r.session_id = circle_private.session_id())
    and (not require_gate or case when (select enabled from circle_private.daily_login_settings where singleton)
      then exists (select 1 from circle_private.daily_login_sessions d
        where d.session_id = circle_private.session_id() and d.user_id = m.user_id and d.expires_at > now())
      else not exists (select 1 from circle_private.gate_settings) or exists (
        select 1 from circle_private.gate_sessions g join circle_private.gate_settings settings
          on settings.phrase_hash = g.gate_hash where g.session_id = circle_private.session_id()
          and g.access_day = (now() at time zone 'Asia/Shanghai')::date)
      end);
$$;

create function public.circle_check_daily_login(login_name text, password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  current_day date := (now() at time zone 'Asia/Shanghai')::date;
  account_id uuid;
  account_email text;
  attempts_used integer;
begin
  if (select enabled from circle_private.daily_login_settings where singleton) is distinct from true then
    raise sqlstate 'PT503' using message = 'Username sign-in is unavailable.';
  end if;
  if login_name is null or login_name !~ '^[a-z0-9][a-z0-9_.-]{2,31}$'
    or password is null or octet_length(password) not between 1 and 1024 then return null; end if;
  select a.user_id, u.email into account_id, account_email from circle_private.daily_login_accounts a
    join public.circle_members m on m.user_id = a.user_id and m.status = 'active'
    join auth.users u on u.id = a.user_id and u.email_confirmed_at is not null
    where a.username = login_name;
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
  return jsonb_build_object('user_id',account_id,'email',account_email,'access_day',current_day);
end
$$;

create function public.circle_grant_daily_session(target_user uuid, target_session uuid, access_day date) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if (select enabled from circle_private.daily_login_settings where singleton) is distinct from true
    or access_day is distinct from (now() at time zone 'Asia/Shanghai')::date
    or not exists (
      select 1 from auth.sessions s
        join circle_private.daily_login_accounts a on a.user_id = s.user_id
        join public.circle_members m on m.user_id = a.user_id and m.status = 'active'
        where s.id = target_session and s.user_id = target_user and (s.not_after is null or s.not_after > now())
    ) then return false; end if;
  insert into circle_private.daily_login_sessions(session_id,user_id,expires_at)
  values (target_session,target_user,(access_day + 1)::timestamp at time zone 'Asia/Shanghai')
  on conflict (session_id) do nothing;
  delete from circle_private.daily_login_attempts where user_id = target_user;
  return true;
end
$$;

create function public.circle_daily_expires() returns bigint
language sql stable security definer set search_path = '' as $$
  select floor(extract(epoch from expires_at))::bigint
    from circle_private.daily_login_sessions
    where session_id = circle_private.session_id() and user_id = auth.uid()
      and expires_at > now() and circle_private.member_role() is not null
      and (select enabled from circle_private.daily_login_settings where singleton);
$$;

revoke execute on function public.circle_check_daily_login(text,text),
  public.circle_grant_daily_session(uuid,uuid,date), public.circle_daily_expires()
  from public, anon, authenticated;
grant execute on function public.circle_check_daily_login(text,text), public.circle_grant_daily_session(uuid,uuid,date)
  to service_role;
grant execute on function public.circle_daily_expires() to authenticated;
