// net.js — PeerJS em estrela, sinalização manual (reserva), modo Radmin VPN, rádio
import { App, uuid4 } from './util.js';

const STUN = { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] };

// ---------- interface comum de conexão ----------
// conn = { id, role, send(msg), close(), onMessage(fn), onOpen, onClose, pc, meta:{...} }

function makeConn(id, sendFn, closer, pc) {
  const c = { id, send: sendFn, close: closer, pc: pc || null, onMsg: null, onClosed: null, meta: { rtt: null, path: null, audioReady: false, isMobile: false } };
  c._handle = (data) => { try { c.onMsg && c.onMsg(data); } catch (e) { console.error('net handler', e); } };
  return c;
}

// ---------- Host ----------
export class HostNet {
  constructor() {
    this.peer = null;
    this.conns = new Map();   // connId -> conn
    this.onMessage = null;    // (connId, msg)
    this.onOpen = null;       // (connId)
    this.onClose = null;      // (connId)
    this.roomId = null;
    this.manual = false;
    this.manualOffers = new Map(); // code -> {pc, dc}
    this._radioStreams = new Map(); // connId -> MediaConnection
    this.radioStream = null;
    this.bitrate = 96000;
  }

  async start(opts = {}) {
    // opts: {roomId, radminIp, vpnOnly, manual}
    this.manual = !!opts.manual;
    this.radminIp = opts.radminIp || '';
    const stored = await App.storage.kvGet('hostRoomId');
    this.roomId = opts.roomId || stored || 'vtt-' + Math.random().toString(36).slice(2, 8);
    if (this.manual) { this.roomId = this.roomId + '-m'; return this.roomId; }

    const config = { iceServers: opts.vpnOnly ? [] : [STUN] };
    const peerOpts = { debug: 0, config };
    if (this.radminIp) {
      peerOpts.sdpTransform = (sdp) => this._injectRadmin(sdp, this.radminIp);
    }
    return new Promise((resolve, reject) => {
      const tryId = (id, attempt = 0) => {
        const p = new Peer(id, peerOpts);
        this.peer = p;
        const to = setTimeout(() => { if (!this.opened) { if (attempt < 3) { p.destroy(); tryId('vtt-' + Math.random().toString(36).slice(2, 8), attempt + 1); } else reject(new Error('broker')); } }, 8000);
        p.on('open', () => {
          clearTimeout(to); this.opened = true;
          this.roomId = id;
          App.storage.kvSet('hostRoomId', id);
          resolve(id);
        });
        p.on('connection', (dc) => this._attachData(dc));
        p.on('call', (call) => this._attachCall(call));
        p.on('error', (err) => {
          if (err.type === 'unavailable-id') {
            clearTimeout(to);
            if (attempt < 2) {
              setTimeout(() => { try { p.destroy(); } catch (e) {} tryId('vtt-' + Math.random().toString(36).slice(2, 8), attempt + 1); }, 2000);
            }
            else { this.altId = 'vtt-' + Math.random().toString(36).slice(2, 8); try { p.destroy(); } catch (e) {} tryId(this.altId, 99); }
          } else if (!this.opened) { /* broker fora? o timeout acima cuida */ }
        });
        p.on('disconnected', () => { try { if (!p.destroyed && !p.closed) p.reconnect(); } catch (e) {} });
      };
      tryId(this.roomId);
    });
  }

  _injectRadmin(sdp, ip) {
    // clona um candidato host UDP trocando o IP pelo IP Radmin
    const lines = sdp.split('\r\n');
    let tmpl = null, idx = -1;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith('a=candidate:') && l.includes(' typ host') && l.includes(' udp ')) {
        const parts = l.slice(12).split(' ');
        if (parts.length > 4 && !parts[4].endsWith('.local')) { tmpl = parts; idx = i; break; }
      }
    }
    if (tmpl) {
      const foundation = 100 + Math.floor(Math.random() * 800);
      const cand = `a=candidate:${foundation} 1 udp ${tmpl[3] || 1} ${ip} ${tmpl[5]} typ host generation 0`;
      lines.splice(idx + 1, 0, cand);
    }
    return lines.join('\r\n');
  }

  _attachData(dc) {
    const conn = makeConn(dc.peer, (m) => { try { dc.send(m); } catch (e) {} }, () => dc.close(), dc.peerConnection);
    this.conns.set(dc.peer, conn);
    dc.on('data', (d) => this.onMessage && this.onMessage(conn.id, d));
    dc.on('open', () => { this.onOpen && this.onOpen(conn.id); this._detectPath(conn); if (this.radioStream) this._callOne(conn.id); });
    dc.on('close', () => this._drop(conn.id));
    dc.on('error', () => this._drop(conn.id));
    conn.dcRef = dc;
  }

  _attachCall(call) { // jogador devolvendo? não usado (host inicia chamadas)
    call.answer();
  }

  async _detectPath(conn) {
    try {
      const pc = conn.dcRef?.peerConnection;
      if (!pc) return;
      const stats = await pc.getStats();
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) {
          const remote = stats.get(r.remoteCandidateId);
          const ip = remote?.address || remote?.ip || '';
          conn.meta.path = ip.startsWith('26.') ? 'vpn' : 'net';
        }
      });
    } catch (e) {}
  }

  broadcast(msg, filter = null) {
    for (const [id, c] of this.conns) {
      if (!filter || filter(id, c)) { try { c.send(msg); } catch (e) {} }
    }
  }
  send(connId, msg) { const c = this.conns.get(connId); if (c) c.send(msg); }
  drop(connId) { const c = this.conns.get(connId); if (c) { c.close(); this._drop(connId); } }

  _drop(connId) {
    if (!this.conns.has(connId)) return;
    this.conns.delete(connId);
    this._radioStreams.delete(connId);
    this.onClose && this.onClose(connId);
  }

  // ---------- rádio ----------
  setRadioStream(stream, bitrate = 96000) { this.radioStream = stream; this.bitrate = bitrate; this._pushRadio(); }
  setBitrate(b) { this.bitrate = b; this._pushRadio(); }

  _pushRadio() {
    if (!this.radioStream || !this.peer) return;
    for (const [connId, c] of this.conns) {
      if (c.meta?.role === 'spectator' || c.meta?.role === 'player') this._callOne(connId);
    }
  }
  _callOne(connId) {
    if (!this.radioStream) return;
    if (this._radioStreams.has(connId)) return;
    try {
      const call = this.peer.call(connId, this.radioStream);
      this._radioStreams.set(connId, call);
      call.on('close', () => this._radioStreams.delete(connId));
      call.on('error', () => this._radioStreams.delete(connId));
      setTimeout(async () => {
        try {
          const pc = call.peerConnection;
          if (!pc) return;
          for (const s of pc.getSenders()) {
            if (s.track?.kind === 'audio') {
              const p = s.getParameters();
              p.encodings = p.encodings || [{}];
              p.encodings[0].maxBitrate = this.bitrate;
              p.encodings[0].priority = 'high';
              await s.setParameters(p).catch(() => {});
            }
          }
        } catch (e) {}
      }, 1500);
    } catch (e) {}
  }

  // ---------- sinalização manual (Sala sem broker) ----------
  async manualNewPlayer() {
    return new Promise((resolve) => {
      const pc = new RTCPeerConnection({ iceServers: [STUN] }); // sem broker, mas com STUN para internet
      const dc = pc.createDataChannel('vtt', { ordered: true });
      const conn = makeConn('manual-' + Math.random().toString(36).slice(2, 8), (m) => { try { dc.send(JSON.stringify(m)); } catch (e) {} }, () => pc.close(), pc);
      dc.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch (_) { return; } this.onMessage && this.onMessage(conn.id, m); };
      dc.onopen = () => { this.conns.set(conn.id, conn); this.onOpen && this.onOpen(conn.id); resolve({ code: null, connId: conn.id }); };
      conn.dcRef = { peerConnection: pc };
      pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') { this.conns.delete(conn.id); this.onClose && this.onClose(conn.id); } };
      const done = async () => {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await this._waitIce(pc);
        const code = btoa(JSON.stringify({ t: 'o', sdp: pc.localDescription.sdp }));
        resolve({ code, connId: conn.id });
      };
      this.manualOffers.set(conn.id, { pc, conn, done, answer: null });
      done();
    });
  }
  manualAcceptAnswer(connId, answerCode) {
    const entry = this.manualOffers.get(connId);
    if (!entry) return false;
    try {
      const data = JSON.parse(atob(answerCode.trim()));
      if (data.t !== 'a') return false;
      entry.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
      return true;
    } catch (e) { return false; }
  }
  _waitIce(pc) {
    return new Promise((res) => {
      if (pc.iceGatheringState === 'complete') return res();
      const to = setTimeout(res, 2500);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(to); res(); } });
    });
  }
}

// ---------- Cliente (jogador/espectador) ----------
export class ClientNet {
  constructor() {
    this.conn = null; // para o mestre
    this.onMessage = null;
    this.onOpen = null;
    this.onClose = null;
    this.onStatus = null; // ('connecting'|'open'|'closed'|'error', detail)
    this._reconnectTimer = null;
    this._wantConnected = false;
    this.hostId = null;
    this._callAnswered = new Set();
  }

  connect(hostId, opts = {}) {
    this.hostId = hostId;
    this._wantConnected = true;
    this._peerOpts = opts;
    this._connect();
  }

  _connect() {
    this.onStatus && this.onStatus('connecting');
    clearTimeout(this._slowTimer);
    this._slowTimer = setTimeout(() => { if (!this.conn) this.onStatus && this.onStatus('error', 'Não conectou em 20 s: a rede pode bloquear conexões diretas (CGNAT ou firewall). Tente outra rede (ex.: dados móveis), o Radmin VPN ou peça ao mestre a sala sem broker.'); }, 20000);
    const peer = new Peer({ debug: 0, config: { iceServers: [STUN] } });
    this.peer = peer;
    let opened = false;
    peer.on('open', (id) => {
      opened = true;
      const dc = peer.connect(this.hostId, { reliable: true });
      this._attach(dc);
    });
    peer.on('error', (err) => {
      if (err.type === 'peer-unavailable') this.onStatus && this.onStatus('error', 'A mesa não está aberta (mestre offline?).');
      else if (!opened) this.onStatus && this.onStatus('error', 'Falha na conexão com o servidor de sinalização.');
    });
    peer.on('disconnected', () => { try { if (!peer.destroyed) peer.reconnect(); } catch (e) {} });
    peer.on('call', (call) => {
      call.answer();
      call.on('stream', (stream) => {
        this.onRadio && this.onRadio(stream);
      });
    });
  }

  _attach(dc) {
    const conn = makeConn('host', (m) => { try { dc.send(m); } catch (e) {} }, () => dc.close(), dc.peerConnection);
    this.conn = conn;
    dc.on('data', (d) => this.onMessage && this.onMessage(d));
    dc.on('open', async () => {
      clearTimeout(this._slowTimer);
      this.onOpen && this.onOpen();
      this.onStatus && this.onStatus('open');
      this._detectPath(dc);
    });
    dc.on('close', () => this._closed());
    dc.on('error', () => this._closed());
  }

  async _detectPath(dc) {
    try {
      const pc = dc.peerConnection;
      const stats = await pc.getStats();
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) {
          const remote = stats.get(r.remoteCandidateId);
          const ip = remote?.address || remote?.ip || '';
          this.path = ip.startsWith('26.') ? 'vpn' : 'net';
          this.onPath && this.onPath(this.path);
        }
      });
    } catch (e) {}
  }

  _closed() {
    if (this.conn) { this.conn = null; this.onClose && this.onClose(); }
    this.onStatus && this.onStatus('closed');
    if (this._wantConnected && !this._manual) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = setTimeout(() => {
        if (!this._wantConnected) return;
        try { this.peer?.destroy(); } catch (e) {}
        this._connect();
      }, 3000);
    }
  }

  send(msg) { if (this.conn) this.conn.send(msg); }

  disconnect() {
    this._wantConnected = false;
    clearTimeout(this._reconnectTimer);
    try { this.peer?.destroy(); } catch (e) {}
    this.conn = null;
  }

  // ---------- sinalização manual ----------
  async manualConnect(offerCode) {
    return new Promise(async (resolve, reject) => {
      try {
        const data = JSON.parse(atob(offerCode.trim()));
        if (data.t !== 'o') return reject(new Error('Código inválido'));
        this._manual = true; // reconexão é manual: não tenta o broker
        const pc = new RTCPeerConnection({ iceServers: [STUN] });
        pc.ondatachannel = (e) => {
          const dc = e.channel;
          const conn = makeConn('host', (m) => { try { dc.send(JSON.stringify(m)); } catch (er) {} }, () => pc.close(), pc);
          this.conn = conn;
          dc.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (_) { return; } this.onMessage && this.onMessage(m); };
          dc.onopen = () => { this.onOpen && this.onOpen(); this.onStatus && this.onStatus('open'); resolve(); };
          dc.onclose = () => this._closed();
        };
        pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') this._closed(); }; // 'disconnected' transitório se recupera sozinho
        await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await new Promise((res) => {
          if (pc.iceGatheringState === 'complete') return res();
          const to = setTimeout(res, 2500);
          pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(to); res(); } });
        });
        resolve(btoa(JSON.stringify({ t: 'a', sdp: pc.localDescription.sdp })));
      } catch (e) { reject(e); }
    });
  }
}
