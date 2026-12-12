import { detectGrid, normOff as gridNormOff } from './grid.js';
// ui.js — interface: lobby, tela de entrada, barras, painéis, menus e diálogos
import { App, el, escapeHtml, clamp, COLORS8, uid, deepClone } from './util.js';
import { CONDITIONS } from './tokens.js';
import { WALL_KINDS, ISO_LEVELS } from './walls.js';
import { BAR_PRESETS } from './resources.js';

const $ = (sel) => document.querySelector(sel);

export class UI {
  constructor() {
    this.root = $('#ui');
    this._toasts = [];
    this._lastRolls = [];
  }

  // ================= base =================
  toast(msg, type = 'info', ms = 2600) {
    let host = document.getElementById('toasts');
    if (!host) { host = el('div', { id: 'toasts' }); (this.root || document.body).appendChild(host); }
    const t = el('div', { class: `toast ${type}` }, msg);
    host.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 350); }, ms);
  }
  confirm(msg) {
    return new Promise((res) => {
      const ov = el('div', { class: 'overlay' },
        el('div', { class: 'modal' },
          el('p', {}, msg),
          el('div', { class: 'row' },
            el('button', { class: 'btn', onclick: () => { ov.remove(); res(false); } }, 'Cancelar'),
            el('button', { class: 'btn primary', onclick: () => { ov.remove(); res(true); } }, 'Confirmar'))));
      ov.addEventListener('click', (e) => { if (e.target === ov) { ov.remove(); res(false); } });
      document.body.appendChild(ov);
    });
  }
  promptText(title, def = '', hint = '') {
    return new Promise((res) => {
      const inp = el('input', { class: 'inp', value: def });
      const ov = el('div', { class: 'overlay' },
        el('div', { class: 'modal' },
          el('h3', {}, title),
          hint ? el('p', { class: 'hint' }, hint) : null,
          inp,
          el('div', { class: 'row' },
            el('button', { class: 'btn', onclick: () => { ov.remove(); res(null); } }, 'Cancelar'),
            el('button', { class: 'btn primary', onclick: () => { ov.remove(); res(inp.value); } }, 'OK'))));
      ov.addEventListener('click', (e) => { if (e.target === ov) { ov.remove(); res(null); } });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { ov.remove(); res(inp.value); } });
      document.body.appendChild(ov);
      setTimeout(() => inp.focus(), 30);
    });
  }
  modal(title, bodyEl, actions = []) {
    const ov = el('div', { class: 'overlay' },
      el('div', { class: 'modal lg' },
        el('div', { class: 'row spread' }, el('h3', {}, title), el('button', { class: 'btn small', onclick: () => ov.remove() }, '×')),
        bodyEl,
        actions.length ? el('div', { class: 'row end', style: { marginTop: '10px' } }, ...actions) : null));
    ov.addEventListener('click', (e) => { if (e.target === ov) ov.remove(); });
    document.body.appendChild(ov);
    return ov;
  }
  closeMenus() { document.querySelectorAll('.ctx-menu').forEach(m => m.remove()); }

  // ================= lobby do mestre =================
  buildLobby() {
    this.root.innerHTML = '';
    const storedRadmin = localStorage.getItem('radminIp') || '';
    const roomName = el('input', { class: 'inp', value: 'Mesa de RPG' });
    const radminIp = el('input', { class: 'inp', placeholder: 'Ex.: 26.12.34.56 (IP mostrado no app Radmin)', value: storedRadmin });
    const vpnOnly = el('input', { type: 'checkbox' });
    const manual = el('input', { type: 'checkbox' });
    const status = el('p', { class: 'hint' });
    const go = el('button', { class: 'btn primary big', onclick: start }, 'Criar sala');
    async function start() {
      go.disabled = true;
      status.textContent = 'Criando sala…';
      localStorage.setItem('radminIp', radminIp.value.trim());
      App.main.startHost({
        name: roomName.value.trim() || 'Mesa de RPG',
        radminIp: radminIp.value.trim(),
        vpnOnly: vpnOnly.checked,
        manual: manual.checked,
      }).catch(() => { status.textContent = 'Não foi possível criar a sala. Verifique a internet (o broker de sinalização precisa estar acessível).'; go.disabled = false; });
    }
    const card = el('div', { class: 'lobby' },
      el('h1', {}, 'VTT Pessoal'),
      el('p', { class: 'hint' }, 'Mestre — crie a sala e compartilhe o link com os jogadores.'),
      el('label', {}, 'Nome da mesa'), roomName,
      el('label', {}, 'Campanha'),
      el('div', { class: 'row' },
        el('button', { class: 'btn', onclick: () => App.main.chooseCampaign(true) }, 'Nova'),
        el('button', { class: 'btn', onclick: () => App.main.chooseCampaign(false) }, 'Continuar salva'),
        el('button', { class: 'btn', onclick: () => App.main.importCampaign() }, 'Importar .vtt.zip'),
      ),
      el('label', {}, 'Rede Radmin VPN (opcional, Windows)'),
      radminIp,
      el('label', { class: 'chk' }, vpnOnly, ' Somente VPN (desliga o STUN)'),
      el('label', { class: 'chk' }, manual, ' Sala sem broker (sinalização manual por código)'),
      status, go,
      el('p', { class: 'hint' }, 'O navegador não descobre sozinho o IP do Radmin; cole o IP exibido no app Radmin.'),
    );
    this.root.appendChild(card);
    App.main.chooseCampaign(false, true);
  }

  showRoomReady(roomId, manual) {
    const base = location.origin + location.pathname;
    const join = `${base}#/join/${roomId}`;
    const watch = `${base}#/watch/${roomId}`;
    const copy = (txt, btn) => { navigator.clipboard?.writeText(txt); this.toast('Copiado!', 'ok', 1200); };
    const body = el('div', {},
      el('p', { class: 'hint' }, 'Sala criada. Compartilhe os links:'),
      el('label', {}, 'Jogadores'),
      el('div', { class: 'row' }, el('input', { class: 'inp grow', readonly: true, value: join }), el('button', { class: 'btn', onclick: (e) => copy(join, e.target) }, 'Copiar')),
      el('label', {}, 'Espectadores (visão do Grupo, sem controlar)'),
      el('div', { class: 'row' }, el('input', { class: 'inp grow', readonly: true, value: watch }), el('button', { class: 'btn', onclick: (e) => copy(watch, e.target) }, 'Copiar')),
      manual ? el('p', { class: 'hint warn-text' }, 'Modo sem broker: gere um código para cada jogador no painel "Testar conexão" durante a mesa.') : null,
    );
    const openAction = App.render
      ? el('button', { class: 'btn primary', onclick: () => document.querySelectorAll('.overlay').forEach(o => o.remove()) }, 'Continuar')
      : el('button', { class: 'btn primary', onclick: () => App.main.openTable() }, 'Abrir mesa');
    this.modal('Sala pronta', body, [openAction]);
  }

  // ================= tela de entrada do jogador =================
  buildJoinScreen(role = 'player') {
    this.root.innerHTML = '';
    const name = el('input', { class: 'inp big', placeholder: 'Seu nome', value: localStorage.getItem('playerName') || '' });
    const status = el('p', { class: 'hint' });
    const manualBox = el('textarea', { class: 'inp mono', placeholder: 'Cole aqui o código do mestre (modo sem broker, se aplicável)', rows: 3 });
    const manualRow = el('div', { class: 'col hidden' },
      el('label', {}, 'Código do mestre'), manualBox,
      el('button', { class: 'btn', onclick: manualConnect }, 'Conectar por código'));
    const enter = el('button', { class: 'btn primary big', onclick: () => join() }, 'Entrar na mesa');
    const manualToggle = el('button', { class: 'btn small ghost', onclick: () => manualRow.classList.toggle('hidden') }, 'Tenho um código do mestre');
    const join = async () => {
      const nm = name.value.trim();
      if (!nm) { status.textContent = 'Digite seu nome.'; return; }
      localStorage.setItem('playerName', nm);
      enter.disabled = true;
      status.textContent = 'Conectando…';
      await App.main.joinAs(nm, role, { onStatus: (s, d) => { status.textContent = d || ({ connecting: 'Conectando…', open: 'Conectado!', closed: 'Reconectando…', error: 'Falha na conexão.' }[s] || ''); } });
    };
    async function manualConnect() {
      const code = manualBox.value.trim();
      if (!code) return;
      status.textContent = 'Gerando resposta…';
      try {
        const nm = name.value.trim() || 'Jogador';
        localStorage.setItem('playerName', nm);
        status.textContent = 'Conectando…';
        const answer = await App.main.manualJoin(nm, role, code);
        manualBox.value = '';
        status.textContent = 'Conectado! Envie o código de resposta ao mestre.';
        const ta = el('textarea', { class: 'inp mono', rows: 6, readonly: true }, answer);
        App.ui.modal('Código de resposta', el('div', { class: 'col' },
          el('p', { class: 'hint' }, 'Envie este código de volta ao mestre (qualquer chat).'),
          ta,
          el('button', { class: 'btn', onclick: () => { navigator.clipboard?.writeText(answer); App.ui.toast('Copiado!', 'ok'); } }, 'Copiar')));
      } catch (e) { status.textContent = 'Código inválido.'; }
    }
    const card = el('div', { class: 'lobby small' },
      el('h1', {}, role === 'spectator' ? 'Entrar como espectador' : 'Entrar na mesa'),
      el('p', { class: 'hint' }, 'Nada para instalar. O botão abaixo também libera o áudio da mesa.'),
      el('label', {}, 'Nome'), name,
      role === 'player' ? manualToggle : null,
      role === 'player' ? manualRow : null,
      enter, status,
      el('p', { class: 'hint' }, 'Celular e tablet usam a conexão pela internet; o modo Radmin VPN vale para computadores Windows na VPN.'),
    );
    this.root.appendChild(card);
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  }

  // ================= montagem da mesa =================
  buildTable() {
    this.root.innerHTML = '';
    this.root.appendChild(el('div', { id: 'viewas-banner', class: 'banner hidden' }));
    this.root.appendChild(el('div', { id: 'break-banner', class: 'banner warn hidden' }));
    if (App.state.isHost) this.buildToolbar();
    this.buildSidePanel();
    this.buildBottomBar();
    this.root.appendChild(el('div', { id: 'toasts' }));
    this.root.appendChild(el('div', { id: 'sound-indicator' }));
    this.root.appendChild(el('div', { id: 'reactions-layer' }));
    if (App.state.isHost) { this.refreshScenes(); this.refreshTokensLib(); this.refreshHandouts(); this.refreshAudioPanel(); this.refreshDicePanel(); this.refreshChecklist(); this.refreshUndoButtons(); }
    this.refreshPlayers();
    this.refreshClock();
  }

  // ---------- barra de ferramentas (mestre) ----------
  buildToolbar() {
    const bar = el('div', { id: 'toolbar', class: 'toolbar dock' });
    const btn = (id, label, title, onclick, cls = '') => el('button', { id: `tool-${id}`, class: `tbtn ${cls}`, title, 'data-tip': title.replace(/\s*\(.*$/, ''), 'aria-label': title, onclick }, label);
    const setTool = (t) => {
      App.input.tool = t;
      bar.querySelectorAll('.tbtn').forEach(b => b.classList.remove('active'));
      const map = { select: 'select', pan: 'pan', ruler: 'ruler', 'tpl-circle': 'tpl', 'tpl-cone': 'tpl', 'tpl-square': 'tpl', wall: 'wall', fog: 'fog', note: 'note' };
      const b = bar.querySelector(`#tool-${map[t] || t}`) || bar.querySelector(`#tool-${t}`);
      if (b) b.classList.add('active');
      this.refreshSubtools();
    };
    this._setTool = setTool;

    bar.append(
      btn('undo', '↶', 'Desfazer (Ctrl+Z)', () => App.undo.undo()),
      btn('redo', '↷', 'Refazer (Ctrl+Shift+Z)', () => App.undo.redo()),
      el('span', { class: 'tsep' }),
      btn('select', '⬚', 'Selecionar / mover (arrasta tokens, clica portas)', () => setTool('select'), 'active'),
      btn('pan', '✥', 'Mover mapa (ou botão do meio / espaço + arrastar)', () => setTool('pan')),
      btn('ruler', '📏', 'Régua (G alterna vértice/centro)', () => setTool('ruler')),
      btn('tpl', '◎', 'Gabaritos de área', () => setTool('tpl-circle')),
      btn('wall', '⌐', 'Paredes, portas, janelas e arcos', () => setTool('wall')),
      btn('fog', '🌫', 'Pincel de névoa', () => setTool('fog')),
      btn('note', '✎', 'Anotações do mestre', () => setTool('note')),
      btn('token', '◉', 'Novo token (cria no centro da tela)', () => this.tokenDialog(null, App.render.screenToMap(innerWidth / 2, innerHeight / 2))),
      el('span', { class: 'tsep' }),
      btn('lock', '🔒', 'Travar/destravar seleção (L)', () => { App.tokens.selectedTokens().forEach(t => App.undo.toggleLockToken(t.id)); }),
      btn('viewas', '👁', 'Ver como… (V)', () => this.cycleViewAs()),
    );
    const sub = el('div', { id: 'subtools', class: 'subtools hidden' });
    this.root.appendChild(bar);
    this.root.appendChild(sub);
    this._sub = sub;
    setTool('select');
  }

  refreshSubtools() {
    const sub = this._sub; if (!sub) return;
    sub.innerHTML = '';
    sub.classList.add('hidden');
    const t = App.input.tool;
    const chip = (label, opts, cur, cb) => {
      const wrap = el('div', { class: 'chiprow' }, el('span', { class: 'chiplabel' }, label));
      for (const [v, txt] of opts) {
        wrap.appendChild(el('button', { class: `chip ${cur === v ? 'on' : ''}`, onclick: () => { cb(v); this.refreshSubtools(); } }, txt));
      }
      return wrap;
    };
    if (t.startsWith('tpl')) {
      sub.classList.remove('hidden');
      sub.append(
        chip('Forma', [['tpl-circle', 'Círculo'], ['tpl-cone', 'Cone'], ['tpl-square', 'Cubo']], t, (v) => this._setTool(v)),
        el('p', { class: 'hint' }, 'Clique na origem e arraste. G alterna encaixe no vértice/centro. Fixe na lista de gabaritos.'),
      );
    } else if (t === 'wall') {
      sub.classList.remove('hidden');
      sub.append(
        chip('Tipo', [['wall', 'Parede'], ['door', 'Porta'], ['secret', 'Secreta'], ['window', 'Janela'], ['invisible', 'Invisível']], App.input.sub.wallKind, (v) => App.input.sub.wallKind = v),
        chip('Desenho', [['line', 'Linha'], ['poly', 'Poli-linha'], ['rect', 'Retângulo'], ['arc', 'Arco']], App.input.sub.wallMode, (v) => App.input.sub.wallMode = v),
        chip('Encaixe', [['free', 'Livre'], ['grid', 'Grade'], ['griddiag', 'Grade+diag']], App.walls.snapMode, (v) => App.walls.snapMode = v),
        chip('Ângulo', [['0', 'Livre'], ['15', '15°'], ['45', '45°']], String(App.walls.angleLock), (v) => App.walls.angleLock = +v),
        chip('Ímã', [['on', 'Ímã ✔'], ['off', 'Ímã ✖']], App.walls.magnet ? 'on' : 'off', (v) => App.walls.magnet = v === 'on'),
        el('p', { class: 'hint' }, 'Clique para pontos; Esc cancela; Enter/duplo clique fecha a poli-linha. Shift alterna o encaixe.'),
      );
    } else if (t === 'fog') {
      sub.classList.remove('hidden');
      const sc = App.state.scene();
      sub.append(
        chip('Ferramenta', [['brush', 'Pincel'], ['cells', 'Células'], ['rect', 'Retângulo'], ['poly', 'Polígono']], App.input.sub.fogShape, (v) => App.input.sub.fogShape = v),
        chip('Encaixe', [['1', 'Na grade'], ['0', 'Livre']], App.input.sub.fogSnap ? '1' : '0', (v) => App.input.sub.fogSnap = v === '1'),
        chip('Ação', [['reveal', 'Revelar'], ['cover', 'Cobrir']], App.input.sub.fogReveal ? 'reveal' : 'cover', (v) => App.input.sub.fogReveal = v === 'reveal'),
        chip('Pincel', [['1', '1 cel.'], ['2', '2'], ['3', '3'], ['5', '5']], String(App.input.sub.brushCells), (v) => App.input.sub.brushCells = +v),
        chip('Modo', [['manual', 'Manual'], ['auto', 'Automático'], ['mixed', 'Misto']], sc.fog.mode, (v) => { sc.fog.mode = v; App.state.markDirty(); App.fog.invalidate(true); }),
        chip('Escopo', [['shared', 'Compartilhada'], ['individual', 'Individual']], sc.fog.scope, (v) => { sc.fog.scope = v; App.state.markDirty(); App.fog.invalidate(true); }),
        chip('Bordas', [['1', 'Suaves'], ['0', 'Duras']], sc.fog.soft === false ? '0' : '1', (v) => { sc.fog.soft = v === '1'; App.state.markDirty(); App.fog.invalidate(true); }),
        el('div', { class: 'row' },
          el('button', { class: 'btn small', onclick: () => { const op = App.fog.revealAll(); App.undo.pushFog(op); } }, 'Revelar tudo'),
          el('button', { class: 'btn small', onclick: () => { const op = App.fog.coverAll(); App.undo.pushFog(op); } }, 'Cobrir tudo'),
          el('button', { class: 'btn small warn', onclick: async () => {
            if (!(await this.confirm('Limpar a memória de exploração desta cena (todos)?'))) return;
            const s = App.state.scene();
            const before = deepClone(s.fog.explored || {});
            App.fog.clearExplored();
            App.undo.push({
              label: 'limpar exploração',
              undo: () => { const s2 = App.state.scene(); s2.fog.explored = deepClone(before); App.fog.explored.clear(); App.fog.invalidate(true); App.state.markDirty(); },
              redo: () => App.fog.clearExplored(),
            });
          } }, 'Limpar exploração'),
        ),
      );
    } else if (t === 'note') {
      sub.classList.remove('hidden');
      sub.append(
        chip('Tipo', [['path', 'Desenho'], ['text', 'Texto']], App.input.sub.noteMode || 'path', (v) => App.input.sub.noteMode = v),
        el('button', { class: 'btn small warn', onclick: async () => { if (await this.confirm('Apagar todas as anotações do mestre nesta cena?')) { App.state.scene().notes = []; App.state.markDirty(); App.render.dirty(); } } }, 'Apagar anotações'),
      );
    }
  }
  refreshHint() { this.refreshSubtools(); }

  // ---------- painel lateral ----------
  buildSidePanel() {
    const isGm = App.state.isHost;
    const tabs = isGm
      ? [['scenes', '🗺', 'Cenas'], ['tokens', '◉', 'Tokens'], ['handouts', '📜', 'Handouts'], ['audio', '🎵', 'Áudio'], ['dice', '🎲', 'Dados'], ['tpl', '◎', 'Gabaritos'], ['conn', '📶', 'Conexão']]
      : [['dice', '🎲', 'Dados'], ['tpl', '◎', 'Gabaritos'], ['audio', '🎵', 'Áudio'], ['notes', '📝', 'Notas']];
    let saved = null, savedTab = null;
    try { saved = localStorage.getItem('vtt-panel'); savedTab = localStorage.getItem('vtt-panel-tab'); } catch (e) {}
    const first = tabs.find(t => t[0] === savedTab) || tabs[0];
    const body = el('div', { class: 'sp-body tab-' + first[0] },
      el('div', { class: 'sp-title', id: 'sp-title' }, first[2]),
      el('div', { class: 'tabpane', id: 'pane-scenes' }),
      el('div', { class: 'tabpane', id: 'pane-tokens' }),
      el('div', { class: 'tabpane', id: 'pane-handouts' }),
      el('div', { class: 'tabpane', id: 'pane-audio' }),
      el('div', { class: 'tabpane', id: 'pane-dice' }),
      el('div', { class: 'tabpane', id: 'pane-conn' }),
      el('div', { class: 'tabpane', id: 'pane-notes' }),
      el('div', { class: 'tabpane', id: 'pane-tpl' }),
    );
    const panel = el('div', { id: 'sidepanel', class: (isGm ? '' : 'player') + (saved === 'open' ? '' : ' collapsed') });
    const setCollapsed = (c) => { panel.classList.toggle('collapsed', c); try { localStorage.setItem('vtt-panel', c ? 'closed' : 'open'); } catch (e) {} };
    const select = (id, label) => {
      rail.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === id));
      body.className = `sp-body tab-${id}`; body.querySelector('#sp-title').textContent = label;
      try { localStorage.setItem('vtt-panel-tab', id); } catch (e) {}
      this._onTab(id);
    };
    const rail = el('div', { class: 'sp-head' },
      el('button', { class: 'sp-toggle', title: 'Recolher / expandir o painel', 'data-tip': 'Painel', onclick: () => setCollapsed(!panel.classList.contains('collapsed')) }, '☰'),
      ...tabs.map(([id, icon, label]) => el('button', {
        class: `tab ${id === first[0] ? 'on' : ''}`, 'data-tab': id, title: label, 'data-tip': label,
        onclick: () => { // clicar numa aba recolhida abre; clicar na aba ativa de um painel aberto recolhe
          if (panel.classList.contains('collapsed')) { setCollapsed(false); select(id, label); }
          else if (body.classList.contains('tab-' + id)) setCollapsed(true);
          else select(id, label);
        } }, icon)));
    panel.append(body, rail);
    this.root.appendChild(panel);
    this._onTab(first[0]);
  }
  _onTab(id) {
    if (id === 'scenes') this.refreshScenes();
    else if (id === 'tokens') this.refreshTokensLib();
    else if (id === 'handouts') this.refreshHandouts();
    else if (id === 'audio') this.refreshAudioPanel();
    else if (id === 'dice') this.refreshDicePanel();
    else if (id === 'conn') this.refreshChecklist();
    else if (id === 'notes') this.refreshNotes();
    else if (id === 'tpl') this.refreshTemplateList();
  }

  // ================= aba Cenas =================
  refreshScenes() {
    const pane = $('#pane-scenes'); if (!pane || !App.state.isHost) return;
    pane.innerHTML = '';
    const camp = App.state.campaign;
    const list = el('div', { class: 'scene-list' });
    camp.scenes.forEach((sc, i) => {
      const row = el('div', { class: `scene-row ${sc.id === camp.activeSceneId ? 'active' : ''}`, draggable: true, 'data-id': sc.id },
        el('button', { class: 'sc-name', title: sc.name, onclick: () => { camp.activeSceneId = sc.id; App.state.markDirty(); App.fog.resetMasks(); App.state.hostActivateScene(sc.id); this.refreshScenes(); } }, (i + 1) + '. ' + sc.name),
        el('span', { class: 'sc-flags' },
          sc.mapAsset ? '🗺' : '', sc.walls.length ? `⌐${sc.walls.length}` : ''),
        el('button', { class: 'ibtn', title: 'Preparar (pré-carregar para os jogadores)', onclick: () => { App.state.hostPrepareScene(sc.id); this.toast(`Cena "${sc.name}" sendo enviada em segundo plano.`, 'ok'); } }, '⤓'),
        el('button', { class: 'ibtn', title: 'Renomear', onclick: async () => { const n = await this.promptText('Renomear cena', sc.name); if (n) { sc.name = n; App.state.markDirty(); this.refreshScenes(); } } }, '✎'),
        el('button', { class: 'ibtn', title: 'Duplicar', onclick: () => { const c = structuredClone(sc); c.id = 'scene-' + Date.now().toString(36); c.name = sc.name + ' (cópia)'; camp.scenes.push(c); App.state.markDirty(); this.refreshScenes(); } }, '⧉'),
        el('button', { class: 'ibtn warn', title: 'Excluir', onclick: async () => { if (camp.scenes.length <= 1) { this.toast('Precisa de ao menos uma cena.', 'warn'); return; } if (await this.confirm(`Excluir a cena "${sc.name}"?`)) { camp.scenes = camp.scenes.filter(s => s.id !== sc.id); if (camp.activeSceneId === sc.id) App.state.hostActivateScene(camp.scenes[0].id); App.state.markDirty(); this.refreshScenes(); } } }, '🗑'),
      );
      row.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', 'scene:' + sc.id));
      row.addEventListener('dragover', (e) => e.preventDefault());
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const data = e.dataTransfer.getData('text/plain');
        if (data.startsWith('scene:')) {
          const from = camp.scenes.findIndex(s => s.id === data.slice(6));
          const to = camp.scenes.findIndex(s => s.id === sc.id);
          if (from >= 0 && to >= 0 && from !== to) { camp.scenes.splice(to, 0, camp.scenes.splice(from, 1)[0]); App.state.markDirty(); this.refreshScenes(); }
        }
      });
      list.appendChild(row);
    });
    const sc = App.state.scene();
    pane.append(
      el('div', { class: 'row' },
        el('button', { class: 'btn', onclick: async () => { const n = await this.promptText('Nome da nova cena', 'Nova cena'); if (n) { const s = (await import('./state.js')).newScene(n); camp.scenes.push(s); App.state.markDirty(); this.refreshScenes(); } } }, '+ Cena'),
        el('button', { class: 'btn', onclick: () => this.mapDialog() }, 'Mapa…'),
        el('button', { class: 'btn', onclick: () => this.gridDialog() }, 'Grade…'),
      ),
      list,
      el('h4', {}, 'Marcadores de câmera'),
      el('div', { id: 'markers' }),
      el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: async () => { const n = await this.promptText('Nome do marcador', 'Taverna'); if (n && sc.markers.length < 20) { sc.markers.push({ id: 'mk' + Date.now(), name: n, x: App.render.cam.x, y: App.render.cam.y, zoom: App.render.cam.zoom }); App.state.markDirty(); this.refreshScenes(); } } }, '+ Marcador (posição atual)'),
        el('button', { class: 'btn small', onclick: () => App.state.broadcast({ k: 'camera.pull', x: App.render.cam.x, y: App.render.cam.y, zoom: App.render.cam.zoom }) }, 'Puxar todos para cá'),
      ),
      el('p', { class: 'hint' }, 'Atalhos Alt+1…Alt+9 para os marcadores.'),
    );
    const mk = $('#markers');
    sc.markers.forEach((m, i) => {
      mk.appendChild(el('div', { class: 'row marker' },
        el('span', { class: 'grow' }, `${i < 9 ? 'Alt+' + (i + 1) + '  ' : ''}${m.name}`),
        el('button', { class: 'ibtn', title: 'Ir', onclick: () => App.render.panTo(m.x, m.y, m.zoom) }, '➤'),
        el('button', { class: 'ibtn', title: 'Puxar todos', onclick: () => App.state.broadcast({ k: 'camera.pull', x: m.x, y: m.y, zoom: m.zoom }) }, '⇥'),
        el('button', { class: 'ibtn warn', onclick: () => { sc.markers = sc.markers.filter(x => x.id !== m.id); App.state.markDirty(); this.refreshScenes(); } }, '🗑'),
      ));
    });
  }

  mapDialog() {
    const sc = App.state.scene();
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'inp' });
    const status = el('p', { class: 'hint' }, `Mapa atual: ${sc.mapAsset ? 'definido' : 'nenhum'} — ${sc.mapW}×${sc.mapH}px`);
    file.addEventListener('change', async () => {
      const f = file.files[0]; if (!f) return;
      status.textContent = 'Processando…';
      const { resizeImageBlob } = await import('./util.js');
      const img = await resizeImageBlob(f, 4096, 'image/webp', 0.9);
      const rec = await App.storage.putAsset(img.blob, 'image', { name: f.name });
      sc.mapAsset = rec.hash; sc.mapW = img.w; sc.mapH = img.h;
      if (!sc.grid.size) sc.grid.size = Math.round(img.w / 30);
      App.state.markDirty();
      App.fog.resetMasks();
      App.state.hostPrepareScene(sc.id);
      App.render.fitMap();
      status.textContent = `Mapa: ${img.w}×${img.h}px (reduzido p/ celulares: automático)`;
      this.refreshScenes();
    });
    const remove = el('button', { class: 'btn warn', onclick: async () => { if (await this.confirm('Remover o mapa da cena?')) { sc.mapAsset = null; sc.mapW = sc.mapH = 0; App.fog.resetMasks(); App.state.markDirty(); App.state.hostPrepareScene(sc.id); App.render.dirty(); ov.remove(); } } }, 'Remover mapa'); // avisa os jogadores (antes só o mestre via a mudança)
    const ov = this.modal('Mapa da cena', el('div', { class: 'col' },
      el('p', { class: 'hint' }, 'PNG, JPG ou WebP. Acima de 4096 px é redimensionado automaticamente.'),
      file, status, remove));
  }

  // ---------- alinhar a grade ----------
  showGridAlignBar() {
    this.hideGridAlignBar();
    const bar = el('div', { class: 'align-bar', id: 'align-bar' },
      el('b', {}, 'Alinhar grade'),
      el('span', { class: 'align-info', id: 'align-info' }),
      el('span', { class: 'hint' }, 'Arraste para mover · Alt+roda ou + / − muda a célula · setas ajustam 1 px (Shift: 10)'),
      el('button', { class: 'btn', onclick: () => this.detectGridFromMap() }, 'Detectar'),
      el('button', { class: 'btn', onclick: () => { App.input.endGridAlign(); this.startGridCalibrate(); } }, '2 pontos'),
      el('button', { class: 'btn primary', onclick: () => App.input.endGridAlign() }, 'Concluir'));
    document.body.appendChild(bar);
    this.updateGridAlignBar();
  }
  hideGridAlignBar() { document.getElementById('align-bar')?.remove(); }
  updateGridAlignBar() {
    const i = document.getElementById('align-info'); if (!i) return;
    const g = App.state.scene().grid;
    i.textContent = `${g.size.toFixed(1)} px · deslocamento ${gridNormOff(g.offX, g.size).toFixed(0)}, ${gridNormOff(g.offY, g.size).toFixed(0)}`;
  }
  startGridCalibrate() {
    App.input._calibrate = { pts: [], n: null };
    this.promptText('Quantas células há entre os dois pontos?', '10').then(n => { if (App.input._calibrate) App.input._calibrate.n = parseFloat(n) || 10; });
  }
  async detectGridFromMap() { // procura a repetição das linhas no mapa e entra no modo de alinhar para o ajuste fino
    const sc = App.state.scene();
    if (!sc.mapAsset) { this.toast('Envie o mapa da cena primeiro.', 'warn'); return; }
    this.toast('Procurando a grade no mapa…', 'info');
    const img = await App.assets.getImage(sc.mapAsset);
    if (!img || !img.naturalWidth) { this.toast('Não consegui ler o mapa.', 'warn'); return; }
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0, w, h);
    const px = cx.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) gray[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
    const r = detectGrid(w, h, gray, { minSize: Math.max(10, 24 * k), maxSize: 400 * k });
    if (!r || r.confidence < 0.3) { this.toast('Não achei uma grade nítida neste mapa. Alinhe à mão (arraste) ou calibre com 2 pontos.', 'warn'); App.input.startGridAlign(); return; }
    const mapK = (sc.mapW || img.naturalWidth) / img.naturalWidth / k; // pixels analisados → pixels do mapa da cena
    const size = Math.round(r.size * mapK * 10) / 10;
    Object.assign(sc.grid, { size, offX: gridNormOff(r.offX * mapK, size), offY: gridNormOff(r.offY * mapK, size) });
    App.input._gridChanged();
    this.toast(`Grade detectada: ${size} px (confiança ${Math.round(r.confidence * 100)}%). Ajuste fino se precisar.`, 'ok');
    App.input.startGridAlign();
  }

  gridDialog() {
    const sc = App.state.scene(); const g = sc.grid;
    const num = (label, val, cb, step = 1) => {
      const i = el('input', { class: 'inp', type: 'number', value: val, step });
      i.addEventListener('input', () => { cb(parseFloat(i.value) || 0); App.state.markDirty(); App.render.dirty(); });
      return el('label', { class: 'gridrow' }, el('span', {}, label), i);
    };
    const unit = el('input', { class: 'inp', value: g.unit });
    unit.addEventListener('input', () => { g.unit = unit.value; App.state.markDirty(); });
    const cal = el('button', { class: 'btn', onclick: () => {
      this.toast('Clique em dois pontos distantes (cruzamento de grade) para calibrar.', 'info', 4000);
      ov.remove(); this.startGridCalibrate();
    } }, 'Calibrar (2 pontos)');
    const alignBtn = el('button', { class: 'btn primary', onclick: () => { ov.remove(); App.input.startGridAlign(); } }, 'Alinhar no mapa (arrastar)');
    const detectBtn = el('button', { class: 'btn', onclick: () => { ov.remove(); this.detectGridFromMap(); } }, 'Detectar automaticamente');
    const ov = this.modal('Grade', el('div', { class: 'col' },
      num('Tamanho da célula (px)', g.size, v => { g.size = Math.max(8, v); App.state.markDirty(); App.state.broadcastGrid(); App.render.dirty(); }, 5),
      num('Deslocamento X (px)', g.offX, v => { g.offX = v; App.state.markDirty(); App.state.broadcastGrid(); App.render.dirty(); }),
      num('Deslocamento Y (px)', g.offY, v => { g.offY = v; App.state.markDirty(); App.state.broadcastGrid(); App.render.dirty(); }),
      el('label', { class: 'gridrow' }, el('span', {}, 'Unidade'), unit),
      num('Escala (unidades por célula)', g.scale, v => { g.scale = v || 1; App.state.markDirty(); App.state.broadcastGrid(); App.render.dirty(); }, 0.5),
      el('div', { class: 'row' }, alignBtn, detectBtn),
      cal,
      el('p', { class: 'hint' }, 'Padrão: 1 célula = 1,5 m. A calibragem mede dois pontos e ajusta o tamanho da célula.'),
    ));
  }

  // ================= aba Tokens (biblioteca) =================
  refreshTokensLib() {
    const pane = $('#pane-tokens'); if (!pane || !App.state.isHost) return;
    pane.innerHTML = '';
    const lib = App.state.campaign.tokenLib;
    const search = el('input', { class: 'inp', placeholder: 'Buscar por nome…', value: App.tokens.libFilter });
    search.addEventListener('input', () => { App.tokens.libFilter = search.value; this._refocusSearch = true; this.refreshTokensLib(); });
    const folderSel = el('select', { class: 'inp' }, el('option', { value: '' }, 'Todas as pastas'));
    lib.folders.forEach(f => folderSel.appendChild(el('option', { value: f.id, selected: App.tokens.libFolder === f.id ? true : null }, f.name)));
    folderSel.addEventListener('change', () => { App.tokens.libFolder = folderSel.value || null; this.refreshTokensLib(); });
    const grid = el('div', { class: 'token-grid' });
    for (const item of App.tokens.libSearch(search.value)) {
      const card = el('div', { class: 'token-card', draggable: true, title: item.name + ' — arraste para o mapa' },
        item.img ? el('img', { src: '', alt: '' }) : el('div', { class: 'tok-placeholder' }, item.name[0] || '?'),
        el('span', { class: 'tok-name' }, item.name));
      if (item.img) App.assets.getUrl(item.img).then(u => { if (u) card.querySelector('img').src = u; });
      card.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', 'lib:' + item.id));
      card.addEventListener('click', () => { this.toast('Arraste o token da biblioteca até o mapa para criar uma cópia.', 'info'); });
      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.ctx(e.clientX, e.clientY,
          [['Editar', async () => { const n = await this.promptText('Nome', item.name); if (n) { item.name = n; App.state.markDirty(); this.refreshTokensLib(); } }],
           ['Mover para pasta…', () => this.moveLibItem(item, e.clientX + 120, e.clientY)],
           ['Excluir', async () => { if (await this.confirm(`Excluir "${item.name}" da biblioteca?`)) { App.tokens.libDeleteItem(item.id); this.refreshTokensLib(); } }]]);
      });
      grid.appendChild(card);
    }
    pane.append(
      el('div', { class: 'row' }, search, folderSel),
      el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: async () => { const n = await this.promptText('Nome da pasta', 'Monstros'); if (n) { App.tokens.libAddFolder(n); this.refreshTokensLib(); } } }, '+ Pasta'),
        el('button', { class: 'btn small', onclick: async () => { const f = folderSel.value; if (f) { const fo = lib.folders.find(x => x.id === f); if (await this.confirm(`Excluir a pasta "${fo.name}"?`)) { App.tokens.libDeleteFolder(f); this.refreshTokensLib(); } } } }, 'Excluir pasta'),
      ),
      el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: () => this.tokenDialog(null) }, '+ Token na biblioteca'),
      ),
      el('p', { class: 'hint' }, 'Arraste um card para o mapa (cópia com numeração automática) ou entre pastas aqui.'),
      grid,
    );
    // drop de pasta em card
    grid.querySelectorAll('.token-card').forEach(c => {
      c.addEventListener('dragover', (e) => e.preventDefault());
    });
    if (this._refocusSearch) { // a lista é redesenhada a cada tecla: devolve o foco ao campo de busca
      this._refocusSearch = false;
      search.focus(); search.setSelectionRange(search.value.length, search.value.length);
    }
  }
  moveLibItem(item, x = 120, y = 120) {
    const lib = App.state.campaign.tokenLib;
    const menu = lib.folders.map(f => [f.name, () => { item.folderId = f.id; App.state.markDirty(); this.refreshTokensLib(); }]);
    menu.push(['(sem pasta)', () => { item.folderId = null; App.state.markDirty(); this.refreshTokensLib(); }]);
    this.ctx(x, y, menu);
  }

  // ================= diálogo de token =================
  async tokenDialog(token, atPos = null, isLib = false) {
    const t = token ? deepClone(token) : { name: 'Novo token', nameVisible: true, img: null, size: 1, owners: [], visibility: 'visible', vision: 0, conditions: [], rotation: 0, arrow: false, auras: [], sounds: [], type: 'normal', locked: false };
    const players = App.state.campaign.players;
    const body = el('div', { class: 'col' });
    const nameInp = el('input', { class: 'inp', value: t.name });
    const sizeInp = el('select', { class: 'inp' }, ['0.5', '1', '2', '3'].map(s => el('option', { value: s, selected: String(t.size) === s ? true : null }, `${s}×${s}`)));
    const visSel = el('select', { class: 'inp' },
      el('option', { value: 'visible', selected: t.visibility === 'visible' }, 'Visível'),
      el('option', { value: 'hidden', selected: t.visibility === 'hidden' }, 'Oculto (só mestre)'),
      el('option', { value: 'los', selected: t.visibility === 'los' }, 'Revelado por linha de visão'));
    const visionInp = el('input', { class: 'inp', type: 'number', value: t.vision || 0, min: 0, step: 1 });
    const dimInp = el('input', { class: 'inp', type: 'number', value: t.visionDim || 0, min: 0, step: 1 });
    const nameVis = el('input', { type: 'checkbox', checked: t.nameVisible !== false ? true : null });
    const arrow = el('input', { type: 'checkbox', checked: t.arrow ? true : null });
    const rot = el('input', { class: 'inp', type: 'number', value: t.rotation || 0, step: 15 });
    const typeSel = el('select', { class: 'inp' },
      el('option', { value: 'normal', selected: t.type !== 'source' }, 'Token comum'),
      el('option', { value: 'source', selected: t.type === 'source' }, 'Fonte de som (só mestre)'));
    const ownerBoxes = players.map(p => {
      const c = el('input', { type: 'checkbox', checked: (t.owners || []).includes(p.id) ? true : null });
      c.addEventListener('change', () => { const s = new Set(t.owners || []); c.checked ? s.add(p.id) : s.delete(p.id); t.owners = [...s]; });
      return el('label', { class: 'chk' }, c, ' ' + p.name);
    });
    const imgFile = el('input', { type: 'file', accept: 'image/*', class: 'inp' });
    let imgHash = t.img;
    const imgPrev = el('div', { class: 'img-prev' }, imgHash ? el('img', { src: await App.assets.getUrl(imgHash) }) : el('span', { class: 'hint' }, 'Sem imagem'));
    imgFile.addEventListener('change', async () => {
      const f = imgFile.files[0]; if (!f) return;
      const { resizeImageBlob } = await import('./util.js');
      const img = await resizeImageBlob(f, 512, 'image/webp', 0.85);
      const rec = await App.storage.putAsset(img.blob, 'image', { name: f.name });
      imgHash = rec.hash;
      imgPrev.innerHTML = ''; imgPrev.appendChild(el('img', { src: await App.assets.getUrl(imgHash) }));
    });
    // condições
    const condRow = el('div', { class: 'chiprow' });
    const drawConds = () => {
      condRow.innerHTML = '';
      for (const c of CONDITIONS) {
        const on = (t.conditions || []).some(x => x.icon === c.icon);
        condRow.appendChild(el('button', { class: `chip ${on ? 'on' : ''}`, onclick: () => { t.conditions = t.conditions || []; on ? t.conditions = t.conditions.filter(x => x.icon !== c.icon) : t.conditions.push({ ...c }); drawConds(); } }, `${c.icon} ${c.label}`));
      }
    };
    drawConds();
    // auras
    const auraList = el('div', { class: 'col' });
    const drawAuras = () => {
      auraList.innerHTML = '';
      t.auras = t.auras || [];
      t.auras.slice(0, 2).forEach((a, i) => {
        const r = el('input', { class: 'inp tiny', type: 'number', value: a.radius, min: 0.5, step: 0.5, title: 'raio em células' });
        r.addEventListener('input', () => a.radius = parseFloat(r.value) || 1);
        const col = el('input', { type: 'color', value: a.color || '#f1c40f' });
        col.addEventListener('input', () => a.color = col.value);
        const op = el('input', { class: 'inp tiny', type: 'number', value: Math.round((a.opacity ?? 0.25) * 100), min: 5, max: 100, step: 5, title: 'opacidade %' });
        op.addEventListener('input', () => a.opacity = (parseFloat(op.value) || 25) / 100);
        const view = el('select', { class: 'inp tiny' },
          el('option', { value: 'all', selected: a.view === 'all' }, 'Todos'),
          el('option', { value: 'owner', selected: a.view === 'owner' }, 'Dono+mestre'),
          el('option', { value: 'gm', selected: a.view === 'gm' }, 'Só mestre'));
        view.addEventListener('change', () => a.view = view.value);
        const cut = el('input', { type: 'checkbox', checked: a.cutWalls ? true : null, title: 'cortar por paredes' });
        cut.addEventListener('change', () => a.cutWalls = cut.checked);
        auraList.appendChild(el('div', { class: 'row wrap' },
          el('span', { class: 'hint' }, `Aura ${i + 1}`), r, col, op, view,
          el('label', { class: 'chk', title: 'Cortar por paredes' }, cut, ' ⌐'),
          el('button', { class: 'ibtn warn', onclick: () => { t.auras = t.auras.filter(x => x !== a); drawAuras(); } }, '🗑')));
      });
      if (t.auras.length < 2) auraList.appendChild(el('button', { class: 'btn small', onclick: () => { t.auras.push({ radius: 2, color: '#f1c40f', opacity: 0.25, view: 'all', cutWalls: false }); drawAuras(); } }, '+ Aura'));
    };
    drawAuras();
    // sons
    const sndList = el('div', { class: 'col' });
    const drawSounds = () => {
      sndList.innerHTML = '';
      t.sounds = t.sounds || [];
      t.sounds.slice(0, 4).forEach((s, i) => {
        const f = el('button', { class: 'btn tiny', onclick: async () => {
          const inp = el('input', { type: 'file', accept: 'audio/*' });
          inp.addEventListener('change', async () => {
            const file = inp.files[0]; if (!file) return;
            if (file.size > 2 * 1024 * 1024) { this.toast('Sons de token: máximo de 2 MB.', 'warn'); return; }
            try { const ctx = await App.audio.ensureCtx(); await ctx.decodeAudioData(await file.arrayBuffer()); } // confere se o navegador decodifica
            catch (e) { this.toast('Não consegui ler este áudio (use MP3, OGG ou WAV).', 'warn'); return; }
            const rec = await App.storage.putAsset(file, 'audio', { name: file.name });
            s.hash = rec.hash;
            drawSounds();
          });
          inp.click();
        } }, s.hash ? 'Trocar' : 'Arquivo…');
        const nm = el('input', { class: 'inp tiny', value: s.name || '', placeholder: `Som ${i + 1}` });
        nm.addEventListener('input', () => s.name = nm.value);
        const vol = el('input', { class: 'inp tiny', type: 'number', value: Math.round((s.volume ?? 1) * 100), min: 10, max: 100, step: 10 });
        vol.addEventListener('input', () => s.volume = (parseFloat(vol.value) || 100) / 100);
        const range = el('input', { class: 'inp tiny', type: 'number', value: s.range ?? 12, min: 1, step: 1, title: 'alcance em células' });
        range.addEventListener('input', () => s.range = parseFloat(range.value) || 12);
        const loop = el('input', { type: 'checkbox', checked: s.loop ? true : null });
        loop.addEventListener('change', () => s.loop = loop.checked);
        const spatial = el('input', { type: 'checkbox', checked: s.spatial !== false ? true : null });
        spatial.addEventListener('change', () => s.spatial = spatial.checked);
        const walls = el('input', { type: 'checkbox', checked: s.throughWalls ? true : null });
        walls.addEventListener('change', () => s.throughWalls = walls.checked);
        sndList.appendChild(el('div', { class: 'col' },
          el('div', { class: 'row wrap' }, el('span', { class: 'hint' }, `Som ${i + 1}`), nm, f,
            el('button', { class: 'ibtn warn', onclick: () => { t.sounds = t.sounds.filter(x => x !== s); drawSounds(); } }, '🗑')),
          el('div', { class: 'row wrap' },
            el('label', { class: 'chk' }, vol, ' vol%'), el('label', { class: 'chk' }, range, ' alc'),
            el('label', { class: 'chk' }, loop, ' loop'), el('label', { class: 'chk' }, spatial, ' espacial'), el('label', { class: 'chk' }, walls, ' atravessa paredes'))));
      });
      if (t.sounds.length < 4) sndList.appendChild(el('button', { class: 'btn small', onclick: () => { t.sounds.push({ name: '', hash: null, volume: 1, range: 12, loop: false, spatial: true, throughWalls: false }); drawSounds(); } }, '+ Som'));
    };
    drawSounds();

    // barras do token (monstros/NPCs — só o mestre vê; sem limite de 4)
    const tbarList = el('div', { class: 'col' });
    const drawTBars = () => {
      tbarList.innerHTML = '';
      t.bars = t.bars || [];
      t.bars.forEach((b) => {
        const nm = el('input', { class: 'inp tiny w80', value: b.title });
        nm.addEventListener('change', () => { b.title = nm.value.slice(0, 16); });
        const col = el('input', { type: 'color', value: b.color || '#e74c3c' });
        col.addEventListener('change', () => { b.color = col.value; });
        const cur = el('input', { class: 'inp tiny w60', type: 'number', value: b.current });
        cur.addEventListener('change', () => { b.current = Math.round(+cur.value || 0); if (b.current > b.max && !b.allowOver) b.current = b.max; });
        const mx = el('input', { class: 'inp tiny w60', type: 'number', value: b.max });
        mx.addEventListener('change', () => { b.max = Math.round(+mx.value) || 1; });
        const over = el('input', { type: 'checkbox', checked: b.allowOver ? true : null, title: 'Permitir passar do máximo' });
        over.addEventListener('change', () => { b.allowOver = over.checked; });
        tbarList.appendChild(el('div', { class: 'row wrap bar-edit' },
          nm, col, cur, el('span', {}, '/'), mx,
          el('label', { class: 'chk', title: 'Permitir passar do máximo' }, over, ' +'),
          el('button', { class: 'ibtn warn', onclick: () => { t.bars = t.bars.filter(x => x !== b); drawTBars(); } }, '🗑')));
      });
      tbarList.appendChild(el('button', { class: 'btn small', onclick: () => { t.bars.push({ id: uid('bar'), title: 'HP', color: '#e74c3c', current: 10, max: 10, allowOver: false }); drawTBars(); } }, '+ Barra (visível só para o mestre)'));
    };
    drawTBars();

    body.append(
      el('div', { class: 'row' },
        el('div', { class: 'col grow' },
          el('label', {}, 'Nome'), nameInp,
          el('label', { class: 'chk' }, nameVis, ' Nome visível a todos'),
          el('label', {}, 'Tamanho'), sizeInp,
          el('label', {}, 'Visibilidade'), visSel,
          el('label', {}, 'Visão com luz plena (células; 0 = não enxerga)'), visionInp,
          el('label', {}, 'Penumbra: alcance extra com luz fraca (células)'), dimInp,
          el('label', { class: 'chk' }, arrow, ' Setinha de direção'), rot ? el('div', { class: 'row' }, el('span', { class: 'hint' }, 'Rotação'), rot) : null,
          el('label', {}, 'Tipo'), typeSel,
        ),
        el('div', { class: 'col' }, el('label', {}, 'Imagem'), imgFile, imgPrev),
      ),
      el('h4', {}, 'Donos (jogadores que controlam)'),
      el('div', { class: 'row wrap' }, ownerBoxes.length ? ownerBoxes : el('span', { class: 'hint' }, 'Nenhum jogador conectado ainda.'),
        el('button', { class: 'btn tiny', onclick: () => { t.owners = []; ownerBoxes.forEach(b => b.querySelector('input').checked = false); } }, 'Limpar')),
      el('h4', {}, 'Condições'),
      condRow,
      el('h4', {}, 'Auras (até 2)'),
      auraList,
      el('h4', {}, 'Sons (até 4; atalhos 1-4 com o token selecionado)'),
      sndList,
      el('h4', {}, 'Barras (monstros/NPCs — só o mestre; sem limite de 4)'),
      tbarList,
    );
    const ov = this.modal(token ? `Token: ${t.name}` : 'Novo token', body, [
      el('button', { class: 'btn', onclick: () => ov.remove() }, 'Cancelar'),
      el('button', { class: 'btn primary', onclick: async () => {
        t.name = nameInp.value.trim() || 'Token';
        t.nameVisible = nameVis.checked; t.size = parseFloat(sizeInp.value) || 1;
        t.visibility = visSel.value; t.vision = parseFloat(visionInp.value) || 0; t.visionDim = Math.max(0, parseFloat(dimInp.value) || 0);
        t.arrow = arrow.checked; t.rotation = parseFloat(rot.value) || 0; t.type = typeSel.value;
        t.img = imgHash;
        if (token) Object.assign(token, t); // só ao salvar (Cancelar descarta as edições)
        ov.remove();
        if (isLib) { App.state.markDirty(); this.refreshTokensLib(); return; }
        if (token) { App.state.hostUpdateTokens([token]); }
        else if (atPos) {
          const { newToken } = await import('./tokens.js');
          App.state.hostAddToken(newToken(atPos.x, atPos.y, t)); // push + broadcast + invalida névoa
        } else {
          App.tokens.libAddItem({ name: t.name, img: t.img, size: t.size, vision: t.vision, visionDim: t.visionDim, folderId: App.tokens.libFolder, nameVisible: t.nameVisible, visibility: t.visibility, arrow: t.arrow, rotation: t.rotation, type: t.type, conditions: t.conditions, auras: t.auras, sounds: t.sounds, bars: t.bars });
        }
        this.refreshTokensLib();
      } }, 'Salvar'),
    ]);
  }

  // ================= menus de contexto =================
  ctx(x, y, items) {
    this.closeMenus();
    const m = el('div', { class: 'ctx-menu' },
      items.filter(Boolean).map(([label, cb, cls]) => el('button', { class: `ctx-item ${cls || ''}`, onclick: () => { this.closeMenus(); cb(); } }, label)));
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
    m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  }

  tokenMenu(tok, x, y) {
    const isGm = App.state.isHost;
    if (isGm) {
      this.ctx(x, y, [
        ['Editar', () => this.tokenDialog(tok)],
        ['Duplicar', () => App.tokens.duplicate([tok])],
        [tok.visibility === 'hidden' ? 'Mostrar' : 'Ocultar', () => { tok.visibility = tok.visibility === 'hidden' ? 'visible' : 'hidden'; App.state.hostUpdateTokens([tok]); }],
        [tok.locked ? 'Destravar' : 'Travar', () => App.undo.toggleLockToken(tok.id)],
        ['Adicionar condição…', () => this.condMenu(tok)],
        ['Auras…', () => this.tokenDialog(tok)],
        ['Sons…', () => this.tokenDialog(tok)],
        ['Na iniciativa', () => { App.initiative.gmAdd([tok.id]); this.toast('Adicionado à iniciativa.', 'ok'); }],
        ['Excluir', async () => { if (await this.confirm(`Excluir ${tok.name}?`)) { App.undo.push({ label: 'excluir', undo: () => { App.state.scene().tokens.push(tok); App.state.broadcastToken(tok); }, redo: () => App.state.hostDeleteTokens([tok.id]) }); App.state.hostDeleteTokens([tok.id]); } }, 'warn'],
      ]);
    } else {
      const mine = (tok.owners || []).includes(App.state.view.ownPlayerId);
      this.ctx(x, y, [
        mine ? ['Ouvir por aqui (sons)', () => App.net.send({ k: 'listener.set', tokenId: tok.id })] : null,
        mine ? ['Editar barras…', () => this.barsDialog()] : null,
        ['Rolar d20', () => App.dice.playerRoll('d20', 'public')],
      ]);
    }
  }
  condMenu(tok) {
    const items = CONDITIONS.map(c => [`${c.icon} ${c.label}`, () => { tok.conditions = tok.conditions || []; tok.conditions.push({ ...c }); App.state.hostUpdateTokens([tok]); }]);
    this.ctx(innerWidth / 2 - 100, 120, items);
  }
  wallMenu(w, x, y) {
    if (w.lockedEdit) { this.ctx(x, y, [['Destravar edição', () => { w.lockedEdit = false; App.state.markDirty(); }]]); return; }
    const kindItems = Object.entries(WALL_KINDS).map(([k, v]) => [v.label, () => { w.kind = k; App.state.hostUpdateWall(w); }]);
    this.ctx(x, y, [
      ['Tipo', () => this.ctx(x + 120, y, kindItems)],
      w.kind === 'door' || w.kind === 'secret' ? [w.state === 'open' ? 'Fechar' : 'Abrir', () => App.state.toggleDoor(w)] : null,
      (w.kind === 'door' || w.kind === 'secret') ? [w.state === 'locked' ? 'Destrancar' : 'Trancar', () => { w.state = w.state === 'locked' ? 'closed' : 'locked'; App.state.hostUpdateWall(w); }] : null,
      w.kind === 'secret' && !w.revealed ? ['Revelar porta secreta', () => { w.revealed = true; App.state.hostUpdateWall(w); }] : null,
      ['Isolamento sonoro…', () => this.ctx(x + 120, y, Object.entries(ISO_LEVELS).map(([k, v]) => [`${v.label} (${v.db} dB)`, () => { w.isolation = k; App.state.hostUpdateWall(w); }]))],
      ['Dividir no meio', () => { App.walls.splitWall(w); App.state.hostUpdateWall(w); }],
      ['Excluir', async () => { if (await this.confirm('Excluir segmento?')) { const before = App.state.scene().walls.slice(); App.state.hostDeleteWalls([w.id]); App.undo.pushWalls('excluir parede', before, App.state.scene().walls.slice()); } }, 'warn'],
    ]);
  }
  mapMenu(p, x, y) {
    if (!App.state.isHost) return;
    this.ctx(x, y, [
      ['Novo token aqui', () => this.tokenDialog(null, p)],
      ['Rolar d20 (mestre)', () => App.dice.gmRoll('d20', 'public')],
      ['Ping', () => { App.state.broadcast({ k: 'ping', x: p.x, y: p.y }); App.render.addPing(p.x, p.y); }],
    ]);
  }
  selectWall(w) { App.ui.toast(`Segmento selecionado: ${WALL_KINDS[w.kind].label}. Botão direito para editar.`, 'info', 1800); }
  deselectWall() {}

  // ================= aba Handouts =================
  refreshHandouts() {
    const pane = $('#pane-handouts'); if (!pane || !App.state.isHost) return;
    pane.innerHTML = '';
    const list = App.state.campaign.handouts || [];
    const grid = el('div', { class: 'token-grid' });
    for (const h of list) {
      const card = el('div', { class: 'token-card' },
        el('img', { src: '', alt: '' }), el('span', { class: 'tok-name' }, h.name));
      App.assets.getUrl(h.hash).then(u => { if (u) card.querySelector('img').src = u; });
      card.addEventListener('click', () => this.handoutShowDialog(h));
      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.ctx(e.clientX, e.clientY, [
          ['Mostrar para todos', () => App.handouts.gmShow(h, null)],
          ['Excluir', async () => { if (await this.confirm(`Excluir "${h.name}"?`)) { App.state.campaign.handouts = list.filter(x => x.id !== h.id); App.state.markDirty(); this.refreshHandouts(); } }],
        ]);
      });
      grid.appendChild(card);
    }
    pane.append(
      el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: () => {
          const inp = el('input', { type: 'file', accept: 'image/*', multiple: true });
          inp.addEventListener('change', async () => { for (const f of inp.files) await App.handouts.gmUpload(f); });
          inp.click();
        } }, '+ Imagem'),
        el('button', { class: 'btn small warn', onclick: () => App.handouts.gmClose() }, 'Encerrar handout'),
      ),
      el('p', { class: 'hint' }, 'A imagem só é enviada no momento de mostrar, e apenas aos escolhidos. Botão direito → destinatários.'),
      grid,
    );
  }
  handoutShowDialog(h) {
    const title = el('input', { class: 'inp', value: h.name });
    const caption = el('input', { class: 'inp', placeholder: 'Legenda (opcional)' });
    const targets = new Set();
    const all = el('input', { type: 'checkbox', checked: true });
    const boxes = [...App.state.participants.entries()].filter(([, p]) => p.role === 'player').map(([connId, p]) => {
      const c = el('input', { type: 'checkbox' });
      c.addEventListener('change', () => { if (c.checked) { all.checked = false; targets.add(connId); } else targets.delete(connId); });
      return el('label', { class: 'chk' }, c, ' ' + p.name);
    });
    all.addEventListener('change', () => { if (all.checked) { targets.clear(); boxes.forEach(b => { b.querySelector('input').checked = false; }); } });
    this.modal(`Mostrar: ${h.name}`, el('div', { class: 'col' },
      el('label', {}, 'Título'), title,
      el('label', {}, 'Legenda'), caption,
      el('h4', {}, 'Destinatários'),
      el('label', { class: 'chk' }, all, ' Todos os jogadores'),
      el('div', { class: 'row wrap' }, boxes.length ? boxes : el('span', { class: 'hint' }, 'Nenhum jogador conectado.')),
    ), [el('button', { class: 'btn primary', onclick: (e) => {
      e.target.closest('.overlay').remove();
      // "Todos" marcado (ou nada marcado) → null = envia a todos
      App.handouts.gmShow(h, all.checked || !targets.size ? null : [...targets], title.value, caption.value);
    } }, 'Mostrar')]);
  }

  // ================= aba Áudio (rádio) =================
  refreshAudioPanel() {
    const pane = $('#pane-audio'); if (!pane) return;
    if (!App.state.isHost) { this.refreshAudioClient(pane); return; }
    pane.innerHTML = '';
    const A = App.audio;
    const trackList = el('div', { class: 'col' });
    const drawTracks = () => {
      trackList.innerHTML = '';
      A.tracks.forEach((t, i) => {
        trackList.appendChild(el('div', { class: `row ${i === A.current ? 'active-row' : ''}` },
          el('span', { class: 'grow ellipsis', onclick: () => A.play(i) }, `${i + 1}. ${t.name}`),
          el('button', { class: 'ibtn', title: 'Tocar', onclick: () => A.play(i) }, '▶'),
          el('button', { class: 'ibtn warn', onclick: () => { A.removeTrack(i); drawTracks(); } }, '🗑')));
      });
      if (!A.tracks.length) trackList.appendChild(el('span', { class: 'hint' }, 'Nenhuma faixa carregada.'));
    };
    drawTracks();
    const sfxList = el('div', { class: 'col' });
    const drawSfx = () => {
      sfxList.innerHTML = '';
      A.sfx.forEach((s) => {
        sfxList.appendChild(el('div', { class: 'row' },
          el('span', { class: 'grow ellipsis' }, s.name),
          el('button', { class: 'ibtn', onclick: () => A.playSfx(s.id) }, '▶'),
          el('button', { class: 'ibtn warn', onclick: () => { A.removeSfx(s.id); drawSfx(); } }, '🗑')));
      });
      if (!A.sfx.length) sfxList.appendChild(el('span', { class: 'hint' }, 'Nenhum efeito carregado.'));
    };
    drawSfx();
    const meter = el('div', { class: 'meter' }, el('div', { class: 'meter-fill' }));
    const meterLoop = () => {
      if (!document.body.contains(meter)) return;
      meter.firstChild.style.width = Math.round(App.audio.level() * 100) + '%';
      requestAnimationFrame(meterLoop);
    };
    requestAnimationFrame(meterLoop);
    const vol = (label, key) => {
      const r = el('input', { type: 'range', min: 0, max: 100, value: Math.round((A.volumes[key] ?? 0.9) * 100) });
      r.addEventListener('input', () => App.audio.setVolume(key, r.value / 100));
      return el('label', { class: 'volrow' }, el('span', {}, label), r);
    };
    pane.append(
      el('h4', {}, 'Rádio da mesa'),
      el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: () => { const inp = el('input', { type: 'file', accept: 'audio/*', multiple: true }); inp.addEventListener('change', async () => { for (const f of inp.files) await A.addTrack(f); drawTracks(); }); inp.click(); } }, '+ Músicas'),
        el('button', { class: 'btn small', onclick: () => { const inp = el('input', { type: 'file', accept: 'audio/*', multiple: true }); inp.addEventListener('change', async () => { for (const f of inp.files) await A.addSfx(f); drawSfx(); }); inp.click(); } }, '+ Efeitos'),
        el('button', { class: 'btn small', onclick: () => A.captureTab() }, 'Capturar aba'),
        el('button', { class: 'btn small', onclick: () => A.prevTrack() }, '⏮'),
        el('button', { class: 'btn small', onclick: () => A.playing() ? A.pause() : A.current >= 0 ? A.resume() : A.play(0) }, '⏯'),
        el('button', { class: 'btn small', onclick: () => A.next() }, '⏭'),
      ),
      el('div', { class: 'row' },
        el('button', { class: `btn small ${A.repeat ? 'primary' : ''}`, onclick: (e) => { A.repeat = !A.repeat; e.target.classList.toggle('primary', A.repeat); } }, '↻ Repetir'),
        el('button', { class: `btn small ${A.shuffle ? 'primary' : ''}`, onclick: (e) => { A.shuffle = !A.shuffle; e.target.classList.toggle('primary', A.shuffle); } }, '🔀 Aleatório'),
        el('button', { class: `btn small ${A.transmitOn ? 'primary' : ''}`, onclick: () => A.setTransmit(!A.transmitOn) }, '📡 Transmitir'),
      ),
      trackList,
      el('div', { class: 'row' },
        el('span', { class: 'hint' }, 'Bitrate:'),
        el('button', { class: `btn tiny ${App.state.campaign.settings.radioBitrate !== 48000 ? 'primary' : ''}`, onclick: () => { A.setBitrate(96000); this.refreshAudioPanel(); } }, '96 kbps'),
        el('button', { class: `btn tiny ${App.state.campaign.settings.radioBitrate === 48000 ? 'primary' : ''}`, onclick: () => { A.setBitrate(48000); this.refreshAudioPanel(); } }, '48 kbps'),
      ),
      vol('Geral', 'master'), vol('Música', 'music'), vol('Efeitos', 'sfx'), vol('Monitor local', 'monitor'),
      el('p', { class: 'hint' }, 'Nível de saída:'), meter,
      el('h4', {}, 'Efeitos curtos'),
      sfxList,
      el('h4', {}, 'Sons de token'),
      el('div', { class: 'row' },
        el('button', { class: 'btn small warn', onclick: () => App.spatial.stopAll() }, 'Parar todos os sons'),
      ),
      el('div', { id: 'audibility' }),
    );
    this.refreshAudibility();
  }
  refreshAudioClient(pane) {
    pane.innerHTML = '';
    const A = App.audio;
    const rv = el('input', { type: 'range', min: 0, max: 100, value: Math.round(A.radioVol * 100) });
    rv.addEventListener('input', () => A.setRadioVolume(rv.value / 100));
    const rm = el('input', { type: 'checkbox', checked: A.radioMuted ? true : null });
    rm.addEventListener('change', () => A.setRadioMuted(rm.checked));
    const S = App.spatial;
    const sv = el('input', { type: 'range', min: 0, max: 100, value: Math.round(S.settings.volume * 100) });
    sv.addEventListener('input', () => S.setVolume(sv.value / 100));
    const sm = el('input', { type: 'checkbox', checked: S.settings.muted ? true : null });
    sm.addEventListener('change', () => S.setMuted(sm.checked));
    const mode = el('select', { class: 'inp' },
      el('option', { value: 'hrtf', selected: S.settings.mode === 'hrtf' }, '3D (HRTF, fones)'),
      el('option', { value: 'stereo', selected: S.settings.mode === 'stereo' }, 'Estéreo'),
      el('option', { value: 'mono', selected: S.settings.mode === 'mono' }, 'Mono'));
    mode.addEventListener('change', () => S.setMode(mode.value));
    const ind = el('input', { type: 'checkbox', checked: S.settings.indicator ? true : null });
    ind.addEventListener('change', () => { S.settings.indicator = ind.checked; S._refreshIndicator(); });
    pane.append(
      el('h4', {}, 'Rádio (música do mestre)'),
      el('label', { class: 'volrow' }, el('span', {}, 'Volume'), rv),
      el('label', { class: 'chk' }, rm, ' Mudo'),
      el('p', { class: 'hint', id: 'radio-now' }, App.state.view?.audio?.track ? `Tocando: ${App.state.view.audio.track}` : '—'),
      el('h4', {}, 'Sons de token'),
      el('label', { class: 'volrow' }, el('span', {}, 'Volume'), sv),
      el('label', { class: 'chk' }, sm, ' Mudo'),
      el('label', {}, 'Espacialização'), mode,
      el('label', { class: 'chk' }, ind, ' Indicador visual da direção do som'),
    );
  }
  refreshAudioState() {
    const now = $('#radio-now');
    const a = App.state.isHost ? App.audio.stateMsg() : App.state.view?.audio;
    if (now && a) now.textContent = a.transmit && a.track ? `Tocando: ${a.track}` : (a.transmit ? 'No ar (sem faixa)' : 'Rádio desligada');
  }

  refreshAudibility() {
    const box = $('#audibility'); if (!box || !App.state.isHost) return;
    box.innerHTML = '';
    if (!App.spatial.active.size) return;
    box.appendChild(el('h5', {}, 'Audibilidade'));
    for (const [instId, per] of App.spatial.lastAudit) {
      const rows = [];
      for (const [connId, r] of per) {
        const p = App.state.part(connId);
        if (!p) continue;
        rows.push(el('div', { class: 'row' },
          el('span', { class: 'grow' }, `${p.name}: ${r.audible ? Math.round(r.vol * 100) + '%' + (r.cutoff < 4000 ? ', abafado' : '') : 'inaudível'}`),
          el('button', { class: 'ibtn warn', onclick: () => App.spatial.stop(instId) }, '■')));
      }
      rows.forEach(r => box.appendChild(r));
    }
  }

  // ================= aba Dados =================
  refreshDicePanel() {
    const pane = $('#pane-dice'); if (!pane) return;
    const isGm = App.state.isHost;
    const inp = el('input', { class: 'inp big mono', placeholder: 'd20+5, 2d6+3, 4d6kh3, d6! …' });
    const visSel = el('select', { class: 'inp' },
      el('option', { value: 'public' }, 'Pública'),
      isGm ? el('option', { value: 'secret' }, 'Secreta (só mestre)') : null,
      el('option', { value: 'gm' }, 'Privada ao mestre'),
      el('option', { value: 'self' }, 'Só para mim'));
    const go = () => {
      const expr = inp.value.trim(); if (!expr) return;
      if (isGm) App.dice.gmRoll(expr, visSel.value);
      else App.dice.playerRoll(expr, visSel.value);
      inp.value = '';
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    const quick = el('div', { class: 'row wrap' },
      [4, 6, 8, 10, 12, 20, 100].map(n => el('button', { class: 'btn tiny die', onclick: () => { inp.value = `d${n}`; go(); } }, `d${n}`)));
    const hist = el('div', { class: 'roll-history', id: 'roll-history' });
    const macros = el('div', { class: 'col', id: 'macro-list' });
    const anim = el('input', { type: 'checkbox', checked: App.dice.animEnabled ? true : null });
    anim.addEventListener('change', () => { App.dice.animEnabled = anim.checked; try { localStorage.setItem('diceAnim', anim.checked ? '1' : '0'); } catch (e) {} });
    pane.append(
      el('div', { class: 'row' }, inp, visSel, el('button', { class: 'btn primary', onclick: go }, 'Rolar')),
      quick, hist,
      el('label', { class: 'chk' }, anim, ' Animar o resultado do dado'),
      el('h4', {}, 'Macros'),
      !isGm ? el('button', { class: 'btn small', onclick: () => this.macroDialog() }, '+ Macro') : null,
      macros,
      isGm ? el('button', { class: 'btn small', onclick: () => App.dice.exportHistory() }, 'Exportar histórico') : null,
      el('h4', {}, 'Iniciativa'), // o jogador também vê a ordem (o mestre já filtra tokens ocultos)
      el('div', { id: 'initiative-box' }),
    );
    this.refreshRolls(); this.refreshMacros(); this.refreshInitiative();
  }
  onRoll(r) { this.refreshRolls(); this.diceAnim(r); }
  refreshRolls() {
    const hist = $('#roll-history'); if (!hist) return;
    hist.innerHTML = '';
    for (const r of [...App.state.rolls].reverse().slice(0, 40)) {
      const diceTxt = r.detail.filter(p => p.kind === 'dice').map(p => `[${p.rolls.map(x => x.v + (x.kept ? '' : '↓')).join(' ')}]`).join(' ');
      hist.appendChild(el('div', { class: `roll-row ${r.nat20 ? 'nat20' : ''} ${r.nat1 ? 'nat1' : ''}` },
        el('span', { class: 'roll-time' }, new Date(r.t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })),
        el('strong', { class: 'grow' }, `${r.roller}: ${r.total}`),
        el('span', { class: 'roll-expr' }, `${r.expr}${r.label ? ` — ${r.label}` : ''} ${diceTxt}`),
      ));
    }
  }
  diceAnim(r) {
    if (!App.dice.animEnabled) return;
    const d = el('div', { class: 'dice-pop' }, el('div', { class: 'dice-num' }, String(r.total)));
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1300);
  }
  async macroDialog() {
    const label = await this.promptText('Nome da macro', 'Espada');
    if (!label) return;
    const expr = await this.promptText('Expressão', 'd20+5');
    if (!expr) return;
    const list = App.resources.myMacros();
    list.push({ id: 'm' + Date.now(), label, expr });
    App.resources.saveMacros(list);
    this.refreshMacros();
  }
  refreshMacros() {
    const box = $('#macro-list'); if (!box || App.state.isHost) return;
    box.innerHTML = '';
    const list = App.resources.myMacros();
    if (!list.length) { box.appendChild(el('span', { class: 'hint' }, 'Nenhuma macro salva.')); return; }
    for (const m of list) {
      box.appendChild(el('div', { class: 'row' },
        el('button', { class: 'btn small grow', onclick: () => App.dice.playerRoll(m.expr, 'public') }, `${m.label}: ${m.expr}`),
        el('button', { class: 'ibtn warn', onclick: () => { App.resources.saveMacros(list.filter(x => x.id !== m.id)); this.refreshMacros(); } }, '🗑')));
    }
  }
  refreshInitiative() {
    const box = $('#initiative-box'); if (!box) return;
    const isGm = App.state.isHost;
    const ini = isGm ? App.state.scene().initiative : App.state.view.initiative;
    box.innerHTML = '';
    if (!ini) return;
    const list = el('div', { class: 'col' });
    ini.list.forEach((e, i) => {
      list.appendChild(el('div', { class: `row ${i === ini.current ? 'active-row' : ''}` },
        el('span', { class: 'grow' }, `${i + 1}. ${e.name}`),
        isGm && !e.hidden ? (() => { const inp = el('input', { class: 'inp tiny w60', type: 'number', value: e.value }); inp.addEventListener('change', () => App.initiative.gmSetValue(e.tokenId, inp.value)); return inp; })() : el('span', { class: 'hint' }, e.hidden ? '??' : e.value),
        isGm ? el('button', { class: 'ibtn warn', onclick: () => App.initiative.gmRemove([e.tokenId]) }, '🗑') : null));
    });
    box.append(
      isGm ? el('div', { class: 'row' },
        el('button', { class: 'btn tiny', onclick: () => { const sel = App.tokens.selectedTokens(); if (sel.length) App.initiative.gmAdd(sel.map(t => t.id)); } }, '+ Selecionados'),
        el('button', { class: 'btn tiny', onclick: () => App.initiative.gmRollAll() }, 'Rolar tudo (d20)'),
        el('button', { class: 'btn tiny warn', onclick: () => App.initiative.gmClear() }, 'Limpar')) : null,
      isGm ? el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: () => App.initiative.prev() }, '◀'),
        el('span', { class: 'hint' }, `Rodada ${ini.round}`),
        el('button', { class: 'btn small', onclick: () => App.initiative.next() }, 'Próximo ▶')) :
        el('p', { class: 'hint' }, `Rodada ${ini.round || 0}`),
      list,
    );
  }

  // ================= aba Conexão (checklist) =================
  refreshChecklist() {
    const pane = $('#pane-conn'); if (!pane || !App.state.isHost) return;
    pane.innerHTML = '';
    const rows = el('div', { class: 'col' });
    const sc = App.state.scene();
    let mapOk = 0, total = 0;
    const parts = [...App.state.participants.values()];
    for (const p of parts) {
      total++;
      if (p.hasMap) mapOk++;
      const cell = (ok, txt, why = '') => el('span', { class: `ck ${ok ? 'ok' : 'bad'}`, title: ok ? '✓' : (why || 'pendência') }, ok ? '✓' : '✗', ' ' + txt);
      // sons de tokens visíveis da cena recebidos por este jogador
      const needed = new Set();
      if (sc && p.role !== 'spectator') for (const t of sc.tokens) { // espectador não recebe sons de token
        if (!App.state.canSeeToken(p, t)) continue;
        for (const s of t.sounds || []) if (s.hash) needed.add(s.hash);
      }
      const soundsOk = needed.size === 0 || [...needed].every(h => p.hasSounds.has(h));
      rows.appendChild(el('div', { class: 'conn-row' },
        el('div', { class: 'row' },
          el('strong', {}, p.name),
          el('span', { class: `badge ${p.connected ? 'ok' : 'bad'}` }, p.connected ? 'conectado' : 'desconectado'),
          el('span', { class: 'badge' }, p.role === 'spectator' ? 'espectador' : 'jogador'),
          el('span', { class: 'badge' }, p.path === 'vpn' ? 'VPN' : p.path === 'net' ? 'internet' : '—'),
          el('span', { class: 'badge' }, p.rtt != null ? `${Math.round(p.rtt)} ms` : '—'),
        ),
        el('div', { class: 'row wrap' },
          cell(!sc?.mapAsset || p.hasMap, 'mapa', 'imagem do mapa ainda não chegou ao jogador'),
          cell(p.audioReady, 'áudio liberado', 'o jogador ainda não clicou em "Entrar na mesa"'),
          cell(soundsOk, `sons${needed.size ? ` (${needed.size})` : ''}`, 'sons dos tokens visíveis ainda não foram recebidos'),
          el('button', { class: 'ibtn warn', title: 'Remover da mesa', onclick: async () => { if (await this.confirm(`Remover ${p.name} da mesa?`)) App.state.removeParticipant(p.connId); } }, '🗑'),
          el('button', { class: 'ibtn', title: 'Vincular a um jogador existente (novo aparelho)', onclick: () => this.linkDialog(p.connId) }, '🔗'),
        )));
    }
    const manualBtn = el('button', { class: 'btn small', onclick: async () => {
      const { code, connId } = await App.net.manualNewPlayer();
      const body = el('div', { class: 'col' },
        el('p', { class: 'hint' }, 'Envie este código ao jogador (qualquer chat). Depois cole a resposta dele abaixo.'),
        el('textarea', { class: 'inp mono', rows: 6, readonly: true }, code),
      );
      const answerInp = el('textarea', { class: 'inp mono', rows: 6, placeholder: 'Cole aqui o código de resposta do jogador' });
      this.modal('Sala sem broker — jogador por código', el('div', { class: 'col' }, body, answerInp), [
        el('button', { class: 'btn primary', onclick: () => {
          if (App.net.manualAcceptAnswer(connId, answerInp.value)) { this.toast('Jogador conectado!', 'ok'); document.querySelectorAll('.overlay').forEach(o => o.remove()); }
          else this.toast('Código de resposta inválido.', 'err');
        } }, 'Conectar')]);
    } }, 'Gerar código (jogador sem broker)');
    pane.append(
      el('div', { class: 'row spread' },
        el('h4', {}, 'Testar conexão'),
        manualBtn,
      ),
      el('p', { class: 'hint' }, sc?.mapAsset ? `Mapa da cena: ${mapOk}/${total} prontos` : 'Sem mapa na cena ativa.'),
      parts.length ? rows : el('p', { class: 'hint' }, 'Nenhum jogador conectado ainda. Compartilhe o link da sala.'),
      el('h4', {}, 'Comparar com o enviado (depuração da névoa)'),
      el('button', { class: 'btn small', onclick: () => this.compareDialog() }, 'Abrir painel'),
      el('h4', {}, 'Sala'),
      el('button', { class: 'btn small', onclick: () => App.main.showLinksAgain() }, 'Mostrar links de convite'),
    );
  }
  compareDialog() {
    const body = el('div', { class: 'col mono small-text' });
    for (const [connId, log] of App.session.lastSentLog) {
      const p = App.state.part(connId);
      body.appendChild(el('div', { class: 'col' },
        el('strong', {}, p?.name || connId),
        el('span', {}, `tokens: ${log.tokens?.join(', ') || '—'}`),
        el('span', {}, `paredes: ${log.walls?.join(', ') || '—'}`),
        el('span', { class: 'hint' }, new Date(log.t).toLocaleTimeString('pt-BR'))));
    }
    if (!App.session.lastSentLog.size) body.appendChild(el('p', { class: 'hint' }, 'Ainda não houve envio de névoa/estado.'));
    this.modal('Último envio por jogador', body);
  }
  linkDialog(connId) {
    const players = App.state.campaign.players;
    this.ctx(innerWidth / 2, 140, players.map(p => [p.name, () => { App.state.linkDevice(connId, p.id); this.toast(`Aparelho vinculado a ${p.name}.`, 'ok'); }]));
  }

  // ================= barra inferior =================
  buildBottomBar() {
    const bar = el('div', { id: 'bottombar', class: 'bottombar' });
    // jogadores + barras
    bar.appendChild(el('div', { id: 'players-dock', class: 'players-dock' }));
    // rolagem rápida
    const quick = el('div', { class: 'quick-dice' },
      el('input', { class: 'inp mono small', placeholder: 'd20' }),
      el('button', { class: 'btn tiny', onclick: (e) => {
        const inp = e.target.parentElement.querySelector('input');
        const expr = inp.value.trim() || 'd20';
        App.state.isHost ? App.dice.gmRoll(expr, 'public') : App.dice.playerRoll(expr, 'public');
        inp.value = '';
      } }, '🎲'));
    bar.appendChild(quick);
    // relógio
    const clockBox = el('div', { class: 'clock-box' },
      el('button', { class: 'clock', id: 'clock-display', title: 'Relógio da sessão', onclick: () => this.clockMenu() }, '0:00'),
      App.state.isHost ? el('button', { class: 'btn tiny', onclick: () => this.breakMenu() }, 'Intervalo') : null,
    );
    bar.appendChild(clockBox);
    // som
    bar.appendChild(el('button', { class: 'tbtn', title: 'Som', onclick: () => this.soundMenu() }, '🔊'));
    // caminho da conexão (VPN ou internet) — jogador/espectador
    if (!App.state.isHost) bar.appendChild(el('span', { id: 'conn-path', class: 'badge', title: 'Caminho da conexão' }, '…'));
    // reações
    bar.appendChild(el('button', { class: 'tbtn', title: 'Reações', onclick: () => this.reactionMenu() }, '👍'));
    // notas (jogador)
    if (!App.state.isHost) bar.appendChild(el('button', { class: 'tbtn', title: 'Minhas notas', onclick: () => this.notesDialog() }, '📝'));
    // menu mestre
    if (App.state.isHost) bar.appendChild(el('button', { class: 'tbtn', title: 'Menu', onclick: () => this.gmMenu() }, '☰'));
    this.root.appendChild(bar);
  }

  refreshPlayers() {
    const dock = $('#players-dock'); if (!dock) return;
    dock.innerHTML = '';
    const isGm = App.state.isHost;
    const players = isGm ? App.state.playersFor(null) : (App.state.view?.players || []);
    for (const p of players) {
      const wrap = el('div', { class: 'player-chip' });
      const icon = el('div', { class: 'p-icon', style: { background: p.iconHash ? '#222' : p.color } },
        p.iconHash ? el('img', { src: '' }) : el('span', {}, (p.name[0] || '?').toUpperCase()));
      if (p.iconHash) App.assets.getUrl(p.iconHash).then(u => { if (u) icon.querySelector('img').src = u; });
      icon.title = p.name;
      icon.addEventListener('click', () => {
        if (!isGm && p.own) {
          const own = [...App.state.view.tokens.values()].find(t => (t.owners || []).includes(p.id));
          if (own) App.render.panTo(own.x, own.y);
          else this.barsDialog();
        } else this.playerMenu(p);
      });
      wrap.appendChild(icon);
      const barsBox = el('div', { class: 'p-bars' });
      for (const b of p.bars || []) this.drawBar(barsBox, b, p);
      wrap.appendChild(barsBox);
      dock.appendChild(wrap);
    }
    if (!players.length) dock.appendChild(el('span', { class: 'hint' }, isGm ? 'Nenhum jogador na campanha ainda.' : ''));
  }
  drawBar(box, b, p) {
    const pct = clamp((b.current / (b.max || 1)) * 100, 0, 100);
    const low = pct < 25;
    const bar = el('div', { class: `res-bar ${low ? 'low' : ''}`, title: `${b.title}: ${b.current}/${b.max}` },
      el('div', { class: 'res-fill', style: { width: pct + '%', background: b.color } }),
      el('span', { class: 'res-txt' }, `${b.current}/${b.max}`));
    bar.addEventListener('click', (e) => { e.stopPropagation(); this.barAdjust(p, b, bar); });
    box.appendChild(bar);
  }
  barAdjust(p, b, anchor) {
    this.closeMenus();
    const set = (expr) => {
      if (App.state.isHost) App.resources.gmApply(p.id, { action: 'value', bar: { id: b.id, expr } });
      else App.resources.setValue(p.id, b.id, expr);
    };
    const m = el('div', { class: 'ctx-menu bar-pop' },
      el('div', { class: 'row' },
        el('button', { class: 'btn tiny', onclick: () => { set(-5); } }, '−5'),
        el('button', { class: 'btn tiny', onclick: () => { set(-1); } }, '−1'),
        el('button', { class: 'btn tiny', onclick: () => { set(1); } }, '+1'),
        el('button', { class: 'btn tiny', onclick: () => { set(5); } }, '+5')),
      (() => { const i = el('input', { class: 'inp tiny', placeholder: '-7, +3 ou =12' }); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { set(i.value); this.closeMenus(); } }); return i; })(),
      el('button', { class: 'ctx-item', onclick: () => { this.barsDialog(p); this.closeMenus(); } }, 'Editar barras…'),
    );
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.left = clamp(r.left, 8, innerWidth - 240) + 'px';
    m.style.bottom = (innerHeight - r.top + 6) + 'px';
  }
  playerMenu(p) {
    const isGm = App.state.isHost;
    const own = !isGm && p.own;
    this.ctx(innerWidth - 200, innerHeight - 320, [
      own ? ['Trocar meu ícone…', () => {
        const inp = el('input', { type: 'file', accept: 'image/*' });
        inp.addEventListener('change', async () => {
          const f = inp.files[0]; if (!f) return;
          await App.resources.setPlayerIcon(f);
          this.toast('Ícone atualizado.', 'ok');
        });
        inp.click();
      }] : null,
      isGm || own ? ['Editar barras…', () => this.barsDialog(p)] : null,
      isGm ? ['Limpar exploração dele (névoa)', () => { App.fog.clearExplored(p.id); this.toast(`Memória de exploração de ${p.name} limpa nesta cena.`, 'ok'); }] : null,
      isGm ? ['Vincular aparelho…', () => this.linkDialog([...App.state.participants.entries()].find(([, x]) => x.playerId === p.id)?.[0] || '')] : null,
      isGm ? ['Ver como este jogador', () => { const c = [...App.state.participants.entries()].find(([, x]) => x.playerId === p.id); if (c) App.session.setViewAs(c[0]); }] : null,
      isGm ? ['Remover da mesa', async () => { const c = [...App.state.participants.entries()].find(([, x]) => x.playerId === p.id); if (c && await this.confirm(`Desconectar ${p.name}?`)) App.state.removeParticipant(c[0]); }, 'warn'] : null,
    ]);
  }
  barsDialog(p) {
    const isGm = App.state.isHost;
    const target = p || (isGm ? null : App.state.view.players.find(x => x.own));
    if (!target) { this.toast('Jogador não encontrado.', 'warn'); return; }
    const canEdit = isGm || target.own;
    const send = (msg) => {
      if (isGm) App.resources.gmApply(target.id, msg);
      else App.net.send({ k: 'resource.update', playerId: target.id, ...msg });
    };
    const body = el('div', { class: 'col' });
    const draw = () => {
      body.innerHTML = '';
      // relê o jogador a cada desenho: para o mestre, `target` é uma cópia que ficaria desatualizada após editar
      const fresh = (isGm ? App.state.playersFor(null) : (App.state.view?.players || [])).find(x => x.id === target.id) || target;
      const bars = fresh.bars || [];
      bars.forEach((b, i) => {
        const title = el('input', { class: 'inp tiny w80', value: b.title, disabled: !canEdit ? true : null });
        title.addEventListener('change', () => send({ action: 'update', bar: { id: b.id, title: title.value } }));
        const color = el('input', { type: 'color', value: b.color, disabled: !canEdit ? true : null });
        color.addEventListener('change', () => send({ action: 'update', bar: { id: b.id, color: color.value } }));
        const cur = el('input', { class: 'inp tiny w60', type: 'number', value: b.current, disabled: !canEdit ? true : null });
        cur.addEventListener('change', () => send({ action: 'value', bar: { id: b.id, expr: `=${Math.round(+cur.value || 0)}` } }));
        const max = el('input', { class: 'inp tiny w60', type: 'number', value: b.max, disabled: !canEdit ? true : null });
        max.addEventListener('change', () => send({ action: 'update', bar: { id: b.id, max: +max.value || 1 } }));
        const show = el('input', { type: 'checkbox', checked: b.show ? true : null, disabled: !canEdit ? true : null });
        show.addEventListener('change', () => send({ action: 'update', bar: { id: b.id, show: show.checked } }));
        const over = el('input', { type: 'checkbox', checked: b.allowOver ? true : null, disabled: !canEdit ? true : null });
        over.addEventListener('change', () => send({ action: 'update', bar: { id: b.id, allowOver: over.checked } }));
        const move = (dir) => {
          const arr = bars.slice();
          const j = i + dir;
          if (j < 0 || j >= arr.length) return;
          [arr[i], arr[j]] = [arr[j], arr[i]];
          send({ action: 'reorder', ids: arr.map(x => x.id) });
        };
        body.appendChild(el('div', { class: 'row wrap bar-edit' },
          title, color, cur, el('span', {}, '/'), max,
          el('label', { class: 'chk', title: 'Mostrar aos outros jogadores' }, show, ' 👁'),
          el('label', { class: 'chk', title: 'Permitir passar do máximo (vida temporária)' }, over, ' +'),
          canEdit ? el('button', { class: 'ibtn', title: 'Subir (mais visível)', onclick: () => { move(-1); setTimeout(draw, 300); } }, '▲') : null,
          canEdit ? el('button', { class: 'ibtn', title: 'Descer', onclick: () => { move(1); setTimeout(draw, 300); } }, '▼') : null,
          canEdit ? el('button', { class: 'ibtn warn', onclick: () => { send({ action: 'delete', bar: { id: b.id } }); setTimeout(draw, 300); } }, '🗑') : null));
      });
      if (bars.length >= 4) body.appendChild(el('p', { class: 'hint' }, 'Limite de 4 barras por jogador.'));
      else if (canEdit) {
        const blankColor = { v: '#95a5a6' };
        const swatches = el('div', { class: 'row' }, COLORS8.map((c, idx) => {
          const s = el('span', { class: `swatch ${idx === 7 ? 'on' : ''}`, style: { background: c }, title: 'Cor da barra em branco' });
          s.addEventListener('click', () => { blankColor.v = c; swatches.querySelectorAll('.swatch').forEach(x => x.classList.remove('on')); s.classList.add('on'); });
          return s;
        }));
        body.appendChild(el('div', { class: 'col' },
          el('div', { class: 'row wrap' },
            BAR_PRESETS.map(pr => el('button', { class: 'btn tiny', style: { borderColor: pr.color }, onclick: () => { send({ action: 'create', bar: { title: pr.title, color: pr.color, current: 10, max: 10, allowOver: false, show: false } }); setTimeout(draw, 300); } }, `+ ${pr.title}`)),
            el('button', { class: 'btn tiny', onclick: () => { send({ action: 'create', bar: { title: 'Barra', color: blankColor.v, current: 10, max: 10, allowOver: false, show: false } }); setTimeout(draw, 300); } }, '+ Em branco')),
          swatches));
      }
    };
    draw();
    this.modal(`Barras de ${target.name}`, body);
  }

  clockMenu() {
    if (!App.state.isHost) { this.toast(`Relógio da sessão: ${App.clock.display()}`, 'info'); return; }
    this.ctx(innerWidth / 2 - 60, innerHeight - 180, [
      [App.clock.running ? 'Parar relógio' : 'Iniciar relógio', () => App.clock.running ? App.clock.stop() : App.clock.start()],
      ['Zerar (soma ao total da campanha)', () => App.clock.reset()],
      ['Intervalo…', () => this.breakMenu()],
    ]);
  }
  breakMenu() {
    if (!App.state.isHost) return;
    const items = [5, 10, 15].map(m => [`${m} minutos`, () => App.clock.startBreak(m)]);
    items.push(['Outra duração…', async () => { const v = await this.promptText('Duração do intervalo (minutos)', '20'); if (v) App.clock.startBreak(parseInt(v) || 0); }]);
    items.push(['Sem contagem', () => App.clock.startBreak(0)]);
    if (App.clock.breakActive) items.push(['Retomar agora', () => App.clock.endBreak()]);
    this.ctx(innerWidth / 2 - 60, innerHeight - 260, items);
  }
  soundMenu() {
    const A = App.audio, S = App.spatial;
    const m = el('div', { class: 'ctx-menu' });
    const mk = (label, get, set) => {
      const r = el('input', { type: 'range', min: 0, max: 100, value: Math.round(get() * 100) });
      r.addEventListener('input', () => set(r.value / 100));
      m.appendChild(el('label', { class: 'volrow' }, el('span', {}, label), r));
    };
    if (App.state.isHost) { mk('Rádio (monitor local)', () => A.volumes.monitor, v => A.setVolume('monitor', v)); m.appendChild(el('button', { class: 'ctx-item', onclick: () => { this.closeMenus(); $('#pane-audio') || App.ui._onTab('audio'); document.querySelector('[data-tab="audio"]')?.click(); } }, 'Painel de áudio…')); }
    else { mk('Rádio', () => A.radioVol, v => A.setRadioVolume(v)); mk('Sons de token', () => S.settings.volume, v => S.setVolume(v)); }
    document.body.appendChild(m);
    m.style.left = (innerWidth - 260) + 'px';
    m.style.bottom = '70px';
  }
  reactionMenu() {
    const RE = [['ok', 'Ok'], ['wait', 'Espera'], ['confused', 'Não entendi'], ['pause', 'Preciso de pausa']];
    this.ctx(innerWidth - 220, innerHeight - 280, RE.map(([k, label]) => [label, () => {
      if (App.state.isHost) {
        const msg = { k: 'reaction', name: 'Mestre', key: k, t: Date.now() };
        App.state.broadcast(msg);
        this.showReaction(msg); // o mestre também vê o próprio balão
      } else App.net.send({ k: 'reaction', key: k });
    }]));
  }
  gmMenu() {
    this.ctx(innerWidth - 220, innerHeight - 320, [
      ['Exportar campanha (.vtt.zip)', async () => { const blob = await App.storage.exportZip(App.state.campaign); const { downloadBlob } = await import('./util.js'); downloadBlob(blob, 'campanha.vtt.zip'); }],
      ['Importar campanha…', () => App.main.importCampaign()],
      ['Pasta de backup automático…', async () => { if (await App.storage.chooseBackupFolder()) this.toast('Pasta escolhida. Backups serão gravados lá.', 'ok'); }],
      ['Configurações…', () => this.settingsDialog()],
      ['Links da sala', () => App.main.showLinksAgain()],
      ['Ver como…', () => this.cycleViewAs()],
    ]);
  }
  settingsDialog() {
    const st = App.state.campaign.settings;
    const body = el('div', { class: 'col' });
    const chk = (label, get, set) => {
      const c = el('input', { type: 'checkbox', checked: get() ? true : null });
      c.addEventListener('change', () => { set(c.checked); App.state.markDirty(); });
      body.appendChild(el('label', { class: 'chk' }, c, ' ' + label));
    };
    chk('Paredes bloqueiam arraste de tokens de jogadores', () => st.blockMove, v => st.blockMove = v);
    chk('Jogador precisa de aprovação para abrir porta', () => App.state.scene().doorApproval, v => App.state.scene().doorApproval = v);
    chk('Pausar música no intervalo', () => st.pauseMusicOnBreak, v => st.pauseMusicOnBreak = v);
    chk('Som curto quando alguém cai', () => st.warnDisconnect !== false, v => st.warnDisconnect = v);
    chk('Backup automático ligado', () => st.backupOn, v => st.backupOn = v);
    const bi = el('input', { class: 'inp tiny w80', type: 'number', value: st.backupEveryMin, min: 5, step: 5 });
    bi.addEventListener('change', () => { st.backupEveryMin = parseInt(bi.value) || 30; App.state.markDirty(); });
    body.appendChild(el('label', { class: 'row' }, el('span', { class: 'hint' }, 'Intervalo do backup (min)'), bi));
    const sc = App.state.scene();
    chk('Paredes visíveis: só portas exploradas (por cena)', () => (sc.wallStyle || st.wallStyle) === 'doors', v => { sc.wallStyle = v ? 'doors' : 'lines'; App.state.markDirty(); App.state.broadcastWalls(); });
    chk('Direção do som segue a rotação do token do ouvinte (por cena)', () => sc.soundFollowRotation, v => { sc.soundFollowRotation = v; App.state.markDirty(); App.spatial.touch(); });
    body.appendChild(el('p', { class: 'hint' }, `Tempo total da campanha: ${Math.round((App.state.campaign.totalTimeMs || 0) / 60000)} min`));
    this.modal('Configurações', body);
  }

  // ================= notas do jogador =================
  async notesDialog() {
    const key = 'notes-' + (App.state.view?.roomName || 'mesa');
    let txt = await App.storage.kvGet(key) || '';
    const ta = el('textarea', { class: 'inp notes', rows: 12, maxlength: 20000 }, txt);
    ta.addEventListener('input', () => App.storage.kvSet(key, ta.value));
    this.modal('Minhas notas (só neste aparelho)', el('div', { class: 'col' }, ta,
      el('button', { class: 'btn small', onclick: async () => { const { downloadBlob } = await import('./util.js'); downloadBlob(new Blob([ta.value], { type: 'text/plain;charset=utf-8' }), 'minhas-notas.txt'); } }, 'Exportar .txt')));
  }
  refreshNotes() {
    const pane = $('#pane-notes'); if (!pane || App.state.isHost) return;
    pane.innerHTML = '';
    pane.appendChild(el('p', { class: 'hint' }, 'Notas pessoais ficam só no seu aparelho, sem envio pela rede.'));
    pane.appendChild(el('button', { class: 'btn small', onclick: () => this.notesDialog() }, 'Abrir notas'));
    pane.appendChild(el('h4', {}, 'Handouts recebidos'));
    const list = el('div', { class: 'col' });
    App.storage.kvGet('savedHandouts').then(saved => {
      App.storage.kvGet('receivedHandouts').then(recv => {
        const all = [...(saved || []), ...(recv || [])];
        const seen = new Set();
        for (const h of all.reverse()) {
          if (seen.has(h.hash)) continue;
          seen.add(h.hash);
          list.appendChild(el('div', { class: 'row' },
            el('span', { class: 'grow ellipsis' }, h.title || 'Handout'),
            el('button', { class: 'ibtn', onclick: () => App.handouts.openReceived(h) }, 'Ver')));
        }
        if (!seen.size) list.appendChild(el('span', { class: 'hint' }, 'Nada recebido ainda.'));
      });
    });
    pane.appendChild(list);
  }

  // ================= gabaritos (lista) =================
  refreshTemplateList() {
    const pane = $('#pane-tpl'); if (!pane) return;
    pane.innerHTML = '';
    if (!App.state.isHost) {
      const sub = el('div', { class: 'row wrap' },
        el('button', { class: 'btn tiny', onclick: () => { App.main.setPlayerTool('tpl-circle'); } }, 'Círculo'),
        el('button', { class: 'btn tiny', onclick: () => { App.main.setPlayerTool('tpl-cone'); } }, 'Cone'),
        el('button', { class: 'btn tiny', onclick: () => { App.main.setPlayerTool('tpl-square'); } }, 'Cubo'));
      pane.append(el('p', { class: 'hint' }, 'Ferramenta de gabarito (origem e arraste):'), sub);
      // ferramenta do jogador: seleciona régua/gabarito
      const tools = el('div', { class: 'row wrap' },
        el('button', { class: 'btn small', onclick: () => App.main.setPlayerTool('select') }, 'Selecionar'),
        el('button', { class: 'btn small', onclick: () => App.main.setPlayerTool('ruler') }, 'Régua'),
        el('button', { class: 'btn small', onclick: () => App.main.setPlayerTool('tpl-circle') }, 'Gabarito'),
      );
      pane.append(el('p', { class: 'hint' }, 'Ferramentas (toque longo no vazio = ping):'), tools);
    }
    const list = el('div', { class: 'col' });
    for (const t of App.templates.active) {
      const toks = App.templates.tokensInside(t);
      list.appendChild(el('div', { class: 'col tpl-row' },
        el('div', { class: 'row' },
          el('span', { class: 'grow' }, `${t.gm ? '⭐' : ''}${App.templates.describe(t)}`),
          t.gm ? el('button', { class: 'ibtn', title: t.pinned ? 'Desafixar' : 'Fixar', onclick: () => t.pinned ? App.templates.unpin(t) : App.templates.pin(t) }, t.pinned ? '📌' : '📌?') : null,
          el('button', { class: 'ibtn warn', onclick: () => App.templates.clear(t.id) }, '🗑')),
        el('span', { class: 'hint' }, toks.length ? `Tokens: ${toks.map(x => x.nameVisible === false ? '?' : x.name).join(', ')}` : 'Nenhum token na área.')));
    }
    pane.append(el('h4', {}, 'Gabaritos ativos'), list);
  }

  // ================= banners e overlays =================
  refreshViewAs() {
    const b = $('#viewas-banner'); if (!b) return;
    const va = App.session.viewAs;
    if (!va) { b.classList.add('hidden'); return; }
    const name = va === 'group' ? 'Grupo' : (App.state.part(va)?.name || 'jogador');
    b.classList.remove('hidden');
    b.innerHTML = '';
    b.append(el('span', {}, `Vendo como: ${name} (edição bloqueada)`),
      el('button', { class: 'btn small', onclick: () => App.session.setViewAs(null) }, 'Sair (Esc)'));
  }
  cycleViewAs() {
    const opts = [null, 'group', ...[...App.state.participants.entries()].filter(([, p]) => p.role === 'player').map(([id]) => id)];
    const i = opts.indexOf(App.session.viewAs);
    App.session.setViewAs(opts[(i + 1) % opts.length]);
  }
  refreshBreakBanner(zero = false) {
    const b = $('#break-banner'); if (!b) return;
    const active = App.clock.breakActive;
    if (!active) { b.classList.add('hidden'); return; }
    b.classList.remove('hidden');
    b.innerHTML = '';
    let txt;
    if (zero || (App.clock.breakCountdown && App.clock.breakRemainingClient?.() <= 0)) {
      txt = 'Voltando… — o mestre vai retomar a mesa';
    } else if (App.clock.breakCountdown) {
      const rem = App.state.isHost ? App.clock.breakRemaining() : App.clock.breakRemainingClient();
      const volta = new Date(Date.now() + rem).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      txt = `Mesa em pausa — volta às ${volta} (${App.clock.display()})`;
    } else {
      txt = 'Mesa em pausa';
    }
    b.append(el('span', {}, txt),
      App.state.isHost ? el('button', { class: 'btn small', onclick: () => App.clock.endBreak() }, 'Retomar') : null);
  }
  onConnPath(p) {
    const elx = $('#conn-path');
    if (elx) {
      elx.textContent = p === 'vpn' ? 'VPN' : 'internet';
      elx.title = p === 'vpn' ? 'Conexão pela rede Radmin VPN' : 'Conexão pela internet';
    }
    this.toast(`Conexão: ${p === 'vpn' ? 'rede Radmin VPN' : 'internet'}`, 'info', 4000);
  }
  refreshClock() { this.refreshClockText(); this.refreshBreakBanner(); }
  refreshClockText() { const c = $('#clock-display'); if (c) c.textContent = App.clock.display(); }
  showPing(msg) { App.render.addPing(msg.x, msg.y); }
  showRuler(msg) { App.render.addRuler(msg.a, msg.b); }
  handleRemoteOverlay(msg) {
    if (msg.k === 'ping') App.render.addPing(msg.x, msg.y);
    else if (msg.k === 'ruler') App.render.addRuler(msg.a, msg.b);
    else if (msg.k === 'reaction') this.showReaction(msg);
    else if (msg.k === 'template.show') App.templates.remoteShow(msg);
  }
  showReaction(msg) {
    const dock = $('#players-dock');
    const chips = [...(dock?.children || [])];
    const chip = chips.find(c => c.querySelector('.p-icon')?.title === msg.name);
    const key = { ok: 'Ok!', wait: 'Espera…', confused: 'Não entendi', pause: 'PRECISO DE PAUSA' }[msg.key] || '…';
    const bal = el('div', { class: `reaction-bal ${msg.key === 'pause' ? 'warn' : ''}` }, key);
    (chip || document.body).appendChild(bal);
    if (msg.key === 'pause' && App.state.isHost) this.toast(`${msg.name} pediu pausa!`, 'warn', 6000);
    setTimeout(() => bal.remove(), 5000);
  }
  setAssetProgress(hash, p) {
    let bar = $('#asset-progress');
    if (p == null) { bar?.remove(); return; }
    if (!bar) { bar = el('div', { id: 'asset-progress', class: 'asset-progress' }, el('div', { class: 'ap-fill' }), el('span', { class: 'ap-txt' })); document.body.appendChild(bar); }
    bar.querySelector('.ap-fill').style.width = Math.round(p * 100) + '%';
    bar.querySelector('.ap-txt').textContent = 'Recebendo mapa/arquivos…';
  }
  refreshSoundIndicator(sounds) {
    const box = $('#sound-indicator'); if (!box) return;
    box.innerHTML = '';
    if (!sounds?.length) return;
    for (const s of sounds) {
      const a = s.dir * 180 / Math.PI;
      const edge = Math.round(((a % 360) + 360) % 360 / 45) % 8;
      const pos = [['50%', '4%'], ['85%', '12%'], ['93%', '50%'], ['85%', '88%'], ['50%', '96%'], ['15%', '88%'], ['7%', '50%'], ['15%', '12%']][edge];
      const d = el('div', { class: 'snd-arrow', style: { left: pos[0], top: pos[1], opacity: Math.max(0.25, s.vol) } }, '♪');
      box.appendChild(d);
    }
  }
  refreshSelection() { App.render?.dirty(); this.refreshTokenBars(); }
  // painel do token selecionado: barras de monstros/NPCs (só o mestre; nunca sobre o token)
  refreshTokenBars() {
    if (!App.state?.isHost || !App.tokens) return;
    let box = $('#token-bars');
    const sel = App.tokens.selectedTokens() || [];
    const withBars = sel.filter(t => (t.bars || []).length);
    if (!withBars.length) { box?.remove(); return; }
    if (!box) { box = el('div', { id: 'token-bars' }); this.root.appendChild(box); }
    box.innerHTML = '';
    for (const t of withBars) {
      box.appendChild(el('div', { class: 'row' }, el('strong', { class: 'ellipsis', style: { maxWidth: '160px' } }, t.name)));
      const barsBox = el('div', { class: 'p-bars' });
      for (const b of t.bars) this.drawTokenBar(barsBox, t, b);
      box.appendChild(barsBox);
    }
  }
  drawTokenBar(box, t, b) {
    const pct = clamp((b.current / (b.max || 1)) * 100, 0, 100);
    const bar = el('div', { class: `res-bar ${pct < 25 ? 'low' : ''}`, title: `${b.title}: ${b.current}/${b.max}` },
      el('div', { class: 'res-fill', style: { width: pct + '%', background: b.color || '#e74c3c' } }),
      el('span', { class: 'res-txt' }, `${b.current}/${b.max}`));
    bar.addEventListener('click', (e) => { e.stopPropagation(); this.tokenBarAdjust(t, b, bar); });
    box.appendChild(bar);
  }
  tokenBarAdjust(t, b, anchor) {
    this.closeMenus();
    const set = (expr) => {
      let v = b.current;
      if (typeof expr === 'number') v = b.current + expr;
      else {
        const s = String(expr).trim();
        const m = /^([+-]\d+)$/.exec(s); if (m) v = b.current + (+m[1]);
        else { const e2 = /^=(\d+)$/.exec(s); if (e2) v = +e2[1]; }
      }
      v = Math.round(v);
      if (v > b.max && !b.allowOver) v = b.max;
      b.current = v;
      App.state.hostUpdateTokens([t]);
    };
    const m = el('div', { class: 'ctx-menu bar-pop' },
      el('div', { class: 'row' },
        el('button', { class: 'btn tiny', onclick: () => set(-5) }, '−5'),
        el('button', { class: 'btn tiny', onclick: () => set(-1) }, '−1'),
        el('button', { class: 'btn tiny', onclick: () => set(1) }, '+1'),
        el('button', { class: 'btn tiny', onclick: () => set(5) }, '+5')),
      (() => { const i = el('input', { class: 'inp tiny', placeholder: '-7, +3 ou =12' }); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { set(i.value); this.closeMenus(); this.refreshTokenBars(); } }); return i; })());
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.left = clamp(r.left, 8, innerWidth - 240) + 'px';
    m.style.bottom = (innerHeight - r.top + 6) + 'px';
  }
  refreshUndoButtons() {
    const u = $('#tool-undo'), r = $('#tool-redo');
    if (u) u.disabled = !App.undo?.canUndo();
    if (r) r.disabled = !App.undo?.canRedo();
  }
  refreshLocks() { this.toast(`Mapa: ${App.state.scene().locks.map ? 'travado' : 'livre'} · Paredes: ${App.state.scene().locks.walls ? 'travadas' : 'livres'}`, 'info', 1600); }
  resyncTokens() { App.net.send({ k: 'resync' }); }
  onSnapshot() { this.refreshPlayers(); this.refreshRolls(); this.refreshInitiative?.(); }
  askDoorApproval(name, wall, approve) {
    if (this._doorAsk) return;
    this._doorAsk = true;
    const ov = el('div', { class: 'overlay' },
      el('div', { class: 'modal' },
        el('p', {}, `${name} pede para abrir uma porta.`),
        el('div', { class: 'row' },
          el('button', { class: 'btn', onclick: () => { ov.remove(); this._doorAsk = false; } }, 'Negar'),
          el('button', { class: 'btn primary', onclick: () => { ov.remove(); this._doorAsk = false; approve(); } }, 'Aprovar'))));
    document.body.appendChild(ov);
  }
}


