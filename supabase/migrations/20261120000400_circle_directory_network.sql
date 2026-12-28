-- Retain the original rows affected by consolidation in a private archive.
alter table public.people add column nicknames text[] not null default '{}';
alter table public.relationships add column tags text[] not null default '{}';
alter table public.relationships alter column relationship_type drop not null;

create table circle_private.relationship_archive (
  id uuid primary key,
  original jsonb not null
);
alter table circle_private.relationship_archive enable row level security;
revoke all on circle_private.relationship_archive from public, anon, authenticated;

insert into circle_private.relationship_archive(id, original)
select r.id, to_jsonb(r) - 'tags' from public.relationships r
where r.relationship_type in ('Roommates','Classmates') or exists (
  select 1 from public.relationships other
  where other.person_a_id = r.person_a_id and other.person_b_id = r.person_b_id and other.id <> r.id
);

-- Use the strongest recorded social tie, preferring a positive observation to conflict.
-- Profile-derived rows are preserved in the archive and do not supply social closeness.
create temporary table circle_pair_consolidation on commit drop as
select person_a_id, person_b_id,
  (array_agg(id order by (relationship_type = 'Conflict'), closeness desc, updated_at desc, id))[1] as keep_id,
  array_agg(distinct relationship_type::text order by relationship_type::text) as tags
from public.relationships where relationship_type not in ('Roommates','Classmates')
group by person_a_id, person_b_id;

delete from public.relationships r where not exists (
  select 1 from circle_pair_consolidation c where c.keep_id = r.id
);
update public.relationships r set tags = c.tags
from circle_pair_consolidation c where c.keep_id = r.id;
alter table public.relationships drop constraint relationships_pair_type;
alter table public.relationships add constraint relationships_pair
  unique (person_a_id, person_b_id) deferrable initially immediate;

create table public.circle_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 100 and name = btrim(name)),
  description text check (length(description) <= 1000),
  author_id uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index circle_groups_name on public.circle_groups(lower(name));
create table public.circle_group_members (
  group_id uuid not null references public.circle_groups on delete cascade,
  person_id uuid not null references public.people on delete cascade,
  primary key (group_id, person_id)
);
create index circle_group_members_person on public.circle_group_members(person_id);

alter table public.circle_groups enable row level security;
alter table public.circle_group_members enable row level security;
revoke all on public.circle_groups, public.circle_group_members from public, anon, authenticated;
grant select on public.circle_groups, public.circle_group_members to authenticated;
create policy directory_groups on public.circle_groups for select to authenticated
  using ((select circle_private.member_role()) is not null);
create policy directory_group_members on public.circle_group_members for select to authenticated
  using ((select circle_private.member_role()) is not null);

create trigger groups_stamp before update on public.circle_groups
  for each row execute function circle_private.stamp();
create trigger groups_audit after insert or update or delete on public.circle_groups
  for each row execute function circle_private.audit_change('id');
create trigger group_members_audit after insert or delete on public.circle_group_members
  for each row execute function circle_private.audit_change('group_id');

create function circle_private.labels(raw text, max_count integer, max_length integer)
returns text[] language plpgsql immutable set search_path = '' as $$
declare
  labels text[];
begin
  select coalesce(array_agg(value order by position), '{}'::text[]) into labels
  from (
    select distinct on (lower(btrim(part))) btrim(part) as value, position
    from unnest(string_to_array(raw, ',')) with ordinality parts(part, position)
    where btrim(part) <> '' order by lower(btrim(part)), position
  ) unique_labels;
  if cardinality(labels) > max_count or exists (
    select 1 from unnest(labels) label where length(label) > max_length or label ~ '[[:cntrl:]]'
  ) then raise sqlstate 'PT400' using message = 'Nicknames or tags exceed the allowed length or count.'; end if;
  return labels;
end
$$;
revoke execute on function circle_private.labels(text,integer,integer) from public, anon, authenticated;

create or replace function public.circle_snapshot() returns jsonb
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
      'relationships', coalesce((select jsonb_agg(r order by r.created_at, r.id) from public.relationships r), '[]'::jsonb),
      'groups', coalesce((select jsonb_agg(to_jsonb(g) || jsonb_build_object('member_ids',
        coalesce((select jsonb_agg(m.person_id order by m.person_id)
          from public.circle_group_members m where m.group_id = g.id), '[]'::jsonb))
        order by lower(g.name), g.id) from public.circle_groups g), '[]'::jsonb)
    )
  );
end
$$;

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
  legacy_type public.circle_relationship;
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
      where key not in ('people', 'notes', 'relationships', 'groups') or jsonb_typeof(value) <> 'array') then
    raise sqlstate 'PT400' using message = 'Invalid or oversized change set.';
  end if;
  set constraints public.relationships_pair deferred;
  foreach record_kind in array array['people','notes','relationships','groups'] loop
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
          when 'groups' then
            delete from public.circle_groups where id = input_id;
        end case;
        if not found then raise sqlstate 'PT403' using message = 'You cannot delete this record.'; end if;
        continue;
      end if;
      case record_kind
        when 'people' then
          perform circle_private.validate_fields(item, array['id','operation','student_id','english_name','chinese_name',
            'country','gender','domestic_status','birthday_month','birthday_day','birth_year','school_year','class_name',
            'room','major','academic_track','photo_key','phone','nicknames']);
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
            birthday_month,birthday_day,birth_year,school_year,class_name,room,major,academic_track,photo_key,nicknames)
          values (input_id, nullif(btrim(item->>'student_id'),''), nullif(btrim(item->>'english_name'),''),
            nullif(btrim(item->>'chinese_name'),''), nullif(btrim(item->>'country'),''),
            nullif(btrim(item->>'gender'),''), nullif(btrim(item->>'domestic_status'),''),
            (item->>'birthday_month')::smallint,(item->>'birthday_day')::smallint,(item->>'birth_year')::smallint,
            nullif(btrim(item->>'school_year'),''), nullif(btrim(item->>'class_name'),''),
            nullif(btrim(item->>'room'),''), nullif(btrim(item->>'major'),''),
            nullif(btrim(item->>'academic_track'),''), photo,
            case when item ? 'nicknames' then circle_private.labels(item->>'nicknames',20,80) else '{}'::text[] end)
          on conflict (id) do update set
            student_id=excluded.student_id, english_name=excluded.english_name, chinese_name=excluded.chinese_name,
            country=excluded.country, gender=excluded.gender, domestic_status=excluded.domestic_status,
            birthday_month=excluded.birthday_month, birthday_day=excluded.birthday_day, birth_year=excluded.birth_year,
            school_year=excluded.school_year, class_name=excluded.class_name, room=excluded.room,
            major=excluded.major, academic_track=excluded.academic_track, photo_key=excluded.photo_key,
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
            'relationship_type','closeness','description','tags']);
          person_a := (item->>'person_a_id')::uuid;
          person_b := (item->>'person_b_id')::uuid;
          if person_a is null or person_b is null or person_a = person_b then
            raise sqlstate 'PT400' using message = 'Choose two different people.';
          end if;
          legacy_type := (item->>'relationship_type')::public.circle_relationship;
          labels := circle_private.labels(case when item ? 'tags' then item->>'tags' else legacy_type::text end,12,60);
          if exists (select 1 from unnest(labels) label where lower(label) in ('roommates','classmates','roommate','classmate'))
            or legacy_type in ('Roommates','Classmates') then
            raise sqlstate 'PT400' using message = 'Roommates and classmates come from profile fields.';
          end if;
          if item ? 'tags' then
            select t into legacy_type from unnest(enum_range(null::public.circle_relationship)) t
              where t::text = labels[1];
          end if;
          insert into public.relationships(id,person_a_id,person_b_id,relationship_type,closeness,description,author_id,tags)
          values (input_id,least(person_a,person_b),greatest(person_a,person_b),
            legacy_type,(item->>'closeness')::smallint,nullif(btrim(item->>'description'),''),auth.uid(),labels)
          on conflict (id) do update set person_a_id = excluded.person_a_id, person_b_id = excluded.person_b_id,
            relationship_type = excluded.relationship_type, closeness = excluded.closeness,
            description = excluded.description, tags = excluded.tags;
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
          delete from public.circle_group_members where group_id = input_id and person_id <> all(member_ids);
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
