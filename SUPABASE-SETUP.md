# NutriLog — Supabase setup

NutriLog uses the Supabase project **lifelog** (`jpsisvaprkrcyvwnmasb`), shared with Coin and WalkLog.
The app only ever uses the public anon key; every table must have Row Level Security on, with a policy
that limits each signed-in user to their own rows.

Run the sections below yourself in **Supabase Dashboard → SQL Editor**. Every section is safe to re-run.

## Tables

| Table | Key | Contents |
| --- | --- | --- |
| `nutrilog_sessions` | `user_id, profile_id, date` | one day's meals (`meals` jsonb) — the day being logged |
| `nutrilog_history` | `user_id, profile_id, date` | one day's meals (`meals` jsonb) — every day, including today |
| `nutrilog_settings` | `user_id, profile_id` | goals, targets, theme (`data` jsonb). `profile_id = 'shared'` holds the profile list once saved |
| `nutrilog_food_library` | `user_id, profile_id` | the food library (`data` jsonb array), always `profile_id = 'shared'` |
| `nutrilog_recipes` | `user_id, profile_id` | recipes (`data` jsonb) |
| `nutrilog_templates` | `user_id, profile_id` | meal templates (`data` jsonb) |
| `nutrilog_checkins` | `user_id, profile_id` | weekly check-ins (`data` jsonb) |

---

## 2026-11-21 — One row per entry and per food

Adds two tables. Nothing reads or writes them until the app update that switches over (phase B), and
the old tables above are not touched, so they stay as a full backup.

| Table | Key | Contents |
| --- | --- | --- |
| `nutrilog_entries` | `id` | one logged food: profile, date, time, meal, name, serving, macros. Any other fields (sugar, `_base`, …) go in `extra` |
| `nutrilog_foods` | `id` | one food library item, shared by all profiles. A name can exist only once (case and spaces ignored) |

Why: the old tables hold a whole day (or the whole library) as one value, so every save had to
re-read, merge and rewrite it, and two devices saving at once could undo each other. With one row per
item, adding, editing or deleting touches only that row.

**Step 1 — create the tables.** Safe to re-run.

```sql
create table if not exists public.nutrilog_entries (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  profile_id  text not null,
  date        date not null,
  time        text,
  cat         text,
  name        text not null,
  serving     numeric,
  unit        text,
  kcal        numeric not null default 0,
  protein     numeric not null default 0,
  fat         numeric not null default 0,
  carbs       numeric not null default 0,
  fiber       numeric not null default 0,
  notes       text not null default '',
  extra       jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists nutrilog_entries_day on public.nutrilog_entries (user_id, profile_id, date);

create table if not exists public.nutrilog_foods (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null,
  serving     numeric,
  unit        text,
  kcal        numeric not null default 0,
  protein     numeric not null default 0,
  fat         numeric not null default 0,
  carbs       numeric not null default 0,
  fiber       numeric not null default 0,
  type        text,
  uses        integer not null default 0,
  extra       jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists nutrilog_foods_name on public.nutrilog_foods (user_id, lower(btrim(name)));

-- updated_at follows every edit
create or replace function public.nutrilog_touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists nutrilog_touch on public.nutrilog_entries;
create trigger nutrilog_touch before update on public.nutrilog_entries for each row execute function public.nutrilog_touch();
drop trigger if exists nutrilog_touch on public.nutrilog_foods;
create trigger nutrilog_touch before update on public.nutrilog_foods for each row execute function public.nutrilog_touch();

-- own rows only, same policy as every other NutriLog table
alter table public.nutrilog_entries enable row level security;
alter table public.nutrilog_foods enable row level security;
drop policy if exists "own rows" on public.nutrilog_entries;
create policy "own rows" on public.nutrilog_entries for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "own rows" on public.nutrilog_foods;
create policy "own rows" on public.nutrilog_foods for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- live updates: a change on one device reaches the others without polling
do $$
declare t text;
begin
  foreach t in array array['nutrilog_entries', 'nutrilog_foods'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
```

**Step 2 — check (read-only).** Expect two rows with `rowsecurity = true`, two `own rows` policies,
and both tables listed under realtime.

```sql
select tablename, rowsecurity from pg_tables
where schemaname = 'public' and tablename in ('nutrilog_entries', 'nutrilog_foods');

select tablename, policyname, qual from pg_policies
where schemaname = 'public' and tablename in ('nutrilog_entries', 'nutrilog_foods');

select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and tablename in ('nutrilog_entries', 'nutrilog_foods');
```

**Step 3 — copy your data in.** From the project folder, in a terminal:

```
npm run migrate:rows            # dry run: reads everything, writes nothing, prints what it would copy
npm run migrate:rows -- --apply # saves a backup file first, then copies
```

The dry run lists any day where `nutrilog_sessions` and `nutrilog_history` disagree and which copy it
will use (today: sessions; any other day: history, which is what the desktop shows), and any foods
whose names differ only by upper/lower case (it keeps one and adds their use counts together). Send
Claude the dry-run output before running `--apply`.

`--apply` refuses to run if the new tables already hold rows for your account, so it can't copy
twice. To start the copy over, use `--apply --replace`, which empties only the two new tables first.

---

## 2026-10-10 — Check current RLS state (read-only)

Run this first and keep the output. It changes nothing.

```sql
select tablename, rowsecurity
from pg_tables
where schemaname = 'public' and tablename like 'nutrilog\_%'
order by tablename;

select tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename like 'nutrilog\_%'
order by tablename, policyname;
```

What to look for: `rowsecurity` should be `true` on all 7 tables, and no policy should have a `qual`
that lets other users' rows through (for example `true`). Policies are OR-ed together, so one
permissive policy on a table is enough to open it up — the section below adds the correct policy but
does **not** remove any existing ones. If the check shows a policy you don't recognise, tell Claude
before dropping it.

## 2026-10-10 — RLS "own rows" on every NutriLog table

Turns RLS on and (re)creates one policy per table: a signed-in user can read and write only rows where
`user_id` is their own id. Re-runnable — the policy is dropped and recreated under the same name.

```sql
do $$
declare t text;
begin
  foreach t in array array[
    'nutrilog_sessions', 'nutrilog_history', 'nutrilog_settings', 'nutrilog_food_library',
    'nutrilog_recipes', 'nutrilog_templates', 'nutrilog_checkins'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated
         using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
  end loop;
end $$;
```

Afterwards, re-run the check above: every table should show `rowsecurity = true` and an `own rows` policy.

If it stops with `operator does not exist: uuid = text`, a table's `user_id` column is text, not uuid.
The whole block runs as one transaction, so nothing will have changed — tell Claude and the policy will
be adjusted for that column type.

---

The SQL Editor runs as the database owner and bypasses RLS, so the data sections below name your
account's id explicitly (`aeb93db9-…`, from the 2026-10-10 backup). A full export taken before these
sections exists at `Tracker/nutrilog-backups/2026-10-10-04-11-37_cloud.json`.

## 2026-10-10 — Save the profile list

One row, `profile_id = 'shared'` in `nutrilog_settings`, holding the profiles every device shows in its
switcher. Re-runnable: it only (re)writes the `profiles` key and keeps anything else in that row. The
leftover ids `alex_1`, `alex_kim` and `me` are deliberately not listed (their rows are untouched).

```sql
insert into public.nutrilog_settings (user_id, profile_id, data, updated_at)
values (
  'aeb93db9-5b0c-4cd9-aefd-1b8a4cc31248', 'shared',
  '{"profiles":[{"id":"alex","name":"Alex Kim"},{"id":"mom","name":"Mom"},{"id":"dad","name":"Dad"},{"id":"aomsin","name":"Aomsin"}]}'::jsonb,
  now()
)
on conflict (user_id, profile_id) do update
  set data = coalesce(public.nutrilog_settings.data, '{}'::jsonb) || jsonb_build_object('profiles', excluded.data -> 'profiles'),
      updated_at = now();
```

## 2026-10-10 — Clean up Mom's copied data

**When to run:** after phase (d), once every PC that has the old desktop app (including the parents'
PC) has updated to the new one. Until then, an old desktop app with Mom's profile selected pushes its
stale local copy straight back — a date the cloud has nothing for is treated as "local wins". That is
how the copies arrived: all 264 of Mom's history rows were written in one batch on 2026-10-06 04:12 UTC.

What's copied (from the 2026-10-10 backup):

- `nutrilog_history`, Mom: 262 of 264 days are your days (212 identical, 50 matching an older version
  of your day). Mom's own days, kept: **2026-05-31** and **2026-06-01**.
- `nutrilog_sessions`, Mom, 2026-06-09: your breakfast (Whole Wheat Bread, Meiji, Cadbury).
- `nutrilog_settings`, Mom: her own goals (64, F, 162 cm, 1,874 kcal) — only `displayName` was copied ("Alex Kim").
- `nutrilog_templates` and `nutrilog_recipes`, Mom: all 12 entries are exact copies of yours (optional step 4).

**Step 1 — preview (read-only).** Expect `history_rows = 262`, `session_rows = 1`, `wrong_name = 1`.

```sql
select
  (select count(*) from public.nutrilog_history
    where user_id = 'aeb93db9-5b0c-4cd9-aefd-1b8a4cc31248' and profile_id = 'mom'
      and date <= '2026-10-05' and date not in ('2026-05-31', '2026-06-01')
      and updated_at < '2026-10-07') as history_rows,
  (select count(*) from public.nutrilog_sessions
    where user_id = 'aeb93db9-5b0c-4cd9-aefd-1b8a4cc31248' and profile_id = 'mom' and date = '2026-06-09'
      and meals @> '[{"name":"Meiji No Added Sugar (155 mL)","time":"08:27"}]'::jsonb) as session_rows,
  (select count(*) from public.nutrilog_settings
    where user_id = 'aeb93db9-5b0c-4cd9-aefd-1b8a4cc31248' and profile_id = 'mom'
      and data ->> 'displayName' = 'Alex Kim') as wrong_name;
```

**Steps 2–3 — remove the copies and fix the name.** One transaction. Re-runnable, and bounded so it can
never touch a day Mom logs after the copies were made (`updated_at < 2026-10-07`, `date <= 2026-10-05`).

```sql
begin;

delete from public.nutrilog_history
where user_id = 'aeb93db9-5b0c-4cd9-aefd-1b8a4cc31248' and profile_id = 'mom'
  and date <= '2026-10-05' and date not in ('2026-05-31', '2026-06-01')
  and updated_at < '2026-10-07';

delete from public.nutrilog_sessions
where user_id = 'aeb93db9-5b0c-4cd9-aefd-1b8a4cc31248' and profile_id = 'mom' and date = '2026-06-09'
  and meals @> '[{"name":"Meiji No Added Sugar (155 mL)","time":"08:27"}]'::jsonb;

update public.nutrilog_settings
set data = jsonb_set(data, '{displayName}', '"Mom"'), updated_at = now()
where user_id = 'aeb93db9-5b0c-4cd9-aefd-1b8a4cc31248' and profile_id = 'mom'
  and data ->> 'displayName' = 'Alex Kim';

commit;
```

**Step 4 (optional) — remove Mom's copied templates and recipes.** Only if Mom doesn't use your batch
recipes/templates on the parents' PC. Both rows are exact copies of yours as of the backup; the `where`
checks they still are, so this does nothing if Mom has since edited either.

```sql
delete from public.nutrilog_templates m
using public.nutrilog_templates a
where m.user_id = 'aeb93db9-5b0c-4cd9-aefd-1b8a4cc31248' and m.profile_id = 'mom'
  and a.user_id = m.user_id and a.profile_id = 'alex'
  and not exists (select 1 from jsonb_each(m.data) e where a.data -> e.key is distinct from e.value);

delete from public.nutrilog_recipes m
using public.nutrilog_recipes a
where m.user_id = 'aeb93db9-5b0c-4cd9-aefd-1b8a4cc31248' and m.profile_id = 'mom'
  and a.user_id = m.user_id and a.profile_id = 'alex'
  and not exists (select 1 from jsonb_each(m.data) e where a.data -> e.key is distinct from e.value);
```

---

## 2026-11-25 — Claude access (time-boxed editing, activity log)

Lets Claude log and fix entries and foods **through its own helper account**, never your login.
Same pattern as Coin (same Supabase project), so the helper account you made for Coin can be reused.
Settings → Claude access connects the helper for **one profile** and controls it:

- **Connected** — the helper can read that profile's entries and the food database. Nothing else
  (no settings, targets, templates, recipes, check-ins, other profiles).
- **Editing window** (1 hour / rest of today / 24 hours) — only then may it add, edit and delete
  those entries and foods. When the window ends the database itself refuses its writes.
- Every change the helper makes is logged automatically and listed in Settings with **Undo**.
- **Disconnect** removes all access immediately.

Paste only this block. Safe to re-run; nothing existing is changed or removed.

```sql
-- Who may act on whose NutriLog data, for which profile, until when.
create table if not exists public.nutrilog_delegates (
  owner_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  delegate_id    uuid not null references auth.users(id) on delete cascade,
  delegate_email text not null,
  profile_id     text not null,
  edit_until     timestamptz,   -- editing allowed until this moment; null/past = read only
  edit_note      text,
  created_at     timestamptz not null default now(),
  primary key (owner_id, delegate_id)
);
alter table public.nutrilog_delegates enable row level security;
drop policy if exists "owner manages" on public.nutrilog_delegates;
create policy "owner manages" on public.nutrilog_delegates for all to authenticated
  using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists "delegate reads own grant" on public.nutrilog_delegates;
create policy "delegate reads own grant" on public.nutrilog_delegates for select to authenticated
  using (auth.uid() = delegate_id);

-- profile = null means "the food database" (shared by all profiles).
create or replace function public.nutrilog_can_read(owner uuid, profile text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from nutrilog_delegates where owner_id = owner and delegate_id = auth.uid()
    and (profile is null or profile_id = profile))
$$;
create or replace function public.nutrilog_can_edit(owner uuid, profile text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from nutrilog_delegates where owner_id = owner and delegate_id = auth.uid()
    and (profile is null or profile_id = profile) and edit_until > now())
$$;

-- Connect a helper account by email (it must already be signed up).
create or replace function public.nutrilog_add_delegate(helper_email text, profile text) returns uuid
language plpgsql security definer set search_path = public as $$
declare d uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select id into d from auth.users where lower(email) = lower(trim(helper_email));
  if d is null then raise exception 'No account with that email — create it first'; end if;
  if d = auth.uid() then raise exception 'That is your own account — use a separate one for Claude'; end if;
  insert into nutrilog_delegates (owner_id, delegate_id, delegate_email, profile_id)
    values (auth.uid(), d, lower(trim(helper_email)), profile)
    on conflict (owner_id, delegate_id) do update set profile_id = excluded.profile_id;
  return d;
end $$;
revoke all on function public.nutrilog_add_delegate(text, text) from public, anon;
grant execute on function public.nutrilog_add_delegate(text, text) to authenticated;

-- Entries: that profile only. Foods: the whole food database. Read while
-- connected; write only inside the window. (Your own "own rows" policy is unchanged.)
drop policy if exists "delegate read" on public.nutrilog_entries;
create policy "delegate read" on public.nutrilog_entries for select to authenticated
  using (nutrilog_can_read(user_id, profile_id));
drop policy if exists "delegate insert" on public.nutrilog_entries;
create policy "delegate insert" on public.nutrilog_entries for insert to authenticated
  with check (nutrilog_can_edit(user_id, profile_id));
drop policy if exists "delegate update" on public.nutrilog_entries;
create policy "delegate update" on public.nutrilog_entries for update to authenticated
  using (nutrilog_can_edit(user_id, profile_id)) with check (nutrilog_can_edit(user_id, profile_id));
drop policy if exists "delegate delete" on public.nutrilog_entries;
create policy "delegate delete" on public.nutrilog_entries for delete to authenticated
  using (nutrilog_can_edit(user_id, profile_id));

drop policy if exists "delegate read" on public.nutrilog_foods;
create policy "delegate read" on public.nutrilog_foods for select to authenticated
  using (nutrilog_can_read(user_id, null));
drop policy if exists "delegate insert" on public.nutrilog_foods;
create policy "delegate insert" on public.nutrilog_foods for insert to authenticated
  with check (nutrilog_can_edit(user_id, null));
drop policy if exists "delegate update" on public.nutrilog_foods;
create policy "delegate update" on public.nutrilog_foods for update to authenticated
  using (nutrilog_can_edit(user_id, null)) with check (nutrilog_can_edit(user_id, null));
drop policy if exists "delegate delete" on public.nutrilog_foods;
create policy "delegate delete" on public.nutrilog_foods for delete to authenticated
  using (nutrilog_can_edit(user_id, null));

-- Every change a helper makes is logged, so it can be reviewed and undone.
-- Helpers can't read or alter the log.
create table if not exists public.nutrilog_delegate_log (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references auth.users(id) on delete cascade,
  actor_id   uuid not null,
  tbl        text not null,  -- nutrilog_entries | nutrilog_foods
  action     text not null,  -- insert | update | delete
  row_id     uuid not null,
  before     jsonb,
  after      jsonb,
  undone_at  timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists nutrilog_delegate_log_owner on public.nutrilog_delegate_log (owner_id, created_at desc);
alter table public.nutrilog_delegate_log enable row level security;
drop policy if exists "owner reads" on public.nutrilog_delegate_log;
create policy "owner reads" on public.nutrilog_delegate_log for select to authenticated
  using (auth.uid() = owner_id);
drop policy if exists "owner marks undone" on public.nutrilog_delegate_log;
create policy "owner marks undone" on public.nutrilog_delegate_log for update to authenticated
  using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

create or replace function public.nutrilog_log_delegate_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare owner uuid := coalesce(new.user_id, old.user_id);
begin
  if auth.uid() is null or auth.uid() = owner then return null; end if;
  insert into nutrilog_delegate_log (owner_id, actor_id, tbl, action, row_id, before, after)
  values (owner, auth.uid(), tg_table_name, lower(tg_op), coalesce(new.id, old.id),
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;
drop trigger if exists nutrilog_delegate_log on public.nutrilog_entries;
create trigger nutrilog_delegate_log after insert or update or delete on public.nutrilog_entries
  for each row execute function public.nutrilog_log_delegate_change();
drop trigger if exists nutrilog_delegate_log on public.nutrilog_foods;
create trigger nutrilog_delegate_log after insert or update or delete on public.nutrilog_foods
  for each row execute function public.nutrilog_log_delegate_change();
```

**Check (read-only).** Expect `delegate delete / insert / read / update` plus `own rows` on each
table, and the trigger listed twice.

```sql
select tablename, policyname from pg_policies
where schemaname = 'public' and tablename in ('nutrilog_entries', 'nutrilog_foods') order by 1, 2;
select tgname, tgrelid::regclass from pg_trigger where tgname = 'nutrilog_delegate_log';
```

**After the SQL:** in NutriLog, Settings → Claude access → enter the helper account's email (the Coin
helper works). Then on your PC run `node scripts/save-session.mjs` **yourself** and sign in as the
helper — the script refuses your main account. Claude then works through `scripts/nutrilog-claude.mjs`.

## 2026-11-28 — Photo inbox (v2.19.0)

Quick food photos from the phone, kept **7 days** so Claude can estimate and log them later.
Files go to a **private** Storage bucket `nutrilog-photos` (`<your user id>/<uuid>.jpg`, ~300 KB each,
GPS stripped on the phone); one row each in `nutrilog_photos`.

Claude's helper (Settings → Claude access, same profile):
- **Connected** — may see that profile's photos that are not expired and not dismissed (row + file).
- **Editing window** — may also set a photo's `status` (pending/logged) and `entry_ids`. Nothing else;
  it can't add, delete, re-time or re-note photos.
- Expired photos are invisible to the helper at once; the app deletes them (file + row) on open.

Paste only this block. Safe to re-run. Needs the 2026-11-25 Claude access block first.

```sql
create table if not exists public.nutrilog_photos (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  profile_id  text not null,
  taken_at    timestamptz not null,
  time_source text not null check (time_source in ('exif', 'file', 'upload', 'manual')),
  note        text,
  path        text not null unique,
  status      text not null default 'pending' check (status in ('pending', 'logged', 'dismissed')),
  entry_ids   uuid[] not null default '{}',
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '7 days'
);
create index if not exists nutrilog_photos_profile on public.nutrilog_photos (user_id, profile_id, taken_at desc);
alter table public.nutrilog_photos enable row level security;

drop policy if exists "own rows" on public.nutrilog_photos;
create policy "own rows" on public.nutrilog_photos for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "delegate read" on public.nutrilog_photos;
create policy "delegate read" on public.nutrilog_photos for select to authenticated
  using (expires_at > now() and status <> 'dismissed' and nutrilog_can_read(user_id, profile_id));
drop policy if exists "delegate update" on public.nutrilog_photos;
create policy "delegate update" on public.nutrilog_photos for update to authenticated
  using (expires_at > now() and status <> 'dismissed' and nutrilog_can_edit(user_id, profile_id))
  with check (nutrilog_can_edit(user_id, profile_id));

-- A helper may only change status (pending/logged) and entry_ids.
create or replace function public.nutrilog_photos_guard() returns trigger
language plpgsql as $$
begin
  if auth.uid() is distinct from old.user_id then
    if (new.id, new.user_id, new.profile_id, new.taken_at, new.time_source, new.note, new.path, new.created_at, new.expires_at)
       is distinct from (old.id, old.user_id, old.profile_id, old.taken_at, old.time_source, old.note, old.path, old.created_at, old.expires_at) then
      raise exception 'Only status and entry_ids can be changed';
    end if;
    if new.status not in ('pending', 'logged') then raise exception 'Status must be pending or logged'; end if;
  end if;
  return new;
end $$;
drop trigger if exists nutrilog_photos_guard on public.nutrilog_photos;
create trigger nutrilog_photos_guard before update on public.nutrilog_photos
  for each row execute function public.nutrilog_photos_guard();

-- Live updates on the phone (e.g. Claude marking a photo logged).
do $$ begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'nutrilog_photos') then
    alter publication supabase_realtime add table public.nutrilog_photos;
  end if;
end $$;

-- Private bucket: JPEG only, max 2 MB per file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nutrilog-photos', 'nutrilog-photos', false, 2097152, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Files: you manage your own folder; the helper may only download files whose
-- photo row it can see (same rules as the table above).
drop policy if exists "nutrilog photos own" on storage.objects;
create policy "nutrilog photos own" on storage.objects for all to authenticated
  using (bucket_id = 'nutrilog-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'nutrilog-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "nutrilog photos delegate read" on storage.objects;
create policy "nutrilog photos delegate read" on storage.objects for select to authenticated
  using (bucket_id = 'nutrilog-photos' and exists (
    select 1 from public.nutrilog_photos p
    where p.path = storage.objects.name and p.expires_at > now() and p.status <> 'dismissed'
      and public.nutrilog_can_read(p.user_id, p.profile_id)));
```

If the `storage.objects` policies fail with "must be owner of table objects", create the two
policies in Dashboard → Storage → Policies instead (same conditions).

**Check (read-only).** Expect `delegate read`, `delegate update`, `own rows`; the bucket with
`public = false`; and both storage policies.

```sql
select policyname from pg_policies where schemaname = 'public' and tablename = 'nutrilog_photos' order by 1;
select id, public, file_size_limit from storage.buckets where id = 'nutrilog-photos';
select policyname from pg_policies where schemaname = 'storage' and policyname like 'nutrilog photos%';
```

## 2026-12-03 — Claude goals (weight goal + daily targets)

Lets Claude read and change **the connected profile's** goal and daily targets (only `alex` is ever
connected). Same rules as entries and foods:

- **Connected** — the helper can read that profile's settings row. It cannot write it directly.
- **Editing window** — only then may it change goals, and only through `nutrilog_set_goal`, which
  accepts these keys and nothing else: `goal` (recomp, -200, -500, 0, 300), `goalwt` 40–150,
  `weeks` 4–104, `planStartDate` (within a year of today), `lifetime`, `bodyfat` 5–40,
  `kcalMin`/`kcalMax` 1,200–4,500 (min < max, gap ≤ 800), protein 60–300 g, carbs 50–600 g,
  fat 30–150 g, fibre 15–70 g (each min ≤ target ≤ max; `proteinMax` may be empty), and
  `kcalTarget` 1,200–4,500 (the helper sends the desktop formula's value after a goal change, so
  the phone shows the new target without a desktop save).
- It **stops and asks you** (refuses unless you said yes in chat) for: kcalMin or kcalTarget under 1,500, a target
  weight more than 15 kg from your saved weight, protein under 1.6 g/kg, or more fat while
  cholesterol management is on.
- Changing any macro also switches on "custom macros", so the desktop doesn't recalculate them away.
- Every change is logged (before/after of the changed keys) for the Claude activity page and Undo.

Paste only this block. Safe to re-run; nothing existing is changed or removed.

```sql
-- 1. The activity log can also hold settings changes (no row id; the profile instead).
alter table public.nutrilog_delegate_log alter column row_id drop not null;
alter table public.nutrilog_delegate_log add column if not exists profile_id text;

-- 2. The helper may READ the connected profile's settings while connected. No write policy:
--    it changes goals only through nutrilog_set_goal below.
drop policy if exists "delegate read" on public.nutrilog_settings;
create policy "delegate read" on public.nutrilog_settings for select to authenticated
  using (profile_id <> 'shared' and nutrilog_can_read(user_id, profile_id));

-- 3. Check and apply a goal change. dry_run (the default) checks and returns before/after
--    without writing; confirmed = the user said yes to the "asks".
create or replace function public.nutrilog_set_goal(
  owner uuid, profile text, patch jsonb, confirmed boolean default false, dry_run boolean default true)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  limits constant jsonb := '{
    "goalwt":[40,150], "weeks":[4,104], "bodyfat":[5,40], "kcalTarget":[1200,4500],
    "kcalMin":[1200,4500], "kcalMax":[1200,4500],
    "protein":[60,300], "proteinMin":[60,300], "proteinMax":[60,300],
    "carbs":[50,600], "carbsMin":[50,600], "carbsMax":[50,600],
    "fat":[30,150], "fatMin":[30,150], "fatMax":[30,150],
    "fiber":[15,70], "fiberMin":[15,70], "fiberMax":[15,70]}';
  macro_keys constant text[] := array['protein','proteinMin','proteinMax','carbs','carbsMin','carbsMax',
    'fat','fatMin','fatMax','fiber','fiberMin','fiberMax'];
  r record; n numeric; d date; m text; t numeric; lo numeric; hi numeric; wt numeric;
  cur jsonb; nxt jsonb;
  v_before jsonb := '{}'; v_after jsonb := '{}';
  asks text[] := '{}';
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if profile is null or profile = 'shared' then raise exception 'Pick a profile'; end if;
  if dry_run then
    if not nutrilog_can_read(owner, profile) then raise exception 'Not connected to this profile'; end if;
  elsif not nutrilog_can_edit(owner, profile) then
    raise exception 'Editing is off — ask the user to open an editing window';
  end if;
  if jsonb_typeof(patch) is distinct from 'object' or patch = '{}'::jsonb then
    raise exception 'patch must be a non-empty JSON object';
  end if;

  -- Each key on its own: whitelist, type, range.
  for r in select key, value from jsonb_each(patch) loop
    if r.key = 'goal' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') not in ('recomp','-200','-500','0','300') then
        raise exception 'goal must be one of recomp, -200, -500, 0, 300';
      end if;
    elsif r.key = 'planStartDate' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'planStartDate must be YYYY-MM-DD';
      end if;
      d := (r.value #>> '{}')::date;
      if d not between current_date - 365 and current_date + 365 then
        raise exception 'planStartDate must be within a year of today';
      end if;
    elsif r.key = 'lifetime' then
      if jsonb_typeof(r.value) <> 'boolean' then raise exception 'lifetime must be true or false'; end if;
    elsif limits ? r.key then
      if r.key = 'proteinMax' and jsonb_typeof(r.value) = 'null' then continue; end if;
      if jsonb_typeof(r.value) <> 'number' then raise exception '% must be a number', r.key; end if;
      n := (r.value #>> '{}')::numeric;
      if n not between (limits -> r.key ->> 0)::numeric and (limits -> r.key ->> 1)::numeric then
        raise exception '% must be % to %', r.key, limits -> r.key ->> 0, limits -> r.key ->> 1;
      end if;
      if r.key = 'weeks' and n <> trunc(n) then raise exception 'weeks must be a whole number'; end if;
    else
      raise exception 'Claude may not change "%"', r.key;
    end if;
  end loop;

  select data into cur from nutrilog_settings where user_id = owner and profile_id = profile for update;
  if not found then raise exception 'No settings saved for this profile yet'; end if;
  cur := coalesce(cur, '{}');
  nxt := cur || patch;
  if patch ?| macro_keys then nxt := nxt || '{"macroCustomized": true}'; end if;

  -- Values that belong together.
  if patch ?| array['kcalMin','kcalMax'] then
    lo := (nxt ->> 'kcalMin')::numeric; hi := (nxt ->> 'kcalMax')::numeric;
    if lo is null or hi is null then raise exception 'Set both kcalMin and kcalMax'; end if;
    if lo >= hi then raise exception 'kcalMin must be below kcalMax'; end if;
    if hi - lo > 800 then raise exception 'kcal range is wider than 800'; end if;
    if lo < 1500 then asks := asks || format('kcalMin %s is under 1,500', lo); end if;
  end if;
  if patch ? 'kcalTarget' and (nxt ->> 'kcalTarget')::numeric < 1500 then
    asks := asks || format('kcalTarget %s is under 1,500', nxt ->> 'kcalTarget');
  end if;
  foreach m in array array['protein','carbs','fat','fiber'] loop
    if patch ?| array[m, m || 'Min', m || 'Max'] then
      t := (nxt ->> m)::numeric; lo := (nxt ->> (m || 'Min'))::numeric; hi := (nxt ->> (m || 'Max'))::numeric;
      if lo > t or t > hi or lo > hi then
        raise exception '% must sit in its range: min % / target % / max %', m, lo, t, hi;
      end if;
    end if;
  end loop;

  -- Allowed, but only after the user says yes.
  wt := nullif((nxt ->> 'weight')::numeric, 0);
  if patch ? 'goalwt' and wt is not null and abs((nxt ->> 'goalwt')::numeric - wt) > 15 then
    asks := asks || format('target weight %s kg is more than 15 kg from the saved weight %s kg', nxt ->> 'goalwt', wt);
  end if;
  if patch ? 'protein' and wt is not null and (nxt ->> 'protein')::numeric < 1.6 * wt then
    asks := asks || format('protein %s g is under 1.6 g/kg (%s g)', nxt ->> 'protein', round(1.6 * wt));
  end if;
  if patch ?| array['fat','fatMax'] and (cur ->> 'cholesterolManagement')::boolean is true
     and ((nxt ->> 'fat')::numeric > (cur ->> 'fat')::numeric or (nxt ->> 'fatMax')::numeric > (cur ->> 'fatMax')::numeric) then
    asks := asks || 'fat goes up while cholesterol management is on'::text;
  end if;

  -- What actually changes (keys that were absent before are left out of v_before).
  for r in select key, value from jsonb_each(nxt) loop
    if cur -> r.key is distinct from r.value then
      if cur ? r.key then v_before := v_before || jsonb_build_object(r.key, cur -> r.key); end if;
      v_after := v_after || jsonb_build_object(r.key, r.value);
    end if;
  end loop;

  if dry_run or v_after = '{}'::jsonb then
    return jsonb_build_object('dry_run', dry_run, 'changed', v_after <> '{}'::jsonb,
      'before', v_before, 'after', v_after, 'asks', to_jsonb(asks));
  end if;
  if cardinality(asks) > 0 and not confirmed then
    raise exception 'Needs the user''s OK first: %', array_to_string(asks, '; ');
  end if;

  nxt := nxt || jsonb_build_object('savedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  update nutrilog_settings set data = nxt, updated_at = now() where user_id = owner and profile_id = profile;
  insert into nutrilog_delegate_log (owner_id, actor_id, tbl, action, row_id, profile_id, before, after)
    values (owner, auth.uid(), 'nutrilog_settings', 'update', null, profile, v_before, v_after);
  return jsonb_build_object('dry_run', false, 'changed', true, 'before', v_before, 'after', v_after, 'asks', to_jsonb(asks));
end $$;
revoke all on function public.nutrilog_set_goal(uuid, text, jsonb, boolean, boolean) from public, anon;
grant execute on function public.nutrilog_set_goal(uuid, text, jsonb, boolean, boolean) to authenticated;
```

**Check (read-only).** Expect `delegate read` and `own rows` on `nutrilog_settings`; one
`nutrilog_set_goal` row; `row_id` nullable = YES and a `profile_id` column.

```sql
select policyname from pg_policies where schemaname = 'public' and tablename = 'nutrilog_settings' order by 1;
select proname, pg_get_function_identity_arguments(oid) from pg_proc where proname = 'nutrilog_set_goal';
select column_name, is_nullable from information_schema.columns
where table_schema = 'public' and table_name = 'nutrilog_delegate_log' and column_name in ('row_id', 'profile_id');
```

## 2026-12-03 (later) — Claude reaches everything in its profile

Widens "Claude goals" to the rest of the **connected profile** (`alex`): every setting, plus
templates, recipes and check-ins. Same rules — connected = read, editing window = write, every
change logged with Undo. Writes go only through two checked functions, one item at a time (never a
whole record, so nothing else in it can be wiped):

- `nutrilog_set_settings` — any setting except `savedAt` (stamped here) and `deletedDates` (sync
  internals). Body stats have ranges (weight 40–150, height 140–220, age 15–90), `activity` must be
  a desktop dropdown value (1.2 / 1.375 / 1.55 / 1.725 / 1.9), display settings are type-checked,
  `dayNotes` merge per date (null deletes a note). Unknown keys are refused. Asks first (as
  before, plus): weight more than 5 kg from the saved weight, a gender change, switching
  cholesterol management off, more fat or saturated fat while it is on.
- `nutrilog_set_item` — add / replace / delete one template (`tpl_…`), recipe (`r_…`) or check-in
  (keyed by its date stamp). Shape-checked; check-in weight 40–150, not in the future, asks if it is
  more than 5 kg from the saved weight.
- The log gets an `item_key` column (template/recipe id, check-in date).
- `nutrilog_set_goal` stays until the next release, then can be dropped.

Paste only this block. Safe to re-run; nothing existing is changed or removed.

```sql
-- 1. The activity log names the item (template/recipe id, check-in date).
alter table public.nutrilog_delegate_log add column if not exists item_key text;

-- 2. The helper may READ the connected profile's templates, recipes and check-ins while
--    connected. No write policies: it changes them only through nutrilog_set_item below.
drop policy if exists "delegate read" on public.nutrilog_templates;
create policy "delegate read" on public.nutrilog_templates for select to authenticated
  using (profile_id <> 'shared' and nutrilog_can_read(user_id, profile_id));
drop policy if exists "delegate read" on public.nutrilog_recipes;
create policy "delegate read" on public.nutrilog_recipes for select to authenticated
  using (profile_id <> 'shared' and nutrilog_can_read(user_id, profile_id));
drop policy if exists "delegate read" on public.nutrilog_checkins;
create policy "delegate read" on public.nutrilog_checkins for select to authenticated
  using (profile_id <> 'shared' and nutrilog_can_read(user_id, profile_id));

-- 3. Settings: every key except savedAt (set here) and deletedDates (sync internals).
--    dry_run (the default) checks and returns before/after without writing;
--    confirmed = the user said yes to the "asks".
create or replace function public.nutrilog_set_settings(
  owner uuid, profile text, patch jsonb, confirmed boolean default false, dry_run boolean default true)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  limits constant jsonb := '{
    "goalwt":[40,150], "weeks":[4,104], "bodyfat":[5,40], "kcalTarget":[1200,4500],
    "kcalMin":[1200,4500], "kcalMax":[1200,4500],
    "protein":[60,300], "proteinMin":[60,300], "proteinMax":[60,300],
    "carbs":[50,600], "carbsMin":[50,600], "carbsMax":[50,600],
    "fat":[30,150], "fatMin":[30,150], "fatMax":[30,150],
    "fiber":[15,70], "fiberMin":[15,70], "fiberMax":[15,70],
    "weight":[40,150], "height":[140,220], "age":[15,90],
    "satFatPct":[3,15], "addedSugarCap":[0,100], "checkinFreq":[1,9999]}';
  whole_keys constant text[] := array['weeks','age','checkinFreq'];
  bool_keys constant text[] := array['lifetime','cholesterolManagement','macroCustomized','reminderEnabled',
    'showWeightWidget','simpleMode'];
  macro_keys constant text[] := array['protein','proteinMin','proteinMax','carbs','carbsMin','carbsMax',
    'fat','fatMin','fatMax','fiber','fiberMin','fiberMax'];
  macros constant text[] := array['protein','fat','carbs','fiber'];
  r record; e record; n numeric; d date; m text; t numeric; lo numeric; hi numeric; wt numeric;
  cur jsonb; nxt jsonb; notes jsonb;
  v_before jsonb := '{}'; v_after jsonb := '{}';
  asks text[] := '{}';
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if profile is null or profile = 'shared' then raise exception 'Pick a profile'; end if;
  if dry_run then
    if not nutrilog_can_read(owner, profile) then raise exception 'Not connected to this profile'; end if;
  elsif not nutrilog_can_edit(owner, profile) then
    raise exception 'Editing is off — ask the user to open an editing window';
  end if;
  if jsonb_typeof(patch) is distinct from 'object' or patch = '{}'::jsonb then
    raise exception 'patch must be a non-empty JSON object';
  end if;

  -- Each key on its own: allowed, type, range.
  for r in select key, value from jsonb_each(patch) loop
    if r.key = 'goal' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') not in ('recomp','-200','-500','0','300') then
        raise exception 'goal must be one of recomp, -200, -500, 0, 300';
      end if;
    elsif r.key = 'planStartDate' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'planStartDate must be YYYY-MM-DD';
      end if;
      d := (r.value #>> '{}')::date;
      if d not between current_date - 365 and current_date + 365 then
        raise exception 'planStartDate must be within a year of today';
      end if;
    elsif r.key = any(bool_keys) then
      if jsonb_typeof(r.value) <> 'boolean' then raise exception '% must be true or false', r.key; end if;
    elsif r.key = 'activity' then
      if jsonb_typeof(r.value) <> 'number' or (r.value #>> '{}')::numeric not in (1.2, 1.375, 1.55, 1.725, 1.9) then
        raise exception 'activity must be 1.2, 1.375, 1.55, 1.725 or 1.9 (the desktop list)';
      end if;
    elsif r.key = 'gender' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') not in ('M','F') then
        raise exception 'gender must be M or F';
      end if;
    elsif r.key = 'displayName' then
      if jsonb_typeof(r.value) <> 'string' or length(r.value #>> '{}') not between 1 and 40 then
        raise exception 'displayName must be 1–40 characters';
      end if;
    elsif r.key in ('theme','variant') then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') !~ '^[a-z][a-z0-9-]{0,19}$' then
        raise exception '% must be a short lowercase name', r.key;
      end if;
    elsif r.key = 'reminderTime' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') !~ '^([01]\d|2[0-3]):[0-5]\d$' then
        raise exception 'reminderTime must be HH:MM';
      end if;
    elsif r.key in ('macroOrder','streakOrder') then
      if jsonb_typeof(r.value) <> 'array' or jsonb_array_length(r.value) > 4
         or exists (select 1 from jsonb_array_elements(r.value) x
                    where jsonb_typeof(x) <> 'string' or (x #>> '{}') <> all(macros)) then
        raise exception '% must list protein, fat, carbs, fiber', r.key;
      end if;
    elsif r.key = 'templateOrder' then
      if jsonb_typeof(r.value) <> 'array' or jsonb_array_length(r.value) > 500
         or exists (select 1 from jsonb_array_elements(r.value) x
                    where jsonb_typeof(x) <> 'string' or (x #>> '{}') !~ '^tpl_[A-Za-z0-9_]{1,40}$') then
        raise exception 'templateOrder must be a list of template ids';
      end if;
    elsif r.key in ('streakMacros','widgetHide') then
      if jsonb_typeof(r.value) <> 'object'
         or (select count(*) from jsonb_object_keys(r.value)) > 20
         or exists (select 1 from jsonb_each(r.value) x
                    where x.key !~ '^[A-Za-z]{1,20}$' or jsonb_typeof(x.value) <> 'boolean') then
        raise exception '% must map short names to true/false', r.key;
      end if;
    elsif r.key = 'dayNotes' then
      -- Merged per date (not replaced); a null note deletes that date's note.
      if jsonb_typeof(r.value) <> 'object' or r.value = '{}'::jsonb then
        raise exception 'dayNotes must be {"YYYY-MM-DD": "note" or null}';
      end if;
      for e in select key, value from jsonb_each(r.value) loop
        if e.key !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(e.value) not in ('string','null')
           or length(coalesce(e.value #>> '{}', '')) > 2000 then
          raise exception 'dayNotes must be {"YYYY-MM-DD": "note" or null}, notes up to 2,000 characters';
        end if;
      end loop;
    elsif limits ? r.key then
      if r.key = 'proteinMax' and jsonb_typeof(r.value) = 'null' then continue; end if;
      if jsonb_typeof(r.value) <> 'number' then raise exception '% must be a number', r.key; end if;
      n := (r.value #>> '{}')::numeric;
      if n not between (limits -> r.key ->> 0)::numeric and (limits -> r.key ->> 1)::numeric then
        raise exception '% must be % to %', r.key, limits -> r.key ->> 0, limits -> r.key ->> 1;
      end if;
      if r.key = any(whole_keys) and n <> trunc(n) then raise exception '% must be a whole number', r.key; end if;
    else
      raise exception 'Claude may not change "%"', r.key;
    end if;
  end loop;

  select data into cur from nutrilog_settings where user_id = owner and profile_id = profile for update;
  if not found then raise exception 'No settings saved for this profile yet'; end if;
  cur := coalesce(cur, '{}');
  nxt := cur || (patch - 'dayNotes');
  if patch ? 'dayNotes' then
    notes := case when jsonb_typeof(cur -> 'dayNotes') = 'object' then cur -> 'dayNotes' else '{}' end || (patch -> 'dayNotes');
    select coalesce(jsonb_object_agg(key, value), '{}') into notes from jsonb_each(notes) where jsonb_typeof(value) <> 'null';
    nxt := nxt || jsonb_build_object('dayNotes', notes);
  end if;
  if patch ?| macro_keys and not patch ? 'macroCustomized' then nxt := nxt || '{"macroCustomized": true}'; end if;

  -- Values that belong together.
  if patch ?| array['kcalMin','kcalMax'] then
    lo := (nxt ->> 'kcalMin')::numeric; hi := (nxt ->> 'kcalMax')::numeric;
    if lo is null or hi is null then raise exception 'Set both kcalMin and kcalMax'; end if;
    if lo >= hi then raise exception 'kcalMin must be below kcalMax'; end if;
    if hi - lo > 800 then raise exception 'kcal range is wider than 800'; end if;
    if lo < 1500 then asks := asks || format('kcalMin %s is under 1,500', lo); end if;
  end if;
  if patch ? 'kcalTarget' and (nxt ->> 'kcalTarget')::numeric < 1500 then
    asks := asks || format('kcalTarget %s is under 1,500', nxt ->> 'kcalTarget');
  end if;
  foreach m in array macros loop
    if patch ?| array[m, m || 'Min', m || 'Max'] then
      t := (nxt ->> m)::numeric; lo := (nxt ->> (m || 'Min'))::numeric; hi := (nxt ->> (m || 'Max'))::numeric;
      if lo > t or t > hi or lo > hi then
        raise exception '% must sit in its range: min % / target % / max %', m, lo, t, hi;
      end if;
    end if;
  end loop;

  -- Allowed, but only after the user says yes.
  wt := nullif((nxt ->> 'weight')::numeric, 0);
  if patch ? 'weight' and (cur ->> 'weight') is not null
     and abs((nxt ->> 'weight')::numeric - (cur ->> 'weight')::numeric) > 5 then
    asks := asks || format('weight %s kg is more than 5 kg from the saved %s kg', nxt ->> 'weight', cur ->> 'weight');
  end if;
  if patch ? 'goalwt' and wt is not null and abs((nxt ->> 'goalwt')::numeric - wt) > 15 then
    asks := asks || format('target weight %s kg is more than 15 kg from the saved weight %s kg', nxt ->> 'goalwt', wt);
  end if;
  if patch ? 'protein' and wt is not null and (nxt ->> 'protein')::numeric < 1.6 * wt then
    asks := asks || format('protein %s g is under 1.6 g/kg (%s g)', nxt ->> 'protein', round(1.6 * wt));
  end if;
  if patch ? 'gender' and (cur ->> 'gender') is distinct from (nxt ->> 'gender') then
    asks := asks || format('gender %s → %s', coalesce(cur ->> 'gender', '–'), nxt ->> 'gender');
  end if;
  if (cur ->> 'cholesterolManagement')::boolean is true and (nxt ->> 'cholesterolManagement')::boolean is not true then
    asks := asks || 'cholesterol management gets switched off'::text;
  end if;
  if (cur ->> 'cholesterolManagement')::boolean is true and (
       (patch ?| array['fat','fatMax'] and ((nxt ->> 'fat')::numeric > (cur ->> 'fat')::numeric
                                            or (nxt ->> 'fatMax')::numeric > (cur ->> 'fatMax')::numeric))
       or (patch ? 'satFatPct' and (nxt ->> 'satFatPct')::numeric > (cur ->> 'satFatPct')::numeric)) then
    asks := asks || 'fat or saturated fat goes up while cholesterol management is on'::text;
  end if;

  -- What actually changes (keys that were absent before are left out of v_before).
  for r in select key, value from jsonb_each(nxt) loop
    if cur -> r.key is distinct from r.value then
      if cur ? r.key then v_before := v_before || jsonb_build_object(r.key, cur -> r.key); end if;
      v_after := v_after || jsonb_build_object(r.key, r.value);
    end if;
  end loop;

  if dry_run or v_after = '{}'::jsonb then
    return jsonb_build_object('dry_run', dry_run, 'changed', v_after <> '{}'::jsonb,
      'before', v_before, 'after', v_after, 'asks', to_jsonb(asks));
  end if;
  if cardinality(asks) > 0 and not confirmed then
    raise exception 'Needs the user''s OK first: %', array_to_string(asks, '; ');
  end if;

  nxt := nxt || jsonb_build_object('savedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  update nutrilog_settings set data = nxt, updated_at = now() where user_id = owner and profile_id = profile;
  insert into nutrilog_delegate_log (owner_id, actor_id, tbl, action, row_id, profile_id, before, after)
    values (owner, auth.uid(), 'nutrilog_settings', 'update', null, profile, v_before, v_after);
  return jsonb_build_object('dry_run', false, 'changed', true, 'before', v_before, 'after', v_after, 'asks', to_jsonb(asks));
end $$;
revoke all on function public.nutrilog_set_settings(uuid, text, jsonb, boolean, boolean) from public, anon;
grant execute on function public.nutrilog_set_settings(uuid, text, jsonb, boolean, boolean) to authenticated;

-- 4. Templates, recipes, check-ins: add / replace / delete ONE item.
--    templates, recipes: item_key = the id (tpl_…, r_…).  checkins: item_key = the
--    check-in's date stamp (as stored). item = the whole new item, or null to delete.
create or replace function public.nutrilog_set_item(
  owner uuid, profile text, area text, item_key text, item jsonb,
  confirmed boolean default false, dry_run boolean default true)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  num_keys constant text[] := array['serving','amount','kcal','protein','fat','carbs','fiber','sugar','addedSugar','satFat'];
  tbl text; cur jsonb; nxt jsonb; old_item jsonb; new_item jsonb; act text; list_key text;
  idx int; x jsonb; k text; ts timestamptz; wt numeric;
  asks text[] := '{}';
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if profile is null or profile = 'shared' then raise exception 'Pick a profile'; end if;
  if dry_run then
    if not nutrilog_can_read(owner, profile) then raise exception 'Not connected to this profile'; end if;
  elsif not nutrilog_can_edit(owner, profile) then
    raise exception 'Editing is off — ask the user to open an editing window';
  end if;
  if area is null or area not in ('templates','recipes','checkins') then
    raise exception 'area must be templates, recipes or checkins';
  end if;
  tbl := 'nutrilog_' || area;
  if item_key is null or length(item_key) not between 1 and 60 then raise exception 'item_key is missing'; end if;
  new_item := case when item is null or jsonb_typeof(item) = 'null' then null else item end;
  if new_item is not null then
    if jsonb_typeof(new_item) <> 'object' then raise exception 'item must be a JSON object (or null to delete)'; end if;
    if length(new_item::text) > 30000 then raise exception 'item is too large'; end if;
  end if;

  -- Shape checks.
  if area in ('templates','recipes') then
    if area = 'templates' and item_key !~ '^tpl_[A-Za-z0-9_]{1,40}$' then raise exception 'template ids look like tpl_123'; end if;
    if area = 'recipes' and item_key !~ '^r_[A-Za-z0-9_]{1,40}$' then raise exception 'recipe ids look like r_123'; end if;
    if new_item is not null then
      list_key := case area when 'templates' then 'meals' else 'ingredients' end;
      new_item := new_item || jsonb_build_object('id', item_key,
        'updatedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
      for k in select jsonb_object_keys(new_item) loop
        if k <> all(array['id','name','createdAt','updatedAt', list_key]
                    || case when area = 'recipes' then array['batchWeight','servings','notes'] else '{}'::text[] end) then
          raise exception '% may not have "%"', area, k;
        end if;
      end loop;
      if jsonb_typeof(new_item -> 'name') is distinct from 'string' or length(new_item ->> 'name') not between 1 and 120 then
        raise exception 'needs a name (1–120 characters)';
      end if;
      if jsonb_typeof(new_item -> list_key) is distinct from 'array' or jsonb_array_length(new_item -> list_key) not between 1 and 100 then
        raise exception 'needs 1–100 %', list_key;
      end if;
      if area = 'recipes' and new_item ? 'batchWeight' and (jsonb_typeof(new_item -> 'batchWeight') <> 'number'
         or (new_item ->> 'batchWeight')::numeric not between 1 and 100000) then
        raise exception 'batchWeight must be 1 to 100,000';
      end if;
      for x in select value from jsonb_array_elements(new_item -> list_key) loop
        if jsonb_typeof(x) <> 'object' or jsonb_typeof(x -> 'name') is distinct from 'string' then
          raise exception 'each of the % needs a name', list_key;
        end if;
        foreach k in array num_keys loop
          if x ? k and jsonb_typeof(x -> k) not in ('number','null') then raise exception '% must be a number', k; end if;
          if jsonb_typeof(x -> k) = 'number' and (x ->> k)::numeric not between 0 and 100000 then
            raise exception '% must be 0 to 100,000', k;
          end if;
        end loop;
      end loop;
    end if;
  else
    if new_item is not null then
      for k in select jsonb_object_keys(new_item) loop
        if k not in ('date','weight','mood','timing','notes') then raise exception 'check-ins may not have "%"', k; end if;
      end loop;
      if new_item ->> 'date' is distinct from item_key then
        raise exception 'item_key must equal the check-in''s date (to move one: delete it, then add a new one)';
      end if;
      begin
        ts := item_key::timestamptz;
      exception when others then
        raise exception 'date must be an ISO time, e.g. 2026-12-03T01:00:00.000Z';
      end;
      if ts > now() + interval '1 day' or ts < '2020-01-01' then raise exception 'date must not be in the future'; end if;
      if jsonb_typeof(new_item -> 'weight') is distinct from 'number' or (new_item ->> 'weight')::numeric not between 40 and 150 then
        raise exception 'weight must be 40 to 150';
      end if;
      if (new_item ? 'mood' and (jsonb_typeof(new_item -> 'mood') <> 'string' or length(new_item ->> 'mood') > 20))
         or (new_item ? 'timing' and (jsonb_typeof(new_item -> 'timing') <> 'string' or length(new_item ->> 'timing') > 20))
         or (new_item ? 'notes' and (jsonb_typeof(new_item -> 'notes') <> 'string' or length(new_item ->> 'notes') > 1000)) then
        raise exception 'mood/timing: text up to 20 characters; notes up to 1,000';
      end if;
      select nullif((data ->> 'weight')::numeric, 0) into wt from nutrilog_settings where user_id = owner and profile_id = profile;
      if wt is not null and abs((new_item ->> 'weight')::numeric - wt) > 5 then
        asks := asks || format('check-in weight %s kg is more than 5 kg from the saved %s kg', new_item ->> 'weight', wt);
      end if;
    end if;
  end if;

  execute format('select data from %I where user_id = $1 and profile_id = $2 for update', tbl) into cur using owner, profile;
  if cur is null then raise exception 'No % saved for this profile yet', area; end if;

  if area = 'checkins' then
    if jsonb_typeof(cur) <> 'array' then raise exception 'check-ins are not a list'; end if;
    select o - 1 into idx from jsonb_array_elements(cur) with ordinality c(v, o) where v ->> 'date' = item_key order by o limit 1;
    old_item := case when idx is not null then cur -> idx end;
    if new_item is null then
      if idx is null then raise exception 'No check-in at %', item_key; end if;
      nxt := cur - idx; act := 'delete';
    elsif idx is null then
      -- kept oldest → newest: the desktop treats the last one as the latest
      select jsonb_agg(v order by v ->> 'date') into nxt from jsonb_array_elements(cur || jsonb_build_array(new_item)) c(v);
      act := 'insert';
    else
      nxt := jsonb_set(cur, array[idx::text], new_item); act := 'update';
    end if;
  else
    if jsonb_typeof(cur) <> 'object' then raise exception '% are not a map', area; end if;
    old_item := cur -> item_key;
    if new_item is null then
      if old_item is null then raise exception 'No % with id %', area, item_key; end if;
      nxt := cur - item_key; act := 'delete';
    else
      if old_item ? 'createdAt' and not new_item ? 'createdAt' then
        new_item := new_item || jsonb_build_object('createdAt', old_item -> 'createdAt');
      end if;
      nxt := cur || jsonb_build_object(item_key, new_item);
      act := case when old_item is null then 'insert' else 'update' end;
    end if;
  end if;

  if (old_item - 'updatedAt') is not distinct from (new_item - 'updatedAt') then
    return jsonb_build_object('dry_run', dry_run, 'changed', false, 'action', null, 'before', old_item, 'after', old_item, 'asks', to_jsonb(asks));
  end if;
  if dry_run then
    return jsonb_build_object('dry_run', true, 'changed', true, 'action', act, 'before', old_item, 'after', new_item, 'asks', to_jsonb(asks));
  end if;
  if cardinality(asks) > 0 and not confirmed then
    raise exception 'Needs the user''s OK first: %', array_to_string(asks, '; ');
  end if;

  execute format('update %I set data = $3, updated_at = now() where user_id = $1 and profile_id = $2', tbl) using owner, profile, nxt;
  insert into nutrilog_delegate_log (owner_id, actor_id, tbl, action, row_id, profile_id, item_key, before, after)
    values (owner, auth.uid(), tbl, act, null, profile, item_key, old_item, new_item);
  return jsonb_build_object('dry_run', false, 'changed', true, 'action', act, 'before', old_item, 'after', new_item, 'asks', to_jsonb(asks));
end $$;
revoke all on function public.nutrilog_set_item(uuid, text, text, text, jsonb, boolean, boolean) from public, anon;
grant execute on function public.nutrilog_set_item(uuid, text, text, text, jsonb, boolean, boolean) to authenticated;
```

**Check (read-only).** Expect `delegate read` + `own rows` on each of the three tables, both
functions, and the `item_key` column.

```sql
select tablename, policyname from pg_policies where schemaname = 'public'
  and tablename in ('nutrilog_templates', 'nutrilog_recipes', 'nutrilog_checkins') order by 1, 2;
select proname, pg_get_function_identity_arguments(oid) from pg_proc
  where proname in ('nutrilog_set_settings', 'nutrilog_set_item');
select column_name from information_schema.columns
  where table_schema = 'public' and table_name = 'nutrilog_delegate_log' and column_name = 'item_key';
```

## 2026-12-03 (v3 Phase 2) — new settings keys for the v3 targets

The phone's new Settings writes four new keys (`goalType`, `goalDate`, `maintKcal`, `maintWeeks`)
plus a frozen `preV3` copy on its first save. The phone writes its own row directly, so this SQL
is only for the **Claude helper**: `nutrilog_set_settings` learns the four keys (and `fiberMax`
may now be null = no fibre max, like `proteinMax`). `preV3` stays out of the helper's reach
(unknown keys are refused). Asks first when `maintKcal` moves more than 300 kcal.
Replaces the function from "2026-12-03 (later)"; nothing else changes. Safe to re-run.

```sql
create or replace function public.nutrilog_set_settings(
  owner uuid, profile text, patch jsonb, confirmed boolean default false, dry_run boolean default true)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  limits constant jsonb := '{
    "goalwt":[40,150], "weeks":[4,104], "bodyfat":[5,40], "kcalTarget":[1200,4500],
    "kcalMin":[1200,4500], "kcalMax":[1200,4500],
    "protein":[60,300], "proteinMin":[60,300], "proteinMax":[60,300],
    "carbs":[50,600], "carbsMin":[50,600], "carbsMax":[50,600],
    "fat":[30,150], "fatMin":[30,150], "fatMax":[30,150],
    "fiber":[15,70], "fiberMin":[15,70], "fiberMax":[15,70],
    "weight":[40,150], "height":[140,220], "age":[15,90],
    "satFatPct":[3,15], "addedSugarCap":[0,100], "checkinFreq":[1,9999],
    "maintKcal":[1200,4500], "maintWeeks":[0,104]}';
  whole_keys constant text[] := array['weeks','age','checkinFreq','maintKcal','maintWeeks'];
  bool_keys constant text[] := array['lifetime','cholesterolManagement','macroCustomized','reminderEnabled',
    'showWeightWidget','simpleMode'];
  macro_keys constant text[] := array['protein','proteinMin','proteinMax','carbs','carbsMin','carbsMax',
    'fat','fatMin','fatMax','fiber','fiberMin','fiberMax'];
  macros constant text[] := array['protein','fat','carbs','fiber'];
  r record; e record; n numeric; d date; m text; t numeric; lo numeric; hi numeric; wt numeric;
  cur jsonb; nxt jsonb; notes jsonb;
  v_before jsonb := '{}'; v_after jsonb := '{}';
  asks text[] := '{}';
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if profile is null or profile = 'shared' then raise exception 'Pick a profile'; end if;
  if dry_run then
    if not nutrilog_can_read(owner, profile) then raise exception 'Not connected to this profile'; end if;
  elsif not nutrilog_can_edit(owner, profile) then
    raise exception 'Editing is off — ask the user to open an editing window';
  end if;
  if jsonb_typeof(patch) is distinct from 'object' or patch = '{}'::jsonb then
    raise exception 'patch must be a non-empty JSON object';
  end if;

  -- Each key on its own: allowed, type, range.
  for r in select key, value from jsonb_each(patch) loop
    if r.key = 'goal' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') not in ('recomp','-200','-500','0','300') then
        raise exception 'goal must be one of recomp, -200, -500, 0, 300';
      end if;
    elsif r.key = 'goalType' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') not in ('lose','maintain','build') then
        raise exception 'goalType must be lose, maintain or build';
      end if;
    elsif r.key = 'goalDate' then
      if jsonb_typeof(r.value) = 'null' then continue; end if;
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'goalDate must be YYYY-MM-DD or null';
      end if;
      d := (r.value #>> '{}')::date;
      if d not between current_date and current_date + 1095 then
        raise exception 'goalDate must be between today and 3 years ahead';
      end if;
    elsif r.key = 'planStartDate' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'planStartDate must be YYYY-MM-DD';
      end if;
      d := (r.value #>> '{}')::date;
      if d not between current_date - 365 and current_date + 365 then
        raise exception 'planStartDate must be within a year of today';
      end if;
    elsif r.key = any(bool_keys) then
      if jsonb_typeof(r.value) <> 'boolean' then raise exception '% must be true or false', r.key; end if;
    elsif r.key = 'activity' then
      if jsonb_typeof(r.value) <> 'number' or (r.value #>> '{}')::numeric not in (1.2, 1.375, 1.55, 1.725, 1.9) then
        raise exception 'activity must be 1.2, 1.375, 1.55, 1.725 or 1.9 (the desktop list)';
      end if;
    elsif r.key = 'gender' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') not in ('M','F') then
        raise exception 'gender must be M or F';
      end if;
    elsif r.key = 'displayName' then
      if jsonb_typeof(r.value) <> 'string' or length(r.value #>> '{}') not between 1 and 40 then
        raise exception 'displayName must be 1–40 characters';
      end if;
    elsif r.key in ('theme','variant') then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') !~ '^[a-z][a-z0-9-]{0,19}$' then
        raise exception '% must be a short lowercase name', r.key;
      end if;
    elsif r.key = 'reminderTime' then
      if jsonb_typeof(r.value) <> 'string' or (r.value #>> '{}') !~ '^([01]\d|2[0-3]):[0-5]\d$' then
        raise exception 'reminderTime must be HH:MM';
      end if;
    elsif r.key in ('macroOrder','streakOrder') then
      if jsonb_typeof(r.value) <> 'array' or jsonb_array_length(r.value) > 4
         or exists (select 1 from jsonb_array_elements(r.value) x
                    where jsonb_typeof(x) <> 'string' or (x #>> '{}') <> all(macros)) then
        raise exception '% must list protein, fat, carbs, fiber', r.key;
      end if;
    elsif r.key = 'templateOrder' then
      if jsonb_typeof(r.value) <> 'array' or jsonb_array_length(r.value) > 500
         or exists (select 1 from jsonb_array_elements(r.value) x
                    where jsonb_typeof(x) <> 'string' or (x #>> '{}') !~ '^tpl_[A-Za-z0-9_]{1,40}$') then
        raise exception 'templateOrder must be a list of template ids';
      end if;
    elsif r.key in ('streakMacros','widgetHide') then
      if jsonb_typeof(r.value) <> 'object'
         or (select count(*) from jsonb_object_keys(r.value)) > 20
         or exists (select 1 from jsonb_each(r.value) x
                    where x.key !~ '^[A-Za-z]{1,20}$' or jsonb_typeof(x.value) <> 'boolean') then
        raise exception '% must map short names to true/false', r.key;
      end if;
    elsif r.key = 'dayNotes' then
      -- Merged per date (not replaced); a null note deletes that date's note.
      if jsonb_typeof(r.value) <> 'object' or r.value = '{}'::jsonb then
        raise exception 'dayNotes must be {"YYYY-MM-DD": "note" or null}';
      end if;
      for e in select key, value from jsonb_each(r.value) loop
        if e.key !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(e.value) not in ('string','null')
           or length(coalesce(e.value #>> '{}', '')) > 2000 then
          raise exception 'dayNotes must be {"YYYY-MM-DD": "note" or null}, notes up to 2,000 characters';
        end if;
      end loop;
    elsif limits ? r.key then
      if r.key in ('proteinMax','fiberMax') and jsonb_typeof(r.value) = 'null' then continue; end if;
      if jsonb_typeof(r.value) <> 'number' then raise exception '% must be a number', r.key; end if;
      n := (r.value #>> '{}')::numeric;
      if n not between (limits -> r.key ->> 0)::numeric and (limits -> r.key ->> 1)::numeric then
        raise exception '% must be % to %', r.key, limits -> r.key ->> 0, limits -> r.key ->> 1;
      end if;
      if r.key = any(whole_keys) and n <> trunc(n) then raise exception '% must be a whole number', r.key; end if;
    else
      raise exception 'Claude may not change "%"', r.key;
    end if;
  end loop;

  select data into cur from nutrilog_settings where user_id = owner and profile_id = profile for update;
  if not found then raise exception 'No settings saved for this profile yet'; end if;
  cur := coalesce(cur, '{}');
  nxt := cur || (patch - 'dayNotes');
  if patch ? 'dayNotes' then
    notes := case when jsonb_typeof(cur -> 'dayNotes') = 'object' then cur -> 'dayNotes' else '{}' end || (patch -> 'dayNotes');
    select coalesce(jsonb_object_agg(key, value), '{}') into notes from jsonb_each(notes) where jsonb_typeof(value) <> 'null';
    nxt := nxt || jsonb_build_object('dayNotes', notes);
  end if;
  if patch ?| macro_keys and not patch ? 'macroCustomized' then nxt := nxt || '{"macroCustomized": true}'; end if;

  -- Values that belong together.
  if patch ?| array['kcalMin','kcalMax'] then
    lo := (nxt ->> 'kcalMin')::numeric; hi := (nxt ->> 'kcalMax')::numeric;
    if lo is null or hi is null then raise exception 'Set both kcalMin and kcalMax'; end if;
    if lo >= hi then raise exception 'kcalMin must be below kcalMax'; end if;
    if hi - lo > 800 then raise exception 'kcal range is wider than 800'; end if;
    if lo < 1500 then asks := asks || format('kcalMin %s is under 1,500', lo); end if;
  end if;
  if patch ? 'kcalTarget' and (nxt ->> 'kcalTarget')::numeric < 1500 then
    asks := asks || format('kcalTarget %s is under 1,500', nxt ->> 'kcalTarget');
  end if;
  foreach m in array macros loop
    if patch ?| array[m, m || 'Min', m || 'Max'] then
      t := (nxt ->> m)::numeric; lo := (nxt ->> (m || 'Min'))::numeric; hi := (nxt ->> (m || 'Max'))::numeric;
      if lo > t or t > hi or lo > hi then
        raise exception '% must sit in its range: min % / target % / max %', m, lo, t, hi;
      end if;
    end if;
  end loop;

  -- Allowed, but only after the user says yes.
  wt := nullif((nxt ->> 'weight')::numeric, 0);
  if patch ? 'weight' and (cur ->> 'weight') is not null
     and abs((nxt ->> 'weight')::numeric - (cur ->> 'weight')::numeric) > 5 then
    asks := asks || format('weight %s kg is more than 5 kg from the saved %s kg', nxt ->> 'weight', cur ->> 'weight');
  end if;
  if patch ? 'goalwt' and wt is not null and abs((nxt ->> 'goalwt')::numeric - wt) > 15 then
    asks := asks || format('target weight %s kg is more than 15 kg from the saved weight %s kg', nxt ->> 'goalwt', wt);
  end if;
  if patch ? 'protein' and wt is not null and (nxt ->> 'protein')::numeric < 1.6 * wt then
    asks := asks || format('protein %s g is under 1.6 g/kg (%s g)', nxt ->> 'protein', round(1.6 * wt));
  end if;
  if patch ? 'maintKcal' and (cur ->> 'maintKcal') is not null
     and abs((nxt ->> 'maintKcal')::numeric - (cur ->> 'maintKcal')::numeric) > 300 then
    asks := asks || format('maintenance %s kcal is more than 300 from the saved %s', nxt ->> 'maintKcal', cur ->> 'maintKcal');
  end if;
  if patch ? 'gender' and (cur ->> 'gender') is distinct from (nxt ->> 'gender') then
    asks := asks || format('gender %s → %s', coalesce(cur ->> 'gender', '–'), nxt ->> 'gender');
  end if;
  if (cur ->> 'cholesterolManagement')::boolean is true and (nxt ->> 'cholesterolManagement')::boolean is not true then
    asks := asks || 'cholesterol management gets switched off'::text;
  end if;
  if (cur ->> 'cholesterolManagement')::boolean is true and (
       (patch ?| array['fat','fatMax'] and ((nxt ->> 'fat')::numeric > (cur ->> 'fat')::numeric
                                            or (nxt ->> 'fatMax')::numeric > (cur ->> 'fatMax')::numeric))
       or (patch ? 'satFatPct' and (nxt ->> 'satFatPct')::numeric > (cur ->> 'satFatPct')::numeric)) then
    asks := asks || 'fat or saturated fat goes up while cholesterol management is on'::text;
  end if;

  -- What actually changes (keys that were absent before are left out of v_before).
  for r in select key, value from jsonb_each(nxt) loop
    if cur -> r.key is distinct from r.value then
      if cur ? r.key then v_before := v_before || jsonb_build_object(r.key, cur -> r.key); end if;
      v_after := v_after || jsonb_build_object(r.key, r.value);
    end if;
  end loop;

  if dry_run or v_after = '{}'::jsonb then
    return jsonb_build_object('dry_run', dry_run, 'changed', v_after <> '{}'::jsonb,
      'before', v_before, 'after', v_after, 'asks', to_jsonb(asks));
  end if;
  if cardinality(asks) > 0 and not confirmed then
    raise exception 'Needs the user''s OK first: %', array_to_string(asks, '; ');
  end if;

  nxt := nxt || jsonb_build_object('savedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  update nutrilog_settings set data = nxt, updated_at = now() where user_id = owner and profile_id = profile;
  insert into nutrilog_delegate_log (owner_id, actor_id, tbl, action, row_id, profile_id, before, after)
    values (owner, auth.uid(), 'nutrilog_settings', 'update', null, profile, v_before, v_after);
  return jsonb_build_object('dry_run', false, 'changed', true, 'before', v_before, 'after', v_after, 'asks', to_jsonb(asks));
end $$;
revoke all on function public.nutrilog_set_settings(uuid, text, jsonb, boolean, boolean) from public, anon;
grant execute on function public.nutrilog_set_settings(uuid, text, jsonb, boolean, boolean) to authenticated;
```

Check:

```sql
select pg_get_function_identity_arguments(oid) from pg_proc where proname = 'nutrilog_set_settings';
```
