/**
 * WalkTheWorld — Peer-to-Peer Spatial Proximity Voice Chat (WebRTC + MQTT Signaling)
 *
 * - Zero backend servers required: uses the existing live MQTT Public World room for WebRTC
 *   offer/answer/ICE signaling with public STUN servers.
 * - Real 3D Spatial Audio: uses Web Audio GainNode + StereoPannerNode so nearby players sound
 *   loud & crystal clear up to ~8 m, pan naturally Left/Right as you turn your head, and fade
 *   smoothly to silence past 95 m!
 * - Auto-connects to voice-enabled peers within 115 m and tears down cleanly past 145 m.
 */

const Cesium = window.Cesium;

const CONNECT_RADIUS_M = 115;
const DISCONNECT_RADIUS_M = 145;
const FULL_VOL_DIST_M = 8;
const SILENT_DIST_M = 95;

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export class ProximityVoiceManager {
  constructor(viewer, multiplayer, callbacks = {}) {
    this.viewer = viewer;
    this.multiplayer = multiplayer;
    this.callbacks = callbacks;

    this.enabled = false;
    this.connecting = false;
    this.localSpeaking = false;

    this.localStream = null;
    this.audioCtx = null;
    this.localAnalyser = null;
    this._localFreqBuf = null;

    // Map<peerId, { pc, audioEl, sourceNode, gainNode, pannerNode, analyser, freqBuf, speaking, pendingIce, remoteDescSet, createdMs }>
    this.peers = new Map();
    this._scanTimer = 0;
    this._vadTimer = 0;

    this._scratchLocalPos = new Cesium.Cartesian3();
    this._scratchRemotePos = new Cesium.Cartesian3();
    this._scratchDelta = new Cesium.Cartesian3();
  }

  _ensureAudioContext() {
    if (!this.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.audioCtx = new AC();
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  async toggle() {
    if (this.enabled) {
      this.stop();
      return false;
    }
    return this.start();
  }

  async start() {
    if (this.enabled || this.connecting) return this.enabled;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.callbacks.onError?.('Microphone access is not supported in this browser.');
      return false;
    }
    this.connecting = true;
    this.callbacks.onStateChange?.();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      this.localStream = stream;
      const ctx = this._ensureAudioContext();
      if (ctx) {
        const src = ctx.createMediaStreamSource(stream);
        this.localAnalyser = ctx.createAnalyser();
        this.localAnalyser.fftSize = 256;
        this._localFreqBuf = new Uint8Array(this.localAnalyser.fftSize);
        src.connect(this.localAnalyser);
      }

      this.enabled = true;
      this.connecting = false;
      this.callbacks.onStateChange?.();
      return true;
    } catch (err) {
      this.connecting = false;
      this.enabled = false;
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Microphone permission denied — allow mic access to use Proximity Voice Chat.'
          : 'Could not start microphone for Proximity Voice Chat.';
      this.callbacks.onError?.(msg);
      this.callbacks.onStateChange?.();
      return false;
    }
  }

  stop() {
    this.enabled = false;
    this.connecting = false;
    this.localSpeaking = false;

    for (const peerId of Array.from(this.peers.keys())) {
      this._closePeer(peerId);
    }
    this.peers.clear();

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        try { track.stop(); } catch {}
      }
      this.localStream = null;
    }
    this.localAnalyser = null;
    this._localFreqBuf = null;
    this.callbacks.onStateChange?.();
  }

  _createPeerEntry(peerId) {
    if (this.peers.has(peerId)) return this.peers.get(peerId);

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const entry = {
      id: peerId,
      pc,
      audioEl: null,
      sourceNode: null,
      gainNode: null,
      pannerNode: null,
      analyser: null,
      freqBuf: null,
      speaking: false,
      pendingIce: [],
      remoteDescSet: false,
      createdMs: performance.now(),
    };

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.enabled) {
        this.multiplayer.sendVoiceSignal(peerId, {
          kind: 'ice',
          cand: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate,
        });
      }
    };

    pc.ontrack = (ev) => {
      const remoteStream = ev.streams?.[0] || new MediaStream([ev.track]);
      this._attachRemoteStream(entry, remoteStream);
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'failed' || st === 'disconnected' || st === 'closed') {
        this._closePeer(peerId);
      }
    };

    this.peers.set(peerId, entry);
    return entry;
  }

  _attachRemoteStream(entry, remoteStream) {
    // Hidden muted <audio> element ensures Chromium pumps WebRTC audio into Web Audio API
    if (!entry.audioEl) {
      const el = document.createElement('audio');
      el.autoplay = true;
      el.playsInline = true;
      el.muted = true;
      el.srcObject = remoteStream;
      el.play().catch(() => {});
      entry.audioEl = el;
    } else {
      entry.audioEl.srcObject = remoteStream;
    }

    const ctx = this._ensureAudioContext();
    if (!ctx || entry.sourceNode) return;

    try {
      const src = ctx.createMediaStreamSource(remoteStream);
      const gain = ctx.createGain();
      gain.gain.value = 0.0;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;

      let panner = null;
      if (typeof ctx.createStereoPanner === 'function') {
        panner = ctx.createStereoPanner();
        panner.pan.value = 0;
        src.connect(analyser);
        analyser.connect(gain);
        gain.connect(panner);
        panner.connect(ctx.destination);
      } else {
        src.connect(analyser);
        analyser.connect(gain);
        gain.connect(ctx.destination);
      }

      entry.sourceNode = src;
      entry.gainNode = gain;
      entry.pannerNode = panner;
      entry.analyser = analyser;
      entry.freqBuf = new Uint8Array(analyser.fftSize);
    } catch {
      // Fallback: unmute HTML audio element directly if Web Audio graph fails
      if (entry.audioEl) {
        entry.audioEl.muted = false;
        entry.audioEl.volume = 0.7;
      }
    }
  }

  _closePeer(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    try { entry.pc.onicecandidate = null; } catch {}
    try { entry.pc.ontrack = null; } catch {}
    try { entry.pc.onconnectionstatechange = null; } catch {}
    try { entry.pc.close(); } catch {}
    try { entry.sourceNode?.disconnect(); } catch {}
    try { entry.gainNode?.disconnect(); } catch {}
    try { entry.pannerNode?.disconnect(); } catch {}
    try {
      if (entry.audioEl) {
        entry.audioEl.srcObject = null;
        entry.audioEl.remove();
      }
    } catch {}
    this.peers.delete(peerId);
  }

  async _initiateCall(peerId) {
    if (!this.enabled || this.peers.has(peerId)) return;
    const entry = this._createPeerEntry(peerId);
    try {
      const offer = await entry.pc.createOffer({ offerToReceiveAudio: true });
      await entry.pc.setLocalDescription(offer);
      this.multiplayer.sendVoiceSignal(peerId, {
        kind: 'offer',
        sdp: offer.sdp,
      });
    } catch {
      this._closePeer(peerId);
    }
  }

  async receiveSignal(data) {
    if (!this.enabled || !data || !data.from || data.from === this.multiplayer.playerId) return;
    const peerId = data.from;

    if (data.kind === 'bye') {
      this._closePeer(peerId);
      return;
    }

    if (data.kind === 'offer' && typeof data.sdp === 'string') {
      // If both sides accidentally raced, let lexicographically smaller ID win as offerer
      if (this.peers.has(peerId)) {
        if (this.multiplayer.playerId < peerId) return;
        this._closePeer(peerId);
      }
      const entry = this._createPeerEntry(peerId);
      try {
        await entry.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        entry.remoteDescSet = true;
        for (const c of entry.pendingIce) {
          await entry.pc.addIceCandidate(c).catch(() => {});
        }
        entry.pendingIce.length = 0;

        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        this.multiplayer.sendVoiceSignal(peerId, {
          kind: 'answer',
          sdp: answer.sdp,
        });
      } catch {
        this._closePeer(peerId);
      }
      return;
    }

    if (data.kind === 'answer' && typeof data.sdp === 'string') {
      const entry = this.peers.get(peerId);
      if (!entry || entry.pc.signalingState !== 'have-local-offer') return;
      try {
        await entry.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
        entry.remoteDescSet = true;
        for (const c of entry.pendingIce) {
          await entry.pc.addIceCandidate(c).catch(() => {});
        }
        entry.pendingIce.length = 0;
      } catch {
        this._closePeer(peerId);
      }
      return;
    }

    if (data.kind === 'ice' && data.cand) {
      const entry = this.peers.get(peerId);
      if (!entry) return;
      if (entry.remoteDescSet) {
        entry.pc.addIceCandidate(data.cand).catch(() => {});
      } else if (entry.pendingIce.length < 32) {
        entry.pendingIce.push(data.cand);
      }
    }
  }

  _measureRms(analyser, buf) {
    if (!analyser || !buf) return 0;
    analyser.getByteTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sumSq += v * v;
    }
    return Math.sqrt(sumSq / buf.length);
  }

  /**
   * Called every animation frame:
   *  - Connects WebRTC automatically to voice-enabled peers within 115 m
   *  - Updates smooth 3D proximity gain attenuation + Left/Right stereo panning!
   *  - Updates local & remote speaking voice activity detection (VAD)
   */
  update(dt, player) {
    if (!this.enabled || !player) return;
    const safeDt = Math.min(dt, 0.05);
    const remotes = this.multiplayer?.remotes;
    if (!remotes) return;

    // 1. Local & remote speaking activity meter (~15 Hz)
    this._vadTimer += safeDt;
    if (this._vadTimer >= 0.065) {
      this._vadTimer = 0;
      const localRms = this._measureRms(this.localAnalyser, this._localFreqBuf);
      this.localSpeaking = localRms > 0.032;
      for (const entry of this.peers.values()) {
        if (entry.analyser && entry.freqBuf) {
          entry.speaking = this._measureRms(entry.analyser, entry.freqBuf) > 0.028;
        }
      }
    }

    // 2. Compute local ECEF position & camera Right axis for true spatial Left/Right panning
    Cesium.Cartesian3.fromRadians(
      player.lonRad,
      player.latRad,
      player.feetHeight + 1.68 * player.scale,
      undefined,
      this._scratchLocalPos
    );
    const camRight = this.viewer.camera.rightWC;

    // 3. Scan nearby voice-enabled peers (~1.5 Hz) to auto-connect / auto-disconnect
    this._scanTimer += safeDt;
    const doScan = this._scanTimer >= 0.65;
    if (doScan) this._scanTimer = 0;

    for (const [peerId, entry] of this.peers.entries()) {
      const r = remotes.get(peerId);
      if (!r || !r.voiceEnabled) {
        this._closePeer(peerId);
        continue;
      }

      Cesium.Cartesian3.fromRadians(
        r.lonRad,
        r.latRad,
        r.feetHeight + 1.68 * r.scale,
        undefined,
        this._scratchRemotePos
      );
      Cesium.Cartesian3.subtract(this._scratchRemotePos, this._scratchLocalPos, this._scratchDelta);
      const distM = Cesium.Cartesian3.magnitude(this._scratchDelta);

      if (distM > DISCONNECT_RADIUS_M) {
        this.multiplayer.sendVoiceSignal(peerId, { kind: 'bye' });
        this._closePeer(peerId);
        continue;
      }

      // Smooth inverse-quadratic proximity rolloff: 100% <= 8 m -> 0% >= 95 m
      const t = Cesium.Math.clamp((distM - FULL_VOL_DIST_M) / (SILENT_DIST_M - FULL_VOL_DIST_M), 0, 1);
      const vol = (1 - t) * (1 - t);

      if (entry.gainNode && this.audioCtx) {
        entry.gainNode.gain.setTargetAtTime(vol, this.audioCtx.currentTime, 0.04);
      } else if (entry.audioEl && !entry.audioEl.muted) {
        entry.audioEl.volume = vol;
      }

      if (entry.pannerNode && distM > 0.25 && camRight) {
        const dotR = Cesium.Cartesian3.dot(this._scratchDelta, camRight) / distM;
        const pan = Cesium.Math.clamp(dotR * 0.85, -0.9, 0.9);
        entry.pannerNode.pan.setTargetAtTime(pan, this.audioCtx.currentTime, 0.04);
      }
    }

    if (doScan) {
      for (const r of remotes.values()) {
        if (!r.voiceEnabled || this.peers.has(r.id)) continue;
        // Deterministic initiator avoids simultaneous offer glare
        if (this.multiplayer.playerId >= r.id) continue;

        Cesium.Cartesian3.fromRadians(
          r.lonRad,
          r.latRad,
          r.feetHeight + 1.68 * r.scale,
          undefined,
          this._scratchRemotePos
        );
        const distM = Cesium.Cartesian3.distance(this._scratchLocalPos, this._scratchRemotePos);
        if (distM <= CONNECT_RADIUS_M) {
          this._initiateCall(r.id);
        }
      }
    }
  }

  getVoiceNetworkState() {
    return {
      voiceEnabled: this.enabled,
      speaking: this.enabled && this.localSpeaking,
    };
  }

  getHudState() {
    const speakingPeers = [];
    for (const [id, entry] of this.peers.entries()) {
      const r = this.multiplayer?.remotes?.get(id);
      if (r && (entry.speaking || r.speaking)) {
        speakingPeers.push(r.name);
      }
    }
    return {
      enabled: this.enabled,
      connecting: this.connecting,
      localSpeaking: this.enabled && this.localSpeaking,
      connectedCount: this.peers.size,
      speakingPeers,
    };
  }
}
