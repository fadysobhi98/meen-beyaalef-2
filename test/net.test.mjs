import assert from 'assert';
import { SupaNet } from '../net.js';

const room = 'T' + Math.random().toString(36).slice(2, 6).toUpperCase();
const log = [];
function mk(name) {
  return new Promise((res) => {
    const n = new SupaNet({
      room,
      onMsg: (m) => { log.push([name, m]); },
      onStatus: (s) => { if (s === 'online') res(n); },
    });
    n.connect();
  });
}
const a = await mk('A');
const b = await mk('B');
console.log('both online');
a.send({ k: 'hb', p: 'A', n: 'أحمد' });
b.send({ k: 'hb', p: 'B', n: 'باسم' });
await new Promise(r => setTimeout(r, 1200));
const gotA = log.filter(([who]) => who === 'A').map(([, m]) => m);
const gotB = log.filter(([who]) => who === 'B').map(([, m]) => m);
console.log('A got', JSON.stringify(gotA), 'B got', JSON.stringify(gotB));
assert(gotA.some(m => m.p === 'B'), 'A did not receive B message');
assert(gotB.some(m => m.p === 'A'), 'B did not receive A message');
const big = { k: 'snap', s: { players: Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i, name: 'لاعب رقم ' + i, score: i * 3 })), v: 42 }, ref: 'A', now: Date.now() };
await new Promise(r => setTimeout(r, 600));
a.send(big);
await new Promise(r => setTimeout(r, 3000));
assert(log.filter(([who]) => who === 'B').map(([, m]) => m).some(m => m.k === 'snap' && m.s.v === 42), 'snapshot not delivered');
console.log('net: all tests passed');
process.exit(0);
