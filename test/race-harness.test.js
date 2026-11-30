// The race harness itself (test/race-harness.js), on a small made-up app with no browser: a read is paused by which record it
// is, never by where its made-up name sorts, and has the same cases wherever it sorts; a write's own check excuses only that
// write, as the path was writing it; a folder switch is confirmed or held back, never assumed; one seed runs the same cases
// in every process and shard layout; every read has a case; and RACE_CASE looks at every race, and test/run.sh at every
// shard, before a request is called empty.
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const { rule, run } = require('./harness');
const { race } = require('./race-harness');

/* A folder in memory: files are { t, m }, listed by their direct children, in the order they were made. */
function memfs(files) {
  return {
    files,
    read: (p) => Promise.resolve(files[p] ? files[p].t : null),
    list: (dir) => Promise.resolve(Object.keys(files).filter((p) => p.indexOf(dir + '/') === 0 && p.indexOf('/', dir.length + 1) < 0).map((p) => ({ name: p.slice(dir.length + 1), kind: 'file' }))),
    write: (p, t) => { files[p] = { t, m: 0 }; return Promise.resolve(); },
    remove: (p) => { delete files[p]; return Promise.resolve(); }
  };
}

/* Each fixture makes two records in one order, with made-up names that sort the other way round in every other fixture. n
   counts the fixtures of one race: its two dry runs are 1 and 2. */
function fixture(o, n) {
  const flip = (n + (process.env.RACE_SELF_FLIP ? 1 : 0)) % 2 === 1;
  const files = {}, rec = (w) => 'keeps/rec-' + w + n + '.json';
  files['people.json'] = { t: JSON.stringify({ people: [{ id: 'person-avery' }, { id: 'person-casey' }] }), m: 0 };
  files[rec(flip ? 'zz' : 'aa')] = { t: JSON.stringify({ which: 1 }), m: 0 };
  files[rec(flip ? 'aa' : 'zz')] = { t: JSON.stringify({ which: 2 }), m: 0 };
  files[o.config || 'config.json'] = { t: '{}', m: 0 };
  if (o.writes) files[o.out || 'out/result.json'] = { t: JSON.stringify({ by: 'person-avery', about: 'person-casey' }), m: 0 };
  const app = {
    fs: memfs(files), person: 'person-avery', said: '', reading: null, n,
    tick: (k = 20) => new Promise((res) => { let i = 0; (function loop() { if (i++ >= k) return res(); setImmediate(loop); })(); }),
    close() {}, html: () => '', live: () => app.said, choose(p) { app.person = p; },
    click(act) {
      if (act !== 'reset-examples') return;
      const how = o.reset || 'switch';
      setImmediate(() => {
        if (how === 'switch') { app.fs = memfs({}); app.said = 'Examples reset.'; }
        if (how === 'ask') app.said = 'Finish or cancel this first.';
        if (how === 'error') app.said = 'The examples couldn\'t be reset.';
      });
    }
  };
  return app;
}

/* The path: list the records and read each by name, read config.json, then people.json (the guard's last read); if the same
   person is still active on the same folder, storage reads the file it writes and writes it (its own check, issue #153).
   o.tail: the records are read last instead, right before the write, and the guard then asks without another read. */
async function walk(app, o) {
  const fs = app.fs, who = app.person;
  if (o.idle && app.n > 2) return;
  const names = (await fs.list('keeps')).map((x) => x.name).sort();
  const records = async () => { for (const name of names) { app.reading = 'keeps/' + name; await fs.read(app.reading); } app.reading = null; };
  if (!o.tail) await records();
  if (!(o.skip && app.n > 2)) await fs.read(o.config || 'config.json');
  let ppl = await fs.read('people.json');
  if (o.tail) { await records(); ppl = fs.files['people.json'].t; }
  let ok = app.fs === fs && app.person === who;
  try { ok = ok && JSON.parse(ppl).people.some((p) => p.id === who && !p.inactive); } catch (e) { ok = false; }
  if (!ok) return;
  const out = o.out || 'out/result.json';
  await fs.read(out);
  /* o.guarded: the guard asked again after that read, so nothing a change there makes lands. */
  if (o.guarded) { const again = await fs.read('people.json'); try { if (app.person !== who || app.fs !== fs || JSON.parse(again).people.some((p) => p.id === who && p.inactive)) return; } catch (e) { return; } }
  /* o.writes(who, n): what a fixture writes, when it isn't what every dry run does. */
  await fs.write(out, JSON.stringify(o.writes ? o.writes(who, app.n) : { by: who }));
  if (o.sibling) await fs.write('out/sibling.json', '{}');
  if (o.stage) await fs.write('staged/x/v1/map.md', '# x');
}

/* One race on that path. o.probe adds a change that notes which record is paused (and switches the person, so the path stops
   there); o.every, o.part and o.own pass through. */
function path1(o) {
  const probes = [];
  let made = 0;
  const make = async () => {
    const app = fixture(o, ++made), ctx = { app, act: () => { walk(app, o); }, mine: (p) => /^(out|staged)\//.test(p), who: 'person-avery', other: 'person-casey' };
    if (o.probe) ctx.extra = { probe: () => { probes.push(app.reading ? JSON.parse(app.fs.files[app.reading].t).which : null); app.choose('person-casey'); } };
    /* o.many: as many more changes to another file, none of which can be asked at the read just before the guard's last. */
    for (let i = 0; i < (o.many || 0); i++) ctx.extra['other' + i] = () => { app.choose('person-casey'); };
    return ctx;
  };
  return { probes, go: () => race(o.name || 'fake', make, { settle: 60, every: o.every, part: o.part, label: 'fake', own: o.own || ['read:out/result.json #1'] }) };
}
async function targeted(text, fn) {
  const was = process.env.RACE_CASE;
  process.env.RACE_CASE = text;
  try { return await fn(); } finally { if (was == null) delete process.env.RACE_CASE; else process.env.RACE_CASE = was; }
}

/* Some rules start this file again as a process of its own, for one job (RACE_SELF): a race in a given shard layout and seed
   (its result and the harness's count of cells left out), a run in full of a guarded own check, two races RACE_CASE names
   nothing in, or the same two as two rules, so two shards run one each. */
const self = process.env.RACE_SELF || '';
const spawn = (env) => cp.spawnSync(process.execPath, [__filename], { encoding: 'utf8', env: Object.assign({}, process.env, { RACE_CASE: '', SHARD: '', ONLY: '', RACE_SELF_FLIP: '' }, env) });
if (/^(all|\d+\/\d+)$/.test(self)) {
  rule('child', async () => {
    const part = self === 'all' ? null : self.split('/').map(Number);
    const p = path1({ part, probe: !!process.env.RACE_SELF_PROBE, every: !!process.env.RACE_SELF_PROBE, tail: !!process.env.RACE_SELF_TAIL }), r = await p.go();
    console.log('RESULT ' + JSON.stringify({ attempted: r.attempted, cases: r.cases, keys: r.keys, standIn: r.standIn, probes: p.probes }));
  });
} else if (self === 'guarded') {
  rule('guarded', () => path1({ guarded: true }).go());
} else if (self === 'empty') {
  rule('empty', async () => { await path1({ name: 'one' }).go(); await path1({ name: 'two' }).go(); });
} else if (self === 'two') {
  rule('one', () => path1({ name: 'one' }).go());
  rule('two', () => path1({ name: 'two', out: 'out/other.json', own: ['read:out/other.json #1'] }).go());
} else {
  const child = (layout, env) => {
    const out = spawn(Object.assign({ RACE_SELF: layout }, env));
    assert.strictEqual(out.status, 0, layout + ': ' + out.stdout + out.stderr);
    const r = JSON.parse(/^RESULT (.*)$/m.exec(out.stdout)[1]), left = /^sampled: (\d+) matrix cells left out/m.exec(out.stdout);
    return Object.assign(r, { left: left ? +left[1] : 0 });
  };
  /* Which record each probe case paused, by the name of its case: the first made (no mark) or the second ([2]). */
  const pausedRight = (r) => {
    const keys = r.attempted.filter((k) => / · probe$/.test(k));
    assert.strictEqual(keys.length, r.probes.length, 'one probe per probe case');
    let n = 0;
    keys.forEach((k, i) => { const m = /^read:keeps\/rec-\*\.json( \[2\])? #1 · probe$/.exec(k); if (m) { n++; assert.strictEqual(r.probes[i], m[1] ? 2 : 1, k + ' paused record ' + r.probes[i]); } });
    return n;
  };

  rule('A race pauses a record by when it was made, never by where its made-up name sorts: each fixture sorts the two the other way', async () => {
    for (const [want, text] of [[2, 'read:keeps/rec-*.json [2] #1 · probe'], [1, 'read:keeps/rec-*.json #1 · probe']]) {
      for (let k = 0; k < 2; k++) {
        const p = path1({ probe: true, every: true }), r = await targeted(text, p.go);
        assert.deepStrictEqual([r.attempted, p.probes], [[text], [want]], text);
      }
    }
  });

  rule('A race pauses the same record by the same case name in other processes, other shard layouts and fixtures that sort the other way', () => {
    const env = { CELLS: 'all', RACE_SELF_PROBE: '1' }, all = child('all', env), flipped = child('all', Object.assign({ RACE_SELF_FLIP: '1' }, env));
    const parts = [child('0/2', Object.assign({ RACE_SELF_FLIP: '1' }, env)), child('1/2', env)];
    /* The same cases, each run in the order its process's dry run read them. */
    assert.deepStrictEqual(flipped.attempted.slice().sort(), all.attempted.slice().sort());
    assert.deepStrictEqual(parts[0].attempted.concat(parts[1].attempted).sort(), all.attempted.slice().sort());
    /* Each record paused by its own case: in both processes, and once across the two shards. */
    const counts = [all, flipped].concat(parts).map(pausedRight);
    assert.deepStrictEqual([counts[0], counts[1], counts[2] + counts[3]], [2, 2, 2]);
  });

  rule('One seed gives and runs the same cases when the last two reads before a write swap places, in other processes and shard layouts', () => {
    for (const seed of [1, 2, 3, 147]) {
      const env = { CELLS: '8', SAMPLE_SEED: String(seed), RACE_SELF_TAIL: '1' }, swap = Object.assign({ RACE_SELF_FLIP: '1' }, env);
      const all = child('all', env), swapped = child('all', swap), parts = [child('0/2', swap), child('1/2', env)], sorted = (a) => a.slice().sort();
      assert.deepStrictEqual(sorted(swapped.keys), sorted(all.keys), 'seed ' + seed + ': the cases there are');
      assert.deepStrictEqual(sorted(swapped.attempted), sorted(all.attempted), 'seed ' + seed + ': the cases run');
      assert.deepStrictEqual(sorted(parts[0].attempted.concat(parts[1].attempted)), sorted(all.attempted), 'seed ' + seed + ': the cases run, in shards');
      /* Either record can be the read before the write, so each is asked every change. */
      ['', ' [2]'].forEach((k) => assert.strictEqual(all.keys.filter((key) => key.indexOf('read:keeps/rec-*.json' + k + ' #1 · ') === 0).length, 4, 'record' + k));
    }
  });

  rule('A write\'s own check lets its write land only as the path was writing it: another author, another kind of record or a field of its own fails the case', async () => {
    const at = 'read:out/result.json #1 · person', usual = (who) => ({ by: who, about: 'person-casey', status: 'accepted' });
    const ok = await targeted(at, path1({ writes: usual }).go);
    assert.deepStrictEqual([ok.ran, ok.limits.length], [0, 1]);
    /* n > 2: the fixtures after the two dry runs, so only a case's own write differs. */
    const wrong = { author: (who) => Object.assign(usual(who), { by: 'person-casey', about: who }), kind: (who) => Object.assign(usual(who), { status: 'declined' }), field: (who) => Object.assign(usual(who), { extra: true }), shape: () => 'not a record' };
    for (const what of Object.keys(wrong)) await assert.rejects(targeted(at, path1({ writes: (who, n) => (n > 2 ? wrong[what](who) : usual(who)) }).go), /was written, but not as the path was writing it/, what);
    await assert.rejects(path1({ own: ['read:config.json #1'] }).go(), /isn't a write's own check/);
  });

  rule('A write\'s own check lets only that write land: another write after the pause fails the case', async () => {
    await assert.rejects(targeted('read:out/result.json #1 · person', path1({ sibling: true }).go), (e) => /written after the pause/.test(e.message) && JSON.stringify(e.actual) === '["out/sibling.json"]');
    const ok = await targeted('read:out/result.json #1 · person', path1({}).go);
    assert.deepStrictEqual([ok.ran, ok.limits.length], [0, 1]);
  });

  rule('A write\'s own check never excuses a stage left without its record, even when the entry says the stage follows', async () => {
    const own = [{ read: 'read:out/result.json #1', then: (p) => /^staged\//.test(p) }];
    await assert.rejects(targeted('read:out/result.json #1 · inactive', path1({ stage: true, own }).go), /staged\/x\/v1\/ left without its record/);
  });

  rule('Run in full, a write\'s own check that no longer lets its write land fails: it is guarded now', () => {
    const out = spawn({ RACE_SELF: 'guarded', CELLS: 'all' });
    assert.ok(out.status === 1 && /FAIL: [\s\S]*nothing was written at "read:out\/result\.json #1" after a change there/.test(out.stdout), out.stdout + out.stderr);
  });

  rule('A folder switch is judged only once the window is on another folder; held back, it is a confirmation, never a storage limit', async () => {
    const sw = await targeted('read:people.json #1 · folder', path1({}).go);
    assert.deepStrictEqual([sw.ran, sw.asks.length, sw.limits.length], [1, 0, 0]);
    const ask = await targeted('· folder', path1({ reset: 'ask' }).go);
    assert.deepStrictEqual([ask.ran, ask.limits.length, ask.asks.length > 1, ask.asks.length], [0, 0, true, ask.attempted.length]);
  });

  rule('A folder switch that neither happens nor is held back, or that fails, fails the case', async () => {
    await assert.rejects(targeted('read:people.json #1 · folder', path1({ reset: 'none' }).go), /neither happened nor was held back/);
    await assert.rejects(targeted('read:people.json #1 · folder', path1({ reset: 'error' }).go), /folder switch failed/);
  });

  rule('One seed runs the same cases unsharded and in two shards, a stand-in included, and counts every case it leaves out once', () => {
    let standIns = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const env = { CELLS: '8', SAMPLE_SEED: String(seed) }, all = child('all', env);
      const parts = [child('0/2', env), child('1/2', Object.assign({ RACE_SELF_FLIP: '1' }, env))];
      const union = parts[0].attempted.concat(parts[1].attempted).sort();
      assert.deepStrictEqual(union, all.attempted.slice().sort(), 'seed ' + seed);
      assert.deepStrictEqual([parts[0].standIn, parts[1].standIn], [all.standIn, all.standIn], 'seed ' + seed + ': the same stand-in');
      assert.strictEqual(all.left, all.cases - all.attempted.length, 'seed ' + seed + ': left out, unsharded');
      assert.strictEqual(parts[0].left + parts[1].left, all.cases - union.length, 'seed ' + seed + ': left out, in shards');
      assert.ok(all.attempted.some((k) => !/^read:out\//.test(k) && !/ · folder$/.test(k)), 'seed ' + seed + ': a case that can only be judged');
      if (all.standIn) { standIns++; assert.ok(all.attempted.indexOf(all.standIn) >= 0); }
    }
    assert.ok(standIns > 0, 'some seed needed a stand-in');
  });

  rule('Every read before the last write has a case, the one right before the guard\'s last read too', async () => {
    /* With 24 changes and 4 of them possible at the read before people.json, picking first and dropping what can't be asked
       there would leave that read with no case for most names: four names, so no lucky hash hides it. */
    for (const config of ['config.json', 'options.json', 'prefs.json', 'setup.json']) {
      const r = await targeted(' #', path1({ probe: true, many: 19, config }).go);
      const reads = new Set(r.attempted.map((k) => k.split(' · ')[0]));
      assert.deepStrictEqual([...reads].sort(), ['list:keeps #1', 'read:' + config + ' #1', 'read:keeps/rec-*.json #1', 'read:keeps/rec-*.json [2] #1', 'read:out/result.json #1', 'read:people.json #1'].sort());
      assert.deepStrictEqual(r.uncovered, []);
    }
  });

  rule('RACE_CASE goes on past a race it names nothing in, and reports a selection that reaches only a stated limit as that', async () => {
    const r = await targeted('read:out/result.json #1 · people', async () => [await path1({ name: 'other', out: 'out/other.json', own: [] }).go().catch((e) => e), await path1({}).go()]);
    assert.ok(!(r[0] instanceof Error), String(r[0] && r[0].message));
    assert.deepStrictEqual([r[1].ran, r[1].limits.length, r[1].missed.length], [0, 1, 0]);
  });

  rule('A RACE_CASE that names no case in any race run fails the file; one of several shards only says so, since another may have it', () => {
    for (const SHARD of ['', '0/1']) {
      const out = spawn({ RACE_SELF: 'empty', RACE_CASE: 'no such case', SHARD });
      assert.ok(out.status === 1 && /FAIL: RACE_CASE=no such case names none of the cases of the 2 race\(s\) run here/.test(out.stdout), SHARD + ': ' + out.stdout);
    }
    const shard = spawn({ RACE_SELF: 'empty', RACE_CASE: 'no such case', SHARD: '0/2' });
    assert.ok(shard.status === 0 && /^RACE_CASE unmatched: .*another shard may/m.test(shard.stdout), shard.stdout);
    const hit = spawn({ RACE_SELF: 'empty', RACE_CASE: 'read:people.json #1 · person', SHARD: '0/2' });
    assert.ok(hit.status === 0 && /^RACE_CASE matched: 2 case\(s\) of the 2 race\(s\) run here$/m.test(hit.stdout), hit.stdout);
  });

  rule('test/run.sh fails a RACE_CASE no shard of a file has, passes one a single shard has, and only says so when some of its shards weren\'t run', () => {
    if (cp.spawnSync('bash', ['--version']).error) return console.log('  (skipped: no bash)');
    /* The real runner, with node standing in for one two-shard file: this file's two races, one in each shard. */
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flightdeck-test-race-'));
    try {
      fs.writeFileSync(path.join(dir, 'node'), '#!/usr/bin/env bash\ncase "$1" in\n  test/evidence-living.test.js) RACE_SELF=two exec "$SHIM_REAL" test/race-harness.test.js;;\n  tools/old-bundles.js) exit 0;;\nesac\nexec "$SHIM_REAL" "$@"\n', { mode: 0o755 });
      const runner = (env) => cp.spawnSync('bash', [path.join(__dirname, 'run.sh')], { encoding: 'utf8', env: Object.assign({}, process.env, { PATH: dir + path.delimiter + process.env.PATH, SHIM_REAL: process.execPath, SKIP_BUILD: '1', ONLY: 'evidence-living', TIER: '', RULE: '', LIST: '', TIMES: '', KEEP_LOGS: '', BUDGETS: '', SHARD: '', RACE_SELF: '', RACE_SELF_FLIP: '' }, env) });
      const one = runner({ RACE_CASE: 'read:out/other.json #1 · person' });
      assert.ok(one.status === 0 && /2 test jobs run, 0 failed/.test(one.stdout), 'a case one shard has: ' + one.stdout + one.stderr);
      const none = runner({ RACE_CASE: 'no such case' });
      assert.ok(none.status === 1 && /test\/evidence-living\.test\.js: RACE_CASE=no such case names no case in any of its 2 shards/.test(none.stdout), 'a case no shard has: ' + none.stdout + none.stderr);
      const some = runner({ RACE_CASE: 'no such case', ONLY: 'evidence-living.0of2' });
      assert.ok(some.status === 0 && /RACE_CASE=no such case names no case in the 1 of 2 shards of test\/evidence-living\.test\.js run here/.test(some.stdout), 'one shard of two: ' + some.stdout + some.stderr);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  rule('A selected read the path never makes fails, sampled or named', async () => {
    await assert.rejects(targeted('read:config.json #1', path1({ skip: true, own: [] }).go), /never made the read/);
    /* Sampled (or in full, under CELLS=all): a path that reads nothing after its dry runs misses whichever cases are picked. */
    await assert.rejects(targeted('', path1({ idle: true, own: [] }).go), /never made the read/);
  });
}
run();
