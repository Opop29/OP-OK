(() => {
  'use strict';
  const socket = window.io ? io() : { on() {}, emit() {}, connect() {} };
  const sessionId = getSessionId();
  const qs = new URLSearchParams(location.search);
  const roomCode = (qs.get('room') || localStorage.getItem('opok_room') || '').toUpperCase();
  let room = null;
  let participant = null;
  let isAdmin = false;
  let ytPlayer = null;
  let ytReady = false;
  let lastSongId = null;
  let localQueueCache = [];

  window.getSessionId = getSessionId;

  function getSessionId() {
    let id = localStorage.getItem('opok_session_id');
    if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2)); localStorage.setItem('opok_session_id', id); }
    return id;
  }

  function escapeHtml(value) {
    const div = document.createElement('div'); div.textContent = String(value ?? ''); return div.innerHTML;
  }
  function qrUrl(url, size = 300) { return 'https://api.qrserver.com/v1/create-qr-code/?size=' + size + 'x' + size + '&margin=12&data=' + encodeURIComponent(url); }
  function joinUrl(code) { return location.origin + '/page/join.html?room=' + encodeURIComponent(code); }
  function toast(message) { let stack = document.querySelector('.toast-stack'); if (!stack) { stack=document.createElement('div'); stack.className='toast-stack'; document.body.append(stack); } const el=document.createElement('div'); el.className='toast'; el.textContent=message; stack.append(el); setTimeout(()=>el.remove(),3600); }

  window.addEventListener('online', () => { document.querySelector('.offline-banner')?.remove(); socket.connect(); if(roomCode) socket.emit('join:room',{code:roomCode,sessionId,nickname:participant?.nickname}); toast('Connection restored'); });
  window.addEventListener('offline', () => { let banner=document.querySelector('.offline-banner'); if(!banner){banner=document.createElement('div');banner.className='offline-banner';banner.textContent='Offline — showing cached room data. Music requires internet.';document.body.append(banner);} });

  socket.on('action:error', data => toast(data.message || 'The action could not be completed'));
  socket.on('room:update', data => { room=data; localStorage.setItem('opok_room_cache_'+roomCode,JSON.stringify(room)); if(data.participants) { participant=data.participants.find(p=>p.id===participant?.id)||participant; isAdmin=participant?.role==='admin'; } render(); });
  socket.on('room:joined', data => { room=data.room; participant=data.participant; isAdmin=data.isAdmin; localStorage.setItem('opok_room',roomCode); localStorage.setItem('opok_room_cache_'+roomCode,JSON.stringify(room)); const identity={nickname:participant.nickname,sessionId}; localStorage.setItem('opok_identity_'+roomCode,JSON.stringify(identity)); if(document.body.dataset.page==='join') location.href='/page/controller.html?room='+roomCode; render(); });
  socket.on('participant:removed', data => { if(participant?.id===data.participantId) { localStorage.removeItem('opok_identity_'+roomCode); toast('The admin removed you from the room'); setTimeout(()=>location.href='/index.html',1200); } });

  const cached = localStorage.getItem('opok_room_cache_'+roomCode);
  if(cached){try{room=JSON.parse(cached);localQueueCache=room.songs||[];}catch{}}
  if(!navigator.onLine){const banner=document.createElement('div');banner.className='offline-banner';banner.textContent='Offline — showing cached room data. Music requires internet.';document.body.append(banner);}

  function savedIdentity() { try{return JSON.parse(localStorage.getItem('opok_identity_'+roomCode)||'null')}catch{return null} }
  function joinRoom(nickname) { const name=(nickname||savedIdentity()?.nickname||'').trim(); socket.emit('join:room',{code:roomCode,sessionId,nickname:name}); }

  if(document.body.dataset.page==='waiting') initWaiting();
  if(document.body.dataset.page==='join') initJoin();
  if(document.body.dataset.page==='tv') initTv();
  if(document.body.dataset.page==='mobile') initMobile();

  function initWaiting() {
    document.getElementById('roomCode').textContent=roomCode;
    if(document.getElementById('roomCodeBig'))document.getElementById('roomCodeBig').textContent=roomCode;
    const url=joinUrl(roomCode); document.getElementById('qrImage').src=qrUrl(url,500);
    joinRoom(savedIdentity()?.nickname||'Host');
    document.getElementById('copyLink')?.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(url);toast('Room link copied')}catch{prompt('Copy this room link:',url)}});
  }

  function initJoin() {
    document.getElementById('roomCode').textContent=roomCode||'INVALID';
    if(!roomCode){document.querySelector('.join-form').innerHTML='<p class="muted">No room code was provided.</p>';return}
    const saved=savedIdentity();
    if(saved?.nickname) document.getElementById('nickname').value=saved.nickname;
    document.getElementById('joinForm').addEventListener('submit',event=>{event.preventDefault();const name=document.getElementById('nickname').value.trim();if(name.length<2)return toast('Nickname must be at least 2 characters');joinRoom(name);document.querySelector('.join-card').classList.add('hidden');document.getElementById('joining').classList.remove('hidden');});
  }

  function initTv() {
    const saved=savedIdentity();
    joinRoom(saved?.nickname||'Host');
    loadYouTubeApi();
  }
  function initMobile() {
    const saved=savedIdentity();
    joinRoom(saved?.nickname||'');
  }

  function render() {
    if(!room)return;
    const page=document.body.dataset.page;
    if(page==='waiting')renderWaiting();
    if(page==='tv')renderTv();
    if(page==='mobile')renderMobile();
  }

  function renderWaiting() {
    const list=document.getElementById('participantList');
    if(!list)return;
    const active=room.participants.filter(p=>p.connectionStatus!== 'removed');
    list.innerHTML=active.map(p=>`<div class="participant-row"><div class="participant-main"><div class="avatar">${escapeHtml(p.nickname.slice(0,1).toUpperCase())}</div><div><strong>${escapeHtml(p.nickname)}</strong><div class="${p.connectionStatus==='offline'?'offline':'role'}">${p.role==='admin'?'ADMIN':p.connectionStatus.toUpperCase()}</div></div></div></div>`).join('');
    document.getElementById('participantCount').textContent=active.length;
    const others=active.filter(p=>p.sessionId!==room.adminSessionId);
    if(others.length){setTimeout(()=>{if(location.pathname.endsWith('lounge.html')||location.pathname.endsWith('room-created.html'))location.href='/page/player.html?room='+roomCode},300);}
  }

  function loadYouTubeApi() {
    if(window.YT?.Player){ytReady=true;applyCurrentSong();return}
    const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';document.head.append(script);
    window.onYouTubeIframeAPIReady=()=>{ytReady=true;applyCurrentSong();};
  }

  function currentSong() { return room?.songs.find(s=>s.id===room.playback?.currentSongId)||room?.songs.find(s=>s.status==='playing')||null; }
  function waitingSongs() { return (room?.songs||[]).filter(s=>s.status==='waiting').sort((a,b)=>a.queuePosition-b.queuePosition); }

  function renderTv() {
    const page=roomCode ? room : room;
    if(!page)return;
    const current=currentSong();
    const next=waitingSongs()[0];
    const title=document.getElementById('nowTitle');
    if(title)title.textContent=current?.title||'LET\'S HAVE SOME FUN!';
    if(document.getElementById('nowOwner'))document.getElementById('nowOwner').textContent=current?`Requested by ${current.nickname}`:'Grab the microphone and choose a song';
    if(document.getElementById('nextTitle'))document.getElementById('nextTitle').textContent=next?`UP NEXT · ${next.title} — ${next.nickname}`:'No songs waiting';
    const url=joinUrl(roomCode); const qr=document.getElementById('mainQr'); if(qr)qr.src=qrUrl(url,180); const topRoom=document.getElementById('topRoomCode'); if(topRoom)topRoom.textContent='ROOM '+roomCode;
    renderQueue();
    if(!document.getElementById('adminFab') && isAdmin)createAdminControls();
    if(document.getElementById('adminFab') && !isAdmin)document.getElementById('adminFab')?.remove();
    applyCurrentSong();
  }

  function applyCurrentSong() {
    if(!ytReady||!room)return;
    const song=currentSong();
    const empty=document.getElementById('emptyPlayer');
    const player=document.getElementById('ytPlayer');
    if(!song){if(empty)empty.classList.remove('hidden');if(player)player.classList.add('hidden');return}
    if(empty)empty.classList.add('hidden');if(player)player.classList.remove('hidden');
    if(!ytPlayer){ytPlayer=new YT.Player('ytPlayer',{videoId:song.youtubeVideoId,playerVars:{autoplay:1,controls:1,rel:0,modestbranding:1},events:{onReady:e=>room?.playback?.playbackStatus==='paused'?e.target.pauseVideo():e.target.playVideo(),onStateChange:e=>{if(e.data===YT.PlayerState.ENDED){socket.emit('queue:complete',{roomCode,songId:song.id});}}}});} else if(lastSongId!==song.id){lastSongId=song.id;ytPlayer.loadVideoById(song.youtubeVideoId);} else if(room.playback.playbackStatus==='paused')ytPlayer.pauseVideo(); else ytPlayer.playVideo();
  }

  function renderQueue() {
    const queue=document.getElementById('sideQueue');
    if(!queue)return;
    const songs=waitingSongs();
    queue.innerHTML=songs.length?songs.map((s,i)=>`<div class="queue-item"><img src="${escapeHtml(s.thumbnailUrl)}" alt=""><div><strong>${i+1}. ${escapeHtml(s.title)}</strong><small>${escapeHtml(s.nickname)} · ${escapeHtml(s.preparationStatus)}</small></div></div>`).join(''):'<p class="muted">The queue is empty.</p>';
  }

  function createAdminControls() {
    const fab=document.createElement('button');fab.id='adminFab';fab.className='fab';fab.setAttribute('aria-label','Admin controls');fab.textContent='⚙';fab.onclick=()=>{const panel=document.getElementById('adminPanel');panel.classList.toggle('hidden');renderAdminPanel()};document.body.append(fab);
    const panel=document.createElement('div');panel.id='adminPanel';panel.className='admin-panel card hidden';panel.innerHTML=`<h3 style="margin:0">Admin Controls</h3><div class="panel-section control-grid"><button class="btn" id="panelNext">Next Song</button><button class="btn secondary" id="panelPause">Pause</button></div><div class="panel-section"><label class="muted">Queue mode</label><select class="field" id="queueMode"><option value="fifo">In order (FIFO)</option><option value="shuffle">Random / Shuffle</option><option value="priority">Priority / Manual</option></select></div><div class="panel-section"><label class="muted">Songs per participant</label><select class="field" id="songLimit"><option value="1">1 song</option><option value="2">2 songs</option><option value="3">3 songs</option><option value="0">Unlimited</option></select></div><div class="panel-section" id="adminQueue"><h4>Queue</h4></div><div class="panel-section control-grid"><button class="btn secondary" id="clearQueue">Clear Queue</button><button class="btn danger" id="endRoom">End Room</button></div>`;document.body.append(panel);
    document.getElementById('panelNext').onclick=()=>socket.emit('queue:next',{roomCode});
    document.getElementById('panelPause').onclick=()=>{const status=room.playback.playbackStatus==='paused'?'playing':'paused';socket.emit('playback:update',{roomCode,playbackStatus:status,startedAt:room.playback.startedAt});};
    document.getElementById('queueMode').onchange=e=>socket.emit('settings:update',{roomCode,queueMode:e.target.value,maxSongsPerUser:room.maxSongsPerUser});
    document.getElementById('songLimit').onchange=e=>socket.emit('settings:update',{roomCode,queueMode:room.queueMode,maxSongsPerUser:Number(e.target.value)});
    document.getElementById('clearQueue').onclick=()=>confirm('Clear every waiting song?')&&socket.emit('queue:clear',{roomCode});
    document.getElementById('endRoom').onclick=()=>confirm('End this karaoke room for everyone?')&&socket.emit('room:end',{roomCode});
  }

  function renderAdminPanel() {
    if(!document.getElementById('adminQueue')||!room)return;
    document.getElementById('queueMode').value=room.queueMode;
    document.getElementById('songLimit').value=room.maxSongsPerUser;
    document.getElementById('panelPause').textContent=room.playback.playbackStatus==='paused'?'Resume':'Pause';
    const box=document.getElementById('adminQueue');
    box.innerHTML='<h4>Queue</h4>'+waitingSongs().map(s=>`<div class="queue-admin-item"><img src="${escapeHtml(s.thumbnailUrl)}" alt=""><div><strong>${escapeHtml(s.title)}</strong><small>${escapeHtml(s.nickname)}</small></div><div><button class="icon-btn" data-move="up" data-id="${s.id}">▲</button><button class="icon-btn" data-move="down" data-id="${s.id}">▼</button><button class="icon-btn" data-remove="${s.id}">×</button></div></div>`).join('')+'<h4 style="margin-top:18px">Participants</h4>'+room.participants.filter(p=>p.role!=='admin').map(p=>`<div class="participant-row"><span>${escapeHtml(p.nickname)}</span><button class="icon-btn" data-remove-person="${p.id}">×</button></div>`).join('');
    box.querySelectorAll('[data-move]').forEach(btn=>btn.onclick=()=>socket.emit('queue:move',{roomCode,songId:btn.dataset.id,direction:btn.dataset.move}));
    box.querySelectorAll('[data-remove]').forEach(btn=>btn.onclick=()=>socket.emit('song:remove',{roomCode,songId:btn.dataset.remove}));
    box.querySelectorAll('[data-remove-person]').forEach(btn=>btn.onclick=()=>confirm('Remove this participant?')&&socket.emit('participant:remove',{roomCode,participantId:btn.dataset.removePerson}));
  }

  async function searchYouTube(query) {
    const box=document.getElementById('searchResults');
    if(!box)return; box.innerHTML='<p class="muted">Searching karaoke videos…</p>';
    try{const response=await fetch('/api/youtube/search?q='+encodeURIComponent(query));const data=await response.json();if(!response.ok)throw new Error(data.error||'Search failed');box.innerHTML=data.results.length?data.results.map(song=>`<article class="video-card"><img src="${escapeHtml(song.thumbnailUrl)}" alt=""><div class="video-info"><h4>${escapeHtml(song.title)}</h4><p>${escapeHtml(song.channelTitle)}</p></div><button data-add='${escapeHtml(JSON.stringify(song).replace(/'/g,'&#39;'))}'>ADD TO QUEUE</button></article>`).join(''):'<p class="muted">No karaoke videos found.</p>';box.querySelectorAll('[data-add]').forEach(button=>button.onclick=()=>{const song=JSON.parse(button.dataset.add);socket.emit('song:add',{roomCode,song});toast('Added to the shared queue');});}catch(error){box.innerHTML=`<p class="muted">${escapeHtml(error.message)}</p><p class="muted">If this is a first-time setup, add YOUTUBE_API_KEY in .env.</p>`}
  }

  function renderMobile() {
    if(!room)return;
    const identityName=participant?.nickname||savedIdentity()?.nickname||'Guest';
    if(document.getElementById('memberName'))document.getElementById('memberName').textContent=identityName;
    if(document.getElementById('memberBadge'))document.getElementById('memberBadge').textContent=isAdmin?'ROOM ADMIN':'PARTICIPANT';
    if(document.getElementById('mobileRoomCode'))document.getElementById('mobileRoomCode').textContent=roomCode;
    const current=currentSong();
    if(document.getElementById('mobileCurrent'))document.getElementById('mobileCurrent').innerHTML=current?`<strong>${escapeHtml(current.title)}</strong><br><small>Requested by ${escapeHtml(current.nickname)}</small>`:'<strong>No song is playing</strong><br><small>Choose a karaoke song below</small>';
    const own=(participant?room.songs.filter(s=>s.participantId===participant.id&&s.status==='waiting'):[]);
    const ownBox=document.getElementById('ownQueue');
    if(ownBox)ownBox.innerHTML=own.length?own.map(s=>`<div class="participant-row"><span><strong>${escapeHtml(s.title)}</strong><br><small class="muted">${escapeHtml(s.preparationStatus)}</small></span><button class="icon-btn" data-own-remove="${s.id}">×</button></div>`).join(''):'<p class="muted">You have no waiting songs.</p>';
    ownBox?.querySelectorAll('[data-own-remove]').forEach(btn=>btn.onclick=()=>socket.emit('song:remove',{roomCode,songId:btn.dataset.ownRemove}));
  }

  if(document.getElementById('searchForm'))document.getElementById('searchForm').addEventListener('submit',event=>{event.preventDefault();const input=document.getElementById('searchInput');if(input.value.trim())searchYouTube(input.value.trim());});

  if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));
})();
