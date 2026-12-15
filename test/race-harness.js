// The generated race for the write paths slice 5 added (4.0, round 2): every write is under one guard, asked after every
// async read and right before every write. For one path (make: a fresh app with the path ready; act: the gesture), a dry
// run lists the async reads the path makes before its last write; then, for each of them in turn, a fresh app pauses that
// read, does one of: switch the person, switch the folder, mark the person inactive, make people.json unreadable, and
// releases it. Nothing the path writes may land after the pause, unless allowed (what a written decision already committed,
// attributed to whoever made it), and no version folder is left without its record.
'use strict';
const assert = require('assert');

const PERTS = ['person', 'folder', 'inactive', 'people'];
const READS = ['read', 'list', 'stat', 'blob'];

function instrument(fs) {
  const st = { armed: false, log: [], occ: Object.create(null), target: null, held: false, release: null, writes: [], paused: false };
  READS.forEach((m) => {
    if (typeof fs[m] !== 'function') return;
    const orig = fs[m].bind(fs);
    fs[m] = (p, o) => {
      if (!st.armed) return orig(p, o);
      const sig = m + ':' + p;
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
  if (how === 'folder') {
    const changed = () => /Examples reset\./.test(app.html() + app.live());
    const held = () => /Finish or cancel this first\./.test(app.html() + app.live());
    app.click('reset-examples');
    for (let k = 0; k < 200 && !changed() && !held(); k++) await app.tick(5);
    if (changed()) return true;
    assert.ok(held(), 'folder switch neither happened nor was refused by an open form');
    return false;
  }
  const f = was.files['people.json'];
  if (how === 'people') { was.files['people.json'] = { t: '{ torn', m: Date.now() }; return; }
  const ppl = JSON.parse(f.t), list = Array.isArray(ppl) ? ppl : ppl.people;
  list.forEach((p) => { if (p.id === ctx.who) p.inactive = true; });
  was.files['people.json'] = { t: JSON.stringify(ppl), m: Date.now() };
}

/* The replay starts from the same wall time and random sequence so the real app names the same files.
   Waiting and deadlines still use the test runner's timers. Each replay has its own window and folder. */
function fixture(at) {
  class FixtureDate extends Date {
    constructor(...args) { super(...(args.length ? args : [at])); }
    static now() { return at; }
  }
  let seed = 0x691985b1;
  const math = Object.create(Math);
  math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  return { Date: FixtureDate, Math: math };
}

/* make(bootOptions) opens one fresh app. The other fields describe the gesture and the writes it guards. */
async function race(name, make, o) {
  o = o || {};
  const settle = o.settle || 400;
  const at = Date.now(), dry = await make(fixture(at)), ds = instrument(dry.app.fs);
  try {
    ds.armed = true;
    dry.act();
    await dry.app.tick(settle);
  } finally {
    ds.armed = false;
    dry.app.close();
  }
  /* o.removes: the path's writes include removals (withdrawing a keep removes its record). */
  const mineW = (c) => (w) => (w.m === 'write' || (c.removes && w.m === 'remove')) && c.mine(w.p);
  const mineWrites = ds.writes.filter(mineW(dry));
  assert.ok(mineWrites.length, name + ': set-up: the path writes when nothing changes (reads: ' + ds.log.length + ')');
  /* The reads up to the path's last write: each is a step to pause. */
  const lastW = ds.writes.lastIndexOf(mineWrites[mineWrites.length - 1]) + 1;
  /* o.near: only the reads within that many before one of the path's writes (a path that starts with a whole folder read). */
  const writeAt = ds.writes.map((w, i) => (mineW(dry)(w) ? i + 1 : 0)).filter(Boolean);
  const all = ds.log.filter((x) => x.writes < lastW);
  const steps = o.near ? all.filter((x, i) => writeAt.some((w) => x.writes < w && all.slice(i + 1).filter((y) => y.writes < w).length < o.near)) : all;
  /* An ownership transfer (a valid newer version owned by someone else) is a fifth change where the path has an owner. */
  /* ctx.extra: changes of the path's own to another file ({ name: (fs) => ... }), raced like a transfer. */
  const extra = Object.keys(dry.extra || {});
  const perts = (dry.transfer ? PERTS.concat(['owner']) : PERTS).concat(extra);
  const cases = [];
  /* One read is always last before a write, and a folder can't check and write in one step: a change to another file made
     while that last read is in flight is the one window no guard closes. So at the guard's last read (people.json) an
     ownership transfer (another file) isn't asked; a change to that read's own file, the person or the folder still is. */
  const lastRead = (s, i) => (steps[i + 1] ? steps[i + 1].writes > s.writes : true) && /^read:people\.json$/.test(s.sig);
  /* A guard that depends on two files besides people.json reads one of them second to last: a change to the other (ctx.extra)
     made while that read is in flight is the same window one step earlier. The owner transfer is still asked there. */
  const nextIsLast = (i) => !!steps[i + 1] && steps[i + 1].writes === steps[i].writes && lastRead(steps[i + 1], i + 1);
  steps.forEach((s, i) => {
    const before = steps[i + 1] ? steps[i + 1].writes > s.writes : true;
    /* o.every: every change at every read (the full matrix), not one change in turn at reads before the last. */
    (before || o.every ? perts : [perts[i % perts.length]]).filter((how) => !((how === 'owner' || extra.indexOf(how) >= 0) && lastRead(s, i)) && !(extra.indexOf(how) >= 0 && nextIsLast(i))).forEach((how) => cases.push({ s, how }));
  });
  assert.ok(cases.length, name + ': the dry run found no cases');
  const identities = new Set(cases.map(({ s, how }) => JSON.stringify([s.sig, s.n, how])));
  assert.strictEqual(identities.size, cases.length, name + ': duplicate race cases');
  /* o.dry: only count the steps and cases (sizing a matrix). o.part [i, n]: only every nth case from the ith (a shard). */
  if (o.dry) return { steps: steps.length, cases: cases.length, ran: 0 };
  let reached = 0, ran = 0, folderHeld = 0;
  const failures = [];
  /* RACE_CASE=<text>: only the cases whose label has it, while working on one. */
  const one = (c) => !process.env.RACE_CASE || (c.s.sig + ' #' + c.s.n + ' · ' + c.how).indexOf(process.env.RACE_CASE) >= 0;
  const selected = cases.filter((c, i) => (!o.part || i % o.part[1] === o.part[0]) && one(c));
  if (process.env.RACE_CASE && !o.part) assert.ok(selected.length, name + ': no matching race case');
  for (const c of selected) {
    const ctx = await make(fixture(at)), app = ctx.app, was = app.fs, st = instrument(was);
    const label = name + ' · ' + c.s.sig + ' #' + c.s.n + ' · ' + c.how;
    try {
      st.target = { sig: c.s.sig, n: c.s.n }; st.armed = true;
      ctx.act();
      for (let k = 0; k < 80 && !st.held; k++) await app.tick(10);
      assert.ok(st.paused, 'replay never reached the planned read');
      reached++;
      const at = st.writes.length, before = snapshot(was);
      const made = await perturb(app, c.how, ctx, was);
      await app.tick(20);
      st.release();
      await app.tick(settle);
      st.armed = false;
      if (made === false) {
        folderHeld++;
        continue;
      }
      ran++;
      const landed = st.writes.slice(at).filter(mineW(ctx)).map((w) => w.p)
        .filter((p, i, a) => a.indexOf(p) === i && (textOf(was, p) !== null ? textOf(was, p) !== before[p] : before[p] != null))
        .filter((p) => !(ctx.allowed && ctx.allowed(p, before, was)));
      assert.deepStrictEqual(landed, [], 'written after the pause');
      /* A version or stage folder is whole or absent: never files without its record. */
      const dirs = {};
      Object.keys(was.files).forEach((p) => { const m = /^(publications|staged)\/[^/]+\/[^/]+\//.exec(p); if (m) (dirs[m[0]] = dirs[m[0]] || []).push(p); });
      Object.keys(dirs).forEach((d) => assert.ok(dirs[d].indexOf(d + 'publication.json') >= 0, d + ' left without its record: ' + dirs[d].join(', ')));
    } catch (error) {
      failures.push(label + ': ' + error.message);
    } finally {
      st.armed = false;
      if (st.paused) st.release();
      app.close();
    }
  }
  const counts = { steps: steps.length, cases: cases.length, selected: selected.length, reached, ran, folderHeld };
  if (process.env.RACE_SAY || failures.length) console.log(name + ' ' + JSON.stringify(counts));
  assert.ok(!failures.length, failures.join('\n  '));
  assert.strictEqual(reached, selected.length, name + ': each selected read must be reached');
  assert.strictEqual(ran + folderHeld, selected.length, name + ': each selected case must be accounted for');
  return counts;
}

module.exports = { race, PERTS };
