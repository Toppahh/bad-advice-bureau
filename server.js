const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 12e6 });

app.use(express.static(path.join(__dirname, 'public')));

const rooms = new Map();

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 4; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(c) ? genCode() : c;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeRoom(code, gameMode) {
  return {
    code,
    players: [],
    gameMode: gameMode || 'text',
    state: 'lobby',
    posterId: null,      // socket ID of current poster
    posterOrder: [],     // shuffled array of socket IDs, one per round
    problem: '',
    submissions: [],
    round: 0,
    totalRounds: 0,
    timer: null,
  };
}

function pub(room) {
  return {
    code: room.code,
    players: room.players.map(({ id, name, isHost, score }) => ({ id, name, isHost, score })),
    gameMode: room.gameMode,
    state: room.state,
  };
}

function getPoster(room) {
  return room.players.find(p => p.id === room.posterId) || null;
}

function startProblem(room) {
  if (room.timer) clearTimeout(room.timer);
  room.state = 'problem';
  room.problem = '';
  room.submissions = [];
  const poster = getPoster(room);
  if (!poster) { skipToNext(room); return; }
  io.to(room.code).emit('problemPhase', {
    posterId: poster.id,
    posterName: poster.name,
    round: room.round + 1,
    totalRounds: room.totalRounds,
    gameMode: room.gameMode,
  });
}

function startVoting(room) {
  if (room.timer) clearTimeout(room.timer);
  room.state = 'voting';
  const poster = getPoster(room);
  if (room.submissions.length === 0 || !poster) { endRound(room, null); return; }
  const subs = shuffle(room.submissions).map((s, i) => ({
    id: s.playerId,
    content: s.content,
    isImage: s.isImage,
    label: `Råd #${i + 1}`,
  }));
  io.to(room.code).emit('votingPhase', {
    submissions: subs,
    posterId: poster.id,
    posterName: poster.name,
    problem: room.problem,
  });
}

function endRound(room, winnerId) {
  if (room.timer) clearTimeout(room.timer);
  room.state = 'results';
  let winnerName = null;
  if (winnerId) {
    const w = room.players.find(p => p.id === winnerId);
    if (w) { w.score += 100; winnerName = w.name; }
  }
  io.to(room.code).emit('roundResults', {
    winnerId,
    winnerName,
    submissions: room.submissions,
    players: room.players.map(({ id, name, score }) => ({ id, name, score })),
    problem: room.problem,
  });
}

function endGame(room) {
  if (room.timer) clearTimeout(room.timer);
  room.state = 'gameover';
  const sorted = [...room.players].sort((a, b) => b.score - a.score);
  io.to(room.code).emit('gameOver', { players: sorted.map(({ id, name, score }) => ({ id, name, score })) });
}

// Advance to the next round, skipping any posters who have left
function advanceRound(room) {
  room.round++;
  while (room.round < room.totalRounds && !room.players.find(p => p.id === room.posterOrder[room.round])) {
    room.round++;
  }
  if (room.round >= room.totalRounds) {
    endGame(room);
  } else {
    room.posterId = room.posterOrder[room.round];
    startProblem(room);
  }
}

// Skip current round without incrementing score, used when poster leaves
function skipToNext(room) {
  if (room.timer) clearTimeout(room.timer);
  advanceRound(room);
}

io.on('connection', (socket) => {

  socket.on('createRoom', ({ playerName, gameMode }) => {
    const code = genCode();
    const room = makeRoom(code, gameMode || 'text');
    rooms.set(code, room);
    const player = { id: socket.id, name: playerName.trim().slice(0, 20), isHost: true, score: 0 };
    room.players.push(player);
    socket.join(code);
    socket.data.roomCode = code;
    socket.emit('roomCreated', { code, player, room: pub(room) });
  });

  socket.on('joinRoom', ({ playerName, roomCode }) => {
    const code = roomCode.toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) { socket.emit('joinError', 'Rum ikke fundet!'); return; }
    if (room.state !== 'lobby') { socket.emit('joinError', 'Spillet er allerede startet!'); return; }
    if (room.players.length >= 10) { socket.emit('joinError', 'Rummet er fuldt (maks 10)!'); return; }
    const player = { id: socket.id, name: playerName.trim().slice(0, 20), isHost: false, score: 0 };
    room.players.push(player);
    socket.join(code);
    socket.data.roomCode = code;
    socket.emit('roomJoined', { player, room: pub(room) });
    socket.to(code).emit('playerJoined', { player, players: pub(room).players });
  });

  socket.on('setGameMode', ({ gameMode }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    const me = room.players.find(p => p.id === socket.id);
    if (!me?.isHost) return;
    room.gameMode = gameMode;
    io.to(room.code).emit('gameModeChanged', { gameMode });
  });

  socket.on('startGame', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    const me = room.players.find(p => p.id === socket.id);
    if (!me?.isHost) return;
    if (room.players.length < 2) { socket.emit('gameError', 'Skal have mindst 2 spillere!'); return; }
    room.round = 0;
    room.totalRounds = room.players.length;
    room.posterOrder = shuffle(room.players.map(p => p.id));
    room.posterId = room.posterOrder[0];
    room.players.forEach(p => { p.score = 0; });
    startProblem(room);
  });

  socket.on('submitProblem', ({ problem }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.state !== 'problem') return;
    if (room.posterId !== socket.id) return;
    room.problem = problem.trim().slice(0, 500);
    room.state = 'advice';
    const poster = getPoster(room);
    const timerSec = room.gameMode === 'image' ? 180 : 90;
    io.to(room.code).emit('advicePhase', {
      problem: room.problem,
      posterName: poster.name,
      posterId: poster.id,
      timerSeconds: timerSec,
      gameMode: room.gameMode,
    });
    room.timer = setTimeout(() => {
      if (room.state === 'advice') startVoting(room);
    }, timerSec * 1000);
  });

  socket.on('submitAdvice', ({ content, isImage }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.state !== 'advice') return;
    if (socket.id === room.posterId) return;
    if (room.submissions.find(s => s.playerId === socket.id)) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;
    room.submissions.push({
      playerId: socket.id,
      playerName: player.name,
      content: isImage ? content : content.trim().slice(0, 1000),
      isImage: !!isImage,
    });
    const nonPosters = room.players.filter(p => p.id !== room.posterId).length;
    io.to(room.code).emit('submissionUpdate', {
      count: room.submissions.length,
      total: nonPosters,
    });
    if (room.submissions.length >= nonPosters) startVoting(room);
  });

  socket.on('voteWinner', ({ winnerId }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.state !== 'voting') return;
    if (room.posterId !== socket.id) return;
    endRound(room, winnerId);
  });

  socket.on('nextRound', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.state !== 'results') return;
    const me = room.players.find(p => p.id === socket.id);
    if (!me?.isHost) return;
    advanceRound(room);
  });

  socket.on('playAgain', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.state !== 'gameover') return;
    const me = room.players.find(p => p.id === socket.id);
    if (!me?.isHost) return;
    room.state = 'lobby';
    room.round = 0;
    room.players.forEach(p => { p.score = 0; });
    io.to(room.code).emit('backToLobby', { room: pub(room) });
  });

  socket.on('disconnect', () => {
    const code = socket.data?.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;

    const wasHost = room.players.find(p => p.id === socket.id)?.isHost;
    const wasPoster = room.posterId === socket.id;
    room.players = room.players.filter(p => p.id !== socket.id);

    // Empty room — delete it
    if (room.players.length === 0) {
      if (room.timer) clearTimeout(room.timer);
      rooms.delete(code);
      return;
    }

    if (wasHost) room.players[0].isHost = true;

    io.to(code).emit('playerLeft', {
      playerId: socket.id,
      players: room.players.map(({ id, name, isHost, score }) => ({ id, name, isHost, score })),
    });

    // Lobby — nothing else to do
    if (room.state === 'lobby') return;

    // Only one player left — back to lobby
    if (room.players.length < 2) {
      if (room.timer) clearTimeout(room.timer);
      room.state = 'lobby';
      io.to(code).emit('backToLobby', { room: pub(room) });
      return;
    }

    if (room.state === 'problem' && wasPoster) {
      // Poster left before writing their problem — skip their round
      skipToNext(room);
    } else if (room.state === 'advice') {
      if (wasPoster) {
        // Poster left during advice — skip their round
        if (room.timer) clearTimeout(room.timer);
        skipToNext(room);
      } else {
        // Non-poster left — check if all remaining players already submitted
        const nonPosters = room.players.filter(p => p.id !== room.posterId).length;
        if (nonPosters === 0 || room.submissions.length >= nonPosters) {
          if (room.timer) clearTimeout(room.timer);
          startVoting(room);
        }
      }
    } else if (room.state === 'voting' && wasPoster) {
      // Poster left during voting — end round with no winner
      endRound(room, null);
    }
    // results / gameover states: just continue as normal
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Brevkassen kører på port ${PORT}`));
