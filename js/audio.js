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
    return ctx;
  }

  applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = this.volumes.master;
    this.musicGain.gain.value = this.volumes.music;
    this.sfxGain.gain.value = this.volumes.sfx;
    this.monitorGain.gain.value = this.volumes.monitor;
  }
  setVolume(kind, v) {
    this.volumes[kind] = v;
    this.applyVolumes();
    App.ui?.refreshAudioState();
  }

  // ---------- faixas (arquivos locais) ----------
  async addTrack(file) {
    const rec = await App.storage.putAsset(file, 'audio', { name: file.name });
    this.tracks.push({ id: uid('tr'), name: file.name.replace(/\.[^.]+$/, ''), hash: rec.hash });
    App.state.campaign.audio = App.state.campaign.audio || { tracks: [], sfx: [] };
    App.state.campaign.audio.tracks = this.tracks.map(t => ({ id: t.id, name: t.name, hash: t.hash }));
    App.state.markDirty();
    App.ui?.refreshAudioPanel();
  }
  _persistAudio() { // lista de faixas e efeitos salva na campanha (excluir antes só valia até recarregar)
    App.state.campaign.audio = App.state.campaign.audio || { tracks: [], sfx: [] };
    App.state.campaign.audio.tracks = this.tracks.map(t => ({ id: t.id, name: t.name, hash: t.hash }));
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
    el._gain.gain.linearRampToValueAtTime(1, t + 2); // fade in / crossfade 2 s
    if (prev && !prev.paused) {
      if (prev._gain) { prev._gain.gain.cancelScheduledValues(t); prev._gain.gain.setValueAtTime(prev._gain.gain.value, t); prev._gain.gain.linearRampToValueAtTime(0.0001, t + 2); }
      clearTimeout(prev._pauseT);
      prev._pauseT = setTimeout(() => { prev.pause(); }, 2100);
    }
    this._activeEl = 1 - this._activeEl;
    this.current = i;
    this.broadcastState();
    App.ui?.refreshAudioPanel();
  }
  pause() { const el = this._els[this._activeEl]; if (el) el.pause(); this.broadcastState(); }
  resume() { const el = this._els[this._activeEl]; if (el) el.play().catch(() => {}); this.broadcastState(); }
  playing() { const el = this._els[this._activeEl]; return !!(el && !el.paused); }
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
    this.sfx.push({ id: uid('sfx'), name: file.name.replace(/\.[^.]+$/, ''), hash: rec.hash });
    App.state.campaign.audio = App.state.campaign.audio || { tracks: [], sfx: [] };
    App.state.campaign.audio.sfx = this.sfx.map(s => ({ id: s.id, name: s.name, hash: s.hash }));
    App.state.markDirty();
    App.ui?.refreshAudioPanel();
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
      App.ui?.refreshAudioPanel();
    } catch (e) { App.ui?.toast('Captura cancelada ou não suportada neste navegador.', 'warn'); }
  }
  stopCapture() {
    if (this._capture) { this._capture.getTracks().forEach(t => t.stop()); this._capture = null; this._captureSrc?.disconnect(); App.ui?.refreshAudioPanel(); }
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
      App.ui?.refreshAudioPanel();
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
    if (!this.analyser) return 0;
    this.analyser.getByteFrequencyData(this._meterData);
    let sum = 0; for (const v of this._meterData) sum += v;
    return sum / this._meterData.length / 255;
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
