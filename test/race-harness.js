// The generated race for the write paths slice 5 added (4.0, round 2): every write is under one guard, asked after every
// async read and right before every write. For one path (make: a fresh app with the path ready; act: the gesture), a dry
// run lists the async reads the path makes before its last write; then, for each of them in turn, a fresh app pauses that
// read, does one of: switch the person, switch the folder, mark the person inactive, make people.json unreadable, and
// releases it. Nothing the path writes may land after the pause, unless allowed (what a written decision already committed,
// attributed to whoever made it), and no version folder is left without its record.
'use strict';
const assert = require('assert');
const { sample, tried, atEnd, SAMPLE_SEED } = require('./harness');

const PERTS = ['person', 'folder', 'inactive', 'people'];
const READS = ['read', 'list', 'stat', 'blob'];

/* Which of its role a path is. Two records can share a role (two keeps, each named by a made-up id), and the order the app
   reads them in follows their names, which differ in every fixture. So each is told apart by when the fixture or the path
   made it (a folder by its oldest file; a path read before it exists, by when it was first read), never by its name or the
   order of the reads: the role's first-made path is the role itself, the second '<role> [2]', and so on. Counted the same
   way at the time of a read and afterward, since everything made later counts later. */
function births(norm) {
  const born = new Map(), byRole = new Map();
  let seq = 0;
  const index = (q) => { const r = norm(q); let set = byRole.get(r); if (!set) byRole.set(r, (set = new Set())); set.add(q); };
  const add = (p) => { if (born.has(p)) return; born.set(p, seq++); index(p); for (let i = p.indexOf('/'); i > 0; i = p.indexOf('/', i + 1)) index(p.slice(0, i)); };
  const seqOf = (q) => { if (born.has(q)) return born.get(q); let lo = Infinity; born.forEach((v, k) => { if (v < lo && k.indexOf(q + '/') === 0) lo = v; }); return lo; };
  const nth = (p) => {
    if (seqOf(p) === Infinity) add(p);
    const me = seqOf(p); let k = 1;
    byRole.get(norm(p)).forEach((q) => { if (q !== p && seqOf(q) < me) k++; });
    return k;
  };
  return { add, nth, order: () => [...born.keys()] };
}
const sigOf = (m, role, k) => m + ':' + role + (k > 1 ? ' [' + k + ']' : '');

/* norm(path): the path as a role, the same in every fixture (see roles below); reads are counted and paused by role and by
   which of its role the path is (births above). */
function instrument(fs, norm) {
  norm = norm || ((p) => p);
  const st = { armed: false, log: [], occ: Object.create(null), target: null, held: false, release: null, writes: [], paused: false, pausedPath: null, births: births(norm) };
  Object.keys(fs.files).forEach((p) => st.births.add(p));
  READS.forEach((m) => {
    if (typeof fs[m] !== 'function') return;
    const orig = fs[m].bind(fs);
    fs[m] = (p, o) => {
      if (!st.armed) return orig(p, o);
      const path = String(p), sig = sigOf(m, norm(path), st.births.nth(path));
      st.occ[sig] = (st.occ[sig] || 0) + 1;
      st.log.push({ m, p: path, sig, n: st.occ[sig], writes: st.writes.length });
      if (st.target && !st.held && sig === st.target.sig && st.occ[sig] === st.target.n) {
        st.held = true; st.pausedPath = path;
        return new Promise((res, rej) => { st.release = () => { st.paused = false; orig(p, o).then(res, rej); }; st.paused = true; });
      }
      return orig(p, o);
    };
  });
  ['write', 'remove'].forEach((m) => {
    const orig = fs[m].bind(fs);
    fs[m] = (p, ...a) => { st.births.add(String(p)); if (st.armed) st.writes.push({ m, p, afterPause: st.held, t: typeof a[0] === 'string' ? a[0] : null }); return orig(p, ...a); };
  });
  return st;
}
const textOf = (fs, p) => (fs.files[p] ? (typeof fs.files[p].t === 'string' ? fs.files[p].t : '<blob>') : null);
const snapshot = (fs) => { const o = {}; Object.keys(fs.files).forEach((p) => { o[p] = textOf(fs, p); }); return o; };

/* Whether the record a write's own check let land is the one the path was already writing. Wherever the path's two dry runs
   wrote the same thing (what kind of record it is, what it decides, who it is by and about), it must say that too; where
   they differ (a made-up name) anything of the same kind may stand, and so may any number or time, which a pause moves. A
   field neither dry run wrote is never the same record. Returns what differs, or ''. */
const kindOf = (v) => (Array.isArray(v) ? 'list' : v === null ? 'null' : typeof v);
const isWhen = (v) => typeof v === 'number' || (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z?$/.test(v));
const recordOf = (t) => { try { return JSON.parse(t); } catch (e) { return String(t).split('\n'); } };
function offBy(a, b, got, at) {
  const kind = kindOf(a);
  if (kind !== kindOf(b)) return '';
  if (kindOf(got) !== kind) return at + ' is ' + JSON.stringify(got) + ', not a ' + kind;
  if (kind === 'list') {
    if (a.length !== b.length) return '';
    if (got.length !== a.length) return at + ' has ' + got.length + ' entries, not ' + a.length;
    for (let i = 0; i < a.length; i++) { const off = offBy(a[i], b[i], got[i], at + '[' + i + ']'); if (off) return off; }
    return '';
  }
  if (kind === 'object') {
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    for (const k of Object.keys(got)) if (!has(a, k) && !has(b, k)) return at + '.' + k + ' is there, and the path never writes it';
    for (const k of Object.keys(a)) {
      if (!has(b, k)) continue;
      if (!has(got, k)) return at + '.' + k + ' is missing';
      const off = offBy(a[k], b[k], got[k], at + '.' + k);
      if (off) return off;
    }
    return '';
  }
  return a === b && !isWhen(a) && got !== a ? at + ' is ' + JSON.stringify(got) + ', not ' + JSON.stringify(a) : '';
}

async function perturb(app, how, ctx, was) {
  if (how === 'owner') { await ctx.transfer(was); return; }
  if (ctx.extra && ctx.extra[how]) { await ctx.extra[how](was); return; }
  if (how === 'person') { app.choose(ctx.other); return; }
  /* The folder switch is confirmed before the read is released: the window is on another folder (a write that landed before
     that was before the switch), or it said it held the switch back (a dialog with something typed in it asks first: the
     switch never happened, and the case is counted as a confirmation, never a verdict). Anything else fails the case. */
  if (how === 'folder') {
    /* Seeding the new folder lists it, which points app.fs at it (test/app-harness.js) even when the window then holds the
       switch back: the switch is the window saying it reset the examples, on a folder that isn't this one. */
    const said = /Examples reset\./, asked = /Finish or cancel this first\./, failed = /couldn.t be reset/, live0 = app.live();
    const fresh = (re, now) => re.test(now) && !re.test(live0), switched = (now) => fresh(said, now) && app.fs !== was;
    app.click('reset-examples');
    for (let k = 0; k < 200; k++) {
      const now = app.live();
      if (switched(now) || fresh(asked, now) || failed.test(now)) break;
      await app.tick(5);
    }
    const now = app.live();
    assert.ok(!failed.test(now), 'the folder switch failed: ' + now);
    if (switched(now)) return 'switched';
    if (fresh(asked, now)) return 'asked';
    assert.fail('the folder switch neither happened nor was held back' + (said.test(live0) || asked.test(live0) ? ' (the window said "' + live0 + '" before it, so its outcome can\'t be told)' : '') + '; the window says: "' + now + '"');
  }
  const f = was.files['people.json'];
  if (how === 'people') { was.files['people.json'] = { t: '{ torn', m: Date.now() }; return; }
  const ppl = JSON.parse(f.t), list = Array.isArray(ppl) ? ppl : ppl.people;
  list.forEach((p) => { if (p.id === ctx.who) p.inactive = true; });
  was.files['people.json'] = { t: JSON.stringify(ppl), m: Date.now() };
}

/* Which shard a case is in, and which change a read in the middle gets, from the case's own name: FNV-1a, then mixed, since
   FNV's low bits follow only the low bits of each character, and the sample (test/harness.js) already keeps by those. */
const fnv = (text) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
};

/* One dry run of the path: every read it makes, in order, and every write. The window is closed once it's traced. */
async function trace(make, settle) {
  const c = await make(), st = instrument(c.app.fs);
  try { st.armed = true; c.act(); await c.app.tick(settle); st.armed = false; return { c, st }; } finally { c.app.close(); }
}

/* A path's role: the path with every name made up as the app or the fixture went along read as '*'. A case is named,
   sampled, sharded and paused by roles, by which of its role a path is (births above) and by which read of that it is,
   never by a name a fresh fixture or another process won't repeat, so one seed picks and runs the same cases in every
   process and every shard layout. A run of letters and digits is made up when it differs between two dry runs of the path
   (made per fixture), or when it looks made up (made once per process, so both runs share it): six or more characters with
   a digit (a hash, a time, an id), or the length and letters of U.randomId's (a session, a version folder). Reading a real
   word as made up only merges two roles, and births still tells their paths apart. */
const looksMadeUp = (w) => w.length >= 6 && (/[0-9]/.test(w) || ([6, 8, 10, 12].indexOf(w.length) >= 0 && /^[a-km-np-z2-9]+$/.test(w)));
function roles(a, b) {
  const words = (log) => new Set([].concat(...log.map((x) => x.p.match(/[A-Za-z0-9]+/g) || [])));
  const wa = words(a), wb = words(b);
  return (p) => p.replace(/[A-Za-z0-9]+/g, (w) => (wa.has(w) && wb.has(w) && !looksMadeUp(w) ? w : '*'));
}

/* RACE_CASE across every race a process runs: a request is empty only when no race it ran has a case it names. The process
   says which, in a line test/run.sh reads from every shard of a file ("RACE_CASE matched", "RACE_CASE unmatched"). */
const targeted = { races: 0, matched: 0, like: [] };
atEnd(() => {
  if (!process.env.RACE_CASE || !targeted.races) return;
  if (targeted.matched) { console.log('RACE_CASE matched: ' + targeted.matched + ' case(s) of the ' + targeted.races + ' race(s) run here'); return; }
  const said = 'RACE_CASE=' + process.env.RACE_CASE + ' names none of the cases of the ' + targeted.races + ' race(s) run here, which are named like ' + targeted.like.slice(0, 4).map((k) => '"' + k + '"').join(', ');
  /* One of several shards runs only some of a file's rules, so another may have the case: this one only says so, and
     test/run.sh fails the request once every shard of the file has run and none had it. */
  const sh = /^\d+\/(\d+)$/.exec(process.env.SHARD || '');
  if (sh && +sh[1] > 1) { console.log('RACE_CASE unmatched: ' + said + ' (SHARD=' + process.env.SHARD + ': another shard may)'); return; }
  throw new Error(said);
});

/* One path's race. make() resolves to { app, act(), mine(path), who, other, allowed?(path, before, was), transfer?(fs) }.
   o.label: the matrix's name when its shards are separate rules (o.part), so every shard samples the same cases. */
async function race(name, make, o) {
  o = o || {};
  const settle = o.settle || 400;
  const ta = await trace(make, settle), tb = await trace(make, settle), dry = ta.c, ds = ta.st;
  const norm = roles(ta.st.log, tb.st.log);
  const named = (st) => {
    const occ = Object.create(null), bs = births(norm);
    st.births.order().forEach(bs.add);
    return st.log.map((x) => { const sig = sigOf(x.m, norm(x.p), bs.nth(x.p)); occ[sig] = (occ[sig] || 0) + 1; return { sig, n: occ[sig], writes: x.writes, p: x.p }; });
  };
  ds.log = named(ds);
  /* o.removes: the path's writes include removals (withdrawing a keep removes its record). */
  const mineW = (c) => (w) => (w.m === 'write' || (c.removes && w.m === 'remove')) && c.mine(w.p);
  const mineWrites = ds.writes.filter(mineW(dry));
  assert.ok(mineWrites.length, name + ': set-up: the path writes when nothing changes (reads: ' + ds.log.length + ')');
  /* The reads up to the path's last write: each is a step to pause. */
  const lastW = ds.writes.lastIndexOf(mineWrites[mineWrites.length - 1]) + 1;
  /* o.near: only the reads within that many before one of the path's writes (a path that starts with a whole folder read). */
  const writeAt = ds.writes.map((w, i) => (mineW(dry)(w) ? i + 1 : 0)).filter(Boolean);
  /* o.own: the reads that are a write's own check inside storage (it reads the very file it writes next), each named by role
     and count. They come after the path's last guard read, so no guard sees a change made while one is in flight (issue
     #153). A case there may let exactly that write land: the file it paused, written as the path was already writing it
     (offBy above, against what the two dry runs wrote there), plus what the entry's then(path, before, was, paused) says
     follows from it. Every other write is judged as at any read, the version folders too. A case whose write landed is
     named and counted as at the stated limit; one whose write didn't is judged. An entry is the read's name, or { read, then }. */
  const all = ds.log.filter((x) => x.writes < lastW), stepKey = (s) => s.sig + ' #' + s.n;
  const own = (o.own || []).map((e) => (typeof e === 'string' ? { read: e } : Object.assign({}, e))), ownOf = (s) => own.find((e) => e.read === stepKey(s)), isOwn = (s) => !!ownOf(s);
  own.forEach((e) => assert.ok(all.some((x) => stepKey(x) === e.read), name + ': set-up: o.own names "' + e.read + '", which the path never reads; it reads ' + all.filter((x) => x.sig.split(' [')[0] === e.read.split(' #')[0].split(' [')[0]).map(stepKey).join(', ')));
  /* What each dry run wrote next to the file an own read read: the record a case there may let land. */
  const wrote = (st, log, key) => { const x = log.find((y) => stepKey(y) === key), w = x && st.writes.slice(x.writes).find((v) => v.p === x.p); return w && w.m === 'write' && typeof w.t === 'string' ? recordOf(w.t) : undefined; };
  const logB = named(tb.st);
  own.forEach((e) => { e.a = wrote(ds, ds.log, e.read); e.b = wrote(tb.st, logB, e.read); assert.ok(e.a !== undefined && e.b !== undefined, name + ': set-up: o.own names "' + e.read + '", but the path doesn\'t write that file next in both dry runs, so it isn\'t a write\'s own check'); });
  /* Two records of one role are read in the order their made-up names sort, which every fixture changes. So whatever a read's
     place in the dry run decides (close enough to a write for o.near, every change at the read before a write, no change of
     the path's own at the read before the guard's last), it decides for the same read of every record of that role: the
     cases are the same whichever way the names sort. */
  const kinOf = (s) => s.sig.replace(/ \[\d+\]$/, '') + ' #' + s.n;
  const withKin = (list, yes) => { const kin = new Set(list.filter(yes).map(kinOf)); return (s) => kin.has(kinOf(s)); };
  const steps = o.near ? all.filter(withKin(all, (x, i) => writeAt.some((w) => x.writes < w && all.slice(i + 1).filter((y) => y.writes < w).length < o.near))) : all;
  /* An ownership transfer (a valid newer version owned by someone else) is a fifth change where the path has an owner. */
  /* ctx.extra: changes of the path's own to another file ({ name: (fs) => ... }), raced like a transfer. */
  const extra = Object.keys(dry.extra || {});
  const perts = (dry.transfer ? PERTS.concat(['owner']) : PERTS).concat(extra);
  const cases = [], uncovered = [], next = (i) => { let j = i + 1; while (steps[j] && isOwn(steps[j])) j++; return steps[j]; };
  /* One read is always last before a write, and a folder can't check and write in one step: a change to another file made
     while that last read is in flight is the one window no guard closes. So at the guard's last read (people.json) an
     ownership transfer (another file) isn't asked; a change to that read's own file, the person or the folder still is. */
  const lastRead = (s, i) => (next(i) ? next(i).writes > s.writes : true) && /^read:people\.json$/.test(s.sig);
  /* A guard that depends on two files besides people.json reads one of them second to last: a change to the other (ctx.extra)
     made while that read is in flight is the same window one step earlier. The owner transfer is still asked there. */
  const nextIsLast = (i) => !!next(i) && next(i).writes === steps[i].writes && lastRead(next(i), steps.indexOf(next(i)));
  const keyOf = (c) => c.s.sig + ' #' + c.s.n + ' · ' + c.how;
  const beforeWrite = withKin(steps, (s, i) => (next(i) ? next(i).writes > s.writes : true)), beforeLast = withKin(steps, (s, i) => nextIsLast(i));
  steps.forEach((s, i) => {
    const before = isOwn(s) || beforeWrite(s);
    /* The changes this read can be asked about, then o.every: every one (the full matrix), else every one at the reads before
       a write and one in turn at the others (picked by the read's own name from those it can be asked about, so every read
       has a case, and keeps its change wherever a made-up name sorts it in a listing). */
    const can = perts.filter((how) => !((how === 'owner' || extra.indexOf(how) >= 0) && lastRead(s, i)) && !(extra.indexOf(how) >= 0 && beforeLast(s)));
    if (!can.length) { uncovered.push(stepKey(s)); return; }
    (before || o.every ? can : [can[fnv(s.sig + ' #' + s.n) % can.length]]).forEach((how) => cases.push({ s, how }));
  });
  if (uncovered.length) console.log(name + ': ' + uncovered.length + ' read(s) no change can be asked at, so no case: ' + uncovered.join('; '));
  /* o.dry: only count the steps and cases (sizing a matrix). */
  if (o.dry) return { steps: steps.length, cases: cases.length, ran: 0, uncovered, keys: cases.map(keyOf) };
  /* o.part [i, n]: this rule runs the ith of n shards; a case's shard comes from its name, as its place in the sample does. */
  const label = o.label || name;
  const inPart = (c) => !o.part || fnv('part\u0000' + label + '\u0000' + keyOf(c)) % o.part[1] === o.part[0];
  let mine, standIn = null;
  if (process.env.RACE_CASE) {
    /* RACE_CASE=<text>: every case whose name has it, in this shard, while working on one; never a sample of them. A race with
       none goes on to the next: the request is empty only if no race the process runs has one (targeted, above). */
    const want = cases.filter((c) => keyOf(c).indexOf(process.env.RACE_CASE) >= 0);
    targeted.races++; targeted.matched += want.length; if (cases[0]) targeted.like.push(keyOf(cases[0]));
    if (!want.length) { console.log(name + ': RACE_CASE=' + process.env.RACE_CASE + ' names none of its ' + cases.length + ' cases'); return { steps: steps.length, cases: cases.length, picked: 0, ran: 0, attempted: [] }; }
    mine = want.filter(inPart);
    if (!mine.length) { console.log(name + ': RACE_CASE=' + process.env.RACE_CASE + ': its ' + want.length + ' case(s) are in another shard'); return { steps: steps.length, cases: cases.length, picked: 0, ran: 0, attempted: [] }; }
  } else {
    /* A seeded sample of the whole matrix unless CELLS=all (test/harness.js, sample), then this shard's part of it. The sample
       always has a case that can only be judged (not at a read in o.own, not a folder switch, which a window may hold back):
       if the seed picked none, the one of those with the smallest hash of the seed, the matrix and its name stands in,
       chosen from the whole matrix, so every shard layout runs the same cases. */
    const picked = sample(cases, 'race ' + label, keyOf, inPart), judgeable = (c) => !isOwn(c.s) && c.how !== 'folder';
    if (!picked.some(judgeable)) {
      let best = null, low = Infinity;
      cases.filter(judgeable).forEach((c) => { const h = fnv('stand-in\u0000' + SAMPLE_SEED + '\u0000' + label + '\u0000' + keyOf(c)); if (h < low) { low = h; best = c; } });
      if (best) { picked.push(best); standIn = keyOf(best); if (inPart(best)) tried(1); }
    }
    mine = picked.filter(inPart);
  }
  const missed = [], limits = [], asks = [], attempted = [];
  let ran = 0;
  for (const c of mine) {
    attempted.push(keyOf(c));
    const ctx = await make(), app = ctx.app, was = app.fs, st = instrument(was, norm);
    /* Every way out of a case closes its window, so an exhaustive shard holds one window at a time, not one per case. */
    try {
      st.target = { sig: c.s.sig, n: c.s.n }; st.armed = true;
      ctx.act();
      for (let k = 0; k < 40 && !st.paused && !st.held; k++) await app.tick(10);
      for (let k = 0; k < 40 && !st.paused; k++) await app.tick(10);
      if (!st.paused) { st.armed = false; missed.push(keyOf(c)); continue; }
      const at = st.writes.length, before = snapshot(was), paused = st.pausedPath, said = name + ' · paused ' + keyOf(c);
      const made = await perturb(app, c.how, ctx, was);
      await app.tick(20);
      st.release();
      await app.tick(settle);
      st.armed = false;
      if (made === 'asked') { asks.push(keyOf(c)); continue; }
      const changed = (p) => (textOf(was, p) !== null ? textOf(was, p) !== before[p] : before[p] != null);
      const after = st.writes.slice(at).filter(mineW(ctx)).map((w) => w.p).filter((p, i, a) => a.indexOf(p) === i && changed(p));
      /* At a write's own check, that write (to the very file paused) and only what the entry names as following from it. */
      const ownE = ownOf(c.s), atLimit = !!ownE && after.indexOf(paused) >= 0;
      const landed = after.filter((p) => !(atLimit && (p === paused || (ownE.then && ownE.then(p, before, was, paused)))))
        .filter((p) => !(ctx.allowed && ctx.allowed(p, before, was)));
      assert.deepStrictEqual(landed, [], said + ': written after the pause');
      /* The record the path was already writing, for whom it was writing it: never another one, or in another name. */
      if (atLimit) assert.strictEqual(offBy(ownE.a, ownE.b, recordOf(textOf(was, paused)), paused), '', said + ': ' + paused + ' was written, but not as the path was writing it');
      /* A version or stage folder is whole or absent: never files without its record. */
      const dirs = {};
      Object.keys(was.files).forEach((p) => { const m = /^(publications|staged)\/[^/]+\/[^/]+\//.exec(p); if (m) (dirs[m[0]] = dirs[m[0]] || []).push(p); });
      Object.keys(dirs).forEach((d) => assert.ok(dirs[d].indexOf(d + 'publication.json') >= 0, said + ': ' + d + ' left without its record: ' + dirs[d].join(', ')));
      if (atLimit) limits.push(keyOf(c) + " (the write's own check let " + paused + ' land)'); else ran++;
    } finally { app.close(); }
  }
  /* Every case run is judged, named at the stated limit it reached, or named where the window held a folder switch back; one
     that never reached its read fails the rule. */
  assert.deepStrictEqual(missed, [], name + ': the path never made the read, so nothing was checked');
  if (limits.length) console.log(name + ': ' + limits.length + ' case(s) at a stated storage limit, not judged: ' + limits.join('; '));
  if (asks.length) console.log(name + ': ' + asks.length + ' case(s) where the window asked before switching folders, so no switch to judge: ' + asks.join('; '));
  if (mine.length && !ran) console.log(name + ': none of the ' + mine.length + ' case(s) ' + (process.env.RACE_CASE ? 'RACE_CASE picked' : 'run here') + ' could be judged: each reached a stated limit or a folder confirmation');
  /* Run in full, every o.own read is still needed: a change there let its write land at least once. */
  if (process.env.CELLS === 'all' && !process.env.RACE_CASE && !o.part) own.forEach((e) => assert.ok(limits.some((l) => l.indexOf(e.read + ' · ') === 0), name + ': nothing was written at "' + e.read + '" after a change there: it is guarded now, so take it out of o.own'));
  return { steps: steps.length, cases: cases.length, picked: mine.length, ran, missed, limits, asks, attempted, uncovered, standIn, keys: cases.map(keyOf) };
}

module.exports = { race, PERTS };
