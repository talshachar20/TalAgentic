/* ============================================
   WHACK-A-FACE! - Game Logic
   ============================================ */

const CONFIG = {
  totalHoles: 12,
  totalMoles: 20,
  winScore: 15,
  expressions: ['smile', 'sad', 'angry', 'surprised', 'sleepy', 'cool'],
  difficulty: {
    easy: { dwellTime: 2000, minDelay: 1000, maxDelay: 1800, name: 'Easy' },
    medium: { dwellTime: 1300, minDelay: 600, maxDelay: 1200, name: 'Medium' },
    hard: { dwellTime: 700, minDelay: 300, maxDelay: 700, name: 'Hard' }
  }
};

let gameState = {
  faceImage: null, difficulty: null, score: 0, holesWhacked: 0,
  molesAppeared: 0, currentMoles: [], gameActive: false
};

const uploadArea = document.getElementById('upload-area');
const faceUpload = document.getElementById('face-upload');
const preview = document.getElementById('preview');
const startBtn = document.getElementById('start-btn');
const startWarning = document.getElementById('start-warning');
const gameBoard = document.getElementById('game-board');
const hammer = document.getElementById('hammer');
const scoreEl = document.getElementById('score');
const levelEl = document.getElementById('level');
const molesCountEl = document.getElementById('moles-count');
const hitsEl = document.getElementById('hits');
const gameOverlay = document.getElementById('game-overlay');
const resultIcon = document.getElementById('result-icon');
const resultTitle = document.getElementById('result-title');
const resultMessage = document.getElementById('result-message');
const finalScore = document.getElementById('final-score');
const accuracy = document.getElementById('accuracy');
const finalLevel = document.getElementById('final-level');
const missed = document.getElementById('missed');
const playAgainBtn = document.getElementById('play-again-btn');
const mainMenuBtn = document.getElementById('main-menu-btn');
const resultContainer = document.querySelector('.result-container');

// --- Audio System ---
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();

function playSound(type) {
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.connect(gain); gain.connect(audioCtx.destination);
  if (type === 'whack') {
    osc.frequency.setValueAtTime(200, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(80, audioCtx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.1);
    osc.start(audioCtx.currentTime); osc.stop(audioCtx.currentTime + 0.1);
  } else if (type === 'pop') {
    osc.frequency.setValueAtTime(400, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(600, audioCtx.currentTime + 0.05);
    gain.gain.setValueAtTime(0.15, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.08);
    osc.start(audioCtx.currentTime); osc.stop(audioCtx.currentTime + 0.08);
  } else if (type === 'miss') {
    osc.frequency.setValueAtTime(300, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(150, audioCtx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.1, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.15);
    osc.start(audioCtx.currentTime); osc.stop(audioCtx.currentTime + 0.15);
  } else if (type === 'win' || type === 'lose') {
    const freqs = type === 'win' ? [523,659,784] : [400,350,300];
    freqs.forEach((freq, i) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.connect(g); g.connect(audioCtx.destination);
      o.frequency.setValueAtTime(freq, audioCtx.currentTime + i*0.2);
      g.gain.setValueAtTime(0.2, audioCtx.currentTime + i*0.2);
      g.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + i*0.2 + 0.25);
      o.start(audioCtx.currentTime + i*0.2); o.stop(audioCtx.currentTime + i*0.2 + 0.25);
    });
  }
}

function showScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(name + '-screen').classList.add('active');
}

// --- Face Upload ---
faceUpload.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) {
    const reader = new FileReader();
    reader.onload = (ev) => {
      gameState.faceImage = ev.target.result;
      preview.src = ev.target.result;
      uploadArea.classList.add('has-image');
      checkReady();
    };
    reader.readAsDataURL(file);
  }
});

// --- Difficulty Selection ---
document.querySelectorAll('.diff-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.diff-btn').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
    gameState.difficulty = btn.dataset.level;
    checkReady();
  });
});

function checkReady() {
  const ready = gameState.faceImage && gameState.difficulty;
  startBtn.classList.toggle('enabled', ready);
  startBtn.disabled = !ready;
  startWarning.style.opacity = ready ? '0' : '1';
}

// --- Start Game ---
startBtn.addEventListener('click', () => {
  if (!gameState.faceImage || !gameState.difficulty) return;
  gameState.score = 0; gameState.holesWhacked = 0; gameState.molesAppeared = 0;
  gameState.currentMoles = []; gameState.gameActive = false;
  scoreEl.textContent = '0'; hitsEl.textContent = '0';
  levelEl.textContent = CONFIG.difficulty[gameState.difficulty].name;
  molesCountEl.textContent = '0 / 20';
  buildBoard();
  showScreen('game');
  gameOverlay.classList.remove('hidden');
  setTimeout(() => { gameOverlay.classList.add('hidden'); startGame(); }, 3000);
});

// --- Build Game Board ---
function buildBoard() {
  gameBoard.innerHTML = '';
  const positions = generateHolePositions();
  positions.forEach((pos, i) => {
    const hole = document.createElement('div');
    hole.className = 'hole';
    hole.style.left = pos.x + '%'; hole.style.top = pos.y + '%';
    const base = document.createElement('div');
    base.className = 'hole-base';
    const dark = document.createElement('div');
    dark.className = 'hole-dark';
    const mole = document.createElement('div');
    mole.className = 'mole'; mole.dataset.holeIndex = i;
    const img = document.createElement('img');
    img.className = 'face-img'; img.src = gameState.faceImage; img.alt = 'Face';
    mole.appendChild(img);
    hole.appendChild(mole); hole.appendChild(base); hole.appendChild(dark);
    gameBoard.appendChild(hole);
    mole.addEventListener('click', (e) => whackMole(mole, e));
    mole.addEventListener('touchstart', (e) => {
      e.preventDefault();
      whackMole(mole, { clientX: e.touches[0].clientX, clientY: e.touches[0].clientY });
    });
  });
}

function generateHolePositions() {
  const positions = [];
  const marginX = 15, marginY = 20, attempts = 200;
  for (let i = 0; i < CONFIG.totalHoles; i++) {
    let x, y, tooClose;
    for (let j = 0; j < attempts; j++) {
      x = marginX + Math.random() * (100 - 2 * marginX);
      y = marginY + Math.random() * (100 - 2 * marginY);
      tooClose = false;
      for (const pos of positions) {
        const dx = pos.x - x, dy = pos.y - y;
        if (Math.sqrt(dx*dx + dy*dy) < 18) { tooClose = true; break; }
      }
      if (!tooClose) break;
    }
    positions.push({ x, y });
  }
  return positions;
}

// --- Mole Spawning ---
function startGame() {
  gameState.gameActive = true; gameState.currentMoles = [];
  let molesSpawned = 0;
  const diff = CONFIG.difficulty[gameState.difficulty];

  function spawnMole() {
    if (!gameState.gameActive || molesSpawned >= CONFIG.totalMoles) { endGame(); return; }
    molesSpawned++; gameState.molesAppeared++;
    molesCountEl.textContent = molesSpawned + ' / ' + CONFIG.totalMoles;

    const available = [];
    document.querySelectorAll('.hole').forEach(h => {
      const m = h.querySelector('.mole');
      if (m && !m.classList.contains('visible')) available.push(h);
    });
    if (!available.length) { setTimeout(spawnMole, 200); return; }

    const hole = available[Math.floor(Math.random() * available.length)];
    const mole = hole.querySelector('.mole');
    const expr = CONFIG.expressions[Math.floor(Math.random() * CONFIG.expressions.length)];
    mole.className = 'mole expression-' + expr + ' pop-in';
    mole.classList.add('visible');
    gameState.currentMoles.push({ hole, mole, expression: expr });
    playSound('pop');

    // Remove pop-in class after animation completes
    setTimeout(() => {
      if (mole && !mole.classList.contains('whacked')) {
        mole.classList.remove('pop-in');
      }
    }, 300);

    setTimeout(() => {
      if (mole && mole.classList.contains('visible') && !mole.classList.contains('whacked')) {
        mole.className = 'mole expression-' + expr + ' pop-down visible';
        playSound('miss');
        setTimeout(() => { mole.className = 'mole'; }, 300);
      }
    }, diff.dwellTime);

    const nextDelay = diff.minDelay + Math.random() * (diff.maxDelay - diff.minDelay);
    setTimeout(spawnMole, nextDelay);
  }
  setTimeout(spawnMole, 500);
}

// --- Whack Handler ---
function whackMole(mole, event) {
  if (!gameState.gameActive || mole.classList.contains('whacked')) return;
  mole.classList.add('whacked');
  gameState.score++; gameState.holesWhacked++;
  scoreEl.textContent = gameState.score; hitsEl.textContent = gameState.holesWhacked;
  scoreEl.style.transform = 'scale(1.3)'; scoreEl.style.color = '#64ff64';
  setTimeout(() => { scoreEl.style.transform = 'scale(1)'; scoreEl.style.color = '#fff'; }, 200);
  showScorePopup(mole); showParticles(mole);
  playSound('whack');
  hammer.classList.add('whack-anim');
  setTimeout(() => hammer.classList.remove('whack-anim'), 150);
  // Hide mole once whack animation completes (anim ends at opacity:0, so reset is seamless)
  setTimeout(() => { mole.className = 'mole'; }, 300);
}

function showScorePopup(mole) {
  const popup = document.createElement('div');
  popup.className = 'score-popup'; popup.textContent = '+1';
  const rect = mole.parentElement.getBoundingClientRect();
  const boardRect = gameBoard.getBoundingClientRect();
  popup.style.left = (rect.left - boardRect.left + rect.width/2) + 'px';
  popup.style.bottom = '60px';
  gameBoard.appendChild(popup);
  setTimeout(() => popup.remove(), 800);
}

function showParticles(mole) {
  const rect = mole.parentElement.getBoundingClientRect();
  const boardRect = gameBoard.getBoundingClientRect();
  const cx = rect.left - boardRect.left + rect.width/2;
  const cy = rect.top - boardRect.top + rect.height/2;
  const colors = ['#ffc800','#ff6b6b','#64ff64','#00b4d8','#ff9500','#ff0080'];
  for (let i = 0; i < 12; i++) {
    const p = document.createElement('div');
    p.className = 'particle';
    p.style.left = cx + 'px'; p.style.top = cy + 'px';
    p.style.background = colors[Math.floor(Math.random() * colors.length)];
    const angle = (Math.PI*2/12)*i + Math.random()*0.5;
    const dist = 40 + Math.random()*60;
    p.style.setProperty('--dx', (Math.cos(angle)*dist)+'px');
    p.style.setProperty('--dy', (Math.sin(angle)*dist)+'px');
    gameBoard.appendChild(p);
    setTimeout(() => p.remove(), 500);
  }
}

function endGame() {
  gameState.gameActive = false;
  // Animate all visible moles down
  document.querySelectorAll('.mole.visible').forEach(m => {
    m.classList.add('pop-down');
  });
  setTimeout(() => {
    document.querySelectorAll('.mole').forEach(m => {
      m.className = 'mole';
    });
  }, 300);
  playSound(gameState.holesWhacked >= CONFIG.winScore ? 'win' : 'lose');
  setTimeout(() => {
    const won = gameState.holesWhacked >= CONFIG.winScore;
    resultIcon.textContent = won ? '🏆' : '😢';
    resultTitle.textContent = won ? 'You Won!' : 'Game Over!';
    resultContainer.className = 'result-container ' + (won ? 'win' : 'lose');
    if (won) {
      resultMessage.textContent = 'Amazing! You whacked ' + gameState.holesWhacked + ' out of ' + CONFIG.totalMoles + ' moles!';
    } else {
      resultMessage.textContent = 'Need to hit ' + CONFIG.winScore + ' to win. You got ' + gameState.holesWhacked + '/' + CONFIG.totalMoles + '. Try again!';
    }
    finalScore.textContent = gameState.holesWhacked;
    const acc = gameState.molesAppeared > 0 ? Math.round((gameState.holesWhacked / gameState.molesAppeared)*100) : 0;
    accuracy.textContent = acc + '%';
    finalLevel.textContent = CONFIG.difficulty[gameState.difficulty].name;
    missed.textContent = CONFIG.totalMoles - gameState.holesWhacked;
    showScreen('result');
  }, 1000);
}

document.addEventListener('mousemove', (e) => {
  hammer.style.left = (e.clientX - 20) + 'px';
  hammer.style.top = (e.clientY - 20) + 'px';
});

document.addEventListener('touchmove', (e) => {
  const t = e.touches[0];
  hammer.style.left = (t.clientX - 20) + 'px';
  hammer.style.top = (t.clientY - 20) + 'px';
}, { passive: true });

playAgainBtn.addEventListener('click', () => {
  gameOverlay.classList.remove('hidden'); showScreen('game');
  setTimeout(() => { gameOverlay.classList.add('hidden'); startGame(); }, 3000);
});

mainMenuBtn.addEventListener('click', () => { showScreen('setup'); });

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && gameState.gameActive) endGame();
});

document.addEventListener('contextmenu', (e) => e.preventDefault());