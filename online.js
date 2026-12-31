/* Accounts, rooms and live play on top of the pass-and-play game. */
(() => {
  let api = null, user = null, code = null, room = null, seq = 0, sent = '', stop = null,
      chain = Promise.resolve(), cloud = [], note = '', myRooms = [], saved = '';
  const bar = document.createElement('div');
  bar.id = 'net';
  bar.style.cssText = 'max-width:1256px;margin:10px auto 0;padding:10px 12px;background:var(--panel);border:1px solid var(--line);border-radius:10px';
  document.body.prepend(bar);
  const local = matches;
  matches = () => (user ? cloud : local());
  const me = () => (room ? room.seats.findIndex(s => s.uid === user.uid) : -1);
  const playing = () => !!(code && room && room.status !== 'lobby' && G);
  const nb = (n, label, cls = '', v = '') => `<button class="${cls}" data-n="${n}" data-v="${esc(v)}">${label}</button>`;
  const say = t => { note = t; draw(); };
  const oops = e => say(e && e.code === 'auth/popup-blocked' ? 'Your browser blocked the login window. Open the link in Chrome or Safari and try again.'
    : 'That did not work: ' + ((e && (e.code || e.message)) || 'unknown error'));
  const tidy = n => clean(String(n)).trim().slice(0, 14) || 'Player';

  /* ---- what may this player press? ---- */
  function allowed(a, v) {
    if (!code) return true;
    if (['info', 'books', 'close', 'rules', 'deck', 'records', 'mute', 'quit'].includes(a)) return true;
    if (!playing() || G.over) return false;
    const i = me();
    if (['roll', 'buy', 'skip', 'decline', 'end', 'payjam', 'usepass'].includes(a)) return i === G.turn;
    if (['bid', 'bidx', 'pass'].includes(a)) return !!G.auction && G.auction.order[G.auction.k] === i;
    if (a === 'bankrupt') return !!G.debts[0] && G.debts[0].from === i;
    if (['build', 'sell', 'sellall', 'mort', 'unmort'].includes(a)) return !!G.props[v] && G.props[v].owner === i;
    if (a === 'endnow') return room.host === user.uid;
    if (a === 'trade' || a === 'dotrade') return !G.auction && !G.offer && !G.players[i].out;
    if (a === 'houses') return !G.players[i].out;
    return false;
  }

  window.NET = {
    get active() { return !!code; },
    /* returns true when the normal click handler must not run */
    intercept(a, v) {
      if (a === 'records' && user) {
        api.listMatches().then(list => { cloud = list; view = { type: 'records', who: me() >= 0 ? room.seats[me()].name : user.name }; render(); }).catch(oops);
        return true;
      }
      if (!code) return false;
      if (!allowed(a, v)) return true;
      if (a === 'quit') { leave(); return true; }
      if (a === 'houses') { view = { type: 'houses', p: me() }; render(); return true; }
      if (a === 'trade') {
        const i = me(), other = G.players.findIndex((p, j) => j !== i && !p.out);
        draft = [blank(i), blank(other)]; view = { type: 'trade' }; render(); return true;
      }
      if (a === 'dotrade') { // online, the other player has to accept
        const err = tradeError(...draft);
        if (err) draft.err = err;
        else { G.offer = { a: draft[0], b: draft[1] }; view = null; NET.push(); }
        render(); draw(); return true;
      }
      return false;
    },
    push() {
      if (!playing()) return;
      const json = JSON.stringify(G);
      if (json === sent) return;
      const from = seq, to = ++seq, at = code;
      sent = json;
      chain = chain.then(() => api.txRoom(at, r => {
        if (!r || r.seq !== from) throw new Error('stale');
        return { ...r, game: json, seq: to, status: G.over ? 'over' : 'playing', updated: Date.now() };
      })).then(next => { room = next; keep(); draw(); }).catch(async () => {
        const r = await api.getRoom(at).catch(() => null);
        if (r && code === at) { seq = -1; await receive(r); }
        say('That move did not reach the room. Check your connection and try it again.');
      });
      draw();
    },
    /* pass-and-play games are also copied into the signed-in account */
    backup() {
      if (!user || code || !G || !G.id) return;
      const rec = local().find(m => m.id === G.id), mark = G.id + G.turn + G.over;
      if (rec && mark !== saved) { saved = mark; api.saveMatch(G.id, rec).catch(() => {}); }
    }
  };

  /* this player's copy of the account sheets */
  function keep() {
    const mark = code + G.turn + G.over;
    if (mark === saved) return;
    saved = mark;
    api.saveMatch(code, { id: code, started: G.started, result: G.over || '',
      players: G.players.map((p, i) => ({ name: p.name, out: p.out, st: statements(i), journal: p.journal })) })
      .catch(() => { saved = ''; });
  }

  async function receive(r) {
    if (r.status === 'lobby') { room = r; draw(); return; }
    if (r.seq <= seq) return;
    if (busy) { setTimeout(() => receive(r), 200); return; }
    room = r;
    const before = G && snap(), rolls = G && G.nroll;
    seq = r.seq; sent = r.game; G = clean(JSON.parse(r.game)); confirmKey = '';
    document.getElementById('app').style.display = '';
    if (before) {
      const a = G.nroll !== rolls ? 'roll' : 'sync';
      busy = true;
      try { await animate(before, a); } finally { walker = null; busy = false; }
      if (a === 'roll' && G.drawn && G.drawn.length) view = { type: 'card' };
      render(); effects(before, a);
    } else { view = null; render(); }
    keep(); draw();
  }

  async function enter(id) {
    id = String(id).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (id.length !== 6) return say('A room code has 6 letters and numbers.');
    try {
      const r = await api.txRoom(id, old => {
        if (!old) throw new Error('No room with that code.');
        if (old.members.includes(user.uid)) return null;
        if (old.status !== 'lobby' || old.seats.length >= 4) throw new Error('That room has already started or is full.');
        let name = tidy(user.name), n = 2;
        while (old.seats.some(s => s.name === name)) name = tidy(user.name).slice(0, 12) + ' ' + n++;
        const pin = [0, 1, 2, 3, 4, 5, 6, 7].find(k => !old.seats.some(s => s.pin === k));
        return { ...old, members: [...old.members, user.uid], seats: [...old.seats, { uid: user.uid, name, pin }], updated: Date.now() };
      }) || await api.getRoom(id);
      open(id, r);
    } catch (e) { say(e.message); }
  }
  async function create() {
    const id = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[rnd(32)]).join('');
    try {
      const r = await api.txRoom(id, old => {
        if (old) throw new Error('Please try again.');
        return { host: user.uid, members: [user.uid], seats: [{ uid: user.uid, name: tidy(user.name), pin: 0 }], status: 'lobby', game: '', seq: 0, updated: Date.now() };
      });
      open(id, r);
    } catch (e) { oops(e); }
  }
  function open(id, r) {
    if (stop) stop();
    code = id; room = r; seq = 0; sent = ''; G = null; view = null; note = '';
    history.replaceState(null, '', '?room=' + id);
    document.getElementById('app').style.display = 'none';
    stop = api.watchRoom(id, receive, oops);
    receive(r); render(); draw();
  }
  function leave() {
    if (stop) stop();
    stop = null; code = null; room = null; seq = 0; sent = ''; view = null; confirmKey = '';
    history.replaceState(null, '', location.pathname);
    G = null;
    try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.players) G = s; } catch (e) {}
    document.getElementById('app').style.display = '';
    render(); refresh();
  }
  async function begin() {
    if (room.seats.length < 2) return say('Wait for at least one friend to join.');
    newGame(room.seats.map(s => s.name));
    room.seats.forEach((s, i) => { G.players[i].pin = s.pin; });
    G.id = code; G.started = stamp();
    const game = JSON.stringify(G), count = room.seats.length;
    G = null;
    try {
      const r = await api.txRoom(code, old => {
        if (old.status !== 'lobby' || old.seats.length !== count) throw new Error('Someone just joined. Press Start again.');
        return { ...old, status: 'playing', game, seq: 1, updated: Date.now() };
      });
      receive(r);
    } catch (e) { say(e.message); }
  }
  async function refresh() {
    draw();
    if (!user) return;
    myRooms = await api.myRooms().catch(() => []);
    cloud = await api.listMatches().catch(() => []);
    draw();
  }

  function draw() {
    let h = '';
    if (!api) h = `<span class="mut">${note || 'Connecting…'}</span>`;
    else if (!user) {
      h = `<b>Sign in to play online</b><div class="row" style="margin-top:6px">${nb('fb', 'Continue with Facebook', 'go')}
        <input id="gname" maxlength="14" placeholder="Your name" aria-label="Guest name">${nb('guest', 'Play as guest')}</div>
        <p class="mut">We store your display name, your games and their account sheets. <a href="privacy.html">Privacy and data deletion</a></p>`;
    } else if (!code) {
      h = `<div class="row"><b class="grow">${esc(user.name)}${user.guest ? ' (guest)' : ''}</b>${user.guest ? nb('fb', 'Connect Facebook') : nb('out', 'Sign out')}${nb('wipe', 'Delete my data', 'warn')}</div>
        <div class="row" style="margin-top:8px">${nb('create', 'Create online room', 'go')}<input id="rcode" maxlength="6" placeholder="Room code" aria-label="Room code" style="width:120px">${nb('join', 'Join')}</div>
        ${myRooms.filter(r => r.status !== 'over').map(r => `<div class="row" style="margin-top:6px"><span class="grow">Room <b>${esc(r.code)}</b> · ${esc(r.seats.map(s => clean(s.name)).join(', '))}</span>${nb('resume', 'Resume', '', r.code)}</div>`).join('')}
        ${user.guest ? '<p class="mut">A guest account lives only in this browser. Connect Facebook to keep your records.</p>' : ''}`;
    } else if (room.status === 'lobby') {
      h = `<h2>Room ${code}</h2><p>Send friends the invite link or the code.</p><div class="row">${nb('copy', 'Copy invite link')}<span class="mut">${esc(location.origin + location.pathname + '?room=' + code)}</span></div>
        <ul>${room.seats.map(s => `<li>${PINS[s.pin] || ''} ${esc(clean(s.name))}</li>`).join('')}</ul>
        <div class="row">${room.host === user.uid ? nb('start', 'Start game', 'go') : '<span>Waiting for the host to start…</span>'}${nb('leave', 'Back')}</div>`;
    } else if (G) {
      const i = me(), o = G.offer;
      const who = G.over ? 'Game over' : G.auction ? G.players[G.auction.order[G.auction.k]].name + ' to bid' : G.debts[0] ? G.players[G.debts[0].from].name + ' to pay' : G.players[G.turn].name + '’s turn';
      h = `<div class="row"><span class="grow">Room <b>${code}</b> · you are <b>${esc(G.players[i].name)}</b> · ${esc(who)}</span>${nb('leave', 'Leave (game stays saved)')}</div>`;
      if (o) {
        const side = x => [...x.props.map(k => SQ[k] && SQ[k].n), x.cash ? fmt(x.cash) : '', x.passes ? x.passes + ' pass' : ''].filter(Boolean).join(', ') || 'nothing';
        h += `<p><b>Trade offer:</b> ${esc(G.players[o.a.p].name)} gives ${esc(side(o.a))}; ${esc(G.players[o.b.p].name)} gives ${esc(side(o.b))}.</p>
          <div class="row">${o.b.p === i ? nb('accept', 'Accept', 'go') : ''}${o.a.p === i || o.b.p === i ? nb('decline', 'Cancel trade', 'warn') : ''}</div>`;
      }
    }
    if (note && api) h += `<p role="status" style="font-weight:600">${esc(note)}</p>`;
    const typed = [...bar.querySelectorAll('input')].map(e => [e.id, e.value]);
    bar.innerHTML = h;
    typed.forEach(([id, v]) => { const e = document.getElementById(id); if (e) e.value = v; });
  }

  bar.addEventListener('click', async e => {
    const b = e.target.closest('[data-n]');
    if (!b) return;
    const n = b.dataset.n;
    note = '';
    try {
      if (n === 'fb') await api.facebook();
      else if (n === 'guest') {
        const name = document.getElementById('gname').value.trim();
        if (!name) return say('Type your name first.');
        await api.guest(tidy(name));
      } else if (n === 'out') await api.signOut();
      else if (n === 'create') await create();
      else if (n === 'join') await enter(document.getElementById('rcode').value);
      else if (n === 'resume') await enter(b.dataset.v);
      else if (n === 'start') await begin();
      else if (n === 'leave') leave();
      else if (n === 'copy') { await navigator.clipboard.writeText(location.origin + location.pathname + '?room=' + code); say('Invite link copied.'); }
      else if (n === 'wipe') {
        if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to delete everything'; return; }
        await api.wipe(); cloud = []; myRooms = []; say('Your account and records are deleted.');
      } else if ((n === 'accept' || n === 'decline') && G.offer && !busy) {
        const o = G.offer;
        if (n === 'accept' && o.b.p !== me()) return;
        delete G.offer;
        if (n === 'accept' && !trade(o.a, o.b)) say('That trade is no longer possible.');
        NET.push(); render(); draw();
      }
    } catch (err) { oops(err); }
  });

  /* grey out what belongs to another player */
  function decorate() {
    for (const b of document.querySelectorAll('[data-a="saves"]')) b.style.display = code ? 'none' : '';
    if (!code) return;
    for (const b of document.querySelectorAll('#side [data-a], #modal [data-a]')) {
      if (!allowed(b.dataset.a, +b.dataset.v)) b.disabled = true;
      if (b.dataset.a === 'quit' && b.textContent !== 'Leave room') b.textContent = 'Leave room';
    }
    const first = document.querySelector('#modal select[data-k="0"]');
    if (first) first.disabled = true;
  }
  new MutationObserver(decorate).observe(document.getElementById('app'), { childList: true, subtree: true });
  new MutationObserver(decorate).observe(document.getElementById('modal'), { childList: true, subtree: true });

  async function init() {
    const cfg = window.FIREBASE_CONFIG;
    if (!window.TEST_BACKEND && (!cfg || cfg.apiKey.startsWith('PASTE'))) { say('Online play is not set up yet. Fill in config.js. Same-device play works below.'); return; }
    try { api = window.TEST_BACKEND || await window.connectBackend(cfg); } catch (e) { say('Could not connect. Same-device play still works below.'); return; }
    draw();
    api.onUser(async u => {
      user = u;
      if (!u) { if (code) leave(); cloud = []; myRooms = []; draw(); return; }
      const invite = new URLSearchParams(location.search).get('room');
      if (invite && !code) await enter(invite); else refresh();
    });
  }
  init();
})();
