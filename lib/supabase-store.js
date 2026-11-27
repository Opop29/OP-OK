const { createClient } = require('@supabase/supabase-js');

let client = null;

function getClient() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  if (!client) {
    client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return client;
}

async function loadRooms() {
  const db = getClient();
  if (!db) return null;

  const [roomResult, participantResult, songResult] = await Promise.all([
    db.from('rooms').select('*'),
    db.from('participants').select('*'),
    db.from('songs').select('*')
  ]);

  if (roomResult.error) throw roomResult.error;
  if (participantResult.error) throw participantResult.error;
  if (songResult.error) throw songResult.error;

  const rooms = {};
  for (const row of roomResult.data || []) {
    rooms[row.code] = {
      code: row.code,
      adminSessionId: row.admin_session_id,
      status: row.status,
      queueMode: row.queue_mode,
      maxSongsPerUser: row.max_songs_per_user,
      createdAt: row.created_at,
      participants: {},
      songs: [],
      playedIds: [],
      playback: row.playback || { currentSongId: null, playbackStatus: 'idle', startedAt: null, updatedAt: null }
    };
  }

  for (const row of participantResult.data || []) {
    const room = rooms[row.room_code];
    if (!room) continue;
    room.participants[row.id] = {
      id: row.id,
      sessionId: row.session_id,
      nickname: row.nickname,
      role: row.role,
      connectionStatus: row.connection_status,
      joinedAt: row.joined_at
    };
  }

  for (const row of songResult.data || []) {
    const room = rooms[row.room_code];
    if (!room) continue;
    const song = {
      id: row.id,
      roomId: row.room_code,
      participantId: row.participant_id,
      nickname: row.nickname,
      youtubeVideoId: row.youtube_video_id,
      title: row.title,
      thumbnailUrl: row.thumbnail_url,
      channelTitle: row.channel_title,
      queuePosition: row.queue_position,
      status: row.status,
      preparationStatus: row.preparation_status,
      addedAt: row.added_at
    };
    room.songs.push(song);
    if (row.status === 'played') room.playedIds.push(row.id);
  }

  return rooms;
}

async function saveRoom(room) {
  const db = getClient();
  if (!db) return;

  const playback = room.playback || {};
  const roomRow = {
    code: room.code,
    admin_session_id: room.adminSessionId,
    status: room.status,
    queue_mode: room.queueMode,
    max_songs_per_user: room.maxSongsPerUser,
    created_at: room.createdAt,
    playback,
    updated_at: new Date().toISOString()
  };

  const participantRows = Object.values(room.participants || {}).map(p => ({
    room_code: room.code,
    id: p.id,
    session_id: p.sessionId,
    nickname: p.nickname,
    role: p.role,
    connection_status: p.connectionStatus,
    joined_at: p.joinedAt
  }));

  const songRows = (room.songs || []).map(s => ({
    id: s.id,
    room_code: room.code,
    participant_id: s.participantId,
    nickname: s.nickname,
    youtube_video_id: s.youtubeVideoId,
    title: s.title,
    thumbnail_url: s.thumbnailUrl || null,
    channel_title: s.channelTitle || null,
    queue_position: s.queuePosition,
    status: s.status,
    preparation_status: s.preparationStatus,
    added_at: s.addedAt
  }));

  const roomResult = await db.from('rooms').upsert(roomRow, { onConflict: 'code' });
  if (roomResult.error) throw roomResult.error;

  if (participantRows.length) {
    const result = await db.from('participants').upsert(participantRows, { onConflict: 'room_code,id' });
    if (result.error) throw result.error;
  }
  if (songRows.length) {
    const result = await db.from('songs').upsert(songRows, { onConflict: 'id' });
    if (result.error) throw result.error;
  }
}

module.exports = { getClient, loadRooms, saveRoom };
