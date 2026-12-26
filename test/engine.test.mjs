import assert from 'assert';
import { newState, addPlayer, startGame, submitAnswer, submitVote, tick, nextRound, view, setConfig, norm } from '../engine.js';

const bank = [];
for (let i = 0; i < 10; i++) bank.push({ c: 'اختبار', q: 'سؤال رقم ' + i, a: 'الإجابة ' + i });

function room(n = 3) {
  const s = newState({ code: 'TEST', hostId: 'p1' });
  for (let i = 1; i <= n; i++) {
    const r = addPlayer(s, { id: 'p' + i, name: 'لاعب' + i });
    assert(r.ok, 'addPlayer failed: ' + r.err);
  }
  return s;
}

// 1. basics
let s = room(3);
assert.equal(s.players.length, 3);
let r = startGame(s, bank);
assert(r.ok, 'start failed ' + r.err);
assert.equal(s.phase, 'writing');
assert.equal(s.round, 1);
assert(s.q && s.q.q.includes('سؤال'));

// 2. answers -> voting
submitAnswer(s, 'p1', 'كذبة واحد');
submitAnswer(s, 'p2', 'كذبة اتنين');
submitAnswer(s, 'p3', 'كذبة تلاتة');
let changed = tick(s, Date.now(), ['p1', 'p2', 'p3']);
assert(changed, 'tick should advance');
assert.equal(s.phase, 'voting');
assert.equal(s.options.length, 4, 'truth + 3 lies, got ' + s.options.length);
const truth = s.options.find(o => o.correct);
assert(truth, 'no truth option');
assert.equal(truth.text, s.q.a);

// 3. vote rules
const lie1 = s.options.find(o => o.authors.includes('p1'));
assert(!view(s, 'p1').options.find(o => o.id === lie1.id).blocked === false, 'own option must be blocked');
let bad = submitVote(s, 'p1', lie1.id);
assert(!bad.ok, 'voting own lie must fail');
const lie2 = s.options.find(o => o.authors.includes('p2'));
assert(submitVote(s, 'p1', lie2.id).ok, 'p1 should vote p2 lie');
assert(submitVote(s, 'p2', truth.id).ok, 'p2 votes truth');
assert(submitVote(s, 'p3', lie2.id).ok, 'p3 votes p2 lie');
tick(s, Date.now(), ['p1', 'p2', 'p3']);
assert.equal(s.phase, 'reveal');
// p1 voted lie2 (p2's lie) -> p2 +1 ; p2 voted truth -> p2 +1 ; p3 voted lie2 -> p2 +1
const gain = s.result.gain;
assert.equal(gain.p2, 3, 'p2 should gain 3, got ' + gain.p2);
assert.equal(gain.p1, 0);
assert.equal(gain.p3, 0);

// 4. next round
r = nextRound(s);
assert(r.ok && s.phase === 'writing' && s.round === 2, 'round 2 failed');

// 5. duplicate answers merge
submitAnswer(s, 'p1', 'نفس الإجابة');
submitAnswer(s, 'p2', 'نفس الاجابة ');
submitAnswer(s, 'p3', 'حاجة تانية');
tick(s, Date.now(), ['p1', 'p2', 'p3']);
assert.equal(s.phase, 'voting');
const dup = s.options.filter(o => norm(o.text) === norm('نفس الإجابة'));
assert.equal(dup.length, 1, 'duplicate answers must merge');
assert.equal(dup[0].authors.length, 2, 'merged option should have both authors');

// 6. timeouts
let s2 = room(2);
startGame(s2, bank);
submitAnswer(s2, 'p1', 'إجابة وحيدة');
tick(s2, Date.now() + 100000, ['p1', 'p2']);
assert.equal(s2.phase, 'voting', 'writing timeout should move to voting when someone wrote');
tick(s2, Date.now() + 200000, ['p1', 'p2']);
assert.equal(s2.phase, 'reveal', 'voting timeout should move to reveal');

// 6b. nobody wrote anything -> straight to the reveal, no empty vote
let s2b = room(2);
startGame(s2b, bank);
tick(s2b, Date.now() + 100000, ['p1', 'p2']);
assert.equal(s2b.phase, 'reveal', 'empty round should skip voting');
assert.equal(s2b.options.length, 1, 'only the truth is on the board');
assert(s2b.options[0].correct, 'the single option is the truth');

// 7. absent player does not block
let s3 = room(3);
startGame(s3, bank);
submitAnswer(s3, 'p1', 'أ');
submitAnswer(s3, 'p2', 'ب');
tick(s3, Date.now(), ['p1', 'p2']); // p3 offline
assert.equal(s3.phase, 'voting', 'two present players answering should advance');

// 8. full game to the end
let s4 = room(3);
setConfig(s4, { rounds: 3 });
startGame(s4, bank);
let guard = 0;
while (s4.phase !== 'end' && guard++ < 50) {
  if (s4.phase === 'writing') { s4.players.forEach((p, i) => submitAnswer(s4, p.id, 'كذبة ' + i + ' جولة ' + s4.round)); tick(s4, Date.now(), s4.players.map(p => p.id)); }
  else if (s4.phase === 'voting') {
    s4.players.forEach((p) => {
      const opts = view(s4, p.id).options.filter(o => !o.blocked);
      if (opts.length) submitVote(s4, p.id, opts[0].id);
    });
    tick(s4, Date.now(), s4.players.map(p => p.id));
  } else if (s4.phase === 'reveal') { nextRound(s4); }
}
assert.equal(s4.phase, 'end', 'game should end, phase=' + s4.phase);
assert.equal(s4.round, 3);

// 9. view shape
const v = view(s4, 'p1');
assert.equal(v.players.length, 3);
assert.equal(typeof v.config.rounds, 'number');

console.log('engine: all tests passed');
