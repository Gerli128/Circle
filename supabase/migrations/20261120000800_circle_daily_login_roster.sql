create function public.circle_daily_login_roster() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if circle_private.member_role() is distinct from 'administrator' then
    raise sqlstate 'PT403' using message = 'Administrator access is required.';
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', m.user_id,
      'email', u.email,
      'status', m.status,
      'username', a.username,
      'email_confirmed', u.email is not null and u.email_confirmed_at is not null
    ) order by u.email, m.user_id), '[]'::jsonb)
    from public.circle_members m
    join auth.users u on u.id = m.user_id
    left join circle_private.daily_login_accounts a on a.user_id = m.user_id
  );
end
$$;

revoke execute on function public.circle_daily_login_roster() from public, anon, service_role;
grant execute on function public.circle_daily_login_roster() to authenticated;
