/* =====================================================================
   halo — multimodal retrieval
   Front-end logic: canvas prism art, live search, bar chart, gallery,
   curated deck checks, modal, toasts and transitions. Vanilla JS only.
   ===================================================================== */
(() => {
  'use strict';

  // ---------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------
  const TOPIC_PALETTE = {
    arts_culture:        { c1: '#ff8ec4', c2: '#a855f7', label: 'Arts & Culture' },
    food:                { c1: '#ffd166', c2: '#ff7a3d', label: 'Food' },
    health_science:      { c1: '#ff8fa3', c2: '#f43f5e', label: 'Health & Science' },
    homes_lifestyle:     { c1: '#c4b5fd', c2: '#7c5cff', label: 'Homes & Lifestyle' },
    society_economy:     { c1: '#5eead4', c2: '#0ea5e9', label: 'Society & Economy' },
    sports:              { c1: '#fde047', c2: '#f59e0b', label: 'Sports' },
    technology_transport:{ c1: '#7dd3fc', c2: '#3b82f6', label: 'Auto & Tech' },
    travel:              { c1: '#bef264', c2: '#10b981', label: 'Travel' },
  };
  const FALLBACK_PALETTE = { c1: '#ff8fbd', c2: '#8b7cff', label: 'Gallery' };

  const TEXT_PRESETS = [
    { q: 'a panda',                 label: 'a panda',                 c: '#6fe8d2' },
    { q: 'a red vintage car',       label: 'a red vintage car',       c: '#ff8f8f' },
    { q: 'ice cream',               label: 'ice cream',               c: '#ffd166' },
    { q: 'birds over a field',      label: 'birds over a field',      c: '#b8f26a' },
    { q: 'a painting conservator',  label: 'a painting conservator',  c: '#c4b5fd' },
  ];
  const IMAGE_PRESETS = [
    { index: 7, label: 'Panda photo' },
    { index: 1, label: 'Ice cream' },
    { index: 6, label: 'Vintage car' },
    { index: 4, label: 'Birds over water' },
    { index: 9, label: 'Conservator' },
  ];
  const STOP_WORDS = new Set(['the', 'and', 'with', 'for', 'from', 'that', 'this', 'into', 'over', 'under', 'are', 'was', 'were', 'his', 'her', 'its', 'their', 'about', 'after', 'before', 'near', 'some', 'photo', 'picture', 'image', 'show', 'find', 'what', 'which', 'where', 'have', 'has', 'not', 'but', 'you', 'your']);
  const CHART_MIN_W = 280;

  // ---------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmt = (n, d = 3) => Number(n || 0).toFixed(d);
  const pad2 = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const paletteFor = (topic) => TOPIC_PALETTE[topic] || FALLBACK_PALETTE;

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function highlight(text, query) {
    const raw = String(text == null ? '' : text);
    const q = String(query || '').trim().toLowerCase();
    if (!q) return esc(raw);
    const terms = Array.from(new Set((q.match(/[a-z0-9']{3,}/g) || []).filter((w) => !STOP_WORDS.has(w)))).slice(0, 7);
    if (!terms.length) return esc(raw);
    // Split the raw string so injected tags can never be matched or broken.
    const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
    const parts = raw.split(re);
    return parts.map((part, i) => (i % 2 === 1 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
  }

  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('File read failed'));
      reader.readAsDataURL(file);
    });
  }

  async function fetchJSON(url, options = {}, timeout = 30000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, Object.assign({}, options, {
        signal: ctrl.signal,
        headers: Object.assign({ Accept: 'application/json' }, options.headers || {}),
      }));
      let data = null;
      try { data = await res.json(); } catch (err) { data = null; }
      if (!res.ok) {
        const e = new Error((data && data.error) || `Request failed (${res.status})`);
        e.status = res.status;
        throw e;
      }
      if (data == null) throw new Error('The engine returned an empty response.');
      return data;
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('The search timed out. Check the engine and try again.');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------------------------------------------------------------------
  // State & DOM cache
  // ---------------------------------------------------------------------
  const state = {
    mode: 'text',
    result: null,
    gallery: [],
    cases: [],
    caseResults: {},
    currentCase: null,
    caseVerdict: null,
    health: null,
    usingStatic: false,
    selection: '',
    busy: false,
    bulkRunning: false,
    showAll: false,
    seq: 0,
    presetKey: '',
    file: null,
    fileDataUrl: null,
    codeKind: 'text',
    codePlain: '',
    booted: false,
  };

  let SNAP = null;
  try {
    const snapEl = document.getElementById('snapshot');
    const raw = snapEl ? snapEl.textContent.trim() : '';
    if (raw && raw.indexOf('__SNAPSHOT') === -1) SNAP = JSON.parse(raw);
  } catch (err) { SNAP = null; }

  const dom = {};
  let lastFocus = null;
  let toastTimer = 0;

  function cacheDom() {
    const ids = [
      'nav', 'menuBtn', 'mobileMenu', 'mobileSearchBtn', 'navSearch', 'hero', 'prism', 'searchDock',
      'modeSeg', 'textField', 'textInput', 'clearTextBtn', 'imageField', 'fileInput', 'uploadEmpty',
      'browseBtn', 'uploadPreview', 'uploadThumb', 'uploadName', 'uploadSize', 'replaceBtn', 'clearFileBtn',
      'inputWrap', 'inputIcon', 'searchBtn', 'searchBtnLabel', 'quickChips', 'dockStatus', 'statusDot',
      'statusMain', 'statusRight', 'workspace', 'queryBar', 'qbIcon', 'qbKicker', 'qbQuery', 'qbChips',
      'resultsPanel', 'resultsTitle', 'allRowsBtn', 'resultsList', 'chartPanel', 'chartWrap', 'scoreChart',
      'chartTip', 'statTop', 'statTopRow', 'statMargin', 'statMean', 'fpPanel', 'vecDim', 'vecMode', 'vecBadge',
      'fingerprint', 'vecNote', 'pipeline', 'codeBlock', 'copyCodeBtn', 'liveBadge', 'liveRows',
      'gallery', 'casesScore', 'runCasesBtn', 'runCasesLabel', 'casesGrid', 'galleryGrid',
      'modal', 'modalBackdrop', 'modalPanel', 'modalClose', 'modalContent', 'toast', 'dockWrap', 'uploadIco'
    ];
    ids.forEach((id) => { dom[id] = document.getElementById(id); });
    dom.segBtns = $$('.seg-btn', dom.modeSeg);
    dom.codeTabs = $$('.code-tab');
    dom.navLinks = $$('.links a');
    dom.chart = { svg: dom.scoreChart, wrap: dom.chartWrap, tip: dom.chartTip };
  }

  function assetUrl(url) {
    if (!url) return '';
    if (state.usingStatic && url.indexOf('/demo_data/') === 0) return 'project4-multimodal-student' + url;
    return url;
  }

  // ---------------------------------------------------------------------
  // Toast, engine status
  // ---------------------------------------------------------------------
  function toast(message, kind = 'info', ms = 3600) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.className = `toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { dom.toast.classList.remove('show'); }, ms);
  }

  function setEngineUI(kind, info = {}) {
    if (!dom.statusDot) return;
    state.usingStatic = kind === 'static';
    dom.statusDot.className = 'status-dot ' + (kind === 'live' ? 'live' : kind === 'static' ? 'static' : 'error');
    if (kind === 'live') {
      const backend = String(info.backend || '');
      const numpyMatch = backend.match(/NumPy\s+([\d.]+)/);
      const load = Number(info.load_seconds || 0);
      dom.statusMain.innerHTML = `Live engine · <b style="font-weight:500;color:#ece8f5">OpenCLIP ViT-B/32</b> ready in ${load.toFixed(2)} s · existing course files imported unchanged`;
      dom.statusRight.textContent = `${info.rows || 10} rows · ${info.dim || 512}-d${numpyMatch ? ' · NumPy ' + numpyMatch[1] : ''}`;
    } else if (kind === 'static') {
      const presetCount = SNAP && SNAP.text ? Object.keys(SNAP.text).length : 0;
      dom.statusMain.innerHTML = `Static snapshot preview — start the local engine for any query: <code>python serve_web.py</code>`;
      dom.statusRight.textContent = `${presetCount} preset searches · all 10 photos`;
    } else {
      dom.statusMain.textContent = 'Engine unavailable — run python serve_web.py, then reload.';
      dom.statusRight.textContent = '';
    }
  }

  function flashStatus() {
    if (!dom.dockStatus) return;
    dom.dockStatus.classList.remove('flash');
    void dom.dockStatus.offsetWidth;
    dom.dockStatus.classList.add('flash');
    setTimeout(() => dom.dockStatus.classList.remove('flash'), 1300);
  }

  function scrollToWorkspace() {
    const el = document.getElementById('workspace');
    if (!el) return;
    el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }

  // ---------------------------------------------------------------------
  // Prism hero art — everything is drawn in code on a 2D canvas
  // ---------------------------------------------------------------------
  function initPrism() {
    const canvas = dom.prism;
    const hero = dom.hero;
    if (!canvas || !hero) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let W = 0, H = 0, dpr = 1;
    let raf = 0, running = false, visible = true, lastFrame = 0;
    const started = performance.now();
    const pointer = { x: 0.55, y: 0.43, tx: 0.55, ty: 0.43, inside: false, lastMove: -1e9 };
    const TAU = Math.PI * 2;

    // Deterministic scatter tables (rebuilt on each page load with the same seed)
    let seed = 20261220;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const dust = [];
    for (let i = 0; i < 44; i++) {
      dust.push({ s: rnd(), speed: 0.028 + rnd() * 0.075, off: (rnd() - 0.5) * 2, r: 0.5 + rnd() * 1.35, tw: rnd() * TAU, twSpeed: 0.0016 + rnd() * 0.0026, warm: rnd() });
    }
    const motes = [];
    for (let i = 0; i < 30; i++) {
      motes.push({ a: rnd(), speed: 0.014 + rnd() * 0.036, r: 0.45 + rnd() * 1.15, tw: rnd() * TAU, twSpeed: 0.002 + rnd() * 0.003, off: (rnd() - 0.5) * 1.8 });
    }
    const stars = [];
    for (let i = 0; i < 46; i++) {
      stars.push({ x: rnd(), y: rnd(), r: 0.35 + rnd() * 1.15, tw: rnd() * TAU, hue: 20 + rnd() * 310, a: 0.1 + rnd() * 0.34, drift: 10 + rnd() * 22 });
    }

    function resize() {
      const rect = hero.getBoundingClientRect();
      W = Math.max(320, Math.round(rect.width));
      H = Math.max(460, Math.round(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (reduceMotion) draw(4200, 0.56, 0.43);
    }

    function triPath(a, b, c) {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.closePath();
    }

    function barPath(x, y, w, h, r) {
      h = Math.max(0, h);
      r = Math.max(0, Math.min(r, w / 2, h));
      if (h <= 0.02) return `M ${x} ${y} h ${w} v 0.02 h ${-w} Z`;
      return `M ${x} ${y + h} L ${x} ${y + r} Q ${x} ${y} ${x + r} ${y} L ${x + w - r} ${y} Q ${x + w} ${y} ${x + w} ${y + r} L ${x + w} ${y + h} Z`;
    }

    function drawGlint(x, y, size, warm) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(x, y, 0, x, y, size * 2.4);
      g.addColorStop(0, 'rgba(255,255,255,.96)');
      g.addColorStop(0.22, warm ? 'rgba(255,242,224,.62)' : 'rgba(236,240,255,.6)');
      g.addColorStop(0.55, warm ? 'rgba(255,196,150,.18)' : 'rgba(176,196,255,.16)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, size * 2.4, 0, TAU); ctx.fill();

      ctx.strokeStyle = 'rgba(255,255,255,.62)';
      ctx.lineCap = 'round';
      const rays = [
        [size * 2.8, 0], [size * 2.8, Math.PI / 2],
        [size * 1.25, Math.PI / 4], [size * 1.25, -Math.PI / 4],
      ];
      rays.forEach(([len, ang], i) => {
        ctx.lineWidth = i < 2 ? 1.05 : 0.8;
        ctx.globalAlpha = i < 2 ? 0.78 : 0.42;
        ctx.beginPath();
        ctx.moveTo(x - Math.cos(ang) * len, y - Math.sin(ang) * len);
        ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        ctx.stroke();
      });
      ctx.restore();
    }

    function draw(t, px, py) {
      ctx.clearRect(0, 0, W, H);
      const mobile = W < 760;
      const S = mobile ? Math.min(W * 0.6, 208) : Math.min(W * 0.255, H * 0.43, 392);
      const R = S / Math.sqrt(3);
      const bx = mobile ? W * 0.79 : W * 0.742;
      const by = mobile ? Math.min(H * 0.225, 270) : H * 0.445;
      const rot = (px - 0.5) * -0.075 + Math.sin(t * 0.00036) * 0.013;
      const bob = Math.sin(t * 0.00054) * (mobile ? 2.2 : 5.2);
      const cx = bx, cy = by + bob;
      const cr = Math.cos(rot), sr = Math.sin(rot);
      const pt = (lx, ly) => {
        const dx = lx - bx, dy = ly - by;
        return { x: cx + dx * cr - dy * sr, y: cy + dx * sr + dy * cr };
      };
      const top = pt(bx, by - R);
      const right = pt(bx + S / 2, by + R / 2);
      const left = pt(bx - S / 2, by + R / 2);
      const centroid = { x: (top.x + right.x + left.x) / 3, y: (top.y + right.y + left.y) / 3 };

      // ----- ambient sparkles -----
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        const sx = ((s.x * W + Math.sin(t * 0.000018 + s.tw) * s.drift) % W + W) % W;
        const sy = ((s.y * H + Math.cos(t * 0.000014 + s.tw) * s.drift * 0.6) % H + H) % H;
        const a = s.a * (0.55 + 0.45 * Math.sin(t * 0.0008 + s.tw));
        ctx.fillStyle = `hsla(${s.hue.toFixed(0)} 92% 74% / ${Math.max(0, a).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(sx, sy, s.r, 0, TAU); ctx.fill();
      }
      ctx.restore();

      // ----- geometry: entry & exit points -----
      const u = 0.3 + 0.4 * clamp(px, 0, 1);
      const E = { x: top.x + (right.x - top.x) * u, y: top.y + (right.y - top.y) * u };
      const srcY = clamp(E.y - 150 + (py - 0.43) * 250, 26, H - 60);
      const src = { x: W + 86, y: srcY };
      const v = 0.57 + (py - 0.5) * 0.1;
      const X = { x: top.x + (left.x - top.x) * v, y: top.y + (left.y - top.y) * v };

      // ----- outgoing spectral fan (painted behind glass) -----
      const spread = 0.47 + 0.045 * Math.sin(t * 0.00042);
      const baseAngle = Math.PI + 0.085 + (py - 0.5) * 0.18;
      const rayCount = mobile ? 40 : 66;
      const rayLen = W * 1.14 + 140;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      const exitGlow = ctx.createRadialGradient(X.x, X.y, 0, X.x, X.y, S * 1.15);
      exitGlow.addColorStop(0, 'rgba(255,246,232,.30)');
      exitGlow.addColorStop(0.32, 'rgba(255,220,238,.13)');
      exitGlow.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = exitGlow;
      ctx.beginPath(); ctx.arc(X.x, X.y, S * 1.15, 0, TAU); ctx.fill();

      for (let i = 0; i < rayCount; i++) {
        const q = rayCount === 1 ? 0 : i / (rayCount - 1);
        const angle = baseAngle - spread / 2 + spread * q + Math.sin(t * 0.0006 + q * 9) * 0.0035;
        const ex = X.x + Math.cos(angle) * rayLen;
        const ey = X.y + Math.sin(angle) * rayLen;
        const hue = 4 + 285 * Math.pow(q, 0.94);
        const grad = ctx.createLinearGradient(X.x, X.y, ex, ey);
        grad.addColorStop(0, `hsla(${hue.toFixed(1)} 100% 74% / .62)`);
        grad.addColorStop(0.1, `hsla(${hue.toFixed(1)} 100% 66% / .5)`);
        grad.addColorStop(0.52, `hsla(${hue.toFixed(1)} 97% 61% / .25)`);
        grad.addColorStop(1, `hsla(${hue.toFixed(1)} 97% 58% / 0)`);
        ctx.strokeStyle = grad;
        // Soft halo pass
        ctx.globalAlpha = mobile ? 0.2 : 0.24;
        ctx.lineWidth = mobile ? 7 : 11.5;
        ctx.beginPath(); ctx.moveTo(X.x, X.y); ctx.lineTo(ex, ey); ctx.stroke();
        // Crisp spectral line
        ctx.globalAlpha = 0.93;
        ctx.lineWidth = mobile ? 1.35 : 2.05;
        ctx.beginPath(); ctx.moveTo(X.x, X.y); ctx.lineTo(ex, ey); ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // ----- drift motes in the rainbow -----
      for (let i = 0; i < motes.length; i++) {
        const m = motes[i];
        const prog = (m.a + (t / 1000) * m.speed) % 1;
        const ang = baseAngle - spread / 2 + spread * m.a + m.off * 0.028 + Math.sin(t * 0.0004 + m.tw) * 0.012;
        const dist = (0.06 + prog * 0.88) * (W * 0.82);
        const mx = X.x + Math.cos(ang) * dist;
        const my = X.y + Math.sin(ang) * dist;
        if (mx < -20 || mx > W + 20 || my < -20 || my > H + 20) continue;
        const fade = Math.sin(Math.PI * clamp(prog, 0, 1));
        const tw = 0.55 + 0.45 * Math.sin(t * m.twSpeed + m.tw);
        const alpha = clamp(fade * tw * 0.85, 0, 0.85);
        const hue = 4 + 285 * m.a;
        ctx.fillStyle = `hsla(${hue.toFixed(0)} 96% 72% / ${alpha.toFixed(3)})`;
        ctx.beginPath(); ctx.arc(mx, my, m.r, 0, TAU); ctx.fill();
      }
      ctx.restore();

      // ----- incoming white beam -----
      const bdx = E.x - src.x, bdy = E.y - src.y;
      const blen = Math.hypot(bdx, bdy) || 1;
      const perpX = -bdy / blen, perpY = bdx / blen;
      const beamGrad = ctx.createLinearGradient(src.x, src.y, E.x, E.y);
      beamGrad.addColorStop(0, 'rgba(255,242,226,.12)');
      beamGrad.addColorStop(0.35, 'rgba(255,247,236,.42)');
      beamGrad.addColorStop(0.9, 'rgba(255,252,246,.95)');
      beamGrad.addColorStop(1, 'rgba(255,255,255,1)');
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.strokeStyle = beamGrad;
      ctx.globalAlpha = 0.12; ctx.lineWidth = mobile ? 22 : 34;
      ctx.beginPath(); ctx.moveTo(src.x, src.y); ctx.lineTo(E.x, E.y); ctx.stroke();
      ctx.globalAlpha = 0.26; ctx.lineWidth = mobile ? 9 : 13;
      ctx.beginPath(); ctx.moveTo(src.x, src.y); ctx.lineTo(E.x, E.y); ctx.stroke();
      ctx.globalAlpha = 0.98; ctx.lineWidth = mobile ? 1.8 : 2.3;
      ctx.shadowColor = 'rgba(255,235,212,.9)'; ctx.shadowBlur = mobile ? 10 : 18;
      ctx.beginPath(); ctx.moveTo(src.x, src.y); ctx.lineTo(E.x, E.y); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
      ctx.restore();

      // ----- smoky glass prism body -----
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const presence = ctx.createRadialGradient(centroid.x, centroid.y, S * 0.1, centroid.x, centroid.y, S * 1.05);
      presence.addColorStop(0, 'rgba(132,122,255,.16)');
      presence.addColorStop(0.55, 'rgba(86,140,255,.075)');
      presence.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = presence;
      ctx.beginPath(); ctx.arc(centroid.x, centroid.y, S * 1.05, 0, TAU); ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      triPath(top, right, left);
      ctx.fillStyle = 'rgba(10,10,17,.36)';
      ctx.fill();
      ctx.restore();

      ctx.save();
      triPath(top, right, left);
      ctx.clip();
      ctx.globalCompositeOperation = 'lighter';

      // Glassy body tint
      const bodyGrad = ctx.createLinearGradient(top.x, top.y, left.x, left.y);
      bodyGrad.addColorStop(0, 'rgba(255,255,255,.15)');
      bodyGrad.addColorStop(0.45, 'rgba(150,160,255,.065)');
      bodyGrad.addColorStop(1, 'rgba(255,255,255,.025)');
      ctx.fillStyle = bodyGrad;
      ctx.fillRect(left.x - 2, top.y - 2, S + 4, R * 1.5 + 4);

      // Internal dispersed rays from the entry point toward the base
      const basePts = 18;
      for (let k = 0; k < basePts; k++) {
        const f = k / (basePts - 1);
        const tx = left.x + (right.x - left.x) * (0.1 + 0.82 * f);
        const ty = left.y + (right.y - left.y) * (0.1 + 0.82 * f);
        const hue = 6 + 282 * f;
        const lg = ctx.createLinearGradient(E.x, E.y, tx, ty);
        lg.addColorStop(0, `hsla(${hue.toFixed(0)} 100% 76% / .3)`);
        lg.addColorStop(1, `hsla(${hue.toFixed(0)} 95% 62% / .07)`);
        ctx.strokeStyle = lg;
        ctx.lineWidth = mobile ? 1.1 : 1.6;
        ctx.beginPath(); ctx.moveTo(E.x, E.y); ctx.lineTo(tx, ty); ctx.stroke();
      }

      // Refracted white core E → X
      const innerGrad = ctx.createLinearGradient(E.x, E.y, X.x, X.y);
      innerGrad.addColorStop(0, 'rgba(255,251,244,.9)');
      innerGrad.addColorStop(0.65, 'rgba(255,244,231,.55)');
      innerGrad.addColorStop(1, 'rgba(255,255,255,.9)');
      ctx.strokeStyle = innerGrad;
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.18; ctx.lineWidth = S * 0.085;
      ctx.beginPath(); ctx.moveTo(E.x, E.y); ctx.lineTo(X.x, X.y); ctx.stroke();
      ctx.globalAlpha = 0.5; ctx.lineWidth = S * 0.028;
      ctx.beginPath(); ctx.moveTo(E.x, E.y); ctx.lineTo(X.x, X.y); ctx.stroke();
      ctx.globalAlpha = 0.92; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(E.x, E.y); ctx.lineTo(X.x, X.y); ctx.stroke();
      ctx.globalAlpha = 1;

      // Top-left sheen inside the glass
      const sheen = ctx.createRadialGradient(top.x + S * 0.1, top.y + S * 0.2, 0, top.x + S * 0.1, top.y + S * 0.2, S * 0.44);
      sheen.addColorStop(0, 'rgba(255,255,255,.2)');
      sheen.addColorStop(0.5, 'rgba(255,255,255,.05)');
      sheen.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(left.x - 2, top.y - 2, S + 4, R * 1.5 + 4);

      // Smoky falloff towards the lower right corner
      ctx.globalCompositeOperation = 'source-over';
      const smoke = ctx.createLinearGradient(top.x, top.y, right.x, right.y);
      smoke.addColorStop(0, 'rgba(5,5,10,0)');
      smoke.addColorStop(0.58, 'rgba(5,5,10,.06)');
      smoke.addColorStop(1, 'rgba(5,5,10,.38)');
      ctx.fillStyle = smoke;
      ctx.fillRect(left.x - 2, top.y - 2, S + 4, R * 1.5 + 4);
      ctx.restore();

      // Edge strokes
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.globalCompositeOperation = 'lighter';
      triPath(top, right, left);
      ctx.strokeStyle = 'rgba(150,165,255,.13)';
      ctx.lineWidth = mobile ? 4 : 7;
      ctx.stroke();

      const edgeGrad = ctx.createLinearGradient(top.x, top.y, right.x, right.y);
      edgeGrad.addColorStop(0, 'rgba(255,255,255,.96)');
      edgeGrad.addColorStop(0.4, 'rgba(255,255,255,.36)');
      edgeGrad.addColorStop(0.74, 'rgba(196,210,255,.58)');
      edgeGrad.addColorStop(1, 'rgba(255,255,255,.78)');
      triPath(top, right, left);
      ctx.strokeStyle = edgeGrad;
      ctx.lineWidth = 1.55;
      ctx.stroke();

      // Chromatic bottom edge
      const baseGrad = ctx.createLinearGradient(left.x, left.y, right.x, right.y);
      baseGrad.addColorStop(0, 'rgba(255,140,190,0)');
      baseGrad.addColorStop(0.3, 'rgba(255,140,190,.6)');
      baseGrad.addColorStop(0.52, 'rgba(255,226,122,.6)');
      baseGrad.addColorStop(0.74, 'rgba(110,232,210,.52)');
      baseGrad.addColorStop(1, 'rgba(124,160,255,0)');
      ctx.strokeStyle = baseGrad;
      ctx.lineWidth = 2.1;
      ctx.beginPath(); ctx.moveTo(left.x + (right.x - left.x) * 0.06, left.y + (right.y - left.y) * 0.06);
      ctx.lineTo(left.x + (right.x - left.x) * 0.94, left.y + (right.y - left.y) * 0.94); ctx.stroke();

      // Inset highlight contour
      const inset = (p, k) => ({ x: p.x + (centroid.x - p.x) * k, y: p.y + (centroid.y - p.y) * k });
      triPath(inset(top, 0.055), inset(right, 0.055), inset(left, 0.055));
      ctx.strokeStyle = 'rgba(255,255,255,.14)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Specular streaks along the lit edges
      const streakA1 = inset({ x: top.x + (left.x - top.x) * 0.07, y: top.y + (left.y - top.y) * 0.07 }, 0.16);
      const streakA2 = inset({ x: top.x + (left.x - top.x) * 0.4, y: top.y + (left.y - top.y) * 0.4 }, 0.14);
      const streakB1 = inset({ x: top.x + (right.x - top.x) * 0.09, y: top.y + (right.y - top.y) * 0.09 }, 0.13);
      const streakB2 = inset({ x: top.x + (right.x - top.x) * 0.27, y: top.y + (right.y - top.y) * 0.27 }, 0.12);
      ctx.strokeStyle = 'rgba(255,255,255,.6)';
      ctx.lineCap = 'round';
      ctx.lineWidth = 1.8;
      ctx.shadowColor = 'rgba(255,255,255,.6)'; ctx.shadowBlur = 7;
      ctx.beginPath(); ctx.moveTo(streakA1.x, streakA1.y); ctx.lineTo(streakA2.x, streakA2.y); ctx.stroke();
      ctx.globalAlpha = 0.62;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(streakB1.x, streakB1.y); ctx.lineTo(streakB2.x, streakB2.y); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      ctx.restore();

      // ----- dust along the incoming beam -----
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const spreadFar = mobile ? 26 : 60;
      for (let i = 0; i < dust.length; i++) {
        const d = dust[i];
        const s = (d.s + (t / 1000) * d.speed) % 1;
        const along = s * blen;
        const widthHere = (1 - s) * spreadFar;
        const lateral = d.off * widthHere * 0.9 + Math.sin(t * 0.00055 + d.tw) * (3 + 5 * (1 - s));
        const dxp = src.x + (E.x - src.x) * s + perpX * lateral;
        const dyp = src.y + (E.y - src.y) * s + perpY * lateral;
        if (dxp < -10 || dxp > W + 10 || dyp < -10 || dyp > H + 10) continue;
        const fade = Math.sin(Math.PI * clamp(s, 0, 1));
        const tw = 0.5 + 0.5 * Math.sin(t * d.twSpeed + d.tw);
        const alpha = clamp(fade * (0.28 + 0.55 * tw) * (0.6 + 0.4 * d.warm), 0, 0.92);
        const rr = d.r * (mobile ? 0.82 : 1);
        ctx.fillStyle = `rgba(255,246,232,${alpha.toFixed(3)})`;
        ctx.beginPath(); ctx.arc(dxp, dyp, rr, 0, TAU); ctx.fill();
        if (i % 9 === 0 && rr > 1.15) {
          ctx.strokeStyle = `rgba(255,250,240,${(alpha * 0.55).toFixed(3)})`;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(dxp - rr * 3.4, dyp); ctx.lineTo(dxp + rr * 3.4, dyp);
          ctx.moveTo(dxp, dyp - rr * 3.4); ctx.lineTo(dxp, dyp + rr * 3.4);
          ctx.stroke();
        }
      }
      ctx.restore();

      // ----- entry and exit glints -----
      drawGlint(E.x, E.y, mobile ? 10 : 16, true);
      drawGlint(X.x, X.y, mobile ? 12 : 20, false);
    }

    function frame(now) {
      raf = 0;
      if (!visible || document.hidden) { running = false; return; }
      if (!lastFrame) lastFrame = now;
      const dt = Math.min(50, now - lastFrame);
      lastFrame = now;
      const t = now - started;
      const auto = W < 760 || !pointer.inside || (now - pointer.lastMove > 6000);
      let tx, ty;
      if (auto) {
        tx = 0.55 + 0.17 * Math.sin(t * 0.00021);
        ty = 0.43 + 0.15 * Math.sin(t * 0.00031 + 1.1);
      } else {
        tx = pointer.tx; ty = pointer.ty;
      }
      const k = 1 - Math.pow(auto ? 0.955 : 0.9, dt / 16.667);
      pointer.x += (tx - pointer.x) * k;
      pointer.y += (ty - pointer.y) * k;
      draw(t, pointer.x, pointer.y);
      running = true;
      raf = requestAnimationFrame(frame);
    }

    function start() {
      if (reduceMotion || running) return;
      running = true;
      lastFrame = 0;
      raf = requestAnimationFrame(frame);
    }

    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const rect = hero.getBoundingClientRect();
      const inside = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
      if (inside) {
        pointer.tx = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
        pointer.ty = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
        pointer.inside = true;
        pointer.lastMove = performance.now();
        hero.style.setProperty('--px', (pointer.tx * 2 - 1).toFixed(3));
        hero.style.setProperty('--py', (pointer.ty * 2 - 1).toFixed(3));
      } else {
        pointer.inside = false;
        hero.style.setProperty('--px', '0');
        hero.style.setProperty('--py', '0');
      }
    }, { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
      else start();
    });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        visible = entries[0].isIntersecting;
        if (visible) start();
        else { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
      }, { threshold: 0.01 }).observe(hero);
    }

    if ('ResizeObserver' in window) {
      let resizeTimer = 0;
      new ResizeObserver(() => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(resize, 60);
      }).observe(hero);
    } else {
      window.addEventListener('resize', resize);
    }

    resize();
    if (reduceMotion) draw(4200, 0.56, 0.43);
    else start();
  }

  // ---------------------------------------------------------------------
  // Reveal, nav, menus
  // ---------------------------------------------------------------------
  function initReveal() {
    const items = $$('.reveal');
    if (reduceMotion || !('IntersectionObserver' in window)) {
      items.forEach((el) => el.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });
    items.forEach((el) => io.observe(el));
    // Robust fallback: never leave content invisible if the observer is throttled
    // (background tabs, print, full-page screenshots, reduced-motion emulation).
    setTimeout(() => { $$('.reveal:not(.in)').forEach((el) => el.classList.add('in')); }, 1300);
  }

  function openMenu() {
    if (!dom.mobileMenu) return;
    dom.mobileMenu.hidden = false;
    requestAnimationFrame(() => dom.mobileMenu.classList.add('open'));
    dom.menuBtn.setAttribute('aria-expanded', 'true');
  }
  function closeMenu() {
    if (!dom.mobileMenu || dom.mobileMenu.hidden) return;
    dom.mobileMenu.classList.remove('open');
    dom.menuBtn.setAttribute('aria-expanded', 'false');
    setTimeout(() => { if (!dom.mobileMenu.classList.contains('open')) dom.mobileMenu.hidden = true; }, 240);
  }

  function initNav() {
    const onScroll = () => dom.nav.classList.toggle('scrolled', window.scrollY > 26);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const id = entry.target.id;
            dom.navLinks.forEach((a) => a.classList.toggle('active', a.dataset.section === id));
          }
        });
      }, { rootMargin: '-38% 0px -55% 0px', threshold: 0 });
      ['workspace', 'pipeline', 'gallery'].forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
    }

    dom.menuBtn.addEventListener('click', () => {
      dom.mobileMenu.classList.contains('open') ? closeMenu() : openMenu();
    });
    dom.mobileMenu.addEventListener('click', (e) => {
      if (e.target.closest('a, button')) closeMenu();
    });
    document.addEventListener('click', (e) => {
      if (dom.mobileMenu.classList.contains('open') && !e.target.closest('#mobileMenu') && !e.target.closest('#menuBtn')) closeMenu();
    });
  }

  // ---------------------------------------------------------------------
  // Dock & mode switching
  // ---------------------------------------------------------------------
  function updateClearBtn() {
    if (dom.clearTextBtn) dom.clearTextBtn.hidden = !dom.textInput.value;
  }

  function renderChips() {
    if (!dom.quickChips) return;
    const activeKey = state.result ? state.presetKey : '';
    if (state.mode === 'text') {
      dom.quickChips.innerHTML = TEXT_PRESETS.map((p) => {
        const active = activeKey === 'text:' + p.q.toLowerCase();
        return `<button type="button" class="chip${active ? ' active' : ''}" data-chip="text" data-q="${esc(p.q)}"><i class="chip-dot" style="--c:${p.c}"></i>${esc(p.label)}</button>`;
      }).join('');
    } else {
      dom.quickChips.innerHTML = IMAGE_PRESETS.map((p) => {
        const g = state.gallery[p.index];
        if (!g) return '';
        const active = activeKey === 'image:' + p.index;
        return `<button type="button" class="chip${active ? ' active' : ''}" data-chip="image" data-index="${p.index}"><img src="${esc(assetUrl(g.image))}" alt="">${esc(p.label)}</button>`;
      }).join('');
    }
  }

  function setMode(mode, opts = {}) {
    const { focus = true, silent = false } = opts;
    if (mode !== 'text' && mode !== 'image') return;
    const changed = state.mode !== mode;
    state.mode = mode;
    dom.modeSeg.dataset.mode = mode;
    dom.segBtns.forEach((btn) => {
      const on = btn.dataset.mode === mode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    });
    dom.textField.hidden = mode !== 'text';
    dom.imageField.hidden = mode !== 'image';
    dom.inputIcon.innerHTML = `<svg class="ico" width="19" height="19" aria-hidden="true"><use href="#i-${mode === 'text' ? 'search' : 'photo'}"/></svg>`;
    renderChips();
    if (!state.result && state.booted) renderIdle();
    if (!silent && changed) {
      dom.inputWrap.classList.remove('mode-swap');
      void dom.inputWrap.offsetWidth;
      dom.inputWrap.classList.add('mode-swap');
    }
    if (focus) {
      if (mode === 'text') {
        setTimeout(() => { try { dom.textInput.focus({ preventScroll: true }); dom.textInput.select(); } catch (err) { dom.textInput.focus(); } }, 60);
      } else if (!state.file) {
        setTimeout(() => { try { dom.browseBtn.focus({ preventScroll: true }); } catch (err) { /* noop */ } }, 60);
      }
    }
  }

  function jumpToSearch() {
    closeMenu();
    if (state.mode !== 'text') setMode('text', { focus: false, silent: true });
    const rect = dom.searchDock.getBoundingClientRect();
    const offscreen = rect.bottom < 8 || rect.top > window.innerHeight - 8;
    const doFocus = () => {
      try { dom.textInput.focus({ preventScroll: true }); dom.textInput.select(); } catch (err) { dom.textInput.focus(); }
    };
    if (offscreen) {
      dom.searchDock.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      setTimeout(doFocus, reduceMotion ? 0 : 430);
    } else {
      doFocus();
    }
  }

  function clearSelectedFile() {
    state.file = null;
    state.fileDataUrl = null;
    if (dom.fileInput) dom.fileInput.value = '';
    if (dom.uploadThumb) dom.uploadThumb.removeAttribute('src');
    if (dom.uploadPreview) dom.uploadPreview.hidden = true;
    if (dom.uploadEmpty) dom.uploadEmpty.hidden = false;
  }

  async function handleFile(file, opts = {}) {
    const { autoRun = true } = opts;
    if (!file) return;
    const typeOk = (file.type && file.type.indexOf('image/') === 0) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name || '');
    if (!typeOk) { toast('That file is not an image. Use PNG, JPG, WebP, GIF or BMP.', 'warn', 3400); return; }
    if (file.size > 10 * 1024 * 1024) { toast('That image is larger than 10 MB — pick a smaller photo.', 'warn', 3600); return; }
    if (state.mode !== 'image') setMode('image', { focus: false, silent: true });
    try {
      const dataUrl = await readFileAsDataURL(file);
      state.file = file;
      state.fileDataUrl = dataUrl;
      dom.uploadThumb.src = dataUrl;
      dom.uploadName.textContent = file.name || 'Pasted photo';
      dom.uploadSize.textContent = `${formatBytes(file.size)} · ready to encode`;
      dom.uploadEmpty.hidden = true;
      dom.uploadPreview.hidden = false;
      updateClearBtn();
      if (autoRun) await performImage({ file, scroll: true, caseObj: null });
    } catch (err) {
      toast('Could not read that image file. Try another one.', 'error', 3400);
    }
  }

  function bindDock() {
    // Segmented mode control
    dom.segBtns.forEach((btn, i) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.mode === state.mode) {
          if (state.mode === 'text') { try { dom.textInput.focus({ preventScroll: true }); } catch (err) { /* noop */ } }
          return;
        }
        setMode(btn.dataset.mode);
        renderChips();
      });
      btn.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const next = dom.segBtns[(i + (e.key === 'ArrowRight' ? 1 : dom.segBtns.length - 1)) % dom.segBtns.length];
        setMode(next.dataset.mode, { focus: false, silent: true });
        next.focus();
      });
    });

    // Text field
    dom.textInput.addEventListener('input', updateClearBtn);
    dom.textInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { dom.textInput.blur(); }
    });
    dom.clearTextBtn.addEventListener('click', () => {
      dom.textInput.value = '';
      updateClearBtn();
      dom.textInput.focus();
    });

    // Buttons & file input
    dom.browseBtn.addEventListener('click', () => dom.fileInput.click());
    dom.replaceBtn.addEventListener('click', () => dom.fileInput.click());
    dom.clearFileBtn.addEventListener('click', () => {
      clearSelectedFile();
      dom.browseBtn.focus();
    });
    dom.fileInput.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) handleFile(f, { autoRun: true });
    });

    // Submit
    dom.searchDock.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.mode === 'text') {
        performText(dom.textInput.value, { scroll: true, caseObj: null });
      } else if (state.file) {
        performImage({ file: state.file, scroll: true, caseObj: null });
      } else {
        dom.fileInput.click();
      }
    });

    // Drag & drop anywhere on the dock
    let dragDepth = 0;
    const hasFiles = (e) => {
      const dt = e.dataTransfer;
      if (!dt) return false;
      if (dt.types) { for (let i = 0; i < dt.types.length; i++) if (dt.types[i] === 'Files') return true; }
      return false;
    };
    dom.searchDock.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      dom.searchDock.classList.add('dragging');
    });
    dom.searchDock.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      dom.searchDock.classList.add('dragging');
    });
    dom.searchDock.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dom.searchDock.classList.remove('dragging');
    });
    dom.searchDock.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      dom.searchDock.classList.remove('dragging');
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f, { autoRun: true });
    });

    // Quick chips
    dom.quickChips.addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      if (btn.dataset.chip === 'text') {
        dom.textInput.value = btn.dataset.q || '';
        updateClearBtn();
        performText(btn.dataset.q, { scroll: true, caseObj: null });
      } else if (btn.dataset.chip === 'image') {
        const index = Number(btn.dataset.index);
        performImage({ index, scroll: true, caseObj: findCase('image_to_text', index) });
      }
    });

    // Nav search buttons
    dom.navSearch.addEventListener('click', jumpToSearch);
    dom.mobileSearchBtn.addEventListener('click', () => { closeMenu(); jumpToSearch(); });

    document.addEventListener('keydown', (e) => {
      const modalOpen = dom.modal.classList.contains('open');
      if (e.key === 'Escape') {
        if (modalOpen) { closeDetail(); return; }
        if (dom.mobileMenu.classList.contains('open')) { closeMenu(); return; }
        if (document.activeElement === dom.textInput) dom.textInput.blur();
        return;
      }
      if (modalOpen) return;
      const target = e.target;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        jumpToSearch();
        return;
      }
      if (e.key === '/' && !typing) {
        e.preventDefault();
        jumpToSearch();
      }
    });
  }

  // ---------------------------------------------------------------------
  // API calls and result normalisation
  // ---------------------------------------------------------------------
  function findCase(direction, queryIndex) {
    for (let i = 0; i < state.cases.length; i++) {
      const c = state.cases[i];
      if (c.direction === direction && c.query_index === queryIndex) return c;
    }
    return null;
  }

  function normalizeResult(raw) {
    const meta = new Map();
    state.gallery.forEach((g) => meta.set(g.index, g));
    const top = (raw.top || []).map((t) => {
      const g = meta.get(t.index) || {};
      return Object.assign({}, g, t, {
        image: g.image || t.image || '',
        headline: t.headline || g.headline || '',
        caption: t.caption || g.caption || '',
        text: t.text || g.text || '',
        topic: t.topic || g.topic || '',
        topic_label: t.topic_label || g.topic_label || '',
        section: t.section || g.section || '',
        year: t.year || g.year || '',
        published_at: t.published_at || g.published_at || '',
        url: t.url || g.url || '',
        article_id: t.article_id || g.article_id || '',
        row: t.row || g.row,
        row_label: t.row_label || g.row_label,
      });
    }).sort((a, b) => a.rank - b.rank);
    return Object.assign({}, raw, { top });
  }

  function setBusy(busy) {
    state.busy = busy;
    dom.searchBtn.classList.toggle('loading', busy);
    dom.searchBtn.disabled = busy;
    dom.searchBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
    dom.searchBtnLabel.textContent = busy ? 'Searching' : 'Search';
    dom.workspace.classList.toggle('is-searching', busy);
    dom.resultsList.classList.toggle('is-refreshing', busy && !!state.result);
    if (busy && !state.result) showSkeleton();
  }

  function showSkeleton(label) {
    dom.resultsPanel.classList.remove('is-idle');
    const mini = `<div class="sku-mini"><span class="sku sku-rank"></span><span class="sku sku-thumb"></span><span class="sku-lines"><span class="sku sku-line w60"></span><span class="sku sku-line w85"></span></span></div>`;
    dom.resultsList.innerHTML = `<div class="sku-top"><div class="sku sku-media"></div><div class="sku-body"><div class="sku sku-line w40"></div><div class="sku sku-title"></div><div class="sku sku-title short"></div><div class="sku sku-line w85"></div><div class="sku sku-line w70"></div></div></div>${mini.repeat(3)}`;
    dom.resultsTitle.textContent = label || 'Scoring the gallery…';
    dom.allRowsBtn.hidden = true;
  }

  function renderEmptyState(title, sub) {
    dom.resultsPanel.classList.remove('is-idle');
    dom.resultsList.innerHTML = `<div class="empty-state"><svg class="ico" width="34" height="34" style="color:#9b8bff" aria-hidden="true"><use href="#i-spark"/></svg><b>${esc(title)}</b><span>${esc(sub)}</span></div>`;
    dom.resultsTitle.textContent = 'No matches yet';
    dom.allRowsBtn.hidden = true;
  }

  // ---------------------------------------------------------------------
  // Idle console — shown before the first query so nothing looks pre-searched
  // ---------------------------------------------------------------------
  function resetStatsIdle() {
    [dom.statTop, dom.statMargin, dom.statMean].forEach((el) => {
      if (!el) return;
      if (el._raf) cancelAnimationFrame(el._raf);
      el._raf = 0;
      el._val = null;
      el.textContent = '—';
    });
    if (dom.statTopRow) dom.statTopRow.textContent = 'Row — · awaiting query';
  }

  function renderFingerprintIdle(isText) {
    if (!dom.fingerprint) return;
    const bins = 64;
    dom.fingerprint.classList.add('is-idle');
    dom.fingerprint.innerHTML = Array.from({ length: bins }, (_, i) => `<span class="fp-col idle" style="--i:${i}"><i></i></span>`).join('')
      + `<span class="fp-idle-note"><span>Query vector appears here after a search</span></span>`;
    dom.vecDim.textContent = 512;
    dom.vecMode.textContent = (isText ? 'text' : 'image') + ' tower';
    dom.vecBadge.textContent = `${bins} bins`;
    dom.vecNote.innerHTML = `Each bar averages <b>8</b> of the <b>512</b> L2-normalized dimensions from the <b>${isText ? 'text' : 'image'} tower</b> — ${bins} bins in all. Pink and amber lean positive; cyan and violet lean negative.`;
  }

  function renderIdle() {
    if (state.result) return;
    const isText = state.mode !== 'image';
    state.presetKey = '';
    dom.resultsPanel.classList.add('is-idle');

    // Query bar
    dom.qbIcon.innerHTML = `<svg class="ico" width="18" height="18" aria-hidden="true"><use href="#i-${isText ? 'search' : 'photo'}"/></svg>`;
    dom.qbKicker.innerHTML = `<span class="qb-mode">${isText ? 'Text → Photo' : 'Photo → Caption'}</span><span>·</span><span>${isText ? 'image features' : 'caption features'}</span>`;
    dom.qbQuery.innerHTML = `<span class="q-idle">${isText ? 'Waiting for your first query…' : 'Waiting for a photo…'}</span>`;
    dom.qbChips.innerHTML = [
      state.usingStatic ? `<span class="qb-chip static"><i class="dot"></i>static snapshot</span>` : `<span class="qb-chip live"><i class="dot"></i>live engine</span>`,
      `<span class="qb-chip">10 rows ready</span>`,
      `<span class="qb-chip">10 × 512</span>`,
    ].join('');

    // Results
    dom.resultsTitle.textContent = 'Waiting for the first search';
    dom.allRowsBtn.hidden = true;
    dom.resultsList.classList.remove('is-refreshing');
    const orbit = (icon) => `<span class="idle-orbit" aria-hidden="true">
        <span class="orbit-glow"></span>
        <span class="orbit-ring ring-outer"></span>
        <span class="orbit-ring ring-inner"></span>
        <span class="orbit-spin spin-outer"><i class="orbit-dot dot-gold"></i><i class="orbit-dot dot-amber"></i></span>
        <span class="orbit-spin spin-inner"><i class="orbit-dot dot-cream"></i><i class="orbit-dot dot-violet"></i></span>
        <span class="idle-core"><svg class="ico" width="24" height="24"><use href="#i-${icon}"/></svg></span>
      </span>`;
    if (isText) {
      dom.resultsList.innerHTML = `<div class="empty-state idle">
        ${orbit('search')}
        <b>Nothing searched yet</b>
        <span>Type what you remember in the dock above — ten photos and ten captions are loaded and waiting to be scored.</span>
        <div class="idle-tries"><span class="idle-tries-label">Try</span>${TEXT_PRESETS.slice(0, 3).map((it) => `<button type="button" class="idle-try" data-idle-try="${esc(it.q)}">${esc(it.label)}</button>`).join('')}</div>
        <a class="idle-link" href="#gallery">or pick a photo in the gallery ↓</a>
      </div>`;
    } else {
      const picks = IMAGE_PRESETS.slice(0, 3).map((it) => {
        const g = state.gallery[it.index];
        return g ? `<button type="button" class="idle-try idle-photo" data-idle-img="${it.index}"><img src="${esc(assetUrl(g.image))}" alt="">${esc(it.label)}</button>` : '';
      }).join('');
      dom.resultsList.innerHTML = `<div class="empty-state idle">
        ${orbit('photo')}
        <b>No photo picked yet</b>
        <span>Choose a photo above, drop an image here, or click any card in the gallery — its caption ranking will appear here.</span>
        <div class="idle-tries"><span class="idle-tries-label">Try</span>${picks}</div>
        <a class="idle-link" href="#gallery">browse all ten photos ↓</a>
      </div>`;
    }

    // Chart, stats, fingerprint, live readout
    chart.idle = true;
    chart.lastScores = null;
    chart.fromScores = null;
    chart.armed = false;
    chart.holdZero = false;
    drawIdleChart();
    resetStatsIdle();
    renderFingerprintIdle(isText);

    dom.liveBadge.textContent = state.usingStatic ? 'snapshot' : 'waiting';
    dom.liveRows.innerHTML = `
      <div class="live-row"><span>query_feature</span><b>—</b></div>
      <div class="live-row"><span>${isText ? 'target: img_feature' : 'target: text_feature'}</span><b>10 × 512 · L2-normalized</b></div>
      <div class="live-row"><span>rank(scores)[:3]</span><b>—</b></div>
      <div class="live-row"><span>top score</span><b>—</b></div>
      <div class="live-row"><span>round trip</span><b>—</b></div>`;
    setCodeTab(isText ? 'text' : 'image');
  }

  function handleSearchFailure(err) {
    const msg = (err && err.message) ? err.message : 'Search failed.';
    if (/Failed to fetch|NetworkError|Load failed|Network request failed/i.test(msg)) {
      toast('Cannot reach the local engine. Is “python serve_web.py” still running?', 'error', 4800);
      setEngineUI('error');
    } else {
      toast(msg, 'error', 4200);
    }
    if (!state.result) renderEmptyState('No result yet', 'Check the engine status, then try again.');
    flashStatus();
  }

  function markCase(c, ok) {
    if (!c) return;
    state.caseResults[c.case_id] = ok;
    const chip = dom.casesGrid.querySelector(`[data-case="${c.case_id}"]`);
    if (chip) {
      chip.classList.remove('running', 'pass', 'fail');
      chip.classList.add(ok ? 'pass' : 'fail');
    }
    updateCasesScore();
  }

  function updateCasesScore() {
    if (!dom.casesScore) return;
    const ids = Object.keys(state.caseResults);
    const passed = ids.filter((id) => state.caseResults[id]).length;
    const total = state.cases.length || 10;
    dom.casesScore.textContent = ids.length ? `${passed} / ${total} passed · ${ids.length} run` : `0 / ${total} checked`;
    dom.casesScore.classList.toggle('all-pass', ids.length === total && passed === total);
  }

  function verdictToast(c, result) {
    if (!c || !result || !result.top || !result.top[0]) return;
    const got = result.top[0];
    const exp = state.gallery[c.expected_index];
    const ok = got.index === c.expected_index;
    toast(ok
      ? `${c.case_id} · ${c.label} — row ${got.row_label} returned as expected`
      : `${c.case_id} · ${c.label} — expected row ${exp ? exp.row_label : '?'} but got row ${got.row_label}`,
      ok ? 'ok' : 'warn', 3600);
  }

  // ---------------------------------------------------------------------
  // Search actions
  // ---------------------------------------------------------------------
  async function performText(query, opts = {}) {
    const { scroll = false, caseObj = null, bulk = false } = opts;
    if (state.bulkRunning && !bulk) { toast('Running the ten deck checks — one moment.', 'info', 1600); return null; }
    const q = String(query == null ? '' : query).trim();
    if (!q) {
      toast('Type a few words first — try “a panda”.', 'warn', 2400);
      if (state.mode === 'text') {
        dom.inputWrap.classList.remove('shake');
        void dom.inputWrap.offsetWidth;
        dom.inputWrap.classList.add('shake');
        try { dom.textInput.focus({ preventScroll: true }); } catch (err) { /* noop */ }
      }
      return null;
    }
    if (q.length > 400) { toast('Please keep the query under 400 characters.', 'warn', 3200); return null; }

    const seq = ++state.seq;
    state.currentCase = caseObj || null;
    state.caseVerdict = null;
    if (!bulk) state.showAll = false;
    setBusy(true);

    let raw = null;
    if (state.usingStatic) {
      const entry = SNAP && SNAP.text ? SNAP.text[q.toLowerCase()] : null;
      if (!entry) {
        if (seq === state.seq) {
          setBusy(false);
          if (!state.result) renderEmptyState('Static snapshot has preset queries only', 'Run “python serve_web.py” for live search over any phrase.');
          flashStatus();
        }
        toast('Static snapshot covers preset queries only — run “python serve_web.py” for live search.', 'warn', 4200);
        return null;
      }
      if (!reduceMotion) await wait(170);
      if (seq !== state.seq) return null;
      raw = entry;
    } else {
      try {
        raw = await fetchJSON('/api/search/text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: q }),
        });
      } catch (err) {
        if (seq !== state.seq) return null;
        setBusy(false);
        handleSearchFailure(err);
        return null;
      }
      if (seq !== state.seq) return null;
    }

    const result = normalizeResult(raw);
    result._preview = null;
    result._previewName = q;
    state.presetKey = 'text:' + q.toLowerCase();
    applyResult(result, { scroll, bulk });
    if (seq === state.seq) setBusy(false);
    if (caseObj && !bulk) verdictToast(caseObj, result);
    return result;
  }

  async function performImage(opts = {}) {
    const { index = null, file = null, scroll = false, caseObj = null, bulk = false } = opts;
    if (state.bulkRunning && !bulk) { toast('Running the ten deck checks — one moment.', 'info', 1600); return null; }
    if (index == null && !file) return null;

    const seq = ++state.seq;
    state.currentCase = caseObj || null;
    state.caseVerdict = null;
    if (!bulk) state.showAll = false;
    setBusy(true);

    let raw = null;
    let preview = null;
    let previewName = '';

    if (index != null) {
      const g = state.gallery[index];
      if (!g) { setBusy(false); toast('That gallery row could not be found.', 'error', 3000); return null; }
      preview = assetUrl(g.image);
      previewName = `Row ${g.row_label} · ${g.headline}`;
      if (state.usingStatic) {
        const entry = SNAP && SNAP.image ? SNAP.image[String(index)] : null;
        if (!entry) { setBusy(false); toast('Static snapshot has no result for that row.', 'warn', 3000); return null; }
        if (!reduceMotion) await wait(140);
        if (seq !== state.seq) return null;
        raw = entry;
      } else {
        try {
          raw = await fetchJSON('/api/search/image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ index }),
          });
        } catch (err) {
          if (seq !== state.seq) return null;
          setBusy(false);
          handleSearchFailure(err);
          return null;
        }
        if (seq !== state.seq) return null;
      }
    } else {
      if (state.usingStatic) {
        setBusy(false);
        toast('Photo encoding needs the live NumPy engine — run “python serve_web.py”.', 'warn', 4200);
        flashStatus();
        return null;
      }
      let dataUrl = state.file === file ? state.fileDataUrl : null;
      if (!dataUrl) {
        try {
          dataUrl = await readFileAsDataURL(file);
        } catch (err) {
          if (seq === state.seq) { setBusy(false); toast('Could not read that image file.', 'error', 3200); }
          return null;
        }
        if (seq !== state.seq) return null;
        if (state.file === file) state.fileDataUrl = dataUrl;
      }
      preview = dataUrl;
      previewName = (file && file.name) ? file.name : 'Uploaded photo';
      try {
        raw = await fetchJSON('/api/search/image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: dataUrl, name: previewName }),
        });
      } catch (err) {
        if (seq !== state.seq) return null;
        setBusy(false);
        handleSearchFailure(err);
        return null;
      }
      if (seq !== state.seq) return null;
    }

    const result = normalizeResult(raw);
    result._preview = preview;
    result._previewName = previewName;
    state.presetKey = index != null ? 'image:' + index : 'image:upload';
    applyResult(result, { scroll, bulk });
    if (seq === state.seq) setBusy(false);
    if (caseObj && !bulk) verdictToast(caseObj, result);
    return result;
  }

  async function runCase(c, opts = {}) {
    const { scroll = true, bulk = false } = opts;
    const isText = c.direction === 'text_to_image';
    if (isText) {
      setMode('text', { focus: false, silent: true });
      const row = state.gallery[c.query_index];
      const q = row ? row.text : '';
      dom.textInput.value = q;
      updateClearBtn();
      return performText(q, { scroll, caseObj: c, bulk });
    }
    setMode('image', { focus: false, silent: true });
    return performImage({ index: c.query_index, scroll, caseObj: c, bulk });
  }

  async function runAllCases() {
    if (state.bulkRunning) return;
    if (!state.cases.length) { toast('No curated cases are loaded.', 'warn'); return; }
    if (state.busy) { await wait(380); }
    state.bulkRunning = true;
    state.caseResults = {};
    state.caseVerdict = null;
    if (dom.casesGrid) $$('.case-chip', dom.casesGrid).forEach((ch) => ch.classList.remove('pass', 'fail', 'running'));
    dom.runCasesBtn.disabled = true;
    dom.runCasesBtn.classList.add('running');
    dom.casesScore.classList.remove('all-pass');
    updateCasesScore();
    scrollToWorkspace();

    const total = state.cases.length;
    let passed = 0;
    for (let i = 0; i < total; i++) {
      const c = state.cases[i];
      dom.runCasesLabel.textContent = `Checking ${i + 1} / ${total}…`;
      const chip = dom.casesGrid.querySelector(`[data-case="${c.case_id}"]`);
      if (chip) { chip.classList.remove('pass', 'fail'); chip.classList.add('running'); }
      const result = await runCase(c, { scroll: false, bulk: true });
      const ok = !!(result && result.top && result.top[0] && result.top[0].index === c.expected_index);
      if (ok) passed++;
      if (!result) markCase(c, false);
      if (chip) chip.classList.remove('running');
      // markCase is also called inside applyResult; keep the chip in sync in all paths
      if (chip) { chip.classList.remove('pass', 'fail'); chip.classList.add(ok ? 'pass' : 'fail'); }
      state.caseResults[c.case_id] = ok;
      updateCasesScore();
      await wait(state.usingStatic ? 300 : 540);
    }

    state.bulkRunning = false;
    dom.runCasesBtn.disabled = false;
    dom.runCasesBtn.classList.remove('running');
    dom.runCasesLabel.textContent = passed === total ? `All ${total} passed ✓` : `Re-run checks (${passed}/${total})`;
    updateCasesScore();
    toast(`${passed} / ${total} curated deck checks passed${passed === total ? ' — ranking, chart and stored media all agree.' : '.'}`, passed === total ? 'ok' : 'warn', 4800);
  }

  // ---------------------------------------------------------------------
  // Rendering: query bar, results, stats, fingerprint, live code values
  // ---------------------------------------------------------------------
  function applyResult(result, opts = {}) {
    const { scroll = false, bulk = false } = opts;
    state.result = result;
    if (!bulk) state.showAll = false;

    if (state.currentCase) {
      const ok = !!(result.top[0] && result.top[0].index === state.currentCase.expected_index);
      state.caseVerdict = { ok, case: state.currentCase };
      markCase(state.currentCase, ok);
    } else {
      state.caseVerdict = null;
    }

    if (!state.usingStatic && state.health && dom.statusDot.classList.contains('error')) setEngineUI('live', state.health);
    dom.resultsPanel.classList.remove('is-idle');

    renderQueryBar(result);
    renderResults(result);
    renderChartResult(result, true);
    renderStats(result);
    renderFingerprint(result);
    renderLive(result);
    renderChips();
    setCodeTab(result.mode === 'text_to_image' ? 'text' : 'image');
    if (scroll) scrollToWorkspace();
  }

  function renderQueryBar(result) {
    const isText = result.mode === 'text_to_image';
    dom.qbIcon.innerHTML = `<svg class="ico" width="18" height="18" aria-hidden="true"><use href="#i-${isText ? 'text' : 'photo'}"/></svg>`;
    dom.qbKicker.innerHTML = `<span class="qb-mode">${isText ? 'Text → Photo' : 'Photo → Caption'}</span><span>·</span><span>${isText ? 'scoring image features' : 'scoring caption features'}</span>`;

    let qHtml;
    if (isText) {
      qHtml = `<span class="q-quote">“</span><span class="q-text">${highlight(result.query, result.query)}</span><span class="q-quote">”</span>`;
    } else {
      const preview = result._preview || assetUrl(result.query_image) || '';
      qHtml = `${preview ? `<span class="q-thumb"><img src="${esc(preview)}" alt=""></span>` : ''}<span class="q-name">${esc(result._previewName || result.query_name || 'Uploaded photo')}</span>`;
    }
    dom.qbQuery.innerHTML = qHtml;
    dom.qbQuery.classList.remove('swap');
    void dom.qbQuery.offsetWidth;
    dom.qbQuery.classList.add('swap');

    const chips = [];
    chips.push(state.usingStatic
      ? `<span class="qb-chip static"><i class="dot"></i>static snapshot</span>`
      : `<span class="qb-chip live"><i class="dot"></i>live engine</span>`);
    if (result.query_row != null) chips.push(`<span class="qb-chip">stored feature</span>`);
    else chips.push(`<span class="qb-chip">${Math.max(0, Math.round(result.latency_ms || 0))} ms</span>`);
    chips.push(`<span class="qb-chip">10 × 512</span>`);
    if (state.caseVerdict) {
      const c = state.caseVerdict.case;
      const got = result.top[0];
      if (state.caseVerdict.ok) {
        chips.push(`<span class="qb-chip case"><svg class="ico" width="11" height="11" aria-hidden="true"><use href="#i-check"/></svg>${esc(c.case_id)} · row ${got.row_label} as expected</span>`);
      } else {
        chips.push(`<span class="qb-chip case fail">${esc(c.case_id)} · expected row ${pad2(c.expected_index + 1)}, got ${got.row_label}</span>`);
      }
    }
    dom.qbChips.innerHTML = chips.join('');
  }

  function topCardHtml(item, result, isText) {
    const pal = paletteFor(item.topic);
    const img = assetUrl(item.image);
    const q = isText ? result.query : '';
    const title = isText ? highlight(item.headline, q) : highlight(item.caption, '');
    const sub = isText ? highlight(item.caption, q) : highlight(item.headline, '');
    const lead = result.stats ? result.stats.margin : 0;
    const leadLabel = result.top.length > 1 ? `+${fmt(lead)} vs #2` : 'only row';
    return `<article class="res-card top-card" tabindex="0" role="button" data-open="${item.index}" aria-label="Open details for top match, row ${item.row_label}: ${esc(item.headline)}" style="--i:0">
      <div class="top-media">
        <img src="${esc(img)}" alt="${esc(item.headline)}" draggable="false">
        <span class="rank-ribbon"><b>${pad2(item.rank)}</b> ${isText ? 'Top photo' : 'Top caption'}</span>
        <span class="score-orb"><b>${fmt(item.score)}</b><small>cosine score</small></span>
      </div>
      <div class="top-body">
        <div class="tags">
          <span class="tag row-tag">Row ${item.row_label}</span>
          <span class="tag" style="--c1:${pal.c1};--c2:${pal.c2}"><i></i>${esc(item.topic_label || pal.label)}</span>
          ${item.year ? `<span class="tag">${esc(item.year)}</span>` : ''}
        </div>
        <h3 class="res-title">${title}</h3>
        ${isText ? `<p class="res-caption">${sub}</p>` : `<p class="res-headline-line">${sub}</p>`}
        <div class="top-foot">
          <span class="mini-compare">${isText ? 'lead over runner-up' : 'lead over next caption'}<b>${leadLabel}</b></span>
          <button type="button" class="inspect-btn" data-open="${item.index}">Inspect match <svg class="ico" width="14" height="14" aria-hidden="true"><use href="#i-diagonal"/></svg></button>
        </div>
      </div>
    </article>`;
  }

  function miniCardHtml(item, result, isText, maxScore) {
    const pal = paletteFor(item.topic);
    const q = isText ? result.query : '';
    const title = isText ? highlight(item.headline, q) : highlight(item.caption, '');
    const sub = isText ? highlight(item.caption, q) : highlight(item.headline, '');
    const pct = clamp((item.score || 0) / maxScore, 0.06, 1) * 100;
    return `<article class="res-card mini-card" tabindex="0" role="button" data-open="${item.index}" aria-label="Open details for rank ${item.rank}, row ${item.row_label}: ${esc(item.headline)}" style="--i:${item.rank - 1};--c1:${pal.c1};--c2:${pal.c2};--mc:${pal.c1}">
      <span class="mini-rank" aria-hidden="true">${pad2(item.rank)}</span>
      <span class="mini-thumb"><img src="${esc(assetUrl(item.image))}" alt="" loading="lazy" draggable="false"></span>
      <div class="mini-main">
        <div class="mini-tags"><span class="mrow">Row ${item.row_label}</span><span>·</span><span class="mtopic">${esc(item.topic_label || pal.label)}</span>${item.year ? `<span>·</span><span>${esc(item.year)}</span>` : ''}</div>
        <h4>${title}</h4>
        <p>${sub}</p>
      </div>
      <div class="mini-score" aria-label="Score ${fmt(item.score)}"><b>${fmt(item.score)}</b><span class="mini-bar"><i style="width:${pct.toFixed(1)}%"></i></span></div>
    </article>`;
  }

  function renderResults(result) {
    const isText = result.mode === 'text_to_image';
    dom.resultsTitle.textContent = isText ? 'Photos ranked by similarity' : 'Captions ranked by similarity';
    dom.allRowsBtn.hidden = !(result.top.length > 5);
    dom.allRowsBtn.textContent = state.showAll ? 'Show top 5' : `All ${result.top.length} rows`;
    const rows = state.showAll ? result.top : result.top.slice(0, 5);
    const maxScore = Math.max.apply(null, result.scores.concat([0.0001]));
    dom.resultsList.classList.remove('is-refreshing');
    dom.resultsList.innerHTML = rows.map((item, i) => (i === 0 ? topCardHtml(item, result, isText) : miniCardHtml(item, result, isText, maxScore))).join('');
  }

  function bindResultList() {
    dom.resultsList.addEventListener('click', (e) => {
      const idleTry = e.target.closest('[data-idle-try]');
      if (idleTry) {
        const q = idleTry.dataset.idleTry;
        setMode('text', { focus: false, silent: true });
        dom.textInput.value = q;
        updateClearBtn();
        performText(q, { scroll: false, caseObj: null });
        return;
      }
      const idleImg = e.target.closest('[data-idle-img]');
      if (idleImg) {
        const idx = Number(idleImg.dataset.idleImg);
        setMode('image', { focus: false, silent: true });
        performImage({ index: idx, scroll: false, caseObj: findCase('image_to_text', idx) });
        return;
      }
      const target = e.target.closest('[data-open]');
      if (!target) return;
      openDetail(Number(target.dataset.open));
    });
    dom.resultsList.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.res-card');
      if (!card || e.target !== card) return;
      e.preventDefault();
      openDetail(Number(card.dataset.open));
    });
    dom.allRowsBtn.addEventListener('click', () => {
      if (!state.result) return;
      state.showAll = !state.showAll;
      renderResults(state.result);
    });
  }

  function animateNumber(el, to, digits = 3, prefix = '', dur = 660) {
    if (!el) return;
    if (el._raf) cancelAnimationFrame(el._raf);
    const from = Number.isFinite(el._val) ? el._val : 0;
    const target = Number(to) || 0;
    if (reduceMotion || dur <= 0) {
      el._val = target;
      el.textContent = prefix + target.toFixed(digits);
      return;
    }
    const start = performance.now();
    const tick = (now) => {
      const p = clamp((now - start) / dur, 0, 1);
      const e = 1 - Math.pow(1 - p, 3);
      const v = from + (target - from) * e;
      el.textContent = prefix + v.toFixed(digits);
      el._val = v;
      if (p < 1) el._raf = requestAnimationFrame(tick);
      else { el._raf = 0; el._val = target; el.textContent = prefix + target.toFixed(digits); }
    };
    el._raf = requestAnimationFrame(tick);
  }

  function renderStats(result) {
    const s = result.stats || {};
    const top = result.top[0] || {};
    animateNumber(dom.statTop, s.top_score, 3);
    dom.statTopRow.textContent = `Row ${top.row_label || '—'} · ${top.topic_label || 'match'}`;
    animateNumber(dom.statMargin, s.margin, 3, '+');
    animateNumber(dom.statMean, s.mean, 3);
  }

  function renderFingerprint(result) {
    const vec = result.vector || [];
    if (!dom.fingerprint) return;
    dom.fingerprint.classList.remove('is-idle');
    const maxAbs = Math.max(0.0001, Math.max.apply(null, vec.map((v) => Math.abs(v))));
    dom.fingerprint.innerHTML = vec.map((v, i) => {
      const mag = Math.pow(Math.abs(v) / maxAbs, 0.82);
      const hue = v >= 0 ? 336 - mag * 42 : 188 + mag * 74;
      const h = clamp(Math.abs(v) / maxAbs, 0, 1).toFixed(3);
      return `<span class="fp-col ${v >= 0 ? 'pos' : 'neg'}" style="--i:${i}" title="Dims ${i * 8}–${i * 8 + 7} · ${v >= 0 ? '+' : ''}${Number(v).toFixed(4)}"><i style="--h:${h};--c:hsl(${hue.toFixed(0)} 92% 66%)"></i></span>`;
    }).join('');
    const tower = result.vector_tower === 'image' ? 'image' : 'text';
    dom.vecDim.textContent = result.vector_dim || 512;
    dom.vecMode.textContent = tower + ' tower';
    dom.vecBadge.textContent = `${result.vector_bins || vec.length} bins`;
    dom.vecNote.innerHTML = `Each bar averages <b>8</b> of the <b>${result.vector_dim || 512}</b> L2-normalized dimensions from the <b>${tower} tower</b> — ${result.vector_bins || vec.length} bins in all. Pink and amber lean positive; cyan and violet lean negative.`;
  }

  // ---------------------------------------------------------------------
  // Bar chart
  // ---------------------------------------------------------------------
  const chart = {
    svg: null, wrap: null, tip: null,
    lastScores: null, fromScores: null, topIndex: 0, topics: [], mode: '',
    animate: true, raf: 0, renderedWidth: 0, groups: [], tipIndex: null,
    armed: false, visibleRatio: 0, holdZero: false, renderedHeight: 0,
    idle: true,
  };

  // Chart height scales with the viewport so the whole console can share one screen.
  function chartHeightFor(w) {
    if (w < 440) return 256;
    return Math.round(clamp(window.innerHeight * 0.24, 184, 280));
  }

  function easeOutBack(p, s) {
    const c3 = s + 1;
    const u = p - 1;
    return 1 + c3 * u * u * u + s * u * u;
  }

  function barPath(x, y, w, h, r) {
    h = Math.max(0, h);
    r = Math.max(0, Math.min(r, w / 2, h));
    if (h <= 0.02) return `M ${x} ${y} h ${w} v 0.02 h ${-w} Z`;
    return `M ${x} ${y + h} L ${x} ${y + r} Q ${x} ${y} ${x + r} ${y} L ${x + w - r} ${y} Q ${x + w} ${y} ${x + w} ${y + r} L ${x + w} ${y + h} Z`;
  }

  function renderChartResult(result, animate) {
    const scores = (result.scores || []).map((v) => clamp(Number(v) || 0, 0, 1));
    const zeros = scores.map(() => 0);
    const prev = chart.lastScores ? chart.lastScores.slice() : null;
    const same = !!(prev && prev.length === scores.length);
    const canAnimate = !!animate && !reduceMotion;
    const visible = chart.visibleRatio > 0.04;
    chart.idle = false;
    chart.lastScores = scores.slice();
    chart.topIndex = (result.stats && Number.isInteger(result.stats.top_index)) ? result.stats.top_index : 0;
    chart.mode = result.mode;
    chart.topics = state.gallery.map((g) => g.topic);
    if (canAnimate && !visible) {
      // Off-screen: park every bar on the baseline; the section observer raises them from 0 on arrival.
      chart.armed = true;
      chart.holdZero = true;
      chart.animate = false;
      chart.fromScores = zeros;
    } else {
      chart.armed = false;
      chart.holdZero = false;
      chart.animate = canAnimate;
      chart.fromScores = (canAnimate && same) ? prev : zeros;
    }
    drawChart();
  }

  function playRiseChart() {
    if (!chart.lastScores || !chart.svg || reduceMotion) return;
    chart.armed = false;
    chart.holdZero = false;
    chart.animate = true;
    chart.fromScores = chart.lastScores.map(() => 0);
    drawChart();
  }

  function initChartVisibility() {
    if (!('IntersectionObserver' in window) || !dom.chartPanel) {
      chart.visibleRatio = 1;
      chart.armed = false;
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        const r = en.isIntersecting ? en.intersectionRatio : 0;
        chart.visibleRatio = r;
        if (r >= 0.12) {
          // Arrived at the chart section → replay the rise-from-zero every time it comes back.
          if (chart.armed && chart.lastScores) playRiseChart();
          chart.armed = false;
        } else if (r < 0.04) {
          chart.armed = true;
        }
      });
    }, { threshold: [0, 0.04, 0.12, 0.3, 0.6] });
    io.observe(dom.chartPanel);
  }

  function hideChartTip() {
    if (!dom.chartTip) return;
    dom.chartTip.classList.remove('show');
    chart.tipIndex = null;
    chart.groups.forEach((g) => g.classList.remove('is-hover'));
  }

  function showChartTip(index, clientX, clientY) {
    const result = state.result;
    if (!result) return;
    const item = result.top.find((t) => t.index === index);
    if (!item) return;
    const pal = paletteFor(item.topic);
    const isText = result.mode === 'text_to_image';
    dom.chartTip.innerHTML = `<div class="tip-top"><span>Row ${item.row_label} · rank ${pad2(item.rank)}</span><b style="color:${pal.c1}">${esc(item.topic_label || pal.label)}</b></div>
      <div class="tip-score">${fmt(item.score)}</div>
      <div class="tip-title">${esc(isText ? item.headline : item.caption)}</div>
      <div class="tip-sub">${esc(isText ? item.caption : item.headline)}</div>
      <div class="tip-cta">Click to inspect →</div>`;
    const wrapRect = chart.wrap.getBoundingClientRect();
    dom.chartTip.classList.add('show');
    const tw = dom.chartTip.offsetWidth;
    const th = dom.chartTip.offsetHeight;
    const px = clientX - wrapRect.left;
    const py = clientY - wrapRect.top;
    let x = px + 16;
    let y = py - th - 12;
    if (x + tw > wrapRect.width - 4) x = px - tw - 16;
    if (x < 4) x = 4;
    if (y < 4) y = py + 20;
    if (y + th > wrapRect.height - 4) y = wrapRect.height - th - 4;
    dom.chartTip.style.left = `${Math.round(x)}px`;
    dom.chartTip.style.top = `${Math.round(y)}px`;
    chart.tipIndex = index;
    chart.groups.forEach((g, i) => g.classList.toggle('is-hover', i === index));
  }

  function bindChartHover(groups) {
    groups.forEach((g) => {
      const idx = Number(g.dataset.index);
      g.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'touch') return;
        showChartTip(idx, e.clientX, e.clientY);
      });
      g.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        if (chart.tipIndex !== idx) showChartTip(idx, e.clientX, e.clientY);
        else {
          const wrapRect = chart.wrap.getBoundingClientRect();
          const tw = dom.chartTip.offsetWidth;
          const th = dom.chartTip.offsetHeight;
          const px = e.clientX - wrapRect.left;
          const py = e.clientY - wrapRect.top;
          let x = px + 16;
          let y = py - th - 12;
          if (x + tw > wrapRect.width - 4) x = px - tw - 16;
          if (x < 4) x = 4;
          if (y < 4) y = py + 20;
          if (y + th > wrapRect.height - 4) y = wrapRect.height - th - 4;
          dom.chartTip.style.left = `${Math.round(x)}px`;
          dom.chartTip.style.top = `${Math.round(y)}px`;
        }
      });
      g.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'touch') return;
        hideChartTip();
      });
      g.addEventListener('click', () => {
        hideChartTip();
        openDetail(idx);
      });
    });
  }

  function drawIdleChart() {
    if (!chart.svg || !chart.wrap) return;
    if (chart.raf) { cancelAnimationFrame(chart.raf); chart.raf = 0; }
    hideChartTip();
    const w = Math.max(CHART_MIN_W, Math.round(chart.wrap.clientWidth));
    const h = chartHeightFor(w);
    chart.renderedWidth = w;
    chart.renderedHeight = h;
    const svg = chart.svg;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.style.height = `${h}px`;
    const M = { l: w < 440 ? 33 : 42, r: w < 440 ? 8 : 12, t: w < 440 ? 28 : 34, b: 34 };
    const plotW = w - M.l - M.r;
    const plotH = h - M.t - M.b;
    const baseY = M.t + plotH;
    const rows = state.gallery || [];
    const n = Math.max(1, rows.length || 10);
    const slot = plotW / n;
    const barW = Math.max(14, Math.min(42, slot * 0.58));
    const radius = Math.min(10, barW / 2);
    let grid = '';
    [0, 0.25, 0.5, 0.75, 1].forEach((v) => {
      const y = (baseY - v * plotH + 0.5).toFixed(1);
      grid += `<line class="${v === 0 ? 'chart-base' : 'chart-grid'}" x1="${M.l}" y1="${y}" x2="${w - M.r}" y2="${y}"/>`;
      const label = v === 0 ? '0' : v === 1 ? '1.0' : v.toFixed(2);
      grid += `<text class="chart-tick" x="${M.l - 9}" y="${(baseY - v * plotH + 3.5).toFixed(1)}" text-anchor="end">${label}</text>`;
    });
    let ghosts = '';
    for (let i = 0; i < n; i++) {
      const x = M.l + slot * i + (slot - barW) / 2;
      const g = rows[i] || {};
      ghosts += `<rect class="bar-track idle-track" x="${x.toFixed(1)}" y="${M.t}" width="${barW.toFixed(1)}" height="${plotH}" rx="${radius.toFixed(1)}" fill="url(#barTrackIdle)" stroke="rgba(255,255,255,.075)" stroke-dasharray="3 5" style="animation-delay:${(i * 140)}ms"/>`;
      ghosts += `<text class="chart-x" x="${(x + barW / 2).toFixed(1)}" y="${baseY + 19}" text-anchor="middle">${esc(g.row_label || pad2(i + 1))}</text>`;
    }
    const note = w < 440 ? 'Search to fill the chart' : 'Ten rows, ready to score — run a query to raise the bars';
    const noteW = Math.min(plotW - 6, note.length * 6.25 + 28);
    const noteX = M.l + (plotW - noteW) / 2;
    const noteY = M.t + plotH * 0.5 - 12;
    svg.innerHTML = `<defs><linearGradient id="barTrackIdle" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgba(255,255,255,.05)"/><stop offset="1" stop-color="rgba(255,255,255,.012)"/></linearGradient></defs>${grid}${ghosts}<rect class="chart-idle-pill" x="${noteX.toFixed(1)}" y="${noteY.toFixed(1)}" width="${noteW.toFixed(1)}" height="24" rx="12"/><text class="chart-idle-note" x="${(M.l + plotW / 2).toFixed(1)}" y="${(noteY + 16).toFixed(1)}" text-anchor="middle">${esc(note)}</text>`;
    svg.setAttribute('aria-label', 'Empty score chart by gallery row. Run a search to score the ten rows.');
    chart.groups = [];
  }

  function drawChart() {
    if (!chart.svg || !chart.wrap) return;
    if (!chart.lastScores) { if (chart.idle) drawIdleChart(); return; }
    if (chart.raf) { cancelAnimationFrame(chart.raf); chart.raf = 0; }
    hideChartTip();
    const scores = chart.lastScores;
    const n = scores.length;
    const from = (chart.fromScores && chart.fromScores.length === n) ? chart.fromScores : scores;
    const heldZero = !!chart.holdZero && !chart.animate;
    const rising = !!chart.animate && !reduceMotion;
    const dur = 760;
    const stagger = 38;
    const w = Math.max(CHART_MIN_W, Math.round(chart.wrap.clientWidth));
    const h = chartHeightFor(w);
    chart.renderedWidth = w;
    chart.renderedHeight = h;
    const svg = chart.svg;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.style.height = `${h}px`;

    const M = { l: w < 440 ? 33 : 42, r: w < 440 ? 8 : 12, t: w < 440 ? 28 : 34, b: 34 };
    const plotW = w - M.l - M.r;
    const plotH = h - M.t - M.b;
    const baseY = M.t + plotH;
    const slot = plotW / n;
    const barW = Math.max(14, Math.min(42, slot * 0.58));
    const radius = Math.min(9, barW / 2);
    const xOf = (i) => M.l + slot * i + (slot - barW) / 2;
    const cxOf = (i) => xOf(i) + barW / 2;
    const yOf = (v) => baseY - clamp(v, 0, 1) * plotH;
    const topIndex = chart.topIndex;
    const rows = state.gallery;

    let defs = `<defs>
      <linearGradient id="barTop" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#ffe27a"/><stop offset=".42" stop-color="#ff6aa9"/><stop offset="1" stop-color="#7b6bff"/>
      </linearGradient>
      <linearGradient id="barSheen" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff" stop-opacity=".42"/><stop offset=".5" stop-color="#fff" stop-opacity=".05"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="barTrack" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="rgba(255,255,255,.055)"/><stop offset="1" stop-color="rgba(255,255,255,.02)"/>
      </linearGradient>
      <filter id="barGlow" x="-120%" y="-40%" width="340%" height="200%">
        <feDropShadow dx="0" dy="5" stdDeviation="6.5" flood-color="#ff5fa2" flood-opacity=".55"/>
      </filter>
      <linearGradient id="sweepG" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".17"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </linearGradient>
      <clipPath id="plotClip"><rect x="${M.l}" y="${M.t - 8}" width="${plotW}" height="${plotH + 14}"/></clipPath>`;
    for (let i = 0; i < n; i++) {
      const pal = paletteFor(chart.topics[i]);
      defs += `<linearGradient id="barG${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.c1}"/><stop offset="1" stop-color="${pal.c2}"/></linearGradient>`;
    }
    defs += '</defs>';

    // Grid + y ticks
    let grid = '';
    [0, 0.25, 0.5, 0.75, 1].forEach((v) => {
      const y = (yOf(v) + 0.5).toFixed(1);
      grid += `<line class="${v === 0 ? 'chart-base' : 'chart-grid'}" x1="${M.l}" y1="${y}" x2="${w - M.r}" y2="${y}"/>`;
      const label = v === 0 ? '0' : v === 1 ? '1.0' : v.toFixed(2);
      grid += `<text class="chart-tick" x="${M.l - 9}" y="${(yOf(v) + 3.5).toFixed(1)}" text-anchor="end">${label}</text>`;
    });

    // Bars
    let bars = '';
    for (let i = 0; i < n; i++) {
      const x = xOf(i);
      const cx = cxOf(i);
      const isTop = i === topIndex;
      const h0 = clamp(Number(from[i]) || 0, 0, 1) * plotH;
      const d = barPath(x, baseY - h0, barW, Math.max(h0, 0.01), radius);
      const fill = isTop ? 'url(#barTop)' : `url(#barG${i})`;
      bars += `<g class="bar-group" data-index="${i}">
        <rect class="bar-track" x="${x.toFixed(1)}" y="${M.t}" width="${barW.toFixed(1)}" height="${plotH}" rx="${Math.min(10, barW / 2).toFixed(1)}" fill="url(#barTrack)" stroke="rgba(255,255,255,.05)"/>
        <path class="bar-fill" d="${d}" fill="${fill}" opacity="${isTop ? 1 : 0.85}"${isTop ? ' filter="url(#barGlow)"' : ''}/>
        ${isTop ? `<path class="bar-sheen" d="${d}" fill="url(#barSheen)" opacity=".72"/>` : `<text class="bar-val" x="${cx.toFixed(1)}" y="${(baseY - h0 - 6).toFixed(1)}" text-anchor="middle" opacity="0">${scores[i].toFixed(2)}</text>`}
        <rect class="bar-hit" x="${(M.l + slot * i).toFixed(1)}" y="${M.t - 10}" width="${slot.toFixed(1)}" height="${plotH + 28}" fill="transparent" pointer-events="all"/>
      </g>`;
    }

    // Top flag pill
    const topScore = scores[topIndex] || 0;
    const topH = clamp(topScore, 0, 1) * plotH;
    const topCx = cxOf(topIndex);
    const pillText = topScore.toFixed(3);
    const pillW = Math.max(46, pillText.length * 7 + 20);
    const pillH = 22;
    const pillX = clamp(topCx - pillW / 2, M.l - 3, w - M.r - pillW + 3);
    const pillY = Math.max(3, baseY - topH - pillH - 10);
    const flagCx = clamp(topCx, pillX + 11, pillX + pillW - 11);
    const hideFlag = rising || heldZero;
    const flag = `<g class="top-flag" opacity="${hideFlag ? 0 : 1}"${hideFlag ? ' transform="translate(0,6)"' : ''}>
      <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW.toFixed(1)}" height="${pillH}" rx="${pillH / 2}" fill="#fff"/>
      <path d="M ${(flagCx - 5).toFixed(1)} ${(pillY + pillH - 0.5).toFixed(1)} L ${flagCx.toFixed(1)} ${(pillY + pillH + 5.5).toFixed(1)} L ${(flagCx + 5).toFixed(1)} ${(pillY + pillH - 0.5).toFixed(1)} Z" fill="#fff"/>
      <text class="flag-text" x="${(pillX + pillW / 2).toFixed(1)}" y="${(pillY + 15).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="600" fill="#0c0a12" style="font-variant-numeric:tabular-nums;letter-spacing:.01em">${pillText}</text>
    </g>`;

    // Motion layer (rise only): a light sweep across the plot + sparks lifting off each bar top.
    let fx = '';
    if (rising) {
      let sparks = '';
      for (let i = 0; i < n; i++) {
        const pal = paletteFor(chart.topics[i]);
        const topY = baseY - clamp(scores[i], 0, 1) * plotH;
        const delay = Math.round(i * stagger + dur * 0.62);
        const color = i === topIndex ? '#ffe27a' : pal.c1;
        sparks += `<circle class="spark" cx="${(cxOf(i) - 5).toFixed(1)}" cy="${(topY - 2).toFixed(1)}" r="1.7" fill="${color}" style="--sd:${delay}ms"/>`
          + `<circle class="spark" cx="${(cxOf(i) + 6).toFixed(1)}" cy="${(topY - 7).toFixed(1)}" r="2.3" fill="${color}" style="--sd:${delay + 90}ms"/>`
          + `<circle class="spark" cx="${(cxOf(i) + 0.5).toFixed(1)}" cy="${(topY - 4).toFixed(1)}" r="1.2" fill="#ffffff" style="--sd:${delay + 40}ms"/>`;
      }
      fx = `<g class="chart-sweep" clip-path="url(#plotClip)" style="--sw:${plotW.toFixed(0)}px" aria-hidden="true"><rect x="${M.l}" y="${M.t - 8}" width="86" height="${plotH + 14}" fill="url(#sweepG)"/></g>`
        + `<g class="chart-sparks" aria-hidden="true">${sparks}</g>`;
    }

    // X labels
    let xlabels = '';
    for (let i = 0; i < n; i++) {
      const g = rows[i] || {};
      xlabels += `<text class="chart-x${i === topIndex ? ' top' : ''}" x="${cxOf(i).toFixed(1)}" y="${baseY + 19}" text-anchor="middle">${esc(g.row_label || pad2(i + 1))}</text>`;
    }

    svg.innerHTML = defs + grid + bars + flag + fx + xlabels;
    const topRow = rows[topIndex] || {};
    svg.setAttribute('aria-label', `Score bar chart by gallery row, in row order. Top match: row ${topRow.row_label || topIndex + 1} with cosine similarity ${topScore.toFixed(3)}.`);

    const groups = $$('.bar-group', svg);
    chart.groups = groups;
    bindChartHover(groups);

    const barEls = groups.map((g) => {
      const idx = Number(g.dataset.index);
      return { index: idx, group: g, path: g.querySelector('.bar-fill'), sheen: g.querySelector('.bar-sheen'), val: g.querySelector('.bar-val'), x: xOf(idx) };
    });
    const flagEl = svg.querySelector('.top-flag');
    const flagTextEl = svg.querySelector('.flag-text');

    function applyProgress(progressFn, elastic) {
      let flagProgress = 0;
      let flagEase = 1;
      barEls.forEach((b) => {
        const p = clamp(progressFn(b.index), 0, 1);
        const targetH = heldZero ? 0 : clamp(scores[b.index], 0, 1) * plotH;
        const startH = heldZero ? 0 : clamp(Number(from[b.index]) || 0, 0, 1) * plotH;
        const e = p >= 1 ? 1 : (elastic ? easeOutBack(p, 1.25) : 1 - Math.pow(1 - p, 3));
        const cur = (targetH === 0 && startH === 0) ? 0 : Math.max(0, startH + (targetH - startH) * e);
        const pathD = barPath(b.x, baseY - cur, barW, Math.max(cur, 0.01), radius);
        b.path.setAttribute('d', pathD);
        if (b.sheen) b.sheen.setAttribute('d', pathD);
        if (b.val) {
          b.val.setAttribute('y', (baseY - cur - 6).toFixed(1));
          if (rising) b.val.textContent = clamp(cur / plotH, 0, 1).toFixed(2);
          b.val.style.opacity = (!heldZero && cur > 0.6) ? '1' : '0';
        }
        if (b.index === topIndex) {
          flagProgress = heldZero ? 0 : p;
          flagEase = heldZero ? 0 : (p >= 1 ? 1 : 1 - Math.pow(1 - p, 3));
        }
      });
      if (flagEl) {
        flagEl.setAttribute('opacity', flagProgress.toFixed(3));
        flagEl.setAttribute('transform', `translate(0,${((1 - flagProgress) * 6).toFixed(2)})`);
      }
      if (flagTextEl) flagTextEl.textContent = (clamp(flagEase, 0, 1) * topScore).toFixed(3);
    }

    if (!chart.animate || reduceMotion) {
      applyProgress(() => 1, false);
      return;
    }

    const t0 = performance.now();
    const total = dur + (n - 1) * stagger + 80;
    const frame = (now) => {
      const elapsed = now - t0;
      applyProgress((i) => clamp((elapsed - i * stagger) / dur, 0, 1), true);
      if (elapsed < total) chart.raf = requestAnimationFrame(frame);
      else { chart.raf = 0; applyProgress(() => 1, false); }
    };
    chart.raf = requestAnimationFrame(frame);
  }

  function initChartResize() {
    if (!chart.wrap) return;
    const currentWidth = () => Math.max(CHART_MIN_W, Math.round(chart.wrap.clientWidth));
    if ('ResizeObserver' in window) {
      let timer = 0;
      const ro = new ResizeObserver(() => {
        if (!chart.lastScores) {
          if (chart.idle && Math.abs(currentWidth() - chart.renderedWidth) >= 2) drawIdleChart();
          return;
        }
        if (Math.abs(currentWidth() - chart.renderedWidth) < 2) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (!chart.lastScores) return;
          chart.animate = false;
          chart.holdZero = chart.armed;
          chart.fromScores = chart.armed ? chart.lastScores.map(() => 0) : chart.lastScores.slice();
          drawChart();
        }, 70);
      });
      ro.observe(chart.wrap);
      let hTimer = 0;
      window.addEventListener('resize', () => {
        clearTimeout(hTimer);
        hTimer = setTimeout(() => {
          const w = currentWidth();
          if (!chart.lastScores) {
            if (chart.idle && (Math.abs(w - chart.renderedWidth) >= 2 || Math.abs(chartHeightFor(w) - chart.renderedHeight) >= 8)) drawIdleChart();
            return;
          }
          if (Math.abs(w - chart.renderedWidth) < 2 && Math.abs(chartHeightFor(w) - chart.renderedHeight) < 8) return;
          chart.animate = false;
          chart.holdZero = chart.armed;
          chart.fromScores = chart.armed ? chart.lastScores.map(() => 0) : chart.lastScores.slice();
          drawChart();
        }, 110);
      });
    } else {
      window.addEventListener('resize', () => {
        if (!chart.lastScores) { if (chart.idle && Math.abs(currentWidth() - chart.renderedWidth) >= 2) drawIdleChart(); return; }
        if (Math.abs(currentWidth() - chart.renderedWidth) < 2) return;
        chart.animate = false;
        chart.holdZero = chart.armed;
        chart.fromScores = chart.armed ? chart.lastScores.map(() => 0) : chart.lastScores.slice();
        drawChart();
      });
    }
  }

  // ---------------------------------------------------------------------
  // Code panel + live engine readout
  // ---------------------------------------------------------------------
  function codeMarkup(kind) {
    const result = state.result;
    const order = result ? result.order.slice(0, 3) : null;
    const orderJson = order ? JSON.stringify(order) : null;
    const orderNote = order ? `${esc(orderJson)} · 0-based row indices` : 'top-3 row indices appear here after a search';
    const orderNotePlain = order ? `${orderJson}  (0-based row indices)` : 'top-3 row indices appear here after a search';
    if (kind === 'text') {
      const q = (result && result.mode === 'text_to_image' && result.query && result.query.length <= 42) ? result.query : 'your query';
      const qJson = JSON.stringify(q);
      const plain = [
        '# Text → photo · query the text tower, compare to img_feature',
        `query_feature = model.encode_text(${qJson})[0]`,
        'scores = [query_feature @ row["img_feature"] for row in db]',
        `top = model.rank(scores)[:3]     # ${orderNotePlain}`,
        'photos = [db[i]["img"] for i in top]',
      ].join('\n');
      const html = [
        `<span class="c-com"># Text → photo · query the text tower, compare to img_feature</span>`,
        `<span class="c-var">query_feature</span> <span class="c-op">=</span> model.<span class="c-fn">encode_text</span>(<span class="c-str">${esc(qJson)}</span>)[<span class="c-num">0</span>]`,
        `<span class="c-var">scores</span> <span class="c-op">=</span> [query_feature <span class="c-op">@</span> row[<span class="c-str">"img_feature"</span>] <span class="c-kw">for</span> row <span class="c-kw">in</span> db]`,
        `<span class="c-var">top</span> <span class="c-op">=</span> model.<span class="c-fn">rank</span>(scores)[:<span class="c-num">3</span>]     <span class="c-com"># ${orderNote}</span>`,
        `<span class="c-var">photos</span> <span class="c-op">=</span> [db[i][<span class="c-str">"img"</span>] <span class="c-kw">for</span> i <span class="c-kw">in</span> top]`,
      ].join('\n');
      return { plain, html };
    }
    const plain = [
      '# Photo → caption · encode the query photo, compare to text_feature',
      'query_feature = model.encode_image(img_query)[0]',
      'scores = [query_feature @ row["text_feature"] for row in db]',
      `top = model.rank(scores)[:3]     # ${orderNotePlain}`,
      'captions = [db[i]["text"] for i in top]',
    ].join('\n');
    const html = [
      `<span class="c-com"># Photo → caption · encode the query photo, compare to text_feature</span>`,
      `<span class="c-var">query_feature</span> <span class="c-op">=</span> model.<span class="c-fn">encode_image</span>(<span class="c-var">img_query</span>)[<span class="c-num">0</span>]`,
      `<span class="c-var">scores</span> <span class="c-op">=</span> [query_feature <span class="c-op">@</span> row[<span class="c-str">"text_feature"</span>] <span class="c-kw">for</span> row <span class="c-kw">in</span> db]`,
      `<span class="c-var">top</span> <span class="c-op">=</span> model.<span class="c-fn">rank</span>(scores)[:<span class="c-num">3</span>]     <span class="c-com"># ${orderNote}</span>`,
      `<span class="c-var">captions</span> <span class="c-op">=</span> [db[i][<span class="c-str">"text"</span>] <span class="c-kw">for</span> i <span class="c-kw">in</span> top]`,
    ].join('\n');
    return { plain, html };
  }

  function setCodeTab(kind) {
    state.codeKind = kind === 'image' ? 'image' : 'text';
    dom.codeTabs.forEach((tab) => {
      const on = tab.dataset.code === state.codeKind;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const code = codeMarkup(state.codeKind);
    state.codePlain = code.plain;
    dom.codeBlock.innerHTML = code.html;
    const copyLabel = dom.copyCodeBtn ? dom.copyCodeBtn.querySelector('span') : null;
    if (copyLabel) copyLabel.textContent = 'Copy';
  }

  function renderLive(result) {
    const isText = result.mode === 'text_to_image';
    const order3 = result.order.slice(0, 3);
    const qRow = result.query_row;
    const cached = qRow != null && !isText;
    dom.liveRows.innerHTML = `
      <div class="live-row"><span>query_feature</span><b class="hl">float32 · [${result.vector_dim || 512}]</b></div>
      <div class="live-row"><span>${isText ? 'target: img_feature' : 'target: text_feature'}</span><b>10 × 512 · L2-normalized</b></div>
      <div class="live-row"><span>rank(scores)[:3]</span><b class="good">[${order3.join(', ')}]</b></div>
      <div class="live-row"><span>top score · row ${result.top[0].row_label}</span><b class="hl">${fmt(result.stats.top_score)}</b></div>
      <div class="live-row"><span>round trip</span><b>${cached ? 'stored feature · ' : ''}${Math.max(0, Math.round(result.latency_ms || 0))} ms</b></div>`;
    dom.liveBadge.textContent = state.usingStatic ? 'snapshot' : 'live';
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) { /* fall through to the legacy path */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (err) { return false; }
  }

  // ---------------------------------------------------------------------
  // Gallery & curated cases
  // ---------------------------------------------------------------------
  function renderGallery() {
    dom.galleryGrid.innerHTML = state.gallery.map((g, i) => {
      const pal = paletteFor(g.topic);
      return `<article class="g-card" tabindex="0" role="button" data-index="${g.index}" aria-label="Row ${g.row_label}: ${esc(g.headline)}. Search captions with this photo." style="--i:${i};--c1:${pal.c1};--c2:${pal.c2}">
        <div class="g-media">
          <img src="${esc(assetUrl(g.image))}" alt="${esc(g.headline)}" loading="lazy" width="512" height="288" draggable="false">
          <div class="g-shade"></div>
          <span class="g-row">ROW ${g.row_label}</span>
          <span class="g-topic"><i></i>${esc(g.topic_label || pal.label)}</span>
          <span class="g-cta">Search captions <svg class="ico" width="11" height="11" aria-hidden="true"><use href="#i-arrow"/></svg></span>
        </div>
        <div class="g-body">
          <p class="g-meta">${esc(g.section || g.topic_label || 'Gallery')}${g.year ? ' · ' + esc(g.year) : ''}</p>
          <h3>${esc(g.headline)}</h3>
          <p class="g-cap">${esc(g.caption)}</p>
        </div>
        <div class="g-foot">
          <span><i class="dot c1"></i>img_feature</span>
          <span><i class="dot c2"></i>text_feature</span>
          <span class="g-go">Use as query →</span>
        </div>
      </article>`;
    }).join('');
  }

  function renderCases() {
    dom.casesGrid.innerHTML = state.cases.map((c) => {
      const isText = c.direction === 'text_to_image';
      return `<button type="button" class="case-chip" data-case="${esc(c.case_id)}" title="${esc(c.case_id)} · ${isText ? 'Text → Photo' : 'Photo → Caption'} · ${esc(c.label)}">
        <span class="case-id">${esc(c.case_id)}</span>
        <span class="case-label">${esc(c.label)}</span>
        <span class="case-arrow" aria-hidden="true"><svg class="ico" width="12" height="12"><use href="#i-${isText ? 'text' : 'photo'}"/></svg></span>
        <span class="case-mark" aria-hidden="true">✓</span>
      </button>`;
    }).join('');
    updateCasesScore();
  }

  function bindGalleryAndCases() {
    dom.galleryGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.g-card');
      if (!card) return;
      const index = Number(card.dataset.index);
      performImage({ index, scroll: true, caseObj: findCase('image_to_text', index) });
    });
    dom.galleryGrid.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.g-card');
      if (!card) return;
      e.preventDefault();
      performImage({ index: Number(card.dataset.index), scroll: true, caseObj: findCase('image_to_text', Number(card.dataset.index)) });
    });
    dom.galleryGrid.addEventListener('pointermove', (e) => {
      const card = e.target.closest('.g-card');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100).toFixed(1)}%`);
      card.style.setProperty('--my', `${(((e.clientY - rect.top) / Math.max(1, rect.height)) * 100).toFixed(1)}%`);
    }, { passive: true });

    dom.casesGrid.addEventListener('click', async (e) => {
      const chip = e.target.closest('.case-chip');
      if (!chip) return;
      if (state.bulkRunning) { toast('The ten deck checks are already running.', 'info', 1600); return; }
      const c = state.cases.find((x) => x.case_id === chip.dataset.case);
      if (!c) return;
      chip.classList.add('running');
      const result = await runCase(c, { scroll: true, bulk: false });
      chip.classList.remove('running');
      if (!result) {
        // If a stale request superseded this one, leave the chip as-is; otherwise flag the failure.
        if (!state.busy) { markCase(c, false); toast(`${c.case_id} — could not run this check.`, 'warn', 3000); }
      } else {
        verdictToast(c, result);
      }
    });

    dom.runCasesBtn.addEventListener('click', runAllCases);
    dom.codeTabs.forEach((tab) => {
      tab.addEventListener('click', () => setCodeTab(tab.dataset.code));
    });
    dom.copyCodeBtn.addEventListener('click', async () => {
      const ok = await copyText(state.codePlain);
      const label = dom.copyCodeBtn.querySelector('span');
      if (ok) {
        if (label) label.textContent = 'Copied';
        toast('Code example copied to the clipboard.', 'ok', 2000);
        setTimeout(() => { if (label) label.textContent = 'Copy'; }, 1500);
      } else {
        toast('Clipboard is unavailable in this browser — select the code and copy it manually.', 'warn', 3200);
      }
    });
  }

  // ---------------------------------------------------------------------
  // Modal
  // ---------------------------------------------------------------------
  function openDetail(index) {
    const result = state.result;
    if (!result) return;
    const item = result.top.find((t) => t.index === index);
    if (!item) return;
    const isText = result.mode === 'text_to_image';
    const pal = paletteFor(item.topic);
    const second = result.top[1] || null;
    const maxScore = Math.max(result.stats.top_score || 0.0001, 0.0001);
    const p1 = clamp((item.score || 0) / maxScore, 0.06, 1) * 100;
    const p2 = second ? clamp((second.score || 0) / maxScore, 0.06, 1) * 100 : 0;
    const secondPal = second ? paletteFor(second.topic) : pal;
    const img = assetUrl(item.image);
    const safeUrl = /^https?:\/\//i.test(item.url || '') ? item.url : '#';
    const rankLabel = item.rank === 1
      ? (isText ? 'Top photo match' : 'Top caption match')
      : `Rank ${pad2(item.rank)} of ${result.top.length}`;
    const captionBlock = isText
      ? `<p class="modal-caption">“${esc(item.caption)}”</p>`
      : `<p class="modal-caption">${esc(item.headline)}</p>`;
    dom.modalContent.innerHTML = `
      <div class="modal-media">
        <img src="${esc(img)}" alt="${esc(item.headline)}">
        <div class="m-media-top"><span class="m-rank"><b>${pad2(item.rank)}</b> ${esc(rankLabel)}</span></div>
        <div class="m-media-bottom">
          <span class="m-rank" style="gap:6px">Row ${item.row_label} · ${esc(item.topic_label || pal.label)}${item.year ? ' · ' + esc(item.year) : ''}</span>
          <span class="m-score-box"><b>${fmt(item.score)}</b><small>cosine similarity</small></span>
        </div>
      </div>
      <div class="modal-body">
        <p class="modal-kicker"><i style="--c1:${pal.c1}"></i> ${esc(item.topic_label || pal.label)} · ${isText ? 'photo result' : 'caption result'}</p>
        <h3 id="modalTitle">${isText ? esc(item.headline) : `“${esc(item.caption)}”`}</h3>
        ${captionBlock}
        <div class="modal-meta">
          <div class="mm"><span>Gallery row</span><b>Row ${item.row_label} · Python index ${item.index}</b></div>
          <div class="mm"><span>Section</span><b>${esc(item.section || item.topic_label || '—')}</b></div>
          <div class="mm"><span>Published</span><b>${esc(item.published_at || item.year || '—')}</b></div>
          <div class="mm"><span>Article ID</span><b class="mono" title="${esc(item.article_id)}">${esc(item.article_id)}</b></div>
        </div>
        <div class="modal-compare">
          <div class="modal-compare-top"><span>Score against this query</span><b>${second ? `+${fmt(result.stats.margin)} lead` : 'only row'}</b></div>
          <div class="mc-row"><span>Row ${item.row_label}</span><span class="mc-bar"><i style="width:${p1.toFixed(1)}%;--c1:${pal.c1};--c2:${pal.c2}"></i></span><b>${fmt(item.score)}</b></div>
          ${second ? `<div class="mc-row"><span>Row ${second.row_label}</span><span class="mc-bar"><i style="width:${p2.toFixed(1)}%;--c1:${secondPal.c1};--c2:${secondPal.c2}"></i></span><b>${fmt(second.score)}</b></div>` : ''}
        </div>
        <div class="modal-actions">
          <button type="button" class="btn-primary" id="modalSearchPhoto"><svg class="ico" width="15" height="15" aria-hidden="true"><use href="#i-photo"/></svg> Search captions with this photo</button>
          <a class="btn-ghost" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer"><svg class="ico" width="14" height="14" aria-hidden="true"><use href="#i-diagonal"/></svg> Original article</a>
        </div>
      </div>`;
    lastFocus = document.activeElement;
    dom.modal.hidden = false;
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => {
      dom.modal.classList.add('open');
      try { dom.modalClose.focus({ preventScroll: true }); } catch (err) { dom.modalClose.focus(); }
      if (dom.modalPanel) dom.modalPanel.scrollTop = 0;
    });
    const searchPhotoBtn = document.getElementById('modalSearchPhoto');
    if (searchPhotoBtn) {
      searchPhotoBtn.addEventListener('click', () => {
        const idx = item.index;
        closeDetail(true);
        const c = findCase('image_to_text', idx);
        setTimeout(() => performImage({ index: idx, scroll: true, caseObj: c }), 120);
      });
    }
  }

  function closeDetail(immediate = false) {
    if (!dom.modal) return;
    if (dom.modal.hidden) return;
    dom.modal.classList.remove('open');
    document.body.classList.remove('modal-open');
    const finish = () => {
      if (dom.modal.classList.contains('open')) return;
      dom.modal.hidden = true;
      if (lastFocus && document.contains(lastFocus)) {
        try { lastFocus.focus({ preventScroll: true }); } catch (err) { /* noop */ }
      }
      lastFocus = null;
    };
    if (immediate || reduceMotion) finish();
    else setTimeout(finish, 280);
  }

  function bindModal() {
    dom.modalClose.addEventListener('click', () => closeDetail());
    dom.modalBackdrop.addEventListener('click', () => closeDetail());
    dom.modal.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const focusables = $$('button, a[href]', dom.modalPanel).filter((el) => !el.disabled && el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }

  // ---------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------
  function showFatal(message) {
    setEngineUI('error');
    renderEmptyState('Engine offline', message);
  }

  async function init() {
    cacheDom();
    chart.svg = dom.scoreChart;
    chart.wrap = dom.chartWrap;
    chart.tip = dom.chartTip;
    initPrism();
    initNav();
    initReveal();
    bindDock();
    bindResultList();
    bindGalleryAndCases();
    bindModal();
    initChartResize();
    initChartVisibility();
    updateClearBtn();
    setCodeTab('text');
    showSkeleton('Loading the gallery…');
    drawIdleChart();
    renderFingerprintIdle(true);

    let live = false;
    let liveInfo = null;
    // Opened straight from disk there is no origin to ask for /api — use the embedded snapshot without a doomed request.
    if (location.protocol !== 'file:') try {
      const health = await fetchJSON('/api/health', {}, 5000);
      if (health && health.ok) {
        const [gallery, cases] = await Promise.all([
          fetchJSON('/api/gallery', {}, 5000),
          fetchJSON('/api/cases', {}, 5000),
        ]);
        if (gallery && Array.isArray(gallery.rows) && gallery.rows.length) {
          live = true;
          liveInfo = health;
          state.health = health;
          state.gallery = gallery.rows;
          state.cases = Array.isArray(cases.cases) ? cases.cases : [];
          state.selection = cases.selection || '';
        }
      }
    } catch (err) { live = false; }

    if (!live) {
      if (SNAP && SNAP.gallery) {
        state.health = SNAP.health;
        state.gallery = SNAP.gallery;
        state.cases = SNAP.cases || [];
        state.selection = SNAP.selection || '';
        setEngineUI('static', SNAP.health);
      } else {
        showFatal('Run “python serve_web.py” next to index.html, then reload this page.');
        return;
      }
    } else {
      setEngineUI('live', liveInfo);
    }

    renderGallery();
    renderCases();
    renderChips();
    state.booted = true;

    // Optional deep links: ?q=a+panda  ·  ?mode=image&row=8
    const params = new URLSearchParams(window.location.search);
    const q = params.get('q');
    const mode = params.get('mode');
    const row = parseInt(params.get('row') || '', 10);
    if (q) {
      dom.textInput.value = q.slice(0, 400);
      updateClearBtn();
      await performText(q, { scroll: false, caseObj: null });
    } else if (mode === 'image' || (!Number.isNaN(row) && row >= 1)) {
      const idx = !Number.isNaN(row) ? clamp(row - 1, 0, state.gallery.length - 1) : 7;
      setMode('image', { focus: false, silent: true });
      await performImage({ index: idx, scroll: false, caseObj: findCase('image_to_text', idx) });
    } else {
      // No query yet: keep the console in its idle state instead of pre-filling a search.
      renderIdle();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { init().catch((err) => { console.error(err); showFatal('The page failed to start. Check the browser console.'); }); });
  } else {
    init().catch((err) => { console.error(err); showFatal('The page failed to start. Check the browser console.'); });
  }
})();
