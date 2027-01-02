-- No client-managed rows. An untouched session starts at Auth creation,
-- including on upgrade. Token rotation never changes that timestamp.
create table circle_private.session_activity (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  last_input timestamptz not null,
  reported_at timestamptz not null
);
alter table circle_private.session_activity enable row level security;
revoke all on circle_private.session_activity from public, anon, authenticated, service_role;

create or replace function circle_private.session_is_current(account_id uuid, session_uuid uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from auth.sessions s
    left join circle_private.session_activity a on a.session_id = s.id
    cross join circle_private.daily_login_settings settings
    left join circle_private.member_session_cutoffs m on m.user_id = s.user_id
    where settings.singleton and s.id = session_uuid and s.user_id = account_id
      and s.created_at > greatest(settings.sessions_valid_after, m.valid_after)
      and coalesce(a.last_input, s.created_at) + interval '300 seconds' > clock_timestamp()
      and (s.not_after is null or s.not_after > now())
      and not exists (select 1 from circle_private.revoked_sessions r where r.session_id = s.id)
  );
$$;

-- A call without arguments only reads. The previous server timestamp is a
-- compare-and-swap token, never the proposed activity time.
create function public.circle_idle(previous timestamptz default null, queued_ms integer default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sid uuid := circle_private.session_id();
  last_seen timestamptz;
  reported timestamptz;
  checked timestamptz;
  candidate timestamptz;
begin
  if sid is null or queued_ms is null or queued_ms not between 0 and 299999 then return null; end if;
  if previous is not null then
    perform pg_advisory_xact_lock(hashtextextended(sid::text, 42));
  end if;
  select coalesce(a.last_input, s.created_at), a.reported_at into last_seen, reported
    from auth.sessions s left join circle_private.session_activity a on a.session_id=s.id
    where s.id=sid and s.user_id=auth.uid();
  if not found or not circle_private.session_is_current(auth.uid(), sid)
    or ((select enabled from circle_private.daily_login_settings where singleton)
        and circle_private.member_role() is null) then return null; end if;

  checked := clock_timestamp();
  if last_seen + interval '300 seconds' <= checked then return null; end if;
  -- Queue age can only shorten a grant. Never credit time spent waiting for the lock.
  candidate := statement_timestamp() - queued_ms * interval '1 millisecond';
  if previous = last_seen and candidate > last_seen
    and (reported is null or checked >= reported + interval '1 second')
    and circle_private.member_role(false) is not null then
    insert into circle_private.session_activity values (sid, candidate, checked)
      on conflict (session_id) do update set last_input=excluded.last_input, reported_at=excluded.reported_at;
    last_seen := candidate;
  end if;
  return jsonb_build_object('id', sid, 'version', last_seen,
    'remaining', floor(extract(epoch from (last_seen + interval '300 seconds' - checked))*1000));
end
$$;
revoke execute on function public.circle_idle(timestamptz,integer) from public, anon, service_role;
grant execute on function public.circle_idle(timestamptz,integer) to authenticated;
