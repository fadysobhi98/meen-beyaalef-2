// net.js — room transport. One relay server; no phone hosts the game.
// Primary: Supabase Realtime over a plain WebSocket (no library needed).
// Fallback: public MQTT broker (mqtt.js loaded from a CDN only if needed).

export const SUPA_WS =
  'wss://vyjuinskghnfndvchlkv.supabase.co/realtime/v1/websocket?apikey=sb_publishable_cazN6xdYu_i1j0GLskPNhA_LRAm__gD&vsn=1.0.0';
const SUPA_KEY = 'sb_publishable_cazN6xdYu_i1j0GLskPNhA_LRAm__gD';
const MQTT_URL = 'wss://broker.emqx.io:8084/mqtt';

export class SupaNet {
  constructor({ room, onMsg, onStatus }) {
    this.kind = 'supabase';
    this.topic = 'realtime:meen-' + room;
    this.onMsg = onMsg;
    this.onStatus = onStatus || (() => {});
    this.dead = false;
    this.joined = false;
    this.queue = [];
    this.attempt = 0;
  }

  connect() {
    if (this.dead) return;
    this.onStatus('connecting');
    let ws;
    try {
      ws = new WebSocket(SUPA_WS);
    } catch (e) {
      this.onStatus('offline');
      this.retry();
      return;
    }
    this.ws = ws;
    this.refN = 0;

    ws.onopen = () => {
      this.attempt = 0;
      this.sendRaw({
        topic: this.topic,
        event: 'phx_join',
        payload: { config: { broadcast: { self: false }, presence: { key: '' } }, access_token: SUPA_KEY },
        ref: String(++this.refN),
      });
      this.heart = setInterval(() => {
        this.sendRaw({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: null });
      }, 25000);
    };

    ws.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      if (m.event === 'phx_reply' && m.payload && m.payload.status === 'ok' && !this.joined) {
        this.joined = true;
        this.onStatus('online');
        const q = this.queue;
        this.queue = [];
        q.forEach((o) => this.send(o));
        return;
      }
      if (m.event === 'broadcast' && m.payload && m.payload.payload) {
        this.onMsg(m.payload.payload);
      }
    };

    ws.onclose = () => {
      this.joined = false;
      clearInterval(this.heart);
      if (this.dead) return;
      this.onStatus('offline');
      this.retry();
    };
    ws.onerror = () => {
      this.joined = false;
      this.onStatus('offline');
    };
  }

  retry() {
    if (this.dead) return;
    this.attempt++;
    const wait = Math.min(800 * this.attempt, 6000);
    setTimeout(() => {
      if (!this.dead) this.connect();
    }, wait);
  }

  sendRaw(obj) {
    try {
      if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
    } catch (_) {}
  }

  send(obj) {
    if (!this.joined) {
      if (this.queue.length < 40) this.queue.push(obj);
      return;
    }
    this.sendRaw({ topic: this.topic, event: 'broadcast', payload: { type: 'broadcast', event: 'm', payload: obj }, ref: null });
  }

  close() {
    this.dead = true;
    clearInterval(this.heart);
    try {
      this.ws.close();
    } catch (_) {}
  }
}

export class MqttNet {
  constructor({ room, onMsg, onStatus, mqttLib }) {
    this.kind = 'mqtt';
    this.topic = 'meenbeyaalef/' + room;
    this.onMsg = onMsg;
    this.onStatus = onStatus || (() => {});
    this.mqttLib = mqttLib;
    this.dead = false;
  }

  connect() {
    const mqtt = this.mqttLib;
    this.onStatus('connecting');
    this.client = mqtt.connect(MQTT_URL, {
      clientId: 'meen_' + Math.random().toString(16).slice(2, 10),
      clean: true,
      keepalive: 30,
      reconnectPeriod: 2000,
      connectTimeout: 8000,
    });
    this.client.on('connect', () => {
      this.client.subscribe(this.topic, { qos: 0 }, (err) => this.onStatus(err ? 'offline' : 'online'));
    });
    this.client.on('message', (_t, buf) => {
      try {
        this.onMsg(JSON.parse(buf.toString()));
      } catch (_) {}
    });
    this.client.on('error', () => this.onStatus('offline'));
    this.client.on('close', () => this.onStatus('offline'));
  }

  send(obj) {
    if (!this.client || !this.client.connected) return;
    this.client.publish(this.topic, JSON.stringify(obj), { qos: 0 });
  }

  close() {
    this.dead = true;
    try {
      this.client.end(true);
    } catch (_) {}
  }
}

export function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => res(true);
    s.onerror = () => rej(new Error('load failed'));
    document.head.appendChild(s);
  });
}
