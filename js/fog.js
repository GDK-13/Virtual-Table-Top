// fog.js — névoa de guerra: manual/automática/mista, escopo compartilhado/individual,
// memória de exploração, polígonos de visão e modo "Ver como…"
import { App, uid, pointInPoly, segSegIntersect, dist, clamp } from './util.js';

const EPS_ANG = 0.0009;

export class Fog {
  constructor() {
    this.ready = false;
    this.maskW = 0; this.maskH = 0; this.scale = 1;
    this.revealedCanvas = null;     // áreas pintadas (mestre)
    this.explored = new Map();      // scopeKey -> canvas
    this.vis = new Map();           // scopeKey -> {polys, stamp}
    this._dirty = true;
    this._lastCalc = 0;
    this._lastSend = 0;
    this._sending = false;
    this.paintSeq = 0;
    this.exploredSeq = new Map();
    this.clientFog = null;          // canvas no cliente
    this._clientExploredImg = null;
  }

  scene() { return App.state.isHost ? App.state.scene() : null; }

  // ---------- polígonos de visibilidade ----------
  static visPolygon(origin, segs, R) {
    const pts = [];
    for (const s of segs) { pts.push(s.a, s.b); }
    const angles = [];
    for (const p of pts) {
      const a = Math.atan2(p.y - origin.y, p.x - origin.x);
      angles.push(a - EPS_ANG, a, a + EPS_ANG);
    }
    for (let i = 0; i < 24; i++) angles.push((i / 24) * Math.PI * 2);
    angles.sort((x, y) => x - y);
    const poly = [];
    for (const ang of angles) {
      const dir = { x: Math.cos(ang), y: Math.sin(ang) };
      let bestT = R, hit = null;
      const far = { x: origin.x + dir.x * R, y: origin.y + dir.y * R };
      for (const s of segs) {
        const h = segSegIntersect(origin, far, s.a, s.b, 1e-9);
        if (h) { const d = Math.hypot(h.x - origin.x, h.y - origin.y); if (d < bestT - 0.01) { bestT = d; hit = h; } }
      }
      const p = hit || far;
      poly.push({ x: p.x, y: p.y });
    }
    return poly;
  }

  static extendSegs(segs, eps) {
    return segs.map(s => {
      const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, l = Math.hypot(dx, dy) || 1;
      return { a: { x: s.a.x - (dx / l) * eps, y: s.a.y - (dy / l) * eps }, b: { x: s.b.x + (dx / l) * eps, y: s.b.y + (dy / l) * eps } };
    });
  }

  scopeKey(part) {
    const sc = this.scene();
    if (!part || part.role === 'spectator') return sc.fog.scope === 'shared' ? 'shared' : 'gmview';
    if (sc.fog.scope === 'shared') return 'shared';
    return part.playerId || 'shared';
  }

  visionTokens(scopeKey) {
    const sc = this.scene();
    const owners = new Set();
    if (sc.fog.scope === 'shared' || scopeKey === 'gmview' || scopeKey === 'shared') {
      for (const [, part] of App.state.participants) if (part.role === 'player' && part.playerId) owners.add(part.playerId);
    } else owners.add(scopeKey);
    return sc.tokens.filter(t => (t.vision > 0) && (t.owners || []).some(o => owners.has(o)));
  }

  computeVis(force = false) {
    const sc = this.scene(); if (!sc) return;
    const t = performance.now();
    if (!force && !this._dirty && t - this._lastCalc < 100) return;
    this._dirty = false; this._lastCalc = t;
    const segs = Fog.extendSegs(App.walls.visionSegs(sc), 0.5);
    const keys = new Set(['shared', 'gmview']);
    if (sc.fog.scope === 'individual') for (const [, p] of App.state.participants) if (p.playerId) keys.add(p.playerId);
    const stamp = uid('st');
    const cache = new Map(); // o polígono de um token é calculado uma vez, mesmo usado em várias chaves (shared, gmview, jogadores)
    for (const key of keys) {
      const polys = [];
      for (const tok of this.visionTokens(key)) {
        const R = tok.vision * sc.grid.size;
        const ck = tok.id + '|' + tok.x + '|' + tok.y + '|' + R;
        let poly = cache.get(ck);
        if (!poly) { poly = Fog.visPolygon({ x: tok.x, y: tok.y }, segs, R); cache.set(ck, poly); }
        polys.push(poly);
      }
      this.vis.set(key, { polys, stamp });
      this._updateExplored(key, polys);
    }
  }

  // ---------- máscaras ----------
  ensureCanvases() {
    const sc = this.scene(); if (!sc || !sc.mapW) { this.ready = false; return; }
    const scale = Math.min(0.5, 2048 / Math.max(sc.mapW, sc.mapH));
    const w = Math.max(1, Math.round(sc.mapW * scale)), h = Math.max(1, Math.round(sc.mapH * scale));
    if (this.maskW !== w || this.maskH !== h) {
      this.maskW = w; this.maskH = h; this.scale = scale;
      this.revealedCanvas = mkCanvas(w, h);
      this.explored.clear();
      this.renderPainted(sc);
    }
    this.ready = true;
  }
  exploredCanvas(key) {
    this.ensureCanvases();
    if (!this.explored.has(key)) {
      const c = mkCanvas(this.maskW, this.maskH);
      c.getContext('2d', { willReadFrequently: true }); // pointExplored lê pixels com frequência: evita leitura lenta da GPU
      // restaura do persistido
      const sc = this.scene();
      const saved = sc.fog.explored?.[key];
      if (saved) {
        const img = new Image();
        img.onload = () => { c.getContext('2d').drawImage(img, 0, 0); c._rev = (c._rev || 0) + 1; this._onExploredLoaded(); };
        img.src = saved;
      }
      this.explored.set(key, c);
    }
    return this.explored.get(key);
  }
  _onExploredLoaded() {
    // máscara restaurada: reenvia névoa e tokens (a visibilidade pode mudar)
    clearTimeout(this._expTimer);
    this._expTimer = setTimeout(() => {
      if (!App.state.isHost) return;
      this.sendFogUpdates(true);
      App.state.refreshTokensToAll();
      App.render?.dirty();
    }, 350);
  }
  _updateExplored(key, polys) {
    const c = this.exploredCanvas(key);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    for (const poly of polys) {
      ctx.beginPath();
      poly.forEach((p, i) => i ? ctx.lineTo(p.x * this.scale, p.y * this.scale) : ctx.moveTo(p.x * this.scale, p.y * this.scale));
      ctx.closePath(); ctx.fill();
    }
    // áreas pintadas como reveladas também viram exploradas
    const sc = this.scene();
    for (const op of sc.fog.painted || []) if (op.reveal) this._paintOp(ctx, op);
    c._rev = (c._rev || 0) + 1;
    this._saveExploredSoon(key);
  }
  _saveExploredSoon(key) { // converter o canvas em PNG a cada recálculo pesa: salva no máximo a cada 2,5 s
    this._soonKeys = this._soonKeys || new Set(); this._soonKeys.add(key);
    if (this._soonTimer) return;
    this._soonTimer = setTimeout(() => { this._soonTimer = null; const ks = [...this._soonKeys]; this._soonKeys.clear(); for (const k of ks) this._saveExplored(k); }, 2500);
  }
  _saveExplored(key) {
    const sc = this.scene(); if (!sc) return;
    if (!sc.fog.explored) sc.fog.explored = {};
    const cv = this.explored.get(key); if (!cv) return; // máscara descartada (troca de cena): não apaga o que está salvo
    const data = cv.toDataURL('image/png');
    if (data !== sc.fog.explored[key]) {
      sc.fog.explored[key] = data;
      this.exploredSeq.set(key, (this.exploredSeq.get(key) || 0) + 1);
      App.state.markDirty();
    }
  }
  _paintOp(ctx, op) {
    const s = this.scale;
    ctx.fillStyle = op.reveal ? '#fff' : '#000';
    if (op.shape === 'circle') {
      ctx.beginPath(); ctx.arc(op.x * s, op.y * s, op.r * s, 0, Math.PI * 2);
      ctx.globalCompositeOperation = op.reveal ? 'source-over' : 'destination-out';
      ctx.fill(); ctx.globalCompositeOperation = 'source-over';
    } else if (op.shape === 'rect') {
      const [x, y, w, h] = [Math.min(op.a.x, op.b.x) * s, Math.min(op.a.y, op.b.y) * s, Math.abs(op.a.x - op.b.x) * s, Math.abs(op.a.y - op.b.y) * s];
      ctx.globalCompositeOperation = op.reveal ? 'source-over' : 'destination-out';
      ctx.fillRect(x, y, w, h); ctx.globalCompositeOperation = 'source-over';
    } else if (op.shape === 'poly') {
      ctx.beginPath();
      op.pts.forEach((p, i) => i ? ctx.lineTo(p.x * s, p.y * s) : ctx.moveTo(p.x * s, p.y * s));
      ctx.closePath();
      ctx.globalCompositeOperation = op.reveal ? 'source-over' : 'destination-out';
      ctx.fill(); ctx.globalCompositeOperation = 'source-over';
    }
  }
  renderPainted(sc) {
    if (!this.revealedCanvas) return;
    const ctx = this.revealedCanvas.getContext('2d');
    ctx.clearRect(0, 0, this.maskW, this.maskH);
    for (const op of sc.fog.painted || []) this._paintOp(ctx, op);
  }

  // ---------- API do mestre ----------
  invalidate(force = false) {
    if (!App.state.isHost) return;
    this._dirty = true;
    this.ensureCanvases();
    this.sendFogUpdates(force);
  }
  onTokenMoved() { this._dirty = true; this.sendFogUpdates(false, true); }
  resetMasks() { this.explored.clear(); this.vis.clear(); this.revealedCanvas = null; this.maskW = 0; this.ensureCanvases(); this.invalidate(true); }

  paint(op) {
    const sc = this.scene(); if (!sc) return;
    if (!sc.fog.painted) sc.fog.painted = [];
    const full = { id: uid('op'), ...op };
    sc.fog.painted.push(full);
    this.paintSeq++;
    this.ensureCanvases();
    this._paintOp(this.revealedCanvas.getContext('2d'), full);
    if (op.reveal) for (const key of this.explored.keys()) { this._paintOp(this.explored.get(key).getContext('2d'), full); this._saveExplored(key); }
    this.invalidate(true);
    App.state.markDirty();
    return full;
  }
  revealAll() { return this.paint({ shape: 'rect', a: { x: 0, y: 0 }, b: { x: this.scene().mapW, y: this.scene().mapH }, reveal: true }); }
  coverAll() { return this.paint({ shape: 'rect', a: { x: 0, y: 0 }, b: { x: this.scene().mapW, y: this.scene().mapH }, reveal: false }); }
  clearExplored(playerId = null) {
    const keys = playerId ? [playerId] : [...this.explored.keys()];
    for (const k of keys) {
      const c = this.explored.get(k); if (!c) continue;
      c.getContext('2d').clearRect(0, 0, this.maskW, this.maskH);
      this._saveExplored(k);
    }
    this.invalidate(true);
  }

  pointVisible(part, x, y) {
    this.computeVis();
    const key = this.scopeKey(part);
    const v = this.vis.get(key);
    if (!v) return false;
    for (const poly of v.polys) if (pointInPoly({ x, y }, poly)) return true;
    return false;
  }
  pointExplored(part, x, y) {
    const key = this.scopeKey(part);
    const c = this.exploredCanvas(key);
    if (!c || !this.scale) return false;
    const px = clamp(Math.floor(x * this.scale), 0, this.maskW - 1), py = clamp(Math.floor(y * this.scale), 0, this.maskH - 1);
    try { return c.getContext('2d', { willReadFrequently: true }).getImageData(px, py, 1, 1).data[3] > 40; } catch (e) { return false; }
  }

  fogPayload(part, full = false) {
    this.ensureCanvases();
    this.computeVis(); // os chamadores que precisam de força chamam computeVis(true) antes
    const sc = this.scene();
    const key = this.scopeKey(part);
    const v = this.vis.get(key) || { polys: [] };
    const out = { mode: sc.fog.mode, scope: sc.fog.scope, polys: v.polys, painted: sc.fog.painted || [], seq: App.state.nextSeq() };
    // máscara de exploração (imagem comprimida) só quando muda — nunca a cada fog.update
    const exSeq = this.exploredSeq.get(key) || 0;
    if (full || exSeq !== (part._lastFogExpSeq ?? -1)) {
      const ex = this.explored.get(key);
      out.explored = ex ? ex.toDataURL('image/png') : null;
      if (part) part._lastFogExpSeq = exSeq;
    }
    return out;
  }

  sendFogUpdates(force = false, throttled = false) {
    if (!App.net || this._sending) return;
    const nowT = performance.now();
    if (throttled && !force && nowT - this._lastSend < 250) return;
    this._lastSend = nowT;
    this.computeVis(true); // um cálculo fresco único por envio (não um por participante)
    for (const [connId, part] of App.state.participants) {
      if (part.role === 'gm') continue;
      try {
        App.net.send(connId, { k: 'fog.update', ...this.fogPayload(part, false) });
        // a visibilidade pode ter mudado: reenvia tokens e paredes filtradas
        const toks = App.state.tokensFor(part);
        const wls = App.state.wallsFor(part);
        App.net.send(connId, { k: 'token.create', tokens: toks, full: true });
        App.net.send(connId, { k: 'walls.update', walls: wls, seq: App.state.nextSeq() });
        App.session?.logSent?.(connId, toks.map(t => t.id), wls.map(w => w.id));
      } catch (e) {}
    }
    App.spatial?.recalcAll();
    App.render?.dirty();
  }

  // ---------- visão de um token específico (auras cortadas por paredes) ----------
  tokenVisionPoly(token, radiusCells) {
    const sc = this.scene(); if (!sc) return null;
    const segs = Fog.extendSegs(App.walls.visionSegs(sc), 0.5);
    return Fog.visPolygon({ x: token.x, y: token.y }, segs, radiusCells * sc.grid.size);
  }

  // ---------- névoa composta para a tela do mestre / Ver como… ----------
  localFogCanvas(key) {
    this.ensureCanvases();
    this.computeVis();
    const sc = this.scene(); if (!sc) return null;
    const v = this.vis.get(key) || { polys: [] };
    const ex = this.exploredCanvas(key);
    const stamp = `${v.stamp}|${this.paintSeq}|${ex._rev || 0}|${sc.fog.mode}`;
    if (!this._localCache) this._localCache = new Map();
    const cached = this._localCache.get(key);
    if (cached && cached.stamp === stamp) return cached.canvas;
    const c = mkCanvas(this.maskW, this.maskH);
    const ctx = c.getContext('2d');
    const s = this.scale;
    ctx.fillStyle = '#04060a';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.globalAlpha = 0.5;
    ctx.drawImage(ex, 0, 0);
    ctx.restore();
    ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#fff';
    for (const op of sc.fog.painted || []) {
      if (!op.reveal) continue;
      drawPaintOp(ctx, op, s);
    }
    if (sc.fog.mode === 'auto' || sc.fog.mode === 'mixed') {
      for (const poly of v.polys) {
        ctx.beginPath();
        poly.forEach((p, i) => i ? ctx.lineTo(p.x * s, p.y * s) : ctx.moveTo(p.x * s, p.y * s));
        ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
    this._localCache.set(key, { canvas: c, stamp });
    return c;
  }

  // ---------- cliente ----------
  clientApply(fog) {
    const v = App.state.view;
    if (!this.clientFog || this.clientFog._key !== `${v.mapW}x${v.mapH}`) {
      const scale = Math.min(0.5, 2048 / Math.max(v.mapW || 1, v.mapH || 1));
      this.clientFog = mkCanvas(Math.max(1, Math.round((v.mapW || 1) * scale)), Math.max(1, Math.round((v.mapH || 1) * scale)));
      this.clientFog._key = `${v.mapW}x${v.mapH}`;
      this.clientFog._scale = scale;
    }
    const c = this.clientFog, ctx = c.getContext('2d');
    const s = c._scale;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'rgba(4,6,10,1)';
    ctx.fillRect(0, 0, c.width, c.height);
    const vis = (x, y) => {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(x * s, y * s, 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };
    // 1) explorado → meio-tom
    if (fog.explored && fog.explored !== this._lastExplored) {
      this._clientExploredImg = new Image();
      this._clientExploredImg.onload = () => App.render?.dirty();
      this._clientExploredImg.src = fog.explored;
      this._lastExplored = fog.explored;
    }
    if (this._clientExploredImg?.complete && this._clientExploredImg.naturalWidth) {
      ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.globalAlpha = 0.5;
      ctx.drawImage(this._clientExploredImg, 0, 0, c.width, c.height);
      ctx.restore();
    }
    // 2) áreas pintadas reveladas (manual/misto) → claras
    ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#fff';
    for (const op of fog.painted || []) {
      if (!op.reveal) continue;
      drawPaintOp(ctx, op, s);
    }
    ctx.restore();
    // 3) polígonos de visão atuais → claros
    const showAuto = fog.mode === 'auto' || fog.mode === 'mixed';
    if (showAuto) {
      ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#fff';
      for (const poly of fog.polys || []) {
        ctx.beginPath();
        poly.forEach((p, i) => i ? ctx.lineTo(p.x * s, p.y * s) : ctx.moveTo(p.x * s, p.y * s));
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }
  }
}

function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

function drawPaintOp(ctx, op, s) {
  if (op.shape === 'circle') { ctx.beginPath(); ctx.arc(op.x * s, op.y * s, op.r * s, 0, Math.PI * 2); ctx.fill(); }
  else if (op.shape === 'rect') ctx.fillRect(Math.min(op.a.x, op.b.x) * s, Math.min(op.a.y, op.b.y) * s, Math.abs(op.a.x - op.b.x) * s, Math.abs(op.a.y - op.b.y) * s);
  else if (op.shape === 'poly') { ctx.beginPath(); op.pts.forEach((p, i) => i ? ctx.lineTo(p.x * s, p.y * s) : ctx.moveTo(p.x * s, p.y * s)); ctx.closePath(); ctx.fill(); }
}
