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
    if (btn) {
        btn.addEventListener('click', () => {
            const roomCode = generateRoomCode();
            localStorage.setItem('opok_room', roomCode);
            localStorage.setItem('opok_admin', 'none');
            window.location.href = `./page/room-created.html?room=${roomCode}`;
        });
    }
});
