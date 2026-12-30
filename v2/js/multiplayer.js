/**
 * WalkTheWorld V2 — Single Public World Real-Time Multiplayer, Global Chat,
 * Proximity Voice Chat & Visible Remote FPV Drones + Glowing Sky Trails
 *
 *   - Single unified public world (no private rooms!) over TLS MQTT 3.1.1 WebSockets
 *     with automatic EMQX + HiveMQ failover
 *   - Smoothly interpolated Three.js PBR HumanAvatars with Google Profile Photo faces,
 *     big-player foot fade for smaller viewers, and 1-click Teleport to Friend
 *   - Global Chat (`T` to open, `Esc` to close, Enter to send)
 *   - Proximity Voice Chat (spatial distance-attenuated live microphone streaming)
 *   - Remote players' 3D FPV Drones + 4-stage glowing fading sky trails + pilot goggles/controller
 *   - Default username automatically set to the city you spawned in (until customized)
 */

import * as THREE from 'three';
import { HumanAvatarV2 } from './avatar.js?v=6';
import { PLAYER_COLORS, STORAGE_KEYS, formatLength } from './config.js?v=6';
import { haversineMeters } from './geo.js?v=3';

const MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];
const TOPIC_ROOT = 'walktheworld/v2/public';

const enc = new TextEncoder();
const dec = new TextDecoder();

function encodeStr(s) {
  const b = enc.encode(s);
  const out = new Uint8Array(2 + b.length);
  out[0] = (b.length >> 8) & 0xff;
  out[1] = b.length & 0xff;
  out.set(b, 2);
  return out;
}

function encodeRemLen(len) {
  const out = [];
  let x = len;
  do {
    let b = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) b |= 0x80;
    out.push(b);
  } while (x > 0);
  return new Uint8Array(out);
}

function concatU8(...arrs) {
  let n = 0;
  for (const a of arrs) n += a.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}

class MiniMqtt {
  constructor({ onConnect, onMessage, onDisconnect }) {
    this.onConnect = onConnect;
    this.onMessage = onMessage;
    this.onDisconnect = onDisconnect;
    this.ws = null;
    this.connected = false;
    this.brokerIdx = 0;
    this.clientId = '';
    this.willTopic = '';
    this.willPayload = '';
    this.rx = new Uint8Array(0);
    this.pktId = 1;
    this._pingTimer = null;
    this._retryTimer = null;
    this._stopped = false;
  }

  connect(clientId, willTopic, willPayload) {
    this._stopped = false;
    this.clientId = clientId;
    this.willTopic = willTopic;
    this.willPayload = willPayload;
    this._open();
  }

  _open() {
    if (this._stopped) return;
    this._cleanup();
    const url = MQTT_BROKERS[this.brokerIdx % MQTT_BROKERS.length];
    try {
      const ws = new WebSocket(url, 'mqtt');
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      const connTimeout = setTimeout(() => {
        if (!this.connected && this.ws === ws) {
          try { ws.close(); } catch {}
        }
      }, 6500);

      ws.onopen = () => {
        const proto = encodeStr('MQTT');
        const level = new Uint8Array([4]);
        const flags = new Uint8Array([this.willTopic ? 0x06 : 0x02]);
        const keepAlive = new Uint8Array([0, 30]);
        const payload = this.willTopic
          ? concatU8(encodeStr(this.clientId), encodeStr(this.willTopic), encodeStr(this.willPayload))
          : encodeStr(this.clientId);
        const body = concatU8(proto, level, flags, keepAlive, payload);
        ws.send(concatU8(new Uint8Array([0x10]), encodeRemLen(body.length), body));
      };

      ws.onmessage = (ev) => {
        const chunk = new Uint8Array(ev.data);
        this.rx = concatU8(this.rx, chunk);
        this._parse(connTimeout);
      };

      ws.onclose = () => {
        clearTimeout(connTimeout);
        const wasConn = this.connected;
        this.connected = false;
        this._stopPing();
        if (wasConn) this.onDisconnect?.();
        if (!this._stopped) {
          this.brokerIdx++;
          this._retryTimer = setTimeout(() => this._open(), 3500);
        }
      };

      ws.onerror = () => {
        try { ws.close(); } catch {}
      };
    } catch {
      this.brokerIdx++;
      this._retryTimer = setTimeout(() => this._open(), 4000);
    }
  }

  _parse(connTimeout) {
    while (this.rx.length >= 2) {
      const type = this.rx[0] >> 4;
      let mult = 1, remLen = 0, idx = 1, byte = 0;
      do {
        if (idx >= this.rx.length) return;
        byte = this.rx[idx++];
        remLen += (byte & 127) * mult;
        mult *= 128;
      } while ((byte & 128) !== 0 && idx < 5);

      const total = idx + remLen;
      if (this.rx.length < total) return;
      const pkt = this.rx.subarray(idx, total);
      this.rx = this.rx.subarray(total);

      if (type === 2) {
        // CONNACK
        clearTimeout(connTimeout);
        if (pkt[1] === 0) {
          this.connected = true;
          this._startPing();
          this.onConnect?.();
        }
      } else if (type === 3) {
        // PUBLISH QoS 0
        const tLen = (pkt[0] << 8) | pkt[1];
        const topic = dec.decode(pkt.subarray(2, 2 + tLen));
        const qos = (this.rx ? 0 : 0);
        const msg = dec.decode(pkt.subarray(2 + tLen + (qos ? 2 : 0)));
        this.onMessage?.(topic, msg);
      }
    }
  }

  subscribe(topic) {
    if (!this.connected || !this.ws || this.ws.readyState !== 1) return;
    const id = this.pktId++ & 0xffff;
    const body = concatU8(new Uint8Array([id >> 8, id & 0xff]), encodeStr(topic), new Uint8Array([0]));
    this.ws.send(concatU8(new Uint8Array([0x82]), encodeRemLen(body.length), body));
  }

  publish(topic, payloadStr) {
    if (!this.connected || !this.ws || this.ws.readyState !== 1) return;
    const tBytes = encodeStr(topic);
    const pBytes = enc.encode(payloadStr);
    const body = concatU8(tBytes, pBytes);
    this.ws.send(concatU8(new Uint8Array([0x30]), encodeRemLen(body.length), body));
  }

  _startPing() {
    this._stopPing();
    this._pingTimer = setInterval(() => {
      if (this.connected && this.ws?.readyState === 1) {
        this.ws.send(new Uint8Array([0xc0, 0x00]));
      }
    }, 20000);
  }

  _stopPing() {
    if (this._pingTimer) { clearInterval(this._pingTimer); this._pingTimer = null; }
  }

  _cleanup() {
    this._stopPing();
    clearTimeout(this._retryTimer);
    this.rx = new Uint8Array(0);
    if (this.ws) {
      try { this.ws.onclose = null; this.ws.close(); } catch {}
      this.ws = null;
    }
  }

  disconnect() {
    this._stopped = true;
    this.connected = false;
    this._cleanup();
  }
}

/**
 * Reusable glowing 4-stage fading 3D trail for both local & remote FPV drones!
 */
export class DroneTrailV2 {
  constructor(scene, colorHex = '#38bdf8', maxPts = 44) {
    this.scene = scene;
    this.maxPts = maxPts;
    this.points = [];
    this.group = new THREE.Group();
    this.scene.add(this.group);

    // 4-stage fading glowing ribbon segments (brightest right behind drone -> soft fade tail!)
    this.stages = [];
    const alphas = [0.16, 0.34, 0.62, 0.92];
    const baseCol = new THREE.Color(colorHex);
    for (let s = 0; s < 4; s++) {
      const geo = new THREE.BufferGeometry();
      const mat = new THREE.LineBasicMaterial({
        color: baseCol.clone().lerp(new THREE.Color('#ffffff'), s * 0.14),
        transparent: true,
        opacity: alphas[s],
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      this.group.add(line);
      this.stages.push({ geo, mat, line });
    }
  }

  pushLocalPoint(posVec) {
    const last = this.points[this.points.length - 1];
    if (last && last.distanceToSquared(posVec) < 0.12) return;
    this.points.push(posVec.clone());
    if (this.points.length > this.maxPts) this.points.shift();
    this._rebuild();
  }

  clear() {
    this.points.length = 0;
    for (const st of this.stages) {
      st.geo.setFromPoints([]);
      st.line.visible = false;
    }
  }

  _rebuild() {
    const n = this.points.length;
    if (n < 2) {
      for (const st of this.stages) st.line.visible = false;
      return;
    }
    const perStage = Math.max(2, Math.ceil(n / 4));
    for (let s = 0; s < 4; s++) {
      const start = Math.max(0, Math.floor((s * n) / 4) - (s > 0 ? 1 : 0));
      const end = Math.min(n, start + perStage + 1);
      const slice = this.points.slice(start, end);
      if (slice.length >= 2) {
        this.stages[s].geo.setFromPoints(slice);
        this.stages[s].line.visible = true;
      } else {
        this.stages[s].line.visible = false;
      }
    }
  }

  destroy() {
    for (const st of this.stages) {
      st.geo.dispose();
      st.mat.dispose();
    }
    this.scene.remove(this.group);
  }
}

export function buildDroneMeshV2(accentHex = '#38bdf8') {
  const root = new THREE.Group();
  const carbon = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.4, metalness: 0.6 });
  const accent = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.35, metalness: 0.4, emissive: accentHex, emissiveIntensity: 0.25 });
  const propMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.65, side: THREE.DoubleSide });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.045, 0.18), carbon);
  root.add(body);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.036, 0.11), accent);
  canopy.position.set(0, 0.032, -0.015);
  root.add(canopy);

  const ledRear = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.014, 0.012), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
  ledRear.position.set(0, 0.01, 0.095);
  root.add(ledRear);

  const props = [];
  const corners = [[-0.14, -0.14], [0.14, -0.14], [-0.14, 0.14], [0.14, 0.14]];
  for (const [cx, cz] of corners) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.012, 0.21), carbon);
    arm.position.set(cx * 0.5, 0, cz * 0.5);
    arm.rotation.y = Math.atan2(cx, cz);
    root.add(arm);

    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.028, 10), accent);
    motor.position.set(cx, 0.015, cz);
    root.add(motor);

    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.088, 16), propMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(cx, 0.032, cz);
    root.add(disc);
    props.push(disc);
  }
  root.userData.props = props;
  return root;
}

export class MultiplayerManagerV2 {
  constructor(engine, callbacks = {}) {
    this.engine = engine;
    this.callbacks = callbacks;

    this.localId = 'wtw2_' + Math.random().toString(36).slice(2, 10);
    this.playerName = this._loadName();
    this.isCustomName = this._loadIsCustomName();
    this.playerColor = this._loadColor();
    this.photoUrl = '';
    this.connected = false;

    // Remote peers: id -> { id, name, color, photoUrl, lat, lon, alt, heading, scale, speed, crouch, swim, punchT, seated, weapon, drone, avatar, droneMesh, droneTrail, lastSeenMs, targetPos, curPos }
    this.peers = new Map();
    this.chatMessages = [];

    // Proximity voice state (broadcast tiny compressed PCM/Opus chunks over MQTT when mic enabled!)
    this.voiceEnabled = false;
    this._mediaRecorder = null;
    this._micStream = null;
    this._voiceCtx = null;

    this._lastPubMs = 0;
    this._lastDronePubMs = 0;
    this._tmpVec = new THREE.Vector3();

    this.mqtt = new MiniMqtt({
      onConnect: () => {
        this.connected = true;
        this.mqtt.subscribe(`${TOPIC_ROOT}/state/+`);
        this.mqtt.subscribe(`${TOPIC_ROOT}/chat`);
        this.mqtt.subscribe(`${TOPIC_ROOT}/combat`);
        this.mqtt.subscribe(`${TOPIC_ROOT}/koth`);
        this.mqtt.subscribe(`${TOPIC_ROOT}/graffiti`);
        this.mqtt.subscribe(`${TOPIC_ROOT}/voice`);
        this.callbacks.onStatusChange?.(true, this.getOnlineCount());
      },
      onDisconnect: () => {
        this.connected = false;
        this.callbacks.onStatusChange?.(false, this.getOnlineCount());
      },
      onMessage: (topic, msg) => this._handleMessage(topic, msg),
    });

    this.mqtt.connect(this.localId, `${TOPIC_ROOT}/state/${this.localId}`, JSON.stringify({ bye: true, id: this.localId }));
  }

  _loadName() {
    try { return (localStorage.getItem(STORAGE_KEYS.MP_NAME) || '').trim() || 'Explorer'; } catch { return 'Explorer'; }
  }
  _loadIsCustomName() {
    try { return localStorage.getItem(STORAGE_KEYS.MP_NAME_CUSTOM) === '1'; } catch { return false; }
  }
  _loadColor() {
    try { return localStorage.getItem(STORAGE_KEYS.MP_COLOR) || PLAYER_COLORS[0].hex; } catch { return PLAYER_COLORS[0].hex; }
  }

  setProfile({ name, color, photoUrl, isCustom = true }) {
    if (name !== undefined && String(name).trim()) {
      this.playerName = String(name).trim().slice(0, 22);
      if (isCustom) {
        this.isCustomName = true;
        try { localStorage.setItem(STORAGE_KEYS.MP_NAME_CUSTOM, '1'); } catch {}
      }
      try { localStorage.setItem(STORAGE_KEYS.MP_NAME, this.playerName); } catch {}
    }
    if (color) {
      this.playerColor = color;
      try { localStorage.setItem(STORAGE_KEYS.MP_COLOR, color); } catch {}
    }
    if (photoUrl !== undefined) {
      this.photoUrl = String(photoUrl || '');
    }
  }

  /**
   * Default player name to the city they spawned in (if they haven't entered a custom name!).
   */
  setDefaultCityName(cityName) {
    if (this.isCustomName || !cityName) return;
    const clean = String(cityName).split(',')[0].trim().slice(0, 22);
    if (clean && clean !== 'My Location' && clean !== 'Custom Location') {
      this.playerName = clean;
      try { localStorage.setItem(STORAGE_KEYS.MP_NAME, clean); } catch {}
    }
  }

  getOnlineCount() {
    return 1 + this.peers.size;
  }

  getPeerList(myLat, myLon) {
    const out = [];
    for (const p of this.peers.values()) {
      const distM = haversineMeters(myLat, myLon, p.lat, p.lon);
      out.push({
        id: p.id,
        name: p.name,
        color: p.color,
        lat: p.lat,
        lon: p.lon,
        alt: p.alt,
        scale: p.scale,
        distM,
        hasDrone: Boolean(p.drone?.active),
      });
    }
    out.sort((a, b) => a.distM - b.distM);
    return out;
  }

  getNearestPeerDistM(myLat, myLon) {
    let best = Infinity;
    for (const p of this.peers.values()) {
      const d = haversineMeters(myLat, myLon, p.lat, p.lon);
      if (d < best) best = d;
    }
    return best;
  }

  sendChat(text) {
    const clean = String(text || '').trim().slice(0, 180);
    if (!clean) return;
    const msg = { id: this.localId, name: this.playerName, color: this.playerColor, text: clean, ts: Date.now() };
    this._appendChat(msg);
    this.mqtt.publish(`${TOPIC_ROOT}/chat`, JSON.stringify(msg));
  }

  sendCombatEvent(evt) {
    this.mqtt.publish(`${TOPIC_ROOT}/combat`, JSON.stringify({ ...evt, from: this.localId, fromName: this.playerName, ts: Date.now() }));
  }

  sendKothEvent(evt) {
    this.mqtt.publish(`${TOPIC_ROOT}/koth`, JSON.stringify({ ...evt, from: this.localId, fromName: this.playerName, ts: Date.now() }));
  }

  sendGraffitiStroke(stroke) {
    this.mqtt.publish(`${TOPIC_ROOT}/graffiti`, JSON.stringify({ ...stroke, from: this.localId }));
  }

  async toggleProximityVoice() {
    if (this.voiceEnabled) {
      this._stopVoice();
      return false;
    }
    if (!navigator.mediaDevices?.getUserMedia) return false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      this._micStream = stream;
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 16000 } : undefined);
      this._mediaRecorder = rec;
      this.voiceEnabled = true;

      const sendChunk = () => {
        if (!this.voiceEnabled || !this._mediaRecorder) return;
        try {
          if (this._mediaRecorder.state === 'recording') this._mediaRecorder.stop();
        } catch {}
      };
      rec.ondataavailable = (ev) => {
        if (!ev.data || ev.data.size < 200 || ev.data.size > 26000) return;
        const reader = new FileReader();
        reader.onloadend = () => {
          const b64 = String(reader.result || '').split(',')[1];
          if (b64 && this.connected) {
            this.mqtt.publish(`${TOPIC_ROOT}/voice`, JSON.stringify({
              id: this.localId,
              lat: this._lastLocalLat || 0,
              lon: this._lastLocalLon || 0,
              b64,
              mime: ev.data.type || 'audio/webm',
            }));
          }
        };
        reader.readAsDataURL(ev.data);
      };
      rec.onstop = () => {
        if (this.voiceEnabled && this._mediaRecorder === rec) {
          try { rec.start(); } catch {}
        }
      };
      rec.start();
      this._voiceChunkTimer = setInterval(sendChunk, 550);
      return true;
    } catch {
      this._stopVoice();
      return false;
    }
  }

  _stopVoice() {
    this.voiceEnabled = false;
    clearInterval(this._voiceChunkTimer);
    try { this._mediaRecorder?.stop(); } catch {}
    this._mediaRecorder = null;
    if (this._micStream) {
      for (const tr of this._micStream.getTracks()) tr.stop();
      this._micStream = null;
    }
  }

  _playProximityVoice(data) {
    if (!data?.b64 || data.id === this.localId) return;
    const dist = haversineMeters(this._lastLocalLat || 0, this._lastLocalLon || 0, data.lat || 0, data.lon || 0);
    if (dist > 140) return; // Proximity radius 140 m!
    const vol = Math.max(0.04, Math.min(1, 1 - dist / 140));
    try {
      const a = new Audio(`data:${data.mime || 'audio/webm'};base64,${data.b64}`);
      a.volume = vol;
      a.play().catch(() => {});
    } catch {}
  }

  _appendChat(msg) {
    this.chatMessages.push(msg);
    if (this.chatMessages.length > 60) this.chatMessages.shift();
    this.callbacks.onChatMessage?.(msg);
  }

  _handleMessage(topic, raw) {
    let data;
    try { data = JSON.parse(raw); } catch { return; }
    if (!data || data.id === this.localId || data.from === this.localId) return;

    if (topic.startsWith(`${TOPIC_ROOT}/state/`)) {
      if (data.bye) {
        this._removePeer(data.id);
        return;
      }
      this._upsertPeer(data);
    } else if (topic === `${TOPIC_ROOT}/chat`) {
      this._appendChat(data);
    } else if (topic === `${TOPIC_ROOT}/combat`) {
      this.callbacks.onCombatEvent?.(data);
    } else if (topic === `${TOPIC_ROOT}/koth`) {
      this.callbacks.onKothEvent?.(data);
    } else if (topic === `${TOPIC_ROOT}/graffiti`) {
      this.callbacks.onGraffitiStroke?.(data);
    } else if (topic === `${TOPIC_ROOT}/voice`) {
      this._playProximityVoice(data);
    }
  }

  _upsertPeer(d) {
    const id = String(d.id || '');
    if (!id) return;
    let p = this.peers.get(id);
    if (!p) {
      const avatar = new HumanAvatarV2(this.engine.scene, { jacketColor: d.c || '#2563eb', name: d.n || 'Explorer' });
      p = {
        id,
        name: d.n || 'Explorer',
        color: d.c || '#2563eb',
        photoUrl: d.p || '',
        lat: d.la || 0,
        lon: d.lo || 0,
        alt: d.al || 0,
        heading: d.h || 0,
        scale: d.s || 1,
        speed: d.sp || 0,
        crouch: d.cr || 0,
        swim: d.sw || 0,
        punchT: 0,
        seated: Boolean(d.st),
        weapon: d.wp || 'fists',
        drone: d.dr || null,
        avatar,
        droneMesh: null,
        droneTrail: null,
        walkPhase: 0,
        swimPhase: 0,
        lastSeenMs: performance.now(),
        curPos: new THREE.Vector3(),
        hasInitPos: false,
      };
      if (p.photoUrl) avatar.setProfilePhoto(p.photoUrl);
      this.peers.set(id, p);
      this.callbacks.onPeersChange?.(this.getOnlineCount());
    } else {
      p.name = d.n || p.name;
      if (d.c && d.c !== p.color) {
        p.color = d.c;
        p.avatar.setJacketColor(d.c);
      }
      if (d.p !== undefined && d.p !== p.photoUrl) {
        p.photoUrl = d.p;
        p.avatar.setProfilePhoto(d.p);
      }
      p.lat = d.la ?? p.lat;
      p.lon = d.lo ?? p.lon;
      p.alt = d.al ?? p.alt;
      p.heading = d.h ?? p.heading;
      p.scale = Math.max(1, d.s ?? p.scale);
      p.speed = d.sp ?? 0;
      p.crouch = d.cr ?? 0;
      p.swim = d.sw ?? 0;
      if (d.pu) p.punchT = 1.0;
      p.seated = Boolean(d.st);
      p.weapon = d.wp || 'fists';
      p.drone = d.dr || null;
      p.lastSeenMs = performance.now();
    }
  }

  _removePeer(id) {
    const p = this.peers.get(id);
    if (!p) return;
    p.avatar.destroy();
    if (p.droneMesh) this.engine.scene.remove(p.droneMesh);
    p.droneTrail?.destroy();
    this.peers.delete(id);
    this.callbacks.onPeersChange?.(this.getOnlineCount());
  }

  /**
   * Publish local player + drone state and animate all remote players & remote FPV drones!
   */
  update(dt, localState) {
    const safeDt = Math.min(dt, 0.05);
    const now = performance.now();
    this._lastLocalLat = localState.latDeg;
    this._lastLocalLon = localState.lonDeg;

    // 1. Publish local state at ~8 Hz (or 15 Hz while flying FPV drone for buttery remote drone flight!)
    const pubInterval = localState.drone?.active ? 66 : 125;
    if (this.connected && now - this._lastPubMs >= pubInterval) {
      this._lastPubMs = now;
      const payload = {
        id: this.localId,
        n: this.playerName,
        c: this.playerColor,
        p: this.photoUrl || '',
        la: Number(localState.latDeg.toFixed(6)),
        lo: Number(localState.lonDeg.toFixed(6)),
        al: Number(localState.elevationM.toFixed(2)),
        h: Number(localState.headingRad.toFixed(3)),
        s: Number(localState.scale.toFixed(2)),
        sp: Number(localState.speedRatio.toFixed(2)),
        cr: Number(localState.crouch.toFixed(2)),
        sw: Number(localState.swimBlend.toFixed(2)),
        st: localState.seated ? 1 : 0,
        wp: localState.weapon || 'fists',
        pu: localState.justPunched ? 1 : 0,
      };
      if (localState.drone?.active) {
        payload.dr = {
          active: 1,
          la: Number(localState.drone.latDeg.toFixed(6)),
          lo: Number(localState.drone.lonDeg.toFixed(6)),
          al: Number(localState.drone.altM.toFixed(2)),
          q: localState.drone.quat.map((v) => Number(v.toFixed(4))),
        };
      }
      this.mqtt.publish(`${TOPIC_ROOT}/state/${this.localId}`, JSON.stringify(payload));
    }

    // 2. Update all remote players & prune stale (> 16s silent)
    for (const [id, p] of this.peers) {
      if (now - p.lastSeenMs > 16000) {
        this._removePeer(id);
        continue;
      }

      const distM = haversineMeters(localState.latDeg, localState.lonDeg, p.lat, p.lon);
      // Convert remote player's exact WGS84 coordinates into our floating-origin local space!
      this.engine.geodeticToLocal(p.lat, p.lon, p.alt, this._tmpVec);
      if (!p.hasInitPos || p.curPos.distanceToSquared(this._tmpVec) > 250000) {
        p.curPos.copy(this._tmpVec);
        p.hasInitPos = true;
      } else {
        p.curPos.lerp(this._tmpVec, Math.min(1, safeDt * 12));
      }

      p.walkPhase += safeDt * p.speed * 7.2;
      p.swimPhase += safeDt * (p.swim > 0.2 ? 5.2 : 1.0);
      if (p.punchT > 0) p.punchT = Math.max(0, p.punchT - safeDt * 3.2);

      // Hide giant players' feet for smaller players so giants never stomp/block tiny explorers!
      const isMuchBigger = p.scale > localState.scale * 3.5 && distM < p.scale * 8;
      p.avatar.setHideFeetForSmallViewer(isMuchBigger);
      p.avatar.setEquippedWeapon(p.weapon);
      p.avatar.setFpvPilotMode(Boolean(p.drone?.active));

      const distStr = distM < 1000 ? `${Math.round(distM)} m` : `${(distM / 1000).toFixed(1)} km`;
      const sizeStr = p.scale > 1.5 ? ` · ${formatLength(p.scale * 1.8)}` : '';
      const droneBadge = p.drone?.active ? ' 🛸' : '';
      p.avatar.setNameTag(`${p.name}${droneBadge}`, `${distStr}${sizeStr}`);

      p.avatar.update({
        position: p.curPos,
        headingRad: p.heading,
        scale: p.scale,
        walkPhase: p.walkPhase,
        speedRatio: p.speed,
        crouch: p.crouch,
        swimBlend: p.swim,
        swimPhase: p.swimPhase,
        punchT: p.punchT,
        seated: p.seated,
      });

      // Remote Player's Visible 3D FPV Drone + 4-stage Glowing Fading Sky Trail!
      if (p.drone?.active && distM < 15000) {
        if (!p.droneMesh) {
          p.droneMesh = buildDroneMeshV2(p.color);
          this.engine.scene.add(p.droneMesh);
          p.droneTrail = new DroneTrailV2(this.engine.scene, p.color, 44);
        }
        p.droneMesh.visible = true;
        this.engine.geodeticToLocal(p.drone.la, p.drone.lo, p.drone.al, this._tmpVec);
        p.droneMesh.position.lerp(this._tmpVec, Math.min(1, safeDt * 18));
        if (Array.isArray(p.drone.q) && p.drone.q.length === 4) {
          p.droneMesh.quaternion.set(p.drone.q[0], p.drone.q[1], p.drone.q[2], p.drone.q[3]);
        }
        for (const prop of p.droneMesh.userData.props || []) {
          prop.rotation.z += safeDt * 42;
        }
        p.droneTrail.pushLocalPoint(p.droneMesh.position);
      } else if (p.droneMesh) {
        p.droneMesh.visible = false;
        p.droneTrail?.clear();
      }
    }
  }
}
