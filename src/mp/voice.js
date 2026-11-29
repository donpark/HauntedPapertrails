// Positional voice. Every pair of players shares one WebRTC audio connection (a mesh: fine for a handful of people;
// beyond ~6 use an SFU such as LiveKit). Signalling goes through the room server ('rtc' frames).
//
// Each remote voice runs through a Web Audio HRTF PannerNode placed at the speaker's body (or ghost) every frame;
// the listener sits at your own body and faces into the screen (camera right = your right ear). So a rabbit to the
// left of you on the page sounds to your left, and a tree two tiles away sounds two tiles away.
//
// Connection rule (no offer glare): the player with the smaller uid makes the offer and creates the one audio
// transceiver; the other answers on it. The microphone track is swapped in with replaceTrack, so muting or granting
// the microphone later needs no renegotiation.
import { CONFIG } from '../core/config.js';

export function createVoice({ net, myUid }) {
  const V = CONFIG.mp.voice;
  const peers = new Map(); // uid -> peer
  let ctx = null;
  let localStream = null;
  let localTrack = null;
  let micOn = true;
  let micState = 'off'; // 'off' | 'asking' | 'on' | 'denied' | 'none'
  let localAnalyser = null;
  let localLevel = 0;
  const buf = new Float32Array(512);

  // ---- audio graph ---------------------------------------------------------------------------------------------------
  function ensureContext() {
    if (ctx) { if (ctx.state !== 'running') ctx.resume().catch(() => {}); return ctx; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    ctx.resume().catch(() => {});
    for (const p of peers.values()) if (p.stream && !p.panner) wire(p);
    if (localStream && !localAnalyser) wireLocal();
    return ctx;
  }
  function wireLocal() {
    if (!ctx || !localStream) return;
    const src = ctx.createMediaStreamSource(localStream);
    localAnalyser = ctx.createAnalyser();
    localAnalyser.fftSize = 512;
    src.connect(localAnalyser); // measured only, never played back
  }
  function wire(p) {
    if (!ctx || !p.stream || p.panner) return;
    // Chrome only feeds a remote WebRTC stream into Web Audio while a media element also plays it (muted)
    p.el = new Audio();
    p.el.muted = true;
    p.el.srcObject = p.stream;
    p.el.play().catch(() => {});
    p.src = ctx.createMediaStreamSource(p.stream);
    p.analyser = ctx.createAnalyser();
    p.analyser.fftSize = 512;
    p.panner = ctx.createPanner();
    p.panner.panningModel = 'HRTF';
    p.panner.distanceModel = 'inverse';
    p.panner.refDistance = V.refDistance;
    p.panner.rolloffFactor = V.rolloff;
    p.panner.maxDistance = V.maxDistance;
    p.gain = ctx.createGain();
    p.src.connect(p.analyser);
    p.src.connect(p.panner).connect(p.gain).connect(ctx.destination);
  }
  function level(analyser) {
    analyser.getFloatTimeDomainData(buf);
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return Math.sqrt(s / buf.length);
  }

  // ---- microphone ------------------------------------------------------------------------------------------------
  async function askMic() {
    if (micState === 'asking' || micState === 'on') return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { micState = 'none'; return; }
    micState = 'asking';
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      localTrack = localStream.getAudioTracks()[0] || null;
      if (localTrack) localTrack.enabled = micOn;
      micState = 'on';
      if (ctx) wireLocal();
      for (const p of peers.values()) if (p.tr) p.tr.sender.replaceTrack(localTrack).catch(() => {});
    } catch (err) {
      micState = 'denied';
      console.warn('[mp] microphone:', err.message);
    }
  }

  // ---- peers -----------------------------------------------------------------------------------------------------
  const send = (to, data) => net.send('rtc', { to, data });
  function makePeer(uid) {
    const pc = new RTCPeerConnection({ iceServers: V.ice });
    const p = { uid, pc, tr: null, stream: null, el: null, src: null, analyser: null, panner: null, gain: null, level: 0, queue: [], remoteSet: false };
    pc.onicecandidate = (e) => { if (e.candidate) send(uid, { ice: e.candidate.toJSON() }); };
    pc.ontrack = (e) => {
      p.stream = e.streams[0] || new MediaStream([e.track]);
      if (ctx) wire(p);
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') { drop(uid); if (net.open) connect(uid); } };
    peers.set(uid, p);
    return p;
  }
  async function connect(uid) {
    if (!V.enabled || uid === myUid() || peers.has(uid) || typeof RTCPeerConnection === 'undefined') return;
    if (!(myUid() < uid)) return; // the other side offers
    const p = makePeer(uid);
    p.tr = p.pc.addTransceiver('audio', { direction: 'sendrecv' });
    if (localTrack) await p.tr.sender.replaceTrack(localTrack).catch(() => {});
    const offer = await p.pc.createOffer();
    await p.pc.setLocalDescription(offer);
    send(uid, { sdp: p.pc.localDescription.toJSON() });
  }
  function drop(uid) {
    const p = peers.get(uid);
    if (!p) return;
    peers.delete(uid);
    try { p.pc.close(); } catch { /* closed */ }
    if (p.el) { p.el.srcObject = null; }
    if (p.src) p.src.disconnect();
    if (p.gain) p.gain.disconnect();
  }
  async function flush(p) { for (const c of p.queue.splice(0)) await p.pc.addIceCandidate(c).catch(() => {}); }

  net.on('rtc', async ({ from, data }) => {
    if (!V.enabled || !data) return;
    let p = peers.get(from);
    try {
      if (data.sdp) {
        if (data.sdp.type === 'offer') {
          if (p) drop(from); // a fresh offer: the other side restarted
          p = makePeer(from);
          await p.pc.setRemoteDescription(data.sdp);
          p.remoteSet = true;
          p.tr = p.pc.getTransceivers().find((t) => t.receiver.track && t.receiver.track.kind === 'audio') || p.pc.getTransceivers()[0];
          if (p.tr) { p.tr.direction = 'sendrecv'; if (localTrack) await p.tr.sender.replaceTrack(localTrack).catch(() => {}); }
          const answer = await p.pc.createAnswer();
          await p.pc.setLocalDescription(answer);
          send(from, { sdp: p.pc.localDescription.toJSON() });
          await flush(p);
        } else if (p && data.sdp.type === 'answer') {
          await p.pc.setRemoteDescription(data.sdp);
          p.remoteSet = true;
          await flush(p);
        }
      } else if (data.ice) {
        if (!p) return;
        if (p.remoteSet) await p.pc.addIceCandidate(data.ice).catch(() => {}); else p.queue.push(data.ice);
      }
    } catch (err) { console.warn('[mp] voice signalling:', err.message); }
  });

  return {
    /** Call on the first click / key press: starts audio and asks for the microphone. */
    start() { ensureContext(); if (micState === 'off') askMic(); },
    connect,
    drop,
    get micState() { return micState; },
    get micOn() { return micOn && micState === 'on'; },
    toggleMic() {
      if (micState !== 'on') { askMic(); return true; }
      micOn = !micOn;
      if (localTrack) localTrack.enabled = micOn;
      return micOn;
    },
    /** Talking level of a remote player (0..1, smoothed) or of yourself (uid = me). */
    levelFor(uid) { if (uid === myUid()) return micOn ? localLevel : 0; const p = peers.get(uid); return p ? p.level : 0; },
    /**
     * Every frame. listener = { x, y, z, rightX, rightZ }; where(uid) -> {x, y, z} | null for each remote player.
     */
    update(dt, listener, where) {
      if (!ctx) return;
      const L = ctx.listener;
      const fx = listener.rightZ; const fz = -listener.rightX; // forward = up x right (into the screen)
      if (L.positionX) {
        const t = ctx.currentTime;
        L.positionX.setTargetAtTime(listener.x, t, 0.03); L.positionY.setTargetAtTime(listener.y, t, 0.03); L.positionZ.setTargetAtTime(listener.z, t, 0.03);
        L.forwardX.value = fx; L.forwardY.value = 0; L.forwardZ.value = fz;
        L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
      } else {
        L.setPosition(listener.x, listener.y, listener.z);
        L.setOrientation(fx, 0, fz, 0, 1, 0);
      }
      const k = 1 - Math.exp(-dt * 12);
      for (const p of peers.values()) {
        if (!p.panner) continue;
        const w = where(p.uid);
        if (w) {
          const t = ctx.currentTime;
          if (p.panner.positionX) { p.panner.positionX.setTargetAtTime(w.x, t, 0.03); p.panner.positionY.setTargetAtTime(w.y, t, 0.03); p.panner.positionZ.setTargetAtTime(w.z, t, 0.03); }
          else p.panner.setPosition(w.x, w.y, w.z);
          p.gain.gain.value = 1;
        } else p.gain.gain.value = 0;
        const lv = Math.min(1, Math.max(0, (level(p.analyser) - V.talkLevel) * 12));
        p.level += (lv - p.level) * k;
      }
      if (localAnalyser) {
        const lv = Math.min(1, Math.max(0, (level(localAnalyser) - V.talkLevel) * 12));
        localLevel += (lv - localLevel) * k;
      }
    },
    /** Debug / checks: connection and audio state per peer. */
    stats() {
      return {
        ctx: ctx ? ctx.state : 'none', mic: micState, micOn,
        peers: [...peers.values()].map((p) => ({
          uid: p.uid, conn: p.pc.connectionState, ice: p.pc.iceConnectionState, track: !!p.stream, wired: !!p.panner, level: +p.level.toFixed(3),
          pos: p.panner && p.panner.positionX ? [p.panner.positionX.value, p.panner.positionY.value, p.panner.positionZ.value].map((v) => +v.toFixed(2)) : null,
        })),
      };
    },
    dispose() { for (const uid of [...peers.keys()]) drop(uid); if (localStream) localStream.getTracks().forEach((t) => t.stop()); if (ctx) ctx.close(); },
  };
}
