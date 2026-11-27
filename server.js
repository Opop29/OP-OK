require('dotenv').config();

// Support both direct project URLs and accidentally supplied REST URLs.
process.env.SUPABASE_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '')
  .trim()
  .replace(/\/rest\/v1\/?$/, '');

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');
const { loadRooms, saveRoom } = require('./lib/supabase-store');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true, credentials: true } });
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'rooms.json');

app.use(express.json());
app.use(express.static(__dirname));

let rooms = {};
let saveTimer;

async function initializeRooms() {
  try {
    const databaseRooms = await loadRooms();
    if (databaseRooms) {
      rooms = databaseRooms;
      console.log(`Loaded ${Object.keys(rooms).length} room(s) from Supabase.`);
      return;
    }
  } catch (error) {
    console.error('Unable to load rooms from Supabase:', error.message);
  }

  try { rooms = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { rooms = {}; }
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    await fs.promises.writeFile(DATA_FILE, JSON.stringify(rooms, null, 2)).catch(() => {});

    for (const room of Object.values(rooms)) {
      try { await saveRoom(room); }
      catch (error) { console.error(`Unable to save room ${room.code}:`, error.message); }
    }
  }, 50);
}

function now() { return new Date().toISOString(); }
function code() { return Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join(''); }
function cleanNickname(value) { return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 24); }
function publicRoom(room) {
  return {
    code: room.code,
    status: room.status,
    queueMode: room.queueMode,
    maxSongsPerUser: room.maxSongsPerUser,
    createdAt: room.createdAt,
    participants: Object.values(room.participants).map(p => ({
      id: p.id,
      nickname: p.nickname,
      role: p.role,
      connectionStatus: p.connectionStatus,
      joinedAt: p.joinedAt
    })),
    songs: room.songs,
    playback: room.playback
  };
}
function emitRoom(room) { io.to(room.code).emit('room:update', publicRoom(room)); }
function getWaitingQueue(room) { return room.songs.filter(song => song.status === 'waiting').sort((a, b) => a.queuePosition - b.queuePosition); }

function chooseNext(room) {
  const waiting = getWaitingQueue(room);
  if (!waiting.length) return null;
  if (room.queueMode === 'shuffle') {
    const eligible = waiting.filter(song => !room.playedIds.includes(song.id));
    const pool = eligible.length ? eligible : waiting;
    return pool[Math.floor(Math.random() * pool.length)];
  }
  return waiting[0];
}

function startSong(room, song) {
  if (!song) {
    room.playback = { currentSongId: null, playbackStatus: 'idle', startedAt: null, updatedAt: now() };
    return;
  }
  for (const queued of room.songs) {
    if (queued.status === 'playing') queued.status = 'played';
  }
  song.status = 'playing';
  room.playback = { currentSongId: song.id, playbackStatus: 'playing', startedAt: now(), updatedAt: now() };
  const waiting = getWaitingQueue(room);
  waiting.forEach((item, index) => {
    item.queuePosition = index + 1;
    if (index === 0) item.preparationStatus = 'ready';
  });
}

function requireAdmin(socket, room) {
  if (!room || socket.data.sessionId !== room.adminSessionId) return false;
  if (room.status === 'closed') return false;
  return true;
}

app.post('/api/rooms', async (req, res) => {
  const sessionId = String(req.body.sessionId || '').trim();
  const nickname = cleanNickname(req.body.nickname || 'Host');
  if (!sessionId) return res.status(400).json({ error: 'A session ID is required.' });
  if (!nickname) return res.status(400).json({ error: 'Enter a valid nickname.' });
  let roomCode;
  do { roomCode = code(); } while (rooms[roomCode]);
  const participantId = 'p_' + sessionId;
  const room = {
    code: roomCode,
    adminSessionId: sessionId,
    status: 'waiting',
    queueMode: 'fifo',
    maxSongsPerUser: 2,
    createdAt: now(),
    participants: {
      [participantId]: { id: participantId, sessionId, nickname, role: 'admin', connectionStatus: 'online', joinedAt: now() }
    },
    songs: [],
    playedIds: [],
    playback: { currentSongId: null, playbackStatus: 'idle', startedAt: null, updatedAt: now() }
  };

  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try { await saveRoom(room); }
    catch (error) {
      console.error('Unable to create room in Supabase:', error.message);
      return res.status(502).json({ error: 'Unable to save the room in Supabase. Check the server key and project URL.' });
    }
  }

  rooms[roomCode] = room;
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) persist();
  res.json({ room: publicRoom(room), isAdmin: true });
});

app.get('/api/rooms/:code', (req, res) => {
  const room = rooms[String(req.params.code).toUpperCase()];
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  res.json(publicRoom(room));
});

app.get('/api/youtube/search', async (req, res) => {
  const key = process.env.YOUTUBE_API_KEY;
  const query = String(req.query.q || '').trim();
  if (!query) return res.status(400).json({ error: 'Enter a search term.' });
  if (!key) return res.status(503).json({ error: 'YouTube API key is not configured.', setupRequired: true });
  try {
    const params = new URLSearchParams({
      key,
      part: 'snippet',
      type: 'video',
      maxResults: '20',
      videoEmbeddable: 'true',
      videoSyndicated: 'true',
      q: query + ' karaoke'
    });
    const response = await fetch('https://www.googleapis.com/youtube/v3/search?' + params);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || 'YouTube search failed.');
    const results = (data.items || []).map(item => ({
      videoId: item.id.videoId,
      title: item.snippet.title,
      channelTitle: item.snippet.channelTitle,
      thumbnailUrl: item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url
    }));
    res.json({ results });
  } catch (error) {
    res.status(502).json({ error: error.message || 'Unable to search YouTube.' });
  }
});

io.on('connection', socket => {
  socket.on('join:room', ({ code: roomCode, sessionId, nickname }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    if (!room) return socket.emit('action:error', { message: 'Room not found.' });
    if (room.status === 'closed') return socket.emit('action:error', { message: 'This room has ended.' });
    socket.join(room.code);
    socket.data.sessionId = String(sessionId || '').trim();
    socket.data.roomCode = room.code;

    let participant = Object.values(room.participants).find(p => p.sessionId === socket.data.sessionId);
    if (!participant) {
      const name = cleanNickname(nickname);
      if (!name) return socket.emit('action:error', { message: 'Enter a nickname.' });
      const used = Object.values(room.participants).some(p => p.nickname.toLowerCase() === name.toLowerCase());
      if (used) return socket.emit('action:error', { message: 'That nickname is already in use.' });
      const participantId = 'p_' + socket.data.sessionId;
      participant = { id: participantId, sessionId: socket.data.sessionId, nickname: name, role: 'participant', connectionStatus: 'online', joinedAt: now() };
      room.participants[participantId] = participant;
    } else {
      participant.connectionStatus = 'online';
      if (participant.nickname) { /* retain identity */ }
    }

    if (Object.values(room.participants).some(p => p.id !== 'p_' + room.adminSessionId && p.connectionStatus === 'online')) {
      room.status = 'active';
    }
    persist();
    socket.emit('room:joined', { room: publicRoom(room), participant, isAdmin: socket.data.sessionId === room.adminSessionId });
    emitRoom(room);
  });

  socket.on('song:add', ({ roomCode, song }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    const participant = room && Object.values(room.participants).find(p => p.sessionId === socket.data.sessionId);
    if (!room || !participant) return socket.emit('action:error', { message: 'Join the room before adding songs.' });

    const activeCount = room.songs.filter(s => s.status !== 'played' && s.participantId === participant.id).length;
    if (room.maxSongsPerUser !== 0 && activeCount >= room.maxSongsPerUser) {
      return socket.emit('action:error', { message: `This room allows ${room.maxSongsPerUser} song(s) per participant.` });
    }
    if (!song?.videoId || !song.title) return socket.emit('action:error', { message: 'Invalid song selection.' });
    if (room.songs.some(s => s.status !== 'played' && s.youtubeVideoId === song.videoId && s.participantId === participant.id)) {
      return socket.emit('action:error', { message: 'You already added this song.' });
    }

    const position = room.songs.filter(s => s.status === 'waiting').length + 1;
    const item = {
      id: 's_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      roomId: room.code,
      participantId: participant.id,
      nickname: participant.nickname,
      youtubeVideoId: song.videoId,
      title: song.title,
      thumbnailUrl: song.thumbnailUrl,
      channelTitle: song.channelTitle || '',
      queuePosition: position,
      status: 'waiting',
      preparationStatus: position === 1 && !room.playback.currentSongId ? 'ready' : 'preparing',
      addedAt: now()
    };
    room.songs.push(item);
    if (!room.playback.currentSongId) startSong(room, item);
    persist();
    emitRoom(room);
  });

  socket.on('song:remove', ({ roomCode, songId }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    const participant = room && Object.values(room.participants).find(p => p.sessionId === socket.data.sessionId);
    const song = room && room.songs.find(s => s.id === songId);
    if (!room || !participant || !song) return socket.emit('action:error', { message: 'Song not found.' });
    if (!requireAdmin(socket, room) && song.participantId !== participant.id) return socket.emit('action:error', { message: 'You can only remove your own songs.' });
    if (song.status === 'playing') return socket.emit('action:error', { message: 'Skip or finish the current song before removing it.' });
    song.status = 'played';
    room.playedIds.push(song.id);
    persist();
    emitRoom(room);
  });

  socket.on('queue:next', ({ roomCode }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    if (!requireAdmin(socket, room)) return socket.emit('action:error', { message: 'Only the room admin can control playback.' });
    const old = room.songs.find(s => s.status === 'playing');
    if (old) { old.status = 'played'; room.playedIds.push(old.id); }
    const next = chooseNext(room);
    startSong(room, next);
    persist();
    emitRoom(room);
  });

  socket.on('queue:complete', ({ roomCode, songId }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    if (!requireAdmin(socket, room) && socket.data.roomCode !== roomCode) return;
    const song = room?.songs.find(s => s.id === songId);
    if (!song) return;
    if (song.status === 'playing') {
      song.status = 'played';
      room.playedIds.push(song.id);
      const next = chooseNext(room);
      startSong(room, next);
      persist();
      emitRoom(room);
    }
  });

  socket.on('queue:move', ({ roomCode, songId, direction }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    if (!requireAdmin(socket, room)) return socket.emit('action:error', { message: 'Only the room admin can reorder the queue.' });
    if (room.queueMode !== 'priority') return socket.emit('action:error', { message: 'Select Priority mode to manually reorder songs.' });
    const waiting = getWaitingQueue(room);
    const index = waiting.findIndex(s => s.id === songId);
    const target = index + (direction === 'up' ? -1 : 1);
    if (index < 0 || target < 0 || target >= waiting.length) return;
    [waiting[index].queuePosition, waiting[target].queuePosition] = [waiting[target].queuePosition, waiting[index].queuePosition];
    waiting.sort((a, b) => a.queuePosition - b.queuePosition).forEach((s, i) => s.queuePosition = i + 1);
    persist(); emitRoom(room);
  });

  socket.on('settings:update', ({ roomCode, queueMode, maxSongsPerUser }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    if (!requireAdmin(socket, room)) return socket.emit('action:error', { message: 'Only the room admin can change settings.' });
    if (['fifo', 'shuffle', 'priority'].includes(queueMode)) room.queueMode = queueMode;
    if ([0, 1, 2, 3].includes(Number(maxSongsPerUser))) room.maxSongsPerUser = Number(maxSongsPerUser);
    room.playback.updatedAt = now();
    persist(); emitRoom(room);
  });

  socket.on('playback:update', ({ roomCode, playbackStatus, startedAt }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    if (!requireAdmin(socket, room)) return socket.emit('action:error', { message: 'Only the room admin can control playback.' });
    if (['playing', 'paused'].includes(playbackStatus)) {
      room.playback.playbackStatus = playbackStatus;
      if (startedAt) room.playback.startedAt = startedAt;
      room.playback.updatedAt = now();
      persist(); emitRoom(room);
    }
  });

  socket.on('queue:clear', ({ roomCode }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    if (!requireAdmin(socket, room)) return socket.emit('action:error', { message: 'Only the room admin can clear the queue.' });
    room.songs.forEach(song => { if (song.status === 'waiting') song.status = 'played'; });
    persist(); emitRoom(room);
  });

  socket.on('participant:remove', ({ roomCode, participantId }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    if (!requireAdmin(socket, room)) return socket.emit('action:error', { message: 'Only the room admin can remove participants.' });
    if (room.participants[participantId]?.sessionId === room.adminSessionId) return;
    room.participants[participantId].connectionStatus = 'removed';
    room.songs.forEach(song => { if (song.participantId === participantId && song.status === 'waiting') song.status = 'played'; });
    io.to(room.code).emit('participant:removed', { participantId });
    persist(); emitRoom(room);
  });

  socket.on('room:end', ({ roomCode }) => {
    const room = rooms[String(roomCode || '').toUpperCase()];
    if (!requireAdmin(socket, room)) return socket.emit('action:error', { message: 'Only the room admin can end the room.' });
    room.status = 'closed';
    persist(); emitRoom(room);
  });

  socket.on('disconnect', () => {
    const room = socket.data.roomCode && rooms[socket.data.roomCode];
    if (!room || !socket.data.sessionId) return;
    const participant = Object.values(room.participants).find(p => p.sessionId === socket.data.sessionId);
    if (participant) {
      participant.connectionStatus = 'offline';
      persist(); emitRoom(room);
    }
  });
});

app.use((req, res) => res.sendFile(path.join(__dirname, 'index.html')));

async function start() {
  await initializeRooms();
  server.listen(PORT, () => {
    console.log(`OP-OK karaoke is running at http://localhost:${PORT}`);
  });
}

start().catch(error => {
  console.error('Unable to start OP-OK:', error);
  process.exit(1);
});
