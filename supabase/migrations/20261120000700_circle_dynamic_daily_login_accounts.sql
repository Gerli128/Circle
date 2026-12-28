create or replace function public.circle_check_daily_login(login_name text, password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  current_day date := circle_private.daily_login_day(statement_timestamp());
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
  return jsonb_build_object('user_id',account_id,'email',account_email,'access_day',current_day);
end
$$;

-- The grant must recheck the username originally verified, even if the same UUID has since been renamed.
drop function public.circle_grant_daily_session(uuid,uuid,date);

create function public.circle_grant_daily_session(target_user uuid, target_session uuid, access_day date, login_name text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if (select enabled from circle_private.daily_login_settings where singleton) is distinct from true
    or access_day is distinct from circle_private.daily_login_day(statement_timestamp())
    then return false; end if;

  perform 1 from circle_private.daily_login_accounts a
    join public.circle_members m on m.user_id = a.user_id and m.status = 'active'
    join auth.users u on u.id = a.user_id and u.email is not null and u.email_confirmed_at is not null
    join auth.sessions s on s.user_id = a.user_id
    where a.username = login_name and a.user_id = target_user and s.id = target_session
      and (s.not_after is null or s.not_after > now())
    for share of a, m, u, s;
  if not found then return false; end if;

  insert into circle_private.daily_login_sessions(session_id,user_id,expires_at)
  values (target_session,target_user,(access_day + 1)::timestamp at time zone 'Asia/Shanghai')
  on conflict (session_id) do nothing;
  delete from circle_private.daily_login_attempts where user_id = target_user;
  return true;
end
$$;

revoke execute on function public.circle_check_daily_login(text,text),
  public.circle_grant_daily_session(uuid,uuid,date,text) from public, anon, authenticated;
grant execute on function public.circle_check_daily_login(text,text),
  public.circle_grant_daily_session(uuid,uuid,date,text) to service_role;

create function public.circle_manage_daily_login_account(target_user uuid, new_username text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize the authorization check with circle_manage_member's role and status changes.
  perform 1 from public.circle_revision where singleton for update;
  if circle_private.member_role() is distinct from 'administrator' then
    raise sqlstate 'PT403' using message = 'Administrator access is required.';
  end if;
  if target_user is null then
    raise sqlstate 'PT400' using message = 'Select an account.';
  end if;
  if new_username is null then
    delete from circle_private.daily_login_accounts where user_id = target_user;
    return;
  end if;
  if new_username !~ '^[a-z0-9][a-z0-9_.-]{2,31}$' then
    raise sqlstate 'PT400' using message = 'Enter a valid username.';
  end if;

  perform 1 from public.circle_members m
    join auth.users u on u.id = m.user_id and u.email is not null and u.email_confirmed_at is not null
    where m.user_id = target_user and m.status = 'active'
    for share of m, u;
  if not found then
    raise sqlstate 'PT400' using message = 'Select a confirmed account with active Circle membership.';
  end if;

  insert into circle_private.daily_login_accounts(username,user_id) values (new_username,target_user)
  on conflict (user_id) do update set username = excluded.username;
end
$$;

revoke execute on function public.circle_manage_daily_login_account(uuid,text) from public, anon, service_role;
grant execute on function public.circle_manage_daily_login_account(uuid,text) to authenticated;
