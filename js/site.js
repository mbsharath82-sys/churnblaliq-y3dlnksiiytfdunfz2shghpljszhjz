/* The page drives the glass. Slots in the type say where it may sit; scroll position says where it is.
   Everything here is a function of scrollY, so it runs backwards as well as forwards. */
(() => {
  const root = document.documentElement;
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const ease = (t) => t * t * t * (t * (6 * t - 15) + 10);

  // ── navigation: out of the way going down, back when you look up ──
  const nav = document.querySelector('.nav');
  let lastY = scrollY;
  addEventListener('scroll', () => {
    const y = scrollY;
    if (Math.abs(y - lastY) > 6) { nav.classList.toggle('away', y > lastY && y > 120); lastY = y; }
  }, { passive: true });

  if (!root.classList.contains('live')) return;

  const canvas = document.getElementById('glass');
  let glass = null;
  try { glass = CN.glass(canvas); } catch (e) { console.warn(e); }
  const giveUp = () => { root.classList.remove('live'); glass = null; };
  if (!glass) return giveUp();
  canvas.addEventListener('webglcontextlost', giveUp);
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => e.matches && giveUp());

  // ── ink: the visible page as textures the glass can bend ──
  const pad = document.createElement('canvas'), pen = pad.getContext('2d', { willReadFrequently: false });
  const panels = $$('[data-panel]').map((el) => ({ el, tex: null, stale: true, over: 'over' in el.dataset, tone: el.closest('.ink') ? 0 : 1 }));
  const range = document.createRange();

  function paint(p) {
    const box = p.el.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const k = Math.min(devicePixelRatio, 1.5, 4096 / box.height, 4096 / box.width);
    pad.width = Math.round(box.width * k); pad.height = Math.round(box.height * k);
    pen.setTransform(k, 0, 0, k, -box.left * k, -box.top * k);
    pen.fillStyle = p.tone ? '#fff' : '#000';
    pen.fillRect(box.left, box.top, box.width, box.height);
    const walk = document.createTreeWalker(p.el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let style = null, metrics = null, node, owner = null;
    while ((node = walk.nextNode())) {
      if (node.nodeType === 1) {
        if (node.closest('.hush')) continue;
        const s = getComputedStyle(node), r = node.getBoundingClientRect(), bg = s.backgroundColor;
        if (bg !== 'rgba(0, 0, 0, 0)' && r.width) {
          pen.fillStyle = bg; pen.beginPath();
          pen.roundRect(r.left, r.top, r.width, r.height, Math.min(parseFloat(s.borderTopLeftRadius) || 0, r.height / 2)); pen.fill();
        }
        for (const side of ['Top', 'Bottom']) {
          const w = parseFloat(s[`border${side}Width`]);
          if (w) { pen.fillStyle = s.color; pen.fillRect(r.left, side === 'Top' ? r.top : r.bottom - w, r.width, w); }
        }
        continue;
      }
      const el = node.parentElement, text = node.data;
      if (!text.trim() || el.closest('.hush')) continue;
      if (el !== owner) {
        owner = el; style = getComputedStyle(el);
        pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        metrics = pen.measureText('x');
      }
      if (/^rgba\(.*, 0\)$/.test(style.color)) continue; // rgba only: plain black also ends in ", 0)"
      pen.fillStyle = style.color;
      // Large type letter by letter so kerning and tracking match; small type word by word.
      const bits = parseFloat(style.fontSize) > 40 ? /\S/g : /\S+/g;
      for (const m of text.matchAll(bits)) {
        range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length);
        const r = range.getClientRects()[0];
        if (r) pen.fillText(m[0], r.left, r.top + metrics.fontBoundingBoxAscent + (r.height - metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2);
      }
    }
    p.tex = glass.texture(pad, p.tex);
    p.stale = false;
  }

  // ── keys: where the glass rests, as which mark, and for how much of the scroll ──
  let keys = [], vw = 0, vh = 0, quality = 0;
  const levels = [2, 1.6, 1.25, 1, 0.75].map((q) => Math.min(q, devicePixelRatio)).filter((q, i, a) => a.indexOf(q) === i);
  const num = (s, k) => parseFloat(s.getPropertyValue(k)) || 0;
  const deg = Math.PI / 180;

  function key(el, mark, a, b, extra) {
    const s = getComputedStyle(el), em = parseFloat(s.fontSize);
    return { el, beads: CN.marks[mark], in: a, out: b, em, size: num(s, '--s') * em, dx: num(s, '--x') * em, dy: num(s, '--y') * em, yaw: num(s, '--yaw') * deg, pitch: num(s, '--pitch') * deg, roll: num(s, '--roll') * deg, ...extra };
  }
  const where = (k) => {
    if (k.many) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const el of k.many) { const r = el.getBoundingClientRect(), x = r.left + k.lead, y = r.top + r.height / 2; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      return [(x0 + x1) / 2, (y0 + y1) / 2];
    }
    const r = k.el.getBoundingClientRect();
    return [r.left + r.width / 2 + k.dx, r.top + r.height / 2 + k.dy];
  };

  function layout() {
    vw = root.clientWidth; vh = innerHeight;
    const y = scrollY, top = (el) => el.getBoundingClientRect().top + y;
    const scene = (name) => { const el = document.querySelector(`[data-scene=${name}]`), t = top(el), len = el.offsetHeight - vh; return { el, at: (q) => t + len * q, slots: $$('.slot[data-mark]', el) }; };
    // A plain section: at rest from the moment it mostly fills the screen until it starts to leave.
    const rest = (el) => { const r = el.closest('[data-panel]').getBoundingClientRect(); return key(el, el.dataset.mark, r.top + y - vh * 0.34, Math.max(r.top, r.bottom - vh) + y + vh * 0.14); };
    keys = [];
    const hero = document.querySelector('.hero .slot');
    keys.push(key(hero, 'comma', -1e9, vh * 0.04));
    const ch = scene('channels'), n = ch.slots.length;
    ch.slots.forEach((el, i) => keys.push(key(el, 'slash', ch.at(i / (n - 0.4)), ch.at((i + 0.4) / (n - 0.4)))));
    const ma = scene('match');
    keys.push(key(ma.slots[0], 'equals', ma.at(-0.12), ma.at(0.92)));
    const sw = scene('swap');
    keys.push(key(sw.slots[0], 'period', sw.at(0), sw.at(0.16)), key(sw.slots[1], 'apostrophe', sw.at(0.66), sw.at(1.0), { disc: true }));
    keys.push(rest(document.querySelector('.scout .slot')));
    const gu = scene('guess');
    keys.push(key(gu.slots[0], 'question', gu.at(-0.02), gu.at(0.3)), key(gu.slots[1], 'period', gu.at(0.72), gu.at(1.02)));
    keys.push(rest(document.querySelector('.setup .slot')));
    // pricing: one body, three drops, placed by the columns
    const many = $$('[data-drop]'), pr = document.querySelector('.pricing').getBoundingClientRect(), S = 60;
    const radii = many.map((el) => num(getComputedStyle(el), '--r') * Math.max(vw, 900)), lead = Math.max(...radii) * 1.05;
    const pk = { many, lead, size: S, yaw: 0, pitch: 0, roll: 0, in: pr.top + y - vh * 0.4, out: pr.bottom + y - vh * 0.6 } // the drops leave with their page, so they never cross the small print;
    const c = where(pk);
    pk.beads = CN.drops(many.map((el, i) => { const r = el.getBoundingClientRect(), low = Math.max(...radii) - radii[i]; return [(r.left + radii[i] * 1.05 - c[0]) / S, (c[1] - r.top - r.height / 2 - low) / S, radii[i] / S]; }));
    keys.push(pk);
    const fq = document.querySelector('.faq').getBoundingClientRect(), bead = openBead();
    keys.push(key(bead, 'period', fq.top + y - vh * 0.5, fq.bottom + y - vh * 0.75, { size: 25, faq: true }));
    keys.push(key(document.querySelector('.end .slot'), 'comma', root.scrollHeight - vh * 1.12, 1e9));
    for (let i = 1; i < keys.length; i++) { keys[i].in = Math.max(keys[i].in, keys[i - 1].out + 40); keys[i].out = Math.max(keys[i].out, keys[i].in + 1); }
    panels.forEach((p) => (p.stale = true));
  }

  const openBead = () => document.querySelector('.faq details[open] .bead') || document.querySelector('.faq .bead');
  let hop = [0, 0]; // carries the bead from one question to the next
  $$('.faq details').forEach((d) => d.addEventListener('toggle', () => {
    if (!d.open) return;
    const k = keys.find((q) => q.faq), from = where(k);
    k.el = openBead();
    const to = where(k);
    hop = [hop[0] + from[0] - to[0], hop[1] + from[1] - to[1]];
    const e = keys[keys.length - 1], b = document.querySelector('.faq').getBoundingClientRect().bottom + scrollY;
    k.out = Math.max(k.in + 1, b - vh * 0.75); e.in = Math.max(k.out + 40, root.scrollHeight - vh * 1.12);
    panels.find((p) => p.el.matches('.faq')).stale = true;
  }));

  // ── motion state ──
  let P = 0, tone = 1, born = 0, then = 0, slack = 0, slackV = 0, side = 0, sideV = 0, prevY = scrollY, prevX = 0;
  let look = [0, 0], aim = [0, 0];
  const N = CN.N, beads = new Float32Array(N * 3);
  if (matchMedia('(hover:hover)').matches) addEventListener('pointermove', (e) => { aim = [(e.clientX / vw) * 2 - 1, 1 - (e.clientY / vh) * 2]; }, { passive: true });

  const progress = (y) => {
    let j = keys.length - 1;
    while (j > 0 && y < keys[j].in) j--;
    return y <= keys[j].out || j === keys.length - 1 ? j : j + clamp((y - keys[j].out) / (keys[j + 1].in - keys[j].out));
  };

  const mira = document.querySelector('.swap .ink'), generic = document.querySelector('.swap .paper');

  function frame(now) {
    if (!glass) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - then) / 1000 || 0.016); then = now;
    watch(now);
    const y = scrollY, want = progress(y);
    // Settle towards the scroll position; never far enough behind to feel detached.
    P += (want - P) * (1 - Math.exp(-dt * 11));
    P = clamp(P, want - 1.15, want + 1.15);
    if (Math.abs(want - P) < 1e-4) P = want;

    const j = Math.min(keys.length - 2, Math.floor(P)), A = keys[j], B = keys[j + 1], t = clamp(P - j), e = ease(t), arc = Math.sin(Math.PI * t);
    const a = where(A), b = where(B);
    hop[0] *= Math.exp(-dt * 9); hop[1] *= Math.exp(-dt * 9);
    if (A.faq) { a[0] += hop[0]; a[1] += hop[1]; }
    if (B.faq) { b[0] += hop[0]; b[1] += hop[1]; }
    const slide = A.beads === B.beads; // slash to slash: glide, do not remake
    let x = mix(a[0], b[0], e), yy = mix(a[1], b[1], e);
    // It swells as it travels, most of all when it turns one page into another.
    let size = Math.exp(mix(Math.log(A.size), Math.log(B.size), e)) * (1 + (slide ? 0 : B.disc ? 1.5 * arc * arc : 0.3 * arc));

    const plain = Math.exp(mix(Math.log(A.size), Math.log(B.size), e));
    // ── liquid: gather, travel, unfold ──
    const pull = slide ? 0 : arc * arc * 0.34;
    let mx = 0, my = 0;
    for (let i = 0; i < N; i++) {
      const u = slide ? e : ease(clamp(t * 1.45 - 0.45 * (i / (N - 1))));
      for (let c = 0; c < 3; c++) beads[i * 3 + c] = mix(A.beads[i * 3 + c] * A.size, B.beads[i * 3 + c] * B.size, u) / plain;
      mx += beads[i * 3] / N; my += beads[i * 3 + 1] / N;
    }
    const vy = (y - prevY) / dt, vx = (x - prevX) / dt; prevY = y; prevX = x;
    slackV += ((clamp(vy * 0.00011, -0.34, 0.34) - slack) * 210 - slackV * 15) * dt; slack += slackV * dt;
    sideV += ((clamp(-vx * 0.00011, -0.3, 0.3) - side) * 210 - sideV * 15) * dt; side += sideV * dt;
    const s = now / 1000;
    for (let i = 0; i < N; i++) {
      const tail = (i / N) ** 1.4, r = beads[i * 3 + 2];
      beads[i * 3] = mix(beads[i * 3], mx, pull) + side * tail + Math.sin(s * 1.1 + i * 0.16) * 0.012 * tail;
      beads[i * 3 + 1] = mix(beads[i * 3 + 1], my, pull) + slack * tail + Math.cos(s * 0.9 + i * 0.19) * 0.012 * tail;
      beads[i * 3 + 2] = r * (1 + pull * 0.35);
    }

    // first appearance: a drop falls out of nothing and becomes the comma
    if (!born) born = now;
    const g = clamp((now - born) / 1500), birth = 1 - (1 - g) ** 4;
    if (g < 1) {
      for (let i = 0; i < N; i++) { beads[i * 3] *= birth; beads[i * 3 + 1] = mix(0.4, beads[i * 3 + 1], birth); beads[i * 3 + 2] = mix(0.12, beads[i * 3 + 2], birth); }
      yy -= (1 - birth) * vh * 0.12;
    }

    // ── the page under it ──
    look = look.map((v, i) => v + (aim[i] - v) * (1 - Math.exp(-dt * 5)));
    let shown = [], below = 0, weight = 0, disc = null;
    const swapAt = keys.findIndex((k) => k.disc), rad = Math.hypot(vw, vh) * 1.05;
    const open = clamp((P - swapAt + 1 - 0.16) / 0.74), spread = open * open * (3 - 2 * open) * rad;
    for (const p of panels) {
      const r = p.el.getBoundingClientRect();
      if (r.bottom < -40 || r.top > vh + 40) continue;
      if (p.stale) paint(p);
      let share = clamp((Math.min(r.bottom, yy + size * 1.4) - Math.max(r.top, yy - size * 1.4)) / (size * 2.8));
      if (p.over) {
        disc = [x, yy, spread];
        const q = { tex: p.tex, x: r.left, y: r.top, w: r.width, h: r.height }, base = shown[shown.length - 1];
        if (open >= 1) shown.push(q); else if (open > 0 && base) { base.tex2 = p.tex; base.disc = disc; }
        const cover = clamp(spread / (size * 2.2));
        below -= share * cover; // paper under the disc has turned to ink
        const css = open >= 1 ? 'none' : `circle(${spread.toFixed(1)}px at ${(x - r.left).toFixed(1)}px ${(yy - r.top).toFixed(1)}px)`;
        if (mira.style.clipPath !== css) mira.style.clipPath = css;
        generic.style.visibility = open >= 1 ? 'hidden' : '';
        continue;
      }
      below += share * p.tone; weight += share;
      shown.push({ tex: p.tex, x: r.left, y: r.top, w: r.width, h: r.height });
    }
    if (weight > 0) tone += (clamp(below / weight) - tone) * (1 - Math.exp(-dt * 14));

    const spin = slide ? arc * 0.25 : arc * (j % 2 ? -0.85 : 0.85);
    glass.draw(shown, {
      beads, x, y: yy, size, flat: 0.6, gap: 0.72, tone, look, fade: clamp(g * 3),
      yaw: mix(A.yaw, B.yaw, e) + spin + look[0] * 0.16 + Math.sin(s * 0.55) * 0.05,
      pitch: mix(A.pitch, B.pitch, e) - look[1] * 0.12 + arc * 0.3 * (slide ? 0 : 1) + Math.sin(s * 0.43 + 1) * 0.04,
      roll: mix(A.roll, B.roll, e) + (slide ? 0 : arc * 0.2 * (j % 2 ? 1 : -1)),
    }, 1);
  }

  // ── keep it at 60: trade pixels before frames ──
  let count = 0, since = 0;
  function watch(now) {
    if (!since || document.hidden) { since = now; count = 0; return; }
    if (++count < 50) return;
    const avg = (now - since) / count; since = now; count = 0;
    if (avg > 20.5 && avg < 200 && quality < levels.length - 1) { quality++; glass.resize(vw, canvas.clientHeight, levels[quality]); }
  }

  let settle = 0, lastW = 0, lastH = 0;
  function fit(force) {
    // Ignore the phone address bar sliding in and out.
    if (!force && root.clientWidth === lastW && Math.abs(innerHeight - lastH) < 130) return;
    lastW = root.clientWidth; lastH = innerHeight;
    layout();
    glass.resize(vw, canvas.clientHeight, levels[quality]);
  }
  addEventListener('resize', () => { clearTimeout(settle); settle = setTimeout(() => glass && fit(), 80); });

  // Paint panels ahead of time so scrolling never waits for one.
  const ahead = () => {
    const p = glass && panels.find((q) => q.stale);
    if (p) paint(p);
    (window.requestIdleCallback || ((f) => setTimeout(f, 200)))(ahead, { timeout: 900 });
  };

  // Wait for the type, but not for ever: a lost font must not cost the page its glass.
  const type = Promise.allSettled([document.fonts.load('100px Rozha'), document.fonts.load('500 20px Anek')]);
  Promise.race([type, new Promise((r) => setTimeout(r, 2500))]).then(() => {
    if (!glass) return;
    CN.running = true;
    fit(true);
    P = progress(scrollY);
    requestAnimationFrame(frame);
    setTimeout(ahead, 400);
    type.then(() => glass && fit(true));
  });

  CN.debug = { get P() { return P; }, get keys() { return keys; }, get quality() { return levels[quality]; } };
})();
