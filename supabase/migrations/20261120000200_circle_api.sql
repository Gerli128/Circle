create function public.circle_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'role', circle_private.member_role(false),
    'unlocked', circle_private.member_role() is not null
  );
$$;

create function public.circle_unlock(password text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  hash text;
  attempts_used integer;
  current_day date := (now() at time zone 'Asia/Shanghai')::date;
  suffix text := '-' || to_char(current_day, 'YYYYMMDD');
  phrase text;
begin
  if circle_private.member_role(false) is null then
    raise sqlstate 'PT403' using message = 'Circle membership is required.';
  end if;
  select phrase_hash into hash from circle_private.gate_settings;
  if hash is null then return true; end if;
  if octet_length(password) not between 29 and 81 then return false; end if;
  insert into circle_private.gate_attempts(user_id, opened_at, attempts) values (auth.uid(), now(), 1)
  on conflict (user_id) do update set
    attempts = case when circle_private.gate_attempts.opened_at <= now() - interval '15 minutes'
                    then 1 else least(circle_private.gate_attempts.attempts + 1, 6) end,
    opened_at = case when circle_private.gate_attempts.opened_at <= now() - interval '15 minutes'
                     then now() else circle_private.gate_attempts.opened_at end
  returning attempts into attempts_used;
  if attempts_used > 5 then return false; end if;
  if right(password, 9) <> suffix then return false; end if;
  phrase := left(password, -9);
  if extensions.crypt(phrase, hash) is distinct from hash then return false; end if;
  insert into circle_private.gate_sessions(session_id, access_day, gate_hash)
  values (circle_private.session_id(), current_day, hash)
  on conflict (session_id) do update set access_day = excluded.access_day, gate_hash = excluded.gate_hash;
  delete from circle_private.gate_attempts where user_id = auth.uid();
  return true;
end
$$;

create function public.circle_revoke_session() returns void
language sql security definer set search_path = '' as $$
  insert into circle_private.revoked_sessions(session_id)
  select circle_private.session_id() where auth.uid() is not null and circle_private.session_id() is not null
  on conflict do nothing;
$$;

create function public.circle_snapshot() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  role public.circle_role := circle_private.member_role();
begin
  if role is null then raise sqlstate 'PT403' using message = 'Directory access is locked.'; end if;
  return (
    select jsonb_build_object(
      'revision', (select revision::text from public.circle_revision),
      'people', coalesce((select jsonb_agg(to_jsonb(p) || case when role = 'administrator'
        then jsonb_build_object('phone', c.phone) else '{}'::jsonb end
        order by coalesce(p.english_name,p.chinese_name), p.id)
        from public.people p left join circle_private.person_contacts c on c.person_id = p.id), '[]'::jsonb),
      'notes', coalesce((select jsonb_agg(n order by n.created_at, n.id) from public.person_notes n), '[]'::jsonb),
      'relationships', coalesce((select jsonb_agg(r order by r.created_at, r.id) from public.relationships r), '[]'::jsonb)
    )
  );
end
$$;

create function public.circle_accounts() returns table(user_id uuid, email text, role public.circle_role,
  status public.circle_account_status, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if circle_private.member_role() is distinct from 'administrator' then
    raise sqlstate 'PT403' using message = 'Administrator access is required.';
  end if;
  return query select u.id, u.email::text, m.role, m.status, u.created_at
    from auth.users u left join public.circle_members m on m.user_id = u.id order by u.email;
end
$$;

create function public.circle_manage_member(target uuid, new_role public.circle_role, new_status public.circle_account_status)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.circle_revision where singleton for update;
  if circle_private.member_role() is distinct from 'administrator' then
    raise sqlstate 'PT403' using message = 'Administrator access is required.';
  end if;
  if target is null or new_role is null or new_status is null then
    raise sqlstate 'PT400' using message = 'Select an account, role and status.';
  end if;
  if target = auth.uid() and (new_role <> 'administrator' or new_status <> 'active') then
    raise sqlstate 'PT400' using message = 'Ask another administrator to change your access.';
  end if;
  insert into public.circle_members(user_id, role, status) values (target, new_role, new_status)
  on conflict (user_id) do update set role = excluded.role, status = excluded.status;
  update public.circle_revision set revision = revision + 1 where singleton;
end
$$;

create function circle_private.validate_fields(values_json jsonb, keys text[])
returns void language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(values_json) is distinct from 'object' or exists (
    select 1 from jsonb_each(values_json) as fields(key,value)
    where not (key = any(keys)) or jsonb_typeof(value) not in ('string', 'null')
  ) then
    raise sqlstate 'PT400' using message = 'Request contains an unsupported field or value.';
  end if;
end
$$;

create function public.circle_apply(expected_revision text, changes jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  role public.circle_role;
  current_revision bigint;
  batch jsonb;
  item jsonb;
  input_id uuid;
  target_id uuid;
  person_a uuid;
  person_b uuid;
  photo text;
  record_kind text;
  operation text;
begin
  select revision into current_revision from public.circle_revision where singleton for update;
  role := circle_private.member_role();
  if role is null or role = 'viewer' then
    raise sqlstate 'PT403' using message = 'Editor access is required.';
  end if;
  if current_revision::text is distinct from expected_revision then
    raise sqlstate 'PT409' using message = 'The directory changed. Review the latest records and reapply your changes.';
  end if;
  if jsonb_typeof(changes) is distinct from 'object' or octet_length(changes::text) > 2000000
    or exists (select 1 from jsonb_each(changes)
      where key not in ('people', 'notes', 'relationships') or jsonb_typeof(value) <> 'array') then
    raise sqlstate 'PT400' using message = 'Invalid or oversized change set.';
  end if;
  set constraints public.relationships_pair_type deferred;
  foreach record_kind in array array['people','notes','relationships'] loop
    batch := coalesce(changes->record_kind, '[]'::jsonb);
    if jsonb_array_length(batch) > 1000 or exists (
      select 1 from jsonb_array_elements(batch) as rows(entry) group by rows.entry->>'id' having count(*) > 1
    ) then raise sqlstate 'PT400' using message = 'Too many changes or a repeated record.'; end if;
    for item in select value from jsonb_array_elements(batch) loop
      input_id := (item->>'id')::uuid;
      operation := item->>'operation';
      if input_id is null or operation is null or operation not in ('upsert','delete') then
        raise sqlstate 'PT400' using message = 'Record ID and operation are required.';
      end if;
      if operation = 'delete' then
        perform circle_private.validate_fields(item, array['id','operation']);
        case record_kind
          when 'people' then
            if role <> 'administrator' then
              raise sqlstate 'PT403' using message = 'Only an administrator can delete a person.';
            end if;
            delete from public.people where id = input_id;
          when 'notes' then
            delete from public.person_notes where id = input_id and (role = 'administrator' or author_id = auth.uid());
          when 'relationships' then
            delete from public.relationships where id = input_id and (role = 'administrator' or author_id = auth.uid());
        end case;
        if not found then raise sqlstate 'PT403' using message = 'You cannot delete this record.'; end if;
        continue;
      end if;
      case record_kind
        when 'people' then
          perform circle_private.validate_fields(item, array['id','operation','student_id','english_name','chinese_name',
            'country','gender','domestic_status','birthday_month','birthday_day','birth_year','school_year','class_name',
            'room','major','academic_track','photo_key','phone']);
          if item ? 'phone' and role <> 'administrator' then
            raise sqlstate 'PT403' using message = 'Administrator access is required for phone numbers.';
          end if;
          photo := item->>'photo_key';
          if photo is not null and not exists (select 1 from public.people where id = input_id and photo_key = photo)
            and (split_part(photo, '/', 1) <> auth.uid()::text or not exists (
              select 1 from storage.objects where bucket_id = 'circle-photos' and name = photo
            )) then
            raise sqlstate 'PT400' using message = 'Profile photo is unavailable.';
          end if;
          insert into public.people(id, student_id, english_name, chinese_name, country, gender, domestic_status,
            birthday_month,birthday_day,birth_year,school_year,class_name,room,major,academic_track,photo_key)
          values (input_id, nullif(btrim(item->>'student_id'),''), nullif(btrim(item->>'english_name'),''),
            nullif(btrim(item->>'chinese_name'),''), nullif(btrim(item->>'country'),''),
            nullif(btrim(item->>'gender'),''), nullif(btrim(item->>'domestic_status'),''),
            (item->>'birthday_month')::smallint,(item->>'birthday_day')::smallint,(item->>'birth_year')::smallint,
            nullif(btrim(item->>'school_year'),''), nullif(btrim(item->>'class_name'),''),
            nullif(btrim(item->>'room'),''), nullif(btrim(item->>'major'),''),
            nullif(btrim(item->>'academic_track'),''), photo)
          on conflict (id) do update set
            student_id=excluded.student_id, english_name=excluded.english_name, chinese_name=excluded.chinese_name,
            country=excluded.country, gender=excluded.gender, domestic_status=excluded.domestic_status,
            birthday_month=excluded.birthday_month, birthday_day=excluded.birthday_day, birth_year=excluded.birth_year,
            school_year=excluded.school_year, class_name=excluded.class_name, room=excluded.room,
            major=excluded.major, academic_track=excluded.academic_track, photo_key=excluded.photo_key;
          if item ? 'phone' then
            if nullif(btrim(item->>'phone'),'') is null then
              delete from circle_private.person_contacts where person_id = input_id;
            else
              insert into circle_private.person_contacts(person_id,phone) values (input_id,btrim(item->>'phone'))
              on conflict (person_id) do update set phone = excluded.phone;
            end if;
          end if;
        when 'notes' then
          perform circle_private.validate_fields(item, array['id','operation','person_id','note_text']);
          target_id := (item->>'person_id')::uuid;
          insert into public.person_notes(id,person_id,note_text,author_id)
          values (input_id,target_id,item->>'note_text',auth.uid())
          on conflict (id) do update set note_text = excluded.note_text
          where public.person_notes.person_id = excluded.person_id
            and (role = 'administrator' or public.person_notes.author_id = auth.uid());
          if not found then raise sqlstate 'PT403' using message = 'You cannot edit this note.'; end if;
        when 'relationships' then
          perform circle_private.validate_fields(item, array['id','operation','person_a_id','person_b_id',
            'relationship_type','closeness','description']);
          person_a := (item->>'person_a_id')::uuid;
          person_b := (item->>'person_b_id')::uuid;
          insert into public.relationships(id,person_a_id,person_b_id,relationship_type,closeness,description,author_id)
          values (input_id,least(person_a,person_b),greatest(person_a,person_b),
            (item->>'relationship_type')::public.circle_relationship,(item->>'closeness')::smallint,
            nullif(btrim(item->>'description'),''),auth.uid())
          on conflict (id) do update set person_a_id = excluded.person_a_id, person_b_id = excluded.person_b_id,
            relationship_type = excluded.relationship_type, closeness = excluded.closeness, description = excluded.description;
      end case;
    end loop;
  end loop;
  update public.circle_revision set revision = revision + 1 where singleton returning revision into current_revision;
  return current_revision::text;
end
$$;

revoke execute on function circle_private.validate_fields(jsonb,text[]) from public, anon, authenticated;
revoke execute on function public.circle_access(), public.circle_snapshot(), public.circle_unlock(text),
  public.circle_revoke_session(), public.circle_apply(text,jsonb), public.circle_accounts(),
  public.circle_manage_member(uuid,public.circle_role,public.circle_account_status) from public, anon;
grant execute on function public.circle_access(), public.circle_snapshot(), public.circle_unlock(text),
  public.circle_revoke_session(), public.circle_apply(text,jsonb), public.circle_accounts(),
  public.circle_manage_member(uuid,public.circle_role,public.circle_account_status) to authenticated;
