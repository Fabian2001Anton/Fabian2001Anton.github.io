// Background drawings that follow the mouse. Each section picks one with data-backdrop:
//   orbit    Lotka-Volterra phase plane; the mouse is the initial value
//   network  layered neural network; nodes near the mouse fire and pass the signal on
//   kernel   5x5 convolution kernel sliding over a pixel grid
// Photos get a detection box in every section.
// Nothing runs for touch, with reduced motion, or a few seconds after the mouse rests.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const IDLE_MS = 4000;

  const canvas = document.createElement('canvas');
  canvas.className = 'backdrop';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');

  let width = 0, height = 0, accent = '', muted = '';
  const mouse = { x: 0, y: 0, inside: false, movedAt: 0 };
  const pos = { x: 0, y: 0 };
  let hovered = null;
  let clock = 0, last = 0, frame = 0;

  const scenes = {
    orbit: { draw: drawOrbit, level: 0, section: null },
    network: { draw: drawNetwork, level: 0, section: null },
    kernel: { draw: drawKernel, level: 0, section: null },
  };
  const box = { level: 0, x: 0, y: 0, w: 0, h: 0 };
  const heat = new Map();

  const ease = (dt, rate) => 1 - Math.exp(-dt * rate);
  const bell = (d2, r) => Math.exp(-d2 / (2 * r * r));
  // Repeatable pseudo-random number in [0, 1), so the network keeps its weights
  const noise = (a, b, c = 0) => {
    const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };

  function readColours() {
    const css = getComputedStyle(document.documentElement);
    accent = css.getPropertyValue('--accent').trim();
    muted = css.getPropertyValue('--muted').trim();
  }

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    width = document.documentElement.clientWidth;
    height = innerHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function dot(x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  }

  // Prey u, predators v:  u' = u(1 - v),  v' = A v(u - 1),  equilibrium (1, 1)
  const A = 0.8, U = 2.5, V = 2.3, STEP = 0.03;

  function orbitThrough(u, v) {
    // Runge-Kutta 4 in p = ln u, q = ln v, which keeps both populations positive
    const f = (p, q) => [1 - Math.exp(q), A * (Math.exp(p) - 1)];
    let p = Math.log(u), q = Math.log(v), turned = 0, angle = Math.atan2(q, p);
    const points = [[u, v]];
    for (let i = 0; i < 900 && turned < 2 * Math.PI; i++) {
      const a = f(p, q);
      const b = f(p + STEP / 2 * a[0], q + STEP / 2 * a[1]);
      const c = f(p + STEP / 2 * b[0], q + STEP / 2 * b[1]);
      const d = f(p + STEP * c[0], q + STEP * c[1]);
      p += STEP / 6 * (a[0] + 2 * b[0] + 2 * c[0] + d[0]);
      q += STEP / 6 * (a[1] + 2 * b[1] + 2 * c[1] + d[1]);
      const next = Math.atan2(q, p);
      turned += Math.abs(Math.atan2(Math.sin(next - angle), Math.cos(next - angle)));
      angle = next;
      points.push([Math.exp(p), Math.exp(q)]);
    }
    return points;
  }

  function drawOrbit(area, level) {
    const toX = u => area.left + u / U * area.width;
    const toY = v => area.bottom - v / V * area.height;
    const toU = x => Math.max((x - area.left) / area.width * U, 0.03);
    const toV = y => Math.max((area.bottom - y) / area.height * V, 0.03);

    // Direction field around the mouse
    const gap = 34, reach = 230;
    ctx.strokeStyle = accent;
    ctx.fillStyle = accent;
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.25;
    const x0 = area.left + gap / 2 + Math.floor((pos.x - reach - area.left) / gap) * gap;
    const y0 = area.top + gap / 2 + Math.floor((pos.y - reach - area.top) / gap) * gap;
    for (let x = x0; x < pos.x + reach; x += gap) {
      for (let y = y0; y < pos.y + reach; y += gap) {
        if (x < area.left || y < area.top || x > area.right || y > area.bottom) continue;
        const alpha = bell((x - pos.x) ** 2 + (y - pos.y) ** 2, 95) * 0.5 * level;
        if (alpha < 0.015) continue;
        const u = toU(x), v = toV(y);
        const dx = u * (1 - v) / U * area.width;
        const dy = -A * v * (u - 1) / V * area.height;
        const n = Math.hypot(dx, dy) || 1;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(x - dx / n * 6, y - dy / n * 6);
        ctx.lineTo(x + dx / n * 6, y + dy / n * 6);
        ctx.stroke();
      }
    }

    // Solution curve that starts at the mouse
    const curve = orbitThrough(toU(pos.x), toV(pos.y)).map(([u, v]) => [toX(u), toY(v)]);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.22 * level;
    ctx.beginPath();
    curve.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.stroke();

    // The state moving along it, with a fading tail
    const count = curve.length, head = Math.floor(clock * 45) % count, tail = Math.min(70, count - 1);
    ctx.lineWidth = 2;
    for (let i = 0; i < tail; i++) {
      const from = curve[(head - i - 1 + count) % count], to = curve[(head - i + count) % count];
      ctx.globalAlpha = 0.6 * (1 - i / tail) ** 2 * level;
      ctx.beginPath();
      ctx.moveTo(...from);
      ctx.lineTo(...to);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.8 * level;
    dot(...curve[head], 3.5);
    ctx.globalAlpha = 0.4 * level;
    dot(toX(1), toY(1), 2.5);
  }

  function drawNetwork(area, level) {
    const layers = Math.max(4, Math.round(area.width / 150));
    const dx = area.width / layers, dy = 78;
    const first = Math.max(0, Math.floor((-area.top - 200) / dy));
    const lastRow = Math.min(Math.ceil(area.height / dy), Math.ceil((height - area.top + 200) / dy));
    const nodeX = (c, r) => area.left + (c + 0.5) * dx + (noise(c, r, 1) - 0.5) * 36;
    const nodeY = (c, r) => area.top + (r + 0.5) * dy + (noise(c, r, 2) - 0.5) * 34;
    const weight = (c, r, s) => noise(c, r, 10 + s - r) * 2 - 0.7;

    let previous = null;
    for (let c = 0; c < layers; c++) {
      const now = new Map();
      for (let r = first; r < lastRow; r++) {
        const x = nodeX(c, r), y = nodeY(c, r);
        let signal = 0;
        if (previous) {
          for (let s = r - 2; s <= r + 2; s++) {
            const input = previous.get(s) || 0;
            if (input < 0.04) continue;
            const w = weight(c, r, s);
            signal += w * input;
            const alpha = Math.min(0.34, input * Math.abs(w) * 0.4) * level;
            if (alpha < 0.012) continue;
            const fromX = nodeX(c - 1, s), fromY = nodeY(c - 1, s);
            ctx.strokeStyle = ctx.fillStyle = w > 0 ? accent : muted;
            ctx.lineWidth = 0.75 + Math.abs(w);
            ctx.globalAlpha = alpha;
            ctx.beginPath();
            ctx.moveTo(fromX, fromY);
            ctx.lineTo(x, y);
            ctx.stroke();
            if (w > 0.3) {
              const t = (clock * 0.55 + noise(c, r, s)) % 1;
              ctx.globalAlpha = Math.min(0.8, alpha * 2.4) * Math.sin(Math.PI * t);
              dot(fromX + (x - fromX) * t, fromY + (y - fromY) * t, 2);
            }
          }
        }
        // ReLU of the weighted inputs, plus direct excitation by the mouse
        const near = bell((x - pos.x) ** 2 + (y - pos.y) ** 2, 95);
        const value = Math.min(1, near + 0.24 * Math.max(0, signal));
        now.set(r, value);
        if (value > 0.03) {
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.6 * value * level;
          dot(x, y, 2.5 + 3 * value);
        }
      }
      previous = now;
    }
  }

  const CELL = 30;

  function drawKernel(area, level, dt) {
    const col = Math.floor((pos.x - area.left) / CELL), row = Math.floor((pos.y - area.top) / CELL);
    if (scenes.kernel.active) {
      for (let i = -2; i <= 2; i++) {
        for (let j = -2; j <= 2; j++) {
          const key = (col + i) + ',' + (row + j);
          heat.set(key, Math.max(heat.get(key) || 0, bell(i * i + j * j, 1.2)));
        }
      }
    }
    ctx.fillStyle = accent;
    for (const [key, value] of heat) {
      const [i, j] = key.split(',').map(Number);
      ctx.globalAlpha = 0.24 * value * level;
      ctx.fillRect(area.left + i * CELL + 1, area.top + j * CELL + 1, CELL - 2, CELL - 2);
      const cooled = value * Math.exp(-dt * 2.2);
      if (cooled < 0.02) heat.delete(key); else heat.set(key, cooled);
    }
  }

  // Softly fades the drawing behind text, so it stays easy to read
  function fadeBehindText(section) {
    const far = 10000, ratio = canvas.width / width, range = document.createRange();
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 14 * ratio;
    ctx.shadowOffsetX = far * ratio;
    ctx.beginPath();
    for (const element of section.querySelectorAll('h1, h2, h3, p, .button')) {
      range.selectNodeContents(element);
      const r = range.getBoundingClientRect();
      if (r.bottom < 0 || r.top > height) continue;
      ctx.rect(r.left - far, r.top, r.width, r.height);
    }
    ctx.fill();
    ctx.restore();
  }

  // Corner brackets around a photo or link, otherwise around the kernel
  function drawBox(dt) {
    let goal = null;
    const area = scenes.kernel.section?.getBoundingClientRect();
    const target = hovered?.closest('img') || (scenes.kernel.active && hovered?.closest('a'));
    if (target) {
      const r = target.getBoundingClientRect(), pad = target.tagName === 'IMG' ? 10 : 7;
      goal = { x: r.left - pad, y: r.top - pad, w: r.width + 2 * pad, h: r.height + 2 * pad };
    } else if (scenes.kernel.active && area) {
      goal = {
        x: area.left + (Math.floor((pos.x - area.left) / CELL) - 2) * CELL,
        y: area.top + (Math.floor((pos.y - area.top) / CELL) - 2) * CELL,
        w: 5 * CELL, h: 5 * CELL,
      };
    }
    const visible = goal && awake();
    if (goal) {
      const k = box.level < 0.02 ? 1 : ease(dt, 14);
      for (const side of ['x', 'y', 'w', 'h']) box[side] += (goal[side] - box[side]) * k;
    }
    box.level += ((visible ? 1 : 0) - box.level) * ease(dt, 7);
    if (box.level < 0.02) return;
    const { x, y, w, h } = box, arm = Math.min(18, w / 4, h / 3);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.65 * box.level;
    ctx.beginPath();
    for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) {
      ctx.moveTo(cx + sx * arm, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * arm);
    }
    ctx.stroke();
  }

  const awake = () => mouse.inside && performance.now() - mouse.movedAt < IDLE_MS;

  function findSection() {
    hovered = mouse.inside ? document.elementFromPoint(mouse.x, mouse.y) : null;
    const section = hovered?.closest('[data-backdrop]');
    for (const [name, scene] of Object.entries(scenes)) {
      scene.active = section?.dataset.backdrop === name;
      if (scene.active && scene.section !== section) {
        scene.section = section;
        if (name === 'kernel') heat.clear();
      }
    }
  }

  function tick(time) {
    const dt = Math.min((time - last) / 1000, 0.05);
    last = time;
    clock += dt;
    pos.x += (mouse.x - pos.x) * ease(dt, 11);
    pos.y += (mouse.y - pos.y) * ease(dt, 11);
    findSection();

    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, width, height);
    let busy = awake();
    for (const scene of Object.values(scenes)) {
      scene.level += ((scene.active && awake() ? 1 : 0) - scene.level) * ease(dt, scene.active ? 5 : 7);
      if (scene.level < 0.01 || !scene.section) continue;
      busy = true;
      const area = scene.section.getBoundingClientRect();
      ctx.save();
      ctx.beginPath();
      ctx.rect(area.left, area.top, area.width, area.height);
      ctx.clip();
      scene.draw(area, scene.level, dt);
      if (scene !== scenes.kernel) fadeBehindText(scene.section);
      ctx.restore();
    }
    drawBox(dt);
    if (box.level >= 0.02) busy = true;

    if (busy && !reduced.matches) {
      frame = requestAnimationFrame(tick);
    } else {
      frame = 0;
      heat.clear();
      ctx.clearRect(0, 0, width, height);
    }
  }

  function wake() {
    if (frame || reduced.matches) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    if (!frame) { pos.x = event.clientX; pos.y = event.clientY; }
    mouse.x = event.clientX;
    mouse.y = event.clientY;
    mouse.inside = true;
    mouse.movedAt = performance.now();
    wake();
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { mouse.inside = false; });
  addEventListener('resize', resize);
  new MutationObserver(readColours).observe(document.documentElement, { attributeFilter: ['data-theme'] });

  readColours();
  resize();
})();
