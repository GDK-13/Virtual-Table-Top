// Testes rápidos em Node (sem navegador): node tests/run.mjs
import assert from 'node:assert/strict';
globalThis.document = { createElement() { return {}; }, addEventListener() {} };
globalThis.window = globalThis;
globalThis.localStorage = { getItem() { return null; } };
globalThis.matchMedia = () => ({ matches: false });

const { App } = await import('../js/util.js');
const { Walls } = await import('../js/walls.js');
const { Spatial } = await import('../js/spatial.js');
const { parseExpr, rollAst } = await import('../js/dice.js');
const { Fog } = await import('../js/fog.js');
const { safeInitiative } = await import('../js/state.js');
const { detectGrid, snapValue, tokenSnapMode, snapToken, cellOf, cellCenter, resizeAround, normOff } = await import('../js/grid.js');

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

console.log(`\n${ok} testes ok`);
process.exit(process.exitCode || 0);
