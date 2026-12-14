// audio.js — rádio do mestre: arquivos locais, captura de aba, efeitos, mixagem e transmissão
import { App, uid } from './util.js';

export class AudioEngine {
  constructor(isHost) {
    this.isHost = isHost;
    this.ctx = null;
    this.transmitOn = true;
    this.tracks = [];          // [{id,name,hash,loopEl}]
    this.sfx = [];             // [{id,name,hash,buf}]
    this.current = -1;
    this.repeat = false;
    this.shuffle = false;
    this.volumes = { master: 0.9, music: 0.9, sfx: 0.9, monitor: 0.35 };
    this.mutes = { master: false, music: false, sfx: false, monitor: false };
    this._els = [null, null];  // dois <audio> para crossfade
    this._activeEl = 0;
    this._capture = null;
    this._meter = null;
    this._rafMeter = null;
    // cliente
    this.radioEl = null;
    this.radioVol = 0.9;
    this.radioMuted = false;
  }

  async ensureCtx() {
    if (!this.isHost) return null;
    if (this.ctx) return this.ctx;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.musicGain = ctx.createGain();
    this.sfxGain = ctx.createGain();
    this.captureGain = ctx.createGain();
    this.monitorGain = ctx.createGain();
    this.msd = ctx.createMediaStreamDestination();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.musicGain.connect(this.master);
    this.sfxGain.connect(this.master);
    this.captureGain.connect(this.master);
    this.master.connect(this.analyser);
    this.master.connect(this.msd);
    this.monitorGain.gain.value = this.volumes.monitor;
    this.analyser.connect(this.monitorGain);
    this.monitorGain.connect(ctx.destination);
    this.applyVolumes();
    if (this.transmitOn) App.net?.setRadioStream?.(this.msd.stream, App.state.campaign?.settings?.radioBitrate || 96000);
    this._meterData = new Uint8Array(this.analyser.frequencyBinCount);
    // medidores por canal (o que sai no master + o que cada barramento está produzindo)
    const mkMeter = (node) => { const an = ctx.createAnalyser(); an.fftSize = 256; node.connect(an); return { an, data: new Uint8Array(an.frequencyBinCount) }; };
    this._meters = { master: { an: this.analyser, data: this._meterData }, music: mkMeter(this.musicGain), sfx: mkMeter(this.sfxGain) };
    return ctx;
  }

  applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = this.mutes.master ? 0 : this.volumes.master;
    this.musicGain.gain.value = this.mutes.music ? 0 : this.volumes.music;
    this.sfxGain.gain.value = this.mutes.sfx ? 0 : this.volumes.sfx;
    this.monitorGain.gain.value = this.mutes.monitor ? 0 : this.volumes.monitor;
  }
  setVolume(kind, v) {
    this.volumes[kind] = v;
    this.applyVolumes();
    App.ui?.refreshAudioState();
  }
  setMute(kind, on) {
    this.mutes[kind] = !!on;
    this.applyVolumes();
    App.ui?.syncAudioUI();
  }
  toggleMute(kind) { this.setMute(kind, !this.mutes[kind]); return this.mutes[kind]; }
  resetMix() { // mixagem de fábrica
    this.volumes = { master: 0.9, music: 0.9, sfx: 0.9, monitor: 0.35 };
    this.mutes = { master: false, music: false, sfx: false, monitor: false };
    this.applyVolumes();
    App.ui?.syncAudioUI();
  }

  // ---------- faixas (arquivos locais) ----------
  async addTrack(file) {
    const rec = await App.storage.putAsset(file, 'audio', { name: file.name });
    this.addTrackRef({ id: uid('tr'), name: file.name.replace(/\.[^.]+$/, ''), hash: rec.hash, vol: 1 });
  }
  // referência já gravada no IndexedDB (usada pelo painel em janela separada,
  // que grava o asset pela própria conexão e manda só o registro)
  addTrackRef(ref) {
    this.tracks.push({ id: ref.id, name: ref.name, hash: ref.hash, vol: ref.vol ?? 1 });
    this._persistAudio();
    App.ui?.rebuildAudioList('tracks');
  }
  _persistAudio() { // lista de faixas e efeitos salva na campanha (excluir antes só valia até recarregar)
    App.state.campaign.audio = App.state.campaign.audio || { tracks: [], sfx: [] };
    App.state.campaign.audio.tracks = this.tracks.map(t => ({ id: t.id, name: t.name, hash: t.hash, vol: t.vol ?? 1 }));
    App.state.campaign.audio.sfx = this.sfx.map(s => ({ id: s.id, name: s.name, hash: s.hash }));
    App.state.markDirty();
  }
  removeTrack(i) {
    if (i < 0 || i >= this.tracks.length) return;
    this.tracks.splice(i, 1);
    if (this.current === i) this.current = -1; else if (this.current > i) this.current--; // o índice da faixa tocando acompanha a lista
    this._persistAudio();
  }
  removeSfx(id) { this.sfx = this.sfx.filter(x => x.id !== id); this._persistAudio(); }
  trackUrl(i) { return App.assets.getUrlSync(this.tracks[i].hash); }
  setTrackVol(i, v) { // volume individual da faixa (se for a que está tocando, ajusta na hora)
    const t = this.tracks[i]; if (!t) return;
    t.vol = v;
    this._persistAudio();
    const elx = this._els[this._activeEl];
    if (this.current === i && elx?._gain && this.ctx) {
      elx._gain.gain.cancelScheduledValues(this.ctx.currentTime);
      elx._gain.gain.setTargetAtTime(Math.max(0.0001, v), this.ctx.currentTime, 0.25);
    }
    App.ui?.syncAudioUI();
  }

  async play(i) {
    const ctx = await this.ensureCtx();
    if (ctx.state === 'suspended') await ctx.resume();
    if (i < 0 || i >= this.tracks.length) return;
    const prev = this._els[this._activeEl];
    const nextEl = this._els[1 - this._activeEl];
    const url = await App.assets.getUrl(this.tracks[i].hash);
    if (!nextEl) {
      const a = new Audio(); a.crossOrigin = 'anonymous';
      this._els[1 - this._activeEl] = a;
    }
    const el = this._els[1 - this._activeEl];
    el.src = url;
    el.loop = this.repeat && this.tracks.length === 1;
    el.onended = () => { if (this.repeat || this.shuffle) this.next(); else this.broadcastState(); };
    const src = el._src || (el._src = this.ctx.createMediaElementSource(el));
    const tv = Math.max(0.0001, this.tracks[i].vol ?? 1); // alvo do crossfade = volume da faixa
    if (!el._gain) { // a cadeia nasce com ganho (sem "estalo" de volume cheio no início)
      el._gain = this.ctx.createGain(); el._gain.gain.value = 0.0001;
      src.connect(el._gain); el._gain.connect(this.musicGain);
    }
    clearTimeout(el._pauseT); // um pause agendado de uma troca anterior não pode calar esta faixa
    el._gain.gain.cancelScheduledValues(this.ctx.currentTime);
    el._gain.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    el.volume = 1;
    try { await el.play(); } catch (e) {}
    const t = this.ctx.currentTime;
    el._gain.gain.setValueAtTime(0.0001, t);
    el._gain.gain.linearRampToValueAtTime(tv, t + 2); // fade in / crossfade 2 s
    if (prev && !prev.paused) {
      if (prev._gain) { prev._gain.gain.cancelScheduledValues(t); prev._gain.gain.setValueAtTime(prev._gain.gain.value, t); prev._gain.gain.linearRampToValueAtTime(0.0001, t + 2); }
      clearTimeout(prev._pauseT);
      prev._pauseT = setTimeout(() => { prev.pause(); }, 2100);
    }
    this._activeEl = 1 - this._activeEl;
    this.current = i;
    this.broadcastState();
    App.ui?.syncAudioUI();
  }
  pause() { const el = this._els[this._activeEl]; if (el) el.pause(); this.broadcastState(); App.ui?.syncAudioUI(); }
  resume() { const el = this._els[this._activeEl]; if (el) el.play().catch(() => {}); this.broadcastState(); App.ui?.syncAudioUI(); }
  playing() { const el = this._els[this._activeEl]; return !!(el && !el.paused); }
  setRepeat(b) { this.repeat = !!b; const elx = this._els[this._activeEl]; if (elx) elx.loop = this.repeat && this.tracks.length === 1; }
  setShuffle(b) { this.shuffle = !!b; }
  // progresso da faixa atual (para o painel em janela separada)
  progress() {
    const elx = this._els[this._activeEl];
    if (!elx || !elx.src || !isFinite(elx.duration) || elx.duration <= 0) return null;
    return { pos: elx.currentTime, dur: elx.duration };
  }
  levels() { return { master: this.levelOf('master'), music: this.levelOf('music'), sfx: this.levelOf('sfx') }; }
  pauseMusic() { if (this.playing()) { this._pausedByBreak = true; this.pause(); } } // usado pela pausa do intervalo
  resumeMusic() { if (this._pausedByBreak) { this._pausedByBreak = false; this.resume(); } } // só retoma o que o intervalo pausou
  next() {
    if (!this.tracks.length) return;
    let i;
    if (this.shuffle) i = Math.floor(Math.random() * this.tracks.length);
    else i = (this.current + 1) % this.tracks.length;
    this.play(i);
  }
  prevTrack() { if (this.tracks.length) this.play((this.current - 1 + this.tracks.length) % this.tracks.length); }

  // ---------- efeitos ----------
  async addSfx(file) {
    const rec = await App.storage.putAsset(file, 'audio', { name: file.name });
    this.addSfxRef({ id: uid('sfx'), name: file.name.replace(/\.[^.]+$/, ''), hash: rec.hash });
  }
  addSfxRef(ref) { // idem addTrackRef: registro de asset já gravado
    this.sfx.push({ id: ref.id, name: ref.name, hash: ref.hash });
    this._persistAudio();
    App.ui?.rebuildAudioList('sfx');
  }
  async playSfx(id) {
    const ctx = await this.ensureCtx();
    if (ctx.state === 'suspended') await ctx.resume();
    const s = this.sfx.find(x => x.id === id); if (!s) return;
    if (!s.buf) {
      const rec = await App.storage.getAsset(s.hash);
      if (!rec) return;
      s.buf = await ctx.decodeAudioData(await rec.blob.arrayBuffer());
    }
    const src = ctx.createBufferSource();
    src.buffer = s.buf; src.connect(this.sfxGain); src.start();
  }

  // ---------- captura de aba/sistema ----------
  async captureTab() {
    const ctx = await this.ensureCtx();
    if (this._capture) { this.stopCapture(); return; }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      stream.getVideoTracks().forEach(t => t.stop());
      if (!stream.getAudioTracks().length) { App.ui?.toast('Nenhum áudio na captura — marque "compartilhar áudio da aba" (Chrome/Edge).', 'warn', 5000); stream.getTracks().forEach(t => t.stop()); return; }
      this._capture = stream;
      this._captureSrc = ctx.createMediaStreamSource(stream);
      this._captureSrc.connect(this.captureGain);
      App.ui?.toast('Captura de aba ativa.', 'ok');
      App.ui?.syncAudioUI();
    } catch (e) { App.ui?.toast('Captura cancelada ou não suportada neste navegador.', 'warn'); }
  }
  stopCapture() {
    if (this._capture) { this._capture.getTracks().forEach(t => t.stop()); this._capture = null; this._captureSrc?.disconnect(); App.ui?.syncAudioUI(); }
  }

  // ---------- transmissão ----------
  setTransmit(on) {
    this.transmitOn = on;
    this.ensureCtx().then(() => {
      try {
        if (on) this.master.connect(this.msd);
        else this.master.disconnect(this.msd);
      } catch (e) {}
      this.broadcastState();
      App.ui?.syncAudioUI();
    });
  }
  setBitrate(b) {
    App.state.campaign.settings.radioBitrate = b;
    App.state.markDirty();
    App.net?.setBitrate?.(b);
    App.ui?.toast(`Rádio a ${b / 1000} kbps por jogador.`, 'info');
  }
  broadcastState() { if (App.state.isHost) App.state.broadcast({ k: 'audio.state', transmit: this.transmitOn && this.playing(), track: this.tracks[this.current]?.name || null, capturing: !!this._capture }); }
  stateMsg() { return { k: 'audio.state', transmit: this.transmitOn && this.playing(), track: this.tracks[this.current]?.name || null, capturing: !!this._capture }; }
  level() {
    return this.levelOf('master');
  }
  levelOf(kind) { // medidor por canal: master = o que sai; music/sfx = produção do barramento
    const m = this._meters?.[kind];
    if (!m || !m.an || typeof m.an.getByteFrequencyData !== 'function') return 0;
    m.an.getByteFrequencyData(m.data);
    let sum = 0; for (const v of m.data) sum += v;
    return (m.data.length ? sum / m.data.length : 0) / 255;
  }
  onSceneChange() { /* a rádio continua entre cenas */ }

  // ---------- cliente ----------
  setRadioStream(stream) {
    if (this.radioEl) { this.radioEl.srcObject = stream; this.radioEl.play().catch(() => {}); return; }
    const a = new Audio();
    a.srcObject = stream; a.volume = this.radioVol; a.autoplay = true;
    a.play().catch(() => {}); // o clique em "Entrar na mesa" destravou o áudio
    this.radioEl = a;
  }
  setRadioVolume(v) { this.radioVol = v; if (this.radioEl) this.radioEl.volume = v; }
  setRadioMuted(m) { this.radioMuted = m; if (this.radioEl) this.radioEl.muted = m; }
  playLocalWarn() {
    try {
      const ctx = this._warnCtx || (this._warnCtx = new (window.AudioContext || window.webkitAudioContext)());
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; g.gain.value = 0.15;
      o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + 0.18);
      setTimeout(() => { const o2 = ctx.createOscillator(); o2.frequency.value = 660; o2.connect(g); o2.start(); o2.stop(ctx.currentTime + 0.18); }, 220);
    } catch (e) {}
  }
}
