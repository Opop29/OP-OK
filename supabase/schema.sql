-- OP-OK karaoke database schema for Supabase/PostgreSQL

create table if not exists public.rooms (
  code text primary key,
  admin_session_id text not null,
  status text not null default 'waiting' check (status in ('waiting', 'active', 'closed')),
  queue_mode text not null default 'fifo' check (queue_mode in ('fifo', 'shuffle', 'priority')),
  max_songs_per_user integer not null default 2,
  created_at timestamptz not null default now(),
  playback jsonb not null default '{"currentSongId":null,"playbackStatus":"idle","startedAt":null}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.participants (
  room_code text not null references public.rooms(code) on delete cascade,
  id text not null,
  session_id text not null,
  nickname text not null,
  role text not null check (role in ('admin', 'participant')),
  connection_status text not null default 'offline' check (connection_status in ('online', 'offline', 'removed')),
  joined_at timestamptz not null default now(),
  primary key (room_code, id),
  unique (room_code, session_id)
);

create table if not exists public.songs (
  id text primary key,
  room_code text not null references public.rooms(code) on delete cascade,
  participant_id text not null,
  nickname text not null,
  youtube_video_id text not null,
  title text not null,
  thumbnail_url text,
  channel_title text,
  queue_position integer,
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'played')),
  preparation_status text not null default 'preparing' check (preparation_status in ('preparing', 'ready')),
  added_at timestamptz not null default now()
);

create index if not exists songs_room_status_position_idx
  on public.songs (room_code, status, queue_position);

create index if not exists participants_room_status_idx
  on public.participants (room_code, connection_status);

alter table public.rooms enable row level security;
alter table public.participants enable row level security;
alter table public.songs enable row level security;

-- The Node server uses SUPABASE_SERVICE_ROLE_KEY, so no browser policies are needed.
-- Revoke direct anonymous access; server-side service role remains able to use the tables.
revoke all on public.rooms, public.participants, public.songs from anon;
revoke all on public.rooms, public.participants, public.songs from authenticated;
