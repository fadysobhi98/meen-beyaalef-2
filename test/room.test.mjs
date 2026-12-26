import assert from 'assert';
import { Room } from '../room.js';
import { view } from '../engine.js';

const code = 'I' + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fn()) return true;
    await sleep(150);
  }
  throw new Error('timeout waiting: ' + label);
}

const r1 = new Room({ code, pid: 'p1', name: 'أحمد', createState: true }).start();
await sleep(300);
const r2 = new Room({ code, pid: 'p2', name: 'باسم' }).start();
const r3 = new Room({ code, pid: 'p3', name: 'كريم' }).start();

await until(() => r1.state && r1.state.players.length === 3, 15000, 'three players in room');
console.log('3 players joined');
assert.equal(r2.state.players.length, 3, 'p2 must see 3 players');
assert.equal(r3.state.players.length, 3, 'p3 must see 3 players');

r2.act({ k: 'start' });
await until(() => r2.state.phase === 'writing', 8000, 'writing phase');
console.log('round 1 writing, question:', r2.state.q.q);

r1.act({ k: 'answer', text: 'كذبة أحمد' });
r2.act({ k: 'answer', text: 'كذبة باسم' });
r3.act({ k: 'answer', text: 'كذبة كريم' });
await until(() => r3.state.phase === 'voting', 8000, 'voting phase');
console.log('voting with', r3.state.options.length, 'options');

for (const [r, pid] of [[r1, 'p1'], [r2, 'p2'], [r3, 'p3']]) {
  const v = view(r.state, pid);
  const pick = v.options.find((o) => !o.blocked);
  assert(pick, 'no votable option for ' + pid);
  r.act({ k: 'vote', id: pick.id });
}
await until(() => r1.state.phase === 'reveal' && r2.state.phase === 'reveal' && r3.state.phase === 'reveal', 8000, 'reveal everywhere');
const scores1 = r1.state.players.map((p) => p.name + ':' + p.score).join(',');
const scores2 = r2.state.players.map((p) => p.name + ':' + p.score).join(',');
console.log('scores', scores1, '|', scores2);
assert.equal(scores1, scores2, 'all clients agree on scores');

r3.act({ k: 'next' });
await until(() => r3.state.round === 2 && r3.state.phase === 'writing', 8000, 'round 2');
console.log('round 2 started');

// --- referee takeover: kill the referee (p1) mid-round ---
const refBefore = r2.state.hostId;
r1.stop();
console.log('referee stopped; waiting for takeover');
await until(() => r2.iAmRef || r3.iAmRef, 20000, 'referee takeover');
const newRef = r2.iAmRef ? 'p2' : 'p3';
console.log('new referee:', newRef);
r2.act({ k: 'answer', text: 'من غير أحمد' });
r3.act({ k: 'answer', text: 'برضه' });
await until(() => (r2.iAmRef ? r2 : r3).state.phase === 'voting', 10000, 'voting after takeover');
console.log('game continued after referee left ✓');

r2.stop(); r3.stop();
console.log('room: all tests passed');
process.exit(0);
