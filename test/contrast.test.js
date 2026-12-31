// No label may be invisible: every screen's text is measured against what is painted behind it, light and dark, wide and
// phone, with the built page's own style sheet (contrast.js). A confirm button whose label matched its fill shipped once.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadViews, rule, run, sampleDone } = require('./harness');
const { boot } = require('./app-harness');
const { measurer, ratio, color } = require('./contrast');
const PF = loadViews(), R = PF.run;
const shell = fs.readFileSync(process.env.APP_HTML || path.join(__dirname, '..', 'dist', 'flightdeck.html'), 'utf8');
const measure = measurer(shell);

const VIEWS = [{ theme: 'light', width: 1366 }, { theme: 'dark', width: 1366 }, { theme: 'light', width: 390 }, { theme: 'dark', width: 390 }];

/* Every piece of faint text on the screen as the app has it now, in each view, said once. */
function faint(app, name) {
  const parts = { top: app.top(), app: app.html(), overlay: app.overlay(), bodyClass: app.bodyClasses().join(' ') }, seen = new Map();
  for (const view of VIEWS) for (const x of measure(parts, view)) {
    const key = [name, view.theme, x.on, x.color, x.behind].join(' ');
    if (!seen.has(key)) seen.set(key, `${name} (${view.theme}, ${view.width}px): "${x.text}" ${x.ratio} to 1, needs ${x.need}; ${x.color} on ${x.behind} ${x.on}`);
  }
  return [...seen.values()];
}
async function casey() { const app = boot(); await app.tick(60); app.choose('person-casey'); await app.tick(); return app; }
const runFile = (app, process, match) => Object.keys(app.fs.files).filter(p => new RegExp('^runs/' + process + '/[^/]+/run\\.json$').test(p)).find(p => !match || match(JSON.parse(app.fs.files[p].t)));
const keyOf = p => p.split('/').slice(1, 3).join('/');
/* The team's copy changed, as another window would change it, and read again. */
async function edit(app, file, change) {
  const r = JSON.parse(app.fs.files[file].t); change(r, R.mapOf(r));
  await app.fs.write(file, JSON.stringify(r)); app.focus(); await app.tick(120);
}

rule('The measure itself: a label the color of its button is found, and ink on cream passes', () => {
  assert.ok(ratio(color('#1A2E1A'), color('#F3EDE1')) > 12);
  const css = '<style>:root { --ink: #111111; --paper: #EEEEEE; } @media (prefers-color-scheme: dark) { :root { --ink: #EEEEEE; --paper: #111111; } } body { background: var(--paper); color: var(--ink); } .card .btn { color: var(--ink); } .card .stop { background: var(--ink); }</style><body><header id="top"></header><main id="app"></main><div id="overlay"></div><script></script>';
  const m = measurer(css), screen = { app: '<p>Read me</p><div class="card"><button class="btn stop">Yes</button></div>' };
  for (const theme of ['light', 'dark']) assert.deepStrictEqual(m(screen, { theme, width: 1366 }).map(x => [x.text, x.ratio]), [['Yes', 1]], theme);
  assert.throws(() => measurer(css.replace('.card .btn', '.card:nth-last-child(2) .btn'))(screen, { theme: 'light', width: 1366 }), /can't read the pseudo-class/);
});

rule('Every main screen\'s text can be read, light and dark, wide and phone', async () => {
  const app = await casey(), out = [];
  for (const page of ['home', 'runs', 'processes', 'followups', 'skills', 'types', 'settings', 'more']) { app.click('nav', page); await app.tick(); out.push(...faint(app, page)); }
  app.click('open-process', 'release'); await app.tick(); out.push(...faint(app, 'a checklist'));
  app.click('health'); await app.tick(200); out.push(...faint(app, 'folder health'));
  app.click('ev-range'); await app.tick(); out.push(...faint(app, 'export evidence')); app.click('close-overlay'); await app.tick();
  app.key('?'); await app.tick(); out.push(...faint(app, 'keyboard help')); app.click('close-overlay'); await app.tick();
  for (const id of ['release', 'incident', 'sprint-start']) {
    const file = runFile(app, id, r => !r.ended); app.click('open-run', keyOf(file)); await app.tick(80); out.push(...faint(app, 'the ' + id + ' run'));
  }
  app.click('open-run', keyOf(runFile(app, 'release', r => r.ended))); await app.tick(80); out.push(...faint(app, 'a finished run'));
  assert.deepStrictEqual(out, []);
});

rule('A run\'s confirm buttons, its Blocked mark, its ready gate and Finish can be read, light and dark', async () => {
  const app = await casey(), out = [];
  app.click('open-run', keyOf(runFile(app, 'incident', r => !r.ended))); await app.tick(80);
  app.click('pick', '', { kind: 'takeover' }); await app.tick();
  assert.ok(/data-act="takeover"/.test(app.html()), 'set-up: Yes, take over is asked');
  out.push(...faint(app, 'take over'));

  app.click('start', 'check-in'); await app.tick(80);
  app.set('run-title', 'Contrast'); app.click('just-me'); await app.tick();
  app.chooseApprovers().submitForm('start-form'); await app.tick(180);
  const file = runFile(app, 'check-in', r => r.title === 'Contrast'); assert.ok(file, 'set-up: the run started');
  const first = R.mapOf(JSON.parse(app.fs.files[file].t)).phases[0];
  out.push(...faint(app, 'a new run'));
  app.click('pick', first.steps[0].id, { kind: 'block' }); await app.tick();
  app.click('block', first.steps[0].id, { reason: 'waiting' }); await app.tick(120);
  assert.ok(/Blocked/.test(app.html()), 'set-up: the step is blocked');
  out.push(...faint(app, 'a blocked step'));

  await edit(app, file, (r, map) => { const done = sampleDone(PF); map.phases[0].steps.forEach(s => done(r, map, s.id, 'person-casey', new Date().toISOString())); });
  app.click('goto', 'gate-' + first.gate.id); await app.tick();
  assert.ok(/data-kind="fail"/.test(app.html()), 'set-up: the gate is ready');
  out.push(...faint(app, 'a ready gate'));
  app.click('pick', first.gate.id, { kind: 'fail' }); await app.tick();
  assert.ok(/data-act="fail"/.test(app.html()), 'set-up: Fail is asked');
  out.push(...faint(app, 'fail a gate'));
  app.click('unpick'); await app.tick();

  await edit(app, file, (r, map) => { const done = sampleDone(PF), now = new Date().toISOString(); map.phases.forEach((p, i) => { p.steps.forEach(s => done(r, map, s.id, 'person-casey', now)); R.pass(r, map, i, 'person-casey', now); }); });
  out.push(...faint(app, 'every step done'));
  app.click('finish'); await app.tick();
  assert.ok(/data-act="end"/.test(app.html()), 'set-up: Finish is open');
  out.push(...faint(app, 'Finish'));
  app.click('end', 'Completed'); await app.tick(200);
  assert.ok(/Ended: Completed/.test(app.html()), 'set-up: the receipt');
  out.push(...faint(app, 'the receipt just ended'));
  app.click('nav', 'home'); await app.tick(60);
  assert.ok(/id="just-h">Finished</.test(app.html()), 'set-up: Home lists the run just finished');
  out.push(...faint(app, 'home after finishing'));
  app.click('start', 'check-in'); await app.tick(80);
  app.set('run-title', 'Early'); app.click('just-me'); await app.tick();
  app.chooseApprovers().submitForm('start-form'); await app.tick(180);
  app.click('finish'); await app.tick();
  assert.ok(/Not finished yet/.test(app.html()), 'set-up: Finish before the gates');
  out.push(...faint(app, 'Finish early'));
  assert.deepStrictEqual(out, []);
});

rule('Words straight on a terracotta band are 20px bold or larger: ink reads there only in large type', async () => {
  const app = await casey(), small = [];
  let seen = 0;
  const look = name => {
    const parts = { top: app.top(), app: app.html(), overlay: app.overlay(), bodyClass: app.bodyClasses().join(' ') };
    for (const view of VIEWS) measure(parts, view, t => {
      if (t.behind !== '#c2734a') return;
      seen++;
      if (t.size < 20 || t.weight < 700) small.push(`${name} (${view.theme}, ${view.width}px): "${t.text}" ${t.size}px ${t.weight}`);
    });
  };
  app.click('open-process', 'release'); await app.tick(); look('a checklist');
  app.click('open-run', keyOf(runFile(app, 'release', r => !r.ended))); await app.tick(80); look('a run');
  assert.ok(seen > 0, 'set-up: a terracotta band is on screen');
  assert.deepStrictEqual(small, []);
});

rule('A conflict copy\'s Delete confirm and a practice run can be read, light and dark', async () => {
  const app = await casey(), out = [];
  const file = runFile(app, 'release', r => !r.ended), other = JSON.parse(app.fs.files[file].t);
  other.title = 'Saved on another computer';
  await app.fs.write(file.replace('run.json', 'run-OTHER.json'), JSON.stringify(other));
  app.click('open-run', keyOf(file)); await app.tick(80); app.focus(); await app.tick(120);
  app.click('delete-copy', 'run-OTHER.json'); await app.tick();
  assert.ok(/>Yes, delete it</.test(app.html()), 'set-up: Delete is asked');
  out.push(...faint(app, 'delete a copy'));

  const second = await casey();
  second.click('open-process', 'check-in'); await second.tick(); second.click('pv-practice', 'check-in'); await second.tick(80);
  assert.ok(/Edit step/.test(second.html()), 'set-up: practice is open');
  out.push(...faint(second, 'practice'));
  assert.deepStrictEqual(out, []);
});

rule('The welcome, the start forms, How runs go, Which checklist? and an open follow-up form can be read, light and dark', async () => {
  const out = [];
  for (const opts of [{ firstRun: true }, { firstRun: true, picker: {} }]) {
    const first = boot(opts); await first.tick(60);
    assert.ok(/class="su-choice gold"/.test(first.html()), 'set-up: the welcome');
    out.push(...faint(first, 'the welcome'));
  }
  const app = await casey();
  for (const act of ['start', 'plan-run']) { app.click(act, 'release'); await app.tick(60); out.push(...faint(app, act)); app.click('nav', 'home'); await app.tick(); }
  app.click('review-plan', /data-act="review-plan" data-id="([^"]+)"/.exec(app.html())[1]); await app.tick(60);
  assert.ok(/class="st-side"/.test(app.html()), 'set-up: review the plan');
  out.push(...faint(app, 'review plan'));
  app.click('open-process', 'release'); await app.tick(); app.click('ptab', 'insights'); await app.tick(60);
  out.push(...faint(app, 'how runs go'));
  app.click('nav', 'runs'); await app.tick(); app.click('runs-start'); await app.tick();
  assert.ok(/class="wc-row"/.test(app.overlay()), 'set-up: which checklist');
  out.push(...faint(app, 'which checklist')); app.click('close-overlay'); await app.tick();
  app.click('nav', 'followups'); await app.tick();
  app.click('fu-pick', /data-act="fu-pick" data-id="([^"]+)" data-status="wont"/.exec(app.html())[1], { status: 'wont' }); await app.tick();
  assert.ok(/class="fu-form"/.test(app.html()), 'set-up: the form');
  out.push(...faint(app, 'a follow-up form'));
  assert.deepStrictEqual(out, []);
});

rule('Search, an empty export, the editor, a step type, health, recovery and a blank detail can be read, light and dark', async () => {
  const out = [], app = await casey();
  app.click('nav', 'runs'); await app.tick(); assert.ok(/class="rl-grp"/.test(app.html()), 'set-up: grouped'); out.push(...faint(app, 'runs, grouped'));
  app.keyOn('k', { ctrlKey: true }); await app.tick(40);
  const q = app.el('sx-q'); q.tagName = 'INPUT'; q.type = 'search'; app.input('sx-q', 'release'); await app.tick(80);
  assert.ok(/class="stat /.test(app.overlay()), 'set-up: runs found'); out.push(...faint(app, 'search')); app.key('Escape'); await app.tick();
  app.click('health'); await app.tick(200); app.click('ev-range'); await app.tick();
  app.set('ev-proc', 'release').set('ev-from', '2000-01-01').set('ev-through', '2000-01-02'); app.click('ev-check'); await app.tick(300);
  assert.ok(/Change the days/.test(app.overlay()), 'set-up: nothing in those days'); out.push(...faint(app, 'an empty export')); app.click('close-overlay'); await app.tick();
  app.click('open-process', 'release'); await app.tick(); app.click('ptab', 'edit'); await app.tick(60); out.push(...faint(app, 'the editor'));
  app.click('ob-sel', 'flags'); await app.tick(); out.push(...faint(app, 'the editor, a step'));
  app.click('ob-sel-gate', 'prep'); await app.tick(); out.push(...faint(app, 'the editor, a gate')); app.click('ob-done'); await app.tick();
  app.click('nav', 'types'); await app.tick(); app.click('edit-type', 'change.request'); await app.tick(60); out.push(...faint(app, 'a step type'));
  app.click('connection'); await app.tick(120); out.push(...faint(app, 'connection'));
  app.click('recovery', ''); await app.tick(); out.push(...faint(app, 'what went wrong'));
  app.click('start', 'release'); await app.tick(80); app.set('run-title', 'No commit yet'); app.chooseApprovers().submitForm('start-form', {}); await app.tick(180);
  const file = runFile(app, 'release', r => r.title === 'No commit yet');
  await edit(app, file, r => { r.details.commit = ''; r.rev++; });
  const map = R.mapOf(JSON.parse(app.fs.files[file].t)), first = map.phases[0];
  app.click('select', first.steps.filter(s => s.binds.includes('commit'))[0].id); await app.tick();
  assert.ok(/id="rw-missing-details"/.test(app.html()), 'set-up: the step asks'); out.push(...faint(app, 'a step missing a detail'));
  await edit(app, file, (r, m) => { const done = sampleDone(PF); m.phases[0].steps.forEach(s => done(r, m, s.id, 'person-casey', new Date().toISOString())); r.rev++; });
  app.click('goto', 'gate-' + first.gate.id); await app.tick();
  assert.ok(/id="rw-gate-missing"/.test(app.html()), 'set-up: the gate says it'); out.push(...faint(app, 'a gate missing a detail'));
  /* A detail box's mirror paints only the marks behind the box; the words are the box's own, above it. */
  assert.deepStrictEqual(out.filter(x => !/ <(div class="dbx-mirror"|mark class="dbx-t[^"]*")>$/.test(x)), []);
});

run();
