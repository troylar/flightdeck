// The next step first (4.6, docs/design.md section 49): a run as a row of marks and one word for how it stands, the time words
// and copyable values on a step, Home's choice of the one big thing, a week's runs, and a checklist's phases and suggested
// changes in the built app.
'use strict';
const assert = require('assert');
const { exactOf, loadViews, example, exampleSetup, rule, run, sampleDone } = require('./harness');
const { boot } = require('./app-harness');
const PF = loadViews(), R = PF.run, P = PF.publish, U = PF.util;
const EX = exampleSetup(PF), NOW = '2026-10-17T21:00:00.000Z', LATER = '2026-10-17T22:00:00.000Z';
const people = JSON.parse(example('people.json'));

function release() {
  const b = P.build(example('maps/drafts/release.md'), { people, ...EX, by: 'person-avery', changes: 'First', existing: [], now: NOW, rand: 'nxt00001' });
  const pub = P.verify(b.folder, b.files, exactOf(PF, b.files));
  const r = R.create(pub, { title: 'Release', details: { ticket: 'ABC-1', commit: 'aaa111', environment: 'production' }, roles: { 'release-lead': 'person-casey', backend: 'person-blake', qa: 'person-avery' }, by: 'person-casey', session: 'me', now: NOW, id: 'run1' });
  return { r, map: R.mapOf(r) };
}
function play(r, map, pi) { const dn = sampleDone(PF); map.phases[pi].steps.forEach(s => dn(r, map, s.id, 'person-casey', NOW)); }
const word = ms => ms.map(m => (m.gate ? m.s[0].toUpperCase() : m.s[0])).join('');
const casey = async () => { const app = boot(); await app.tick(60); app.choose('person-casey'); await app.tick(); return app; };

/* ---------- a run's marks ---------- */
rule('A run\'s marks: one for each step and each named gate, in order, with one mark where the run is', () => {
  const { r, map } = release(), steps = map.phases.map(p => p.steps.length);
  assert.strictEqual(word(R.marks(r, map)), 'n' + 'l'.repeat(steps[0] - 1) + 'L' + 'l'.repeat(steps[1]) + 'L' + 'l'.repeat(steps[2]), 'a new run is at its first step');
  play(r, map, 0);
  assert.strictEqual(word(R.marks(r, map)).slice(0, steps[0] + 2), 'd'.repeat(steps[0]) + 'N' + 'l', 'with its steps answered, the run is at the gate');
  R.pass(r, map, 0, 'person-casey', NOW);
  assert.strictEqual(word(R.marks(r, map)).slice(0, steps[0] + 2), 'd'.repeat(steps[0]) + 'D' + 'n', 'then at the next phase\'s first step');
});
rule('A paused run\'s marks still show where it is', () => {
  const { r, map } = release(); play(r, map, 0); R.pass(r, map, 0, 'person-casey', NOW);
  const going = word(R.marks(r, map)); R.pause(r, 'Waiting', 'person-casey', NOW);
  assert.ok(r.paused); assert.strictEqual(word(R.marks(r, map)), going); assert.ok(r.paused, 'and drawing them changes nothing');
});
rule('Past its cap a row of marks keeps its length and shows the share done, and only a finished run is full', () => {
  const { r, map } = release(); play(r, map, 0);
  const few = R.marks(r, map, 5); assert.strictEqual(few.length, 5);
  assert.strictEqual(few.filter(m => m.s === 'now').length, 1); assert.ok(few.some(m => m.s === 'done') && few[4].s === 'left');
  R.pass(r, map, 0, 'person-casey', NOW); play(r, map, 1); R.pass(r, map, 1, 'person-casey', NOW); play(r, map, 2);
  if (map.phases[2].gate) R.pass(r, map, 2, 'person-casey', NOW);
  assert.strictEqual(word(R.marks(r, map, 5)), 'ddddd');
});

/* ---------- how a run stands ---------- */
rule('How a run stands is one word for the person reading: it needs them, waits for someone by name, is stuck, paused or over', () => {
  const { r, map } = release(), of = id => JSON.parse(JSON.stringify(R.standing(r, map, id)));
  assert.deepStrictEqual(of('person-casey'), { s: 'need', who: 'person-casey' }, 'whoever checks off its steps');
  assert.strictEqual(of('person-morgan').s, 'wait'); assert.ok(of('person-morgan').who, 'someone is named');
  assert.strictEqual(of('').s, 'wait', 'nobody chosen: nothing is said to need you');
  const h = JSON.parse(JSON.stringify(r)); h.recorder.session = null;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(R.standing(h, map, 'person-morgan'))), { s: 'wait', who: 'person-casey' }, 'a handoff waits for whoever it was handed to');
  h.recorder.person = 'person-avery'; assert.ok(R.myNext(h, map, 'person-casey') || R.myNext(h, map, 'person-blake'), 'someone else has a step');
  ['person-casey', 'person-blake'].forEach(id => assert.deepStrictEqual(JSON.parse(JSON.stringify(R.standing(h, map, id))), { s: 'wait', who: 'person-avery' }, 'even someone with a step of their own'));
  assert.strictEqual(R.standing(h, map, 'person-avery').s, 'need', 'and it needs whoever it was handed to');
  R.block(r, map, map.phases[0].steps[0].id, 'No approval', 'person-casey', NOW);
  play(r, map, 0); R.block(r, map, map.phases[0].steps[0].id, 'No approval', 'person-casey', NOW);
  assert.strictEqual(of('person-casey').s, 'stuck', 'a blocked step with nothing else to do');
  R.pause(r, 'Later', 'person-casey', NOW); assert.strictEqual(of('person-casey').s, 'pause');
  R.resume(r, 'person-casey', LATER); R.end(r, map, 'Cancelled', '', 'person-casey', LATER);
  assert.strictEqual(of('person-casey').s, 'stop', 'canceled is never Done');
});
rule('Time on a step reads as minutes of the minutes expected', () => {
  assert.strictEqual(U.ofWords(14 * 60000 + 30000, 20 * 60000), '14 of 20 min');
  assert.strictEqual(U.ofWords(-5, 20 * 60000), '0 of 20 min', 'a clock that went back');
  assert.strictEqual(U.ofWords(80 * 60000, 90 * 60000), '1 hr 20 min of 90 min');
  assert.strictEqual(U.ofWords(30000, 45000), '30 of 45 sec', 'seconds beside seconds');
  assert.strictEqual(U.ofWords(70000, 45000), '70 of 45 sec');
  assert.strictEqual(U.ofWords(5 * 60000, 45000), '5 min of 45 sec', 'and each unit named once they differ');
  assert.strictEqual(U.ofWords(3600000, 45000), '1 hr of 45 sec');
});

/* ---------- the built app ---------- */
rule('Home draws one thing big, and its button opens the run without answering anything', async () => {
  const app = await casey(); app.click('nav', 'home'); await app.tick();
  const h = app.html(); assert.strictEqual((h.match(/class="big1 /g) || []).length, 1);
  const id = /<button class="btn go" id="next-go" data-act="open-run" data-id="([^"]+)"/.exec(h)[1], file = 'runs/' + id + '/run.json', was = app.fs.files[file].t;
  app.click('open-run', id); await app.tick(60);
  assert.ok(/class="[^"]*rw-card/.test(app.html()), 'the run'); assert.strictEqual(app.fs.files[file].t, was, 'nothing written');
});
rule('A run\'s row says in hidden words what its dots and shape say', async () => {
  const app = await casey(); app.click('nav', 'runs'); await app.tick();
  const rows = app.html().split('<button class="rl').slice(1).filter(x => /open-run/.test(x));
  assert.ok(rows.length >= 8);
  rows.forEach(x => { assert.ok(/<span class="sr">\. [\s\S]*\d+ of \d+ steps\. Started [\s\S]*checks off its steps\.<\/span>/.test(x)); assert.ok(!/class="ln"(?! aria-hidden)/.test(x)); });
});
rule('A week counts a run that ended by how it ended, even when the time it ended can\'t be read', () => {
  const { r, map } = release(); R.end(r, map, 'Cancelled', '', 'person-casey', LATER);
  const raw = JSON.parse(JSON.stringify(r)); raw.ended.at = 'not a time'; const back = R.sanitize(raw); assert.ok(back && !back.ended, 'its end was dropped on load');
  /* A run from an earlier week, so there is a chart to draw: with only this week's, it is one line. */
  const before = Object.assign(release().r, { created: new Date(Date.parse(back.created) - 14 * 864e5).toISOString() });
  const ctx = { state: { me: 'person-casey', view: 'runs', runsTab: 'runs' }, now: () => Date.parse(LATER), data: { people, runs: [back, before], legacy: [] } };
  const h = PF.views.weeksPanel(ctx); assert.ok(/aria-label="This week: 1 stopped or canceled"/.test(h), h.slice(-900));
});
rule('Choosing a week lists the runs started in it', async () => {
  const app = await casey(); app.click('nav', 'runs'); await app.tick();
  const m = /<button data-act="runs-week" data-id="(\d{4}-\d\d-\d\d)\/(\d{4}-\d\d-\d\d)" aria-label="This week: ([^"]+)"><b>(\d+)</.exec(app.html()); assert.ok(m, 'this week has runs');
  app.click('runs-week', m[1] + '/' + m[2]); await app.tick();
  const h = app.html(), day = d => U.dayOf(d, Date.now());
  assert.ok(h.includes('Started from ' + day(m[1])) && h.includes('Started through ' + day(m[2])), 'the week\'s days, in words');
  assert.ok(!h.includes('Started from ' + m[1]), 'never the folder\'s date form');
  assert.ok(new RegExp('Matching runs[\\s\\S]{0,60}?' + m[4] + '<').test(h), 'as many as the week said');
});
rule('A checklist\'s phases show the same off-script runs How runs go counts, in words too', async () => {
  const app = await casey(); app.click('open-process', 'release'); await app.tick(); const h = app.html();
  const at = h.indexOf('id="cl-st-pods"'), li = h.slice(at, h.indexOf('</li>', at));
  const n = +/(\d+) of \d+ runs went off-script here/.exec(li)[1];
  assert.strictEqual((li.match(/<i><\/i>/g) || []).length, Math.min(5, n));
  assert.ok(/A run that went off-script here \(v1\)/.test(h), 'the numbers are v1\'s, and the key says so beside v2');
  app.click('ptab', 'insights'); await app.tick(); app.set('ins-folder', /<option value="(v1-[^"]+)"/.exec(app.html())[1]); await app.tick();
  assert.ok(new RegExp('Any off-script[\\s\\S]{0,400}?' + n + ' of ').test(app.html().slice(app.html().indexOf('id="ins-pods"'))));
});
rule('Nothing from a checklist or a person reaches the new parts unescaped', async () => {
  const app = await casey(), dir = app.files('publications/').filter(f => /release\/v2/.test(f)).length; assert.ok(dir);
  const V = PF.views, K = PF.vk, { r } = release(); r.title = '<img src=x onerror=1>'; r._notes = []; r._conflicts = [];
  const ctx = { state: { me: 'person-casey' }, now: () => Date.parse(LATER), data: { people, runs: [r] }, peopleById: { 'person-casey': { id: 'person-casey', name: '<b>C</b>', initials: '<i>' } }, processTitle: () => '<u>P</u>' };
  const h = K.runRow(ctx, r) + V.howLong(ctx, { id: 'release' }, [r]);
  assert.ok(!/<img|<u>|<b>C<|>\s*<i>\s*</.test(h), h.slice(0, 400));
});
rule('Who took part in a run: its recorder, its role holders, and whoever answered a step or decided a gate, each once', () => {
  const r = { recorder: { person: 'person-casey' }, roles: { lead: 'person-casey', qa: 'person-morgan', spare: '' }, steps: { a: { by: 'person-avery' }, b: { by: 'person-morgan' }, c: {} }, gates: { g: { by: 'person-blake' } } };
  assert.deepStrictEqual(JSON.parse(JSON.stringify(PF.run.involved(r))), ['person-casey', 'person-morgan', 'person-avery', 'person-blake']);
});

run();
