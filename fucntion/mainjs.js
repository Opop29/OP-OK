function generateRoomCode() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
}

document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('createRoomBtn');
    if (!btn) return;
    btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = 'CREATING ROOM...';
        let sessionId = localStorage.getItem('opok_session_id');
        if (!sessionId) {
            sessionId = crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2);
            localStorage.setItem('opok_session_id', sessionId);
        }
        try {
            const response = await fetch('/api/rooms', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId, nickname: 'Host' })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Unable to create room');
            const roomCode = data.room.code;
            localStorage.setItem('opok_room', roomCode);
            localStorage.setItem('opok_identity_' + roomCode, JSON.stringify({ nickname: 'Host', sessionId }));
            window.location.href = '/page/room-created.html?room=' + encodeURIComponent(roomCode);
        } catch (error) {
            btn.disabled = false;
            btn.textContent = 'CREATE ROOM';
            alert(error.message);
        }
    });
});
