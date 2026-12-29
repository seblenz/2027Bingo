-- ============================================================================
--  BINGO 2027 - DATABASE SETUP
--
--  Copy this whole file into the Supabase "SQL Editor" and press "Run".
--  It is safe to run it again later: it never deletes players or predictions.
--
--  The group code is NOT in this file. You set it in a separate step
--  (see README.md, step 3).
-- ============================================================================


-- ----------------------------------------------------------------------------
--  1. SETTINGS
--  Running this file again does not overwrite settings that already exist.
--  To change one later, use the ready-made commands in README.md.
-- ----------------------------------------------------------------------------

create table if not exists public.settings (
  id          int primary key default 1 check (id = 1),   -- only one row allowed
  lock_at     timestamptz not null,                       -- predictions freeze at this moment
  max_players int  not null check (max_players between 1 and 50),
  categories  text[] not null check (cardinality(categories) between 1 and 6),
  news_from   date not null,                              -- older news is ignored
  news_until  date not null,                              -- last possible event date
  shuffled_at timestamptz,                                -- when the final shuffle happened
  check (news_until > news_from)
);

-- Upgrade for databases created before the final shuffle existed. It runs only once.
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'settings' and column_name = 'shuffled_at') then
    alter table public.settings add column shuffled_at timestamptz;
    update public.settings set max_players = 50 where id = 1 and max_players = 10;
  end if;
end
$$;

insert into public.settings (id, lock_at, max_players, categories, news_from, news_until)
values (
  1,
  -- "End of January 10" is the first moment of January 11, New York time.
  timestamp '2027-01-11 00:00:00' at time zone 'America/New_York',
  50,
  array['Social', 'Economic', 'Political'],
  date '2027-01-01',
  date '2027-12-31'
)
on conflict (id) do nothing;


-- ----------------------------------------------------------------------------
--  2. PUBLIC TABLES (everyone may read these, nobody may write directly)
-- ----------------------------------------------------------------------------

create table if not exists public.players (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 20),
  created_at timestamptz not null default now()
);

-- "Maya" and "maya" count as the same name.
create unique index if not exists players_name_unique on public.players (lower(name));

create table if not exists public.predictions (
  id         uuid primary key default gen_random_uuid(),
  player_id  uuid not null references public.players (id) on delete cascade,
  -- Squares are numbered 0 to 24, row by row. 12 is the free centre square.
  position   smallint not null check (position between 0 and 24 and position <> 12),
  text       text not null check (char_length(text) between 3 and 140),
  category   text not null,
  keywords   text not null default '' check (char_length(keywords) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  checked_at timestamptz,
  checked_by uuid references public.players (id) on delete set null,
  news_url   text check (news_url ~* '^https?://[^[:space:]]+$' and char_length(news_url) <= 2000),
  event_date date,
  -- "deferrable" lets a shuffle move all squares in one go.
  constraint predictions_one_per_square unique (player_id, position) deferrable initially immediate
);


-- ----------------------------------------------------------------------------
--  3. PRIVATE TABLES (visitors cannot see that these exist)
-- ----------------------------------------------------------------------------

create schema if not exists private;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Holds only a scrambled version (hash) of the group code, never the code.
create table if not exists private.group_code (
  id         int primary key default 1 check (id = 1),
  code_hash  text not null,
  updated_at timestamptz not null default now()
);

-- Wrong guesses, so that repeated guessing can be slowed down.
create table if not exists private.wrong_guesses (
  id         bigint generated always as identity primary key,
  visitor    text not null,                               -- scrambled internet address
  guessed_at timestamptz not null default now()
);
create index if not exists wrong_guesses_time on private.wrong_guesses (guessed_at);

-- News scan results, reused for 24 hours.
create table if not exists private.scan_results (
  prediction_id uuid primary key references public.predictions (id) on delete cascade,
  query         text not null,
  source        text not null,
  matches       jsonb not null,
  scanned_at    timestamptz not null default now()
);

-- Headlines somebody dismissed.
create table if not exists private.dismissed_headlines (
  prediction_id uuid not null references public.predictions (id) on delete cascade,
  url           text not null check (char_length(url) <= 2000),
  title         text not null default '' check (char_length(title) <= 500),
  dismissed_at  timestamptz not null default now(),
  primary key (prediction_id, url)
);

-- Remembers when GDELT may be asked again (at most once every 5 seconds).
create table if not exists private.gdelt_clock (
  id      int primary key default 1 check (id = 1),
  free_at timestamptz not null default now()
);
insert into private.gdelt_clock (id) values (1) on conflict (id) do nothing;


-- ----------------------------------------------------------------------------
--  4. ROW LEVEL SECURITY AND TABLE PERMISSIONS
-- ----------------------------------------------------------------------------

alter table public.settings             enable row level security;
alter table public.players              enable row level security;
alter table public.predictions          enable row level security;
alter table private.group_code          enable row level security;
alter table private.wrong_guesses       enable row level security;
alter table private.scan_results        enable row level security;
alter table private.dismissed_headlines enable row level security;
alter table private.gdelt_clock         enable row level security;

-- Take away everything first, then allow reading only.
revoke all on public.settings, public.players, public.predictions from public, anon, authenticated;
grant select on public.settings, public.players, public.predictions to anon;

revoke all on schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated, service_role;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'settings' and policyname = 'Everyone can read') then
    create policy "Everyone can read" on public.settings for select to anon using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'players' and policyname = 'Everyone can read') then
    create policy "Everyone can read" on public.players for select to anon using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'predictions' and policyname = 'Everyone can read') then
    create policy "Everyone can read" on public.predictions for select to anon using (true);
  end if;
end
$$;


-- ----------------------------------------------------------------------------
--  5. PRIVATE HELPERS (only the database itself can run these)
-- ----------------------------------------------------------------------------

-- Sets or changes the group code. You run this yourself in the SQL Editor:
--   select private.set_group_code('your secret code here');
create or replace function private.set_group_code(p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_code is null or char_length(btrim(p_code)) < 10 then
    raise exception 'Please choose a longer group code: at least 10 characters.';
  end if;
  if octet_length(btrim(p_code)) > 72 then
    raise exception 'Please choose a shorter group code: at most 72 characters.';
  end if;

  insert into private.group_code (id, code_hash, updated_at)
  values (1, extensions.crypt(btrim(p_code), extensions.gen_salt('bf', 8)), now())
  on conflict (id) do update set code_hash = excluded.code_hash, updated_at = now();

  delete from private.wrong_guesses where true;
  return 'Group code saved. Only a scrambled version of it is stored.';
end
$$;

-- Shorthand for answers such as {"ok": false, "error": "locked"}.
create or replace function private.fail(p_error text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('ok', false, 'error', p_error)
$$;

-- Returns null when the code is right, otherwise the reason it was refused.
-- It returns a reason instead of raising an error, because an error would also
-- undo the note about the wrong guess.
create or replace function private.refuse_code(p_code text, p_visitor text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_headers jsonb;
  v_visitor text := p_visitor;
  v_hash    text;
begin
  if v_visitor is null then
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
    v_visitor := coalesce(
      v_headers ->> 'cf-connecting-ip',
      split_part(v_headers ->> 'x-forwarded-for', ',', 1),
      'unknown'
    );
  end if;
  v_visitor := md5('bingo-2027:' || btrim(v_visitor));

  -- One check at a time per visitor, so many guesses at once do not slip through.
  perform pg_advisory_xact_lock(hashtext('bingo-guess:' || v_visitor));

  -- At most 10 wrong guesses per visitor in 15 minutes, and 300 per hour overall.
  if (select count(*) from private.wrong_guesses
       where visitor = v_visitor and guessed_at > now() - interval '15 minutes') >= 10
     or (select count(*) from private.wrong_guesses
       where guessed_at > now() - interval '1 hour') >= 300
  then
    return 'too_many_guesses';
  end if;

  select code_hash into v_hash from private.group_code where id = 1;
  if v_hash is null then
    return 'code_not_set';
  end if;

  if p_code is not null
     and octet_length(btrim(p_code)) <= 72
     and extensions.crypt(btrim(p_code), v_hash) = v_hash
  then
    return null;
  end if;

  insert into private.wrong_guesses (visitor) values (v_visitor);
  delete from private.wrong_guesses where guessed_at < now() - interval '1 day';
  return 'wrong_code';
end
$$;

-- Uses the real time of this very moment, also for a request that had to wait.
create or replace function private.is_locked()
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select clock_timestamp() >= lock_at from public.settings where id = 1
$$;

-- Moves predictions to random squares (never the centre).
-- Checks, links and dates stay attached to their prediction.
-- Without a player, every card is shuffled.
create or replace function private.shuffle_squares(p_player_id uuid default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.predictions p
     set position = spots.square
    from (select id, player_id, row_number() over (partition by player_id order by id) as n
            from public.predictions
           where p_player_id is null or player_id = p_player_id) mine
    join (select pl.id as player_id, square, row_number() over (partition by pl.id order by random()) as n
            from public.players pl cross join generate_series(0, 24) as square
           where square <> 12) spots using (player_id, n)
   where p.id = mine.id
$$;

-- Removes line breaks, control characters and repeated spaces.
create or replace function private.tidy(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(coalesce(p_text, ''), '[[:space:][:cntrl:]]+', ' ', 'g'))
$$;


-- ----------------------------------------------------------------------------
--  6. FUNCTIONS THE WEBSITE USES
--  Every one of them checks the group code before doing anything.
--  The only exception is the final shuffle, which explains itself below.
-- ----------------------------------------------------------------------------

create or replace function public.check_group_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refused text := private.refuse_code(p_code);
begin
  if v_refused is not null then return private.fail(v_refused); end if;
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.add_player(p_code text, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refused text := private.refuse_code(p_code);
  v_name    text := private.tidy(p_name);
  v_id      uuid;
begin
  if v_refused is not null then return private.fail(v_refused); end if;
  if private.is_locked() then return private.fail('locked'); end if;
  if char_length(v_name) not between 1 and 20 then return private.fail('bad_name'); end if;

  -- One new player at a time, so the limit cannot be passed by accident.
  perform pg_advisory_xact_lock(hashtext('bingo-add-player'));
  if exists (select 1 from public.players where lower(name) = lower(v_name)) then
    return private.fail('name_taken');
  end if;
  if (select count(*) from public.players) >= (select max_players from public.settings where id = 1) then
    return private.fail('game_full');
  end if;

  insert into public.players (name) values (v_name) returning id into v_id;
  return jsonb_build_object('ok', true, 'player_id', v_id);
end
$$;

-- Adds a prediction to an empty square, or replaces the text of a filled one.
create or replace function public.save_prediction(
  p_code text, p_player_id uuid, p_position int, p_text text, p_category text, p_keywords text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refused  text := private.refuse_code(p_code);
  v_text     text := private.tidy(p_text);
  v_keywords text := private.tidy(p_keywords);
  v_old      public.predictions;
begin
  if v_refused is not null then return private.fail(v_refused); end if;
  if p_position is null or p_position not between 0 and 24 or p_position = 12 then
    return private.fail('bad_square');
  end if;
  if char_length(v_text) not between 3 and 140 then return private.fail('bad_text'); end if;
  if char_length(v_keywords) > 100 then return private.fail('bad_keywords'); end if;
  if p_category is null
     or not (p_category = any (select unnest(categories) from public.settings where id = 1)) then
    return private.fail('bad_category');
  end if;

  -- Locking the player row makes two devices save one after the other.
  perform 1 from public.players where id = p_player_id for no key update;
  if not found then return private.fail('no_player'); end if;
  -- Checked only now, because this request may have waited for the final shuffle.
  if private.is_locked() then return private.fail('locked'); end if;

  select * into v_old from public.predictions
   where player_id = p_player_id and position = p_position;
  if found then
    if v_old.checked_at is not null then return private.fail('already_checked'); end if;
    update public.predictions
       set text = v_text, category = p_category, keywords = v_keywords, updated_at = now()
     where id = v_old.id;
  else
    insert into public.predictions (player_id, position, text, category, keywords)
    values (p_player_id, p_position, v_text, p_category, v_keywords);
  end if;
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.delete_prediction(p_code text, p_prediction_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refused text := private.refuse_code(p_code);
  v_row     public.predictions;
begin
  if v_refused is not null then return private.fail(v_refused); end if;
  if private.is_locked() then return private.fail('locked'); end if;

  select * into v_row from public.predictions where id = p_prediction_id for update;
  if not found then return private.fail('no_prediction'); end if;
  if v_row.checked_at is not null then return private.fail('already_checked'); end if;

  delete from public.predictions where id = p_prediction_id;
  return jsonb_build_object('ok', true);
end
$$;

-- Shuffles one card, as often as the player likes before the lock.
create or replace function public.shuffle_card(p_code text, p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refused text := private.refuse_code(p_code);
begin
  if v_refused is not null then return private.fail(v_refused); end if;
  perform 1 from public.players where id = p_player_id for no key update;
  if not found then return private.fail('no_player'); end if;
  if private.is_locked() then return private.fail('locked'); end if;

  perform private.shuffle_squares(p_player_id);
  return jsonb_build_object('ok', true);
end
$$;

-- The final shuffle: once the cards are locked, every card is shuffled exactly
-- once, so nobody can plan a line. The first visitor after the lock starts it.
-- It needs no group code, because it cannot do anything else: before the lock
-- and after the first time it changes nothing.
create or replace function public.final_shuffle()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.settings;
begin
  -- Locking the row makes simultaneous visitors wait, so only one can shuffle.
  select * into v_settings from public.settings where id = 1 for update;
  -- If the lock date is moved to a later day, the cards are shuffled again then.
  if clock_timestamp() < v_settings.lock_at or v_settings.shuffled_at >= v_settings.lock_at then
    return jsonb_build_object('ok', true, 'shuffled', false);
  end if;

  -- Wait for players who are saving at this very moment.
  perform 1 from public.players order by id for no key update;
  perform private.shuffle_squares();
  update public.settings set shuffled_at = clock_timestamp() where id = 1;
  return jsonb_build_object('ok', true, 'shuffled', true);
end
$$;

-- Search keywords may be improved all year. They do not change the prediction.
create or replace function public.set_keywords(p_code text, p_prediction_id uuid, p_keywords text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refused  text := private.refuse_code(p_code);
  v_keywords text := private.tidy(p_keywords);
begin
  if v_refused is not null then return private.fail(v_refused); end if;
  if char_length(v_keywords) > 100 then return private.fail('bad_keywords'); end if;

  update public.predictions set keywords = v_keywords where id = p_prediction_id;
  if not found then return private.fail('no_prediction'); end if;
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.check_square(
  p_code text, p_prediction_id uuid, p_player_id uuid, p_news_url text default null, p_event_date date default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refused text := private.refuse_code(p_code);
  v_url     text := nullif(btrim(coalesce(p_news_url, '')), '');
  v_row     public.predictions;
  v_from    date;
  v_until   date;
begin
  if v_refused is not null then return private.fail(v_refused); end if;
  if not exists (select 1 from public.players where id = p_player_id) then
    return private.fail('no_player');
  end if;
  if v_url is not null and (v_url !~* '^https?://[^[:space:]]+$' or char_length(v_url) > 2000) then
    return private.fail('bad_link');
  end if;

  select news_from, news_until into v_from, v_until from public.settings where id = 1;
  -- "+ 1" because it can already be tomorrow in other parts of the world.
  if p_event_date is not null
     and (p_event_date not between v_from and v_until or p_event_date > current_date + 1) then
    return private.fail('bad_date');
  end if;

  select * into v_row from public.predictions where id = p_prediction_id for update;
  if not found then return private.fail('no_prediction'); end if;
  if v_row.checked_at is not null then return private.fail('already_checked'); end if;

  update public.predictions
     set checked_at = now(), checked_by = p_player_id, news_url = v_url, event_date = p_event_date
   where id = p_prediction_id;
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.uncheck_square(p_code text, p_prediction_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refused text := private.refuse_code(p_code);
begin
  if v_refused is not null then return private.fail(v_refused); end if;
  update public.predictions
     set checked_at = null, checked_by = null, news_url = null, event_date = null
   where id = p_prediction_id;
  if not found then return private.fail('no_prediction'); end if;
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.dismiss_headline(
  p_code text, p_prediction_id uuid, p_url text, p_title text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refused text := private.refuse_code(p_code);
begin
  if v_refused is not null then return private.fail(v_refused); end if;
  if p_url is null or p_url !~* '^https?://[^[:space:]]+$' or char_length(p_url) > 2000 then
    return private.fail('bad_link');
  end if;
  if not exists (select 1 from public.predictions where id = p_prediction_id) then
    return private.fail('no_prediction');
  end if;

  insert into private.dismissed_headlines (prediction_id, url, title)
  values (p_prediction_id, p_url, left(private.tidy(p_title), 500))
  on conflict (prediction_id, url) do nothing;
  return jsonb_build_object('ok', true);
end
$$;


-- ----------------------------------------------------------------------------
--  7. FUNCTIONS ONLY THE "scan-news" EDGE FUNCTION USES
-- ----------------------------------------------------------------------------

-- Checks the code and returns everything needed to search for one prediction.
create or replace function public.scan_begin(p_code text, p_prediction_id uuid, p_visitor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refused text := private.refuse_code(p_code, coalesce(p_visitor, 'unknown'));
  v_row     public.predictions;
  v_saved   private.scan_results;
begin
  if v_refused is not null then return private.fail(v_refused); end if;
  select * into v_row from public.predictions where id = p_prediction_id;
  if not found then return private.fail('no_prediction'); end if;
  select * into v_saved from private.scan_results
   where prediction_id = p_prediction_id and scanned_at > now() - interval '24 hours';

  return jsonb_build_object(
    'ok', true,
    'text', v_row.text,
    'keywords', v_row.keywords,
    'checked', v_row.checked_at is not null,
    'news_from', (select news_from from public.settings where id = 1),
    'saved', case when v_saved.prediction_id is not null then to_jsonb(v_saved) end,
    'dismissed', coalesce((
      select jsonb_agg(jsonb_build_object('url', url, 'title', title))
        from private.dismissed_headlines where prediction_id = p_prediction_id), '[]'::jsonb)
  );
end
$$;

create or replace function public.scan_save(
  p_prediction_id uuid, p_query text, p_source text, p_matches jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.scan_results (prediction_id, query, source, matches, scanned_at)
  values (p_prediction_id, p_query, p_source, p_matches, now())
  on conflict (prediction_id) do update
    set query = excluded.query, source = excluded.source,
        matches = excluded.matches, scanned_at = excluded.scanned_at
$$;

-- Reserves the next free GDELT moment and says how many milliseconds to wait.
-- This works even when several people scan at the same time.
create or replace function public.scan_gdelt_wait()
returns int
language sql
security definer
set search_path = ''
as $$
  update private.gdelt_clock
     set free_at = greatest(free_at, clock_timestamp()) + interval '5500 milliseconds'
   where id = 1
  returning greatest(0, extract(epoch from (free_at - interval '5500 milliseconds' - clock_timestamp())) * 1000)::int
$$;


-- ----------------------------------------------------------------------------
--  8. WHO MAY RUN WHICH FUNCTION
--  Postgres lets everyone run new functions unless we take that away.
-- ----------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated, service_role;

revoke all on function
  public.check_group_code(text),
  public.add_player(text, text),
  public.save_prediction(text, uuid, int, text, text, text),
  public.delete_prediction(text, uuid),
  public.shuffle_card(text, uuid),
  public.final_shuffle(),
  public.set_keywords(text, uuid, text),
  public.check_square(text, uuid, uuid, text, date),
  public.uncheck_square(text, uuid),
  public.dismiss_headline(text, uuid, text, text),
  public.scan_begin(text, uuid, text),
  public.scan_save(uuid, text, text, jsonb),
  public.scan_gdelt_wait()
from public, anon, authenticated, service_role;

-- The website (these all check the group code, except the final shuffle):
grant execute on function
  public.check_group_code(text),
  public.add_player(text, text),
  public.save_prediction(text, uuid, int, text, text, text),
  public.delete_prediction(text, uuid),
  public.shuffle_card(text, uuid),
  public.final_shuffle(),
  public.set_keywords(text, uuid, text),
  public.check_square(text, uuid, uuid, text, date),
  public.uncheck_square(text, uuid),
  public.dismiss_headline(text, uuid, text, text)
to anon;

-- The Edge Function:
grant execute on function
  public.scan_begin(text, uuid, text),
  public.scan_save(uuid, text, text, jsonb),
  public.scan_gdelt_wait()
to service_role;

-- Tell the web interface of the database to notice the new functions right away.
notify pgrst, 'reload schema';

select format(
  'Bingo 2027 database is ready. Players allowed: %s. Group code: %s',
  (select max_players from public.settings where id = 1),
  case when exists (select 1 from private.group_code)
       then 'already set.' else 'not set yet, see README step 3.' end
) as result;
