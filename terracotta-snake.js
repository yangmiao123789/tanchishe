/* eslint-disable no-magic-numbers */
(() => {
  "use strict";

  /**
   * 兵马俑版贪吃蛇
   * - 画布：600×400
   * - 网格：20×20（30列×20行）
   * - 面向低龄：速度 150ms/步 + 新手模式
   *
   * 维护约定：
   * - “坐标”均为网格坐标（整数），绘制时再乘 gridSize
   * - 所有随机生成都要避开 snake 身体与现有道具
   */

  const CANVAS_W = 600;
  const CANVAS_H = 400;
  const GRID_SIZE = 20;
  const COLS = 30;
  const ROWS = 20;
  const STEP_MS = 150;

  const COLORS = {
    soil: "#D2B48C",
    soilDeep: "#C6A77A",
    grid: "rgba(139, 69, 19, 0.35)",
    head: "#FF4444",
    bodyA: "#C0A080",
    bodyB: "#8B5A2B",
    eye: "#FFFFFF",
    eyeDot: "#1f2937",
    uiDark: "rgba(36, 24, 15, 0.72)",
  };

  const GameState = {
    READY: "ready",
    PLAYING: "playing",
    PAUSED: "paused",
    GAME_OVER: "over",
  };

  const foodTypes = [
    { name: "俑头", emoji: "🏺", points: 10 },
    { name: "陶片", emoji: "🧱", points: 5 },
    { name: "铜车马零件", emoji: "⚙️", points: 15 },
  ];

  const powerUps = [
    { name: "小刷子", emoji: "🪥", kind: "brush", effect: "蛇身缩短2格", duration: "instant" },
    { name: "胶水", emoji: "🧴", kind: "glue", effect: "穿墙一次", duration: "nextMove" },
  ];

  const shaanxiPhrases = {
    eat: ["嘹咋咧！", "美得很！", "嫽！"],
    powerUp: ["额滴神呀！", "太忒了！"],
    gameOver: ["再来一哈！", "莫马达！"],
  };

  function randInt(maxExclusive) {
    return Math.floor(Math.random() * maxExclusive);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function sameCell(a, b) {
    return a.x === b.x && a.y === b.y;
  }

  function cellKey(c) {
    return `${c.x},${c.y}`;
  }

  function pickRandom(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  function hexToRgb(hex) {
    const m = hex.replace("#", "");
    const r = parseInt(m.slice(0, 2), 16);
    const g = parseInt(m.slice(2, 4), 16);
    const b = parseInt(m.slice(4, 6), 16);
    return { r, g, b };
  }

  function mixHex(a, b, t) {
    const A = hexToRgb(a);
    const B = hexToRgb(b);
    const r = Math.round(lerp(A.r, B.r, t));
    const g = Math.round(lerp(A.g, B.g, t));
    const bl = Math.round(lerp(A.b, B.b, t));
    return `rgb(${r},${g},${bl})`;
  }

  class TinyAudio {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.enabled = true;
      this._unlocked = false;
    }

    ensure() {
      if (this.ctx) return;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.25;
      this.master.connect(this.ctx.destination);
    }

    async unlock() {
      this.ensure();
      if (!this.ctx || this._unlocked) return;
      try {
        if (this.ctx.state === "suspended") await this.ctx.resume();
        this._unlocked = true;
      } catch {
        // 浏览器限制下，解锁失败则静音继续
      }
    }

    beep({ freq = 440, dur = 0.06, type = "sine", vol = 0.8 } = {}) {
      if (!this.enabled) return;
      this.ensure();
      if (!this.ctx || !this.master) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(vol, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    noise({ dur = 0.08, vol = 0.6 } = {}) {
      if (!this.enabled) return;
      this.ensure();
      if (!this.ctx || !this.master) return;
      const now = this.ctx.currentTime;
      const bufferSize = Math.floor(this.ctx.sampleRate * dur);
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * 0.7;
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(vol, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(gain);
      gain.connect(this.master);
      src.start(now);
      src.stop(now + dur + 0.02);
    }
  }

  class TerracottaSnake {
    constructor() {
      this.canvas = document.getElementById("gameCanvas");
      this.ctx = this.canvas.getContext("2d", { alpha: false });
      this.gridSize = GRID_SIZE;
      this.cols = COLS;
      this.rows = ROWS;

      this.state = GameState.READY;
      this.direction = "right";
      this.pendingDirection = "right";
      this.snake = [];
      this.food = null;
      this.score = 0;
      this.progress = 0; // 0..100
      this.best = Number(localStorage.getItem("terracotta-snake-best") || "0");

      this.powerUpOnBoard = null; // {x,y, def}
      this.toolsCollected = []; // list of kinds collected
      this.nextToolScore = 50;
      this.glueCharged = false; // “穿墙一次”状态（下次撞墙时触发）

      this.kidMode = false;
      this.loop = null;
      this.stepMs = STEP_MS;

      this.effects = {
        particles: [],
        screenFade: 0,
        wobbleT: 0,
      };

      this.ui = {
        progressValue: document.getElementById("progressValue"),
        scoreValue: document.getElementById("scoreValue"),
        toolsValue: document.getElementById("toolsValue"),
        toolsDetail: document.getElementById("toolsDetail"),
        bestValue: document.getElementById("bestValue"),
        overlay: document.getElementById("overlay"),
        startBtn: document.getElementById("startBtn"),
        pauseBtn: document.getElementById("pauseBtn"),
        kidMode: document.getElementById("kidMode"),
      };

      this.audio = new TinyAudio();

      this.initGame();
      this.bindEvents();
      this.draw();
    }

    initGame() {
      // 蛇初始位置：画布中央，长度 3
      const cx = Math.floor(this.cols / 2);
      const cy = Math.floor(this.rows / 2);
      this.snake = [
        { x: cx, y: cy },
        { x: cx - 1, y: cy },
        { x: cx - 2, y: cy },
      ];
      this.direction = "right";
      this.pendingDirection = "right";
      this.score = 0;
      this.progress = 0;
      this.powerUpOnBoard = null;
      this.toolsCollected = [];
      this.nextToolScore = 50;
      this.glueCharged = false;
      this.effects.particles = [];
      this.effects.screenFade = 0;
      this.effects.wobbleT = 0;
      this.food = this.generateFood();

      this.ui.bestValue.textContent = String(this.best);
      this.syncUI();
      this.setOverlayVisible(true);
      this.ui.pauseBtn.disabled = true;
      this.ui.pauseBtn.textContent = "暂停";
    }

    bindEvents() {
      this.ui.startBtn.addEventListener("click", async () => {
        await this.audio.unlock();
        this.start();
      });

      this.ui.pauseBtn.addEventListener("click", () => {
        if (this.state === GameState.PLAYING) this.pause();
        else if (this.state === GameState.PAUSED) this.resume();
      });

      this.ui.kidMode.addEventListener("change", (e) => {
        this.kidMode = Boolean(e.target.checked);
      });

      window.addEventListener(
        "keydown",
        (e) => {
          const key = e.key;
          if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(key)) {
            e.preventDefault();
          }

          if (key === " ") {
            if (this.state === GameState.READY || this.state === GameState.GAME_OVER) {
              this.ui.startBtn.click();
              return;
            }
            if (this.state === GameState.PLAYING) this.pause();
            else if (this.state === GameState.PAUSED) this.resume();
            return;
          }

          if (key === "ArrowUp") this.setDirection("up");
          else if (key === "ArrowDown") this.setDirection("down");
          else if (key === "ArrowLeft") this.setDirection("left");
          else if (key === "ArrowRight") this.setDirection("right");
        },
        { passive: false }
      );

      const mobile = document.querySelector(".mobile-controls");
      if (mobile) {
        const bind = (selector, dir) => {
          const btn = mobile.querySelector(selector);
          if (!btn) return;
          btn.addEventListener("pointerdown", async (e) => {
            e.preventDefault();
            await this.audio.unlock();
            if (this.state === GameState.READY) this.start();
            this.setDirection(dir);
          });
        };
        bind(".up", "up");
        bind(".down", "down");
        bind(".left", "left");
        bind(".right", "right");
      }
    }

    setOverlayVisible(visible) {
      this.ui.overlay.classList.toggle("hidden", !visible);
    }

    setDirection(dir) {
      // 防止反向移动：以上一“已生效方向”为准
      const cur = this.direction;
      if (
        (cur === "up" && dir === "down") ||
        (cur === "down" && dir === "up") ||
        (cur === "left" && dir === "right") ||
        (cur === "right" && dir === "left")
      )
        return;
      this.pendingDirection = dir;
    }

    start() {
      if (this.state === GameState.PLAYING) return;
      if (this.state === GameState.PAUSED) return this.resume();

      if (this.state === GameState.GAME_OVER) {
        this.initGame();
      }

      this.state = GameState.PLAYING;
      this.setOverlayVisible(false);
      this.ui.pauseBtn.disabled = false;
      this.scheduleLoop();
    }

    pause() {
      if (this.state !== GameState.PLAYING) return;
      this.state = GameState.PAUSED;
      this.ui.pauseBtn.textContent = "继续";
      this.setOverlayVisible(true);
    }

    resume() {
      if (this.state !== GameState.PAUSED) return;
      this.state = GameState.PLAYING;
      this.ui.pauseBtn.textContent = "暂停";
      this.setOverlayVisible(false);
    }

    stopGameOver() {
      this.state = GameState.GAME_OVER;
      this.ui.pauseBtn.disabled = true;
      this.ui.pauseBtn.textContent = "暂停";
      this.setOverlayVisible(true);
      this.effects.screenFade = 0;
    }

    scheduleLoop() {
      if (this.loop) clearInterval(this.loop);
      this.loop = setInterval(() => {
        if (this.state !== GameState.PLAYING) return;
        this.step();
      }, this.stepMs);
    }

    generateFood() {
      const occupied = new Set(this.snake.map(cellKey));
      if (this.powerUpOnBoard) occupied.add(cellKey(this.powerUpOnBoard));
      while (true) {
        const pos = { x: randInt(this.cols), y: randInt(this.rows) };
        if (!occupied.has(cellKey(pos))) {
          const type = pickRandom(foodTypes);
          return { ...pos, type };
        }
      }
    }

    maybeSpawnPowerUp() {
      if (this.powerUpOnBoard) return;
      if (this.score < this.nextToolScore) return;

      const occupied = new Set(this.snake.map(cellKey));
      occupied.add(cellKey(this.food));
      while (true) {
        const pos = { x: randInt(this.cols), y: randInt(this.rows) };
        if (!occupied.has(cellKey(pos))) {
          const def = pickRandom(powerUps);
          this.powerUpOnBoard = { ...pos, def };
          this.nextToolScore += 50;
          return;
        }
      }
    }

    speakPhrase(type) {
      const list = shaanxiPhrases[type];
      if (!list || !list.length) return;
      if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") return;

      const phrase = list[Math.floor(Math.random() * list.length)];
      try {
        const u = new SpeechSynthesisUtterance(phrase);
        u.lang = "zh-CN";
        u.rate = 0.98;
        u.pitch = 1.05;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(u);
      } catch {
        // 某些环境禁用语音合成，不影响游戏运行
      }
    }

    addParticles(atCell, kind) {
      const baseX = (atCell.x + 0.5) * this.gridSize;
      const baseY = (atCell.y + 0.5) * this.gridSize;
      const n = kind === "power" ? 18 : 14;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 1.2 + Math.random() * 2.6;
        this.effects.particles.push({
          x: baseX,
          y: baseY,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          life: 22 + randInt(10),
          max: 28,
          color: kind === "power" ? "rgba(255,68,68,0.9)" : "rgba(139,69,19,0.9)",
        });
      }
    }

    applyPowerUp(def) {
      this.toolsCollected.push(def.kind);
      if (def.kind === "brush") {
        // 缩短 2 格，但保留至少 3 格（太短会失去“蛇”的手感）
        const minLen = 3;
        const target = Math.max(minLen, this.snake.length - 2);
        this.snake = this.snake.slice(0, target);
      } else if (def.kind === "glue") {
        this.glueCharged = true;
      }
      this.syncUI();
    }

    tryConsumePowerUp(newHead) {
      if (!this.powerUpOnBoard) return false;
      if (!sameCell(newHead, this.powerUpOnBoard)) return false;
      const def = this.powerUpOnBoard.def;
      this.powerUpOnBoard = null;
      this.addParticles(newHead, "power");
      this.applyPowerUp(def);
      this.speakPhrase("powerUp");
      this.audio.beep({ freq: 640, dur: 0.06, type: "triangle", vol: 0.85 });
      this.audio.beep({ freq: 860, dur: 0.05, type: "triangle", vol: 0.75 });
      return true;
    }

    step() {
      // 轻微“踩土”沙沙声（低频噪声，且隔步播放避免吵）
      this.effects.wobbleT += 1;
      if (this.effects.wobbleT % 2 === 0) this.audio.noise({ dur: 0.03, vol: 0.06 });

      this.direction = this.pendingDirection;
      const dir = this.direction;
      const delta =
        dir === "up" ? { x: 0, y: -1 } : dir === "down" ? { x: 0, y: 1 } : dir === "left" ? { x: -1, y: 0 } : { x: 1, y: 0 };

      const head = this.snake[0];
      let newHead = { x: head.x + delta.x, y: head.y + delta.y };

      // 撞墙逻辑：标准模式 => 结束；新手模式 => 缩短 2 格
      const outOfBounds = newHead.x < 0 || newHead.x >= this.cols || newHead.y < 0 || newHead.y >= this.rows;
      if (outOfBounds) {
        if (this.glueCharged) {
          // 胶水：下次穿墙一次（直接从另一边出来）
          this.glueCharged = false;
          if (newHead.x < 0) newHead.x = this.cols - 1;
          else if (newHead.x >= this.cols) newHead.x = 0;
          if (newHead.y < 0) newHead.y = this.rows - 1;
          else if (newHead.y >= this.rows) newHead.y = 0;
          this.audio.beep({ freq: 520, dur: 0.05, type: "square", vol: 0.45 });
          this.audio.beep({ freq: 390, dur: 0.06, type: "square", vol: 0.35 });
        } else if (this.kidMode) {
          // 新手：撞墙不结束，缩短 2 格并回弹（不移动到墙外）
          this.audio.beep({ freq: 160, dur: 0.08, type: "sawtooth", vol: 0.3 });
          this.shrinkSnake(2);
          // 回弹：保持原方向不变，但不推进
          this.syncUI();
          this.draw();
          return;
        } else {
          this.onGameOver();
          return;
        }
      }

      // 撞自己：直接结束（对孩子来说也比较直观）
      const hitSelf = this.snake.some((seg) => seg.x === newHead.x && seg.y === newHead.y);
      if (hitSelf) {
        this.onGameOver();
        return;
      }

      const ateFood = sameCell(newHead, this.food);

      // 先推进蛇头
      this.snake.unshift(newHead);

      // 道具拾取不占用“吃食物”的规则
      this.tryConsumePowerUp(newHead);

      if (ateFood) {
        const pts = this.food.type.points;
        this.score += pts;
        this.progress = clamp(Math.floor((this.score / 100) * 100), 0, 100);
        this.addParticles(newHead, "food");
        this.speakPhrase("eat");
        this.audio.beep({ freq: 740, dur: 0.05, type: "sine", vol: 0.55 });
        this.audio.beep({ freq: 980, dur: 0.05, type: "sine", vol: 0.45 });

        // 生成新食物（确保不在蛇身上）
        this.food = this.generateFood();
      } else {
        // 没吃到食物：尾巴前进
        this.snake.pop();
      }

      // 分数达到阈值：刷新“修复工具”
      this.maybeSpawnPowerUp();

      if (this.score > this.best) {
        this.best = this.score;
        localStorage.setItem("terracotta-snake-best", String(this.best));
      }

      this.syncUI();
      this.draw();
    }

    shrinkSnake(n) {
      const minLen = 3;
      const target = Math.max(minLen, this.snake.length - n);
      this.snake = this.snake.slice(0, target);
      if (this.snake.length <= minLen && !this.kidMode) {
        this.onGameOver();
      }
    }

    onGameOver() {
      this.speakPhrase("gameOver");
      // 低沉号角：两段低频
      this.audio.beep({ freq: 110, dur: 0.12, type: "sawtooth", vol: 0.22 });
      this.audio.beep({ freq: 98, dur: 0.14, type: "sawtooth", vol: 0.18 });
      this.stopGameOver();
    }

    syncUI() {
      this.ui.scoreValue.textContent = String(this.score);
      this.ui.progressValue.textContent = String(this.progress);
      this.ui.bestValue.textContent = String(this.best);
      this.ui.toolsValue.textContent = String(this.toolsCollected.length);
      const detail = [];
      const brushCount = this.toolsCollected.filter((k) => k === "brush").length;
      const glueCount = this.toolsCollected.filter((k) => k === "glue").length;
      if (brushCount) detail.push(`小刷子×${brushCount}`);
      if (glueCount) detail.push(`胶水×${glueCount}`);
      if (this.glueCharged) detail.push("胶水已上膛（下次可穿墙）");
      this.ui.toolsDetail.textContent = detail.length ? `（${detail.join("，")}）` : "（暂无）";
    }

    drawBackground() {
      const ctx = this.ctx;
      ctx.fillStyle = COLORS.soil;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // 土坑微渐变
      const g = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
      g.addColorStop(0, "rgba(255,255,255,0.08)");
      g.addColorStop(1, "rgba(0,0,0,0.06)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // 网格线：浅棕色半透明虚线
      ctx.save();
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 6]);
      for (let x = 0; x <= CANVAS_W; x += this.gridSize) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, CANVAS_H);
        ctx.stroke();
      }
      for (let y = 0; y <= CANVAS_H; y += this.gridSize) {
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(CANVAS_W, y + 0.5);
        ctx.stroke();
      }
      ctx.restore();
    }

    drawSnake() {
      const ctx = this.ctx;
      if (!this.snake.length) return;

      // 头部
      const head = this.snake[0];
      const hx = head.x * this.gridSize;
      const hy = head.y * this.gridSize;
      this.drawRoundedCell(hx, hy, COLORS.head, 7);
      this.drawEyes(hx, hy, this.direction);

      // 身体渐变：陶俑色 -> 深陶色
      for (let i = 1; i < this.snake.length; i++) {
        const seg = this.snake[i];
        const t = i / Math.max(1, this.snake.length - 1);
        const color = mixHex(COLORS.bodyA, COLORS.bodyB, t);

        // 轻微波浪摆动：绘制时 y/x 做微小偏移，增强“活”的感觉
        const wobble = Math.sin((this.effects.wobbleT * 0.55 + i * 0.9) * 0.6) * 0.9;
        const dx = this.direction === "up" || this.direction === "down" ? wobble : 0;
        const dy = this.direction === "left" || this.direction === "right" ? wobble : 0;

        const x = seg.x * this.gridSize + dx;
        const y = seg.y * this.gridSize + dy;
        this.drawRoundedCell(x, y, color, 6, 0.95);
      }
    }

    drawRoundedCell(x, y, fill, r = 6, alpha = 1) {
      const ctx = this.ctx;
      ctx.save();
      ctx.globalAlpha = alpha;
      const pad = 2;
      const w = this.gridSize - pad * 2;
      const h = this.gridSize - pad * 2;
      const rx = x + pad;
      const ry = y + pad;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(rx + r, ry);
      ctx.lineTo(rx + w - r, ry);
      ctx.quadraticCurveTo(rx + w, ry, rx + w, ry + r);
      ctx.lineTo(rx + w, ry + h - r);
      ctx.quadraticCurveTo(rx + w, ry + h, rx + w - r, ry + h);
      ctx.lineTo(rx + r, ry + h);
      ctx.quadraticCurveTo(rx, ry + h, rx, ry + h - r);
      ctx.lineTo(rx, ry + r);
      ctx.quadraticCurveTo(rx, ry, rx + r, ry);
      ctx.closePath();
      ctx.fill();

      // 轻微描边，让陶俑更“砖感”
      ctx.strokeStyle = "rgba(36, 24, 15, 0.22)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    drawEyes(hx, hy, dir) {
      const ctx = this.ctx;
      const cx = hx + this.gridSize / 2;
      const cy = hy + this.gridSize / 2;
      const eyeR = 3.3;
      const pupilR = 1.35;

      // 根据方向把眼睛稍微“看向前方”
      const lookX = dir === "left" ? -2 : dir === "right" ? 2 : 0;
      const lookY = dir === "up" ? -2 : dir === "down" ? 2 : 0;

      const left = { x: cx - 5, y: cy - 4 };
      const right = { x: cx + 5, y: cy - 4 };

      ctx.save();
      ctx.fillStyle = COLORS.eye;
      ctx.beginPath();
      ctx.arc(left.x, left.y, eyeR, 0, Math.PI * 2);
      ctx.arc(right.x, right.y, eyeR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = COLORS.eyeDot;
      ctx.beginPath();
      ctx.arc(left.x + lookX * 0.35, left.y + lookY * 0.35, pupilR, 0, Math.PI * 2);
      ctx.arc(right.x + lookX * 0.35, right.y + lookY * 0.35, pupilR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    drawFood() {
      const ctx = this.ctx;
      const f = this.food;
      const x = f.x * this.gridSize;
      const y = f.y * this.gridSize;

      // 用“土坑小标牌”承托 emoji，让低龄儿童更易辨认
      ctx.save();
      ctx.globalAlpha = 0.98;
      this.drawRoundedCell(x, y, "rgba(255,255,255,0.35)", 6, 0.9);

      ctx.font = "16px system-ui, -apple-system, 'Segoe UI', 'Apple Color Emoji', 'Segoe UI Emoji'";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(36, 24, 15, 0.9)";
      ctx.fillText(f.type.emoji, x + this.gridSize / 2, y + this.gridSize / 2 + 1);
      ctx.restore();
    }

    drawPowerUp() {
      if (!this.powerUpOnBoard) return;
      const ctx = this.ctx;
      const p = this.powerUpOnBoard;
      const x = p.x * this.gridSize;
      const y = p.y * this.gridSize;

      // 工具用更醒目的底色
      ctx.save();
      this.drawRoundedCell(x, y, "rgba(255,68,68,0.22)", 7, 1);
      ctx.font = "16px system-ui, -apple-system, 'Segoe UI', 'Apple Color Emoji', 'Segoe UI Emoji'";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(36, 24, 15, 0.92)";
      ctx.fillText(p.def.emoji, x + this.gridSize / 2, y + this.gridSize / 2 + 1);
      ctx.restore();

      // 小浮动提示（不占主视觉）
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.font = "10px system-ui, -apple-system, 'Segoe UI'";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = "rgba(36,24,15,0.7)";
      ctx.fillText(p.def.name, x + this.gridSize / 2, y - 2);
      ctx.restore();
    }

    drawParticles() {
      const ctx = this.ctx;
      const next = [];
      for (const p of this.effects.particles) {
        const t = 1 - p.life / p.max;
        const a = 1 - t;
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.92;
        p.vy *= 0.92;
        p.vy += 0.06; // 轻微下落，像陶片碎屑
        p.life -= 1;
        if (p.life > 0) next.push(p);
      }
      this.effects.particles = next;
    }

    drawHUDNote() {
      // 游戏结束渐暗 + 完成度
      if (this.state !== GameState.GAME_OVER) return;
      const ctx = this.ctx;
      this.effects.screenFade = clamp(this.effects.screenFade + 0.03, 0, 0.72);

      ctx.save();
      ctx.fillStyle = `rgba(0,0,0,${this.effects.screenFade})`;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "bold 22px system-ui, -apple-system, 'Segoe UI'";
      ctx.fillText("考古暂停啦", CANVAS_W / 2, CANVAS_H / 2 - 16);
      ctx.font = "14px system-ui, -apple-system, 'Segoe UI'";
      ctx.fillText(`兵马俑修复完成度：${this.progress}/100`, CANVAS_W / 2, CANVAS_H / 2 + 14);
      ctx.restore();
    }

    draw() {
      this.drawBackground();
      this.drawFood();
      this.drawPowerUp();
      this.drawSnake();
      this.drawParticles();
      this.drawHUDNote();

      // 用 rAF 让粒子/渐暗更顺滑
      requestAnimationFrame(() => this.draw());
    }
  }

  window.addEventListener("load", () => {
    const game = new TerracottaSnake();
    // 让开发者调试时可在控制台访问（不影响运行）
    window.__terracottaSnake = game;
  });
})();

