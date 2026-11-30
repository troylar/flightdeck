// The generated race for the write paths slice 5 added (4.0, round 2): every write is under one guard, asked after every
// async read and right before every write. For one path (make: a fresh app with the path ready; act: the gesture), a dry
// run lists the async reads the path makes before its last write; then, for each of them in turn, a fresh app pauses that
// read, does one of: switch the person, switch the folder, mark the person inactive, make people.json unreadable, and
// releases it. Nothing the path writes may land after the pause, unless allowed (what a written decision already committed,
// attributed to whoever made it), and no version folder is left without its record.
'use strict';
const assert = require('assert');
const { sample, tried } = require('./harness');

const PERTS = ['person', 'folder', 'inactive', 'people'];
const READS = ['read', 'list', 'stat', 'blob'];

/* norm(path): the path as a role, the same in every fixture (see roles below); reads are counted and paused by it. */
function instrument(fs, norm) {
  norm = norm || ((p) => p);
  const st = { armed: false, log: [], occ: Object.create(null), target: null, held: false, release: null, writes: [], paused: false };
  READS.forEach((m) => {
    if (typeof fs[m] !== 'function') return;
    const orig = fs[m].bind(fs);
    fs[m] = (p, o) => {
      if (!st.armed) return orig(p, o);
      const sig = m + ':' + norm(String(p));
      st.occ[sig] = (st.occ[sig] || 0) + 1;
      st.log.push({ sig, n: st.occ[sig], writes: st.writes.length });
      if (st.target && !st.held && sig === st.target.sig && st.occ[sig] === st.target.n) {
        st.held = true;
        return new Promise((res, rej) => { st.release = () => { st.paused = false; orig(p, o).then(res, rej); }; st.paused = true; });
      }
      return orig(p, o);
    };
  });
  ['write', 'remove'].forEach((m) => {
    const orig = fs[m].bind(fs);
    fs[m] = (p, ...a) => { if (st.armed) st.writes.push({ m, p, afterPause: st.held }); return orig(p, ...a); };
  });
  return st;
}
const textOf = (fs, p) => (fs.files[p] ? (typeof fs.files[p].t === 'string' ? fs.files[p].t : '<blob>') : null);
const snapshot = (fs) => { const o = {}; Object.keys(fs.files).forEach((p) => { o[p] = textOf(fs, p); }); return o; };

async function perturb(app, how, ctx, was) {
  if (how === 'owner') { await ctx.transfer(was); return; }
  if (ctx.extra && ctx.extra[how]) { await ctx.extra[how](was); return; }
  if (how === 'person') { app.choose(ctx.other); return; }
  /* The switch is made once the window is on the other folder: a write that landed before that was before the switch. */
  /* A switch the window holds back (a dialog with something typed in it asks first) never happened: the case is skipped. */
  if (how === 'folder') { const said = () => /Examples reset\./.test(app.html() + app.live()); app.click('reset-examples'); for (let k = 0; k < 200 && !said(); k++) await app.tick(5); return said(); }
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
   sampled, sharded and paused by roles and by which read of its role it is, never by a name a fresh fixture or another
   process won't repeat, so one seed picks and runs the same cases in every process and every shard layout. A run of letters
   and digits is made up when it differs between two dry runs of the path (made per fixture), or when it looks made up
   (made once per process, so both runs share it): six or more characters with a digit (a hash, a time, an id), or the
   length and letters of U.randomId's (a session, a version folder). Reading a real word as made up only merges two roles. */
const looksMadeUp = (w) => w.length >= 6 && (/[0-9]/.test(w) || ([6, 8, 10, 12].indexOf(w.length) >= 0 && /^[a-km-np-z2-9]+$/.test(w)));
function roles(a, b) {
  const words = (log) => new Set([].concat(...log.map((x) => x.sig.slice(x.sig.indexOf(':') + 1).match(/[A-Za-z0-9]+/g) || [])));
  const wa = words(a), wb = words(b);
  return (p) => p.replace(/[A-Za-z0-9]+/g, (w) => (wa.has(w) && wb.has(w) && !looksMadeUp(w) ? w : '*'));
}

/* One path's race. make() resolves to { app, act(), mine(path), who, other, allowed?(path, before, was), transfer?(fs) }.
   o.label: the matrix's name when its shards are separate rules (o.part), so every shard samples the same cases. */
async function race(name, make, o) {
  o = o || {};
  const settle = o.settle || 400;
  const ta = await trace(make, settle), tb = await trace(make, settle), dry = ta.c, ds = ta.st;
  const norm = roles(ta.st.log, tb.st.log), occ = Object.create(null);
  ds.log = ds.log.map((x) => { const i = x.sig.indexOf(':'), sig = x.sig.slice(0, i + 1) + norm(x.sig.slice(i + 1)); occ[sig] = (occ[sig] || 0) + 1; return { sig, n: occ[sig], writes: x.writes }; });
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
     #153): a case there that writes is named and counted as at the stated limit, never left out; one that doesn't is judged. */
  const all = ds.log.filter((x) => x.writes < lastW), own = o.own || [], stepKey = (s) => s.sig + ' #' + s.n, isOwn = (s) => own.indexOf(stepKey(s)) >= 0;
  own.forEach((k) => assert.ok(all.some((x) => stepKey(x) === k), name + ': set-up: o.own names "' + k + '", which the path never reads'));
  const steps = o.near ? all.filter((x, i) => writeAt.some((w) => x.writes < w && all.slice(i + 1).filter((y) => y.writes < w).length < o.near)) : all;
  /* An ownership transfer (a valid newer version owned by someone else) is a fifth change where the path has an owner. */
  /* ctx.extra: changes of the path's own to another file ({ name: (fs) => ... }), raced like a transfer. */
  const extra = Object.keys(dry.extra || {});
  const perts = (dry.transfer ? PERTS.concat(['owner']) : PERTS).concat(extra);
  const cases = [], next = (i) => { let j = i + 1; while (steps[j] && isOwn(steps[j])) j++; return steps[j]; };
  /* One read is always last before a write, and a folder can't check and write in one step: a change to another file made
     while that last read is in flight is the one window no guard closes. So at the guard's last read (people.json) an
     ownership transfer (another file) isn't asked; a change to that read's own file, the person or the folder still is. */
  const lastRead = (s, i) => (next(i) ? next(i).writes > s.writes : true) && /^read:people\.json$/.test(s.sig);
  /* A guard that depends on two files besides people.json reads one of them second to last: a change to the other (ctx.extra)
     made while that read is in flight is the same window one step earlier. The owner transfer is still asked there. */
  const nextIsLast = (i) => !!next(i) && next(i).writes === steps[i].writes && lastRead(next(i), steps.indexOf(next(i)));
  const keyOf = (c) => c.s.sig + ' #' + c.s.n + ' · ' + c.how;
  steps.forEach((s, i) => {
    const before = isOwn(s) || (next(i) ? next(i).writes > s.writes : true);
    /* o.every: every change at every read (the full matrix), not one change in turn at reads before the last (picked by the
       read's own name, so a read keeps its change wherever a made-up name sorts it in a listing). */
    (before || o.every ? perts : [perts[fnv(s.sig + ' #' + s.n) % perts.length]]).filter((how) => !((how === 'owner' || extra.indexOf(how) >= 0) && lastRead(s, i)) && !(extra.indexOf(how) >= 0 && nextIsLast(i))).forEach((how) => cases.push({ s, how }));
  });
  /* o.dry: only count the steps and cases (sizing a matrix). */
  if (o.dry) return { steps: steps.length, cases: cases.length, ran: 0 };
  /* o.part [i, n]: this rule runs the ith of n shards; a case's shard comes from its name, as its place in the sample does. */
  const label = o.label || name;
  const inPart = (c) => !o.part || fnv('part\u0000' + label + '\u0000' + keyOf(c)) % o.part[1] === o.part[0];
  let mine, rest = [];
  if (process.env.RACE_CASE) {
    /* RACE_CASE=<text>: every case whose name has it, in this shard, while working on one; never a sample of them. */
    const want = cases.filter((c) => keyOf(c).indexOf(process.env.RACE_CASE) >= 0);
    assert.ok(want.length, name + ': RACE_CASE=' + process.env.RACE_CASE + ' names none of its ' + cases.length + ' cases, which are named like "' + (cases[0] ? keyOf(cases[0]) : '') + '"');
    mine = want.filter(inPart);
    if (!mine.length) { console.log(name + ': RACE_CASE=' + process.env.RACE_CASE + ': its ' + want.length + ' case(s) are in another shard'); return { steps: steps.length, cases: cases.length, picked: 0, ran: 0 }; }
  } else {
    /* A seeded sample of the whole matrix unless CELLS=all (test/harness.js, sample), then this shard's part of it. If no
       sampled case could pause its read, the shard's others are tried in turn until one does: a sample never hides a path
       whose reads can't be paused at all. */
    const picked = sample(cases, 'race ' + label, keyOf, inPart);
    mine = picked.filter(inPart);
    rest = mine.length ? cases.filter((c) => inPart(c) && picked.indexOf(c) < 0) : [];
  }
  const order = mine.concat(rest), missed = [], limits = [];
  let ran = 0;
  for (let ci = 0; ci < order.length; ci++) {
    if (ci >= mine.length) { if (ran > 0) break; tried(1); }
    const c = order[ci];
    const ctx = await make(), app = ctx.app, was = app.fs, st = instrument(was, norm);
    /* Every way out of a case closes its window, so an exhaustive shard holds one window at a time, not one per case. */
    try {
      st.target = { sig: c.s.sig, n: c.s.n }; st.armed = true;
      ctx.act();
      for (let k = 0; k < 40 && !st.paused && !st.held; k++) await app.tick(10);
      for (let k = 0; k < 40 && !st.paused; k++) await app.tick(10);
      if (!st.paused) { st.armed = false; missed.push(keyOf(c)); continue; }
      ran++;
      const at = st.writes.length, before = snapshot(was);
      const made = await perturb(app, c.how, ctx, was);
      await app.tick(20);
      st.release();
      await app.tick(settle);
      st.armed = false;
      if (made === false) { ran--; limits.push(keyOf(c) + ' (the window asked before switching folders)'); continue; }
      const said = name + ' · paused ' + keyOf(c);
      const landed = st.writes.slice(at).filter(mineW(ctx)).map((w) => w.p)
        .filter((p, i, a) => a.indexOf(p) === i && (textOf(was, p) !== null ? textOf(was, p) !== before[p] : before[p] != null))
        .filter((p) => !(ctx.allowed && ctx.allowed(p, before, was)));
      if (landed.length && isOwn(c.s)) { ran--; limits.push(keyOf(c) + " (the write's own check)"); continue; }
      assert.deepStrictEqual(landed, [], said + ': written after the pause');
      /* A version or stage folder is whole or absent: never files without its record. */
      const dirs = {};
      Object.keys(was.files).forEach((p) => { const m = /^(publications|staged)\/[^/]+\/[^/]+\//.exec(p); if (m) (dirs[m[0]] = dirs[m[0]] || []).push(p); });
      Object.keys(dirs).forEach((d) => assert.ok(dirs[d].indexOf(d + 'publication.json') >= 0, said + ': ' + d + ' left without its record: ' + dirs[d].join(', ')));
    } finally { app.close(); }
  }
  /* Every case run is judged, or named with the stated limit it is at; one that never reached its read fails the rule. */
  assert.deepStrictEqual(missed, [], name + ': the path never made the read, so nothing was checked');
  if (limits.length) console.log(name + ': ' + limits.length + ' case(s) at a stated limit, not judged: ' + limits.join('; '));
  if (process.env.CELLS === 'all' && !process.env.RACE_CASE && !o.part) own.forEach((k) => assert.ok(limits.some((l) => l.indexOf(k + ' · ') === 0), name + ': nothing was written after a change at "' + k + '": it is guarded now, so take it out of o.own'));
  assert.ok(ran >= Math.min(mine.length, 1), name + ': no case could be judged');
  return { steps: steps.length, cases: cases.length, picked: mine.length, ran, missed, limits };
}

module.exports = { race, PERTS };
