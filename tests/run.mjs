// Testes rápidos em Node (sem navegador): node tests/run.mjs
import assert from 'node:assert/strict';
globalThis.document = { createElement() { return {}; }, addEventListener() {} };
globalThis.window = globalThis;
// localStorage em memória + ouvintes de 'storage' (exercita o transporte reserva do rbus)
const _store = {};
const _winListeners = {};
globalThis.addEventListener = (ev, fn) => { (_winListeners[ev] ||= []).push(fn); };
globalThis.localStorage = {
  getItem: (k) => (k in _store ? _store[k] : null),
  setItem(k, v) { _store[k] = String(v); for (const fn of (_winListeners.storage || [])) fn({ key: k, newValue: _store[k] }); },
  removeItem(k) { delete _store[k]; },
};
globalThis.matchMedia = () => ({ matches: false });

const { App } = await import('../js/util.js');
const { Walls } = await import('../js/walls.js');
const { Spatial } = await import('../js/spatial.js');
const { parseExpr, rollAst } = await import('../js/dice.js');
const { Fog } = await import('../js/fog.js');
const { State, safeInitiative, newCampaign, sanitizeSheet } = await import('../js/state.js');
const { detectGrid, snapValue, tokenSnapMode, snapToken, cellOf, cellCenter, resizeAround, normOff } = await import('../js/grid.js');
const { RBus } = await import('../js/rbus.js');
const { makeRemoteContext, applySnap, applyTick } = await import('../js/audio-remote.js');
const { AudioBridge } = await import('../js/audiobridge.js');
const { AudioEngine } = await import('../js/audio.js');

let ok = 0;
const t = (name, fn) => { try { fn(); ok++; console.log('ok  ', name); } catch (e) { console.error('FALHOU', name, '\n', e.message); process.exitCode = 1; } };

// ---------- dados ----------
t('2d20kl2 soma os dois dados', () => { const r = rollAst(parseExpr('2d20kl2')); assert.equal(r.parts[0].rolls.filter(x => x.kept).length, 2); });
t('4d6dh0 não descarta nada', () => { const r = rollAst(parseExpr('4d6dh0')); assert.equal(r.parts[0].rolls.filter(x => x.kept).length, 4); });
t('4d6kh3 mantém 3', () => { const r = rollAst(parseExpr('4d6kh3')); assert.equal(r.parts[0].rolls.filter(x => x.kept).length, 3); });
t('-1d4+5 aceita termo negativo no início', () => { const r = rollAst(parseExpr('-1d4+5')); assert.ok(r.total >= 1 && r.total <= 4); });
t('expressão inválida lança erro', () => assert.throws(() => parseExpr('xyz')));

// ---------- som espacial ----------
const cell = 100;
const mkScene = (walls = [], tokens = []) => ({ grid: { size: cell }, walls, tokens });
const wall = (kind, a, b, state = 'closed') => ({ id: 'w' + Math.random(), kind, pts: [a, b], segs: [{ a, b }], state });
App.walls = new Walls();
let scene = mkScene();
App.state = { isHost: true, scene: () => scene, participants: new Map(), ownsToken: () => true, part: () => null };
const sp = new Spatial(true);
for (let i = 1; i < 10000; i++) clearInterval(i); // evita manter o processo vivo
const listener = { id: 'L', x: 0, y: 0 };
const part = { listenerToken: 'L' };
scene.tokens = [listener];
const inst = (x, y, extra = {}) => ({ id: 'i', tokenId: 'E', hash: 'h', vol: 1, range: 12, loop: false, spatial: true, throughWalls: false, pos: { x, y }, ...extra });

t('perto e sem parede: audível e alto', () => { const r = sp.computeFor(part, inst(200, 0)); assert.ok(r.audible); assert.ok(r.vol > 0.5); });
t('fora do alcance: inaudível', () => { const r = sp.computeFor(part, inst(1500, 0)); assert.equal(r.audible, false); });
t('parede grossa abafa (volume e corte de agudos)', () => {
  const free = sp.computeFor(part, inst(400, 0));
  scene = mkScene([wall('wall', { x: 200, y: -300 }, { x: 200, y: 300 })], [listener]);
  const blocked = sp.computeFor(part, inst(400, 0));
  assert.ok(blocked.vol < free.vol * 0.2, 'volume deve cair');
  assert.ok(blocked.cutoff <= 900, 'corte deve ser <= 900 Hz');
});
t('porta aberta contorna: direção vem da porta', () => {
  const door = wall('door', { x: 200, y: 60 }, { x: 200, y: 140 }, 'open');
  const solid = wall('wall', { x: 200, y: -300 }, { x: 200, y: 60 });
  const solid2 = wall('wall', { x: 200, y: 140 }, { x: 200, y: 300 });
  scene = mkScene([door, solid, solid2], [listener]);
  const r = sp.computeFor(part, inst(400, 0));
  assert.ok(r.audible);
  assert.ok(r.cutoff > 900, 'porta aberta não abafa como parede');
  assert.ok(r.dir > 0.3, 'direção deve apontar para a porta (lado leste/sul), não reto');
});
t('através de paredes ignora o isolamento', () => {
  scene = mkScene([wall('wall', { x: 200, y: -300 }, { x: 200, y: 300 })], [listener]);
  const r = sp.computeFor(part, inst(400, 0, { throughWalls: true }));
  assert.ok(r.vol > 0.3);
});
t('o som segue o token emissor', () => {
  const em = { id: 'E', x: 300, y: 0 };
  scene = mkScene([], [listener, em]);
  const i = inst(1500, 0); // pos antiga, longe
  const r = sp.computeFor(part, i);
  assert.ok(r.audible, 'deve usar a posição atual do token');
});
t('sem ouvinte: nada é enviado', () => { scene = mkScene([], []); assert.equal(sp.computeFor({ listenerToken: 'X' }, inst(100, 0)), null); });

// ---------- névoa ----------
t('visão é cortada por uma parede', () => {
  const segs = [{ a: { x: 100, y: -500 }, b: { x: 100, y: 500 } }];
  const poly = Fog.visPolygon({ x: 0, y: 0 }, segs, 400);
  const east = poly.filter(p => p.x > 0 && Math.abs(p.y) < 300);
  assert.ok(east.length > 0 && east.every(p => p.x <= 100.5), 'nada além da parede');
  assert.ok(poly.some(p => p.x < -300), 'o lado oposto continua visível');
});

// ---------- iniciativa ----------
t('iniciativa não vaza nome, valor nem id de token oculto', () => {
  const sc = { tokens: [{ id: 'a', name: 'Orc', visibility: 'hidden' }, { id: 'b', name: 'Ana', visibility: 'visible' }] };
  const r = safeInitiative({ list: [{ tokenId: 'a', name: 'Orc', value: 15 }, { tokenId: 'b', name: 'Ana', value: 12 }], current: 0, round: 1 }, sc);
  assert.equal(r.list[0].name, '?'); assert.equal(r.list[0].value, null); assert.equal(r.list[0].tokenId, null);
  assert.equal(r.list[1].name, 'Ana'); assert.equal(r.list[1].value, 12);
});

// ---------- grade ----------
t('grade: detecção automática, encaixe por tamanho, células e redimensionar', () => {
// imagem sintética: ruído suave + linhas de grade a cada P px com deslocamento O
function synth(w,h,P,Ox,Oy,noise=18,lineVal=70) {
  const g=new Float32Array(w*h); let s=12345; const r=()=>((s=(s*1103515245+12345)&0x7fffffff)/0x7fffffff);
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    let v=140+noise*(r()-0.5)*2+ 20*Math.sin(x/37)+15*Math.cos(y/53);
    const dx=((x-Ox)%P+P)%P, dy=((y-Oy)%P+P)%P;
    if (dx<1.2||dx>P-0.2||dy<1.2||dy>P-0.2) v-=lineVal;
    g[y*w+x]=v;
  }
  return g;
}
for (const [P,Ox,Oy] of [[70,13,29],[100,0,0],[64,40,7],[120,55,90],[48,5,21]]) {
  const w=1400,h=1000; const d=detectGrid(w,h,synth(w,h,P,Ox,Oy));
  
  assert.ok(d && Math.abs(d.size-P)<0.8, 'tamanho');
  const dx=Math.min(Math.abs(d.offX-Ox%P), P-Math.abs(d.offX-Ox%P)), dy=Math.min(Math.abs(d.offY-Oy%P), P-Math.abs(d.offY-Oy%P));
  assert.ok(dx<2.5&&dy<2.5, 'offset '+dx+' '+dy);
}
// sem grade: ruído só
{ const w=800,h=600; const g=synth(w,h,70,0,0,30,0); const d=detectGrid(w,h,g); assert.ok(!d || d.confidence<0.35); }
// encaixe
const grid={size:100,offX:30,offY:-20};
assert.deepEqual(snapToken(grid,172,181,1),{x:180,y:230}); // linhas x:30,130,230 / y:80,180,280 → centros
assert.equal(tokenSnapMode(2),'vertex'); assert.equal(tokenSnapMode(3),'center'); assert.equal(tokenSnapMode(0.5),'half');
assert.deepEqual(cellOf(grid,35,85),{cx:0,cy:0}); assert.deepEqual(cellCenter(grid,0,0),{x:80,y:130});
assert.equal(snapValue(-170,100,30,'vertex'),-170); assert.equal(normOff(-20,100),80);
const rs=resizeAround({size:100,offX:30,offY:0},50,230,0); assert.ok(Math.abs(rs.offX-30)<1e-9,'ponto fixo coincide com uma linha'+rs.offX);
});

// ---------- barramento entre janelas (painel de áudio desacoplado) ----------
const hostSnap = (o = {}) => ({ role: 'host', tracks: [{ id: 'tr1', name: 'Luta', hash: 'h1', vol: 1 }], sfx: [], current: 0, repeat: false, shuffle: false, volumes: { master: .9, music: .8, sfx: .9, monitor: .35 }, mutes: { master: false, music: false, sfx: false, monitor: false }, transmitOn: true, capturing: false, bitrate: 96000, playing: true, spatial: [{ id: 'snd1', tokenId: 't1', tokenName: 'Ogro', loop: true, rows: [{ connId: 'c1', name: 'Ana', audible: true, vol: .6, cutoff: 12000 }] }], ...o });
t('rbus: mensagem endereçada chega só ao destinatário (transporte localStorage)', () => {
  let gotB = 0, gotC = 0;
  const a = new RBus('winA'), b = new RBus('popB'), c = new RBus('popC');
  b.on(m => { if (m.t === 'x') gotB++; });
  c.on(m => { if (m.t === 'x') gotC++; });
  a.send('popB', { t: 'x' });
  assert.equal(gotB, 1, 'destinatário recebeu');
  assert.equal(gotC, 0, 'outro popup não recebeu (endereçamento)');
});
t('rbus: mensagem duplicada (chegando pelos dois transportes) é entregue uma vez', () => {
  let n = 0;
  const a = new RBus('w1'), b = new RBus('p1');
  b.on(m => { if (m.t === 'dup') n++; });
  const m = a.send('p1', { t: 'dup' });
  b._recv(m); b._recv(m); // simula a segunda chegada (BroadcastChannel + storage)
  assert.equal(n, 1);
});
t('audio-remote: snapshot do mestre aplica nos stubs e distingue mudança estrutural', () => {
  const ctx = makeRemoteContext('host', () => {});
  assert.equal(applySnap(ctx, hostSnap()), 'structural');
  assert.equal(ctx.audio.tracks.length, 1);
  assert.equal(ctx.audio.playing(), true);
  assert.equal(ctx.state.campaign.settings.radioBitrate, 96000);
  assert.equal(ctx.spatial.active.size, 1);
  assert.equal(ctx.state.part('c1').name, 'Ana');
  assert.equal(ctx.state.scene().tokens[0].name, 'Ogro');
  assert.equal(applySnap(ctx, hostSnap({ volumes: { master: .9, music: .5, sfx: .9, monitor: .35 } })), 'light');
  assert.equal(ctx.audio.volumes.music, .5);
  assert.equal(applySnap(ctx, hostSnap({ tracks: [{ id: 'tr1', name: 'Luta', hash: 'h1', vol: 1 }, { id: 'tr2', name: 'Paz', hash: 'h2', vol: 1 }] })), 'structural');
  assert.equal(ctx.audio.tracks.length, 2);
});
t('audio-remote: ações remotas do mestre viram comandos com aplicação otimista', () => {
  const cmds = [];
  const ctx = makeRemoteContext('host', (fn, args) => cmds.push([fn, args]));
  applySnap(ctx, hostSnap({ tracks: [{ id: 'tr1', name: 'A', hash: 'h', vol: 1 }, { id: 'tr2', name: 'B', hash: 'h', vol: 1 }], current: 1, playing: false }));
  ctx.audio.pause();
  ctx.audio.setVolume('music', .5);
  ctx.audio.removeTrack(0);
  ctx.audio.setRepeat(true);
  assert.deepEqual(cmds.map(x => x[0]), ['pause', 'setVolume', 'removeTrack', 'setRepeat']);
  assert.deepEqual(cmds[1], ['setVolume', ['music', 0.5]]);
  assert.equal(ctx.audio.current, 0, 'índice da faixa atual acompanha a remoção');
  assert.equal(ctx.audio.tracks.length, 1);
  assert.equal(ctx.audio.repeat, true);
});
t('audio-remote: snapshot do jogador aplica rádio e espacialização', () => {
  const ctx = makeRemoteContext('client', () => {});
  applySnap(ctx, { role: 'client', radio: { vol: .7, muted: true, track: 'Luta', transmit: true }, spatial: { mode: 'stereo', volume: .6, muted: false, indicator: true } });
  assert.equal(ctx.audio.radioVol, .7);
  assert.equal(ctx.state.view.audio.track, 'Luta');
  assert.equal(ctx.spatial.settings.mode, 'stereo');
  assert.equal(ctx.spatial.settings.indicator, true);
});
t('audio-remote: tick alimenta progresso e medidores do stub', () => {
  const ctx = makeRemoteContext('host', () => {});
  applySnap(ctx, hostSnap());
  applyTick(ctx, { playing: true, pos: 12.5, dur: 95, levels: { master: .4, music: .3, sfx: 0 } });
  assert.equal(ctx.audio.playing(), true);
  assert.equal(ctx.audio._els[ctx.audio._activeEl].currentTime, 12.5);
  assert.equal(ctx.audio.levelOf('master'), .4);
  applyTick(ctx, { playing: false, pos: null, dur: 0, levels: { master: 0, music: 0, sfx: 0 } });
  assert.equal(ctx.audio.playing(), false);
  assert.equal(ctx.audio._els[ctx.audio._activeEl].src, null);
});
t('audiobridge: snapshot/tick espelham o motor e comandos inválidos não derrubam', () => {
  App.main = { winId: 'w-test' };
  App.state = { isHost: true, campaign: { settings: {} }, scene: () => ({ tokens: [{ id: 't1', name: 'Ogro' }] }), part: (c) => ({ name: 'Ana' }) };
  App.audio = { tracks: [{ id: 'tr1', name: 'Luta', hash: 'h1', vol: 1 }], sfx: [], current: 0, repeat: false, shuffle: false, volumes: { master: .9, music: .9, sfx: .9, monitor: .35 }, mutes: { master: false, music: false, sfx: false, monitor: false }, transmitOn: true, _capture: null, playing: () => true, progress: () => ({ pos: 5, dur: 100 }), levels: () => ({ master: .3, music: .2, sfx: 0 }), setRepeat: (b) => { App.audio.repeat = !!b; } };
  App.spatial = { active: new Map([['s1', { tokenId: 't1', loop: true }]]), lastAudit: new Map([['s1', new Map([['c1', { audible: true, vol: .6, cutoff: 12000 }]])]]) };
  const br = new AudioBridge();
  const snap = br.snapshot();
  assert.equal(snap.role, 'host');
  assert.equal(snap.tracks.length, 1);
  assert.equal(snap.playing, true);
  assert.equal(snap.spatial[0].tokenName, 'Ogro');
  assert.equal(snap.spatial[0].rows[0].name, 'Ana');
  assert.equal(br.tick().pos, 5);
  br._onMsg({ t: 'cmd', from: 'pX', fn: 'naoExiste', args: [] });
  br._onMsg({ t: 'cmd', from: 'pX', fn: 'setRepeat', args: [true] });
  assert.equal(App.audio.repeat, true, 'comando válido executou');
  assert.ok(br.peers.has('pX'), 'popup registrado como par');
});
t('audiobridge: papel jogador espelha rádio/espacial e aceita comandos locais', () => {
  App.main = { winId: 'w-cli' };
  App.state = { isHost: false, view: { audio: { track: 'Luta', transmit: true } } };
  const radioVol = { v: .9 };
  App.audio = { radioVol: .9, radioMuted: false, setRadioVolume: (v) => { App.audio.radioVol = v; }, setRadioMuted: (m) => { App.audio.radioMuted = m; } };
  App.spatial = { settings: { mode: 'hrtf', volume: .9, muted: false, indicator: false }, setVolume: (v) => { App.spatial.settings.volume = v; }, setMuted: (m) => { App.spatial.settings.muted = m; }, setMode: (m) => { App.spatial.settings.mode = m; }, _refreshIndicator: () => {} };
  const br = new AudioBridge();
  const snap = br.snapshot();
  assert.equal(snap.role, 'client');
  assert.equal(snap.radio.track, 'Luta');
  assert.equal(snap.spatial.volume, .9);
  br._onMsg({ t: 'cmd', from: 'pY', fn: 'setRadioVolume', args: [.6] });
  br._onMsg({ t: 'cmd', from: 'pY', fn: 'spatialSetMode', args: ['stereo'] });
  assert.equal(App.audio.radioVol, .6);
  assert.equal(App.spatial.settings.mode, 'stereo');
});
t('motor de áudio: addTrackRef/addSfxRef persistem referências na campanha', () => {
  const A = new AudioEngine(true);
  const camp = { audio: null };
  App.state = { campaign: camp, markDirty: () => {} };
  App.ui = { rebuildAudioList: () => {} };
  A.addTrackRef({ id: 'tr1', name: 'Luta', hash: 'h1' });
  A.addSfxRef({ id: 'sfx1', name: 'Trovão', hash: 'h2' });
  assert.equal(camp.audio.tracks.length, 1);
  assert.equal(camp.audio.tracks[0].vol, 1);
  assert.equal(camp.audio.sfx.length, 1);
});

// ---------- ficha de personagem (Ordem Paranormal) ----------
t('sanitizeSheet: normaliza PV/PD e mantém o resto', () => {
  const s = sanitizeSheet({ name: 'Ana', pv: { cur: 7.2, max: 12 }, pd: { cur: '3', max: 8 }, attrs: { fisico: 'd8' } });
  assert.equal(s.pv.cur, 7); assert.equal(s.pv.max, 12);
  assert.equal(s.pd.cur, 3); assert.equal(s.pd.max, 8);
  assert.equal(s.name, 'Ana'); assert.deepEqual(s.attrs, { fisico: 'd8' });
});
t('sanitizeSheet: retrato sai acima de 64 KB; acima de 256 KB recusa; lixo recusa', () => {
  const s = sanitizeSheet({ pv: { cur: 1, max: 10 }, pd: { cur: 1, max: 10 }, portrait: 'x'.repeat(70000) });
  assert.equal(s.portrait, '', 'retrato grande sai da cópia sincronizada');
  assert.equal(sanitizeSheet({ notas: 'y'.repeat(300000) }), null, 'acima de 256 KB recusa');
  assert.equal(sanitizeSheet('texto'), null);
  assert.equal(sanitizeSheet([1, 2]), null);
  assert.equal(sanitizeSheet(null), null);
});
t('hostSheetSync: cria barras PV/PD, atualiza sem duplicar e expõe a flag sheet', () => {
  App.state = new State(true);
  App.state.campaign = newCampaign('t');
  const rec = { id: 'p1', name: 'Ana', color: '#fff', iconHash: null, bars: [], linkIds: [], macros: [] };
  App.state.campaign.players.push(rec);
  App.storage = { autosave() {} }; App.ui = { toast() {}, refreshPlayers() {} };
  assert.equal(App.state.hostSheetSync('p1', { name: 'Ana', pv: { cur: 7, max: 12 }, pd: { cur: 3, max: 8 } }), true);
  const pv = rec.bars.find(b => b.title === 'PV'), pd = rec.bars.find(b => b.title === 'PD');
  assert.equal(pv.current, 7); assert.equal(pv.max, 12); assert.equal(pv.show, true);
  assert.equal(pd.current, 3); assert.equal(pd.max, 8);
  App.state.hostSheetSync('p1', { name: 'Ana', pv: { cur: 1, max: 12 }, pd: { cur: 3, max: 8 } });
  assert.equal(rec.bars.length, 2, 'não duplica barras');
  assert.equal(rec.bars.find(b => b.title === 'PV').current, 1);
  assert.equal(App.state.playersFor(null)[0].sheet, true);
  assert.equal(App.state.hostSheetSync('p1', null), false, 'ficha inválida recusada');
  assert.equal(App.state.hostSheetSync('px', {}), false, 'jogador inexistente recusado');
});
t('hostSheetSync: com 4 barras existentes não cria e não quebra', () => {
  App.state = new State(true);
  App.state.campaign = newCampaign('t2');
  const rec = { id: 'p1', name: 'Bia', color: '#fff', iconHash: null, linkIds: [], macros: [],
    bars: [1, 2, 3, 4].map(i => ({ id: 'b' + i, title: 'X' + i, color: '#fff', current: 1, max: 5, allowOver: false, show: false })) };
  App.state.campaign.players.push(rec);
  App.state.hostSheetSync('p1', { pv: { cur: 3, max: 9 }, pd: { cur: 2, max: 6 } });
  assert.equal(rec.bars.length, 4, 'limite respeitado');
  assert.ok(!rec.bars.some(b => b.title === 'PV'));
});

console.log(`\n${ok} testes ok`);
process.exit(process.exitCode || 0);
