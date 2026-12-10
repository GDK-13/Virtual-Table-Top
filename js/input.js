// input.js — ponteiro unificado (mouse/toque/caneta), gestos, ferramentas e atalhos
import { App, clamp, dist, throttle, deepClone } from './util.js';
import { newToken } from './tokens.js';

const LONGPRESS = 480;

export class Input {
  constructor() {
    this.tool = 'select';
    this.sub = { wallKind: 'wall', wallMode: 'line', fogShape: 'brush', fogReveal: true, brushCells: 1.5 };
    this.pointers = new Map();
    this._space = false;
    this._draft = null;      // rascunho de parede/arco/poli/névoa/régua/gabarito
    this._drag = null;       // arraste de token
    this._selRect = null;
    this._pan = null;
    this._pinch = null;
    this._lpTimer = null;
    this.rulerSnapCenter = false;
    this._ptr = null;        // último ponteiro (para a lupa por toque)
    this._lastMap = null;
    this._magnetHit = null;  // indicador do ímã de paredes
    this._epDrag = null;     // arraste de ponta de parede/arco
    this._moveSend = throttle((id, x, y, fromX, fromY) => {
      if (App.state.isHost) {
        const t = App.tokens.byId(id);
        if (t) { t.x = x; t.y = y; App.state.broadcastToken(t); App.fog.onTokenMoved(); App.spatial.touch(); App.state.markDirty(); }
      } else {
        App.net.send({ k: 'token.move', id, x, y, fromX, fromY });
        const vt = App.state.view.tokens.get(id);
        if (vt) { vt.x = x; vt.y = y; App.render.setTokenTarget(id, x, y); }
      }
    }, 66);
    this._bind();
  }

  _bind() {
    const c = App.render.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => this._down(e));
    c.addEventListener('pointermove', (e) => this._move(e));
    c.addEventListener('pointerup', (e) => this._up(e));
    c.addEventListener('pointercancel', (e) => this._up(e, true));
    c.addEventListener('wheel', (e) => { e.preventDefault(); App.render.zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 0.89); }, { passive: false });
    c.addEventListener('contextmenu', (e) => { e.preventDefault(); this._contextMenu(e); });
    c.addEventListener('dblclick', (e) => this._dbl(e));
    addEventListener('keydown', (e) => this._key(e));
    addEventListener('keyup', (e) => { if (e.code === 'Space') this._space = false; });
  }

  isGm() { return App.state.isHost; }
  blocked() { return !!App.session?.viewAs; } // edição bloqueada no modo Ver como…

  map(e) { return App.render.screenToMap(e.clientX, e.clientY); }
  grid() { return App.state.isHost ? App.state.scene().grid : App.state.view.grid; }

  // ================= baixo nível =================
  _down(e) {
    e.preventDefault();
    App.render.canvas.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    clearTimeout(this._lpTimer);
    if (this.pointers.size === 2) {
      // pinça: encerra outros modos
      this._cancelDrafts();
      const [a, b] = [...this.pointers.values()];
      this._pinch = { d: dist(a.x, a.y, b.x, b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      this._drag = null; this._selRect = null; this._pan = null;
      return;
    }
    const p = this.map(e);
    const mid = e.button === 1;
    const tok = App.tokens.tokenAt(p.x, p.y, 14); // calculado antes: o modo Ver como… também usa
    if (mid || this._space || this.tool === 'pan') { this._pan = { x: e.clientX, y: e.clientY }; return; }
    if (this.blocked()) {
      // Ver como…: edição bloqueada, mas abrir portas e mover tokens continuam permitidos
      if (this.isGm()) {
        const door = App.walls.doorAt(p, this.grid().size * 0.35);
        if (door && !tok) { App.state.toggleDoor(door, 'gm'); return; }
        if (tok) {
          App.tokens.select([tok.id]);
          if (!tok.locked) this._drag = { id: tok.id, from: { x: tok.x, y: tok.y }, moved: false, token: tok };
          return;
        }
      }
      this._pan = { x: e.clientX, y: e.clientY }; return; // resto: só zoom/pan
    }

    // toque longo no vazio → ping | no token → menu
    if (e.pointerType !== 'mouse') {
      this._lpTimer = setTimeout(() => {
        if (tok) { App.ui.tokenMenu(tok, e.clientX, e.clientY); this._lpFired = true; }
        else this._sendPing(p);
        if (this._drag) this._drag = null;
        if (this._draft) this._cancelDrafts();
      }, LONGPRESS);
    }

    // calibração da grade (2 pontos)
    if (this.isGm() && this._calibrate) {
      const sp = this._snapOrigin ? null : p;
      this._calibrate.pts.push(p);
      App.render.addPing(p.x, p.y);
      if (this._calibrate.pts.length === 2 && this._calibrate.n) {
        const [a, b] = this._calibrate.pts;
        const d = dist(a.x, a.y, b.x, b.y);
        const g = this.grid();
        g.size = clamp(Math.round(d / this._calibrate.n), 8, 2000);
        App.state.markDirty(); App.state.broadcastGrid(); App.render.dirty();
        App.ui?.toast(`Célula calibrada: ${g.size}px`, 'ok');
        this._calibrate = null;
      } else if (this._calibrate.pts.length >= 2) {
        this._calibrate = null;
      }
      return;
    }

    switch (this.tool) {
      case 'select': return this._selDown(e, p, tok);
      case 'ruler': return this._rulerDown(p);
      case 'tpl-circle': case 'tpl-cone': case 'tpl-square': return this._tplDown(p);
      case 'wall': return this._wallDown(e, p);
      case 'fog': return this._fogDown(e, p);
      case 'note': return this._noteDown(e, p);
      default: break;
    }
  }

  _move(e) {
    const prev = this.pointers.get(e.pointerId);
    if (prev) { prev.x = e.clientX; prev.y = e.clientY; }
    this._ptr = { x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse' };
    if (this._pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const d = dist(a.x, a.y, b.x, b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      if (this._pinch.d > 0) App.render.zoomAt(this._pinch.cx, this._pinch.cy, d / this._pinch.d);
      App.render.panBy(this._pinch.cx - cx, this._pinch.cy - cy);
      this._pinch = { d, cx, cy };
      return;
    }
    if (this._pan) { App.render.panBy(e.clientX - this._pan.x, e.clientY - this._pan.y); this._pan = { x: e.clientX, y: e.clientY }; return; }
    const p = this.map(e);
    this._lastMap = p;
    if (this._epDrag) return this._epMove(p, e);
    if (this._drag) return this._dragMove(p, e);
    if (this._selRect) { this._selRect.b = p; App.render.dirty(); return; }
    if (this._draft) this._draftMove(p, e);
  }

  _up(e, cancel = false) {
    clearTimeout(this._lpTimer);
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this._pinch = null;
    if (cancel) { this._drag = null; this._selRect = null; this._draft = null; this._epDrag = null; App.render.dirty(); return; }
    const p = this.map(e);
    if (this._pan) { this._pan = null; return; }
    if (this._epDrag) return this._epEnd();
    if (this._drag) return this._dragEnd(p);
    if (this._selRect) return this._selUp(p);
    if (this._draft) this._draftUp(p, e);
  }

  _dbl(e) {
    const p = this.map(e);
    if (this._draft?.type === 'poly' || this._draft?.type === 'fopoly') this._finishPoly();
  }

  _contextMenu(e) {
    if (this.blocked()) return;
    const p = this.map(e);
    const tok = App.tokens.tokenAt(p.x, p.y, 14);
    if (tok) { App.ui.tokenMenu(tok, e.clientX, e.clientY); return; }
    if (this.isGm()) {
      const w = App.walls.wallAt(p, 12);
      if (w) { App.ui.wallMenu(w, e.clientX, e.clientY); return; }
    }
    App.ui.mapMenu(p, e.clientX, e.clientY);
  }

  // ================= ping / régua / gabaritos =================
  _sendPing(p) {
    if (App.state.isHost) { App.state.broadcast({ k: 'ping', x: p.x, y: p.y }); }
    else App.net.send({ k: 'ping', x: p.x, y: p.y });
    App.render.addPing(p.x, p.y);
  }

  _snapOrigin(p) {
    const g = this.grid();
    const cell = g.size;
    const ox = g.offX % cell, oy = g.offY % cell;
    if (this.rulerSnapCenter) return { x: Math.round((p.x - ox - cell / 2) / cell) * cell + cell / 2 + ox, y: Math.round((p.y - oy - cell / 2) / cell) * cell + cell / 2 + oy };
    return { x: Math.round((p.x - ox) / cell) * cell + ox, y: Math.round((p.y - oy) / cell) * cell + oy };
  }

  _rulerDown(p) {
    const a = this._snapOrigin(p);
    this._draft = { type: 'ruler', a, b: a };
    App.render.dirty();
  }

  _tplDown(p) {
    const a = this._snapOrigin(p);
    this._draft = { type: 'tpl', shape: this.tool.split('-')[1], a, b: a };
    App.render.dirty();
  }

  // ================= seleção / tokens =================
  _selDown(e, p, tok) {
    if (e.button === 2) return; // menu de contexto cuida
    // porta?
    if (this.isGm()) {
      const door = App.walls.doorAt(p, this.grid().size * 0.35);
      if (door && !tok) { App.state.toggleDoor(door, 'gm'); return; }
    } else {
      const walls = App.state.view.walls || [];
      for (const w of walls) {
        if (w.kind !== 'door' && !(w.kind === 'secret' && w.revealed)) continue; // porta secreta revelada também abre
        for (const s of w.segs) {
          const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
          if (dist(mid.x, mid.y, p.x, p.y) < this.grid().size * 0.4) {
            App.net.send({ k: 'door.toggle', id: w.id });
            return;
          }
        }
      }
    }
    if (tok) {
      const selectable = this.isGm() ? true : (App.state.view.tokens.has(tok.id));
      if (!selectable) { this._selRect = { a: p, b: p }; return; }
      if (this.isGm()) {
        if (e.shiftKey) { App.tokens.selected.has(tok.id) ? App.tokens.selected.delete(tok.id) : App.tokens.selected.add(tok.id); App.ui.refreshSelection(); return; }
        App.tokens.select([tok.id]);
      } else {
        App.tokens.select([tok.id]);
        // jogador só arrasta o próprio token
        const vtok = App.state.view.tokens.get(tok.id);
        const mine = vtok && App.state.view.players.find(pl => pl.id === App.state.view.ownPlayerId && vtok.owners?.includes(pl.id));
        if (!mine) return;
      }
      if (tok.locked) { App.ui?.toast('Token travado.', 'info', 1200); return; }
      this._drag = { id: tok.id, from: { x: tok.x, y: tok.y }, moved: false, token: this.isGm() ? tok : App.state.view.tokens.get(tok.id) };
      return;
    }
    if (this.isGm() && !App.state.scene().locks.walls) {
      // ponta de parede/arco: arrastar move todas as paredes ligadas; Alt solta só a selecionada
      const ep = App.walls.endpointAt(p, Math.max(8, 12 / App.render.cam.zoom));
      if (ep) {
        let pt = ep.pt, walls = ep.walls;
        if (e.altKey && walls.length > 1) {
          const w = walls[0];
          pt = { x: ep.pt.x, y: ep.pt.y };
          if (w.arc) { for (const k of ['a', 'm', 'b']) if (w.arc[k] === ep.pt) w.arc[k] = pt; App.walls.refreshArc(w); }
          else { const i = w.pts.indexOf(ep.pt); if (i >= 0) { w.pts[i] = pt; w.segs = [{ a: w.pts[0], b: w.pts[1] }]; } }
          walls = [w];
        }
        this._epDrag = { pt, walls, before: deepClone(App.state.scene().walls), moved: false };
        App.render.dirty();
        return;
      }
    }
    if (this.isGm()) {
      // parede selecionável com clique
      const w = App.walls.wallAt(p, 10);
      if (w) { App.ui.selectWall(w); return; }
    }
    this._selRect = { a: p, b: p };
  }

  _dragMove(p, e) {
    const d = this._drag;
    d.moved = true;
    const g = this.grid();
    let x = p.x, y = p.y;
    if (!e.altKey) { // Alt desliga o encaixe. Tamanho ímpar (ou menor que 1): centro da célula; par: vértice
      const n = Math.round(d.token?.size || 1), center = n % 2 === 1 || (d.token?.size || 1) < 1;
      const sx = snapC(x, g.size, (g.offX % g.size) + (center ? g.size / 2 : 0));
      const sy = snapC(y, g.size, (g.offY % g.size) + (center ? g.size / 2 : 0));
      x = sx; y = sy;
    }
    if (this.isGm()) {
      const t = App.tokens.byId(d.id); if (!t) return;
      t.x = x; t.y = y;
      App.render.setTokenTarget(d.id, x, y);
      this._moveSend(d.id, x, y);
    } else {
      const vt = App.state.view.tokens.get(d.id); if (!vt) return;
      vt.x = x; vt.y = y;
      App.render.setTokenTarget(d.id, x, y);
      this._moveSend(d.id, x, y, d.from.x, d.from.y);
    }
  }
  _dragEnd() {
    const d = this._drag; this._drag = null;
    if (!d || !d.moved) return;
    if (this.isGm()) {
      const t = App.tokens.byId(d.id); if (!t) return;
      const before = { ...t, x: d.from.x, y: d.from.y };
      const after = { ...t };
      App.undo.pushTokens(`mover ${t.name}`, [before], [after]);
      App.state.markDirty();
      App.state.broadcastToken(t);
      App.fog.invalidate(true); // atualização completa da névoa ao soltar
      App.spatial.touch();
    } else {
      // o mestre confirma com token.update; nada a fazer
    }
  }

  // ---------- arraste de ponta de parede/arco ----------
  _epMove(p, e) {
    const d = this._epDrag;
    d.moved = true;
    const sp = App.walls.snapPoint(p, { shift: e.shiftKey });
    d.pt.x = sp.x; d.pt.y = sp.y;
    for (const w of d.walls) if (w.arc) App.walls.refreshArc(w);
    App.render.dirty();
  }
  _epEnd() {
    const d = this._epDrag; this._epDrag = null;
    if (!d || !d.moved) { App.render.dirty(); return; }
    const after = App.state.scene().walls.slice();
    App.undo.pushWalls('mover ponta', d.before, after);
    App.state.markDirty();
    App.state.broadcastWalls();
    App.fog.invalidate(true);
    App.spatial.touch();
  }

  _selUp(p) {
    const r = this._selRect; this._selRect = null;
    if (!r) return;
    const dx = Math.abs(r.a.x - p.x), dy = Math.abs(r.a.y - p.y);
    if (dx < 6 && dy < 6) { // clique simples no vazio
      if (!this.isGm()) App.tokens.select([]);
      else if (!App.session?._menuOpen) App.tokens.select([]);
      App.ui.deselectWall();
      App.render.dirty(); return;
    }
    if (this.isGm()) {
      const box = { x0: Math.min(r.a.x, p.x), x1: Math.max(r.a.x, p.x), y0: Math.min(r.a.y, p.y), y1: Math.max(r.a.y, p.y) };
      const ids = App.state.scene().tokens.filter(t => t.x >= box.x0 && t.x <= box.x1 && t.y >= box.y0 && t.y <= box.y1).map(t => t.id);
      App.tokens.select(ids);
    }
    App.render.dirty();
  }

  // ================= paredes =================
  _wallDown(e, p) {
    if (!this.isGm()) return;
    if (App.state.scene().locks.walls) { App.ui.toast('Paredes travadas (painel de camadas).', 'warn'); return; }
    const sp = App.walls.snapPoint(p, { shift: e.shiftKey });
    this._magnetHit = sp && sp.magnet ? sp : null;
    const mode = this.sub.wallMode;
    if (mode === 'line' || mode === 'poly') {
      if (!this._draft || this._draft.type !== 'wallpoly') {
        this._draft = { type: 'wallpoly', pts: [sp], kind: this.sub.wallKind, mode };
      } else {
        const last = this._draft.pts[this._draft.pts.length - 1];
        const p2 = App.walls.angleLock && !e.shiftKey && this._draft.pts.length ? App.walls.angleSnap(last, sp) : sp;
        this._draft.pts.push(p2);
        if (mode === 'line') this._finishWallLine();
      }
    } else if (mode === 'rect') {
      if (!this._draft || this._draft.type !== 'wallrect') this._draft = { type: 'wallrect', a: sp, b: sp, kind: this.sub.wallKind };
      else { this._draft.b = sp; this._finishWallRect(); }
    } else if (mode === 'arc') {
      if (!this._draft || this._draft.type !== 'wallarc') this._draft = { type: 'wallarc', pts: [sp], kind: this.sub.wallKind };
      else {
        this._draft.pts.push(sp);
        if (this._draft.pts.length === 3) this._finishWallArc();
      }
    }
    App.render.dirty();
  }
  _finishWallLine() {
    const pts = this._draft.pts;
    if (pts.length >= 2) this._createWallsFromPts(pts);
    this._draft = null; App.ui.refreshHint();
  }
  _finishPoly() {
    if (this._draft?.type === 'wallpoly') { this._createWallsFromPts(this._draft.pts); this._draft = null; }
    else if (this._draft?.type === 'fopoly') { this._finishFogPoly(); }
    App.render.dirty();
  }
  _createWallsFromPts(pts) {
    const before = App.state.scene().walls.slice();
    const walls = [];
    for (let i = 0; i < pts.length - 1; i++) walls.push(App.walls.makeWall(this._draft.kind, pts[i], pts[i + 1]));
    App.state.scene().walls.push(...walls);
    App.undo.pushWalls('paredes', before, App.state.scene().walls.slice());
    App.state.markDirty(); App.state.broadcastWalls();
    this._draft = null;
  }
  _finishWallRect() {
    const { a, b, kind } = this._draft;
    const corners = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
    const before = App.state.scene().walls.slice();
    const walls = [];
    for (let i = 0; i < 4; i++) walls.push(App.walls.makeWall(kind, corners[i], corners[(i + 1) % 4]));
    App.state.scene().walls.push(...walls);
    App.undo.pushWalls('retângulo', before, App.state.scene().walls.slice());
    App.state.markDirty(); App.state.broadcastWalls();
    this._draft = null;
  }
  _finishWallArc() {
    const [a, m, b] = this._draft.pts;
    const before = App.state.scene().walls.slice();
    const w = App.walls.makeArcWall(this._draft.kind, a, m, b);
    App.state.scene().walls.push(w);
    App.undo.pushWalls('arco', before, App.state.scene().walls.slice());
    App.state.markDirty(); App.state.broadcastWalls();
    this._draft = null;
  }

  // ================= névoa =================
  _fogDown(e, p) {
    if (!this.isGm()) return;
    const shape = this.sub.fogShape;
    if (shape === 'brush') {
      this._draft = { type: 'fogbrush', reveal: this.sub.fogReveal, r: this.sub.brushCells * this.grid().size, last: null };
      this._fogBrushAt(p);
    } else if (shape === 'rect') {
      if (!this._draft || this._draft.type !== 'fogrect') this._draft = { type: 'fogrect', a: p, b: p, reveal: this.sub.fogReveal };
      else { this._draft.b = p; const op = { shape: 'rect', a: this._draft.a, b: this._draft.b, reveal: this._draft.reveal }; const full = App.fog.paint(op); App.undo.pushFog(full); this._draft = null; }
    } else if (shape === 'poly') {
      if (!this._draft || this._draft.type !== 'fopoly') this._draft = { type: 'fopoly', pts: [p], reveal: this.sub.fogReveal };
      else this._draft.pts.push(p);
    }
    App.render.dirty();
  }
  _fogBrushAt(p) {
    const op = { shape: 'circle', x: p.x, y: p.y, r: this._draft.r, reveal: this._draft.reveal };
    const full = App.fog.paint(op);
    if (!this._draft._first) { App.undo.pushFog(full); this._draft._first = true; } // um arraste = um passo
  }
  _finishFogPoly() {
    if (this._draft.pts.length >= 3) {
      const op = { shape: 'poly', pts: this._draft.pts, reveal: this._draft.reveal };
      const full = App.fog.paint(op);
      App.undo.pushFog(full);
    }
    this._draft = null;
  }

  // ================= anotações do mestre =================
  _noteDown(e, p) {
    if (!this.isGm()) return;
    if (this.sub.noteMode === 'text') {
      App.ui.promptText('Texto da anotação', '').then(txt => {
        if (txt) {
          const sc = App.state.scene();
          const before = sc.notes.slice();
          sc.notes.push({ id: 'n' + Date.now(), type: 'text', x: p.x, y: p.y, text: txt, color: '#f1c40f', size: 16 });
          const after = sc.notes.slice();
          App.undo.push({ label: 'anotação de texto', undo: () => { const s2 = App.state.scene(); s2.notes = before.slice(); App.state.markDirty(); App.render.dirty(); }, redo: () => { const s2 = App.state.scene(); s2.notes = after.slice(); App.state.markDirty(); App.render.dirty(); } });
          App.state.markDirty();
        }
      });
      return;
    }
    this._draft = { type: 'note', pts: [p], color: '#f1c40f', width: 3 };
  }

  // ================= rascunhos em movimento =================
  _draftMove(p, e) {
    const d = this._draft;
    if (d.type === 'ruler') { d.b = this._snapOrigin(p); }
    else if (d.type === 'tpl') { d.b = p; }
    else if (d.type === 'fogrect' || d.type === 'wallrect') { d.b = App.walls.snapPoint(p, { shift: e.shiftKey }); }
    else if (d.type === 'fogbrush') { this._fogBrushAt(p); }
    else if (d.type === 'note') { d.pts.push(p); }
    App.render.dirty();
  }
  _draftUp(p, e) {
    const d = this._draft;
    if (!d) return;
    if (d.type === 'ruler') {
      const g = this.grid();
      const cells = dist(d.a.x, d.a.y, d.b.x, d.b.y) / g.size;
      if (cells > 0.05) {
        if (App.state.isHost) App.state.broadcast({ k: 'ruler', a: d.a, b: d.b });
        else App.net.send({ k: 'ruler', a: d.a, b: d.b });
        App.render.addRuler(d.a, d.b);
      }
      this._draft = null;
    } else if (d.type === 'tpl') {
      const g = this.grid();
      const sizeCells = dist(d.a.x, d.a.y, d.b.x, d.b.y) / g.size;
      const angle = Math.atan2(d.b.y - d.a.y, d.b.x - d.a.x);
      if (sizeCells >= 0.5) App.templates.show(d.shape, d.a.x, d.a.y, Math.round(sizeCells * 2) / 2, angle, { angleDeg: 60 });
      this._draft = null;
    } else if (d.type === 'note') {
      if (d.pts.length > 2) {
        const sc = App.state.scene();
        const before = sc.notes.slice();
        sc.notes.push({ id: 'n' + Date.now(), type: 'path', pts: d.pts, color: d.color, width: d.width });
        const after = sc.notes.slice();
        App.undo.push({ label: 'anotação', undo: () => { const s2 = App.state.scene(); s2.notes = before.slice(); App.state.markDirty(); App.render.dirty(); }, redo: () => { const s2 = App.state.scene(); s2.notes = after.slice(); App.state.markDirty(); App.render.dirty(); } });
        App.state.markDirty();
      }
      this._draft = null;
    } else if (d.type === 'fogbrush') {
      this._draft = null; // soltou o botão: o pincel para (antes continuava pintando ao passar o mouse)
    } else if (d.type === 'fogrect') {
      // segundo clique termina (tratado em _fogDown); mantém rascunho
    }
    App.render.dirty();
  }
  _cancelDrafts() { this._draft = null; this._selRect = null; App.render.dirty(); }

  // ================= teclado =================
  async _key(e) {
    if (e.target.matches?.('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (e.code === 'Space') { this._space = true; e.preventDefault(); return; }
    if (k === 'escape') {
      if (App.session?.viewAs) { App.session.setViewAs(null); return; }
      if (this._draft) { this._cancelDrafts(); return; }
      if (!this.isGm()) App.tokens.select([]);
      App.ui?.closeMenus?.();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? App.undo.redo() : App.undo.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); App.undo.redo(); return; }
    if (!this.isGm()) {
      if (k === 'escape') App.tokens.select([]);
      return;
    }
    if (e.altKey && /^Digit[1-9]$/.test(e.code)) { // marcadores de câmera (e.code: não depende do layout nem do Alt)
      e.preventDefault();
      const mk = App.state.scene().markers[+e.code.slice(5) - 1];
      if (mk) { App.render.panTo(mk.x, mk.y, mk.zoom); App.ui.toast(`Marcador: ${mk.name}`, 'info', 1200); }
      return;
    }
    if (k === 'v' && !e.ctrlKey) { App.ui?.cycleViewAs?.(); return; }
    if (k === 'l') {
      const sel = App.tokens.selectedTokens();
      if (sel.length) sel.forEach(t => App.undo.toggleLockToken(t.id));
      return;
    }
    if (k === 'g') { this.rulerSnapCenter = !this.rulerSnapCenter; App.ui.toast(`Origem: ${this.rulerSnapCenter ? 'centro' : 'vértice'} da célula`, 'info', 1200); return; }
    if (/^[0-4]$/.test(k) && App.tokens.selected.size) {
      const t = App.tokens.selectedTokens()[0];
      if (k === '0') App.spatial.stopToken(t.id);
      else App.spatial.play(t, +k - 1) || App.ui.toast(`Sem som ${k} neste token.`, 'info', 1200);
      return;
    }
    if (k === 'delete' || k === 'backspace') {
      const sel = App.tokens.selectedTokens();
      if (sel.length && !this.blocked()) {
        if (await App.ui.confirm(`Excluir ${sel.length} token(s)?`)) {
          App.undo.push({ label: 'excluir tokens', undo: () => { App.state.scene().tokens.push(...sel); sel.forEach(t => App.state.broadcastToken(t)); }, redo: () => App.state.hostDeleteTokens(sel.map(t => t.id)) });
          App.state.hostDeleteTokens(sel.map(t => t.id));
        }
      }
      return;
    }
    if (k === 'enter' && this._draft?.type === 'wallpoly') { this._finishPoly(); return; }
  }

  // desenho dos rascunhos (chamado pelo render)
  onOverlay(ctx) {
    const d = this._draft;
    const R = App.render;
    // lupa durante o arraste por toque (o dedo não cobre o ponto)
    if (this._ptr && this._ptr.touch && d && ['wallpoly', 'wallrect', 'wallarc', 'fogrect', 'fogbrush', 'fopoly', 'tpl', 'ruler'].includes(d.type)) {
      this._drawLoupe(ctx);
    }
    if (this._selRect) {
      const a = R.mapToScreen(this._selRect.a.x, this._selRect.a.y), b = R.mapToScreen(this._selRect.b.x, this._selRect.b.y);
      ctx.save(); ctx.strokeStyle = '#7cb3e9'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5;
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      ctx.fillStyle = 'rgba(124,179,233,0.08)';
      ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      ctx.restore();
    }
    if (!d) return;
    const line = (a, b, color, dash) => {
      const pa = R.mapToScreen(a.x, a.y), pb = R.mapToScreen(b.x, b.y);
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 2; if (dash) ctx.setLineDash(dash);
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); ctx.restore();
    };
    if (d.type === 'ruler') {
      line(d.a, d.b, '#f1c40f', [8, 6]);
      const pa = R.mapToScreen(d.a.x, d.a.y);
      ctx.fillStyle = '#f1c40f'; ctx.beginPath(); ctx.arc(pa.x, pa.y, 4, 0, Math.PI * 2); ctx.fill();
      const cells = dist(d.a.x, d.a.y, d.b.x, d.b.y) / this.grid().size;
      const pb = R.mapToScreen(d.b.x, d.b.y);
      ctx.font = '13px system-ui';
      ctx.fillText(`${cells.toFixed(1).replace('.', ',')} cel.`, pb.x + 10, pb.y - 8);
    } else if (d.type === 'tpl') {
      const g = this.grid();
      const sizeCells = Math.max(0.5, dist(d.a.x, d.a.y, d.b.x, d.b.y) / g.size);
      const pa = R.mapToScreen(d.a.x, d.a.y), pb = R.mapToScreen(d.b.x, d.b.y);
      ctx.save(); ctx.strokeStyle = '#e67e22'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      if (d.shape === 'circle') { ctx.beginPath(); ctx.arc(pa.x, pa.y, sizeCells * g.size * R.cam.zoom, 0, Math.PI * 2); ctx.stroke(); }
      else if (d.shape === 'square') { const s = sizeCells * g.size * R.cam.zoom; ctx.strokeRect(pa.x - s / 2, pa.y - s / 2, s, s); }
      else { // cone
        const ang = Math.atan2(d.b.y - d.a.y, d.b.x - d.a.x);
        const half = 60 * Math.PI / 360, r = sizeCells * g.size * R.cam.zoom;
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y);
        ctx.arc(pa.x, pa.y, r, ang - half, ang + half); ctx.closePath(); ctx.stroke();
      }
      ctx.restore();
    } else if (d.type === 'wallpoly' || d.type === 'wallrect' || d.type === 'wallarc') {
      const col = { wall: '#aab4cc', door: '#eea849', secret: '#aa6edc', window: '#58bedc', invisible: '#95a' }[d.kind] || '#aab';
      if (d.type === 'wallpoly') for (let i = 0; i < d.pts.length - 1; i++) line(d.pts[i], d.pts[i + 1], col);
      else if (d.type === 'wallrect') { const a = d.a, b = d.b; line(a, { x: b.x, y: a.y }, col); line({ x: b.x, y: a.y }, b, col); line(b, { x: a.x, y: b.y }, col); line({ x: a.x, y: b.y }, a, col); }
      else if (d.type === 'wallarc' && d.pts.length === 2) line(d.pts[0], d.pts[1], col, [4, 4]);
      const last = d.type === 'wallrect' ? d.b : d.pts?.[d.pts.length - 1];
      if (last) { const pl = R.mapToScreen(last.x, last.y); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(pl.x, pl.y, 4, 0, Math.PI * 2); ctx.fill(); }
      // indicador do ímã (ponto encaixado em ponta/interseção existente)
      if (this._magnetHit) {
        const pm = R.mapToScreen(this._magnetHit.x, this._magnetHit.y);
        ctx.save(); ctx.strokeStyle = '#2ecc71'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(pm.x, pm.y, 7, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
      // ângulo atual ao lado do cursor/dedo (trava de ângulo ativa)
      if (d.type === 'wallpoly' && d.pts.length && App.walls.angleLock && this._ptr) {
        const a = d.pts[d.pts.length - 1];
        const tx = this._lastMap?.x ?? a.x, ty = this._lastMap?.y ?? a.y;
        const deg = Math.round(Math.atan2(ty - a.y, tx - a.x) * 180 / Math.PI);
        const shown = ((deg % 360) + 360) % 360;
        ctx.save(); ctx.fillStyle = '#f1c40f'; ctx.font = '12px system-ui';
        ctx.fillText(`${shown}°`, this._ptr.x + 16, this._ptr.y - 12); ctx.restore();
      }
    } else if (d.type === 'fogrect') {
      const col = d.reveal ? '#2ecc71' : '#e74c3c';
      line(d.a, { x: d.b.x, y: d.a.y }, col); line({ x: d.b.x, y: d.a.y }, d.b, col); line(d.b, { x: d.a.x, y: d.b.y }, col); line({ x: d.a.x, y: d.b.y }, d.a, col);
    } else if (d.type === 'fopoly') {
      for (let i = 0; i < d.pts.length - 1; i++) line(d.pts[i], d.pts[i + 1], d.reveal ? '#2ecc71' : '#e74c3c', [5, 4]);
      line(d.pts[0], d.pts[d.pts.length - 1], d.reveal ? '#2ecc71' : '#e74c3c', [2, 5]);
    }
  }
  // lupa: amplia a região sob o dedo num círculo deslocado do toque
  _drawLoupe(ctx) {
    const R = App.render;
    const px = this._ptr.x, py = this._ptr.y;
    const RAD = 62, Z = 2.4, dpr = R.dpr || 1;
    let mx = px - RAD * 2 - 24, my = py - RAD - 24;
    if (mx < 8) mx = Math.min(px + 24, innerWidth - RAD * 2 - 8);
    my = clamp(my, 8, Math.max(8, innerHeight - RAD * 2 - 8));
    const src = (RAD * 2 / Z) * dpr;
    ctx.save();
    ctx.beginPath(); ctx.arc(mx + RAD, my + RAD, RAD, 0, Math.PI * 2); ctx.clip();
    try { ctx.drawImage(R.canvas, px * dpr - src / 2, py * dpr - src / 2, src, src, mx, my, RAD * 2, RAD * 2); } catch (e) {}
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = '#7cb3e9'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(mx + RAD, my + RAD, RAD, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#f1c40f';
    ctx.beginPath();
    ctx.moveTo(mx + RAD - 9, my + RAD); ctx.lineTo(mx + RAD + 9, my + RAD);
    ctx.moveTo(mx + RAD, my + RAD - 9); ctx.lineTo(mx + RAD, my + RAD + 9); ctx.stroke();
    ctx.restore();
  }
}

function snapC(v, cell, off) {
  return Math.round((v - off) / cell) * cell + off;
}
export { snapC };
