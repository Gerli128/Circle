create table circle_private.import_batches (
  id uuid primary key,
  fingerprint text not null unique,
  applied_revision bigint not null,
  created_at timestamptz not null default now()
);
alter table circle_private.import_batches enable row level security;

alter table public.people drop constraint people_student_id_key,
  add constraint people_student_id_key unique (student_id) deferrable initially deferred;
