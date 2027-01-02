-- Keep the original enum, score and free tags as read-only history.
-- Existing canonical pair and audit triggers remain in force.
create function circle_private.relationship_labels(raw text[]) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(label order by first_seen), '{}'::text[])
  from (
    select label, min(pos) first_seen
    from unnest(raw) with ordinality as source(value,pos)
    join (values
      ('friend','Friend'),('friends','Friend'),
      ('acquaintance','Acquaintance'),('acquaintances','Acquaintance'),
      ('roommate','Roommate'),('roommates','Roommate'),
      ('partner','Partner'),('dating','Partner'),('ex-partner','Ex-partner'),
      ('family','Family'),('conflict','Conflict')
    ) mapping(alias,label) on lower(btrim(value)) = alias
    group by label
  ) mapped
$$;
revoke execute on function circle_private.relationship_labels(text[]) from public, anon, authenticated;

alter table public.relationships alter column closeness drop not null,
  add column classifications text[] not null default '{}';
update public.relationships
  set classifications = circle_private.relationship_labels(tags || array[relationship_type::text]);
alter table public.relationships add constraint valid_relationship_labels check (
  classifications = circle_private.relationship_labels(classifications)
  and (cardinality(classifications) > 0 or closeness is not null)
);

-- Preserve 01100 authorization, revision lock, Trash handling and other batches.
create or replace function public.circle_apply(expected_revision text, changes jsonb)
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
  labels text[];
  member_ids uuid[];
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
      where key not in ('people', 'notes', 'relationships', 'groups', 'fields') or jsonb_typeof(value) <> 'array') then
    raise sqlstate 'PT400' using message = 'Invalid or oversized change set.';
  end if;
  set constraints public.relationships_pair deferred;
  foreach record_kind in array array['fields','people','notes','relationships','groups'] loop
    batch := coalesce(changes->record_kind, '[]'::jsonb);
    if jsonb_array_length(batch) > 1000 or exists (
      select 1 from jsonb_array_elements(batch) as rows(entry) group by rows.entry->>'id' having count(*) > 1
    ) then raise sqlstate 'PT400' using message = 'Too many changes or a repeated record.'; end if;
    for item in select value from jsonb_array_elements(batch) loop
      input_id := (item->>'id')::uuid;
      operation := item->>'operation';
      if input_id is null or operation is null or (operation not in ('upsert','delete') and not (record_kind='people' and operation='restore')) then
        raise sqlstate 'PT400' using message = 'Record ID and operation are required.';
      end if;
      if record_kind = 'fields' then
        if role <> 'administrator' then
          raise sqlstate 'PT403' using message = 'Only administrators can manage shared columns.';
        end if;
        if operation = 'delete' then
          perform circle_private.validate_fields(item, array['id','operation']);
          delete from circle_private.directory_fields where id=input_id;
          if not found then raise sqlstate 'PT400' using message = 'Unknown field.'; end if;
          update public.people set custom=custom - input_id::text where custom ? input_id::text;
        else
          perform circle_private.validate_fields(item, array['id','operation','name','kind']);
          insert into circle_private.directory_fields(id,name,kind)
            values(input_id,btrim(item->>'name'),item->>'kind')
            on conflict (id) do update set name=excluded.name
            where circle_private.directory_fields.kind=excluded.kind;
          if not found or (select count(*) from circle_private.directory_fields)>64 then
            raise sqlstate 'PT400' using message = 'Keep the original type and at most 64 custom columns.';
          end if;
        end if;
        continue;
      end if;
      if record_kind='people' and operation in ('delete','restore') then
        perform circle_private.validate_fields(item, array['id','operation']);
        if role <> 'administrator' then
          raise sqlstate 'PT403' using message = 'Only administrators can move or restore profiles.';
        end if;
        update public.people set deleted_at=case when operation='delete' then clock_timestamp() end
          where id=input_id and (deleted_at is null)=(operation='delete');
        if not found then raise sqlstate 'PT400' using message = 'Profile unavailable.'; end if;
        continue;
      end if;
      -- Reject mutations by known ID even when the caller cannot see the row.
      if exists (select 1 from public.people p where p.deleted_at is not null and case record_kind
        when 'people' then p.id=input_id
        when 'notes' then p.id=(item->>'person_id')::uuid or exists (
          select 1 from public.person_notes n where n.id=input_id and n.person_id=p.id)
        when 'relationships' then p.id in ((item->>'person_a_id')::uuid,(item->>'person_b_id')::uuid)
          or exists (select 1 from public.relationships r where r.id=input_id and p.id in (r.person_a_id,r.person_b_id))
        when 'groups' then p.id=any(string_to_array(item->>'member_ids',',')::uuid[])
          or (operation='delete' and exists (select 1 from public.circle_group_members m
            where m.group_id=input_id and m.person_id=p.id))
        end) then
        raise sqlstate 'PT403' using message = 'Restore archived profiles before changing them or deleting their group.';
      end if;
      if operation = 'delete' then
        perform circle_private.validate_fields(item, array['id','operation']);
        case record_kind
          when 'notes' then
            delete from public.person_notes where id = input_id and (role = 'administrator' or author_id = auth.uid());
          when 'relationships' then
            delete from public.relationships where id = input_id and (role = 'administrator' or author_id = auth.uid());
          when 'groups' then
            delete from public.circle_groups where id = input_id;
        end case;
        if not found then raise sqlstate 'PT403' using message = 'You cannot delete this record.'; end if;
        continue;
      end if;
      case record_kind
        when 'people' then
          perform circle_private.validate_fields(item - 'custom', array['id','operation','student_id','english_name','chinese_name',
            'country','gender','domestic_status','birthday_month','birthday_day','birth_year','school_year','class_name',
            'room','major','academic_track','photo_key','phone','nicknames']);
          if item ? 'phone' and role <> 'administrator' then
            raise sqlstate 'PT403' using message = 'Administrator access is required for phone numbers.';
          end if;
          if item ? 'custom' then
            if jsonb_typeof(item->'custom') <> 'object' or exists (
              select 1 from jsonb_each(item->'custom') v
              left join circle_private.directory_fields f on f.id::text=v.key
              where f.id is null or jsonb_typeof(v.value)<>'string'
                or length(v.value #>> '{}')>500 or (v.value #>> '{}') ~ '[[:cntrl:]]'
                or (f.kind='number' and (v.value #>> '{}') !~ '^-?[0-9]{1,12}([.][0-9]{1,6})?$')
                or (f.kind='date' and case when (v.value #>> '{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  then not pg_catalog.pg_input_is_valid(v.value #>> '{}','date') else true end)
            ) then raise sqlstate 'PT400' using message = 'Invalid custom column or value.'; end if;
          end if;
          photo := item->>'photo_key';
          if photo is not null and not exists (select 1 from public.people where id = input_id and photo_key = photo)
            and (split_part(photo, '/', 1) <> auth.uid()::text or not exists (
              select 1 from storage.objects where bucket_id = 'circle-photos' and name = photo
            )) then
            raise sqlstate 'PT400' using message = 'Profile photo is unavailable.';
          end if;
          insert into public.people(id, student_id, english_name, chinese_name, country, gender, domestic_status,
            birthday_month,birthday_day,birth_year,school_year,class_name,room,major,academic_track,photo_key,nicknames,custom)
          values (input_id, nullif(btrim(item->>'student_id'),''), nullif(btrim(item->>'english_name'),''),
            nullif(btrim(item->>'chinese_name'),''), nullif(btrim(item->>'country'),''),
            nullif(btrim(item->>'gender'),''), nullif(btrim(item->>'domestic_status'),''),
            (item->>'birthday_month')::smallint,(item->>'birthday_day')::smallint,(item->>'birth_year')::smallint,
            nullif(btrim(item->>'school_year'),''), nullif(btrim(item->>'class_name'),''),
            nullif(btrim(item->>'room'),''), nullif(btrim(item->>'major'),''),
            nullif(btrim(item->>'academic_track'),''), photo,
            case when item ? 'nicknames' then circle_private.labels(item->>'nicknames',20,80) else '{}'::text[] end, coalesce(item->'custom','{}'::jsonb))
          on conflict (id) do update set
            student_id=excluded.student_id, english_name=excluded.english_name, chinese_name=excluded.chinese_name,
            country=excluded.country, gender=excluded.gender, domestic_status=excluded.domestic_status,
            birthday_month=excluded.birthday_month, birthday_day=excluded.birthday_day, birth_year=excluded.birth_year,
            school_year=excluded.school_year, class_name=excluded.class_name, room=excluded.room,
            major=excluded.major, academic_track=excluded.academic_track, photo_key=excluded.photo_key,
            custom=case when item ? 'custom' then excluded.custom else public.people.custom end,
            nicknames=case when item ? 'nicknames' then excluded.nicknames else public.people.nicknames end;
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
            'classifications','description']);
          person_a := (item->>'person_a_id')::uuid;
          person_b := (item->>'person_b_id')::uuid;
          if person_a is null or person_b is null or person_a = person_b then
            raise sqlstate 'PT400' using message = 'Choose two different people.';
          end if;
          labels := circle_private.labels(item->>'classifications',7,32);
          if cardinality(labels) = 0 or labels <> circle_private.relationship_labels(labels)
            or cardinality(labels) <> cardinality(string_to_array(item->>'classifications',',')) then
            raise sqlstate 'PT400' using message = 'Choose distinct supported relationship labels.';
          end if;
          insert into public.relationships(id,person_a_id,person_b_id,description,author_id,classifications)
          values (input_id,least(person_a,person_b),greatest(person_a,person_b),
            nullif(btrim(item->>'description'),''),auth.uid(),labels)
          on conflict (id) do update set description = excluded.description,
            classifications = excluded.classifications
            where public.relationships.person_a_id = excluded.person_a_id
              and public.relationships.person_b_id = excluded.person_b_id;
          if not found then
            raise sqlstate 'PT409' using message = 'Connection endpoints cannot change.';
          end if;
        when 'groups' then
          perform circle_private.validate_fields(item, array['id','operation','name','description','member_ids']);
          member_ids := string_to_array(coalesce(item->>'member_ids',''), ',')::uuid[];
          if cardinality(member_ids) > 1000 or cardinality(member_ids) <>
            (select count(distinct member) from unnest(member_ids) member) then
            raise sqlstate 'PT400' using message = 'Choose up to 1,000 distinct group members.';
          end if;
          insert into public.circle_groups(id,name,description,author_id)
          values (input_id,btrim(item->>'name'),nullif(btrim(item->>'description'),''),auth.uid())
          on conflict (id) do update set name = excluded.name, description = excluded.description;
          delete from public.circle_group_members where group_id = input_id and person_id <> all(member_ids)
            and exists (select 1 from public.people p where p.id=person_id and p.deleted_at is null);
          insert into public.circle_group_members(group_id,person_id)
            select input_id, member from unnest(member_ids) member on conflict do nothing;
      end case;
    end loop;
  end loop;
  update public.circle_revision set revision = revision + 1 where singleton returning revision into current_revision;
  return current_revision::text;
end
$$;

update public.circle_revision set revision = revision + 1 where singleton;
