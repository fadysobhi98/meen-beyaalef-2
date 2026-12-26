import assert from 'assert';
import { Room } from '../room.js';
const code = 'R' + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(150); }
  throw new Error('timeout: ' + label);
}
const r1 = new Room({ code, pid: 'p1', name: 'أحمد', createState: true }).start();
await sleep(200);
const r2 = new Room({ code, pid: 'p2', name: 'باسم' }).start();
const r3 = new Room({ code, pid: 'p3', name: 'كريم' }).start();
await until(() => r1.state && r1.state.players.length === 3, 15000, '3 players');
r1.act({ k: 'start' });
await until(() => r3.state.phase === 'writing', 8000, 'writing');
console.log('game running; now reloading p2 with its saved state');

const saved = JSON.parse(JSON.stringify(r2.state));
r2.stop();
await sleep(500);
const r2b = new Room({ code, pid: 'p2', name: 'باسم', initialState: saved }).start();
await until(() => r2b.state && r2b.state.players.some((p) => p.id === 'p2'), 12000, 'p2 back in the room');
await sleep(3000);
assert.equal(r1.iAmRef, true, 'the original referee should keep the role');
assert.equal(r2b.iAmRef, false, 'rejoined player must not steal the referee role');
assert.equal(r1.state.players.length, 3, 'still 3 players');
r2b.act({ k: 'answer', text: 'إجابة بعد الرجوع' });
await until(() => r1.state.answers && r1.state.answers.p2, 8000, 'answer accepted after rejoin');
console.log('rejoin works; answer accepted');
r1.stop(); r2b.stop(); r3.stop();
console.log('rejoin: all tests passed');
process.exit(0);
