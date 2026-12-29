(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  // UI elements
  const levelDisplay = document.getElementById("levelDisplay");
  const timerDisplay = document.getElementById("timerDisplay");
  const scoreDisplay = document.getElementById("scoreDisplay");
  const bestDisplay = document.getElementById("bestDisplay");
  const phaseDisplay = document.getElementById("phaseDisplay");
  const livesDisplay = document.getElementById("livesDisplay");
  const hintText = document.getElementById("hintText");
  const pulseBadge = document.getElementById("pulseBadge");
  const restartBtn = document.getElementById("restartBtn");
  const soundToggle = document.getElementById("soundToggle");

  const startOverlay = document.getElementById("startOverlay");
  const endOverlay = document.getElementById("endOverlay");
  const endTitle = document.getElementById("endTitle");
  const endSubtitle = document.getElementById("endSubtitle");
  const endLevel = document.getElementById("endLevel");
  const endScore = document.getElementById("endScore");
  const endBest = document.getElementById("endBest");
  const startBtn = document.getElementById("startBtn");
  const retryBtn = document.getElementById("retryBtn");

  // Board dimensions (single screen 10 x 7 grid)
  const COLS = 10;
  const ROWS = 7;
  const TILE = 68;
  const BOARD_W = COLS * TILE;
  const BOARD_H = ROWS * TILE;
  const OFFSET_X = (canvas.width - BOARD_W) / 2;
  const OFFSET_Y = (canvas.height - BOARD_H) / 2 + 12;

  const STORAGE_KEY = "guard_memory_best_v1";

  // Audio synthesizer (Web Audio API, no external files)
  let audioCtx = null;
  let soundEnabled = true;

  function ensureAudio() {
    if (!audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) audioCtx = new AudioContext();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume();
    }
  }

  function playTone(freq, duration, type = "sine", volume = 0.08, endFreq = null) {
    if (!soundEnabled) return;
    ensureAudio();
    if (!audioCtx) return;

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  const sfx = {
    step: () => playTone(320, 0.06, "triangle", 0.05, 420),
    blocked: () => playTone(150, 0.08, "square", 0.04, 110),
    key: () => {
      playTone(587.33, 0.12, "sine", 0.09);
      setTimeout(() => playTone(880, 0.18, "sine", 0.09), 70);
    },
    win: () => {
      [523.25, 659.25, 783.99, 1046.5].forEach((n, i) => {
        setTimeout(() => playTone(n, 0.18, "triangle", 0.08), i * 85);
      });
    },
    pulse: () => playTone(440, 0.32, "sine", 0.08, 880),
    caught: () => {
      playTone(220, 0.18, "sawtooth", 0.09, 130);
      setTimeout(() => playTone(155, 0.28, "sawtooth", 0.09, 95), 110);
    },
    ready: () => playTone(520, 0.1, "sine", 0.05, 660),
  };

  // Game state
  let mode = "menu"; // menu | study | stealth | caught | cleared | gameover
  let level = 1;
  let score = 0;
  let best = Number(localStorage.getItem(STORAGE_KEY) || 0);
  let lives = 3;
  let pulsesLeft = 1;
  let pulseTimer = 0;
  let studyDuration = 3.2;
  let studyTimer = 0;
  let levelElapsed = 0;
  let spottedThisLevel = false;
  let phaseTransitionTimer = 0;
  let shakeTimer = 0;
  let time = 0;

  let walls = new Set();
  let guards = []; // { x, y, dx, dy, range, vision: [{x,y}] }
  // Dedicated patrolling guard with starting position, speed, and looping patrol route
  let patrolGuard = {
    startX: 2,
    startY: 1,
    x: 2.5,
    y: 1.5,
    speed: 1.55,
    angle: 0,
    route: [
      { x: 2, y: 1 },
      { x: 7, y: 1 },
      { x: 7, y: 5 },
      { x: 2, y: 5 },
    ],
    routeIndex: 1,
  };
  // Last known player location remembered by the guard
  let lastKnownPos = null; // { x, y, timestamp }
  let dangerTiles = new Set();
  let revealedDanger = new Set();
  // Repeating timed danger zones (e.g., cycling security lights on Level 2+)
  let timedHazards = []; // { x, y, cycle, onDuration, warnDuration, phaseOffset, state, progress }
  let player = { x: 0, y: 0, vx: 0, vy: 0, angle: 0, hasKey: false };
  const PLAYER_RADIUS = 0.25; // in grid units
  const PLAYER_SPEED = 4.2; // tiles per second
  const keys = new Set();
  let keyPos = { x: 0, y: 0 };
  let exitPos = { x: 0, y: 0 };
  let particles = [];
  let floats = [];

  const DIRS = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 },
  ];

  const keyOf = (x, y) => `${x},${y}`;
  const inBounds = (x, y) => x >= 0 && x < COLS && y >= 0 && y < ROWS;

  function spawnParticles(gridX, gridY, color, count = 14) {
    const cx = OFFSET_X + gridX * TILE + TILE / 2;
    const cy = OFFSET_Y + gridY * TILE + TILE / 2;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 140;
      particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.4 + Math.random() * 0.35,
        maxLife: 0.75,
        r: 2.5 + Math.random() * 3.5,
        color,
      });
    }
  }

  function spawnFloat(gridX, gridY, text, color = "#fbbf24") {
    floats.push({
      x: OFFSET_X + gridX * TILE + TILE / 2,
      y: OFFSET_Y + gridY * TILE + 12,
      text,
      color,
      life: 1.0,
    });
  }

  // BFS reachability check so every generated level is guaranteed solvable
  function hasPath(start, goal, blockedSet) {
    const q = [start];
    const seen = new Set([keyOf(start.x, start.y)]);
    while (q.length) {
      const cur = q.shift();
      if (cur.x === goal.x && cur.y === goal.y) return true;
      for (const d of DIRS) {
        const nx = cur.x + d.x;
        const ny = cur.y + d.y;
        const k = keyOf(nx, ny);
        if (!inBounds(nx, ny) || seen.has(k) || blockedSet.has(k)) continue;
        seen.add(k);
        q.push({ x: nx, y: ny });
      }
    }
    return false;
  }

  function buildGuardVision(guard) {
    const vision = [];
    // Guard's own tile is also dangerous
    vision.push({ x: guard.x, y: guard.y });
    for (let step = 1; step <= guard.range; step++) {
      const nx = guard.x + guard.dx * step;
      const ny = guard.y + guard.dy * step;
      if (!inBounds(nx, ny) || walls.has(keyOf(nx, ny))) break;
      vision.push({ x: nx, y: ny });
    }
    return vision;
  }

  function generateLevel(lvl) {
    const maxAttempts = 80;
    const guardCount = Math.min(2 + Math.floor(lvl * 0.8), 7);
    const wallCount = Math.min(6 + lvl * 2, 18);

    const start = { x: 0, y: Math.floor(ROWS / 2) };
    const exit = { x: COLS - 1, y: Math.floor(Math.random() * ROWS) };

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      walls = new Set();
      guards = [];
      dangerTiles = new Set();
      revealedDanger = new Set();

      // Place walls away from start & exit
      let placedWalls = 0;
      let tries = 0;
      while (placedWalls < wallCount && tries < 200) {
        tries++;
        const wx = 1 + Math.floor(Math.random() * (COLS - 2));
        const wy = Math.floor(Math.random() * ROWS);
        const k = keyOf(wx, wy);
        if (walls.has(k)) continue;
        if (wx === start.x && wy === start.y) continue;
        if (wx === exit.x && wy === exit.y) continue;
        walls.add(k);
        placedWalls++;
      }

      // Place key in the middle-right area
      let kPos = null;
      for (let i = 0; i < 60; i++) {
        const kx = 2 + Math.floor(Math.random() * (COLS - 3));
        const ky = Math.floor(Math.random() * ROWS);
        if (!walls.has(keyOf(kx, ky)) && !(kx === exit.x && ky === exit.y)) {
          kPos = { x: kx, y: ky };
          break;
        }
      }
      if (!kPos) continue;

      // Place guards
      const guardOccupied = new Set();
      for (let g = 0; g < guardCount; g++) {
        let placed = false;
        for (let t = 0; t < 80; t++) {
          const gx = 1 + Math.floor(Math.random() * (COLS - 2));
          const gy = Math.floor(Math.random() * ROWS);
          const gk = keyOf(gx, gy);
          if (walls.has(gk) || guardOccupied.has(gk)) continue;
          if ((gx === start.x && gy === start.y) || (gx === kPos.x && gy === kPos.y) || (gx === exit.x && gy === exit.y)) continue;

          // Choose a direction that actually sees at least 1 open tile
          const shuffled = [...DIRS].sort(() => Math.random() - 0.5);
          const range = 2 + (Math.random() < Math.min(0.35 + lvl * 0.08, 0.85) ? 1 : 0);
          let chosenDir = shuffled[0];
          for (const d of shuffled) {
            const nx = gx + d.x;
            const ny = gy + d.y;
            if (inBounds(nx, ny) && !walls.has(keyOf(nx, ny))) {
              chosenDir = d;
              break;
            }
          }

          const candidate = { x: gx, y: gy, dx: chosenDir.x, dy: chosenDir.y, range, vision: [] };
          candidate.vision = buildGuardVision(candidate);

          // Avoid guarding start, key, or exit directly
          const hitsCritical = candidate.vision.some(
            (v) =>
              (v.x === start.x && v.y === start.y) ||
              (v.x === kPos.x && v.y === kPos.y) ||
              (v.x === exit.x && v.y === exit.y)
          );
          if (hitsCritical) continue;

          guardOccupied.add(gk);
          guards.push(candidate);
          for (const v of candidate.vision) dangerTiles.add(keyOf(v.x, v.y));
          placed = true;
          break;
        }
        if (!placed) break;
      }

      // Verify full safe path: start -> key -> exit
      const blocked = new Set([...walls, ...dangerTiles]);
      if (guards.length >= Math.min(2, guardCount) && hasPath(start, kPos, blocked) && hasPath(kPos, exit, blocked)) {
        player = { x: start.x + 0.5, y: start.y + 0.5, vx: start.x + 0.5, vy: start.y + 0.5, angle: 0, hasKey: false };
        keyPos = kPos;
        exitPos = exit;
        return;
      }
    }

    // Fallback safe layout if random generation ever misses
    walls = new Set(["3,2", "3,3", "3,4", "6,1", "6,2"]);
    guards = [
      { x: 4, y: 1, dx: 0, dy: 1, range: 2, vision: [] },
      { x: 7, y: 5, dx: -1, dy: 0, range: 2, vision: [] },
    ];
    dangerTiles = new Set();
    guards.forEach((g) => {
      g.vision = buildGuardVision(g);
      g.vision.forEach((v) => dangerTiles.add(keyOf(v.x, v.y)));
    });
    player = { x: 0.5, y: 3.5, vx: 0.5, vy: 3.5, angle: 0, hasKey: false };
    keyPos = { x: 5, y: 4 };
    exitPos = { x: 9, y: 3 };
  }

  function startStudyPhase() {
    mode = "study";
    studyDuration = Math.max(1.8, 3.4 - (level - 1) * 0.16);
    studyTimer = studyDuration;
    pulsesLeft = level >= 4 ? 2 : 1;
    pulseTimer = 0;
    revealedDanger.clear();
    updateHUD();
    sfx.ready();
  }

  function buildPatrolRoute(lvl) {
    // Pick a clean rectangular patrol route avoiding walls when possible
    const baseRoute = [
      { x: 2, y: 1 },
      { x: 7, y: 1 },
      { x: 7, y: 5 },
      { x: 2, y: 5 },
    ];
    // Clear any walls directly on the patrol path so the guard can always walk it
    for (const wp of baseRoute) {
      walls.delete(keyOf(wp.x, wp.y));
    }
    const minX = 2;
    const maxX = 7;
    const minY = 1;
    const maxY = 5;
    for (let x = minX; x <= maxX; x++) {
      walls.delete(keyOf(x, minY));
      walls.delete(keyOf(x, maxY));
    }
    for (let y = minY; y <= maxY; y++) {
      walls.delete(keyOf(minX, y));
      walls.delete(keyOf(maxX, y));
    }
    patrolGuard = {
      startX: baseRoute[0].x,
      startY: baseRoute[0].y,
      x: baseRoute[0].x + 0.5,
      y: baseRoute[0].y + 0.5,
      speed: 1.45 + Math.min(lvl - 1, 6) * 0.18,
      investigateSpeed: 2.05 + Math.min(lvl - 1, 6) * 0.18,
      angle: 0,
      baseAngle: 0,
      pauseTimer: 0,
      pauseDuration: 0.95,
      searchTimer: 0,
      searchDuration: 2.2,
      scanning: false,
      state: "patrol", // patrol | investigate | search | return
      route: baseRoute,
      routeIndex: 1,
    };
  }

  // Shortest-arc angle lerp so turning looks smooth and natural
  function lerpAngle(a, b, t) {
    let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    return a + diff * Math.min(1, t);
  }

  // Raycast helpers so walls and obstacles accurately block the guard's field of view
  function castRayToWalls(ox, oy, angle, maxDist) {
    const step = 0.04;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (let d = step; d <= maxDist; d += step) {
      const rx = ox + dx * d;
      const ry = oy + dy * d;
      if (rx <= 0 || rx >= COLS || ry <= 0 || ry >= ROWS) {
        return { x: rx, y: ry, dist: d, blocked: true };
      }
      const tx = Math.floor(rx);
      const ty = Math.floor(ry);
      if (walls.has(keyOf(tx, ty))) {
        return { x: rx, y: ry, dist: d, blocked: true };
      }
    }
    return { x: ox + dx * maxDist, y: oy + dy * maxDist, dist: maxDist, blocked: false };
  }

  function hasLineOfSight(ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-4) return true;
    const angle = Math.atan2(dy, dx);
    const hit = castRayToWalls(ax, ay, angle, dist);
    return !hit.blocked || hit.dist >= dist - 0.06;
  }

  function isPlayerInGuardFOV(g, px, py) {
    const maxDist = g.scanning ? 2.3 : 1.95; // in grid tiles
    const halfFov = g.scanning ? 0.52 : 0.42; // radians
    const dx = px - g.x;
    const dy = py - g.y;
    const dist = Math.hypot(dx, dy);
    if (dist > maxDist) return false;

    const toPlayer = Math.atan2(dy, dx);
    const angleDiff = Math.abs(((toPlayer - g.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (angleDiff > halfFov) return false;

    return hasLineOfSight(g.x, g.y, px, py);
  }

  function triggerSpotted(gx, gy, label = "SPOTTED!") {
    // Record player's current position as the guard's last known location
    lastKnownPos = { x: player.x, y: player.y, timestamp: time };
    spottedThisLevel = true;
    mode = "caught";
    phaseTransitionTimer = 1.15;
    shakeTimer = 0.35;
    lives--;
    sfx.caught();
    spawnParticles(Math.floor(gx), Math.floor(gy), "#f43f5e", 22);
    spawnFloat(Math.floor(gx), Math.floor(gy), label, "#f43f5e");
    updateHUD();
  }

  // Helper to move guard smoothly toward (tx, ty) while respecting walls & bounds
  function moveGuardToward(g, tx, ty, speed, dt) {
    const dx = tx - g.x;
    const dy = ty - g.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.08) return true;
    const targetAngle = Math.atan2(dy, dx);
    g.angle = lerpAngle(g.angle, targetAngle, dt * 9);
    const step = Math.min(dist, speed * dt);
    g.x += (dx / dist) * step;
    g.y += (dy / dist) * step;
    Collision.resolveAgainstWallsAndBounds(g, GUARD_RADIUS, walls);
    return false;
  }

  function updatePatrolGuard(dt) {
    if (mode !== "study" && mode !== "stealth") return;
    if (!patrolGuard.route.length) return;

    // If a last known location was saved during stealth, transition to investigate
    if (mode === "stealth" && lastKnownPos && patrolGuard.state === "patrol") {
      patrolGuard.state = "investigate";
      patrolGuard.scanning = false;
    }

    if (patrolGuard.state === "investigate") {
      if (!lastKnownPos) {
        patrolGuard.state = "return";
      } else {
        const arrived = moveGuardToward(
          patrolGuard,
          lastKnownPos.x,
          lastKnownPos.y,
          patrolGuard.investigateSpeed,
          dt
        );
        if (arrived) {
          patrolGuard.state = "search";
          patrolGuard.baseAngle = patrolGuard.angle;
          patrolGuard.searchTimer = patrolGuard.searchDuration;
          patrolGuard.scanning = true;
          spawnFloat(Math.floor(patrolGuard.x), Math.floor(patrolGuard.y), "SEARCHING?", "#fbbf24");
        }
      }
    } else if (patrolGuard.state === "search") {
      patrolGuard.scanning = true;
      patrolGuard.searchTimer -= dt;
      const progress = 1 - Math.max(0, patrolGuard.searchTimer / patrolGuard.searchDuration);
      // Wide lookout sweep while searching near the last known location
      patrolGuard.angle = patrolGuard.baseAngle + Math.sin(progress * Math.PI * 3) * 1.45;
      if (patrolGuard.searchTimer <= 0) {
        patrolGuard.scanning = false;
        lastKnownPos = null;
        patrolGuard.state = "return";
        spawnFloat(Math.floor(patrolGuard.x), Math.floor(patrolGuard.y), "CLEAR", "#94a3b8");
      }
    } else if (patrolGuard.state === "return") {
      const target = patrolGuard.route[patrolGuard.routeIndex];
      const arrived = moveGuardToward(
        patrolGuard,
        target.x + 0.5,
        target.y + 0.5,
        patrolGuard.speed,
        dt
      );
      if (arrived) {
        patrolGuard.state = "patrol";
        patrolGuard.baseAngle = patrolGuard.angle;
        patrolGuard.pauseTimer = patrolGuard.pauseDuration * 0.5;
      }
    } else if (patrolGuard.pauseTimer > 0) {
      // Pause & scan surroundings at each waypoint
      patrolGuard.scanning = true;
      patrolGuard.pauseTimer -= dt;
      const progress = 1 - Math.max(0, patrolGuard.pauseTimer / patrolGuard.pauseDuration);
      // Smooth left-right-center head sweep while paused
      patrolGuard.angle = patrolGuard.baseAngle + Math.sin(progress * Math.PI * 2) * 0.85;
      if (patrolGuard.pauseTimer <= 0) {
        patrolGuard.pauseTimer = 0;
        patrolGuard.scanning = false;
        patrolGuard.routeIndex = (patrolGuard.routeIndex + 1) % patrolGuard.route.length;
      }
    } else {
      const target = patrolGuard.route[patrolGuard.routeIndex];
      const arrived = moveGuardToward(
        patrolGuard,
        target.x + 0.5,
        target.y + 0.5,
        patrolGuard.speed,
        dt
      );
      if (arrived) {
        patrolGuard.baseAngle = patrolGuard.angle;
        patrolGuard.pauseTimer = patrolGuard.pauseDuration;
        patrolGuard.scanning = true;
      }
    }

    // Check direct collision AND raycast FOV detection during stealth
    if (mode === "stealth") {
      const hit = Collision.circleVsCircle(
        player.x,
        player.y,
        PLAYER_RADIUS,
        patrolGuard.x,
        patrolGuard.y,
        GUARD_RADIUS
      );
      if (hit.hit) {
        triggerSpotted(patrolGuard.x, patrolGuard.y, "CAUGHT!");
      } else if (isPlayerInGuardFOV(patrolGuard, player.x, player.y)) {
        triggerSpotted(player.x, player.y, "SPOTTED!");
      }
    }
  }

  function setupTutorialLevel() {
    // Structured Level 1 Tutorial: teaches movement, hiding behind cover, and guard memory
    walls = new Set([
      "3,1", "3,2", "3,4", "3,5", // Cover walls teaching hiding behind obstacles
      "6,2", "6,3", "6,4",        // Central pillar breaking the guard's line of sight
    ]);
    guards = [];
    dangerTiles = new Set();
    revealedDanger = new Set();

    player = { x: 0.5, y: 3.5, vx: 0.5, vy: 3.5, angle: 0, hasKey: false };
    keyPos = { x: 5, y: 3 };
    exitPos = { x: 9, y: 3 };
    timedHazards = [];

    // Clean, predictable patrol route on the right half so players can watch & time it
    const tutorialRoute = [
      { x: 4, y: 1 },
      { x: 8, y: 1 },
      { x: 8, y: 5 },
      { x: 4, y: 5 },
    ];
    patrolGuard = {
      startX: tutorialRoute[0].x,
      startY: tutorialRoute[0].y,
      x: tutorialRoute[0].x + 0.5,
      y: tutorialRoute[0].y + 0.5,
      speed: 1.25,
      investigateSpeed: 1.8,
      angle: 0,
      baseAngle: 0,
      pauseTimer: 0,
      pauseDuration: 1.1,
      searchTimer: 0,
      searchDuration: 2.0,
      scanning: false,
      state: "patrol",
      route: tutorialRoute,
      routeIndex: 1,
    };
  }

  function setupLevel2() {
    // Hand-crafted Level 2 Arena: tighter corridors, more cover obstacles, and guard memory
    walls = new Set([
      "2,1", "2,2", "2,4", "2,5", // Left baffle wall
      "4,0", "4,1", "4,3",        // Upper choke & center island
      "5,3", "5,5", "5,6",        // Center-bottom divider
      "7,1", "7,2", "7,4",        // Right cover pillars
    ]);

    // One stationary lookout guard whose watch zone must be memorized during the study phase
    guards = [
      { x: 3, y: 5, dx: 1, dy: 0, range: 2, vision: [] },
    ];
    dangerTiles = new Set();
    revealedDanger = new Set();
    guards.forEach((g) => {
      g.vision = buildGuardVision(g);
      g.vision.forEach((v) => dangerTiles.add(keyOf(v.x, v.y)));
    });

    player = { x: 0.5, y: 3.5, vx: 0.5, vy: 3.5, angle: 0, hasKey: false };
    keyPos = { x: 6, y: 1 };
    exitPos = { x: 9, y: 5 };

    // Repeating staggered security-light hazard pattern across key lanes
    timedHazards = [
      { x: 5, y: 2, cycle: 4.0, onDuration: 1.35, warnDuration: 0.85, phaseOffset: 0.0, state: "safe", progress: 0 },
      { x: 7, y: 3, cycle: 4.0, onDuration: 1.35, warnDuration: 0.85, phaseOffset: 1.33, state: "safe", progress: 0 },
      { x: 8, y: 5, cycle: 4.0, onDuration: 1.35, warnDuration: 0.85, phaseOffset: 2.66, state: "safe", progress: 0 },
    ];

    // Faster patrolling guard weaving around the central obstacles
    const level2Route = [
      { x: 3, y: 2 },
      { x: 6, y: 2 },
      { x: 6, y: 4 },
      { x: 8, y: 4 },
      { x: 8, y: 2 },
      { x: 6, y: 2 },
      { x: 3, y: 2 },
      { x: 3, y: 4 },
    ];
    patrolGuard = {
      startX: level2Route[0].x,
      startY: level2Route[0].y,
      x: level2Route[0].x + 0.5,
      y: level2Route[0].y + 0.5,
      speed: 1.75,
      investigateSpeed: 2.25,
      angle: 0,
      baseAngle: 0,
      pauseTimer: 0,
      pauseDuration: 0.75,
      searchTimer: 0,
      searchDuration: 2.4,
      scanning: false,
      state: "patrol",
      route: level2Route,
      routeIndex: 1,
    };
  }

  function updateTimedHazards() {
    for (const h of timedHazards) {
      const t = (time + h.phaseOffset) % h.cycle;
      const safeDuration = h.cycle - h.warnDuration - h.onDuration;
      if (t < safeDuration) {
        h.state = "safe";
        h.progress = t / Math.max(0.01, safeDuration);
      } else if (t < safeDuration + h.warnDuration) {
        h.state = "warn";
        h.progress = (t - safeDuration) / Math.max(0.01, h.warnDuration);
      } else {
        h.state = "active";
        h.progress = (t - safeDuration - h.warnDuration) / Math.max(0.01, h.onDuration);
      }

      // Check player collision with active timed hazard during stealth
      if (mode === "stealth" && h.state === "active") {
        const hit = Collision.circleVsAABB(
          player.x,
          player.y,
          PLAYER_RADIUS,
          h.x + 0.08,
          h.y + 0.08,
          0.84,
          0.84
        );
        if (hit.hit) {
          triggerSpotted(h.x + 0.5, h.y + 0.5, "ZAPPED!");
          return;
        }
      }
    }
  }

  function startLevel(lvl) {
    level = lvl;
    levelElapsed = 0;
    spottedThisLevel = false;
    lastKnownPos = null;
    timedHazards = [];
    particles = [];
    floats = [];
    if (lvl === 1) {
      setupTutorialLevel();
    } else if (lvl === 2) {
      setupLevel2();
    } else {
      generateLevel(lvl);
      buildPatrolRoute(lvl);
    }
    startStudyPhase();
  }

  function startNewGame() {
    startOverlay.classList.add("hidden");
    endOverlay.classList.add("hidden");
    score = 0;
    lives = 3;
    lastKnownPos = null;
    startLevel(1);
  }

  function restartCurrentLevel() {
    if (mode === "menu" || mode === "gameover") return;
    player.x = 0;
    player.y = Math.floor(ROWS / 2);
    player.vx = player.x;
    player.vy = player.y;
    player.hasKey = false;
    // Restore original spawn tile if needed
    startLevel(level);
  }

  function triggerPulse() {
    if (mode !== "stealth" || pulsesLeft <= 0 || pulseTimer > 0) return;
    pulsesLeft--;
    pulseTimer = 1.05;
    sfx.pulse();
    spawnFloat(player.x, player.y, "PULSE!", "#38bdf8");
    updateHUD();
  }

  function movePlayer(dx, dy) {
    if (mode !== "stealth") return;
    const nx = player.x + dx;
    const ny = player.y + dy;
    const k = keyOf(nx, ny);
    if (!inBounds(nx, ny) || walls.has(k)) {
      sfx.blocked();
      shakeTimer = 0.08;
      return;
    }

    player.x = nx;
    player.y = ny;

    // Check danger zone
    if (dangerTiles.has(k)) {
      mode = "caught";
      revealedDanger.add(k);
      phaseTransitionTimer = 1.15;
      shakeTimer = 0.35;
      lives--;
      sfx.caught();
      spawnParticles(nx, ny, "#f43f5e", 22);
      spawnFloat(nx, ny, "SPOTTED!", "#f43f5e");
      updateHUD();
      return;
    }

    sfx.step();

    // Key pickup
    if (!player.hasKey && nx === keyPos.x && ny === keyPos.y) {
      player.hasKey = true;
      score += 100;
      sfx.key();
      spawnParticles(nx, ny, "#fbbf24", 18);
      spawnFloat(nx, ny, "+100 KEY", "#fbbf24");
      saveBest();
      updateHUD();
    }

    // Exit reached with key
    if (player.hasKey && nx === exitPos.x && ny === exitPos.y) {
      mode = "cleared";
      phaseTransitionTimer = 1.15;
      const bonus = 150 + level * 50 + pulsesLeft * 40;
      score += bonus;
      saveBest();
      sfx.win();
      spawnParticles(nx, ny, "#34d399", 26);
      spawnFloat(nx, ny, `+${bonus} CLEAR!`, "#34d399");
      updateHUD();
    }
  }

  function saveBest() {
    if (score > best) {
      best = score;
      localStorage.setItem(STORAGE_KEY, String(best));
    }
  }

  function showGameOver() {
    mode = "gameover";
    saveBest();
    endTitle.textContent = "CAUGHT!";
    endTitle.style.color = "#f43f5e";
    endSubtitle.textContent = "A guard caught you before you could escape.";
    endLevel.textContent = String(level);
    endScore.textContent = String(score);
    endBest.textContent = String(best);
    endOverlay.classList.remove("hidden");
    updateHUD();
  }

  function showVictory() {
    mode = "gameover";
    saveBest();
    endTitle.textContent = "YOU WIN!";
    endTitle.style.color = "#34d399";
    endSubtitle.textContent = spottedThisLevel
      ? "Both levels completed! You escaped the guards."
      : "Both levels completed with a clean Ghost escape!";
    endLevel.textContent = "2 / 2";
    endScore.textContent = String(score);
    endBest.textContent = String(best);
    endOverlay.classList.remove("hidden");
    updateHUD();
  }

  function updateHUD() {
    levelDisplay.textContent = `LVL ${level}`;
    if (timerDisplay) timerDisplay.textContent = `TIME ${levelElapsed.toFixed(1)}s`;
    scoreDisplay.textContent = `SCORE ${score}`;
    bestDisplay.textContent = `BEST ${best}`;
    livesDisplay.textContent = "♥".repeat(Math.max(0, lives)) + "♡".repeat(Math.max(0, 3 - lives));
    pulseBadge.textContent = `PULSE [SPACE]: ${pulsesLeft}`;

    phaseDisplay.className = "pill phase-pill";
    if (mode === "study") {
      phaseDisplay.textContent = `STUDY ${studyTimer.toFixed(1)}s`;
      phaseDisplay.classList.add("study");
      hintText.textContent = "Memorize every red watch zone before the lights dim!";
    } else if (mode === "stealth") {
      if (patrolGuard.state === "investigate" || patrolGuard.state === "search") {
        phaseDisplay.textContent = "SEARCHING";
        phaseDisplay.classList.add("searching");
        hintText.textContent = "Guard is investigating your last known location — stay out of sight!";
      } else {
        phaseDisplay.textContent = "HIDDEN";
        phaseDisplay.classList.add("stealth");
        hintText.textContent = player.hasKey
          ? "Hidden with key! Slip to the glowing green exit."
          : "Hidden. Grab the golden key while staying out of the guard's cone.";
      }
    } else if (mode === "caught") {
      phaseDisplay.textContent = "SPOTTED!";
      phaseDisplay.classList.add("spotted");
      hintText.textContent = "Spotted! Guard locked onto your position.";
    } else if (mode === "cleared") {
      phaseDisplay.textContent = "CLEARED";
      hintText.textContent = "Smooth infiltration. Next floor incoming...";
    } else {
      phaseDisplay.textContent = "READY";
    }
  }

  // Reusable collision utilities for player, guards, walls, obstacles, and future hazards
  const GUARD_RADIUS = 0.27;
  const Collision = {
    // Returns { hit, nx, ny, depth } where (nx, ny) points from the rect out toward the circle
    circleVsAABB(cx, cy, r, rx, ry, rw, rh) {
      const closestX = Math.max(rx, Math.min(cx, rx + rw));
      const closestY = Math.max(ry, Math.min(cy, ry + rh));
      const dx = cx - closestX;
      const dy = cy - closestY;
      const distSq = dx * dx + dy * dy;
      if (distSq >= r * r) return { hit: false, nx: 0, ny: 0, depth: 0 };

      const dist = Math.sqrt(distSq);
      if (dist > 1e-6) {
        return { hit: true, nx: dx / dist, ny: dy / dist, depth: r - dist };
      }

      // Circle center is inside the AABB: push out along the shallowest axis
      const left = cx - rx;
      const right = rx + rw - cx;
      const top = cy - ry;
      const bottom = ry + rh - cy;
      const minEdge = Math.min(left, right, top, bottom);
      if (minEdge === left) return { hit: true, nx: -1, ny: 0, depth: r + left };
      if (minEdge === right) return { hit: true, nx: 1, ny: 0, depth: r + right };
      if (minEdge === top) return { hit: true, nx: 0, ny: -1, depth: r + top };
      return { hit: true, nx: 0, ny: 1, depth: r + bottom };
    },

    // Returns { hit, nx, ny, depth, dist } where (nx, ny) points from B toward A
    circleVsCircle(ax, ay, ar, bx, by, br) {
      const dx = ax - bx;
      const dy = ay - by;
      const distSq = dx * dx + dy * dy;
      const minDist = ar + br;
      if (distSq >= minDist * minDist) return { hit: false, nx: 0, ny: 0, depth: 0, dist: Math.sqrt(distSq) };
      const dist = Math.sqrt(distSq);
      if (dist > 1e-6) {
        return { hit: true, nx: dx / dist, ny: dy / dist, depth: minDist - dist, dist };
      }
      return { hit: true, nx: 1, ny: 0, depth: minDist, dist: 0 };
    },

    // Resolves a circular entity against arena boundaries and solid tile obstacles
    resolveAgainstWallsAndBounds(entity, r, solidSet = walls) {
      let hitBounds = false;
      const contacts = [];

      // Arena boundary clamping
      if (entity.x - r < 0) {
        entity.x = r;
        hitBounds = true;
        contacts.push({ type: "bounds", nx: 1, ny: 0 });
      } else if (entity.x + r > COLS) {
        entity.x = COLS - r;
        hitBounds = true;
        contacts.push({ type: "bounds", nx: -1, ny: 0 });
      }
      if (entity.y - r < 0) {
        entity.y = r;
        hitBounds = true;
        contacts.push({ type: "bounds", nx: 0, ny: 1 });
      } else if (entity.y + r > ROWS) {
        entity.y = ROWS - r;
        hitBounds = true;
        contacts.push({ type: "bounds", nx: 0, ny: -1 });
      }

      // Check neighboring solid wall/obstacle tiles
      const minX = Math.floor(entity.x - r);
      const maxX = Math.floor(entity.x + r);
      const minY = Math.floor(entity.y - r);
      const maxY = Math.floor(entity.y + r);
      for (let ty = minY; ty <= maxY; ty++) {
        for (let tx = minX; tx <= maxX; tx++) {
          if (!solidSet.has(keyOf(tx, ty))) continue;
          const res = this.circleVsAABB(entity.x, entity.y, r, tx, ty, 1, 1);
          if (res.hit) {
            entity.x += res.nx * res.depth;
            entity.y += res.ny * res.depth;
            contacts.push({ type: "wall", tx, ty, nx: res.nx, ny: res.ny, depth: res.depth });
          }
        }
      }

      return { hit: hitBounds || contacts.length > 0, hitBounds, contacts };
    },

    // Reusable check for player/entity colliding with any guard
    checkGuards(cx, cy, r, guardList = guards) {
      for (const g of guardList) {
        const res = this.circleVsCircle(cx, cy, r, g.x + 0.5, g.y + 0.5, GUARD_RADIUS);
        if (res.hit) return { hit: true, guard: g, nx: res.nx, ny: res.ny, depth: res.depth };
      }
      return { hit: false, guard: null, nx: 0, ny: 0, depth: 0 };
    },

    // Reusable check for stepping into a hazardous tile (watch zones, traps, lasers, etc.)
    checkHazardTile(cx, cy, hazardSet = dangerTiles) {
      const tx = Math.floor(cx);
      const ty = Math.floor(cy);
      const k = keyOf(tx, ty);
      return hazardSet.has(k) ? { hit: true, tx, ty, key: k } : { hit: false, tx, ty, key: k };
    },
  };

  function updatePlayerMovement(dt) {
    if (mode !== "stealth") return;
    let mx = 0;
    let my = 0;
    if (keys.has("w") || keys.has("arrowup")) my -= 1;
    if (keys.has("s") || keys.has("arrowdown")) my += 1;
    if (keys.has("a") || keys.has("arrowleft")) mx -= 1;
    if (keys.has("d") || keys.has("arrowright")) mx += 1;
    if (mx === 0 && my === 0) return;

    const len = Math.hypot(mx, my);
    mx /= len;
    my /= len;
    player.angle = Math.atan2(my, mx);

    const step = PLAYER_SPEED * dt;
    player.x += mx * step;
    player.y += my * step;

    // Resolve player vs walls, obstacles, and arena boundaries with directional separation
    Collision.resolveAgainstWallsAndBounds(player, PLAYER_RADIUS, walls);

    // Check direct collision with guards
    const guardHit = Collision.checkGuards(player.x, player.y, PLAYER_RADIUS, guards);
    if (guardHit.hit) {
      mode = "caught";
      const gk = keyOf(guardHit.guard.x, guardHit.guard.y);
      revealedDanger.add(gk);
      phaseTransitionTimer = 1.15;
      shakeTimer = 0.35;
      lives--;
      sfx.caught();
      spawnParticles(guardHit.guard.x, guardHit.guard.y, "#f43f5e", 22);
      spawnFloat(guardHit.guard.x, guardHit.guard.y, "CAUGHT!", "#f43f5e");
      updateHUD();
      return;
    }

    // Check danger/hazard zone
    const hazardHit = Collision.checkHazardTile(player.x, player.y, dangerTiles);
    if (hazardHit.hit) {
      mode = "caught";
      revealedDanger.add(hazardHit.key);
      phaseTransitionTimer = 1.15;
      shakeTimer = 0.35;
      lives--;
      sfx.caught();
      spawnParticles(hazardHit.tx, hazardHit.ty, "#f43f5e", 22);
      spawnFloat(hazardHit.tx, hazardHit.ty, "SPOTTED!", "#f43f5e");
      updateHUD();
      return;
    }

    // Key pickup
    if (!player.hasKey && Math.hypot(player.x - (keyPos.x + 0.5), player.y - (keyPos.y + 0.5)) < 0.48) {
      player.hasKey = true;
      score += 100;
      sfx.key();
      spawnParticles(keyPos.x, keyPos.y, "#fbbf24", 18);
      spawnFloat(keyPos.x, keyPos.y, "+100 KEY", "#fbbf24");
      saveBest();
      updateHUD();
    }

    // Exit reached (Level 1 tutorial exit is always open; Level 2+ requires the key)
    const exitUnlocked = level === 1 || player.hasKey;
    if (exitUnlocked && Math.hypot(player.x - (exitPos.x + 0.5), player.y - (exitPos.y + 0.5)) < 0.52) {
      mode = "cleared";
      phaseTransitionTimer = 1.15;
      const stealthBonus = spottedThisLevel ? 0 : 100;
      const bonus = 150 + level * 50 + pulsesLeft * 40 + stealthBonus;
      score += bonus;
      saveBest();
      sfx.win();
      spawnParticles(exitPos.x, exitPos.y, "#34d399", 26);
      spawnFloat(
        exitPos.x,
        exitPos.y,
        stealthBonus ? `+${bonus} GHOST!` : `+${bonus} CLEAR!`,
        "#34d399"
      );
      updateHUD();
    }
  }

  // Input handling
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
      e.preventDefault();
    }
    if (mode === "menu" && (key === "enter" || key === " ")) {
      startNewGame();
      return;
    }
    if (mode === "gameover" && (key === "enter" || key === " ")) {
      startNewGame();
      return;
    }
    keys.add(key);
    if (key === " ") triggerPulse();
    else if (key === "r") restartCurrentLevel();
  });

  window.addEventListener("keyup", (e) => {
    keys.delete(e.key.toLowerCase());
  });

  window.addEventListener("blur", () => {
    keys.clear();
  });

  canvas.addEventListener("click", (e) => {
    if (mode !== "stealth") return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const mx = (e.clientX - rect.left) * scaleX;
    const my = (e.clientY - rect.top) * scaleY;
    const gx = Math.floor((mx - OFFSET_X) / TILE);
    const gy = Math.floor((my - OFFSET_Y) / TILE);
    if (!inBounds(gx, gy)) return;

    const dx = gx - player.x;
    const dy = gy - player.y;
    if (Math.abs(dx) + Math.abs(dy) === 1) {
      movePlayer(dx, dy);
    } else if (Math.abs(dx) > Math.abs(dy)) {
      movePlayer(Math.sign(dx), 0);
    } else if (Math.abs(dy) > 0) {
      movePlayer(0, Math.sign(dy));
    }
  });

  startBtn.addEventListener("click", startNewGame);
  retryBtn.addEventListener("click", startNewGame);
  if (restartBtn) {
    restartBtn.addEventListener("click", () => {
      startNewGame();
      restartBtn.blur();
    });
  }
  soundToggle.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    soundToggle.textContent = soundEnabled ? "🔊" : "🔇";
  });

  // Render helpers
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  function draw() {
    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Subtle screen shake
    if (shakeTimer > 0) {
      const s = 6 * (shakeTimer / 0.35);
      ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
    }

    // Background vignette
    const bgGrad = ctx.createRadialGradient(
      canvas.width / 2,
      canvas.height / 2,
      120,
      canvas.width / 2,
      canvas.height / 2,
      540
    );
    bgGrad.addColorStop(0, "#121d2f");
    bgGrad.addColorStop(1, "#090e17");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Study countdown progress bar at top of board
    if (mode === "study" || pulseTimer > 0) {
      const barW = BOARD_W;
      const barY = OFFSET_Y - 18;
      ctx.fillStyle = "rgba(255,255,255,0.08)";
      roundRect(OFFSET_X, barY, barW, 6, 3);
      ctx.fill();

      const ratio = mode === "study" ? Math.max(0, studyTimer / studyDuration) : Math.max(0, pulseTimer / 1.05);
      ctx.fillStyle = mode === "study" ? "#fbbf24" : "#38bdf8";
      roundRect(OFFSET_X, barY, barW * ratio, 6, 3);
      ctx.fill();
    }

    // Outer arena perimeter walls (top-down enclosed room)
    ctx.fillStyle = "#1b283d";
    ctx.strokeStyle = "#334c70";
    ctx.lineWidth = 2;
    roundRect(OFFSET_X - 14, OFFSET_Y - 14, BOARD_W + 28, BOARD_H + 28, 14);
    ctx.fill();
    ctx.stroke();

    // Inner recessed floor border
    ctx.fillStyle = "#0b121e";
    ctx.strokeStyle = "#263a57";
    ctx.lineWidth = 2;
    roundRect(OFFSET_X - 2, OFFSET_Y - 2, BOARD_W + 4, BOARD_H + 4, 8);
    ctx.fill();
    ctx.stroke();

    // Perimeter corner rivets for tactical readability
    const corners = [
      [OFFSET_X - 8, OFFSET_Y - 8],
      [OFFSET_X + BOARD_W + 8, OFFSET_Y - 8],
      [OFFSET_X - 8, OFFSET_Y + BOARD_H + 8],
      [OFFSET_X + BOARD_W + 8, OFFSET_Y + BOARD_H + 8],
    ];
    ctx.fillStyle = "#48658f";
    for (const [cx, cy] of corners) {
      ctx.beginPath();
      ctx.arc(cx, cy, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw grid tiles
    const showVision = mode === "study" || mode === "caught" || pulseTimer > 0;
    const visionAlpha =
      mode === "study"
        ? 0.34 + 0.12 * Math.sin(time * 8)
        : mode === "caught"
          ? 0.42
          : Math.min(0.38, pulseTimer * 0.45);

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const px = OFFSET_X + x * TILE;
        const py = OFFSET_Y + y * TILE;
        const k = keyOf(x, y);

        // Checker floor
        ctx.fillStyle = (x + y) % 2 === 0 ? "#131e30" : "#101a2a";
        ctx.fillRect(px + 1, py + 1, TILE - 2, TILE - 2);

        // Subtle center dot on walkable tiles for crisp grid readability
        if (!walls.has(k)) {
          ctx.fillStyle = "rgba(148, 163, 184, 0.11)";
          ctx.beginPath();
          ctx.arc(px + TILE / 2, py + TILE / 2, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }

        // Guard danger zone overlay
        if (!walls.has(k) && dangerTiles.has(k) && (showVision || revealedDanger.has(k))) {
          const alpha = revealedDanger.has(k) ? 0.55 : visionAlpha;
          ctx.fillStyle = `rgba(244, 63, 94, ${alpha})`;
          roundRect(px + 3, py + 3, TILE - 6, TILE - 6, 6);
          ctx.fill();
          ctx.strokeStyle = `rgba(251, 113, 133, ${Math.min(1, alpha + 0.25)})`;
          ctx.lineWidth = 1.5;
          roundRect(px + 3, py + 3, TILE - 6, TILE - 6, 6);
          ctx.stroke();
        }
      }
    }

    // Draw repeating timed security-light hazards with clear timing rings
    for (const h of timedHazards) {
      const hx = OFFSET_X + h.x * TILE;
      const hy = OFFSET_Y + h.y * TILE;
      const cx = hx + TILE / 2;
      const cy = hy + TILE / 2;

      ctx.save();
      if (h.state === "active") {
        const pulse = 0.5 + 0.5 * Math.sin(time * 18);
        ctx.fillStyle = `rgba(244, 63, 94, ${0.42 + pulse * 0.2})`;
        roundRect(hx + 5, hy + 5, TILE - 10, TILE - 10, 8);
        ctx.fill();
        ctx.strokeStyle = "#fb7185";
        ctx.lineWidth = 2.5;
        roundRect(hx + 5, hy + 5, TILE - 10, TILE - 10, 8);
        ctx.stroke();
      } else if (h.state === "warn") {
        const blink = 0.5 + 0.5 * Math.sin(time * 22);
        ctx.fillStyle = `rgba(251, 191, 36, ${0.18 + blink * 0.16})`;
        roundRect(hx + 5, hy + 5, TILE - 10, TILE - 10, 8);
        ctx.fill();
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 2;
        roundRect(hx + 5, hy + 5, TILE - 10, TILE - 10, 8);
        ctx.stroke();
      } else {
        ctx.strokeStyle = "rgba(148, 163, 184, 0.28)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        roundRect(hx + 7, hy + 7, TILE - 14, TILE - 14, 7);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Radial timing ring showing exact cycle progress
      const r = 13;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(15, 23, 42, 0.7)";
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * h.progress);
      ctx.strokeStyle = h.state === "active" ? "#f43f5e" : h.state === "warn" ? "#fbbf24" : "#38bdf8";
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = h.state === "active" ? "#ffe4e6" : h.state === "warn" ? "#fef08a" : "#94a3b8";
      ctx.font = "800 10px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(h.state === "active" ? "ON" : h.state === "warn" ? "!" : "SAFE", cx, cy);
      ctx.restore();
    }

    // Draw interior walls & sight-blocking obstacles with cast shadows and bevels
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const k = keyOf(x, y);
        if (!walls.has(k)) continue;
        const px = OFFSET_X + x * TILE;
        const py = OFFSET_Y + y * TILE;

        // Ground shadow to emphasize solid height
        ctx.fillStyle = "rgba(3, 7, 14, 0.55)";
        roundRect(px + 7, py + 9, TILE - 8, TILE - 8, 8);
        ctx.fill();

        // Wall base
        ctx.fillStyle = "#1e2c40";
        ctx.strokeStyle = "#3b5478";
        ctx.lineWidth = 1.5;
        roundRect(px + 3, py + 3, TILE - 6, TILE - 6, 7);
        ctx.fill();
        ctx.stroke();

        // Beveled top cap
        ctx.fillStyle = "#2d415e";
        roundRect(px + 5, py + 4, TILE - 10, TILE - 16, 6);
        ctx.fill();

        // Inner panel detail (cross brace / sight-block cue)
        ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(px + 13, py + 12);
        ctx.lineTo(px + TILE - 13, py + TILE - 20);
        ctx.moveTo(px + TILE - 13, py + 12);
        ctx.lineTo(px + 13, py + TILE - 20);
        ctx.stroke();
      }
    }

    // Draw exit gate
    {
      const ex = OFFSET_X + exitPos.x * TILE + TILE / 2;
      const ey = OFFSET_Y + exitPos.y * TILE + TILE / 2;
      const unlocked = level === 1 || player.hasKey;
      const glow = 0.2 + 0.12 * Math.sin(time * 5);

      ctx.fillStyle = unlocked ? `rgba(52, 211, 153, ${glow + 0.15})` : "rgba(100, 116, 139, 0.16)";
      roundRect(OFFSET_X + exitPos.x * TILE + 8, OFFSET_Y + exitPos.y * TILE + 8, TILE - 16, TILE - 16, 10);
      ctx.fill();

      ctx.strokeStyle = unlocked ? "#34d399" : "#475569";
      ctx.lineWidth = 3;
      roundRect(OFFSET_X + exitPos.x * TILE + 12, OFFSET_Y + exitPos.y * TILE + 12, TILE - 24, TILE - 24, 8);
      ctx.stroke();

      ctx.fillStyle = unlocked ? "#34d399" : "#64748b";
      ctx.font = "bold 11px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(unlocked ? "EXIT" : "LOCK", ex, ey);
    }

    // Draw golden key
    if (!player.hasKey) {
      const kx = OFFSET_X + keyPos.x * TILE + TILE / 2;
      const ky = OFFSET_Y + keyPos.y * TILE + TILE / 2 + Math.sin(time * 4.5) * 3;
      ctx.save();
      ctx.translate(kx, ky);
      ctx.shadowColor = "rgba(251, 191, 36, 0.7)";
      ctx.shadowBlur = 12;
      ctx.strokeStyle = "#fbbf24";
      ctx.fillStyle = "#fde68a";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(-6, 0, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.lineTo(15, 0);
      ctx.moveTo(10, 0);
      ctx.lineTo(10, 6);
      ctx.moveTo(14, 0);
      ctx.lineTo(14, 5);
      ctx.stroke();
      ctx.restore();
    }

    // Draw guards
    for (const g of guards) {
      const gx = OFFSET_X + g.x * TILE + TILE / 2;
      const gy = OFFSET_Y + g.y * TILE + TILE / 2;
      const angle = Math.atan2(g.dy, g.dx);

      ctx.save();
      ctx.translate(gx, gy);

      // Subtle silhouette in stealth mode so players know where guards stand
      ctx.fillStyle = mode === "stealth" && pulseTimer <= 0 ? "rgba(244, 63, 94, 0.55)" : "#f43f5e";
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "#ffe4e6";
      ctx.lineWidth = 2;
      ctx.stroke();

      // Facing direction visor
      ctx.rotate(angle);
      ctx.fillStyle = "#fff1f2";
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(5, -7);
      ctx.lineTo(5, 7);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }

    // Draw visible patrol area & route for the patrolling guard
    if (patrolGuard.route.length >= 2) {
      const xs = patrolGuard.route.map((p) => p.x);
      const ys = patrolGuard.route.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);

      // Subtle shaded patrol area outline
      ctx.save();
      ctx.fillStyle = "rgba(251, 146, 60, 0.05)";
      roundRect(
        OFFSET_X + minX * TILE + 6,
        OFFSET_Y + minY * TILE + 6,
        (maxX - minX + 1) * TILE - 12,
        (maxY - minY + 1) * TILE - 12,
        10
      );
      ctx.fill();

      // Dashed patrol route loop
      ctx.strokeStyle = "rgba(251, 146, 60, 0.52)";
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      patrolGuard.route.forEach((wp, i) => {
        const wx = OFFSET_X + (wp.x + 0.5) * TILE;
        const wy = OFFSET_Y + (wp.y + 0.5) * TILE;
        if (i === 0) ctx.moveTo(wx, wy);
        else ctx.lineTo(wx, wy);
      });
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      // Waypoint markers
      for (let i = 0; i < patrolGuard.route.length; i++) {
        const wp = patrolGuard.route[i];
        const wx = OFFSET_X + (wp.x + 0.5) * TILE;
        const wy = OFFSET_Y + (wp.y + 0.5) * TILE;
        ctx.fillStyle = i === 0 ? "#fbbf24" : "rgba(251, 146, 60, 0.85)";
        ctx.beginPath();
        ctx.arc(wx, wy, i === 0 ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Draw player (continuous position with facing indicator)
    {
      const px = OFFSET_X + player.x * TILE;
      const py = OFFSET_Y + player.y * TILE;
      ctx.save();
      ctx.translate(px, py);
      ctx.shadowColor = "rgba(56, 189, 248, 0.65)";
      ctx.shadowBlur = 14;
      ctx.fillStyle = "#38bdf8";
      ctx.beginPath();
      ctx.arc(0, 0, PLAYER_RADIUS * TILE, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#e0f2fe";
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Facing chevron so direction is always readable
      ctx.save();
      ctx.rotate(player.angle);
      ctx.fillStyle = "#e0f2fe";
      ctx.beginPath();
      ctx.moveTo(PLAYER_RADIUS * TILE - 3, 0);
      ctx.lineTo(2, -5.5);
      ctx.lineTo(2, 5.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Key halo indicator on player
      if (player.hasKey) {
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, PLAYER_RADIUS * TILE + 5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Draw moving patrol guard sprite/shape
    {
      const gx = OFFSET_X + patrolGuard.x * TILE;
      const gy = OFFSET_Y + patrolGuard.y * TILE;
      ctx.save();
      ctx.translate(gx, gy);

      // Soft alert halo around patrolling guard
      ctx.fillStyle = patrolGuard.scanning ? "rgba(251, 191, 36, 0.24)" : "rgba(249, 115, 22, 0.16)";
      ctx.beginPath();
      ctx.arc(0, 0, GUARD_RADIUS * TILE + (patrolGuard.scanning ? 11 : 8), 0, Math.PI * 2);
      ctx.fill();

      // Raycasted field-of-view cone clipped cleanly against walls and obstacles
      {
        const isAlerted = mode === "caught";
        const isSearching =
          patrolGuard.state === "investigate" || patrolGuard.state === "search" || patrolGuard.scanning;
        const maxDist = isSearching ? 2.3 : 1.95;
        const halfFov = isSearching ? 0.52 : 0.42;
        const rays = 32;
        const coneGrad = ctx.createRadialGradient(0, 0, 8, 0, 0, maxDist * TILE);
        if (isAlerted) {
          coneGrad.addColorStop(0, "rgba(244, 63, 94, 0.58)");
          coneGrad.addColorStop(1, "rgba(244, 63, 94, 0.08)");
        } else if (isSearching) {
          coneGrad.addColorStop(0, "rgba(251, 191, 36, 0.48)");
          coneGrad.addColorStop(1, "rgba(251, 191, 36, 0.05)");
        } else {
          coneGrad.addColorStop(0, "rgba(52, 211, 153, 0.24)");
          coneGrad.addColorStop(1, "rgba(249, 115, 22, 0.04)");
        }

        ctx.fillStyle = coneGrad;
        ctx.strokeStyle = isAlerted
          ? "rgba(244, 63, 94, 0.75)"
          : isSearching
            ? "rgba(251, 191, 36, 0.55)"
            : "rgba(52, 211, 153, 0.35)";
        ctx.lineWidth = isAlerted ? 2 : 1.25;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        for (let i = 0; i <= rays; i++) {
          const a = patrolGuard.angle - halfFov + (halfFov * 2 * i) / rays;
          const hit = castRayToWalls(patrolGuard.x, patrolGuard.y, a, maxDist);
          ctx.lineTo((hit.x - patrolGuard.x) * TILE, (hit.y - patrolGuard.y) * TILE);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Guard body
      ctx.fillStyle = "#f97316";
      ctx.strokeStyle = "#ffedd5";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, GUARD_RADIUS * TILE, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Facing direction visor
      ctx.rotate(patrolGuard.angle);
      ctx.fillStyle = "#fff7ed";
      ctx.beginPath();
      ctx.moveTo(GUARD_RADIUS * TILE - 3, 0);
      ctx.lineTo(2, -6);
      ctx.lineTo(2, 6);
      ctx.closePath();
      ctx.fill();

      // State indicator badge above guard when investigating or searching
      ctx.restore();
      if (patrolGuard.state === "investigate" || patrolGuard.state === "search") {
        ctx.save();
        ctx.translate(gx, gy - GUARD_RADIUS * TILE - 12);
        ctx.fillStyle = patrolGuard.state === "investigate" ? "#f43f5e" : "#fbbf24";
        ctx.font = "800 13px Segoe UI, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(patrolGuard.state === "investigate" ? "!" : "?", 0, 0);
        ctx.restore();
      }
      ctx.save();
      ctx.translate(gx, gy);

      ctx.restore();
    }

    // Draw last known player location marker remembered by the guard
    if (lastKnownPos) {
      const lx = OFFSET_X + lastKnownPos.x * TILE;
      const ly = OFFSET_Y + lastKnownPos.y * TILE;
      const gx = OFFSET_X + patrolGuard.x * TILE;
      const gy = OFFSET_Y + patrolGuard.y * TILE;
      const pulse = 0.5 + 0.5 * Math.sin(time * 6);

      ctx.save();
      // Dashed memory line from guard to last known location while alerted
      if (mode === "caught") {
        ctx.strokeStyle = "rgba(251, 191, 36, 0.55)";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(lx, ly);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Pulsing outer ring
      ctx.strokeStyle = `rgba(251, 191, 36, ${0.45 + pulse * 0.45})`;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(lx, ly, 16 + pulse * 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Translucent marker fill
      ctx.fillStyle = "rgba(251, 191, 36, 0.16)";
      ctx.beginPath();
      ctx.arc(lx, ly, 15, 0, Math.PI * 2);
      ctx.fill();

      // Crosshair lines
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(lx - 10, ly);
      ctx.lineTo(lx + 10, ly);
      ctx.moveTo(lx, ly - 10);
      ctx.lineTo(lx, ly + 10);
      ctx.stroke();

      // Center dot
      ctx.fillStyle = "#f43f5e";
      ctx.beginPath();
      ctx.arc(lx, ly, 3.5, 0, Math.PI * 2);
      ctx.fill();

      // Crisp label badge
      ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      roundRect(lx - 19, ly - 32, 38, 15, 4);
      ctx.fill();
      ctx.fillStyle = "#fbbf24";
      ctx.font = "800 9px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("? LKL", lx, ly - 24.5);
      ctx.restore();
    }

    // Draw subtle on-screen tutorial labels & objective on Level 1
    if (level === 1 && mode !== "menu") {
      ctx.save();
      ctx.font = "800 10px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      const drawCallout = (gx, gy, text, color) => {
        const cx = OFFSET_X + (gx + 0.5) * TILE;
        const cy = OFFSET_Y + (gy + 0.5) * TILE;
        ctx.fillStyle = "rgba(11, 18, 30, 0.82)";
        const w = Math.max(46, text.length * 7.2);
        roundRect(cx - w / 2, cy - 10, w, 20, 6);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        roundRect(cx - w / 2, cy - 10, w, 20, 6);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fillText(text, cx, cy);
      };

      // Contextual teaching cues on the arena floor
      drawCallout(1, 3, "MOVE", "#38bdf8");
      drawCallout(2, 2, "HIDE", "#34d399");
      if (!player.hasKey) {
        drawCallout(5, 2, "KEY", "#fbbf24");
      } else {
        drawCallout(8, 3, "EXIT →", "#34d399");
      }

      // Clear objective banner along the bottom of the board frame
      const objText = "OBJECTIVE: Avoid the guard and reach the glowing green EXIT";
      ctx.fillStyle = "rgba(11, 18, 30, 0.9)";
      roundRect(OFFSET_X + 90, OFFSET_Y + BOARD_H + 18, BOARD_W - 180, 22, 6);
      ctx.fill();
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "700 11px Segoe UI, sans-serif";
      ctx.fillText(objText, OFFSET_X + BOARD_W / 2, OFFSET_Y + BOARD_H + 29);
      ctx.restore();
    }

    // Draw particles
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Draw floating texts
    for (const f of floats) {
      ctx.globalAlpha = Math.max(0, f.life);
      ctx.fillStyle = f.color;
      ctx.font = "800 15px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;

    // Crisp in-canvas level transition banner when a level is cleared
    if (mode === "cleared") {
      ctx.save();
      ctx.fillStyle = "rgba(7, 11, 18, 0.58)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const bx = canvas.width / 2 - 175;
      const by = canvas.height / 2 - 48;
      ctx.fillStyle = "rgba(15, 23, 42, 0.94)";
      ctx.strokeStyle = "#34d399";
      ctx.lineWidth = 2.5;
      roundRect(bx, by, 350, 96, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#34d399";
      ctx.font = "800 22px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`LEVEL ${level} COMPLETE!`, canvas.width / 2, canvas.height / 2 - 16);

      ctx.fillStyle = "#e2e8f0";
      ctx.font = "600 13px Segoe UI, sans-serif";
      ctx.fillText(`Entering Level ${level + 1}...`, canvas.width / 2, canvas.height / 2 + 18);
      ctx.restore();
    }

    ctx.restore();
  }

  let lastTs = performance.now();
  function loop(ts) {
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    time += dt;

    // Continuous smooth player movement & wall/bounds collision
    updatePlayerMovement(dt);
    // Repeating timed security-light hazards
    updateTimedHazards();
    // Moving patrol guard along its route
    updatePatrolGuard(dt);

    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);
    if (pulseTimer > 0) pulseTimer = Math.max(0, pulseTimer - dt);

    if (mode === "study") {
      studyTimer -= dt;
      if (studyTimer <= 0) {
        studyTimer = 0;
        mode = "stealth";
      }
      updateHUD();
    } else if (mode === "stealth") {
      levelElapsed += dt;
      if (timerDisplay) timerDisplay.textContent = `TIME ${levelElapsed.toFixed(1)}s`;
    } else if (mode === "caught") {
      phaseTransitionTimer -= dt;
      if (phaseTransitionTimer <= 0) {
        if (lives <= 0) {
          showGameOver();
        } else {
          // Reset player & give another study glimpse
          startLevel(level);
        }
      }
    } else if (mode === "cleared") {
      phaseTransitionTimer -= dt;
      if (phaseTransitionTimer <= 0) {
        if (level >= 2) {
          showVictory();
        } else {
          startLevel(level + 1);
        }
      }
    }

    // Update particles & floating text
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }
    for (let i = floats.length - 1; i >= 0; i--) {
      const f = floats[i];
      f.y -= 28 * dt;
      f.life -= dt * 1.1;
      if (f.life <= 0) floats.splice(i, 1);
    }

    draw();
    requestAnimationFrame(loop);
  }

  // Init preview board behind start overlay
  generateLevel(1);
  updateHUD();
  requestAnimationFrame(loop);
})();
