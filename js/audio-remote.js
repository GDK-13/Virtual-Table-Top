// audio-remote.js — stubs que imitam a API consumida pelo painel de áudio (ui.js),
// usados pelo painel em janela separada (audio-pop.js). Toda ação vira um comando
// enviado à janela principal (onde o motor de áudio de verdade vive); todo estado
// chega por snapshot/tick e é espelhado aqui. Mantido sem DOM para ser testável em Node.
import { App, uid } from './util.js';

const fmt = (n) => +(+n).toFixed(3);

// ================= papel MESTRE =================
export class RemoteAudio {
  constructor(send) {
    this._send = send;
    this.tracks = [];          // [{id,name,hash,vol}]
    this.sfx = [];            // [{id,name,hash}]
    this.current = -1;
    this.repeat = false;
    this.shuffle = false;
    this.volumes = { master: 0.9, music: 0.9, sfx: 0.9, monitor: 0.35 };
    this.mutes = { master: false, music: false, sfx: false, monitor: false };
    this.transmitOn = true;
    this._capture = null;     // só sinaliza o estado (a captura mora na janela principal)
    this._playing = false;
    this._levels = { master: 0, music: 0, sfx: 0 };
    // o laço rAF do painel lê _els[_activeEl] como se fosse o <audio> de verdade
    this._elx = { src: null, duration: 0, currentTime: 0, loop: false, paused: true };
    this._els = [this._elx, null];
    this._activeEl = 0;
  }
  _cmd(fn, ...args) { this._send(fn, args); }
  playing() { return this._playing; }
  levelOf(kind) { return this._levels[kind] || 0; }
  play(i) { this._cmd('play', i); }
  pause() { this._cmd('pause'); }
  resume() { this._cmd('resume'); }
  next() { this._cmd('next'); }
  prevTrack() { this._cmd('prevTrack'); }
  setRepeat(b) { this.repeat = !!b; this._elx.loop = this.repeat && this.tracks.length === 1; this._cmd('setRepeat', this.repeat); }
  setShuffle(b) { this.shuffle = !!b; this._cmd('setShuffle', this.shuffle); }
  setVolume(kind, v) { this.volumes[kind] = v; this._cmd('setVolume', kind, fmt(v)); }
  setMute(kind, on) { this.mutes[kind] = !!on; this._cmd('setMute', kind, this.mutes[kind]); }
  resetMix() { this._cmd('resetMix'); }
  setTrackVol(i, v) { const t = this.tracks[i]; if (t) t.vol = v; this._cmd('setTrackVol', i, fmt(v)); }
  removeTrack(i) {
    this.tracks.splice(i, 1);
    if (this.current === i) { this.current = -1; this._elx.src = null; }
    else if (this.current > i) this.current--;
    this._cmd('removeTrack', i);
  }
  removeSfx(id) { this.sfx = this.sfx.filter(x => x.id !== id); this._cmd('removeSfx', id); }
  playSfx(id) { this._cmd('playSfx', id); }
  setTransmit(on) { this.transmitOn = !!on; this._cmd('setTransmit', this.transmitOn); }
  setBitrate(b) { this._cmd('setBitrate', b); }
  captureTab() { this._cmd('captureTab'); }
  async addTrack(file) { // grava no IndexedDB (mesma origem) e manda só a referência
    const rec = await App.storage.putAsset(file, 'audio', { name: file.name });
    this.addTrackRef({ id: uid('tr'), name: file.name.replace(/\.[^.]+$/, ''), hash: rec.hash, vol: 1 });
  }
  addTrackRef(ref) { this.tracks.push({ id: ref.id, name: ref.name, hash: ref.hash, vol: ref.vol ?? 1 }); this._cmd('addTrackRef', ref); }
  async addSfx(file) {
    const rec = await App.storage.putAsset(file, 'audio', { name: file.name });
    this.addSfxRef({ id: uid('sfx'), name: file.name.replace(/\.[^.]+$/, ''), hash: rec.hash });
  }
  addSfxRef(ref) { this.sfx.push({ id: ref.id, name: ref.name, hash: ref.hash }); this._cmd('addSfxRef', ref); }
}

// sons de token do mestre: só o que o cartão de audibilidade precisa
export class RemoteSpatial {
  constructor(send) {
    this._send = send;
    this.active = new Map();      // instId -> {tokenId, loop}
    this.lastAudit = new Map();   // instId -> Map(connId -> {audible, vol, cutoff})
    this._playerNames = new Map();
    this._tokens = [];            // [{id, name}] — o painel resolve nomes por aqui
  }
  stop(instId) { this.active.delete(instId); this.lastAudit.delete(instId); this._send('spatialStop', [instId]); }
  stopAll() { this.active.clear(); this.lastAudit.clear(); this._send('spatialStopAll', []); }
}

// ================= papel JOGADOR =================
export class RemoteAudioClient {
  constructor(send) { this._send = send; this.radioVol = 0.9; this.radioMuted = false; }
  setRadioVolume(v) { this.radioVol = v; this._send('setRadioVolume', [fmt(v)]); }
  setRadioMuted(m) { this.radioMuted = !!m; this._send('setRadioMuted', [!!m]); }
}
export class RemoteSpatialClient {
  constructor(send) { this._send = send; this.settings = { mode: 'hrtf', volume: 0.9, muted: false, indicator: false }; }
  setVolume(v) { this.settings.volume = v; this._send('spatialSetVolume', [fmt(v)]); }
  setMuted(m) { this.settings.muted = !!m; this._send('spatialSetMuted', [!!m]); }
  setMode(m) { this.settings.mode = m; this._send('spatialSetMode', [m]); }
  _refreshIndicator() { this._send('spatialIndicator', [!!this.settings.indicator]); }
}

// ================= montagem do "App" do popup =================
export function makeRemoteContext(role, send) {
  const host = role !== 'client';
  const audio = host ? new RemoteAudio(send) : new RemoteAudioClient(send);
  const spatial = host ? new RemoteSpatial(send) : new RemoteSpatialClient(send);
  const state = host
    ? {
        isHost: true,
        campaign: { settings: { radioBitrate: 96000 }, audio: { tracks: [], sfx: [] } },
        scene: () => ({ tokens: spatial._tokens }),
        part: (connId) => ({ name: spatial._playerNames.get(connId) || 'Jogador' }),
        view: null,
      }
    : { isHost: false, view: { audio: { track: null, transmit: false } } };
  return { role, audio, spatial, state, _sig: null };
}

// aplica um snapshot da janela principal aos stubs.
// devolve 'structural' (listas/bitrate mudaram → reconstruir o painel) ou
// 'light' (só valores → syncAudioUI) — o chamador decide como renderizar.
export function applySnap(ctx, s) {
  if (ctx.role === 'client') {
    ctx.audio.radioVol = s.radio.vol;
    ctx.audio.radioMuted = !!s.radio.muted;
    ctx.state.view.audio = { track: s.radio.track || null, transmit: !!s.radio.transmit };
    ctx.spatial.settings = { ...s.spatial };
    return 'light';
  }
  const sig = JSON.stringify([s.tracks, s.sfx, s.bitrate]);
  const structural = ctx._sig !== sig;
  ctx._sig = sig;
  const A = ctx.audio;
  A.tracks = (s.tracks || []).map(t => ({ id: t.id, name: t.name, hash: t.hash, vol: t.vol ?? 1 }));
  A.sfx = (s.sfx || []).map(x => ({ id: x.id, name: x.name, hash: x.hash }));
  A.current = s.current;
  A.repeat = !!s.repeat; A.shuffle = !!s.shuffle;
  A.volumes = { ...s.volumes }; A.mutes = { ...s.mutes };
  A.transmitOn = !!s.transmitOn; A._capture = s.capturing ? {} : null;
  A._playing = !!s.playing;
  A._elx.loop = A.repeat && A.tracks.length === 1;
  ctx.state.campaign.settings.radioBitrate = s.bitrate;
  const S = ctx.spatial;
  S.active.clear(); S.lastAudit.clear(); S._tokens = []; S._playerNames = new Map();
  for (const snd of s.spatial || []) {
    S.active.set(snd.id, { tokenId: snd.tokenId, loop: !!snd.loop });
    S._tokens.push({ id: snd.tokenId, name: snd.tokenName });
    const m = new Map();
    for (const r of snd.rows || []) {
      S._playerNames.set(r.connId, r.name);
      m.set(r.connId, { audible: !!r.audible, vol: r.vol || 0, cutoff: r.cutoff || 0 });
    }
    S.lastAudit.set(snd.id, m);
  }
  return structural ? 'structural' : 'light';
}

// tick: progresso, medidores e estado de toque (chegam ~3×/s)
export function applyTick(ctx, m) {
  if (ctx.role === 'client') return;
  const A = ctx.audio;
  A._playing = !!m.playing;
  A._elx.paused = !A._playing;
  if (m.pos != null && m.dur > 0) { A._elx.src = 'remote'; A._elx.currentTime = m.pos; A._elx.duration = m.dur; }
  else { A._elx.src = null; A._elx.currentTime = 0; A._elx.duration = 0; }
  if (m.levels) A._levels = { master: m.levels.master || 0, music: m.levels.music || 0, sfx: m.levels.sfx || 0 };
}
