// app.js — الواجهة. كل منطق الغرفة في room.js
import { view, findPlayer } from './engine.js';
import { Room } from './room.js';
import { MqttNet, loadScript } from './net.js';

const LS = 'meen2:';
const store = {
  get(k, d) { try { const v = localStorage.getItem(LS + k); return v == null ? d : v; } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(LS + k, v); } catch (_) {} },
};

const me = {
  pid: store.get('pid', '') || 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4),
  name: store.get('name', ''),
};
store.set('pid', me.pid);

const app = {
  room: null,      // Room instance
  code: null,      // room code
  draft: '',
  lastV: -1,
  lastPhase: '',
  gone: false,
};

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel) => document.querySelector(sel);
const screen = () => document.getElementById('screen');

function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2600);
}

const st = () => (app.room ? app.room.state : null);
const refId = () => (app.room ? app.room.refPid : null);
const status = () => (app.room ? app.room.status : 'offline');
const presentIds = () => (app.room ? app.room.present() : []);

// ---------- room lifecycle ----------

async function makeFallback(code, onMsg, onStatus) {
  try {
    if (!window.mqtt) await loadScript('https://cdn.jsdelivr.net/npm/mqtt@5/dist/mqtt.min.js');
    if (!window.mqtt) return null;
    return new MqttNet({ room: code, onMsg, onStatus, mqttLib: window.mqtt });
  } catch (_) {
    return null;
  }
}

function openRoom(code, createState) {
  if (app.room) app.room.stop();
  app.code = code;
  app.gone = false;
  app.lastV = -1;
  app.lastPhase = '';
  app.savedV = -1;
  let initial = null;
  if (!createState) {
    try {
      const raw = store.get('state:' + code, '');
      const saved = raw ? JSON.parse(raw) : null;
      if (saved && saved.code === code && saved.players) initial = saved;
    } catch (_) {}
  }
  const onState = () => {
    const s0 = st();
    if (s0 && s0.v !== app.savedV) {
      app.savedV = s0.v;
      store.set('state:' + code, JSON.stringify(s0));
    }
    const v = st() ? view(st(), me.pid) : null;
    if (!v) {
      paintStatus();
      return;
    }
    if (v.v !== app.lastV || v.phase !== app.lastPhase || !document.querySelector('#screen .card')) {
      render();
    } else {
      paintStatus();
    }
  };
  const room = new Room({
    code,
    pid: me.pid,
    name: me.name,
    onState,
    onNotice: toast,
    createState,
    initialState: initial,
    fallbackNet: null,
  });
  app.room = room;
  room.start();
  // لو مفيش رد خالص، اللينك غلط أو مفيش حد في الغرفة
  setTimeout(() => {
    if (app.room === room && !room.state) {
      app.gone = true;
      render();
    }
  }, 10000);
  render();
}

function newCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
}

function createRoom() {
  if (!setName(($('#name') || {}).value || me.name)) return;
  const code = newCode();
  openRoom(code, true);
  history.replaceState(null, '', '#/' + code);
}

function joinRoom(raw) {
  const code = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  if (code.length < 4) return toast('الكود ٤ حروف.');
  if (!setName(($('#name') || {}).value || me.name)) return;
  openRoom(code, false);
  history.replaceState(null, '', '#/' + code);
}

function setName(raw) {
  const n = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 16);
  if (n.length < 2) {
    toast('اكتب اسمك الأول (حرفين على الأقل).');
    return false;
  }
  me.name = n;
  store.set('name', n);
  return true;
}

function leaveRoom() {
  if (app.room) app.room.stop();
  app.room = null;
  app.code = null;
  app.gone = false;
  history.replaceState(null, '', location.pathname);
  render();
}

// ---------- rendering ----------

function paintStatus() {
  const dot = document.getElementById('dot');
  if (!dot) return;
  const s = status();
  dot.className = 'dot ' + (s === 'online' ? 'on' : s === 'connecting' ? 'wait' : 'off');
}

function headerHTML(v) {
  if (!app.code) return '';
  const n = v ? v.players.length : 0;
  const s = status();
  return `<div class="topbar">
    <div class="room-code" data-act="copy">${esc(app.code)}</div>
    <div class="top-right"><span class="pcount">${n} لاعب</span><span id="dot" class="dot ${s === 'online' ? 'on' : s === 'connecting' ? 'wait' : 'off'}"></span></div>
  </div>`;
}

function homeHTML() {
  const pre = (location.hash.match(/^#\/?([A-Za-z0-9]{4})$/) || [])[1];
  return `<div class="hero">
      <div class="logo">🎭</div>
      <h1>مين بيألف؟</h1>
      <p class="tag">كل واحد يكتب كذبة… واللي الناس تصدّقه ياخد نقطة</p>
    </div>
    <div class="card">
      <label class="lbl">اسمك</label>
      <input id="name" class="inp" maxlength="16" autocomplete="nickname" placeholder="اكتب اسمك" value="${esc(me.name)}">
      <button class="btn primary" data-act="create">اعمل غرفة جديدة</button>
      <div class="or"><span>أو ادخل بكود</span></div>
      <div class="row">
        <input id="code" class="inp code-inp" maxlength="4" autocapitalize="characters" placeholder="الكود" value="${esc(pre || '')}">
        <button class="btn" data-act="join">دخول</button>
      </div>
    </div>
    <button class="linkbtn" data-act="rules">إزاي بنلعب؟</button>`;
}

function goneHTML() {
  return `<div class="card center">
      <div class="big-emoji">🤷</div>
      <h2>مفيش غرفة بالكود ${esc(app.code || '')}</h2>
      <p class="muted">اتأكد من الكود، أو اعمل غرفة جديدة وابعت اللينك لأصحابك.</p>
      <button class="btn primary" data-act="home">رجوع</button>
    </div>`;
}

function waitingHTML() {
  return `<div class="card center">
      <div class="spinner"></div>
      <h2>بندخل الغرفة ${esc(app.code || '')}…</h2>
      <p class="muted">ثانية واحدة.</p>
      <button class="btn ghost" data-act="home">إلغاء</button>
    </div>`;
}

function playersChips(v, mark) {
  const online = new Set(presentIds());
  return `<div class="chips">${v.players
    .map((p) => {
      const done = mark === 'answer' ? v.answered.includes(p.id) : mark === 'vote' ? v.voted.includes(p.id) : false;
      const cls = [done && mark ? 'done' : '', online.has(p.id) ? '' : 'away', p.id === me.pid ? 'me' : ''].join(' ');
      return `<span class="chip ${cls}">${done && mark ? '✓ ' : ''}${esc(p.name)}</span>`;
    })
    .join('')}</div>`;
}

function lobbyHTML(v) {
  const enough = v.players.length >= 2;
  return `<div class="card center">
      <div class="lbl">كود الغرفة</div>
      <div class="code">${esc(v.code)}</div>
      <button class="btn primary" data-act="share">ابعت اللينك لأصحابك</button>
    </div>
    <div class="card">
      <div class="lbl">اللاعبين (${v.players.length})</div>
      ${playersChips(v, '')}
      <div class="setting">
        <span>عدد الجولات</span>
        <div class="stepper">
          <button data-act="rounds" data-d="-1" ${v.config.rounds <= 3 ? 'disabled' : ''}>−</button>
          <b>${v.config.rounds}</b>
          <button data-act="rounds" data-d="1" ${v.config.rounds >= 20 ? 'disabled' : ''}>+</button>
        </div>
      </div>
      <button class="btn primary" data-act="start" ${enough ? '' : 'disabled'}>
        ${enough ? 'يلا نبدأ' : 'مستنيين لاعب تاني'}
      </button>
      <button class="linkbtn danger" data-act="leave">خروج من الغرفة</button>
    </div>`;
}

function writingHTML(v) {
  const answered = v.answered.includes(me.pid);
  const mine = v.myAnswer || app.draft;
  return `<div class="topline"><span>الجولة ${v.round} من ${v.totalRounds}</span><span class="clock" id="clock"></span></div>
    <div class="bar"><i id="bar"></i></div>
    <div class="card">
      <div class="cat">${esc(v.q.c)}</div>
      <h2 class="q">${esc(v.q.q)}</h2>
      <textarea id="ans" class="inp area" maxlength="60" placeholder="اكتب إجابة مقنعة…" rows="2">${esc(mine)}</textarea>
      <button class="btn primary" data-act="answer">${answered ? 'عدّل الإجابة' : 'ابعت الإجابة'}</button>
      <p class="muted small">${answered ? 'إجابتك اتسجلت. استنى الباقي.' : 'لو مش عارف الصح، اكتب أي حاجة تخلّي الناس تصدّقها.'}</p>
    </div>
    <div class="card tight">
      <div class="lbl">مين خلّص؟ ${v.answered.length}/${v.players.length}</div>
      ${playersChips(v, 'answer')}
    </div>`;
}

function votingHTML(v) {
  const voted = !!v.myVote;
  return `<div class="topline"><span>الجولة ${v.round} من ${v.totalRounds}</span><span class="clock" id="clock"></span></div>
    <div class="bar"><i id="bar"></i></div>
    <div class="card">
      <div class="cat">${esc(v.q.c)}</div>
      <h2 class="q">${esc(v.q.q)}</h2>
      <p class="muted small">اختار الإجابة اللي فاكرها الصح. كذبتك موجودة في القائمة بس مش هتقدر تختارها.</p>
      <div class="options">
        ${v.options
          .map(
            (o, i) => `<button class="opt ${v.myVote === o.id ? 'picked' : ''}" data-act="vote" data-id="${o.id}" ${o.blocked || voted ? 'disabled' : ''}>
              <span class="idx">${i + 1}</span><span class="otx">${esc(o.text)}</span>
            </button>`
          )
          .join('')}
      </div>
    </div>
    <div class="card tight">
      <div class="lbl">${voted ? 'صوتك اتسجل ✓ — مستنيين الباقي' : 'لسه مصوّتش'} (${v.voted.length}/${v.players.length})</div>
      ${playersChips(v, 'vote')}
    </div>`;
}

function revealHTML(v) {
  const gains = (v.result && v.result.gain) || {};
  const correct = v.options.find((o) => o.correct);
  const rows = v.options
    .map((o) => {
      const authors = (o.authors || []).map((id) => (v.players.find((p) => p.id === id) || {}).name).filter(Boolean);
      const voters = (o.voters || []).map((id) => (v.players.find((p) => p.id === id) || {}).name).filter(Boolean);
      return `<div class="opt ro ${o.correct ? 'truth' : ''}">
        <div class="otx">${esc(o.text)}</div>
        <div class="meta">
          ${o.correct ? '<span class="badge ok">الإجابة الصح</span>' : authors.length ? `<span class="badge">كذبة ${esc(authors.join(' و '))}</span>` : '<span class="badge">—</span>'}
          ${voters.length ? `<span class="badge ghost">اختارها ${esc(voters.join(' و '))}</span>` : '<span class="badge ghost">محدش اختارها</span>'}
        </div>
      </div>`;
    })
    .join('');
  const scored = v.players
    .map((p) => ({ ...p, g: gains[p.id] || 0 }))
    .sort((a, b) => b.score - a.score)
    .map((p) => `<div class="srow ${p.id === me.pid ? 'me' : ''}"><span class="nm">${esc(p.name)}</span><span class="g">${p.g ? '+' + p.g : '—'}</span><span class="sc">${p.score}</span></div>`)
    .join('');
  return `<div class="card">
      <div class="cat">الإجابة الصح</div>
      <div class="truthline">${esc((correct && correct.text) || v.truthAnswer || '')}</div>
      <div class="options reveal">${rows}</div>
    </div>
    <div class="card">
      <div class="lbl">النقط</div>
      ${scored}
      <button class="btn primary" data-act="next">${v.round >= v.totalRounds ? 'النتيجة النهائية' : 'الجولة الجاية'}</button>
    </div>`;
}

function endHTML(v) {
  const rank = v.players.slice().sort((a, b) => b.score - a.score);
  const medal = ['🥇', '🥈', '🥉'];
  return `<div class="card center">
      <div class="big-emoji">🏆</div>
      <h2>${esc((rank[0] || {}).name || '')} كسب!</h2>
    </div>
    <div class="card">
      <div class="lbl">الترتيب</div>
      ${rank
        .map((p, i) => `<div class="srow ${p.id === me.pid ? 'me' : ''}"><span class="nm">${medal[i] || (i + 1) + '.'} ${esc(p.name)}</span><span class="sc">${p.score}</span></div>`)
        .join('')}
      <button class="btn primary" data-act="again">العب تاني</button>
      <button class="linkbtn" data-act="leave">خروج</button>
    </div>`;
}

function render() {
  const el = screen();
  if (!el) return;
  const s = st();
  const v = s ? view(s, me.pid) : null;
  if (v && v.round !== app.draftRound) {
    app.draftRound = v.round;
    app.draft = '';
  }
  let html = '';
  if (!app.code) html = homeHTML();
  else if (!v) html = app.gone ? goneHTML() : waitingHTML();
  else if (v.phase === 'lobby') html = lobbyHTML(v);
  else if (v.phase === 'writing') html = writingHTML(v);
  else if (v.phase === 'voting') html = votingHTML(v);
  else if (v.phase === 'reveal') html = revealHTML(v);
  else if (v.phase === 'end') html = endHTML(v);

  const active = document.activeElement;
  const wasAns = active && active.id === 'ans';
  const selStart = wasAns ? active.selectionStart : 0;
  const selEnd = wasAns ? active.selectionEnd : 0;
  if (wasAns) app.draft = active.value;

  el.innerHTML = headerHTML(v) + html;
  paintStatus();
  if (wasAns) {
    const t = document.getElementById('ans');
    if (t) {
      t.focus();
      try { t.setSelectionRange(selStart, selEnd); } catch (_) {}
    }
  }
  app.lastV = s ? s.v : -1;
  app.lastPhase = v ? v.phase : '';
  updateTimer();
}

function updateTimer() {
  const bar = document.getElementById('bar');
  const clk = document.getElementById('clock');
  if (!bar || !clk) return;
  const s = st();
  if (!s || !s.deadline) {
    bar.style.width = '0%';
    clk.textContent = '';
    return;
  }
  const total = (s.phase === 'voting' ? s.config.voteSec : s.config.writeSec) * 1000;
  const left = Math.max(0, s.deadline - (Date.now() + (app.room ? app.room.offset : 0)));
  const pct = Math.max(0, Math.min(100, (left / total) * 100));
  bar.style.width = pct + '%';
  bar.className = pct < 25 ? 'low' : '';
  const sec = Math.ceil(left / 1000);
  clk.textContent = sec > 60 ? Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') : sec + 'ث';
}

// ---------- events ----------

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  const v = st() ? view(st(), me.pid) : null;
  if (act === 'create') return createRoom();
  if (act === 'join') return joinRoom(($('#code') || {}).value);
  if (act === 'home') return leaveRoom();
  if (act === 'rules') return showRules();
  if (act === 'copy') {
    if (navigator.clipboard && app.code) navigator.clipboard.writeText(app.code).then(() => toast('اتنسخ الكود'), () => {});
    return;
  }
  if (act === 'share') return shareRoom();
  if (!app.room) return;
  if (act === 'start') return app.room.act({ k: 'start' });
  if (act === 'rounds') {
    const d = Number(t.dataset.d || 0);
    const next = Math.max(3, Math.min(20, (v ? v.config.rounds : 8) + d));
    return app.room.act({ k: 'config', patch: { rounds: next } });
  }
  if (act === 'answer') {
    const ta = document.getElementById('ans');
    const text = (ta ? ta.value : app.draft || '').trim();
    if (!text) return toast('اكتب إجابة الأول.');
    app.draft = text;
    return app.room.act({ k: 'answer', text });
  }
  if (act === 'vote') return app.room.act({ k: 'vote', id: t.dataset.id });
  if (act === 'next') return app.room.act({ k: 'next' });
  if (act === 'again') return app.room.act({ k: 'again' });
  if (act === 'leave') return leaveRoom();
});

document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'ans') app.draft = e.target.value;
});

function shareRoom() {
  const url = location.origin + location.pathname + '#/' + app.code;
  const text = `تعالى نلعب «مين بيألف؟» — كود الغرفة ${app.code}`;
  if (navigator.share) navigator.share({ title: 'مين بيألف؟', text, url }).catch(() => {});
  else if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('اتنسخ اللينك'), () => toast(url));
  else toast(url);
}

function showRules() {
  screen().innerHTML = `<div class="card">
      <h2>إزاي بنلعب؟</h2>
      <ol class="rules">
        <li>واحد يعمل غرفة ويبعت الكود أو اللينك للباقي. كل واحد بيلعب من موبايله.</li>
        <li>بيظهر سؤال للكل. كل واحد بيكتب إجابة — حتى لو مش عارف الصح، المهم تكون مقنعة.</li>
        <li>الإجابات بتتخلط مع الإجابة الصح، والكل بيصوّت للإجابة اللي فاكرها الصح.</li>
        <li>اللي يصوّت صح: +١. وكل واحد صوّت على كذبتك: +١ ليك.</li>
        <li>اللي يجمع نقط أكتر في عدد الجولات اللي اتفقوا عليه هو اللي كسب.</li>
      </ol>
      <p class="muted small">محتاجين لاعبين على الأقل، والغرفة بتشيل لحد ١٢ لاعب.</p>
      <button class="btn primary" data-act="home">رجوع</button>
    </div>`;
}

setInterval(updateTimer, 500);

async function keepAwake() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') await navigator.wakeLock.request('screen');
  } catch (_) {}
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    keepAwake();
    if (app.room) {
      app.room.hb();
      if (app.room.state) app.room.send({ k: 'sync', p: me.pid });
    }
  }
});

(function boot() {
  const m = location.hash.match(/^#\/?([A-Za-z0-9]{4})$/);
  render();
  keepAwake();
  if (m && me.name) joinRoom(m[1]);
  window.__meen = app;
})();
