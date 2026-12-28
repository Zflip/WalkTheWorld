/**
 * WalkTheWorld — Zero-Backend Real-Time Multiplayer Engine
 *
 * Uses a lightweight, zero-dependency RFC-compliant MQTT 3.1.1 WebSocket client
 * with automatic multi-broker failover (EMQX + HiveMQ public TLS WSS brokers)
 * so friends on both phones and computers can explore Earth together in real time:
 *
 *   - Public World room ('public') to encounter other explorers worldwide
 *   - Private Friend Rooms with short codes & shareable ?room=CODE invite links
 *   - Smoothly interpolated 3D articulated HumanAvatars (with live size scaling!)
 *   - Floating 3D player nametags with live distance + one-click Teleport to Friend
 *   - Automatic Last Will & Testament (LWT) disconnect cleanup + stale timeout
 */

import { HumanAvatar } from './avatar.js?v=81';
import { formatLength } from './config.js?v=91';
import { createQuadcopterPrimitives, DroneTrailRenderer } from './drone.js?v=92';

const Cesium = window.Cesium;

const MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];

const TOPIC_PREFIX = 'walktheworld/v1/r';
const STORAGE_NAME = 'wtw_mp_name';
const STORAGE_NAME_CUSTOM = 'wtw_mp_name_custom';
const STORAGE_COLOR = 'wtw_mp_color';

export const PLAYER_COLORS = [
  { name: 'Ocean', hex: '#2563eb' },
  { name: 'Crimson', hex: '#dc2626' },
  { name: 'Emerald', hex: '#059669' },
  { name: 'Amber', hex: '#d97706' },
  { name: 'Violet', hex: '#7c3aed' },
  { name: 'Teal', hex: '#0891b2' },
];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeUtf8String(str) {
  const bytes = textEncoder.encode(str);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function encodeRemainingLength(len) {
  const bytes = [];
  let x = len;
  do {
    let encoded = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encoded |= 0x80;
    bytes.push(encoded);
  } while (x > 0);
  return new Uint8Array(bytes);
}

function concatBytes(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

/**
 * Minimal, rock-solid MQTT 3.1.1 over WebSockets client (QoS 0 pub/sub + LWT + PINGREQ).
 */
class MiniMqttClient {
  constructor({ onConnect, onMessage, onDisconnect }) {
    this.onConnect = onConnect;
    this.onMessage = onMessage;
    this.onDisconnect = onDisconnect;

    this.ws = null;
    this.connected = false;
    this.brokerIndex = 0;
    this.clientId = '';
    this.willTopic = '';
    this.willPayload = '';
    this._rxBuf = new Uint8Array(0);
    this._pingTimer = null;
    this._packetId = 1;
  }

  connect(clientId, willTopic, willPayload, brokerIndex = 0) {
    this.disconnect(false);
    this.clientId = clientId;
    this.willTopic = willTopic;
    this.willPayload = willPayload;
    this.brokerIndex = brokerIndex % MQTT_BROKERS.length;

    const url = MQTT_BROKERS[this.brokerIndex];
    try {
      this.ws = new WebSocket(url, 'mqtt');
      this.ws.binaryType = 'arraybuffer';
    } catch {
      this.onDisconnect?.('error');
      return;
    }

    this.ws.onopen = () => {
      this._sendConnect();
    };

    this.ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        this._handleIncoming(new Uint8Array(ev.data));
      }
    };

    this.ws.onerror = () => {
      // onclose will follow cleanly
    };

    this.ws.onclose = () => {
      const wasConnected = this.connected;
      this._cleanupSocket();
      this.onDisconnect?.(wasConnected ? 'closed' : 'failed');
    };
  }

  _sendConnect() {
    const protoName = encodeUtf8String('MQTT');
    const protoLevel = new Uint8Array([0x04]); // MQTT 3.1.1
    const hasWill = Boolean(this.willTopic);
    const connectFlags = new Uint8Array([hasWill ? 0x06 : 0x02]); // CleanSession | WillFlag (QoS 0)
    const keepAlive = new Uint8Array([0x00, 0x1e]); // 30 seconds

    const varHeader = concatBytes(protoName, protoLevel, connectFlags, keepAlive);
    const payload = hasWill
      ? concatBytes(
          encodeUtf8String(this.clientId),
          encodeUtf8String(this.willTopic),
          encodeUtf8String(this.willPayload)
        )
      : encodeUtf8String(this.clientId);

    const remLen = encodeRemainingLength(varHeader.length + payload.length);
    const packet = concatBytes(new Uint8Array([0x10]), remLen, varHeader, payload);
    this._sendRaw(packet);
  }

  subscribe(topicFilter) {
    if (!this.connected) return;
    const pid = this._packetId++ & 0xffff || 1;
    const varHeader = new Uint8Array([(pid >> 8) & 0xff, pid & 0xff]);
    const payload = concatBytes(encodeUtf8String(topicFilter), new Uint8Array([0x00]));
    const remLen = encodeRemainingLength(varHeader.length + payload.length);
    const packet = concatBytes(new Uint8Array([0x82]), remLen, varHeader, payload);
    this._sendRaw(packet);
  }

  unsubscribe(topicFilter) {
    if (!this.connected) return;
    const pid = this._packetId++ & 0xffff || 1;
    const varHeader = new Uint8Array([(pid >> 8) & 0xff, pid & 0xff]);
    const payload = encodeUtf8String(topicFilter);
    const remLen = encodeRemainingLength(varHeader.length + payload.length);
    const packet = concatBytes(new Uint8Array([0xa2]), remLen, varHeader, payload);
    this._sendRaw(packet);
  }

  publish(topic, textPayload, retain = false) {
    if (!this.connected) return;
    const topicBytes = encodeUtf8String(topic);
    const msgBytes = textEncoder.encode(textPayload);
    const remLen = encodeRemainingLength(topicBytes.length + msgBytes.length);
    // MQTT 3.1.1 PUBLISH fixed header: 0x30 (QoS 0) | (retain ? 0x01 : 0x00)
    const headerByte = retain ? 0x31 : 0x30;
    const packet = concatBytes(new Uint8Array([headerByte]), remLen, topicBytes, msgBytes);
    this._sendRaw(packet);
  }

  disconnect(graceful = true) {
    if (graceful && this.connected) {
      this._sendRaw(new Uint8Array([0xe0, 0x00])); // MQTT DISCONNECT
    }
    const ws = this.ws;
    this._cleanupSocket();
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try { ws.close(); } catch {}
    }
  }

  _cleanupSocket() {
    this.connected = false;
    this.ws = null;
    this._rxBuf = new Uint8Array(0);
    if (this._pingTimer !== null) {
      clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
  }

  _sendRaw(bytes) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(bytes);
      } catch {}
    }
  }

  _handleIncoming(chunk) {
    this._rxBuf = concatBytes(this._rxBuf, chunk);

    while (this._rxBuf.length >= 2) {
      const header = this._rxBuf[0];
      let multiplier = 1;
      let remLen = 0;
      let idx = 1;
      let completeHeader = false;

      while (idx < this._rxBuf.length) {
        const b = this._rxBuf[idx++];
        remLen += (b & 0x7f) * multiplier;
        if ((b & 0x80) === 0) {
          completeHeader = true;
          break;
        }
        multiplier *= 128;
        if (multiplier > 128 * 128 * 128) {
          // Malformed packet: reset buffer
          this._rxBuf = new Uint8Array(0);
          return;
        }
      }

      if (!completeHeader || this._rxBuf.length < idx + remLen) {
        return; // Wait for rest of packet
      }

      const body = this._rxBuf.subarray(idx, idx + remLen);
      this._rxBuf = this._rxBuf.subarray(idx + remLen);

      const pktType = header >> 4;
      if (pktType === 2) {
        // CONNACK
        if (body.length >= 2 && body[1] === 0) {
          this.connected = true;
          this._pingTimer = setInterval(() => {
            this._sendRaw(new Uint8Array([0xc0, 0x00])); // PINGREQ
          }, 20000);
          this.onConnect?.();
        } else {
          this.disconnect(false);
          this.onDisconnect?.('refused');
        }
      } else if (pktType === 3) {
        // PUBLISH
        if (body.length >= 2) {
          const topicLen = (body[0] << 8) | body[1];
          const qos = (header >> 1) & 0x03;
          const payloadOffset = 2 + topicLen + (qos > 0 ? 2 : 0);
          if (payloadOffset <= body.length) {
            const topic = textDecoder.decode(body.subarray(2, 2 + topicLen));
            const payload = textDecoder.decode(body.subarray(payloadOffset));
            this.onMessage?.(topic, payload);
          }
        }
      }
    }
  }
}

export class MultiplayerManager {
  constructor(viewer, world, callbacks = {}) {
    this.viewer = viewer;
    this.world = world;
    this.callbacks = callbacks;
    this.isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 768;

    this.playerId = this._generateId(8);
    this.hasCustomName = this._loadHasCustomName();
    this.playerName = this._loadSavedName();
    this.playerColor = this._loadSavedColor();
    this.playerPicture = '';
    // Single shared global Public World (private rooms disabled)
    this.roomCode = 'public';

    this.status = 'connecting'; // 'connecting' | 'connected' | 'offline'
    this.brokerAttempt = 0;
    this._reconnectTimer = null;
    this._sendTimer = 0;
    this._cleanupTimer = 0;
    this._lastSentSig = '';
    this._gzDesiredChunks = new Set();
    this._gzSubscribedChunks = new Set();

    // Map<playerId, RemotePlayerState>
    this.remotes = new Map();
    this.maxRenderedRemotes = this.isMobile ? 12 : 24;

    // Single GPU-batched LabelCollection for crisp floating player nametags
    this.labelCollection = this.viewer.scene.primitives.add(
      new Cesium.LabelCollection({ scene: this.viewer.scene })
    );

    this._scratchLabelPos = new Cesium.Cartesian3();
    this._scratchUp = new Cesium.Cartesian3();
    this._scratchFwd = new Cesium.Cartesian3();
    this._scratchDronePos = new Cesium.Cartesian3();
    this._scratchDroneEnu = new Cesium.Matrix4();
    this._scratchDroneRot3 = new Cesium.Matrix3();
    this._scratchDroneLocal = new Cesium.Matrix4();
    this._scratchDroneWorld = new Cesium.Matrix4();

    this.client = new MiniMqttClient({
      onConnect: () => this._handleConnected(),
      onMessage: (topic, payload) => this._handleMessage(topic, payload),
      onDisconnect: (reason) => this._handleDisconnected(reason),
    });

    // Cleanly announce departure if user closes tab / refreshes
    const announceLeave = () => this._publishOffline();
    window.addEventListener('pagehide', announceLeave);
    window.addEventListener('beforeunload', announceLeave);

    this.connect();
  }

  _generateId(len = 8) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < len; i++) {
      s += chars[Math.floor(Math.random() * chars.length)];
    }
    return s;
  }

  _loadHasCustomName() {
    try {
      return localStorage.getItem(STORAGE_NAME_CUSTOM) === '1' &&
        Boolean((localStorage.getItem(STORAGE_NAME) || '').trim());
    } catch {
      return false;
    }
  }

  _loadSavedName() {
    try {
      if (localStorage.getItem(STORAGE_NAME_CUSTOM) === '1') {
        const saved = (localStorage.getItem(STORAGE_NAME) || '').trim();
        if (saved) return saved.slice(0, 20);
      }
    } catch {}
    const num = Math.floor(100 + Math.random() * 900);
    return `Explorer ${num}`;
  }

  /**
   * If the player hasn't manually entered a custom name, automatically name them
   * after the city they spawned in (e.g. "Paris", "Riga", "New York")!
   */
  setSpawnCityName(rawCityLabel) {
    if (this.hasCustomName) return;
    const raw = String(rawCityLabel || '').trim();
    if (!raw || raw.toLowerCase() === 'my location' || raw.toLowerCase() === 'demo plaza') return;
    // Extract clean city part if formatted like "Neighborhood, City" or "City, Country"
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    let city = parts[0] || raw;
    // If preset is "Times Square, NYC" or "Eiffel Tower, Paris", the 2nd part is the city!
    if (parts.length >= 2 && /square|tower|park|bridge|plaza|hill|harbor|harbour|quay|beach|colosseum|shibuya/i.test(parts[0])) {
      city = parts[1];
    }
    city = city.slice(0, 20).trim();
    if (!city || city === this.playerName) return;
    this.playerName = city;
    this._lastSentSig = '';
    this._notifyChange();
  }

  _loadSavedColor() {
    try {
      const saved = localStorage.getItem(STORAGE_COLOR);
      if (saved && /^#[0-9a-f]{6}$/i.test(saved)) return saved;
    } catch {}
    return PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)].hex;
  }

  getShareUrl() {
    const url = new URL(window.location.href);
    url.searchParams.delete('v');
    url.searchParams.delete('room');
    return url.toString();
  }

  setProfile(name, colorHex) {
    const trimmed = (name || '').trim().slice(0, 20);
    if (trimmed) {
      this.playerName = trimmed;
      this.hasCustomName = true;
      try {
        localStorage.setItem(STORAGE_NAME, this.playerName);
        localStorage.setItem(STORAGE_NAME_CUSTOM, '1');
      } catch {}
    } else {
      this.hasCustomName = false;
      try {
        localStorage.removeItem(STORAGE_NAME);
        localStorage.removeItem(STORAGE_NAME_CUSTOM);
      } catch {}
    }
    if (colorHex && /^#[0-9a-f]{6}$/i.test(colorHex)) {
      this.playerColor = colorHex;
      try { localStorage.setItem(STORAGE_COLOR, this.playerColor); } catch {}
    }
    this._lastSentSig = '';
    this._notifyChange();
  }

  setAvatarPicture(url) {
    const clean = typeof url === 'string' && /^https?:\/\//i.test(url.trim()) ? url.trim().slice(0, 260) : '';
    if (clean === this.playerPicture) return;
    this.playerPicture = clean;
    this._lastSentSig = '';
  }

  connect() {
    if (this._reconnectTimer !== null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    this.status = 'connecting';
    this._notifyChange();

    const willTopic = `${TOPIC_PREFIX}/${this.roomCode}/${this.playerId}`;
    const willPayload = JSON.stringify({ off: 1, id: this.playerId });
    const clientId = `wtw_${this.playerId}_${Math.floor(Math.random() * 999)}`;

    this.client.connect(clientId, willTopic, willPayload, this.brokerAttempt);
  }

  _handleConnected() {
    this.status = 'connected';
    this.brokerAttempt = 0;
    this._lastSentSig = '';
    this.client.subscribe(`${TOPIC_PREFIX}/${this.roomCode}/+`);
    // Immediately re-subscribe to all active Gray Zone refined chunk topics so MQTT broker pushes retained data!
    this._gzSubscribedChunks.clear();
    for (const chunkKey of this._gzDesiredChunks) {
      this.client.subscribe(`walktheworld/v1/gz/${chunkKey}`);
      this._gzSubscribedChunks.add(chunkKey);
    }
    this._notifyChange();
  }

  /**
   * Subscribe to the 3x3 neighborhood of shared retained Gray Zone chunks around (latDeg, lonDeg)
   * so ANY player who joins or travels near a previously refined region gets it instantaneously!
   */
  syncGrayZoneChunksAround(latDeg, lonDeg, chunkDeg = 0.04) {
    if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return;
    const cLat = Math.floor(latDeg / chunkDeg);
    const cLon = Math.floor(lonDeg / chunkDeg);
    const wanted = new Set();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        wanted.add(`${cLat + dy}_${cLon + dx}`);
      }
    }
    this._gzDesiredChunks = wanted;
    if (!this.client.connected) return;

    for (const key of wanted) {
      if (!this._gzSubscribedChunks.has(key)) {
        this.client.subscribe(`walktheworld/v1/gz/${key}`);
        this._gzSubscribedChunks.add(key);
      }
    }
    for (const key of Array.from(this._gzSubscribedChunks)) {
      if (!wanted.has(key)) {
        this.client.unsubscribe(`walktheworld/v1/gz/${key}`);
        this._gzSubscribedChunks.delete(key);
      }
    }
  }

  /**
   * Persist a refined Gray Zone chunk to the shared global MQTT broker using RETAIN=true
   * so every future player who joins receives the exact refined border immediately!
   */
  publishGrayZoneChunk(chunkKey, rlePayload, refinedCount = 0) {
    if (!this.client.connected || !chunkKey || !rlePayload) return false;
    const payload = JSON.stringify({
      t: 'gz',
      v: 1,
      k: chunkKey,
      r: rlePayload,
      n: refinedCount,
      from: this.playerId,
      ts: Date.now(),
    });
    if (payload.length > 14000) return false;
    this.client.publish(`walktheworld/v1/gz/${chunkKey}`, payload, true);
    return true;
  }

  _handleDisconnected() {
    this.status = 'offline';
    this._notifyChange();

    // Rotate to alternate public WSS broker and reconnect gracefully
    this.brokerAttempt++;
    const delayMs = Math.min(10000, 2200 * Math.min(4, this.brokerAttempt));
    if (this._reconnectTimer !== null) clearTimeout(this._reconnectTimer);
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this.connect();
    }, delayMs);
  }

  _publishOffline() {
    if (this.client.connected) {
      const topic = `${TOPIC_PREFIX}/${this.roomCode}/${this.playerId}`;
      this.client.publish(topic, JSON.stringify({ off: 1, id: this.playerId }));
    }
  }

  /**
   * Immediately transmit a physics-based melee/gunshot hit to another online player.
   */
  sendCombatHit(targetId, hitPayload) {
    if (!this.client.connected || !targetId) return;
    const topic = `${TOPIC_PREFIX}/${this.roomCode}/hit`;
    const msg = JSON.stringify({
      t: 'hit',
      from: this.playerId,
      fromName: this.playerName,
      to: targetId,
      ...hitPayload,
    });
    this.client.publish(topic, msg);
  }

  /**
   * Share a lightweight captured photo-wall scan live to other explorers in the public world.
   */
  broadcastWorldScan(meta) {
    if (!this.client.connected || !meta || meta.type !== 'photo') return;
    if (!meta.assetUrl || meta.assetUrl.length > 90000) return;
    const topic = `${TOPIC_PREFIX}/${this.roomCode}/scan`;
    this.client.publish(topic, JSON.stringify({ t: 'scan', from: this.playerId, meta }));
  }

  /**
   * Broadcast a freshly sprayed 3D graffiti stroke live to all online players in the world!
   */
  broadcastGraffitiStroke(stroke) {
    if (!this.client.connected || !stroke || !Array.isArray(stroke.pts) || stroke.pts.length === 0) return;
    const topic = `${TOPIC_PREFIX}/${this.roomCode}/graf`;
    const payload = JSON.stringify({ t: 'graf', from: this.playerId, stroke });
    if (payload.length <= 24000) {
      this.client.publish(topic, payload);
    }
  }

  /**
   * Broadcast King of the Hill hold-time score or clinch victory to all online players.
   */
  broadcastKothUpdate(payload) {
    if (!this.client.connected || !payload) return;
    const topic = `${TOPIC_PREFIX}/${this.roomCode}/koth`;
    this.client.publish(topic, JSON.stringify({ t: 'koth', from: this.playerId, ...payload }));
  }

  /**
   * Broadcast placed house doors, interiors, door open/close toggles & windows live to peers.
   */
  broadcastHouseUpdate(payload) {
    if (!this.client.connected || !payload) return;
    const topic = `${TOPIC_PREFIX}/${this.roomCode}/house`;
    this.client.publish(topic, JSON.stringify({ t: 'house', from: this.playerId, ...payload }));
  }

  /**
   * Send a peer-targeted WebRTC proximity voice chat signal (offer, answer, ICE, bye).
   */
  sendVoiceSignal(targetId, payload) {
    if (!this.client.connected || !targetId || !payload) return;
    const topic = `${TOPIC_PREFIX}/${this.roomCode}/rtc`;
    this.client.publish(topic, JSON.stringify({
      t: 'rtc',
      from: this.playerId,
      to: targetId,
      ...payload,
    }));
  }

  /**
   * Broadcast a global multiplayer chat message to all online players in the world!
   */
  sendChatMessage(text) {
    const clean = String(text || '').trim().slice(0, 180);
    if (!clean) return null;
    const msg = {
      t: 'chat',
      id: `${this.playerId}_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      from: this.playerId,
      name: this.playerName,
      color: this.playerColor,
      text: clean,
      ts: Date.now(),
    };
    if (this.client.connected) {
      const topic = `${TOPIC_PREFIX}/${this.roomCode}/chat`;
      this.client.publish(topic, JSON.stringify(msg));
    }
    return msg;
  }

  _handleMessage(topic, rawPayload) {
    let data;
    try {
      data = JSON.parse(rawPayload);
    } catch {
      return;
    }

    if (!data) return;

    // Handle retained & live shared refined Gray Zone chunks (from any player past or present!)
    if (data.t === 'gz' && data.k && typeof data.r === 'string') {
      if (data.from !== this.playerId) {
        this.callbacks.onGrayZoneChunk?.(data);
      }
      return;
    }

    // Handle instant combat hit messages targeted to local player
    if (data.t === 'hit') {
      if (data.to === this.playerId && data.from !== this.playerId) {
        this.callbacks.onCombatHit?.(data);
      }
      return;
    }

    // Handle live world photo-wall scans shared by nearby players
    if (data.t === 'scan') {
      if (data.from !== this.playerId && data.meta) {
        this.callbacks.onPeerScan?.(data.meta);
      }
      return;
    }

    // Handle live 3D graffiti strokes sprayed by other players
    if (data.t === 'graf') {
      if (data.from !== this.playerId && data.stroke) {
        this.callbacks.onPeerGraffiti?.(data.stroke);
      }
      return;
    }

    // Handle live King of the Hill score & clinch-victory broadcasts
    if (data.t === 'koth') {
      if (data.from !== this.playerId) {
        this.callbacks.onKothUpdate?.(data);
      }
      return;
    }

    // Handle live placed house doors, interiors, door toggles & windows from other players
    if (data.t === 'house') {
      if (data.from !== this.playerId) {
        this.callbacks.onPeerHouse?.(data);
      }
      return;
    }

    // Handle peer-targeted WebRTC proximity voice signaling
    if (data.t === 'rtc') {
      if (data.to === this.playerId && data.from !== this.playerId) {
        this.callbacks.onVoiceSignal?.(data);
      }
      return;
    }

    // Handle live global multiplayer chat messages
    if (data.t === 'chat') {
      if (data.from !== this.playerId && typeof data.text === 'string' && data.text.trim()) {
        this.callbacks.onChatMessage?.({
          id: data.id || `${data.from}_${Date.now()}`,
          from: data.from,
          name: String(data.name || 'Explorer').slice(0, 24),
          color: typeof data.color === 'string' ? data.color : '#60a5fa',
          text: String(data.text).trim().slice(0, 180),
          ts: Number(data.ts) || Date.now(),
        });
      }
      return;
    }

    if (typeof data.id !== 'string' || data.id === this.playerId) return;

    if (data.off) {
      this._removeRemote(data.id);
      return;
    }

    if (!Number.isFinite(data.la) || !Number.isFinite(data.lo)) return;

    const now = performance.now();
    const latRad = Cesium.Math.toRadians(Cesium.Math.clamp(data.la, -89.9999, 89.9999));
    const lonRad = Cesium.Math.toRadians(data.lo);
    const feetH = Number.isFinite(data.h) ? data.h : 0;
    const fx = Number.isFinite(data.fx) ? data.fx : 0;
    const fy = Number.isFinite(data.fy) ? data.fy : 0;
    const fz = Number.isFinite(data.fz) ? data.fz : 1;
    const speedRatio = Number.isFinite(data.sr) ? Math.max(0, Math.min(3, data.sr)) : 0;
    const crouch = Number.isFinite(data.cr) ? Math.max(0, Math.min(1, data.cr)) : 0;
    const scale = Number.isFinite(data.sc) ? Math.max(1, Math.min(850000, data.sc)) : 1;
    const hp = Number.isFinite(data.hp) ? Math.max(0, Math.min(100, data.hp)) : 100;
    const combatAnim = typeof data.ca === 'string' ? data.ca : '';
    const combatU = Number.isFinite(data.cu) ? Math.max(0, Math.min(1, data.cu)) : 0;
    const weaponId = typeof data.w === 'string' ? data.w : 'fists';
    const muzzleFlash = Boolean(data.mf);
    const swimBlend = Number.isFinite(data.sw) ? Math.max(0, Math.min(1, data.sw)) : 0;
    const voiceEnabled = Boolean(data.vc);
    const speaking = Boolean(data.sp);
    const picture = typeof data.pic === 'string' && /^https?:\/\//i.test(data.pic) ? data.pic.slice(0, 260) : '';
    const name = typeof data.n === 'string' && data.n.trim() ? data.n.trim().slice(0, 20) : 'Explorer';
    const color = typeof data.c === 'string' && /^#[0-9a-f]{6}$/i.test(data.c) ? data.c : '#2563eb';
    const rawDr = data.dr && Number.isFinite(data.dr.la) && Number.isFinite(data.dr.lo) ? data.dr : null;
    const droneActive = Boolean(rawDr);
    const dLatRad = rawDr ? Cesium.Math.toRadians(Cesium.Math.clamp(rawDr.la, -89.9999, 89.9999)) : 0;
    const dLonRad = rawDr ? Cesium.Math.toRadians(rawDr.lo) : 0;
    const dAlt = rawDr && Number.isFinite(rawDr.h) ? rawDr.h : 0;
    const dQuat = rawDr && Number.isFinite(rawDr.qw)
      ? Cesium.Quaternion.normalize(
          new Cesium.Quaternion(
            Number(rawDr.qx) || 0,
            Number(rawDr.qy) || 0,
            Number(rawDr.qz) || 0,
            Number(rawDr.qw)
          ),
          new Cesium.Quaternion()
        )
      : new Cesium.Quaternion(0, 0, 0, 1);

    let remote = this.remotes.get(data.id);
    if (!remote) {
      if (this.remotes.size >= this.maxRenderedRemotes) return;

      const avatar = new HumanAvatar(this.viewer, {
        jacketColor: color,
        enableShadows: !this.isMobile,
      });
      avatar.setVisible(true);
      if (picture) avatar.setFacePhoto(picture);

      const label = this.labelCollection.add({
        position: Cesium.Cartesian3.fromRadians(lonRad, latRad, feetH + 2.2 * scale),
        text: name,
        font: '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('rgba(11, 16, 28, 0.72)'),
        backgroundPadding: new Cesium.Cartesian2(7, 4),
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -8),
        disableDepthTestDistance: 30000,
      });

      remote = {
        id: data.id,
        name,
        color,
        avatar,
        label,
        // Current interpolated state
        latRad,
        lonRad,
        feetHeight: feetH,
        fx,
        fy,
        fz,
        speedRatio,
        crouch,
        scale,
        hp,
        combatAnim,
        combatU,
        weaponId,
        muzzleFlash,
        swimBlend,
        voiceEnabled,
        speaking,
        swimPhase: 0,
        walkPhase: 0,
        // Latest network target state
        tLatRad: latRad,
        tLonRad: lonRad,
        tFeetHeight: feetH,
        tFx: fx,
        tFy: fy,
        tFz: fz,
        tSpeedRatio: speedRatio,
        tCrouch: crouch,
        tScale: scale,
        tSwimBlend: swimBlend,
        // Remote FPV drone 3D model, attitude & sky trail state
        droneActive,
        droneLatRad: dLatRad,
        droneLonRad: dLonRad,
        droneAlt: dAlt,
        droneQuat: Cesium.Quaternion.clone(dQuat),
        tDroneLatRad: dLatRad,
        tDroneLonRad: dLonRad,
        tDroneAlt: dAlt,
        tDroneQuat: Cesium.Quaternion.clone(dQuat),
        droneFramePrim: null,
        dronePropsPrim: null,
        droneLabel: null,
        droneTrail: null,
        lastSeenMs: now,
      };
      this.remotes.set(data.id, remote);
      this._notifyChange();
    } else {
      remote.lastSeenMs = now;
      const metaChanged = remote.name !== name || remote.color !== color;
      remote.name = name;
      if (remote.color !== color) {
        remote.color = color;
        remote.avatar.destroy();
        remote.avatar = new HumanAvatar(this.viewer, {
          jacketColor: color,
          enableShadows: !this.isMobile,
        });
        remote.avatar.setVisible(true);
        if (picture) remote.avatar.setFacePhoto(picture);
        remote.droneTrail?.setColor(color);
      } else if (picture && remote.picture !== picture) {
        remote.avatar.setFacePhoto(picture);
      }
      remote.picture = picture;

      // Snap immediately if remote player teleported far (> 500 m) instead of sliding across Earth
      const dLatM = (latRad - remote.latRad) * 6371000;
      const dLonM = (lonRad - remote.lonRad) * 6371000 * Math.cos(latRad);
      if (Math.hypot(dLatM, dLonM) > Math.max(500, scale * 250)) {
        remote.latRad = latRad;
        remote.lonRad = lonRad;
        remote.feetHeight = feetH;
        remote.scale = scale;
      }

      remote.tLatRad = latRad;
      remote.tLonRad = lonRad;
      remote.tFeetHeight = feetH;
      remote.tFx = fx;
      remote.tFy = fy;
      remote.tFz = fz;
      remote.tSpeedRatio = speedRatio;
      remote.tCrouch = crouch;
      remote.tScale = scale;
      remote.hp = hp;
      remote.combatAnim = combatAnim;
      remote.combatU = combatU;
      remote.weaponId = weaponId;
      remote.muzzleFlash = muzzleFlash;
      remote.tSwimBlend = swimBlend;
      remote.voiceEnabled = voiceEnabled;
      remote.speaking = speaking;

      // Update remote FPV drone target pose (snapping cleanly on fresh launch or > 250 m reset)
      if (droneActive) {
        const wasActive = Boolean(remote.droneActive);
        const jumpM = wasActive
          ? Math.hypot(
              (dLatRad - remote.droneLatRad) * 6371000,
              (dLonRad - remote.droneLonRad) * 6371000 * Math.cos(dLatRad),
              dAlt - remote.droneAlt
            )
          : Infinity;
        if (!wasActive || jumpM > 250) {
          remote.droneLatRad = dLatRad;
          remote.droneLonRad = dLonRad;
          remote.droneAlt = dAlt;
          Cesium.Quaternion.clone(dQuat, remote.droneQuat);
          remote.droneTrail?.clear();
        }
        remote.tDroneLatRad = dLatRad;
        remote.tDroneLonRad = dLonRad;
        remote.tDroneAlt = dAlt;
        Cesium.Quaternion.clone(dQuat, remote.tDroneQuat);
      }
      remote.droneActive = droneActive;

      if (metaChanged) this._notifyChange();
    }
  }

  _destroyRemoteDrone(remote) {
    const scene = this.viewer.scene;
    if (remote.droneFramePrim && !remote.droneFramePrim.isDestroyed()) {
      scene.primitives.remove(remote.droneFramePrim);
    }
    if (remote.dronePropsPrim && !remote.dronePropsPrim.isDestroyed()) {
      scene.primitives.remove(remote.dronePropsPrim);
    }
    if (remote.droneLabel) {
      this.labelCollection.remove(remote.droneLabel);
    }
    remote.droneTrail?.destroy();
    remote.droneFramePrim = null;
    remote.dronePropsPrim = null;
    remote.droneLabel = null;
    remote.droneTrail = null;
  }

  _removeRemote(id) {
    const remote = this.remotes.get(id);
    if (!remote) return;
    this._destroyRemoteDrone(remote);
    remote.avatar.destroy();
    if (remote.label) {
      this.labelCollection.remove(remote.label);
    }
    this.remotes.delete(id);
    this._notifyChange();
  }

  _clearAllRemotes() {
    for (const remote of this.remotes.values()) {
      this._destroyRemoteDrone(remote);
      remote.avatar.destroy();
      if (remote.label) {
        this.labelCollection.remove(remote.label);
      }
    }
    this.remotes.clear();
  }

  /**
   * Called every animation frame from app.js:
   *  - Broadcasts local player state (8 Hz moving, 15 Hz flying FPV drone, 1 Hz idle)
   *  - Smoothly interpolates & animates all remote 3D avatars, remote FPV drones + sky trails + nametags
   *  - Cleans up timed-out peers
   */
  update(dt, player, combatState = null, voiceState = null, droneState = null) {
    const safeDt = Math.min(dt, 0.05);

    // 1. Broadcast local player state (including live combat pose, HP, swimming, voice & live 3D FPV drone!)
    if (this.client.connected && player) {
      this._sendTimer += safeDt;
      const latDeg = Cesium.Math.toDegrees(player.latRad);
      const lonDeg = Cesium.Math.toDegrees(player.lonRad);
      const fwd = player.forwardEcef;
      const speedRatio = player.currentSpeedMs / Math.max(0.5, 2.78 * player.scale);
      const hp = combatState ? Math.round(combatState.hp) : 100;
      const ca = combatState?.animType || '';
      const cu = combatState ? Number((combatState.animU || 0).toFixed(2)) : 0;
      const w = combatState?.weaponId || 'fists';
      const mf = combatState?.muzzleFlash ? 1 : 0;
      const sw = Number((player.swimBlend || 0).toFixed(2));
      const vc = voiceState?.voiceEnabled ? 1 : 0;
      const sp = voiceState?.speaking ? 1 : 0;
      const pic = this.playerPicture || '';
      const dr = droneState?.active
        ? {
            la: Number(droneState.lat.toFixed(6)),
            lo: Number(droneState.lon.toFixed(6)),
            h: Number(droneState.alt.toFixed(2)),
            qx: Number(droneState.qx.toFixed(3)),
            qy: Number(droneState.qy.toFixed(3)),
            qz: Number(droneState.qz.toFixed(3)),
            qw: Number(droneState.qw.toFixed(3)),
          }
        : undefined;
      const drSig = dr ? `${dr.la},${dr.lo},${dr.h},${dr.qx},${dr.qy},${dr.qz}` : '';
      const sig = `${latDeg.toFixed(6)},${lonDeg.toFixed(6)},${Math.round(player.feetHeight * 10)},${fwd.x.toFixed(2)},${fwd.y.toFixed(2)},${player.scale.toFixed(2)},${player.crouchAmount.toFixed(2)},${hp},${ca},${w},${mf},${sw},${vc},${sp},${pic ? 1 : 0},${drSig}`;
      const moved = sig !== this._lastSentSig;
      const interval = dr ? 0.065 : (ca || mf) ? 0.08 : moved ? 0.125 : 1.0;

      if (this._sendTimer >= interval) {
        this._sendTimer = 0;
        this._lastSentSig = sig;
        const topic = `${TOPIC_PREFIX}/${this.roomCode}/${this.playerId}`;
        const msg = JSON.stringify({
          id: this.playerId,
          n: this.playerName,
          c: this.playerColor,
          pic: pic || undefined,
          la: Number(latDeg.toFixed(6)),
          lo: Number(lonDeg.toFixed(6)),
          h: Number(player.feetHeight.toFixed(2)),
          fx: Number(fwd.x.toFixed(3)),
          fy: Number(fwd.y.toFixed(3)),
          fz: Number(fwd.z.toFixed(3)),
          sr: Number(speedRatio.toFixed(2)),
          cr: Number(player.crouchAmount.toFixed(2)),
          sc: Number(player.scale.toFixed(2)),
          hp,
          ca,
          cu,
          w,
          mf,
          sw,
          vc,
          sp,
          dr,
        });
        this.client.publish(topic, msg);
      }
    }

    // 2. Interpolate & render remote 3D human avatars + floating nametags
    if (this.remotes.size > 0 && player) {
      const blend = Math.min(1, safeDt * 10);
      const now = performance.now();
      const staleIds = [];

      for (const remote of this.remotes.values()) {
        if (now - remote.lastSeenMs > 18000) {
          staleIds.push(remote.id);
          continue;
        }

        const prevLat = remote.latRad;
        const prevLon = remote.lonRad;

        remote.latRad = Cesium.Math.lerp(remote.latRad, remote.tLatRad, blend);
        // Shortest-angle longitude interpolation across ±180° antimeridian
        let dLon = remote.tLonRad - remote.lonRad;
        if (dLon > Math.PI) dLon -= Math.PI * 2;
        if (dLon < -Math.PI) dLon += Math.PI * 2;
        remote.lonRad += dLon * blend;

        remote.feetHeight = Cesium.Math.lerp(remote.feetHeight, remote.tFeetHeight, blend);
        remote.fx = Cesium.Math.lerp(remote.fx, remote.tFx, blend);
        remote.fy = Cesium.Math.lerp(remote.fy, remote.tFy, blend);
        remote.fz = Cesium.Math.lerp(remote.fz, remote.tFz, blend);
        remote.speedRatio = Cesium.Math.lerp(remote.speedRatio, remote.tSpeedRatio, blend);
        remote.crouch = Cesium.Math.lerp(remote.crouch, remote.tCrouch, blend);
        remote.scale = Cesium.Math.lerp(remote.scale, remote.tScale, blend);
        remote.swimBlend = Cesium.Math.lerp(remote.swimBlend || 0, remote.tSwimBlend || 0, blend);
        if (remote.swimBlend > 0.05) {
          remote.swimPhase = ((remote.swimPhase || 0) + safeDt * (remote.speedRatio > 0.3 ? 4.8 : 2.5)) % (Math.PI * 200);
        }

        const stepM = Math.hypot(
          (remote.latRad - prevLat) * 6371000,
          (remote.lonRad - prevLon) * 6371000 * Math.cos(remote.latRad)
        );
        const strideLen = 0.78 * remote.scale;
        if (stepM > 0.0005 * remote.scale) {
          remote.walkPhase += (stepM / Math.max(strideLen, 0.1)) * Math.PI;
        } else if (remote.speedRatio > 0.15) {
          remote.walkPhase += safeDt * 6.5 * Math.min(remote.speedRatio, 1.8);
        }

        // Compute horizontal distance to local player
        const distM = this._haversineMeters(
          player.latRad,
          player.lonRad,
          remote.latRad,
          remote.lonRad
        );

        // Hide BIG players' feet (and lower shins when colossal & close) for smaller players
        // so giant explorers never visually stomp on smaller players!
        const scaleRatio = remote.scale / Math.max(1.0, player.scale);
        const hideGiantFeet = scaleRatio >= 2.0;
        const hideGiantShins = scaleRatio >= 8.0 && distM < remote.scale * 1.5;
        remote.avatar.setHideFeet(hideGiantFeet, hideGiantShins);

        // Compute ECEF position & up normal for avatar + nametag
        Cesium.Cartesian3.fromRadians(
          remote.lonRad,
          remote.latRad,
          remote.feetHeight,
          undefined,
          this._scratchLabelPos
        );
        Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(this._scratchLabelPos, this._scratchUp);
        this._scratchFwd.x = remote.fx;
        this._scratchFwd.y = remote.fy;
        this._scratchFwd.z = remote.fz;
        if (Cesium.Cartesian3.magnitudeSquared(this._scratchFwd) < 1e-6) {
          this._scratchFwd.x = 0;
          this._scratchFwd.y = 0;
          this._scratchFwd.z = 1;
        }

        const remoteSwim = remote.swimBlend > 0.02
          ? { blend: remote.swimBlend, phase: remote.swimPhase, moveBlend: Math.min(1, remote.speedRatio), sprintBlend: Math.max(0, Math.min(1, remote.speedRatio - 0.8)) }
          : null;
        const remoteCombat = (remote.combatAnim || (remote.weaponId && remote.weaponId !== 'fists'))
          ? {
              type: remote.combatAnim || null,
              u: remote.combatU,
              weaponId: remote.weaponId || 'fists',
              muzzleFlash: Boolean(remote.muzzleFlash),
            }
          : { weaponId: 'fists' };

        remote.avatar.update(
          remote.lonRad,
          remote.latRad,
          remote.feetHeight,
          this._scratchFwd,
          this._scratchUp,
          remote.walkPhase,
          remote.speedRatio,
          remote.crouch,
          remote.scale,
          null,
          remoteSwim,
          remoteCombat,
          remote.droneActive ? { type: 'fpv_pilot', u: 1.0 } : null
        );

        // Render & smoothly interpolate this remote player's live 3D FPV Drone + glowing sky trail!
        if (remote.droneActive) {
          if (!remote.droneFramePrim) {
            const { framePrim, propsPrim } = createQuadcopterPrimitives(this.viewer, remote.color, 1.35);
            remote.droneFramePrim = framePrim;
            remote.dronePropsPrim = propsPrim;
            remote.droneTrail = new DroneTrailRenderer(this.viewer, remote.color, 60);
            remote.droneLabel = this.labelCollection.add({
              position: Cesium.Cartesian3.fromRadians(remote.droneLonRad, remote.droneLatRad, remote.droneAlt + 0.65),
              text: `🛸 ${remote.name}`,
              font: '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
              fillColor: Cesium.Color.fromCssColorString('#e0f2fe'),
              outlineColor: Cesium.Color.BLACK,
              outlineWidth: 2,
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
              showBackground: true,
              backgroundColor: Cesium.Color.fromCssColorString('rgba(11, 16, 28, 0.72)'),
              backgroundPadding: new Cesium.Cartesian2(6, 3),
              horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
              verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
              pixelOffset: new Cesium.Cartesian2(0, -6),
              disableDepthTestDistance: 12000,
              distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 2500),
            });
          }
          const dBlend = Math.min(1, safeDt * 14);
          remote.droneLatRad = Cesium.Math.lerp(remote.droneLatRad, remote.tDroneLatRad, dBlend);
          let ddLon = remote.tDroneLonRad - remote.droneLonRad;
          if (ddLon > Math.PI) ddLon -= Math.PI * 2;
          if (ddLon < -Math.PI) ddLon += Math.PI * 2;
          remote.droneLonRad += ddLon * dBlend;
          remote.droneAlt = Cesium.Math.lerp(remote.droneAlt, remote.tDroneAlt, dBlend);
          Cesium.Quaternion.slerp(remote.droneQuat, remote.tDroneQuat, dBlend, remote.droneQuat);

          Cesium.Cartesian3.fromRadians(
            remote.droneLonRad,
            remote.droneLatRad,
            remote.droneAlt,
            undefined,
            this._scratchDronePos
          );
          Cesium.Transforms.eastNorthUpToFixedFrame(this._scratchDronePos, undefined, this._scratchDroneEnu);
          Cesium.Matrix3.fromQuaternion(remote.droneQuat, this._scratchDroneRot3);
          Cesium.Matrix4.fromRotationTranslation(this._scratchDroneRot3, Cesium.Cartesian3.ZERO, this._scratchDroneLocal);
          Cesium.Matrix4.multiply(this._scratchDroneEnu, this._scratchDroneLocal, this._scratchDroneWorld);

          remote.droneFramePrim.show = true;
          remote.dronePropsPrim.show = true;
          Cesium.Matrix4.clone(this._scratchDroneWorld, remote.droneFramePrim.modelMatrix);
          Cesium.Matrix4.clone(this._scratchDroneWorld, remote.dronePropsPrim.modelMatrix);

          if (remote.droneLabel) {
            remote.droneLabel.show = true;
            remote.droneLabel.position = new Cesium.Cartesian3(
              this._scratchDronePos.x + this._scratchUp.x * 0.65,
              this._scratchDronePos.y + this._scratchUp.y * 0.65,
              this._scratchDronePos.z + this._scratchUp.z * 0.65
            );
            const dTag = `🛸 ${remote.name}`;
            if (remote.droneLabel.text !== dTag) remote.droneLabel.text = dTag;
          }
          remote.droneTrail?.pushPoint(this._scratchDronePos, now);
        } else {
          if (remote.droneFramePrim) remote.droneFramePrim.show = false;
          if (remote.dronePropsPrim) remote.dronePropsPrim.show = false;
          if (remote.droneLabel) remote.droneLabel.show = false;
          remote.droneTrail?.fadeStep(now);
        }

        // Update floating nametag above remote player's head (shows live HP when damaged!)
        const headOffset = (2.15 - remote.crouch * 0.35) * remote.scale;
        this._scratchLabelPos.x += this._scratchUp.x * headOffset;
        this._scratchLabelPos.y += this._scratchUp.y * headOffset;
        this._scratchLabelPos.z += this._scratchUp.z * headOffset;
        remote.label.position = this._scratchLabelPos;

        const voiceTag = remote.speaking ? '🔊 ' : '';
        const hpTag = remote.hp <= 0 ? ' · 💀 KO' : remote.hp < 100 ? ` · ❤️ ${Math.round(remote.hp)}` : '';
        const labelText = voiceTag + (distM >= 50 ? `${remote.name} · ${this._formatDistance(distM)}` : remote.name) + hpTag;
        if (remote.label.text !== labelText) {
          remote.label.text = labelText;
        }
      }

      for (const id of staleIds) {
        this._removeRemote(id);
      }
    }
  }

  _haversineMeters(lat1, lon1, lat2, lon2) {
    const dLat = lat2 - lat1;
    const dLon = lon2 - lon1;
    const a =
      Math.sin(dLat * 0.5) ** 2 +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon * 0.5) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  }

  _formatDistance(meters) {
    if (meters < 1000) return `${Math.round(meters)} m`;
    if (meters < 100000) return `${(meters / 1000).toFixed(1)} km`;
    return `${Math.round(meters / 1000).toLocaleString()} km`;
  }

  getOnlineCount() {
    return this.status === 'connected' ? 1 + this.remotes.size : 0;
  }

  /**
   * Return sorted list of online remote players (nearest first) for the Multiplayer modal.
   */
  getRemotePlayersList(player) {
    const list = [];
    for (const r of this.remotes.values()) {
      const distM = player
        ? this._haversineMeters(player.latRad, player.lonRad, r.latRad, r.lonRad)
        : 0;
      list.push({
        id: r.id,
        name: r.name,
        color: r.color,
        latDeg: Cesium.Math.toDegrees(r.latRad),
        lonDeg: Cesium.Math.toDegrees(r.lonRad),
        feetHeight: r.feetHeight,
        scale: r.scale,
        sizeText: formatLength(1.8 * r.scale),
        voiceEnabled: Boolean(r.voiceEnabled),
        speaking: Boolean(r.speaking),
        distM,
        distText: this._formatDistance(distM),
      });
    }
    list.sort((a, b) => a.distM - b.distM);
    return list;
  }

  _notifyChange() {
    this.callbacks.onStateChange?.();
  }
}
