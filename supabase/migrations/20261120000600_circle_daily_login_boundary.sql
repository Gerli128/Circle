create function circle_private.daily_login_day(instant timestamptz) returns date
language sql immutable strict set search_path = '' as $$
  select (instant at time zone 'Asia/Shanghai')::date;
$$;
revoke execute on function circle_private.daily_login_day(timestamptz)
  from public, anon, authenticated, service_role;

create or replace function public.circle_check_daily_login(login_name text, password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  current_day date := circle_private.daily_login_day(statement_timestamp());
  account_id uuid;
  account_email text;
  attempts_used integer;
begin
  if (select enabled from circle_private.daily_login_settings where singleton) is distinct from true
    or (select count(*) from circle_private.daily_login_accounts) <> 2 then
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

create or replace function public.circle_grant_daily_session(target_user uuid, target_session uuid, access_day date) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if (select enabled from circle_private.daily_login_settings where singleton) is distinct from true
    or (select count(*) from circle_private.daily_login_accounts) <> 2
    or access_day is distinct from circle_private.daily_login_day(statement_timestamp())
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
