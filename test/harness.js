// Loads Flightdeck's core and storage modules from src/ into a sandbox, with an in-memory localStorage.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const SRC = path.join(__dirname, '..', 'src');

/* Every temp folder a test makes, and every child process it starts, lands in one folder per process, removed when the
   process exits. A file run by hand used to leave its folders in the system temp folder: tens of GiB over a few weeks.
   A process killed by a signal leaves its one folder; test/run.sh sweeps those after a day. */
const TEST_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'flightdeck-test-'));
process.env.TMPDIR = process.env.TEMP = process.env.TMP = TEST_TMP;   // TEMP and TMP: Node's temp folder on Windows
// Some tests lock a folder to test failed reads; one that dies before unlocking it would otherwise block the removal.
const unlock = dir => {
  try { fs.chmodSync(dir, 0o700); } catch (e) { /* not ours */ }
  let kids = [];
  try { kids = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  kids.forEach(k => { if (k.isDirectory()) unlock(path.join(dir, k.name)); });
};
const removeTestTmp = () => {
  try { fs.rmSync(TEST_TMP, { recursive: true, force: true }); return; } catch (e) { /* a locked folder: unlock and retry */ }
  try { unlock(TEST_TMP); fs.rmSync(TEST_TMP, { recursive: true, force: true }); } catch (e) { /* leave it for the sweep */ }
};
// No signal handlers on purpose: one would stop a signal from ending the process, and a stopped file could then report a
// pass. A killed file keeps dying of its signal and leaves its folder for test/run.sh's sweep.
process.on('exit', removeTestTmp);
const FILES = ['core/util.js', 'core/nav.js', 'core/envelope.js', 'core/values.js', 'core/conditions.js', 'core/types.js', 'core/jira.js', 'core/map.js', 'core/links.js', 'core/refs.js', 'core/outline.js', 'core/timeline.js', 'core/publish.js', 'core/library.js', 'core/staging.js', 'core/pins.js', 'core/run.js', 'core/corrections.js', 'core/followups.js', 'core/insights.js', 'core/signature.js', 'core/skills.js', 'core/attach.js', 'core/contract.js', 'core/people.js', 'core/save.js', 'core/teamvalues.js', 'core/health.js', 'core/connection.js', 'core/setup.js', 'core/search.js', 'core/sha256.js', 'core/zip.js', 'core/evidence.js', 'core/plans.js', 'core/requests.js', 'core/loop.js', 'core/todos.js', 'core/spreads.js', 'core/facts.js', 'core/learn.js', 'core/detours.js', 'core/receipts.js', 'core/reports.js', 'core/appjson.js', 'core/proposals.js', 'core/practice.js', 'storage/fs.js', 'storage/repo.js'];

/* edit(file, source) can change a module before it loads, to stand in for an older copy of Flightdeck. */
function load(withViews, edit) {
  const store = {};
  const sandbox = {
    PF: {}, console, Date, Math, JSON, Promise, setTimeout, Blob, fetch, btoa, Uint8Array, URL, crypto: require('crypto').webcrypto,
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } }
  };
  vm.createContext(sandbox);
  (withViews ? FILES.concat(['ui/icons.js', 'ui/guide.js', 'ui/views/common.js', 'ui/views/home.js', 'ui/views/process.js', 'ui/views/run.js', 'ui/views/reports.js', 'ui/views/pages.js', 'ui/views/overlays.js', 'ui/views/detailbox.js', 'ui/views/builder.js', 'ui/views/manage.js', 'ui/views/practice.js', 'ui/views/flight.js', 'ui/views/insights.js', 'ui/views/health.js', 'ui/views/setup.js', 'ui/views/evidence.js']) : FILES).forEach(f => { const src = fs.readFileSync(path.join(SRC, f), 'utf8'); vm.runInContext(edit ? edit(f, src) : src, sandbox, { filename: f }); });
  // Checklists parsed once are shared by every run of a version: frozen in tests, so a rule that changed one would fail.
  if (sandbox.PF.run && sandbox.PF.run.mapMemo) sandbox.PF.run.mapMemo.freeze = true;
  return sandbox.PF;
}
/* The example folder's own step types and Jira workflows, as the app loads them, for publishing its maps. */
function exampleSetup(PF) {
  const dir = path.join(__dirname, '..', 'example-folder'), customTypes = {};
  fs.readdirSync(path.join(dir, 'step-types')).forEach(f => { const d = JSON.parse(fs.readFileSync(path.join(dir, 'step-types', f), 'utf8')); customTypes[d.id] = PF.types.customType(d); });
  return { customTypes, workflows: PF.jira.check(JSON.parse(fs.readFileSync(path.join(dir, 'jira', 'workflows.json'), 'utf8'))).workflows };
}
function example(rel) { return fs.readFileSync(path.join(__dirname, '..', 'example-folder', rel), 'utf8'); }

/* Generated matrices (every path x every fault x every moment) are most of the suite's time. By default a rule runs a seeded
   sample of its cells: each cell is in or out by a hash of the seed, the rule's matrix name and the cell's own key, so the
   choice never depends on sharding or on which other cells exist, and every rule keeps at least one. CELLS=all runs every
   cell: the release gate (CONTRIBUTING.md, Shipping a release). CELLS=<n> runs about 1 in n. SAMPLE_SEED=<n> repeats a run's
   sample exactly; test/run.sh picks one per run and prints it. */
const CELLS = process.env.CELLS || '8';
if (CELLS !== 'all' && !(/^[1-9][0-9]*$/.test(CELLS))) { console.log('FAIL: CELLS=' + CELLS + " isn't all or a whole number"); process.exit(1); }
const SAMPLE_SEED = process.env.SAMPLE_SEED || '1';
const fnv = (text) => { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h; };
let sampledOut = 0;
/* items: the matrix's cells; label: the matrix (unique in the file); key(item, i): the cell's own name, so adding a cell
   never moves another in or out. within(item): the cells this rule runs, when it runs one shard of the matrix: only those
   count as left out, so shards that each sample the whole matrix aren't counted once per shard. */
function sample(items, label, key, within) {
  if (CELLS === 'all' || CELLS === '1' || items.length <= 1) return items.slice();
  const n = +CELLS, keyOf = key || ((x, i) => String(i));
  const kept = items.filter((x, i) => fnv(SAMPLE_SEED + '\u0000' + label + '\u0000' + keyOf(x, i)) % n === 0);
  /* Never none: the cell with the smallest hash stands in. */
  if (!kept.length) {
    let best = 0, low = Infinity;
    items.forEach((x, i) => { const h = fnv(SAMPLE_SEED + '\u0001' + label + '\u0000' + keyOf(x, i)); if (h < low) { low = h; best = i; } });
    kept.push(items[best]);
  }
  sampledOut += within ? items.filter(within).length - kept.filter(within).length : items.length - kept.length;
  return kept;
}

/* Cells outside the sample that a rule ran after all (none of its sample could be judged) weren't left out. */
function tried(n) { sampledOut -= n; }

let passed = 0, failed = 0;
const queue = [];
/* Checks a helper makes once every rule has run (test/race-harness.js: a RACE_CASE that named no case anywhere it was asked). */
const ends = [];
function atEnd(fn) { if (ends.indexOf(fn) < 0) ends.push(fn); }
function rule(name, fn) { queue.push([name, fn]); }
/* A rule that asserts a wall-clock budget: test/run.sh holds these back from the parallel jobs and runs them alone at the end
   (BUDGETS=only there, BUDGETS=skip in the jobs). Run by hand, a file runs them with its other rules, as it always did. */
function budget(name, fn) { queue.push([name, fn, true]); }
async function run() {
  /* A rule whose promise never settles ends the process with nothing left to do, exit 0 and no results: that's never a pass. */
  let done = false;
  process.on('exit', code => { if (!done && !code) { console.log('FAIL: stopped before every rule had run'); process.exitCode = 1; } });
  // ONLY=<text> runs just the rules whose names contain it, while working on them. SHARD=i/n runs every nth rule from
  // the ith, so test/run.sh can split a long file across processes. BUDGETS=only or skip picks the budget rules or the rest.
  // RULE_TIMES=1 prints how long each rule took.
  const sh = /^(\d+)\/(\d+)$/.exec(process.env.SHARD || ''), at = sh ? +sh[1] : 0, of = sh ? +sh[2] : 1;
  if (process.env.SHARD && !(sh && of > 0 && at < of)) { console.log('FAIL: SHARD=' + process.env.SHARD + ' isn\'t i/n with 0 <= i < n'); process.exit(1); }
  /* test/run.sh's quiet pass only runs the budgets of the files it lists, so a file it doesn't list would lose them silently. */
  const main = path.basename(process.argv[1] || ''), listed = process.env.BUDGET_FILES;
  if (listed != null && queue.some(q => q[2]) && !listed.split(/\s+/).some(f => path.basename(f) === main)) { console.log('FAIL: ' + main + ' registers budget() rules but isn\'t in BUDGET_FILES in test/run.sh, so they would never run'); process.exit(1); }
  for (let i = 0; i < queue.length; i++) {
    const [name, fn, timed] = queue[i];
    if (i % of !== at) continue;
    if (process.env.BUDGETS === 'only' ? !timed : process.env.BUDGETS === 'skip' && timed) continue;
    if (process.env.ONLY && name.indexOf(process.env.ONLY) < 0) continue;
    const t0 = Date.now();
    try { await fn(); passed++; } catch (e) {
      failed++;
      console.log('FAIL: ' + name + '\n  ' + (process.env.STACK ? e && e.stack : e && e.message) + (timed ? '\n  (a speed budget; load average ' + os.loadavg()[0].toFixed(1) + ' on ' + os.cpus().length + ' CPUs when it ended)' : ''));
    }
    /* On test/virtual-clock.js's clock, the windows this rule opened close with it. */
    if (globalThis.__virtualClock) globalThis.__virtualClock.ruleEnded();
    if (process.env.RULE_TIMES) console.log((Date.now() - t0) + ' ms: ' + name);
  }
  for (const fn of ends) { try { fn(); } catch (e) { failed++; console.log('FAIL: ' + (e && e.message)); } }
  done = true;
  if (sampledOut) console.log('sampled: ' + sampledOut + ' matrix cells left out (CELLS=' + CELLS + ', SAMPLE_SEED=' + SAMPLE_SEED + '); CELLS=all runs every one');
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
/* Checks a step with sample values for whatever its type requires, for tests about other rules. */
function sampleDone(PF) {
  return (r, map, id, who, now) => {
    const x = PF.map.findStep(map, id), values = {};
    // A step that runs another process is checked by its child run: link a completed one with the right details.
    if (x && x.step.type === 'run.process') {
      const inputs = PF.run.childDetails(r, x.step, Object.keys(r.details)), cid = 'child-' + id;
      PF.run.linkChild(r, map, id, { process: PF.run.fieldsOf(r, x.step).process, id: cid, inputs }, who, now);
      return PF.run.settleChild(r, map, id, { process: PF.run.fieldsOf(r, x.step).process, id: cid, details: inputs, ended: { outcome: 'Completed' } }, who, now);
    }
    if (x) PF.run.evidenceFor(r, x.step).list.forEach(d => {
      if (d.required) values[d.name] = d.kind === 'url' ? 'https://example.com/' + d.name : d.kind === 'choice' ? d.options[0] : 'sample ' + d.name;
    });
    return PF.run.done(r, map, id, who, now, values);
  };
}
/* The screens too: views only build HTML strings, so they load without a browser. */
function loadViews() { return load(true); }
/* Play a run through: every step done (child-run steps through a child), every gate passed, ended Completed. */
function completeRun(PF, r, now) {
  const done = sampleDone(PF), map = PF.run.mapOf(r);
  map.phases.forEach((p, pi) => { p.steps.forEach(s => done(r, map, s.id, 'person-casey', now)); PF.run.pass(r, map, pi, 'person-casey', now); });
  r.ended = { outcome: 'Completed', at: now };
  return r;
}
/* The exact bytes' SHA-256 of a version's checklist and step types held as text in a test (UTF-8, as a folder holds them),
   for PF.publish.verify, which checks a /2 version only by them. */
function exactOf(PF, files) {
  const raw = {};
  ['map.md', 'types.json'].forEach(n => { if (files[n] != null) raw[n] = new Uint8Array(Buffer.from(files[n], 'utf8')); });
  return PF.publish.exactOf(raw);
}

module.exports = { FILES, CELLS, SAMPLE_SEED, atEnd, budget, sample, tried, exactOf, completeRun, load, loadViews, example, exampleSetup, rule, run, sampleDone };
