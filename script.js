const TOTAL_LEVELS = 10;
const BASE_SECONDS = 40; // Level 1 = 40s
const STEP_SECONDS = 15; // +15s per level
const STORY_VIDEO_SRC = 'story.mp4';
const STORY_AUDIO_SRC = 'story-audio.mp3';
const MENU_BGM_SRC = 'menu-bgm.mp3';
const TUTORIAL_IMAGE_SRC = 'tutorial.png';

// Custom Level Complete & Game Over Sound Files (Put these in the same folder as index.html)
const OUTCOME_SFX_FILES = {
  levelComplete: ['level-complete.mp3', 'level-complete.wav', 'next.mp3'],
  gameOver: ['game-over.mp3', 'game-over.wav', 'fail.mp3']
};

// ==========================================
// SMART SPRITE SHEET AUTO-SLICER & LOADER
// ==========================================
const MAX_RUN_FRAMES = 16;
const RUN_STRIDE_LENGTH = 115; // Higher value = slower, smoother frame animation speed
const RUN_SHEET_CANDIDATES = [
  'hero-run-sheet.png',
  'hero-run-sheet.jpg',
  'hero-run-sheet.jpeg',
  'hero-run.png'
];

const heroSprites = {
  runFrames: [], // Holds processed Canvas slices or Image elements
  idle: null,
  jump: null,
  slide: null
};

function loadOptionalSprite(src, onLoadSuccess, onLoadError) {
  const img = new Image();
  img.src = src;
  img.addEventListener('load', () => {
    if (img.naturalWidth > 0) {
      onLoadSuccess(img);
    } else if (onLoadError) {
      onLoadError();
    }
  });
  img.addEventListener('error', () => {
    if (onLoadError) onLoadError();
  });
}

// Removes outer white background via flood-fill (keeps character's white body intact)
// and automatically slices all horizontal sprite frames aligned to their feet
function autoSliceSpriteSheet(img) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return [];

  const offscreen = document.createElement('canvas');
  offscreen.width = w;
  offscreen.height = h;
  const octx = offscreen.getContext('2d', { willReadFrequently: true });
  octx.drawImage(img, 0, 0);

  let imgData;
  try {
    imgData = octx.getImageData(0, 0, w, h);
  } catch (_) {
    // Fallback equal split if pixel reading is restricted
    const slices = [];
    const frameW = Math.floor(w / 8);
    for (let i = 0; i < 8; i++) {
      const fCanvas = document.createElement('canvas');
      fCanvas.width = frameW;
      fCanvas.height = h;
      fCanvas.getContext('2d').drawImage(img, i * frameW, 0, frameW, h, 0, 0, frameW, h);
      slices.push(fCanvas);
    }
    return slices;
  }

  const data = imgData.data;
  const totalPixels = w * h;
  const visited = new Uint8Array(totalPixels);

  const isBackgroundWhite = (idx) => {
    const p = idx * 4;
    const a = data[p + 3];
    if (a < 30) return true;
    return data[p] > 232 && data[p + 1] > 232 && data[p + 2] > 232;
  };

  // BFS Flood-fill from all 4 edges to strip outer white background cleanly
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;

  const enqueueIfBg = (x, y) => {
    const idx = y * w + x;
    if (!visited[idx] && isBackgroundWhite(idx)) {
      visited[idx] = 1;
      data[idx * 4 + 3] = 0;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    enqueueIfBg(x, 0);
    enqueueIfBg(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    enqueueIfBg(0, y);
    enqueueIfBg(w - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) enqueueIfBg(x - 1, y);
    if (x < w - 1) enqueueIfBg(x + 1, y);
    if (y > 0) enqueueIfBg(x, y - 1);
    if (y < h - 1) enqueueIfBg(x, y + 1);
  }

  // Soften anti-aliased white halo pixels along character edges
  for (let i = 0; i < totalPixels; i++) {
    if (visited[i]) continue;
    const p = i * 4;
    if (data[p + 3] > 0 && data[p] > 235 && data[p + 1] > 235 && data[p + 2] > 235) {
      const x = i % w;
      const y = (i - x) / w;
      const touchesBg =
        (x > 0 && visited[i - 1]) ||
        (x < w - 1 && visited[i + 1]) ||
        (y > 0 && visited[i - w]) ||
        (y < h - 1 && visited[i + w]);
      if (touchesBg) {
        data[p + 3] = 0;
      }
    }
  }

  octx.putImageData(imgData, 0, 0);

  // Detect horizontal character bounding boxes (columns with opaque pixels)
  const colHasPixel = new Uint8Array(w);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      if (data[(y * w + x) * 4 + 3] > 40) {
        colHasPixel[x] = 1;
        break;
      }
    }
  }

  let segments = [];
  let inSeg = false;
  let segStart = 0;
  for (let x = 0; x < w; x++) {
    if (colHasPixel[x] && !inSeg) {
      inSeg = true;
      segStart = x;
    } else if (!colHasPixel[x] && inSeg) {
      inSeg = false;
      if (x - segStart >= 12) {
        segments.push({ x1: segStart, x2: x - 1 });
      }
    }
  }
  if (inSeg && w - segStart >= 12) {
    segments.push({ x1: segStart, x2: w - 1 });
  }

  // Fallback to 8 equal columns if characters touch slightly in the sheet
  if (segments.length < 2) {
    segments = [];
    const step = w / 8;
    for (let i = 0; i < 8; i++) {
      segments.push({ x1: Math.floor(i * step), x2: Math.floor((i + 1) * step) - 1 });
    }
  }

  // Find vertical bounds for each frame and align all frames to a unified ground baseline
  const boxes = segments.map((seg) => {
    let minY = h;
    let maxY = 0;
    for (let y = 0; y < h; y++) {
      for (let x = seg.x1; x <= seg.x2; x++) {
        if (data[(y * w + x) * 4 + 3] > 40) {
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (minY > maxY) {
      minY = 0;
      maxY = h - 1;
    }
    return { x1: seg.x1, x2: seg.x2, y1: minY, y2: maxY };
  });

  // Use maximum frame dimensions so every frame shares exact scale & ground line
  let maxBoxW = 1;
  let maxBoxH = 1;
  for (const b of boxes) {
    maxBoxW = Math.max(maxBoxW, b.x2 - b.x1 + 1);
    maxBoxH = Math.max(maxBoxH, b.y2 - b.y1 + 1);
  }

  const slices = boxes.map((b) => {
    const bw = b.x2 - b.x1 + 1;
    const bh = b.y2 - b.y1 + 1;
    const fCanvas = document.createElement('canvas');
    fCanvas.width = maxBoxW;
    fCanvas.height = maxBoxH;
    const fctx = fCanvas.getContext('2d');
    fctx.imageSmoothingEnabled = false;
    // Center horizontally & snap feet to the bottom edge for smooth ground contact
    const destX = Math.floor((maxBoxW - bw) / 2);
    const destY = maxBoxH - bh;
    fctx.drawImage(offscreen, b.x1, b.y1, bw, bh, destX, destY, bw, bh);
    return fCanvas;
  });

  return slices;
}

function loadIndividualRunFrames() {
  const rawRunSlots = new Array(MAX_RUN_FRAMES).fill(null);
  for (let i = 1; i <= MAX_RUN_FRAMES; i++) {
    loadOptionalSprite(`hero-run-${i}.png`, (img) => {
      if (heroSprites.sheetLoaded) return;
      rawRunSlots[i - 1] = img;
      heroSprites.runFrames = rawRunSlots.filter(Boolean);
    });
  }
}

function tryLoadRunSheet(index = 0) {
  if (index >= RUN_SHEET_CANDIDATES.length) {
    loadIndividualRunFrames();
    return;
  }
  loadOptionalSprite(
    RUN_SHEET_CANDIDATES[index],
    (img) => {
      const sliced = autoSliceSpriteSheet(img);
      if (sliced.length > 0) {
        heroSprites.sheetLoaded = true;
        heroSprites.runFrames = sliced;
      } else {
        tryLoadRunSheet(index + 1);
      }
    },
    () => {
      tryLoadRunSheet(index + 1);
    }
  );
}

// Start by checking for single 8-frame sprite sheet (hero-run-sheet.png / .jpg)
tryLoadRunSheet(0);

loadOptionalSprite('hero-idle.png', (img) => {
  heroSprites.idle = img;
});

loadOptionalSprite('hero-jump.png', (img) => {
  heroSprites.jump = img;
});

loadOptionalSprite('hero-slide.png', (img) => {
  heroSprites.slide = img;
});

// Custom Funny Obstacle Sound Files (Put these in the same folder as index.html)
const OBSTACLE_SFX_FILES = {
  guard: 'guard-mama.mp3',
  boroVai: 'boro-vai.mp3',
  girls: 'girls.mp3',
  dogs: 'dogs.mp3',
  professor: 'professor.mp3',
  singer: 'singer.mp3',
  playboy: 'playboy.mp3'
};

// Camera zoom-out factor (< 1 shows more of the upcoming road and obstacles)
const WORLD_SCALE = 0.82;

// Updated Level Order with matching map coordinates & location-specific obstacles
const LEVELS_CONFIG = [
  {
    level: 1,
    name: '1 number Gate',
    bgImage: 'level-1.jpg',
    mapX: 33.5,
    mapY: 85,
    obstacles: ['Guard mama', 'Student Counselor', 'Announcement', 'Dogs', 'Bashh']
  },
  {
    level: 2,
    name: 'AB4',
    bgImage: 'level-2.jpg',
    mapX: 19,
    mapY: 42,
    obstacles: ['CT exam', 'Professor', 'Assignment', 'Bashh']
  },
  {
    level: 3,
    name: 'Auditorium',
    bgImage: 'level-3.jpg',
    mapX: 30,
    mapY: 31,
    obstacles: ['Cultural Club', 'Dancers', 'Band Singer', 'Couples', 'Bashh']
  },
  {
    level: 4,
    name: 'Engineering Complex',
    bgImage: 'level-4.jpg',
    mapX: 31.5,
    mapY: 13.5,
    obstacles: ['Engineer', 'Changaw Boro vai', 'Exams', 'Bashh']
  },
  {
    level: 5,
    name: 'Food Court',
    bgImage: 'level-5.jpg',
    mapX: 39.5,
    mapY: 36,
    obstacles: ['Juice', 'Ice-cream', 'Girls', 'Khichuri-dim', 'Couples', 'Bashh']
  },
  {
    level: 6,
    name: 'AB1',
    bgImage: 'level-6.jpg',
    mapX: 45,
    mapY: 45,
    obstacles: ['Guard mama', 'Girls', 'Best friend', 'Project', 'Pharmacist', 'Bashh']
  },
  {
    level: 7,
    name: 'Playground',
    bgImage: 'level-7.jpg',
    mapX: 34,
    mapY: 66,
    obstacles: ['Cricketer', 'Footballer', 'Captain', 'dudhvaat', 'Bashh']
  },
  {
    level: 8,
    name: 'YKSG Halls',
    bgImage: 'level-8.jpg',
    mapX: 79,
    mapY: 50,
    obstacles: ['Boro vai', 'Guard mama', 'Hall Officers', 'Complain', 'Bashh']
  },
  {
    level: 9,
    name: 'Bonomaya',
    bgImage: 'level-9.jpg',
    mapX: 49.5,
    mapY: 38.5,
    obstacles: ['Guitarist', 'Singer', 'Playboy', 'Bashh']
  },
  {
    level: 10,
    name: 'RASG Halls',
    bgImage: 'level-10.jpg',
    mapX: 50.5,
    mapY: 20,
    obstacles: ['Boro Apu', 'Guard Khala', 'Dogs', 'Couples', 'Bashh']
  }
];

// Preload per-level background images safely
const levelBgCache = {};
LEVELS_CONFIG.forEach((cfg) => {
  if (!cfg.bgImage) return;
  const img = new Image();
  img.src = cfg.bgImage;
  levelBgCache[cfg.level] = { img, loaded: false };
  img.addEventListener('load', () => {
    levelBgCache[cfg.level].loaded = true;
  });
  img.addEventListener('error', () => {
    levelBgCache[cfg.level].loaded = false;
  });
});

// Preload custom obstacle SFX safely
const obstacleSfxCache = {};
Object.entries(OBSTACLE_SFX_FILES).forEach(([key, src]) => {
  const audio = new Audio(src);
  audio.preload = 'auto';
  audio.volume = 0.95;
  obstacleSfxCache[key] = { audio, valid: true };
  audio.addEventListener('error', () => {
    obstacleSfxCache[key].valid = false;
  });
});

// Preload Level Complete & Game Over SFX with candidate fallback (.mp3 / .wav)
const outcomeSfxCache = {};
Object.entries(OUTCOME_SFX_FILES).forEach(([key, candidates]) => {
  const list = Array.isArray(candidates) ? candidates : [candidates];
  outcomeSfxCache[key] = { audio: null, ready: false };

  function tryCandidate(idx) {
    if (idx >= list.length) return;
    const src = list[idx];
    const audio = new Audio(src);
    audio.preload = 'auto';
    audio.volume = 1.0;

    const onReady = () => {
      if (!outcomeSfxCache[key].ready) {
        outcomeSfxCache[key] = { audio, ready: true };
      }
    };

    audio.addEventListener('canplaythrough', onReady, { once: true });
    audio.addEventListener('loadedmetadata', onReady, { once: true });
    audio.addEventListener('error', () => tryCandidate(idx + 1), { once: true });
  }

  tryCandidate(0);
});

function playOutcomeSfx(key) {
  const entry = outcomeSfxCache[key];
  if (!entry || !entry.ready || !entry.audio) return false;

  try {
    const sfxInstance = entry.audio.cloneNode();
    sfxInstance.volume = 1.0;
    const playPromise = sfxInstance.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
    return true;
  } catch (_) {
    return false;
  }
}

function getLevelConfig(level) {
  return LEVELS_CONFIG.find((l) => l.level === level) || LEVELS_CONFIG[0];
}

function getLevelDuration(level) {
  return BASE_SECONDS + (level - 1) * STEP_SECONDS;
}

// Reset test unlock so only Level 1 starts unlocked, and load saved progress
if (localStorage.getItem('campus_run_release_reset_v2') !== 'done') {
  localStorage.removeItem('campus_run_unlocked');
  localStorage.removeItem('campus_run_completed');
  localStorage.setItem('campus_run_release_reset_v2', 'done');
}

let unlockedLevel = Math.max(
  1,
  Math.min(TOTAL_LEVELS, parseInt(localStorage.getItem('campus_run_unlocked') || '1', 10) || 1)
);
let completedLevels = [];
try {
  const parsed = JSON.parse(localStorage.getItem('campus_run_completed') || '[]');
  completedLevels = Array.isArray(parsed) ? parsed : [];
} catch (_) {
  completedLevels = [];
}
let focusedLevelOnMap = unlockedLevel;
let hasWatchedStory = localStorage.getItem('campus_run_story_watched') === 'true';
let hasSeenControlsTutorial = localStorage.getItem('campus_run_tutorial_seen') === 'true';

function saveProgress() {
  localStorage.setItem('campus_run_unlocked', String(unlockedLevel));
  localStorage.setItem('campus_run_completed', JSON.stringify(completedLevels));
}

function markStoryWatched() {
  hasWatchedStory = true;
  localStorage.setItem('campus_run_story_watched', 'true');
}

function markTutorialSeen() {
  hasSeenControlsTutorial = true;
  localStorage.setItem('campus_run_tutorial_seen', 'true');
}

// Screens & Elements
const menuBgmAudio = document.getElementById('menuBgmAudio');
const splashScreen = document.getElementById('splashScreen');
const splashLogo = document.querySelector('.splash-logo');
const storyScreen = document.getElementById('storyScreen');
const storyVideo = document.getElementById('storyVideo');
const storyAudio = document.getElementById('storyAudio');
const centerStoryTrigger = document.getElementById('centerStoryTrigger');
const centerStorySoundBtn = document.getElementById('centerStorySoundBtn');
const centerIconSoundOn = document.getElementById('centerIconSoundOn');
const centerIconSoundOff = document.getElementById('centerIconSoundOff');
const muteToggleBtn = document.getElementById('muteToggleBtn');
const iconSoundOn = document.getElementById('iconSoundOn');
const iconSoundOff = document.getElementById('iconSoundOff');
const skipStoryBtn = document.getElementById('skipStoryBtn');
const storyNoteScreen = document.getElementById('storyNoteScreen');
const storyNoteText = document.getElementById('storyNoteText');
const storyOkBtn = document.getElementById('storyOkBtn');
const homeScreen = document.getElementById('homeScreen');
const creditsScreen = document.getElementById('creditsScreen');
const creditItems = Array.from(document.querySelectorAll('.credit-item'));
const levelScreen = document.getElementById('levelScreen');
const gameScreen = document.getElementById('gameScreen');

const tutorialOverlay = document.getElementById('tutorialOverlay');
const tutorialCustomImg = document.getElementById('tutorialCustomImg');
const tutorialFallbackGuide = document.getElementById('tutorialFallbackGuide');
const tutorialOkBtn = document.getElementById('tutorialOkBtn');

const countdownOverlay = document.getElementById('countdownOverlay');
const countdownNumberEl = document.getElementById('countdownNumber');
const gameFinaleScreen = document.getElementById('gameFinaleScreen');
const finaleLine1 = document.getElementById('finaleLine1');
const finaleLine2 = document.getElementById('finaleLine2');
const finaleHomeBtn = document.getElementById('finaleHomeBtn');
const quitScreen = document.getElementById('quitScreen');

const allScreens = [
  splashScreen,
  storyScreen,
  storyNoteScreen,
  homeScreen,
  creditsScreen,
  levelScreen,
  gameScreen,
  gameFinaleScreen,
  quitScreen
];

const mapViewport = document.getElementById('mapViewport');
const mapPinsLayer = document.getElementById('mapPinsLayer');
const mapRouteSvg = document.getElementById('mapRouteSvg');

const hudLevelLabelEl = document.getElementById('hudLevelLabel');
const hudLevelEl = document.getElementById('hudLevel');
const hudTimerEl = document.getElementById('hudTimer');

const levelCompleteModal = document.getElementById('levelCompleteModal');
const gameOverModal = document.getElementById('gameOverModal');
const completeTitleEl = document.getElementById('completeTitle');
const completeInfoEl = document.getElementById('completeInfo');
const nextLevelBtn = document.getElementById('nextLevelBtn');
const failReasonEl = document.getElementById('failReason');
const failTimeInfoEl = document.getElementById('failTimeInfo');

let hasExternalAudio = true;
let isMuted = false;
let storyTransitionTimer = null;
let noteRevealTimer = null;
let creditsTimers = [];
let levelSerialTimers = [];
let finaleTimers = [];
let screenTransitionTimer = null;
let countdownTimers = [];
let isCountingDown = false;
let isTutorialOpen = false;
let tutorialShowTimer = null;

// Setup optional tutorial.png vs built-in visual card
if (tutorialCustomImg && tutorialFallbackGuide) {
  tutorialCustomImg.addEventListener('load', () => {
    if (tutorialCustomImg.naturalWidth > 0) {
      tutorialCustomImg.classList.remove('hidden');
      tutorialFallbackGuide.classList.add('hidden');
    }
  });
  tutorialCustomImg.addEventListener('error', () => {
    tutorialCustomImg.classList.add('hidden');
    tutorialFallbackGuide.classList.remove('hidden');
  });
  tutorialCustomImg.src = TUTORIAL_IMAGE_SRC;
}

// Sound Effects (Web Audio API)
let audioCtx = null;
let audioUnlocked = false;

function unlockMobileAudio(ctx) {
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  if (!audioUnlocked) {
    try {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      audioUnlocked = true;
    } catch (_) {}
  }
}

function ensureAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx) {
    unlockMobileAudio(audioCtx);
  }
  return audioCtx;
}

function runWithUnlockedAudio(playFn) {
  const ctxAudio = ensureAudioContext();
  if (!ctxAudio) return;

  if (ctxAudio.state === 'running') {
    playFn(ctxAudio);
  } else {
    ctxAudio
      .resume()
      .then(() => {
        unlockMobileAudio(ctxAudio);
        playFn(ctxAudio);
      })
      .catch(() => {
        playFn(ctxAudio);
      });
  }
}

function playCountdownBeep(isGo = false) {
  runWithUnlockedAudio((ctxAudio) => {
    const now = ctxAudio.currentTime;
    const osc = ctxAudio.createOscillator();
    const gain = ctxAudio.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isGo ? 660 : 440, now);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(gain);
    gain.connect(ctxAudio.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  });
}

function playJumpSound() {
  runWithUnlockedAudio((ctxAudio) => {
    const now = ctxAudio.currentTime;

    const osc = ctxAudio.createOscillator();
    const subOsc = ctxAudio.createOscillator();
    const gain = ctxAudio.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.16);

    subOsc.type = 'triangle';
    subOsc.frequency.setValueAtTime(180, now);
    subOsc.frequency.exponentialRampToValueAtTime(460, now + 0.16);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.55, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(gain);
    subOsc.connect(gain);
    gain.connect(ctxAudio.destination);

    osc.start(now);
    subOsc.start(now);
    osc.stop(now + 0.23);
    subOsc.stop(now + 0.23);
  });
}

function playSlideSound() {
  runWithUnlockedAudio((ctxAudio) => {
    const now = ctxAudio.currentTime;

    const osc = ctxAudio.createOscillator();
    const punchOsc = ctxAudio.createOscillator();
    const gain = ctxAudio.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(460, now);
    osc.frequency.exponentialRampToValueAtTime(115, now + 0.19);

    punchOsc.type = 'square';
    punchOsc.frequency.setValueAtTime(220, now);
    punchOsc.frequency.exponentialRampToValueAtTime(85, now + 0.15);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.52, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);

    osc.connect(gain);
    punchOsc.connect(gain);
    gain.connect(ctxAudio.destination);

    osc.start(now);
    punchOsc.start(now);
    osc.stop(now + 0.22);
    punchOsc.stop(now + 0.16);
  });
}

function playLevelCompleteSound() {
  if (playOutcomeSfx('levelComplete')) return;
  runWithUnlockedAudio((ctxAudio) => {
    const now = ctxAudio.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const osc = ctxAudio.createOscillator();
      const gain = ctxAudio.createGain();
      const startT = now + idx * 0.09;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, startT);
      gain.gain.setValueAtTime(0.001, startT);
      gain.gain.linearRampToValueAtTime(0.28, startT + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, startT + 0.22);
      osc.connect(gain);
      gain.connect(ctxAudio.destination);
      osc.start(startT);
      osc.stop(startT + 0.23);
    });
  });
}

function playGameOverSound() {
  if (playOutcomeSfx('gameOver')) return;
  runWithUnlockedAudio((ctxAudio) => {
    const now = ctxAudio.currentTime;
    const notes = [349.23, 311.13, 277.18, 220.0];
    notes.forEach((freq, idx) => {
      const osc = ctxAudio.createOscillator();
      const gain = ctxAudio.createGain();
      const startT = now + idx * 0.11;
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, startT);
      gain.gain.setValueAtTime(0.001, startT);
      gain.gain.linearRampToValueAtTime(0.26, startT + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, startT + 0.24);
      osc.connect(gain);
      gain.connect(ctxAudio.destination);
      osc.start(startT);
      osc.stop(startT + 0.25);
    });
  });
}

function playCustomObstacleSfx(sfxKey) {
  const entry = obstacleSfxCache[sfxKey];
  if (!entry || !entry.valid) return;

  try {
    const sfxInstance = entry.audio.cloneNode();
    sfxInstance.volume = 0.95;
    const playPromise = sfxInstance.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
  } catch (_) {}
}

function playObstacleSpawnSound(key) {
  if (key === 'Guard mama') {
    playCustomObstacleSfx('guard');
  } else if (key === 'Boro vai' || key === 'Changaw Boro vai') {
    playCustomObstacleSfx('boroVai');
  } else if (key === 'Girls') {
    playCustomObstacleSfx('girls');
  } else if (key === 'Dogs') {
    playCustomObstacleSfx('dogs');
  } else if (key === 'Professor') {
    playCustomObstacleSfx('professor');
  } else if (key === 'Band Singer' || key === 'Singer') {
    playCustomObstacleSfx('singer');
  } else if (key === 'Playboy') {
    playCustomObstacleSfx('playboy');
  }
}

// Custom Background Audio Song ONLY for Home Screen
function startMenuMusic() {
  if (!menuBgmAudio) return;
  if (!menuBgmAudio.getAttribute('src') && MENU_BGM_SRC) {
    menuBgmAudio.src = MENU_BGM_SRC;
  }
  menuBgmAudio.loop = true;
  menuBgmAudio.volume = 0.65;
  const playPromise = menuBgmAudio.play();
  if (playPromise && typeof playPromise.then === 'function') {
    playPromise.catch(() => {});
  }
}

function stopMenuMusic() {
  if (!menuBgmAudio) return;
  menuBgmAudio.pause();
}

function syncMusicForScreen(targetScreen) {
  if (targetScreen === homeScreen) {
    startMenuMusic();
  } else {
    stopMenuMusic();
  }
}

['pointerdown', 'touchstart', 'keydown'].forEach((evtName) => {
  window.addEventListener(
    evtName,
    () => {
      if (homeScreen.classList.contains('active')) {
        startMenuMusic();
      }
    },
    { passive: true }
  );
});

if (storyAudio) {
  storyAudio.addEventListener('error', () => {
    hasExternalAudio = false;
  });
}

function updateMuteButtonUI() {
  if (!muteToggleBtn) return;
  if (isMuted) {
    iconSoundOn.classList.add('hidden');
    iconSoundOff.classList.remove('hidden');
    muteToggleBtn.classList.add('muted-state');
    if (centerIconSoundOn && centerIconSoundOff) {
      centerIconSoundOn.classList.add('hidden');
      centerIconSoundOff.classList.remove('hidden');
    }
  } else {
    iconSoundOn.classList.remove('hidden');
    iconSoundOff.classList.add('hidden');
    muteToggleBtn.classList.remove('muted-state');
    if (centerIconSoundOn && centerIconSoundOff) {
      centerIconSoundOn.classList.remove('hidden');
      centerIconSoundOff.classList.add('hidden');
    }
  }
}

function dismissCenterTrigger() {
  if (centerStoryTrigger) {
    centerStoryTrigger.classList.add('dismissed');
  }
}

function revealCenterTrigger() {
  if (centerStoryTrigger) {
    centerStoryTrigger.classList.remove('dismissed');
  }
}

function startStoryFromCenterButton() {
  ensureAudioContext();
  if (storyTransitionTimer) {
    clearTimeout(storyTransitionTimer);
    storyTransitionTimer = null;
  }

  isMuted = false;
  dismissCenterTrigger();

  if (!storyVideo.getAttribute('src')) {
    storyVideo.src = STORY_VIDEO_SRC;
  }
  if (storyVideo.ended || storyVideo.currentTime >= storyVideo.duration - 0.1) {
    storyVideo.currentTime = 0;
  }
  storyVideo.muted = false;
  storyVideo.volume = 1.0;

  if (storyAudio && hasExternalAudio) {
    if (!storyAudio.getAttribute('src')) {
      storyAudio.src = STORY_AUDIO_SRC;
    }
    storyAudio.muted = false;
    storyAudio.volume = 1.0;
    storyAudio.currentTime = storyVideo.currentTime;
  }

  const vidPlay = storyVideo.play();
  if (vidPlay && typeof vidPlay.then === 'function') {
    vidPlay.catch(() => {});
  }

  if (storyAudio && hasExternalAudio) {
    const audPlay = storyAudio.play();
    if (audPlay && typeof audPlay.then === 'function') {
      audPlay.catch(() => {});
    }
  }

  updateMuteButtonUI();
}

function applyMuteState() {
  storyVideo.muted = isMuted;
  storyVideo.volume = isMuted ? 0 : 1.0;

  if (!isMuted && storyScreen.classList.contains('active')) {
    if (storyVideo.paused) {
      storyVideo.play().catch(() => {});
    }
    if (storyAudio && hasExternalAudio) {
      storyAudio.muted = false;
      storyAudio.volume = 1.0;
      if (Math.abs(storyAudio.currentTime - storyVideo.currentTime) > 0.25) {
        storyAudio.currentTime = storyVideo.currentTime;
      }
      storyAudio.play().catch(() => {});
    }
  } else if (isMuted && storyAudio && hasExternalAudio) {
    storyAudio.muted = true;
    storyAudio.pause();
  }

  updateMuteButtonUI();
}

function toggleStoryMute() {
  isMuted = !isMuted;
  applyMuteState();
}

// Keep external story audio strictly locked to video playback time
storyVideo.addEventListener('timeupdate', () => {
  if (!storyAudio || !hasExternalAudio || isMuted || storyVideo.paused) return;
  if (storyAudio.paused && storyAudio.readyState >= 2) {
    storyAudio.currentTime = storyVideo.currentTime;
    storyAudio.play().catch(() => {});
    return;
  }
  const drift = Math.abs(storyAudio.currentTime - storyVideo.currentTime);
  if (drift > 0.35) {
    storyAudio.currentTime = storyVideo.currentTime;
  }
});

storyVideo.addEventListener('waiting', () => {
  if (storyAudio && !storyAudio.paused) {
    storyAudio.pause();
  }
});

storyVideo.addEventListener('playing', () => {
  dismissCenterTrigger();
  if (storyAudio && hasExternalAudio && !isMuted && storyAudio.paused) {
    storyAudio.currentTime = storyVideo.currentTime;
    storyAudio.play().catch(() => {});
  }
});

if (centerStorySoundBtn) {
  centerStorySoundBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    startStoryFromCenterButton();
  });
}

if (muteToggleBtn) {
  let muteTouchHandled = false;
  muteToggleBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    muteTouchHandled = true;
    toggleStoryMute();
    setTimeout(() => {
      muteTouchHandled = false;
    }, 250);
  });

  muteToggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (muteTouchHandled) return;
    toggleStoryMute();
  });
}

function showScreen(targetScreen, instant = false) {
  syncMusicForScreen(targetScreen);

  if (screenTransitionTimer) {
    clearTimeout(screenTransitionTimer);
    screenTransitionTimer = null;
  }

  const currentActive = allScreens.find(
    (sc) => sc.classList.contains('active') && sc !== targetScreen
  );

  allScreens.forEach((sc) => {
    if (sc !== currentActive && sc !== targetScreen) {
      sc.classList.remove('active', 'fading-out');
    }
  });

  if (currentActive) {
    currentActive.classList.remove('active');
    if (instant) {
      currentActive.classList.remove('fading-out');
    } else {
      currentActive.classList.add('fading-out');
      screenTransitionTimer = setTimeout(() => {
        currentActive.classList.remove('fading-out');
      }, 650);
    }
  }

  targetScreen.classList.remove('fading-out');
  targetScreen.classList.add('active');
}

function stopStoryMedia() {
  if (storyTransitionTimer) {
    clearTimeout(storyTransitionTimer);
    storyTransitionTimer = null;
  }
  storyVideo.pause();
  if (storyAudio) {
    storyAudio.pause();
    storyAudio.currentTime = 0;
  }
}

function transitionToNoteScreen() {
  stopStoryMedia();
  markStoryWatched();

  if (noteRevealTimer) {
    clearTimeout(noteRevealTimer);
    noteRevealTimer = null;
  }

  storyNoteText.classList.remove('reveal');
  storyOkBtn.classList.remove('reveal');
  showScreen(storyNoteScreen);

  noteRevealTimer = setTimeout(() => {
    storyNoteText.classList.add('reveal');
    storyOkBtn.classList.add('reveal');
  }, 160);
}

storyOkBtn.addEventListener('click', () => {
  if (noteRevealTimer) {
    clearTimeout(noteRevealTimer);
    noteRevealTimer = null;
  }
  storyNoteText.classList.remove('reveal');
  storyOkBtn.classList.remove('reveal');
  showScreen(homeScreen);
});

function startStoryVideo() {
  showScreen(storyScreen, true);
  revealCenterTrigger();

  if (hasWatchedStory) {
    skipStoryBtn.classList.add('visible');
  } else {
    skipStoryBtn.classList.remove('visible');
  }

  isMuted = false;
  updateMuteButtonUI();

  if (!storyVideo.getAttribute('src')) {
    storyVideo.src = STORY_VIDEO_SRC;
  }
  storyVideo.playbackRate = 1.0;
  storyVideo.defaultPlaybackRate = 1.0;
  storyVideo.currentTime = 0;
  storyVideo.muted = false;
  storyVideo.volume = 1.0;

  if (storyAudio && hasExternalAudio) {
    if (!storyAudio.getAttribute('src')) {
      storyAudio.src = STORY_AUDIO_SRC;
    }
    storyAudio.playbackRate = 1.0;
    storyAudio.currentTime = 0;
    storyAudio.muted = false;
    storyAudio.volume = 1.0;
  }

  const playVideo = storyVideo.play();
  if (playVideo && typeof playVideo.then === 'function') {
    playVideo
      .then(() => {
        dismissCenterTrigger();
        if (storyAudio && hasExternalAudio && !isMuted) {
          storyAudio.currentTime = storyVideo.currentTime;
          storyAudio.play().catch(() => {});
        }
      })
      .catch(() => {
        revealCenterTrigger();
      });
  }
}

storyVideo.addEventListener('ended', () => {
  transitionToNoteScreen();
});

storyVideo.addEventListener('error', () => {
  revealCenterTrigger();
});

skipStoryBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!hasWatchedStory) return;
  transitionToNoteScreen();
});

// 1. Splash Logo Sequence: fade in -> stay -> fade out -> Story Video
function runSplashSequence() {
  showScreen(splashScreen, true);
  requestAnimationFrame(() => {
    setTimeout(() => splashLogo.classList.add('show'), 60);
  });

  setTimeout(() => {
    splashLogo.classList.remove('show');
    splashLogo.classList.add('hide');
  }, 2100);

  setTimeout(() => {
    startStoryVideo();
  }, 2950);
}

// 2. Render 10 Interactive Campus Map Pins with Active Lighting & Auto Camera Focus
function clearLevelSerialTimers() {
  levelSerialTimers.forEach((t) => clearTimeout(t));
  levelSerialTimers = [];
}

function focusMapOnLevel(lvl, smooth = true) {
  if (!mapViewport) return;
  const targetCfg = getLevelConfig(lvl);
  requestAnimationFrame(() => {
    const totalScrollW = mapViewport.scrollWidth;
    const viewW = mapViewport.clientWidth;
    if (totalScrollW <= viewW) return;

    const pinPixelX = (targetCfg.mapX / 100) * totalScrollW;
    const desiredScrollLeft = Math.max(
      0,
      Math.min(totalScrollW - viewW, pinPixelX - viewW / 2)
    );

    if (smooth && typeof mapViewport.scrollTo === 'function') {
      mapViewport.scrollTo({ left: desiredScrollLeft, behavior: 'smooth' });
    } else {
      mapViewport.scrollLeft = desiredScrollLeft;
    }
  });
}

function renderLevels(animateSerial = false, targetFocusLvl = focusedLevelOnMap) {
  clearLevelSerialTimers();
  if (!mapPinsLayer) return;
  mapPinsLayer.innerHTML = '';
  const pins = [];
  const routePoints = [];

  const activeFocusLvl = Math.max(1, Math.min(unlockedLevel, targetFocusLvl || unlockedLevel));
  focusedLevelOnMap = activeFocusLvl;

  for (const cfg of LEVELS_CONFIG) {
    const lvl = cfg.level;
    const isUnlocked = lvl <= unlockedLevel;
    const isCompleted = completedLevels.includes(lvl);
    const isCurrentFocus = lvl === activeFocusLvl;
    const duration = getLevelDuration(lvl);

    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className =
      'map-pin ' +
      (isUnlocked ? 'unlocked' : 'locked') +
      (isCompleted ? ' completed' : '') +
      (isCurrentFocus ? ' current-level' : '');
    pin.disabled = !isUnlocked;
    pin.style.left = `${cfg.mapX}%`;
    pin.style.top = `${cfg.mapY}%`;

    routePoints.push(`${cfg.mapX * 10},${cfg.mapY * 3}`);

    const numContent = isUnlocked ? `${lvl}` : '&#128274;';

    pin.innerHTML = `
      <span class="pin-bubble">
        <span class="pin-num">${numContent}</span>
        <span>${cfg.name}</span>
      </span>
      <span class="pin-pointer"></span>
      <span class="pin-dot"></span>
    `;

    pin.title = isUnlocked
      ? `Level ${lvl}: ${cfg.name} (${duration}s)`
      : `Locked - Clear Level ${lvl - 1} first`;

    if (isUnlocked) {
      pin.addEventListener('click', () => startLevel(lvl));
    }

    mapPinsLayer.appendChild(pin);
    pins.push(pin);
  }

  // Draw dashed path connecting buildings
  if (mapRouteSvg && routePoints.length > 1) {
    mapRouteSvg.innerHTML = `
      <polyline
        points="${routePoints.join(' ')}"
        fill="none"
        stroke="rgba(255, 255, 255, 0.85)"
        stroke-width="3"
        stroke-dasharray="8 6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    `;
  }

  // Automatically scroll & center camera toward the active level pin
  focusMapOnLevel(activeFocusLvl, true);

  if (animateSerial) {
    pins.forEach((pin, idx) => {
      const timer = setTimeout(() => {
        pin.classList.add('serial-show');
      }, 90 + idx * 90);
      levelSerialTimers.push(timer);
    });
  } else {
    pins.forEach((pin) => pin.classList.add('serial-show'));
  }
}

// Credits Serial Reveal Sequence
function clearCreditsTimers() {
  creditsTimers.forEach((t) => clearTimeout(t));
  creditsTimers = [];
}

function playCreditsSerial() {
  clearCreditsTimers();
  creditItems.forEach((item) => item.classList.remove('shown'));
  showScreen(creditsScreen);

  creditItems.forEach((item, idx) => {
    const timer = setTimeout(() => {
      item.classList.add('shown');
    }, 240 + idx * 520);
    creditsTimers.push(timer);
  });
}

// Game Finale Screen Sequence
function clearFinaleTimers() {
  finaleTimers.forEach((t) => clearTimeout(t));
  finaleTimers = [];
}

function showGameFinale() {
  clearFinaleTimers();
  finaleLine1.classList.remove('show');
  finaleLine2.classList.remove('show');
  finaleHomeBtn.classList.remove('show');
  showScreen(gameFinaleScreen);

  finaleTimers.push(setTimeout(() => {
    finaleLine1.classList.add('show');
  }, 250));

  finaleTimers.push(setTimeout(() => {
    finaleLine2.classList.add('show');
  }, 1150));

  finaleTimers.push(setTimeout(() => {
    finaleHomeBtn.classList.add('show');
  }, 2050));
}

finaleHomeBtn.addEventListener('click', () => {
  clearFinaleTimers();
  showScreen(homeScreen);
});

// Home Screen Buttons
document.getElementById('startBtn').addEventListener('click', () => {
  ensureAudioContext();
  focusedLevelOnMap = unlockedLevel;
  showScreen(levelScreen);
  renderLevels(true, focusedLevelOnMap);
});

document.getElementById('creditsBtn').addEventListener('click', () => {
  ensureAudioContext();
  playCreditsSerial();
});

document.getElementById('backFromCreditsBtn').addEventListener('click', () => {
  clearCreditsTimers();
  showScreen(homeScreen);
});

document.getElementById('quitBtn').addEventListener('click', () => {
  stopGameplay();
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
    window.Capacitor.Plugins.App.exitApp();
  } else {
    try { window.close(); } catch (_) {}
    showScreen(quitScreen);
  }
});

document.getElementById('reopenBtn').addEventListener('click', () => {
  showScreen(homeScreen);
});

document.getElementById('backToHomeBtn').addEventListener('click', () => {
  clearLevelSerialTimers();
  showScreen(homeScreen);
});

document.getElementById('hudBackBtn').addEventListener('click', () => {
  stopGameplay();
  focusedLevelOnMap = currentLevel;
  showScreen(levelScreen);
  renderLevels(true, focusedLevelOnMap);
});

// 3. Gameplay Canvas Engine
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const stageWrap = canvas.parentElement;

let width = 0;
let height = 0;
let worldWidth = 0;
let worldHeight = 0;
let groundY = 0;

function resizeCanvas() {
  const rect = stageWrap.getBoundingClientRect();
  const w = Math.floor(rect.width || stageWrap.clientWidth || 360);
  const h = Math.floor(rect.height || stageWrap.clientHeight || 520);
  if (w <= 0 || h <= 0) return;

  canvas.width = w;
  canvas.height = h;
  width = w;
  height = h;
  worldWidth = width / WORLD_SCALE;
  worldHeight = height / WORLD_SCALE;
  groundY = Math.floor(worldHeight * 0.66);
}
window.addEventListener('resize', resizeCanvas);

let currentLevel = 1;
let remainingSeconds = BASE_SECONDS;
let lastTimestamp = 0;
let rafId = null;
let playing = false;
let speed = 3.8;
let frame = 0;
let runDistance = 0; // Tracks ground distance covered for realistic stride sync
let obstacles = [];
let spawnTimer = 100;

const player = {
  x: 46,
  y: 0,
  w: 38,
  h: 56,
  normalH: 56,
  duckH: 30,
  vy: 0,
  gravity: 0.56,
  jumpForce: -12.6,
  grounded: true,
  ducking: false,
  slideProgress: 0,
  scaleX: 1,
  scaleY: 1
};

function clearTutorialOverlay() {
  isTutorialOpen = false;
  if (tutorialShowTimer) {
    clearTimeout(tutorialShowTimer);
    tutorialShowTimer = null;
  }
  if (tutorialOverlay) {
    tutorialOverlay.classList.remove('active');
  }
}

function clearCountdown() {
  isCountingDown = false;
  countdownTimers.forEach((t) => clearTimeout(t));
  countdownTimers = [];
  if (countdownOverlay) {
    countdownOverlay.classList.remove('active');
  }
  if (countdownNumberEl) {
    countdownNumberEl.classList.remove('pop');
  }
}

function stopGameplay() {
  playing = false;
  clearTutorialOverlay();
  clearCountdown();
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function renderIdleLevelPreview() {
  resizeCanvas();
  ctx.save();
  ctx.scale(WORLD_SCALE, WORLD_SCALE);
  drawLevelBackground();
  drawMotionGroundAndAccents();
  drawHero();
  ctx.restore();
}

function openFirstTimeTutorial() {
  clearTutorialOverlay();
  isTutorialOpen = true;
  renderIdleLevelPreview();

  tutorialShowTimer = setTimeout(() => {
    if (!isTutorialOpen) return;
    if (tutorialOverlay) {
      tutorialOverlay.classList.add('active');
    }
  }, 80);
}

function closeTutorialAndStartCountdown() {
  if (!isTutorialOpen) return;
  markTutorialSeen();
  ensureAudioContext();
  isTutorialOpen = false;

  if (tutorialOverlay) {
    tutorialOverlay.classList.remove('active');
  }

  setTimeout(() => {
    beginLevelCountdown();
  }, 260);
}

if (tutorialOkBtn) {
  tutorialOkBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeTutorialAndStartCountdown();
  });
}

function beginLevelCountdown() {
  clearCountdown();
  isCountingDown = true;
  renderIdleLevelPreview();

  countdownOverlay.classList.add('active');
  const steps = ['3', '2', '1'];

  const showStep = (label) => {
    renderIdleLevelPreview();
    countdownNumberEl.classList.remove('pop');
    countdownNumberEl.textContent = label;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        countdownNumberEl.classList.add('pop');
      });
    });
    playCountdownBeep(false);
  };

  showStep(steps[0]);

  countdownTimers.push(
    setTimeout(() => {
      if (!isCountingDown) return;
      showStep(steps[1]);
    }, 750)
  );

  countdownTimers.push(
    setTimeout(() => {
      if (!isCountingDown) return;
      showStep(steps[2]);
    }, 1500)
  );

  countdownTimers.push(
    setTimeout(() => {
      if (!isCountingDown) return;
      clearCountdown();
      playing = true;
      lastTimestamp = performance.now();
      rafId = requestAnimationFrame(gameLoop);
    }, 2250)
  );
}

function startLevel(lvl) {
  if (lvl > unlockedLevel) return;
  stopGameplay();
  ensureAudioContext();
  currentLevel = lvl;
  focusedLevelOnMap = lvl;
  const cfg = getLevelConfig(lvl);
  remainingSeconds = getLevelDuration(lvl);
  speed = 3.8 + (lvl - 1) * 0.22;
  frame = 0;
  runDistance = 0;
  obstacles = [];
  spawnTimer = 98;

  hudLevelLabelEl.textContent = `LEVEL ${currentLevel}`;
  hudLevelEl.textContent = cfg.name;
  hudTimerEl.textContent = `${Math.ceil(remainingSeconds)}s`;

  levelCompleteModal.classList.remove('active');
  gameOverModal.classList.remove('active');

  showScreen(gameScreen);
  resizeCanvas();

  player.h = player.normalH;
  player.y = groundY - player.h;
  player.vy = 0;
  player.grounded = true;
  player.ducking = false;
  player.slideProgress = 0;
  player.scaleX = 1;
  player.scaleY = 1;

  if (!hasSeenControlsTutorial) {
    openFirstTimeTutorial();
  } else {
    beginLevelCountdown();
  }
}

const jumpBtn = document.getElementById('jumpBtn');
const duckBtn = document.getElementById('duckBtn');
const leftTouchZone = document.getElementById('leftTouchZone');
const rightTouchZone = document.getElementById('rightTouchZone');

function jump() {
  if (!playing || isCountingDown || isTutorialOpen) return;
  if (player.grounded) {
    player.ducking = false;
    player.slideProgress = 0;
    player.h = player.normalH;
    player.vy = player.jumpForce;
    player.grounded = false;
    player.scaleX = 0.88;
    player.scaleY = 1.14;
    if (duckBtn) duckBtn.classList.remove('active-press');
    playJumpSound();
  }
}

function setDuck(active) {
  if (!playing || isCountingDown || isTutorialOpen) return;
  if (active && player.grounded) {
    if (!player.ducking) {
      playSlideSound();
      player.scaleX = 1.15;
      player.scaleY = 0.82;
    }
    player.ducking = true;
    if (duckBtn) duckBtn.classList.add('active-press');
    player.h = player.duckH;
    player.y = groundY - player.h;
  } else if (!active) {
    player.ducking = false;
    if (duckBtn) duckBtn.classList.remove('active-press');
    player.h = player.normalH;
    if (player.grounded) {
      player.y = groundY - player.h;
      player.scaleX = 0.94;
      player.scaleY = 1.06;
    }
  }
}

// Right side (JUMP button + entire right half of screen)
function bindJumpControl(el) {
  if (!el) return;
  el.addEventListener('touchstart', (e) => {
    e.preventDefault();
    ensureAudioContext();
    if (jumpBtn) jumpBtn.classList.add('active-press');
    jump();
  }, { passive: false });

  el.addEventListener('touchend', (e) => {
    e.preventDefault();
    if (jumpBtn) jumpBtn.classList.remove('active-press');
  }, { passive: false });

  el.addEventListener('touchcancel', () => {
    if (jumpBtn) jumpBtn.classList.remove('active-press');
  });

  el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    ensureAudioContext();
    if (jumpBtn) jumpBtn.classList.add('active-press');
    jump();
  });

  el.addEventListener('mouseup', () => {
    if (jumpBtn) jumpBtn.classList.remove('active-press');
  });

  el.addEventListener('mouseleave', () => {
    if (jumpBtn) jumpBtn.classList.remove('active-press');
  });
}

// Left side (SLIDE button + entire left half of screen)
function bindSlideControl(el) {
  if (!el) return;
  el.addEventListener('touchstart', (e) => {
    e.preventDefault();
    ensureAudioContext();
    setDuck(true);
  }, { passive: false });

  el.addEventListener('touchend', (e) => {
    e.preventDefault();
    setDuck(false);
  }, { passive: false });

  el.addEventListener('touchcancel', () => {
    setDuck(false);
  });

  el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    ensureAudioContext();
    setDuck(true);
  });

  el.addEventListener('mouseup', () => setDuck(false));
  el.addEventListener('mouseleave', () => setDuck(false));
}

bindJumpControl(jumpBtn);
bindJumpControl(rightTouchZone);
bindSlideControl(duckBtn);
bindSlideControl(leftTouchZone);

// Computer Controls: A = SLIDE, D = JUMP (plus Enter/Space to close tutorial)
window.addEventListener('keydown', (e) => {
  if (isTutorialOpen) {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      closeTutorialAndStartCountdown();
    }
    return;
  }

  if (!playing || isCountingDown) return;

  if (e.code === 'KeyD' || e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
    if (jumpBtn) jumpBtn.classList.add('active-press');
    jump();
  }
  if (e.code === 'KeyA' || e.code === 'ArrowDown' || e.code === 'KeyS') {
    setDuck(true);
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyD' || e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
    if (jumpBtn) jumpBtn.classList.remove('active-press');
  }
  if (e.code === 'KeyA' || e.code === 'ArrowDown' || e.code === 'KeyS') {
    setDuck(false);
  }
});

function createObstacleFromKey(key) {
  const spawnX = worldWidth + 24;
  switch (key) {
    case 'Guard mama':
      return {
        kind: 'guard',
        label: 'Guard mama',
        reason: 'Stopped by Guard mama: ID card koi??',
        x: spawnX,
        y: groundY - 64,
        w: 38,
        h: 64
      };
    case 'Student Counselor':
      return {
        kind: 'counselor',
        label: 'Student Counselor',
        reason: 'Stopped by the Student Counselor for a quick counseling session!',
        x: spawnX,
        y: groundY - 64,
        w: 38,
        h: 64
      };
    case 'Pharmacist':
      return {
        kind: 'pharmacist',
        label: 'Pharmacist',
        reason: 'Stopped by a Pharmacist for a quick checkup!',
        x: spawnX,
        y: groundY - 64,
        w: 38,
        h: 64
      };
    case 'Announcement':
      return {
        kind: 'slide_box',
        label: 'Announcement',
        accent: '#ef4444',
        reason: 'Hit by Announcement! Hold SLIDE (A) to pass under.',
        x: spawnX,
        y: groundY - 62,
        w: 118,
        h: 26
      };
    case 'CT exam':
      return {
        kind: 'exam',
        label: 'CT exam',
        reason: 'Caught by surprise CT exam!',
        x: spawnX,
        y: groundY - 48,
        w: 40,
        h: 48
      };
    case 'Professor':
      return {
        kind: 'professor',
        label: 'Professor',
        reason: 'Stopped by the Professor!',
        x: spawnX,
        y: groundY - 66,
        w: 38,
        h: 66
      };
    case 'Assignment':
      return {
        kind: 'slide_box',
        label: 'Assignment',
        accent: '#f59e0b',
        reason: 'Hit by Assignment! Hold SLIDE (A) to pass under.',
        x: spawnX,
        y: groundY - 62,
        w: 102,
        h: 26
      };
    case 'Girls':
      if (getLevelConfig(currentLevel).name === 'Food Court') {
        return {
          kind: 'girls_high_jump',
          label: 'Girls',
          reason: 'Hit by jumping Girls! Hold SLIDE (A) to pass under.',
          x: spawnX,
          y: groundY - 76,
          w: 42,
          h: 34,
          hopPhase: Math.random() * Math.PI * 2
        };
      }
      return {
        kind: 'girl',
        label: 'Girls',
        reason: 'Distracted by Girls!',
        x: spawnX,
        y: groundY - 58,
        w: 38,
        h: 58
      };
    case 'Best friend':
      return {
        kind: 'bff',
        label: 'Best friend',
        reason: 'Trapped in a long Best friend chat!',
        x: spawnX,
        y: groundY - 56,
        w: 38,
        h: 56
      };
    case 'Project':
      return {
        kind: 'slide_box',
        label: 'Project',
        accent: '#06b6d4',
        reason: 'Hit by a big Project box! Hold SLIDE (A) to pass under.',
        x: spawnX,
        y: groundY - 62,
        w: 114,
        h: 28
      };
    case 'Cultural Club':
      return {
        kind: 'stage',
        label: 'Cultural Club',
        reason: 'Pulled onto the Cultural Club stage!',
        x: spawnX,
        y: groundY - 48,
        w: 56,
        h: 48
      };
    case 'Dancers':
      return {
        kind: 'dancers_high_jump',
        label: 'Dancers',
        reason: 'Hit by jumping Dancers! Hold SLIDE (A) to cross under.',
        x: spawnX,
        y: groundY - 76,
        w: 58,
        h: 34,
        hopPhase: Math.random() * Math.PI * 2
      };
    case 'Band Singer':
      return {
        kind: 'singer_jump',
        label: 'Band Singer',
        reason: 'Hit by jumping Band Singer! Hold SLIDE (A) to go under.',
        x: spawnX,
        y: groundY - 64,
        w: 38,
        h: 30,
        hopPhase: Math.random() * Math.PI * 2
      };
    case 'Juice':
      return {
        kind: 'juice',
        label: 'Juice',
        reason: 'Spilled Juice on your way!',
        x: spawnX,
        y: groundY - 44,
        w: 34,
        h: 44
      };
    case 'Ice-cream':
      return {
        kind: 'icecream',
        label: 'Ice-cream',
        reason: 'Stopped for Ice-cream!',
        x: spawnX,
        y: groundY - 46,
        w: 34,
        h: 46
      };
    case 'Khichuri-dim':
      return {
        kind: 'food',
        label: 'Khichuri-dim',
        reason: 'Could not resist Khichuri-dim!',
        x: spawnX,
        y: groundY - 42,
        w: 44,
        h: 42
      };
    case 'Cricketer':
      return {
        kind: 'cricketer',
        label: 'Cricketer',
        reason: 'Hit by a stray cricket shot!',
        x: spawnX,
        y: groundY - 60,
        w: 38,
        h: 60
      };
    case 'Footballer':
      return {
        kind: 'footballer_ball',
        label: 'Footballer',
        reason: 'Hit by a fast ball! Hold SLIDE (A) to pass under.',
        x: spawnX,
        y: groundY - 60,
        w: 42,
        h: 60
      };
    case 'Captain':
      return {
        kind: 'fat_captain',
        label: 'Captain',
        reason: 'Blocked by the heavy Captain on the field!',
        x: spawnX,
        y: groundY - 62,
        w: 54,
        h: 62
      };
    case 'dudhvaat':
      return {
        kind: 'dudhvaat_rush',
        label: 'dudhvaat',
        reason: 'Rushed by dudhvaat! JUMP (D) to cross it.',
        x: spawnX,
        y: groundY - 52,
        w: 40,
        h: 52,
        rushSpeed: 1.15
      };
    case 'Engineer':
      return {
        kind: 'engineer',
        label: 'Engineer',
        reason: 'Stopped by an Engineer!',
        x: spawnX,
        y: groundY - 62,
        w: 38,
        h: 62
      };
    case 'Changaw Boro vai':
      return {
        kind: 'borovai',
        label: 'Changaw Boro vai',
        reason: 'Caught by Changaw Boro vai!',
        x: spawnX,
        y: groundY - 64,
        w: 40,
        h: 64
      };
    case 'Exams':
      return {
        kind: 'slide_box',
        label: 'Exams',
        accent: '#e11d48',
        reason: 'Hit by long Exams box! Hold SLIDE (A) to cross.',
        x: spawnX,
        y: groundY - 62,
        w: 144,
        h: 26
      };
    case 'Boro vai':
      return {
        kind: 'borovai',
        label: 'Boro vai',
        reason: 'Stopped by Boro vai!',
        x: spawnX,
        y: groundY - 64,
        w: 38,
        h: 64
      };
    case 'Hall Officers':
      return {
        kind: 'officers_high_jump',
        label: 'Hall Officers',
        reason: 'Hit by jumping Hall Officers! Hold SLIDE (A) to pass under.',
        x: spawnX,
        y: groundY - 76,
        w: 44,
        h: 34,
        hopPhase: Math.random() * Math.PI * 2
      };
    case 'Complain':
      return {
        kind: 'slide_box',
        label: 'Complain',
        accent: '#dc2626',
        reason: 'Hit by Complain box! Hold SLIDE (A) to pass under.',
        x: spawnX,
        y: groundY - 62,
        w: 104,
        h: 26
      };
    case 'Guitarist':
      return {
        kind: 'guitarist_music',
        label: 'Guitarist',
        reason: 'Blocked by Guitarist & music waves!',
        x: spawnX,
        y: groundY - 60,
        w: 40,
        h: 60
      };
    case 'Singer':
      return {
        kind: 'handsome_singer',
        label: 'Singer',
        reason: 'Stopped by the Singer!',
        x: spawnX,
        y: groundY - 60,
        w: 38,
        h: 60
      };
    case 'Playboy':
      return {
        kind: 'playboy',
        label: 'Playboy',
        reason: 'Bumped into a Playboy!',
        x: spawnX,
        y: groundY - 58,
        w: 36,
        h: 58
      };
    case 'Bashh':
      return {
        kind: 'slide_box',
        label: 'Bashh',
        accent: '#b45309',
        reason: 'Got Bashh! Hold SLIDE (A) to cross under the long box.',
        x: spawnX,
        y: groundY - 62,
        w: 142,
        h: 26
      };
    case 'Boro Apu':
      return {
        kind: 'boroapu_high_jump',
        label: 'Boro Apu',
        reason: 'Hit by jumping Boro Apu! Hold SLIDE (A) to go under.',
        x: spawnX,
        y: groundY - 76,
        w: 40,
        h: 34,
        hopPhase: Math.random() * Math.PI * 2
      };
    case 'Guard Khala':
      return {
        kind: 'khala',
        label: 'Guard Khala',
        reason: 'Stopped by Guard Khala!',
        x: spawnX,
        y: groundY - 60,
        w: 38,
        h: 60
      };
    case 'Dogs':
      return {
        kind: 'dog_run',
        label: 'Dogs',
        reason: 'Chased by running Dogs! JUMP (D) to cross.',
        x: spawnX,
        y: groundY - 38,
        w: 44,
        h: 38,
        rushSpeed: 1.2
      };
    case 'Couples':
    default:
      return {
        kind: 'couples',
        label: 'Couples',
        reason: 'Awkwardly passed Couples!',
        x: spawnX,
        y: groundY - 58,
        w: 44,
        h: 58
      };
  }
}

function spawnObstacle() {
  const cfg = getLevelConfig(currentLevel);
  const pool = cfg.obstacles;
  const chosenKey = pool[Math.floor(Math.random() * pool.length)];
  playObstacleSpawnSound(chosenKey);
  obstacles.push(createObstacleFromKey(chosenKey));
}

// =========================================================
// REALISTIC RUN CYCLE & SPRITE RESOLVER
// =========================================================
function getRunFrameIndex(totalFrames) {
  const cycleProgress = (runDistance % RUN_STRIDE_LENGTH) / RUN_STRIDE_LENGTH;
  return Math.floor(cycleProgress * totalFrames) % totalFrames;
}

function getSpriteSize(sprite) {
  return {
    w: sprite.naturalWidth || sprite.width || 38,
    h: sprite.naturalHeight || sprite.height || 56
  };
}

function getActiveHeroSprite() {
  const runs = heroSprites.runFrames;
  const hasRuns = runs.length > 0;

  // 1. Sliding state -> hero-slide.png (fallback: run frame with slight tilt)
  if (player.ducking && player.grounded) {
    if (heroSprites.slide) {
      return { img: heroSprites.slide, fallbackTilt: 0, isRunning: false };
    }
    if (hasRuns) {
      return { img: runs[0], fallbackTilt: -0.35, isRunning: false };
    }
    if (heroSprites.idle) {
      return { img: heroSprites.idle, fallbackTilt: -0.35, isRunning: false };
    }
    return null;
  }

  // 2. Jumping / Airborne state -> hero-jump.png (fallback: airborne stride frame #4)
  if (!player.grounded) {
    if (heroSprites.jump) {
      return { img: heroSprites.jump, fallbackTilt: 0, isRunning: false };
    }
    if (hasRuns) {
      const airIdx = runs.length >= 4 ? 3 : runs.length > 1 ? 1 : 0;
      return { img: runs[airIdx], fallbackTilt: player.vy < 0 ? -0.05 : 0.05, isRunning: false };
    }
    if (heroSprites.idle) {
      return { img: heroSprites.idle, fallbackTilt: 0, isRunning: false };
    }
    return null;
  }

  // 3. Standing / Countdown Idle state -> hero-idle.png (fallback: contact frame #1)
  if (!playing || isCountingDown || isTutorialOpen) {
    if (heroSprites.idle) {
      return { img: heroSprites.idle, fallbackTilt: 0, isRunning: false };
    }
    if (hasRuns) {
      return { img: runs[0], fallbackTilt: 0, isRunning: false };
    }
    return null;
  }

  // 4. Running state -> smoothly cycle through all 8 sliced frames
  if (hasRuns) {
    const frameIndex = getRunFrameIndex(runs.length);
    return { img: runs[frameIndex], fallbackTilt: 0, isRunning: true };
  }

  if (heroSprites.idle) {
    return { img: heroSprites.idle, fallbackTilt: 0, isRunning: true };
  }

  return null;
}

function drawHero() {
  const targetSlide = player.ducking && player.grounded ? 1 : 0;
  player.slideProgress += (targetSlide - player.slideProgress) * 0.28;
  const sp = player.slideProgress;

  const slideForward = sp * 10;
  const x = player.x + slideForward;

  // Natural stride phase synced with RUN_STRIDE_LENGTH
  const stridePhase = (runDistance / RUN_STRIDE_LENGTH) * Math.PI * 2;
  const sinC = Math.sin(stridePhase);
  const cosC = Math.cos(stridePhase);

  const isActivelyRunning = playing && !isCountingDown && !isTutorialOpen && player.grounded && !player.ducking;
  const strideBob = isActivelyRunning ? Math.abs(Math.sin(stridePhase)) * 1.8 : 0;

  // Dynamic ground shadow
  const heightAboveGround = Math.max(0, groundY - (player.y + player.h));
  const strideShadowPulse = isActivelyRunning ? 1 - Math.abs(sinC) * 0.12 : 1;
  const shadowScale = Math.max(0.5, (1 - heightAboveGround / 145) * strideShadowPulse);
  const shadowWidth = (player.w * (0.62 + sp * 0.24)) * shadowScale;

  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.ellipse(
    x + player.w * 0.52,
    groundY + 3,
    shadowWidth,
    4.5 * shadowScale,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();

  // Slide dust puffs
  if (sp > 0.25 && player.grounded && playing) {
    for (let d = 0; d < 4; d++) {
      const p = ((frame * speed * 0.045 + d * 0.25) % 1);
      const puffX = x - 6 - p * 34;
      const puffY = groundY - 2 - p * 11 * sp;
      const puffR = (1 - p) * 4.2 * sp;
      if (puffR > 0.4) {
        ctx.fillStyle = `rgba(130, 130, 124, ${(1 - p) * 0.42 * sp})`;
        ctx.beginPath();
        ctx.arc(puffX, puffY, puffR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Footstep-synced running dust puffs
  if (isActivelyRunning) {
    for (let d = 0; d < 3; d++) {
      const p = ((runDistance * 0.015 + d * 0.34) % 1);
      const puffX = x + 6 - p * 28;
      const puffY = groundY - 1.5 - p * 7.5;
      const puffR = (1 - p) * 3.5;
      if (puffR > 0.4) {
        ctx.fillStyle = `rgba(115, 115, 108, ${(1 - p) * 0.35})`;
        ctx.beginPath();
        ctx.arc(puffX, puffY, puffR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // =========================================================
  // RENDER AUTO-SLICED SPRITE SHEET OR PNG SPRITE
  // =========================================================
  const activeSprite = getActiveHeroSprite();
  if (activeSprite && activeSprite.img) {
    const img = activeSprite.img;
    const { w: natW, h: natH } = getSpriteSize(img);
    const isSliding = player.ducking && player.grounded;
    const targetH = isSliding ? player.duckH + 4 : player.normalH + 8;
    const aspect = natW / natH;
    const drawH = targetH;
    const drawW = Math.max(player.w, drawH * aspect);

    const feetX = x + player.w * 0.5;
    const feetY = player.y + player.h - strideBob * 0.45;

    const dynamicLean = activeSprite.isRunning
      ? Math.min(0.055, 0.018 + (speed - 3.8) * 0.01)
      : activeSprite.fallbackTilt;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(feetX, feetY);
    if (dynamicLean !== 0) {
      ctx.rotate(dynamicLean);
    }
    ctx.scale(player.scaleX, player.scaleY);
    ctx.drawImage(img, -drawW * 0.5, -drawH, drawW, drawH);
    ctx.restore();
    return;
  }

  // =========================================================
  // BACKUP PIXEL RENDER (IF NO SPRITE SHEET OR PNG FOUND)
  // =========================================================
  const runBob = isActivelyRunning ? Math.abs(sinC) * 3.4 : 0;
  const sprintLean =
    player.grounded && !player.ducking
      ? 0.1
      : player.vy < 0
      ? -0.06
      : 0.07;
  const slideLean = -0.14 * sp;
  const y = player.y - runBob;

  ctx.save();
  const pivotX = x + player.w * 0.5;
  const pivotY = y + player.h;
  ctx.translate(pivotX, pivotY);
  ctx.rotate(sprintLean * (1 - sp) + slideLean);
  ctx.scale(player.scaleX, player.scaleY);
  ctx.translate(-pivotX, -pivotY);

  if (sp > 0.12) {
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 1.8;

    ctx.fillStyle = '#e5e7eb';
    ctx.beginPath();
    ctx.roundRect(x - 10 * sp, y + 17, 22 + 8 * sp, 8.5, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(x + 12, y + 14, 15, 11, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(x + 6, y + 7, 33, 14, 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#111111';
    ctx.beginPath();
    ctx.roundRect(x - 3, y + 5, 12, 13, 4);
    ctx.fill();

    const headX = x + player.w + 4;
    const headY = y + 9;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(headX, headY, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#111111';
    ctx.fillRect(headX + 2.5, headY - 1, 2.5, 2.5);

    ctx.fillStyle = '#78350f';
    ctx.beginPath();
    ctx.arc(headX - 0.5, headY - 1.5, 7.6, Math.PI * 0.95, Math.PI * 2.05);
    ctx.fill();
    ctx.fillRect(headX + 1, headY - 4, 8, 2.5);

    ctx.restore();
    return;
  }

  const hipX = x + 18;
  const hipY = y + 36;
  const thighLen = 10.5;
  const shinLen = 9.5;

  const drawArticulatedLeg = (phaseAngle, pantColor, shoeColor) => {
    const thighAngle = Math.sin(phaseAngle) * 0.62;
    const kneeBend = Math.max(0.12, -Math.cos(phaseAngle) * 0.85 + 0.35);
    const kneeX = hipX + Math.sin(thighAngle) * thighLen;
    const kneeY = hipY + Math.cos(thighAngle) * thighLen;
    const footX = kneeX + Math.sin(thighAngle - kneeBend) * shinLen;
    const footY = kneeY + Math.cos(thighAngle - kneeBend) * shinLen;

    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 6.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.lineTo(kneeX, kneeY);
    ctx.lineTo(footX, footY);
    ctx.stroke();

    ctx.strokeStyle = pantColor;
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.lineTo(kneeX, kneeY);
    ctx.lineTo(footX, footY);
    ctx.stroke();

    ctx.fillStyle = shoeColor;
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(footX - 2, footY - 2.5, 9, 5, 2.5);
    ctx.fill();
    ctx.stroke();
  };

  const leftPhase = player.grounded ? stridePhase : 0.45;
  const rightPhase = player.grounded ? stridePhase + Math.PI : -0.55;

  drawArticulatedLeg(rightPhase, '#cbd5e1', '#94a3b8');

  ctx.fillStyle = '#111111';
  ctx.beginPath();
  ctx.roundRect(x - 6, y + 18, 11, 18, 4);
  ctx.fill();

  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 1.8;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(x + 3, y + 17, 31, 20, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#111111';
  ctx.fillRect(x + 8, y + 18, 4.5, 18);

  drawArticulatedLeg(leftPhase, '#f8fafc', '#dc2626');

  const shoulderX = x + 17;
  const shoulderY = y + 21;
  const armAngle = player.grounded ? -Math.sin(leftPhase) * 0.65 : -0.4;
  const elbowX = shoulderX + Math.sin(armAngle) * 8;
  const elbowY = shoulderY + Math.cos(armAngle) * 8;
  const handX = elbowX + Math.sin(armAngle + 0.75) * 7.5;
  const handY = elbowY + Math.cos(armAngle + 0.75) * 7.5;

  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(shoulderX, shoulderY);
  ctx.lineTo(elbowX, elbowY);
  ctx.lineTo(handX, handY);
  ctx.stroke();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(shoulderX, shoulderY);
  ctx.lineTo(elbowX, elbowY);
  ctx.lineTo(handX, handY);
  ctx.stroke();

  const headY = y + 10.5 - cosC * 0.9;
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 1.8;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x + 19, headY, 10.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#111111';
  ctx.fillRect(x + 23, headY - 1, 3.5, 3.5);

  ctx.fillStyle = '#78350f';
  ctx.beginPath();
  ctx.arc(x + 19, headY - 2, 10.5, Math.PI * 0.95, Math.PI * 2.05);
  ctx.fill();
  ctx.fillRect(x + 21, headY - 5, 12, 3);

  ctx.restore();
}

function drawHeartIcon(cx, cy, size = 8) {
  ctx.save();
  ctx.fillStyle = '#ef4444';
  ctx.beginPath();
  ctx.moveTo(cx, cy + size * 0.65);
  ctx.bezierCurveTo(cx - size * 1.1, cy - size * 0.1, cx - size * 0.55, cy - size * 0.9, cx, cy - size * 0.35);
  ctx.bezierCurveTo(cx + size * 0.55, cy - size * 0.9, cx + size * 1.1, cy - size * 0.1, cx, cy + size * 0.65);
  ctx.fill();
  ctx.restore();
}

function drawMusicNoteIcon(cx, cy, color = '#7c3aed') {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, cy + 4, 4, 3, -0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx + 3, cy + 4);
  ctx.lineTo(cx + 3, cy - 7);
  ctx.lineTo(cx + 9, cy - 5);
  ctx.lineTo(cx + 9, cy - 1);
  ctx.stroke();
  ctx.restore();
}

function drawMessageBubble(cx, cy, text) {
  ctx.save();
  ctx.font = 'bold 11px sans-serif';
  const textW = ctx.measureText(text).width;
  const padX = 8;
  const bw = textW + padX * 2;
  const bh = 20;
  const bx = cx - bw / 2;
  const by = cy - bh;

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, 7);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx - 4, by + bh);
  ctx.lineTo(cx, by + bh + 5);
  ctx.lineTo(cx + 4, by + bh);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#111111';
  ctx.textAlign = 'center';
  ctx.fillText(text, cx, by + 14);
  ctx.restore();
}

function drawLongHairGirl(gx, gy, gh, dressColor, withHeart = true) {
  ctx.fillStyle = '#111111';
  ctx.beginPath();
  ctx.roundRect(gx + 5, gy + 1, 24, 28, 7);
  ctx.fill();

  ctx.fillStyle = '#111111';
  ctx.fillRect(gx + 9, gy + gh - 18, 6, 18);
  ctx.fillRect(gx + 21, gy + gh - 18, 6, 18);

  ctx.fillStyle = dressColor;
  ctx.fillRect(gx + 5, gy + 18, 26, 22);

  ctx.fillStyle = '#ffcc99';
  ctx.fillRect(gx + 9, gy + 3, 18, 15);

  ctx.fillStyle = '#111111';
  ctx.fillRect(gx + 8, gy + 1, 20, 5);
  ctx.fillRect(gx + 24, gy + 3, 7, 25);
  ctx.fillRect(gx + 21, gy + 8, 3, 3);

  if (withHeart) {
    drawHeartIcon(gx + 40, gy + 12, 7);
  }
}

function drawBambooPole(px, py, pw, ph) {
  ctx.save();
  ctx.translate(px + pw * 0.5, py + ph * 0.5);
  ctx.rotate(-0.022);
  ctx.translate(-(px + pw * 0.5), -(py + ph * 0.5));

  ctx.fillStyle = '#d4a34a';
  ctx.strokeStyle = '#111111';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(px, py, pw, ph, ph * 0.45);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 244, 194, 0.55)';
  ctx.beginPath();
  ctx.roundRect(px + 3, py + 2, pw - 6, Math.max(3, ph * 0.25), 3);
  ctx.fill();

  ctx.fillStyle = 'rgba(92, 61, 14, 0.25)';
  ctx.fillRect(px + 3, py + ph - 5, pw - 6, 3);

  const nodeStep = 24;
  for (let nx = px + nodeStep; nx < px + pw - 8; nx += nodeStep) {
    ctx.strokeStyle = '#6b4410';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(nx, py + 1);
    ctx.lineTo(nx, py + ph - 1);
    ctx.stroke();

    ctx.strokeStyle = '#f3d286';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(nx + 2, py + 2);
    ctx.lineTo(nx + 2, py + ph - 2);
    ctx.stroke();
  }

  ctx.restore();
}

function drawObstacle(ob) {
  const { x, y, w, h, kind } = ob;
  let labelY = y - 12;

  if (kind === 'slide_box') {
    if (ob.label === 'Bashh') {
      const poleH = Math.max(11, Math.floor(h * 0.44));
      drawBambooPole(x, y + 2, w, poleH);
      drawBambooPole(x + 4, y + h - poleH - 2, w - 6, poleH);
    } else {
      ctx.fillStyle = '#111111';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = ob.accent || '#facc15';
      ctx.lineWidth = 2.4;
      ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);
    }
  } else if (kind === 'fat_captain') {
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 12, y + 44, 10, h - 44);
    ctx.fillRect(x + 32, y + 44, 10, h - 44);

    ctx.fillStyle = '#dc2626';
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x + 2, y + 17, 50, 29, 13);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#facc15';
    ctx.fillRect(x + 4, y + 28, 46, 5);

    ctx.fillStyle = '#f5cba7';
    ctx.beginPath();
    ctx.roundRect(x - 2, y + 20, 9, 16, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 2, y + 24, 9, 6);
    ctx.fillStyle = '#dc2626';
    ctx.font = 'bold 7px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('C', x + 2.5, y + 29.5);

    ctx.fillStyle = '#f5cba7';
    ctx.beginPath();
    ctx.arc(x + 27, y + 11, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#1e3a8a';
    ctx.beginPath();
    ctx.arc(x + 27, y + 9, 10.2, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(x + 14, y + 7, 15, 3);

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 21, y + 11, 3, 3);
    ctx.fillRect(x + 29, y + 11, 3, 3);
    ctx.fillRect(x + 23, y + 16, 7, 2);
  } else if (kind === 'pharmacist') {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x + 8, y + 42, 7, h - 42);
    ctx.fillRect(x + 22, y + 42, 7, h - 42);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + 4, y + 18, 30, 27);
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(x + 4, y + 18, 30, 27);

    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(x + 15, y + 19, 8, 12);
    ctx.beginPath();
    ctx.moveTo(x + 19, y + 31);
    ctx.lineTo(x + 19, y + 45);
    ctx.stroke();

    ctx.fillStyle = '#dc2626';
    ctx.fillRect(x + 25, y + 24, 2.5, 7);
    ctx.fillRect(x + 22.8, y + 26.2, 7, 2.5);

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(x + 19, y + 21, 6, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();

    ctx.fillStyle = '#f5cba7';
    ctx.fillRect(x + 9, y + 3, 20, 15);

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 1, 22, 5);
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 11, y + 7, 6, 5);
    ctx.strokeRect(x + 21, y + 7, 6, 5);
    ctx.beginPath();
    ctx.moveTo(x + 17, y + 9.5);
    ctx.lineTo(x + 21, y + 9.5);
    ctx.stroke();
  } else if (kind === 'stage') {
    ctx.fillStyle = '#7e22ce';
    ctx.fillRect(x, y + 18, w, h - 18);
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y + 18, w, h - 18);

    ctx.fillStyle = '#facc15';
    ctx.fillRect(x + 6, y + 4, w - 12, 10);
    ctx.strokeRect(x + 6, y + 4, w - 12, 10);

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + w / 2 - 1.5, y + 10, 3, 10);
  } else if (kind === 'dancers_high_jump' || kind === 'girls_high_jump') {
    const highHop = Math.abs(Math.sin(frame * 0.085 + (ob.hopPhase || 0))) * 46;
    const baseTop = groundY - 76 - highHop;
    labelY = baseTop - 12;

    if (kind === 'dancers_high_jump') {
      drawLongHairGirl(x - 2, baseTop, 42, '#ec4899', false);
      drawLongHairGirl(x + 24, baseTop - 4, 42, '#a855f7', true);
    } else {
      drawLongHairGirl(x + 2, baseTop, 44, '#db2777', true);
    }
  } else if (kind === 'officers_high_jump') {
    const highHop = Math.abs(Math.sin(frame * 0.085 + (ob.hopPhase || 0))) * 46;
    const oy = groundY - 76 - highHop;
    labelY = oy - 12;

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 9, oy + 32, 6, 14);
    ctx.fillRect(x + 22, oy + 32, 6, 14);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x + 6, oy + 14, 26, 19);
    ctx.fillStyle = '#f5cba7';
    ctx.fillRect(x + 10, oy + 1, 18, 13);
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 9, oy, 20, 4);
    ctx.fillRect(x + 13, oy + 6, 3, 3);
    ctx.fillRect(x + 22, oy + 6, 3, 3);
  } else if (kind === 'boroapu_high_jump') {
    const highHop = Math.abs(Math.sin(frame * 0.085 + (ob.hopPhase || 0))) * 46;
    const ay = groundY - 76 - highHop;
    labelY = ay - 12;

    drawLongHairGirl(x + 2, ay, 44, '#be185d', false);
  } else if (kind === 'singer_jump') {
    const hop = Math.abs(Math.sin(frame * 0.14 + (ob.hopPhase || 0))) * 14;
    const sy = groundY - 48 - hop;
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, sy + 28, 6, 16);
    ctx.fillRect(x + 21, sy + 28, 6, 16);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(x + 5, sy + 12, 26, 17);
    ctx.fillStyle = '#ffcc99';
    ctx.fillRect(x + 9, sy, 18, 12);
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, sy - 2, 20, 4);
    ctx.fillRect(x + 13, sy + 5, 2.5, 2.5);
    ctx.fillRect(x + 21, sy + 5, 2.5, 2.5);
    drawMusicNoteIcon(x + w + 8, sy + 4, '#2563eb');
  } else if (kind === 'handsome_singer') {
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 40, 7, 20);
    ctx.fillRect(x + 22, y + 40, 7, 20);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + 4, y + 18, 30, 23);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + 15, y + 20, 8, 16);

    ctx.fillStyle = '#f5cba7';
    ctx.fillRect(x + 9, y + 3, 20, 15);

    ctx.fillStyle = '#1e1b4b';
    ctx.fillRect(x + 8, y, 22, 6);
    ctx.fillRect(x + 24, y + 3, 6, 4);
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 12, y + 8, 3, 3);
    ctx.fillRect(x + 22, y + 8, 3, 3);
    ctx.fillRect(x + 15, y + 14, 8, 2);

    ctx.fillStyle = '#334155';
    ctx.fillRect(x + 33, y + 20, 4, 10);
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.arc(x + 35, y + 19, 4, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'footballer_ball') {
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 16, y + 38, 6, 22);
    ctx.fillRect(x + 28, y + 38, 6, 22);
    ctx.fillStyle = '#16a34a';
    ctx.fillRect(x + 13, y + 18, 24, 21);
    ctx.fillStyle = '#ffcc99';
    ctx.fillRect(x + 17, y + 4, 16, 14);
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 16, y + 2, 18, 4);
    ctx.fillRect(x + 20, y + 9, 3, 3);

    const bx = x - 14 - ((frame * 2) % 24);
    const by = groundY - 14;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(bx, by, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 2;
    ctx.stroke();
  } else if (kind === 'dudhvaat_rush') {
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 34, 6, 18);
    ctx.fillRect(x + 22, y + 34, 6, 18);

    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(x + 4, y + 14, 32, 22);
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 4, y + 14, 32, 22);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + 6, y + 4, 28, 12);
    ctx.strokeRect(x + 6, y + 4, 28, 12);

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 11, y + 8, 3, 3);
    ctx.fillRect(x + 22, y + 8, 3, 3);
  } else if (kind === 'guitarist_music') {
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 40, 6, 20);
    ctx.fillRect(x + 22, y + 40, 6, 20);
    ctx.fillStyle = '#7c2d12';
    ctx.fillRect(x + 5, y + 20, 28, 21);
    ctx.fillStyle = '#ffcc99';
    ctx.fillRect(x + 9, y + 6, 20, 14);
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 4, 22, 4);
    ctx.fillRect(x + 13, y + 11, 3, 3);
    ctx.fillRect(x + 22, y + 11, 3, 3);

    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.arc(x + 4, y + 33, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    const floatY = Math.sin(frame * 0.14) * 4;
    drawMusicNoteIcon(x - 8, y + 4 + floatY, '#dc2626');
    drawMusicNoteIcon(x + w + 8, y - 4 - floatY, '#2563eb');
  } else if (kind === 'dog_run') {
    const legSwing = Math.sin(frame * 0.45) * 4;
    ctx.fillStyle = '#92400e';
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 1.8;
    ctx.fillRect(x + 10, y + 12, 28, 14);
    ctx.strokeRect(x + 10, y + 12, 28, 14);

    ctx.fillRect(x + 2, y + 5, 14, 13);
    ctx.strokeRect(x + 2, y + 5, 14, 13);

    ctx.fillStyle = '#78350f';
    ctx.fillRect(x + 11, y + 3, 4, 7);
    ctx.fillRect(x + 37, y + 10, 6, 4);

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 13, y + 26, 5, 12 + legSwing);
    ctx.fillRect(x + 30, y + 26, 5, 12 - legSwing);
    ctx.fillRect(x + 5, y + 9, 3, 3);
  } else if (kind === 'counselor' || kind === 'teacher' || kind === 'professor' || kind === 'engineer') {
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 7, y + 42, 8, h - 42);
    ctx.fillRect(x + 22, y + 42, 8, h - 42);

    ctx.fillStyle =
      kind === 'counselor'
        ? '#4338ca'
        : kind === 'professor'
        ? '#1e3a8a'
        : kind === 'engineer'
        ? '#0f766e'
        : '#374151';
    ctx.fillRect(x + 4, y + 19, 30, 24);

    ctx.fillStyle = '#f5cba7';
    ctx.fillRect(x + 9, y + 3, 20, 16);

    ctx.strokeStyle = '#991b1b';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x + 10, y + 6);
    ctx.lineTo(x + 16, y + 9);
    ctx.moveTo(x + 27, y + 6);
    ctx.lineTo(x + 21, y + 9);
    ctx.stroke();

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 11, y + 9, 3.5, 3.5);
    ctx.fillRect(x + 22, y + 9, 3.5, 3.5);
    ctx.fillRect(x + 13, y + 15, 12, 2.5);
  } else if (kind === 'girl') {
    drawLongHairGirl(x, y, h, '#db2777', true);
  } else if (kind === 'khala') {
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 40, 7, h - 40);
    ctx.fillRect(x + 22, y + 40, 7, h - 40);

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 6, y + 2, 26, 26);

    ctx.fillStyle = '#0d9488';
    ctx.fillRect(x + 5, y + 18, 28, 23);

    ctx.fillStyle = '#f5cba7';
    ctx.fillRect(x + 9, y + 3, 20, 15);

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 1, 22, 5);
    ctx.fillRect(x + 24, y + 3, 7, 23);
    ctx.fillRect(x + 12, y + 8, 3.5, 3.5);
    ctx.fillRect(x + 22, y + 8, 3.5, 3.5);
  } else if (kind === 'guard') {
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 40, 7, h - 40);
    ctx.fillRect(x + 22, y + 40, 7, h - 40);

    ctx.fillStyle = '#556b2f';
    ctx.fillRect(x + 5, y + 18, 28, 23);
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(x + 5, y + 18, 28, 23);

    ctx.fillStyle = '#f5cba7';
    ctx.fillRect(x + 9, y + 3, 20, 15);

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 1, 22, 5);
    ctx.fillRect(x + 12, y + 8, 3.5, 3.5);
    ctx.fillRect(x + 22, y + 8, 3.5, 3.5);

    drawMessageBubble(x + w / 2, y - 26, 'ID card koi??');
    labelY = y - 56;
  } else if (kind === 'borovai' || kind === 'officer' || kind === 'playboy') {
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 40, 7, h - 40);
    ctx.fillRect(x + 22, y + 40, 7, h - 40);

    ctx.fillStyle = '#1f2937';
    ctx.fillRect(x + 5, y + 18, 28, 23);

    ctx.fillStyle = '#f5cba7';
    ctx.fillRect(x + 9, y + 3, 20, 15);

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 1, 22, 5);
    ctx.fillRect(x + 12, y + 8, 3.5, 3.5);
    ctx.fillRect(x + 22, y + 8, 3.5, 3.5);
  } else if (kind === 'exam') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + 4, y + 4, 32, 40);
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 4, y + 4, 32, 40);
    ctx.fillStyle = '#dc2626';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CT', x + 20, y + 19);
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 9, y + 24, 22, 2.5);
    ctx.fillRect(x + 9, y + 30, 16, 2.5);
  } else if (kind === 'food') {
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h - 14, 18, 0, Math.PI, false);
    ctx.fill();
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(x + 7, y + h - 18, w - 14, 6);
  } else if (kind === 'juice' || kind === 'icecream') {
    ctx.fillStyle = kind === 'juice' ? '#22c55e' : '#f472b6';
    ctx.fillRect(x + 8, y + 8, 18, 24);
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 8, y + 8, 18, 24);
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 13, y + 32, 8, h - 32);
  } else if (kind === 'couples') {
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(x + 2, y + 18, 16, 26);
    ctx.fillStyle = '#ffcc99';
    ctx.fillRect(x + 5, y + 5, 11, 11);

    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 24, y + 4, 14, 24);
    ctx.fillStyle = '#ec4899';
    ctx.fillRect(x + 22, y + 19, 16, 25);
    ctx.fillStyle = '#ffcc99';
    ctx.fillRect(x + 25, y + 6, 11, 11);
    drawHeartIcon(x + 21, y + 2, 6.5);
  } else {
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 8, y + 38, 7, h - 38);
    ctx.fillRect(x + 22, y + 38, 7, h - 38);
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(x + 5, y + 18, 28, 21);
    ctx.fillStyle = '#ffcc99';
    ctx.fillRect(x + 9, y + 3, 20, 15);
    ctx.fillStyle = '#111111';
    ctx.fillRect(x + 12, y + 8, 3.5, 3.5);
    ctx.fillRect(x + 22, y + 8, 3.5, 3.5);
  }

  ctx.save();
  ctx.font = '800 17.5px sans-serif';
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.lineWidth = 3.6;
  ctx.strokeText(ob.label, x + w / 2, labelY);
  ctx.fillStyle = '#111111';
  ctx.fillText(ob.label, x + w / 2, labelY);
  ctx.restore();
}

function hits(a, b) {
  const pad = 2;
  return (
    a.x + pad < b.x + b.w - pad &&
    a.x + a.w - pad > b.x + pad &&
    a.y + pad < b.y + b.h - pad &&
    a.y + a.h - pad > b.y + pad
  );
}

function handleLevelComplete() {
  stopGameplay();
  playLevelCompleteSound();
  const cfg = getLevelConfig(currentLevel);
  if (!completedLevels.includes(currentLevel)) {
    completedLevels.push(currentLevel);
  }
  if (currentLevel < TOTAL_LEVELS && unlockedLevel < currentLevel + 1) {
    unlockedLevel = currentLevel + 1;
  }
  focusedLevelOnMap = currentLevel < TOTAL_LEVELS ? currentLevel + 1 : TOTAL_LEVELS;
  saveProgress();

  if (currentLevel >= TOTAL_LEVELS) {
    showGameFinale();
    return;
  }

  completeTitleEl.textContent = `${cfg.name} COMPLETE`;
  const nextCfg = getLevelConfig(currentLevel + 1);
  const nextDur = getLevelDuration(currentLevel + 1);
  completeInfoEl.textContent = `Level ${currentLevel + 1}: ${nextCfg.name} unlocked! (${nextDur}s timer)`;
  nextLevelBtn.style.display = 'block';
  nextLevelBtn.textContent = `NEXT: ${nextCfg.name}`;
  levelCompleteModal.classList.add('active');
}

function handleCaught(reason) {
  stopGameplay();
  playGameOverSound();
  failReasonEl.textContent = reason;
  failTimeInfoEl.textContent = `Time left: ${Math.max(0, Math.ceil(remainingSeconds))}s`;
  gameOverModal.classList.add('active');
}

function drawScrollingCoverImage(img, targetW, targetH) {
  const imgRatio = img.naturalWidth / img.naturalHeight;
  const boxRatio = targetW / targetH;
  let drawW = targetW;
  let drawH = targetH;
  let baseX = 0;
  let baseY = 0;

  if (imgRatio > boxRatio) {
    drawH = targetH;
    drawW = targetH * imgRatio;
    baseX = (targetW - drawW) / 2;
  } else {
    drawW = targetW;
    drawH = targetW / imgRatio;
    baseY = (targetH - drawH) / 2;
  }

  const extraX = Math.max(0, (drawW - targetW) * 0.42);
  const panX = extraX > 0 ? Math.sin(frame * 0.008) * extraX : 0;

  ctx.drawImage(img, baseX + panX, baseY, drawW, drawH);
}

function drawMotionGroundAndAccents() {
  const belowGroundH = Math.max(120, worldHeight - groundY + 120);
  ctx.fillStyle = '#111111';
  ctx.fillRect(-80, groundY, worldWidth + 160, 3);
  ctx.fillStyle = 'rgba(237, 237, 235, 0.84)';
  ctx.fillRect(-80, groundY + 3, worldWidth + 160, belowGroundH);

  const dashStep = 56;
  const dashOffset = (runDistance * 1.15) % dashStep;
  ctx.fillStyle = 'rgba(17, 17, 17, 0.28)';
  for (let gx = worldWidth + 60 - dashOffset; gx > -80; gx -= dashStep) {
    ctx.fillRect(gx, groundY + 12, 24, 3);
  }

  ctx.strokeStyle = 'rgba(17, 17, 17, 0.14)';
  ctx.lineWidth = 1.5;
  const streakOffset = (runDistance * 1.4) % 140;
  for (let sx = worldWidth + 80 - streakOffset; sx > -100; sx -= 140) {
    const sy = Math.max(36, groundY - 95);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + 34, sy);
    ctx.stroke();
  }
}

function drawLevelBackground() {
  ctx.fillStyle = '#f9f9f6';
  ctx.fillRect(-80, -80, worldWidth + 160, worldHeight + 160);

  const bgEntry = levelBgCache[currentLevel];
  if (bgEntry && bgEntry.loaded && bgEntry.img.complete && bgEntry.img.naturalWidth > 0) {
    drawScrollingCoverImage(bgEntry.img, worldWidth, worldHeight);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.fillRect(-80, -80, worldWidth + 160, worldHeight + 160);
    return;
  }

  ctx.strokeStyle = '#ecece6';
  ctx.lineWidth = 1;
  const offset = (runDistance * 0.65) % 40;
  for (let gx = -offset - 40; gx < worldWidth + 80; gx += 40) {
    ctx.beginPath();
    ctx.moveTo(gx, -40);
    ctx.lineTo(gx, groundY);
    ctx.stroke();
  }
}

function gameLoop(now) {
  if (!playing) return;
  const rawDt = (now - lastTimestamp) / 1000;
  const dt = Math.max(0, Math.min(0.033, rawDt));
  lastTimestamp = now;
  frame++;
  runDistance += speed;

  remainingSeconds -= dt;
  hudTimerEl.textContent = `${Math.max(0, Math.ceil(remainingSeconds))}s`;

  if (remainingSeconds <= 0) {
    handleLevelComplete();
    return;
  }

  ctx.save();
  ctx.scale(WORLD_SCALE, WORLD_SCALE);

  drawLevelBackground();
  drawMotionGroundAndAccents();

  if (!player.grounded) {
    player.vy += player.gravity;
    player.y += player.vy;
    if (player.y >= groundY - player.h) {
      player.y = groundY - player.h;
      player.vy = 0;
      player.grounded = true;
      player.scaleX = 1.08;
      player.scaleY = 0.92;
    }
  }

  player.scaleX += (1 - player.scaleX) * 0.2;
  player.scaleY += (1 - player.scaleY) * 0.2;

  spawnTimer--;
  if (spawnTimer <= 0) {
    spawnObstacle();
    const minGap = Math.max(66, 110 - currentLevel * 2.5);
    spawnTimer = minGap + Math.floor(Math.random() * 36);
  }

  for (let i = obstacles.length - 1; i >= 0; i--) {
    const ob = obstacles[i];
    const extraRush = ob.rushSpeed || 0;
    ob.x -= speed + extraRush;
    drawObstacle(ob);

    if (hits(player, ob)) {
      ctx.restore();
      handleCaught(ob.reason);
      return;
    }

    if (ob.x + ob.w < -80) {
      obstacles.splice(i, 1);
    }
  }

  drawHero();
  ctx.restore();

  rafId = requestAnimationFrame(gameLoop);
}

// Modal Actions
nextLevelBtn.addEventListener('click', () => {
  if (currentLevel < TOTAL_LEVELS) {
    startLevel(currentLevel + 1);
  }
});

document.getElementById('completeLevelsBtn').addEventListener('click', () => {
  levelCompleteModal.classList.remove('active');
  focusedLevelOnMap = currentLevel < TOTAL_LEVELS ? currentLevel + 1 : TOTAL_LEVELS;
  showScreen(levelScreen);
  renderLevels(true, focusedLevelOnMap);
});

document.getElementById('retryBtn').addEventListener('click', () => {
  startLevel(currentLevel);
});

document.getElementById('failLevelsBtn').addEventListener('click', () => {
  gameOverModal.classList.remove('active');
  focusedLevelOnMap = currentLevel;
  showScreen(levelScreen);
  renderLevels(true, focusedLevelOnMap);
});

// Kick off on load
runSplashSequence();