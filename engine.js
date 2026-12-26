// engine.js — pure game state machine for «مين بيألف؟»
// No DOM, no network. Runs identically in the browser and in Node.

export const LIMITS = { name: 16, answer: 60, players: 12, minPlayers: 2 };
export const PHASES = ['lobby', 'writing', 'voting', 'reveal', 'end'];

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function norm(s) {
  return String(s == null ? '' : s)
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function newState({ code, hostId, now = Date.now() }) {
  return {
    code,
    v: 1,
    createdAt: now,
    updatedAt: now,
    phase: 'lobby',
    hostId,
    config: { rounds: 8, target: 0, writeSec: 75, voteSec: 45 },
    players: [],
    round: 0,
    q: null,
    answers: {},
    votes: {},
    options: [],
    result: null,
    truthWriters: [],
    deadline: 0,
    bank: [],
  };
}

export function findPlayer(s, id) {
  return s.players.find((p) => p.id === id) || null;
}

export function addPlayer(s, { id, name, now = Date.now() }) {
  if (!id) return { ok: false, err: 'معرّف اللاعب ناقص.' };
  const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, LIMITS.name);
  const existing = findPlayer(s, id);
  if (existing) {
    if (clean && existing.name !== clean) existing.name = clean;
    return { ok: true, player: existing };
  }
  if (s.players.length >= LIMITS.players) return { ok: false, err: 'الغرفة كاملة (١٢ لاعب).' };
  if (!clean) return { ok: false, err: 'اكتب اسم تلعب بيه.' };
  if (s.players.some((p) => norm(p.name) === norm(clean))) {
    return { ok: false, err: 'الاسم مستخدم، اختار اسم تاني.' };
  }
  const player = { id, name: clean, order: s.players.length, score: 0, joinedAt: now };
  s.players.push(player);
  s.v++;
  s.updatedAt = now;
  return { ok: true, player };
}

export function removePlayer(s, id, now = Date.now()) {
  const i = s.players.findIndex((p) => p.id === id);
  if (i < 0) return false;
  s.players.splice(i, 1);
  s.players.forEach((p, idx) => (p.order = idx));
  delete s.answers[id];
  delete s.votes[id];
  if (s.phase === 'writing' || s.phase === 'voting') {
    // keep the round alive; missing submissions are skipped by the timers
  }
  s.v++;
  s.updatedAt = now;
  return true;
}

function startRound(s, now) {
  s.round++;
  if (s.round > s.bank.length) return finish(s, now);
  s.q = s.bank[s.round - 1];
  s.answers = {};
  s.votes = {};
  s.options = [];
  s.result = null;
  s.truthWriters = [];
  s.phase = 'writing';
  s.deadline = now + s.config.writeSec * 1000;
  s.v++;
  s.updatedAt = now;
  return s;
}

export function startGame(s, bank, now = Date.now()) {
  if (s.phase !== 'lobby') return { ok: false, err: 'اللعبة بدأت خلاص.' };
  if (s.players.length < LIMITS.minPlayers) {
    return { ok: false, err: 'محتاجين لاعبين على الأقل.' };
  }
  const rounds = Math.max(1, Math.min(Number(s.config.rounds) || 8, bank.length));
  s.config.rounds = rounds;
  s.bank = shuffle(bank).slice(0, rounds);
  s.round = 0;
  s.players.forEach((p) => (p.score = 0));
  startRound(s, now);
  return { ok: true };
}

function canVoteFor(s, pid, opt) {
  if (!opt) return false;
  if (opt.correct) return !s.truthWriters.includes(pid);
  return !opt.authors.includes(pid);
}

function toVoting(s, now) {
  const opts = [];
  const push = (text, correct, author) => {
    const key = norm(text);
    if (!key) return null;
    let o = opts.find((x) => x.key === key);
    if (!o) {
      o = { key, text: String(text).trim().slice(0, LIMITS.answer), correct: !!correct, authors: [] };
      opts.push(o);
    }
    if (author) {
      if (o.correct) s.truthWriters.push(author);
      else o.authors.push(author);
    }
    return o;
  };
  push(s.q.a, true, null);
  for (const [pid, txt] of Object.entries(s.answers)) push(txt, false, pid);

  const shuffled = shuffle(opts);
  s.options = shuffled.map((o, i) => ({
    id: 'o' + (i + 1),
    text: o.text,
    correct: o.correct,
    authors: o.correct ? [] : o.authors,
  }));
  // players who cannot vote for anything (all options are theirs) abstain automatically
  for (const p of s.players) {
    if (!s.votes[p.id] && !s.options.some((o) => canVoteFor(s, p.id, o))) s.votes[p.id] = 'abstain';
  }
  s.phase = 'voting';
  s.deadline = now + s.config.voteSec * 1000;
  s.v++;
  s.updatedAt = now;
  return s;
}

function toReveal(s, now) {
  const gain = {};
  s.players.forEach((p) => (gain[p.id] = 0));
  if (s.options.length === 0) {
    // nobody wrote anything: build the truth-only board
    s.options = [{ id: 'o1', text: s.q.a, correct: true, authors: [] }];
  }
  for (const [pid, oid] of Object.entries(s.votes)) {
    const o = s.options.find((x) => x.id === oid);
    if (!o) continue;
    if (o.correct) gain[pid] = (gain[pid] || 0) + 1;
    else for (const a of o.authors) gain[a] = (gain[a] || 0) + 1;
  }
  s.players.forEach((p) => (p.score += gain[p.id] || 0));
  s.result = { gain, correctId: (s.options.find((o) => o.correct) || {}).id || null };
  s.phase = 'reveal';
  s.deadline = now + 60000;
  s.v++;
  s.updatedAt = now;
  return s;
}

function finish(s, now) {
  s.phase = 'end';
  s.deadline = 0;
  s.q = null;
  s.answers = {};
  s.votes = {};
  s.options = [];
  s.result = null;
  s.truthWriters = [];
  s.v++;
  s.updatedAt = now;
  return s;
}

export function nextRound(s, now = Date.now()) {
  if (s.phase !== 'reveal') return { ok: false, err: 'مش وقت الانتقال.' };
  const target = Number(s.config.target) || 0;
  const reached = target > 0 && s.players.some((p) => p.score >= target);
  if (reached || s.round >= s.bank.length) {
    finish(s, now);
    return { ok: true, ended: true };
  }
  startRound(s, now);
  return { ok: true };
}

export function playAgain(s, now = Date.now()) {
  if (s.phase !== 'end') return { ok: false, err: 'اللعبة لسه شغالة.' };
  s.phase = 'lobby';
  s.round = 0;
  s.bank = [];
  s.q = null;
  s.players.forEach((p) => (p.score = 0));
  s.answers = {};
  s.votes = {};
  s.options = [];
  s.result = null;
  s.deadline = 0;
  s.v++;
  s.updatedAt = now;
  return { ok: true };
}

export function submitAnswer(s, pid, text, now = Date.now()) {
  if (s.phase !== 'writing') return { ok: false, err: 'مش وقت الكتابة.' };
  if (!findPlayer(s, pid)) return { ok: false, err: 'مش موجود في الغرفة.' };
  const clean = String(text || '').trim().replace(/\s+/g, ' ').slice(0, LIMITS.answer);
  if (!clean) return { ok: false, err: 'اكتب إجابة الأول.' };
  if (s.answers[pid] && s.answers[pid] !== clean) {
    // allow changing until the phase flips
  }
  s.answers[pid] = clean;
  s.v++;
  s.updatedAt = now;
  return { ok: true };
}

export function submitVote(s, pid, optId, now = Date.now()) {
  if (s.phase !== 'voting') return { ok: false, err: 'مش وقت التصويت.' };
  if (!findPlayer(s, pid)) return { ok: false, err: 'مش موجود في الغرفة.' };
  const opt = s.options.find((o) => o.id === optId);
  if (!opt) return { ok: false, err: 'الاختيار مش موجود.' };
  if (!canVoteFor(s, pid, opt)) return { ok: false, err: 'مش مسموح تصوّت للإجابة دي.' };
  s.votes[pid] = optId;
  s.v++;
  s.updatedAt = now;
  return { ok: true };
}

export function setConfig(s, patch, now = Date.now()) {
  if (s.phase !== 'lobby') return { ok: false, err: 'الإعدادات بتتغير في اللوبي بس.' };
  if (patch.rounds != null) {
    const r = Math.round(Number(patch.rounds));
    if (!(r >= 3 && r <= 20)) return { ok: false, err: 'عدد الجولات من ٣ لـ ٢٠.' };
    s.config.rounds = r;
  }
  if (patch.target != null) {
    const t = Math.round(Number(patch.target));
    if (!(t === 0 || (t >= 10 && t <= 200))) return { ok: false, err: 'هدف النقط من ١٠ لـ ٢٠٠.' };
    s.config.target = t;
  }
  s.v++;
  s.updatedAt = now;
  return { ok: true };
}

// Advance phases on time / when everybody is done. Referee-only.
export function tick(s, now = Date.now(), present = []) {
  if (!s || s.phase === 'lobby' || s.phase === 'end') return false;
  const active = present.filter((id) => findPlayer(s, id));
  let before = s.v;
  if (s.phase === 'writing') {
    const waiting = active.filter((id) => !s.answers[id]);
    if (now >= s.deadline) {
      // محدش كتب حاجة: مفيش داعي لجولة تصويت فاضية
      if (Object.keys(s.answers).length === 0) toReveal(s, now);
      else toVoting(s, now);
    } else if (active.length > 0 && waiting.length === 0) {
      toVoting(s, now);
    }
  } else if (s.phase === 'voting') {
    const waiting = active.filter((id) => {
      if (s.votes[id]) return false;
      return s.options.some((o) => canVoteFor(s, id, o));
    });
    if (now >= s.deadline || (active.length > 0 && waiting.length === 0)) toReveal(s, now);
  } else if (s.phase === 'reveal') {
    if (now >= s.deadline) nextRound(s, now);
  }
  return s.v !== before;
}

// Public view: everything the phones need, shaped for one player.
export function view(s, meId) {
  return {
    code: s.code,
    v: s.v,
    phase: s.phase,
    round: s.round,
    totalRounds: s.bank.length || s.config.rounds,
    config: s.config,
    players: s.players.map((p) => ({ id: p.id, name: p.name, order: p.order, score: p.score })),
    q: s.q ? { c: s.q.c, q: s.q.q } : null,
    deadline: s.deadline,
    answered: Object.keys(s.answers),
    voted: Object.keys(s.votes),
    myAnswer: s.answers[meId] || null,
    myVote: s.votes[meId] || null,
    options:
      s.phase === 'voting'
        ? s.options.map((o) => ({ id: o.id, text: o.text, blocked: !canVoteFor(s, meId, o) }))
        : s.phase === 'reveal'
        ? s.options.map((o) => ({
            id: o.id,
            text: o.text,
            correct: o.correct,
            authors: o.authors,
            voters: Object.keys(s.votes).filter((pid) => s.votes[pid] === o.id),
          }))
        : [],
    result: s.result,
    truthAnswer: s.phase === 'reveal' || s.phase === 'end' ? (s.q ? s.q.a : null) : null,
  };
}
