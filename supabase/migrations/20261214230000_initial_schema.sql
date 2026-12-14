create table public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    username text not null unique check (username = lower(username)),
    full_name text not null check (length(trim(full_name)) between 1 and 120),
    role text not null check (role in ('admin', 'teacher', 'student')),
    created_at timestamptz not null default now()
);

create table public.classes (
    id uuid primary key default gen_random_uuid(),
    name text not null unique check (length(trim(name)) between 1 and 80),
    created_at timestamptz not null default now()
);

create table public.students (
    id uuid primary key references auth.users (id) on delete cascade,
    admission_no text not null unique check (length(trim(admission_no)) between 1 and 40),
    full_name text not null check (length(trim(full_name)) between 1 and 120),
    gender text not null check (gender in ('Female', 'Male', 'Other')),
    age smallint not null check (age between 1 and 100),
    date_of_birth date,
    class_id uuid not null references public.classes (id) on delete restrict,
    created_at timestamptz not null default now()
);

create table public.marks (
    id uuid primary key default gen_random_uuid(),
    student_id uuid not null references public.students (id) on delete cascade,
    subject text not null check (subject in ('Practical', 'Occupation', 'Fundamental')),
    score numeric(5, 2) not null check (score between 0 and 100),
    teacher_id uuid not null references public.profiles (id) on delete restrict,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (student_id, subject)
);

create table public.audit_events (
    id bigint generated always as identity primary key,
    actor_id uuid references public.profiles (id) on delete set null,
    target_id uuid,
    event_type text not null,
    details jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

insert into public.classes (name)
values ('Form 1'), ('Form 2'), ('Form 3'), ('Form 4')
on conflict (name) do nothing;

create or replace function public.current_ngo_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
    select p.role from public.profiles as p where p.id = auth.uid()
$$;

revoke all on function public.current_ngo_role() from public;
grant execute on function public.current_ngo_role() to authenticated;

create or replace function public.audit_mark_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if tg_op = 'INSERT' then
        insert into public.audit_events (actor_id, target_id, event_type, details)
        values (auth.uid(), new.student_id, 'mark.created',
                jsonb_build_object('subject', new.subject, 'score', new.score));
        return new;
    elsif tg_op = 'UPDATE' then
        insert into public.audit_events (actor_id, target_id, event_type, details)
        values (auth.uid(), new.student_id, 'mark.updated',
                jsonb_build_object('subject', new.subject, 'previous_score', old.score, 'score', new.score));
        return new;
    else
        insert into public.audit_events (actor_id, target_id, event_type, details)
        values (auth.uid(), old.student_id, 'mark.deleted',
                jsonb_build_object('subject', old.subject, 'score', old.score));
        return old;
    end if;
end
$$;

create trigger marks_audit
after insert or update or delete on public.marks
for each row execute function public.audit_mark_change();

alter table public.profiles enable row level security;
alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.marks enable row level security;
alter table public.audit_events enable row level security;

create policy "profiles_read_own_or_admin"
on public.profiles for select to authenticated
using (id = auth.uid() or public.current_ngo_role() = 'admin');

create policy "classes_read_authenticated"
on public.classes for select to authenticated
using (true);

create policy "classes_insert_admin"
on public.classes for insert to authenticated
with check (public.current_ngo_role() = 'admin');

create policy "students_read_by_role"
on public.students for select to authenticated
using (
    public.current_ngo_role() in ('admin', 'teacher')
    or id = auth.uid()
);

create policy "marks_read_by_role"
on public.marks for select to authenticated
using (
    public.current_ngo_role() in ('admin', 'teacher')
    or exists (
        select 1 from public.students as s
        where s.id = marks.student_id and s.id = auth.uid()
    )
);

create policy "teachers_create_marks"
on public.marks for insert to authenticated
with check (
    public.current_ngo_role() = 'teacher'
    and teacher_id = auth.uid()
);

create policy "teachers_update_marks"
on public.marks for update to authenticated
using (public.current_ngo_role() = 'teacher')
with check (
    public.current_ngo_role() = 'teacher'
    and teacher_id = auth.uid()
);

create policy "admins_delete_marks"
on public.marks for delete to authenticated
using (public.current_ngo_role() = 'admin');

create policy "admins_read_audit_events"
on public.audit_events for select to authenticated
using (public.current_ngo_role() = 'admin');

grant select on public.profiles, public.classes, public.students, public.marks to authenticated;
grant insert on public.classes to authenticated;
grant insert, update, delete on public.marks to authenticated;
grant select on public.audit_events to authenticated;

grant all on public.profiles, public.classes, public.students, public.marks, public.audit_events to service_role;
grant usage, select on sequence public.audit_events_id_seq to service_role;
