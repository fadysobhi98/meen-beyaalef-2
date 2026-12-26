// room.js — منطق الغرفة: نبضات الحضور، اختيار الكابتن، إرسال الحالة، وتنفيذ الطلبات.
// مستقل عن الواجهة بالكامل، عشان يشتغل في المتصفح وفي الاختبارات.
import {
  addPlayer, removePlayer, startGame, submitAnswer, submitVote,
  nextRound, playAgain, setConfig, tick, findPlayer, newState,
} from './engine.js';
import { SupaNet, MqttNet } from './net.js';
import { QUESTIONS } from './questions.js';

export class Room {
  constructor({ code, pid, name, onState, onNotice, createState, initialState, Net, fallbackNet }) {
    this.code = code;
    this.pid = pid;
    this.name = name;
    this.onState = onState || (() => {});
    this.onNotice = onNotice || (() => {});
    this.createState = !!createState;
    this.initialState = initialState || null;
    this.NetClass = Net || SupaNet;
    this.fallbackNet = fallbackNet || null; // () => net instance or null
    this.state = null;
    this.refPid = null;
    this.iAmRef = false;
    this.seen = new Map();
    this.lastSnapAt = 0;
    this.lastSnapSent = 0;
    this.offset = 0;
    this.status = 'offline';
    this.seenMids = new Set();
    this.pending = new Map();
    this.midSeq = 0;
    this.lastHb = 0;
    this.timer = null;
    this.fbTimer = null;
    this.stopped = false;
    this.startedAt = Date.now();
  }

  start() {
    if (!this.createState && this.initialState && this.initialState.code === this.code) {
      this.state = this.initialState;
      this.lastSnapAt = Date.now();
      this.refPid = this.initialState.hostId || null;
    }
    if (this.createState) {
      this.state = newState({ code: this.code, hostId: this.pid });
      this.iAmRef = true;
      this.refPid = this.pid;
      addPlayer(this.state, { id: this.pid, name: this.name });
    }
    this.net = new this.NetClass({
      room: this.code,
      onMsg: (m) => this.handle(m),
      onStatus: (s) => this.onStatus(s),
    });
    this.net.connect();
    this.timer = setInterval(() => this.loop(), 500);
    if (this.fallbackNet) {
      this.fbTimer = setTimeout(() => {
        if (this.status === 'online' || this.stopped) return;
        const alt = this.fallbackNet();
        if (alt) {
          try { this.net.close(); } catch (_) {}
          this.net = alt;
          this.net.connect();
        }
      }, 9000);
    }
    return this;
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearTimeout(this.fbTimer);
    if (this.net) {
      if (this.state) this.act({ k: 'leave' });
      try { this.net.close(); } catch (_) {}
    }
  }

  onStatus(s) {
    this.status = s;
    if (s === 'online') {
      this.hb();
      // الانضمام دايمًا (الطلب آمن لو اللاعب موجود أصلًا)
      this.act({ k: 'join', name: this.name });
      if (this.state) this.send({ k: 'sync', p: this.pid });
    }
    this.onState();
  }

  send(obj) {
    if (this.net) this.net.send(obj);
  }

  hb() {
    this.send({ k: 'hb', p: this.pid, n: this.name, t: Date.now() });
    this.lastHb = Date.now();
  }

  now() {
    return Date.now() + this.offset;
  }

  orderOf(pid, s) {
    const st = s || this.state;
    const p = st && st.players ? st.players.find((x) => x.id === pid) : null;
    return p ? p.order : 999;
  }

  present() {
    const t = Date.now();
    if (!this.state) return [];
    return this.state.players
      .filter((p) => p.id === this.pid || (this.seen.get(p.id) || 0) > t - 14000)
      .map((p) => p.id);
  }

  handle(m) {
    if (!m || !m.k) return;
    if (m.p === this.pid && m.k !== 'snap') return;
    if (m.k === 'hb') {
      this.seen.set(m.p, Date.now());
      return;
    }
    if (m.k === 'sync') {
      if (this.iAmRef && this.state) this.broadcastSnap();
      return;
    }
    if (m.k === 'intent') {
      if (this.iAmRef && this.state) this.applyIntent(m);
      return;
    }
    if (m.k === 'snap') this.acceptSnap(m);
  }

  acceptSnap(m) {
    const s = m.s;
    if (!s || s.code !== this.code) return;
    if (m.ref) this.seen.set(m.ref, Date.now());
    const cur = this.state;
    const newOrder = this.orderOf(m.ref, s);
    const curOrder = cur ? this.orderOf(this.refPid, cur) : 999;
    // كابتنين في نفس الوقت: اللي ترتيبه أقل هو اللي يكمل، والتاني يقف
    if (this.iAmRef && m.ref !== this.pid) {
      if (newOrder < this.orderOf(this.pid, s)) {
        this.iAmRef = false;
      } else {
        return;
      }
    }
    const better =
      !cur ||
      s.v > cur.v ||
      (s.v === cur.v && m.ref !== this.refPid && newOrder < curOrder);
    if (!better) return;
    this.state = s;
    this.refPid = m.ref;
    this.lastSnapAt = Date.now();
    if (m.now) this.offset = m.now - Date.now();
    this.onState();
  }

  broadcastSnap() {
    if (!this.state) return;
    this.lastSnapSent = Date.now();
    this.lastSnapAt = Date.now();
    this.send({ k: 'snap', s: this.state, ref: this.pid, now: Date.now() });
  }

  becomeRef() {
    if (!this.state || this.iAmRef) return;
    this.iAmRef = true;
    this.refPid = this.pid;
    this.state.v++;
    this.broadcastSnap();
    this.onState();
  }

  elect() {
    if (!this.state || this.iAmRef) return;
    if (!this.state.players.some((p) => p.id === this.pid)) return; // لسه مش داخل الغرفة
    const t = Date.now();
    const refAlive = this.refPid && this.refPid !== this.pid && t - this.lastSnapAt < 7000;
    if (refAlive) return;
    const present = this.present();
    const ordered = this.state.players.filter((p) => present.includes(p.id)).sort((a, b) => a.order - b.order);
    if (ordered.length && ordered[0].id === this.pid) this.becomeRef();
  }

  act(a) {
    const mid = this.pid + ':' + ++this.midSeq + ':' + Math.random().toString(36).slice(2, 6);
    const msg = { k: 'intent', p: this.pid, mid, a };
    if (this.iAmRef && this.state) {
      this.applyIntent(msg);
      return;
    }
    this.send(msg);
    this.pending.set(mid, { msg, at: Date.now(), tries: 1 });
  }

  applyIntent(m) {
    if (!this.state) return;
    if (this.seenMids.has(m.mid)) return;
    this.seenMids.add(m.mid);
    if (this.seenMids.size > 800) this.seenMids.clear();
    const a = m.a || {};
    const pid = m.p;
    let res = { ok: true };
    switch (a.k) {
      case 'join': res = addPlayer(this.state, { id: pid, name: a.name }); break;
      case 'answer': res = submitAnswer(this.state, pid, a.text); break;
      case 'vote': res = submitVote(this.state, pid, a.id); break;
      case 'start': res = startGame(this.state, QUESTIONS); break;
      case 'next': res = nextRound(this.state); break;
      case 'again': res = playAgain(this.state); break;
      case 'config': res = setConfig(this.state, a.patch || {}); break;
      case 'leave': removePlayer(this.state, pid); break;
      default: res = { ok: false, err: 'طلب غير معروف.' };
    }
    if (!res.ok && pid === this.pid && res.err) this.onNotice(res.err);
    this.broadcastSnap();
    this.onState();
  }

  loop() {
    if (this.stopped) return;
    const t = Date.now();
    if (t - this.lastHb > 4000) this.hb();
    if (this.state) {
      this.elect();
      // لو لسه مش ظاهر في الغرفة (طلب انضمام ضاع)، جرّب تاني كام مرة
      if (
        !this.state.players.some((p) => p.id === this.pid) &&
        (this.joinTries || 0) < 6 &&
        t - (this.lastJoinTry || 0) > 2000
      ) {
        this.lastJoinTry = t;
        this.joinTries = (this.joinTries || 0) + 1;
        this.act({ k: 'join', name: this.name });
      }
      if (this.iAmRef) {
        const changed = tick(this.state, t, this.present());
        if (changed) this.broadcastSnap();
        else if (t - this.lastSnapSent > 3000) this.broadcastSnap();
      }
    }
    for (const [mid, p] of this.pending) {
      if (t - p.at > 6000) this.pending.delete(mid);
      else if (t - p.at > 2200 && p.tries < 4) {
        p.tries++;
        p.at = t;
        this.send(p.msg);
      }
    }
    this.onState();
  }
}
