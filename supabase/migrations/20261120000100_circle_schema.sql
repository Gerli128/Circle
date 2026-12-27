create schema circle_private;
revoke all on schema circle_private from public;
create extension if not exists pgcrypto with schema extensions;

create type public.circle_role as enum ('administrator', 'editor', 'viewer');
create type public.circle_account_status as enum ('active', 'disabled');
create type public.circle_relationship as enum (
  'Friends', 'Dating', 'Roommates', 'Classmates', 'Family', 'Conflict', 'Acquaintances'
);

create table public.circle_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role public.circle_role not null,
  status public.circle_account_status not null default 'active',
  created_at timestamptz not null default now()
);

create table public.people (
  id uuid primary key default gen_random_uuid(),
  student_id text unique check (student_id is null or length(student_id) between 1 and 120),
  english_name text check (length(english_name) <= 240),
  chinese_name text check (length(chinese_name) <= 240),
  country text check (length(country) <= 160),
  gender text check (length(gender) <= 160),
  domestic_status text check (length(domestic_status) <= 160),
  birthday_month smallint,
  birthday_day smallint,
  birth_year smallint check (birth_year between 1 and 9999),
  school_year text check (length(school_year) <= 80),
  class_name text check (length(class_name) <= 160),
  room text check (length(room) <= 160),
  major text check (length(major) <= 240),
  academic_track text check (length(academic_track) <= 240),
  photo_key text unique check (photo_key ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}[.]jpg$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((birthday_month is null and birthday_day is null) or
    (birthday_month is not null and birthday_day is not null and birthday_month between 1 and 12 and
      birthday_day between 1 and
        (array[31, case when coalesce(birth_year,2000) % 4 = 0 and
          (coalesce(birth_year,2000) % 100 <> 0 or coalesce(birth_year,2000) % 400 = 0)
          then 29 else 28 end,31,30,31,30,31,31,30,31,30,31])[birthday_month]))
);

create table circle_private.person_contacts (
  person_id uuid primary key references public.people on delete cascade,
  phone text not null check (length(phone) between 1 and 120)
);

create table public.person_notes (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people on delete cascade,
  note_text text not null check (length(btrim(note_text)) between 1 and 10000 and length(note_text) <= 10000),
  author_id uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index person_notes_person_idx on public.person_notes (person_id);

create table public.relationships (
  id uuid primary key default gen_random_uuid(),
  person_a_id uuid not null references public.people on delete cascade,
  person_b_id uuid not null references public.people on delete cascade,
  relationship_type public.circle_relationship not null,
  closeness smallint not null check (closeness between 1 and 5),
  description text check (length(description) <= 4000),
  author_id uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (person_a_id < person_b_id),
  constraint relationships_pair_type unique (person_a_id, person_b_id, relationship_type) deferrable initially immediate
);
create index relationships_person_b_idx on public.relationships (person_b_id);

create table circle_private.legacy_sources (
  entity_type text not null check (entity_type in ('person', 'relationship')),
  source_id text not null,
  entity_id uuid not null,
  batch_id uuid not null,
  original jsonb not null,
  primary key (entity_type, source_id),
  unique (entity_type, entity_id)
);

create table public.circle_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  entity_type text not null,
  entity_id uuid not null,
  changed_fields text[] not null,
  occurred_at timestamptz not null default clock_timestamp()
);
create index circle_audit_record_idx on public.circle_audit (entity_type, entity_id, occurred_at);

create table public.circle_revision (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0
);
insert into public.circle_revision default values;

create table circle_private.gate_settings (
  singleton boolean primary key default true check (singleton),
  phrase_hash text not null
);
create table circle_private.gate_sessions (
  session_id uuid primary key,
  access_day date not null,
  gate_hash text not null
);
create table circle_private.gate_attempts (
  user_id uuid primary key,
  opened_at timestamptz not null,
  attempts integer not null
);
create table circle_private.revoked_sessions (
  session_id uuid primary key,
  revoked_at timestamptz not null default now()
);

create function circle_private.session_id() returns uuid language sql stable set search_path = ''
as $$ select nullif(auth.jwt()->>'session_id', '')::uuid $$;

create function circle_private.member_role(require_gate boolean default true)
returns public.circle_role language sql stable security definer set search_path = '' as $$
  select m.role from public.circle_members m
  where m.user_id = auth.uid() and m.status = 'active'
    and exists (select 1 from auth.sessions s
      where s.id = circle_private.session_id() and s.user_id = m.user_id
        and (s.not_after is null or s.not_after > now()))
    and not exists (select 1 from circle_private.revoked_sessions r where r.session_id = circle_private.session_id())
    and (not require_gate or not exists (select 1 from circle_private.gate_settings)
      or exists (select 1 from circle_private.gate_sessions g join circle_private.gate_settings settings
        on settings.phrase_hash = g.gate_hash where g.session_id = circle_private.session_id()
        and g.access_day = (now() at time zone 'Asia/Shanghai')::date));
$$;

create function circle_private.stamp() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end
$$;

create function circle_private.audit_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  before_row jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}'::jsonb end;
  after_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}'::jsonb end;
  row_key text := tg_argv[0];
  fields text[];
begin
  select array_agg(key order by key) into fields
    from jsonb_object_keys(before_row || after_row) as keys(key)
    where key not in ('updated_at', 'created_at')
      and before_row->key is distinct from after_row->key;
  if fields is not null then
    insert into public.circle_audit(actor_id, action, entity_type, entity_id, changed_fields)
    values (auth.uid(), tg_op, tg_table_name,
      coalesce(after_row->>row_key,before_row->>row_key)::uuid, fields);
  end if;
  return null;
end
$$;

create trigger people_stamp before update on public.people for each row execute function circle_private.stamp();
create trigger notes_stamp before update on public.person_notes for each row execute function circle_private.stamp();
create trigger relationships_stamp before update on public.relationships for each row execute function circle_private.stamp();

create trigger people_audit after insert or update or delete on public.people
for each row execute function circle_private.audit_change('id');
create trigger notes_audit after insert or update or delete on public.person_notes
for each row execute function circle_private.audit_change('id');
create trigger relationships_audit after insert or update or delete on public.relationships
for each row execute function circle_private.audit_change('id');
create trigger members_audit after insert or update or delete on public.circle_members
for each row execute function circle_private.audit_change('user_id');
create trigger contacts_audit after insert or update or delete on circle_private.person_contacts
for each row execute function circle_private.audit_change('person_id');

alter table public.circle_members enable row level security;
alter table public.people enable row level security;
alter table public.person_notes enable row level security;
alter table public.relationships enable row level security;
alter table public.circle_audit enable row level security;
alter table public.circle_revision enable row level security;
alter table circle_private.person_contacts enable row level security;
alter table circle_private.legacy_sources enable row level security;
alter table circle_private.gate_settings enable row level security;
alter table circle_private.gate_sessions enable row level security;
alter table circle_private.gate_attempts enable row level security;
alter table circle_private.revoked_sessions enable row level security;

revoke all on public.circle_members, public.people, public.person_notes, public.relationships,
  public.circle_audit, public.circle_revision from public, anon, authenticated;
grant select on public.people, public.person_notes, public.relationships,
  public.circle_audit, public.circle_revision to authenticated;
grant select, insert, update, delete on public.circle_members to service_role;

revoke execute on all functions in schema circle_private from public, anon, authenticated;
grant execute on function circle_private.member_role(boolean) to authenticated;

create policy directory_people on public.people for select to authenticated
  using ((select circle_private.member_role()) is not null);
create policy directory_notes on public.person_notes for select to authenticated
  using ((select circle_private.member_role()) is not null);
create policy directory_relationships on public.relationships for select to authenticated
  using ((select circle_private.member_role()) is not null);
create policy audit_administrators on public.circle_audit for select to authenticated
  using ((select circle_private.member_role()) = 'administrator');
create policy directory_revision on public.circle_revision for select to authenticated
  using ((select circle_private.member_role()) is not null);
alter publication supabase_realtime add table public.circle_revision;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('circle-photos', 'circle-photos', false, 1048576, array['image/jpeg']);

create policy circle_photo_read on storage.objects for select to authenticated
using (bucket_id = 'circle-photos' and (select circle_private.member_role()) is not null
  and exists (select 1 from public.people where photo_key = storage.objects.name));

create policy circle_photo_create on storage.objects for insert to authenticated
with check (bucket_id = 'circle-photos' and (select circle_private.member_role()) in ('administrator','editor')
  and name ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}[.]jpg$'
  and (storage.foldername(name))[1] = (select auth.uid())::text);
