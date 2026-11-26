const rooms = globalThis.__OPOK_ROOMS || (globalThis.__OPOK_ROOMS = {});

function code() {
  return Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');
}

function publicRoom(room) {
  return {
    code: room.code,
    status: room.status,
    queueMode: room.queueMode,
    maxSongsPerUser: room.maxSongsPerUser,
    createdAt: room.createdAt,
    participants: room.participants,
    songs: room.songs,
    playback: room.playback
  };
}

module.exports = (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const segments = (req.url || '').split('?')[0].replace(/^\//, '').split('/').filter(Boolean);
  const roomCode = (req.query?.room || segments[0] || '').toUpperCase();

  if (req.method === 'POST' && !roomCode) {
    const sessionId = String(req.body?.sessionId || '').trim();
    const nickname = String(req.body?.nickname || 'Host').trim().slice(0, 24);
    if (!sessionId || !nickname) return res.status(400).json({ error: 'A session ID and nickname are required.' });

    let roomCode;
    do { roomCode = code(); } while (rooms[roomCode]);
    const room = {
      code: roomCode,
      adminSessionId: sessionId,
      status: 'waiting',
      queueMode: 'fifo',
      maxSongsPerUser: 2,
      createdAt: new Date().toISOString(),
      participants: [{ id: 'p_' + sessionId, sessionId, nickname, role: 'admin', connectionStatus: 'online', joinedAt: new Date().toISOString() }],
      songs: [],
      playback: { currentSongId: null, playbackStatus: 'idle', startedAt: null, updatedAt: new Date().toISOString() }
    };
    rooms[roomCode] = room;
    return res.status(200).json({ room: publicRoom(room), isAdmin: true });
  }

  if (req.method === 'GET' && roomCode) {
    const room = rooms[roomCode];
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    return res.status(200).json(publicRoom(room));
  }

  if (req.method === 'POST' && roomCode) {
    const room = rooms[roomCode];
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    const action = req.body?.action;
    const sessionId = String(req.body?.sessionId || '').trim();
    const nickname = String(req.body?.nickname || '').trim().slice(0, 24);

    if (action === 'join') {
      let participant = room.participants.find(p => p.sessionId === sessionId);
      if (!participant) {
        if (!nickname) return res.status(400).json({ error: 'Enter a nickname.' });
        if (room.participants.some(p => p.nickname.toLowerCase() === nickname.toLowerCase())) return res.status(409).json({ error: 'That nickname is already in use.' });
        participant = { id: 'p_' + sessionId, sessionId, nickname, role: 'participant', connectionStatus: 'online', joinedAt: new Date().toISOString() };
        room.participants.push(participant);
        room.status = 'active';
      } else {
        participant.connectionStatus = 'online';
      }
      const publicParticipant = { id: participant.id, nickname: participant.nickname, role: participant.role, connectionStatus: participant.connectionStatus, joinedAt: participant.joinedAt };
      return res.status(200).json({ room: publicRoom(room), participant: publicParticipant, isAdmin: sessionId === room.adminSessionId });
    }

    return res.status(400).json({ error: 'Unsupported room action.' });
  }

  return res.status(405).json({ error: 'Method not allowed.' });
};
