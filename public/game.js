const socket = io();

const S = {
  myId: null,
  myName: '',
  isHost: false,
  roomCode: '',
  gameMode: 'text',
  iAmPoster: false,
  submitted: false,
  imageData: null,
  timerInt: null,
  timerSec: 0,
  timerTotal: 0,
};

// ── Skærm hjælpere ──

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById('screen-' + id).classList.add('active');
}
function el(id) { return document.getElementById(id); }
function show(id) { el(id)?.classList.remove('hidden'); }
function hide(id) { el(id)?.classList.add('hidden'); }
function setText(id, v) { const e = el(id); if (e) e.textContent = v; }
function setHtml(id, v) { const e = el(id); if (e) e.innerHTML = v; }

// ── Velkomst ──

function toggleJoin() {
  el('join-form').classList.toggle('hidden');
}

function createRoom() {
  const name = el('inp-name').value.trim();
  if (!name) { welErr('Skriv dit navn først!'); return; }
  S.myName = name;
  socket.emit('createRoom', { playerName: name, gameMode: 'text' });
}

function joinRoom() {
  const name = el('inp-name').value.trim();
  const code = el('inp-code').value.trim().toUpperCase();
  if (!name) { welErr('Skriv dit navn først!'); return; }
  if (code.length !== 4) { welErr('Indtast den 4-bogstavs rumkode!'); return; }
  S.myName = name;
  socket.emit('joinRoom', { playerName: name, roomCode: code });
}

function welErr(msg) {
  const e = el('welcome-err');
  e.textContent = msg;
  show('welcome-err');
  setTimeout(() => hide('welcome-err'), 3500);
}

el('inp-name').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  el('join-form').classList.contains('hidden') ? createRoom() : joinRoom();
});
el('inp-code').addEventListener('keydown', e => { if (e.key === 'Enter') joinRoom(); });
el('inp-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase(); });

// ── Lobby ──

function renderLobby(room) {
  setText('lob-code', room.code);
  renderPlayers(room.players);
  if (S.isHost) { show('host-panel'); hide('guest-panel'); }
  else { hide('host-panel'); show('guest-panel'); setText('mode-info', modeLabel(room.gameMode)); }
}

function renderPlayers(players) {
  setHtml('lob-players', players.map(p => `
    <div class="player-item">
      <span>${p.isHost ? '👑' : '👤'}</span>
      <span>${esc(p.name)}</span>
      ${p.id === S.myId ? '<span class="you-tag">(dig)</span>' : ''}
    </div>`).join(''));
}

function modeLabel(m) {
  return m === 'image' ? '🖼️ Billedmodus — 3 minutter' : '✍️ Tekstmodus — 90 sekunder';
}

function copyCode() {
  navigator.clipboard.writeText(S.roomCode).then(() => {
    const b = document.querySelector('.btn-copy');
    b.textContent = '✅ Kopieret!';
    setTimeout(() => b.textContent = '📋 Kopiér', 2000);
  });
}

function setMode(gameMode) {
  S.gameMode = gameMode;
  socket.emit('setGameMode', { gameMode });
}

function startGame() {
  socket.emit('startGame');
}

// ── Problem fase ──

function showProblemPhase(data) {
  showScreen('problem');
  setText('pr-round', data.round);
  setText('pr-total', data.totalRounds);
  S.gameMode = data.gameMode;
  S.iAmPoster = data.posterId === S.myId;

  if (S.iAmPoster) {
    show('view-poster-problem'); hide('view-wait-problem');
    el('inp-problem').value = ''; setText('pr-chars', '0');
    el('inp-problem').focus();
  } else {
    hide('view-poster-problem'); show('view-wait-problem');
    setText('poster-name-pr', data.posterName);
  }
}

function submitProblem() {
  const v = el('inp-problem').value.trim();
  if (!v) return;
  socket.emit('submitProblem', { problem: v });
}

el('inp-problem').addEventListener('input', e => setText('pr-chars', e.target.value.length));

// ── Råd fase ──

function showAdvicePhase(data) {
  showScreen('advice');
  setText('adv-problem', data.problem);
  setText('adv-poster', data.posterName);
  S.iAmPoster = data.posterId === S.myId;
  S.gameMode = data.gameMode;
  S.submitted = false;
  S.imageData = null;
  startTimer(data.timerSeconds);

  if (S.iAmPoster) {
    hide('view-adv-submit'); show('view-adv-poster');
  } else {
    show('view-adv-submit'); hide('view-adv-poster');
    hide('adv-submitted');
    if (data.gameMode === 'image') {
      hide('adv-text-mode'); show('adv-image-mode'); resetImg();
    } else {
      show('adv-text-mode'); hide('adv-image-mode');
      el('inp-advice').value = ''; setText('adv-chars', '0');
      el('inp-advice').focus();
    }
  }
}

function submitText() {
  const v = el('inp-advice').value.trim();
  if (!v) return;
  socket.emit('submitAdvice', { content: v, isImage: false });
  showSubmitted();
}

function submitImage() {
  if (!S.imageData) return;
  socket.emit('submitAdvice', { content: S.imageData, isImage: true });
  showSubmitted();
}

function showSubmitted() {
  S.submitted = true;
  hide('adv-text-mode'); hide('adv-image-mode');
  show('adv-submitted');
}

el('inp-advice').addEventListener('input', e => setText('adv-chars', e.target.value.length));

// ── Billedhåndtering ──

function onFileUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) { alert('Vælg venligst en billedfil.'); return; }
  const reader = new FileReader();
  reader.onload = e => compressAndSet(e.target.result);
  reader.readAsDataURL(file);
}

function loadUrl() {
  const url = el('inp-url').value.trim();
  if (!url) return;
  setImgPreview(url);
}

async function compressAndSet(dataUrl) {
  const compressed = await compressImg(dataUrl, 900, 700, 0.75);
  setImgPreview(compressed);
}

function compressImg(src, maxW, maxH, quality) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      let { width: w, height: h } = img;
      if (w > maxW) { h = h * maxW / w; w = maxW; }
      if (h > maxH) { w = w * maxH / h; h = maxH; }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}

function setImgPreview(src) {
  const img = el('img-preview');
  img.src = src;
  img.onload = () => {
    S.imageData = src;
    show('img-preview-wrap'); hide('img-placeholder');
    el('btn-submit-img').disabled = false;
  };
  img.onerror = () => {
    alert('Kunne ikke indlæse billedet. Prøv en anden URL eller upload en fil.');
    S.imageData = null;
    img.src = '';
  };
}

function clearImg() {
  S.imageData = null;
  hide('img-preview-wrap'); show('img-placeholder');
  el('img-preview').src = '';
  el('btn-submit-img').disabled = true;
  el('inp-url').value = '';
  el('img-file').value = '';
}

function resetImg() { clearImg(); }

// Udklipsholder indsætning
document.addEventListener('paste', e => {
  const scr = document.querySelector('.screen.active');
  if (!scr || scr.id !== 'screen-advice') return;
  if (S.iAmPoster || S.submitted || S.gameMode !== 'image') return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) { const r = new FileReader(); r.onload = ev => compressAndSet(ev.target.result); r.readAsDataURL(file); break; }
    }
  }
});

// Træk & slip
const dz = el('drop-zone');
dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag-over'); });
dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
dz.addEventListener('drop', e => {
  e.preventDefault(); dz.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file?.type.startsWith('image/')) { const r = new FileReader(); r.onload = ev => compressAndSet(ev.target.result); r.readAsDataURL(file); }
});

// ── Timer ──

function startTimer(sec) {
  if (S.timerInt) clearInterval(S.timerInt);
  S.timerSec = sec; S.timerTotal = sec;
  tickTimer();
  S.timerInt = setInterval(() => {
    S.timerSec--;
    if (S.timerSec <= 0) { S.timerSec = 0; clearInterval(S.timerInt); }
    tickTimer();
  }, 1000);
}

function tickTimer() {
  const pct = (S.timerSec / S.timerTotal) * 100;
  const fill = el('timer-fill');
  if (!fill) return;
  fill.style.width = pct + '%';
  fill.className = 'timer-fill' + (pct < 10 ? ' danger' : pct < 30 ? ' warn' : '');
  const m = Math.floor(S.timerSec / 60), s = S.timerSec % 60;
  setText('timer-txt', m > 0 ? `${m}:${s.toString().padStart(2, '0')}` : `${s}s`);
}

// ── Afstemning fase ──

function showVotingPhase(data) {
  if (S.timerInt) clearInterval(S.timerInt);
  showScreen('voting');
  setText('vote-problem', data.problem);

  const isPoster = S.myId === data.posterId;
  if (isPoster) {
    show('vote-head-poster'); hide('vote-head-others');
  } else {
    hide('vote-head-poster'); show('vote-head-others');
    setText('vote-poster-name', data.posterName);
  }

  setHtml('vote-grid', data.submissions.map((sub, i) => `
    <div class="sub-card ${isPoster ? 'clickable' : ''}" ${isPoster ? `onclick="castVote('${sub.id}', this)"` : ''}>
      <div class="sub-card-label">${esc(sub.label)}</div>
      <div class="sub-card-body">${subContent(sub)}</div>
      ${isPoster ? `<button class="vote-btn" onclick="event.stopPropagation(); castVote('${sub.id}', this.closest('.sub-card'))">👑 Vælg denne!</button>` : ''}
    </div>`).join(''));
}

function castVote(winnerId, card) {
  document.querySelectorAll('.sub-card').forEach(c => c.style.opacity = '0.5');
  card.style.opacity = '1';
  card.classList.add('winner');
  document.querySelectorAll('.vote-btn').forEach(b => b.disabled = true);
  socket.emit('voteWinner', { winnerId });
}

// ── Resultater ──

function showResults(data) {
  if (S.timerInt) clearInterval(S.timerInt);
  showScreen('results');

  if (data.winnerId && data.winnerName) {
    setText('res-winner-name', data.winnerName);
    const ws = data.submissions.find(s => s.playerId === data.winnerId);
    setHtml('res-winner-sub', ws ? subContentLarge(ws) : '');
    show('winner-block');
  } else {
    hide('winner-block');
  }

  setHtml('all-subs', data.submissions.map(sub => `
    <div class="sub-card ${sub.playerId === data.winnerId ? 'winner' : ''}">
      <div class="sub-card-player">${esc(sub.playerName)} ${sub.playerId === data.winnerId ? '👑' : ''}</div>
      <div class="sub-card-body">${subContent(sub)}</div>
    </div>`).join(''));

  const sorted = [...data.players].sort((a, b) => b.score - a.score);
  setHtml('res-scores', sorted.map(p => `
    <div class="score-row">
      <span>${esc(p.name)} ${p.id === S.myId ? '<span class="you-tag">(dig)</span>' : ''}</span>
      <span class="score-pts">${p.score} pt</span>
    </div>`).join(''));

  if (S.isHost) { show('host-next'); hide('guest-next'); }
  else { hide('host-next'); show('guest-next'); }
}

function nextRound() { socket.emit('nextRound'); }

// ── Spil slut ──

function showGameOver(players) {
  showScreen('gameover');
  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
  setHtml('final-board', players.map((p, i) => `
    <div class="final-row">
      <span class="final-rank">${medals[i] || (i + 1) + '.'}</span>
      <span class="final-player">${esc(p.name)} ${p.id === S.myId ? '<span class="you-tag">(dig)</span>' : ''}</span>
      <span class="final-score">${p.score} pt</span>
    </div>`).join(''));
  if (S.isHost) { show('host-again'); hide('guest-again'); }
  else { hide('host-again'); show('guest-again'); }
}

function playAgain() { socket.emit('playAgain'); }

// ── Hjælpefunktioner ──

function subContent(sub) {
  if (sub.isImage) return `<img src="${esc(sub.content)}" alt="råd" loading="lazy" onerror="this.parentElement.textContent='[Billede kunne ikke indlæses]'">`;
  return esc(sub.content);
}

function subContentLarge(sub) {
  if (sub.isImage) return `<img src="${esc(sub.content)}" style="max-width:100%;max-height:280px;border-radius:10px;object-fit:contain;" alt="vindende råd" loading="lazy">`;
  return `"${esc(sub.content)}"`;
}

function esc(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

// ── Socket-hændelser ──

socket.on('roomCreated', ({ code, player, room }) => {
  S.myId = player.id; S.isHost = true; S.roomCode = code; S.gameMode = room.gameMode;
  showScreen('lobby'); renderLobby(room);
});

socket.on('roomJoined', ({ player, room }) => {
  S.myId = player.id; S.isHost = false; S.roomCode = room.code; S.gameMode = room.gameMode;
  showScreen('lobby'); renderLobby(room);
});

socket.on('joinError', msg => welErr(msg));

socket.on('playerJoined', ({ players }) => renderPlayers(players));

socket.on('playerLeft', ({ players }) => {
  renderPlayers(players);
  const me = players.find(p => p.id === S.myId);
  if (me?.isHost && !S.isHost) {
    S.isHost = true;
    if (el('screen-lobby').classList.contains('active')) { show('host-panel'); hide('guest-panel'); }
  }
});

socket.on('gameModeChanged', ({ gameMode }) => {
  S.gameMode = gameMode;
  if (!S.isHost) setText('mode-info', modeLabel(gameMode));
  const r = document.querySelector(`input[name="gmode"][value="${gameMode}"]`);
  if (r) r.checked = true;
});

socket.on('gameError', msg => {
  const e = el('lob-err'); e.textContent = msg; show('lob-err');
  setTimeout(() => hide('lob-err'), 3000);
});

socket.on('problemPhase', data => showProblemPhase(data));
socket.on('advicePhase', data => showAdvicePhase(data));

socket.on('submissionUpdate', ({ count, total }) => {
  const msg = `${count} / ${total} råd modtaget`;
  setText('poster-sub-count', msg); setText('sub-count', msg);
});

socket.on('votingPhase', data => showVotingPhase(data));
socket.on('roundResults', data => showResults(data));
socket.on('gameOver', ({ players }) => showGameOver(players));

socket.on('backToLobby', ({ room }) => {
  S.gameMode = room.gameMode;
  showScreen('lobby'); renderLobby(room);
});
