// Lightness: the examples can be finished, folded lists stay reachable, and each screen keeps to a budget of visible content.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const { load, example, exactOf, exampleSetup, rule, run, completeRun } = require('./harness');
const { boot } = require('./app-harness');
const PF = load(), R = PF.run, P = PF.publish, M = PF.map;
const EX = exampleSetup(PF), people = JSON.parse(example('people.json'));
const NOW = '2026-10-21T15:00:00.000Z';
const MAPS = fs.readdirSync(path.join(__dirname, '..', 'example-folder', 'maps', 'drafts')).filter(f => /\.md$/.test(f)).map(f => f.replace(/\.md$/, ''));

/* ---------- Every example checklist can be completed the normal way ---------- */
function pub(id) {
  const b = P.build(example('maps/drafts/' + id + '.md'), { people, ...EX, by: 'person-avery', changes: 'First version', existing: [], now: NOW, rand: 'abcd1234' });
  assert.ok(!b.blockers, id + ': ' + (b.blockers || []).join(' | '));
  const v = P.verify(b.folder, b.files, exactOf(PF, b.files));
  assert.ok(v.ok, v.why);
  return v;
}
/* Done with sample values for what each step asks for; a step that runs another process through a real child run, played
   to completion the same way; every gate passed; ended as Completed. */
function complete(id, details, parent, trail) {
  const v = pub(id), meta = v.map.meta, roles = {};
  const full = {}; meta.context.forEach(k => { full[k] = (details || {})[k] || 'sample-' + k; });
  meta.roles.forEach(ro => { roles[ro] = 'person-casey'; });
  /* A run/3 version pins each linked checklist when the run starts (PF.pins), so its children are published first. */
  const procs = {}, procOf = (p) => procs[p] || null;
  M.steps(v.map).forEach(x => { if (x.step.type === 'run.process') { const f = x.step.fields.process; if (!procs[f]) { const i = P.index([pub(f)]); procs[f] = { latest: i.latest, all: i.all, clashes: i.clashes, broken: [] }; } } });
  const two = v.info.format !== 'preflight-publication/2', pins = two ? undefined : PF.pins.atStart(v.map, v.info.payload ? v.info.payload.pins : null, procOf);
  /* A detail a linked run returns (sets: <detail>=result) isn't given at the start. */
  M.steps(v.map).forEach(x => M.setsOf(x.step.fields.sets).forEach(e => { if (e.from === 'result') delete full[e.name]; }));
  const r = R.create(v, { title: meta.title, details: full, roles, by: 'person-casey', session: 's1', now: NOW, workflows: EX.workflows, parent, pins }), map = R.mapOf(r);
  map.phases.forEach((ph, pi) => {
    ph.steps.forEach(s => {
      const where = trail + ' › ' + s.id;
      if (R.stepNeeded(r, map, s.id)) return;
      if (s.type === 'run.process') {
        const f = R.fieldsOf(r, s), cv = pub(f.process), inputs = R.childDetails(r, s, cv.map.meta.context);
        const child = complete(f.process, inputs, { process: id, id: r.id, step: s.id, inputs }, where);
        R.linkChild(r, map, s.id, { process: child.process, id: child.id, inputs, folder: cv.info.folder, format: child.format, pin: r.pins && r.pins.children ? r.pins.children[s.id] : undefined }, 'person-casey', NOW, { run: child, procOf });
        assert.strictEqual(R.settleChild(r, map, s.id, child, 'person-casey', NOW, procOf), 'done', where + ': settled by its child run');
        return;
      }
      const values = {};
      R.evidenceFor(r, s).list.forEach(d => { if (d.required) values[d.name] = d.kind === 'url' ? 'https://example.com/' + d.name : d.kind === 'choice' ? d.options[0] : 'sample ' + d.name; });
      try { R.done(r, map, s.id, 'person-casey', NOW, values); } catch (e) { assert.fail(where + ': ' + e.message); }
    });
    if (R.gateStatus(r, map, pi) !== 'skipped') R.pass(r, map, pi, 'person-casey', NOW);
  });
  R.end(r, map, 'Completed', 'person-casey', 'Casey Nguyen', NOW);
  assert.strictEqual(r.state, 'completed', trail);
  return r;
}

rule('Every example checklist, child runs included, can be completed: Done with what each step asks for, and every gate passed', () => {
  assert.ok(MAPS.length >= 7 && MAPS.indexOf('jira-cleanup') >= 0, 'all the examples: ' + MAPS.join(', '));
  MAPS.forEach(id => complete(id, null, undefined, id));
});

rule('Weekly Jira cleanup: the stale-issues step names its issue type and a status the example workflow has, so Done asks only for the Resolution', () => {
  const v = pub('jira-cleanup'), r = R.create(v, { title: 'Cleanup', details: { board: 'WEB' }, roles: { owner: 'person-morgan' }, by: 'person-morgan', session: 's1', now: NOW, workflows: EX.workflows }), map = R.mapOf(r);
  map.phases[0].steps.forEach(s => R.done(r, map, s.id, 'person-morgan', NOW, R.evidenceFor(r, s).list.reduce((o, d) => Object.assign(o, d.required ? { [d.name]: d.options ? d.options[0] : 'x' } : {}), {})));
  R.pass(r, map, 0, 'person-morgan', NOW);
  const stale = map.phases[1].steps.filter(s => s.id === 'stale')[0];
  assert.ok(stale && stale.must, 'still a must-do step');
  const asks = R.evidenceFor(r, stale).list.filter(d => d.required);
  assert.deepStrictEqual(asks.map(d => d.label), ['Resolution'], 'one box');
  assert.ok(asks[0].options.indexOf('Won\'t Do') >= 0, 'with Won\'t Do to choose');
  assert.throws(() => R.done(r, map, 'stale', 'person-morgan', NOW, {}), /Resolution/, 'the Resolution is still required');
  R.done(r, map, 'stale', 'person-morgan', NOW, { [asks[0].name]: 'Won\'t Do' });
  assert.strictEqual(r.steps.stale.s, 'done');
});

/* ---------- Visible content, counted the way the lightness audit counted it in a browser ---------- */
/* The main area only. Not counted: the bodies of closed <details> (their summary is), screen-reader-only text, hidden and
   aria-hidden content, and options that aren't selected. The harness has no layout, so CSS-only hiding still counts. */
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
function visible(html) {
  const out = [], stack = [], re = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>|([^<]+)/g;
  let hidden = 0, m;
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  const pop = () => { const t = stack.pop(); if (t.hide) hidden--; if (t.summaryOf && !t.summaryOf.hide) { t.summaryOf.hide = true; hidden++; } return t; };
  while ((m = re.exec(html))) {
    if (m[5] != null) { if (!hidden) out.push({ text: m[5] }); continue; }
    const tag = m[2].toLowerCase(), attrs = m[3] || '';
    if (m[1]) { if (stack.some(t => t.tag === tag)) while (stack.length && pop().tag !== tag); continue; }
    const cls = (/\sclass="([^"]*)"/.exec(attrs) || [])[1] || '';
    const hide = /\shidden(?=[\s=]|$)/.test(attrs) || /\saria-hidden="true"/.test(attrs) || /(^|\s)sr(\s|$)/.test(cls) ||
      /^(script|style|template)$/.test(tag) || (tag === 'option' && !/\sselected/.test(attrs)) || (tag === 'input' && /\stype="hidden"/.test(attrs));
    if (!hidden && !hide) out.push({ tag, attrs, cls });
    if (VOID.test(tag) || m[4]) continue;
    /* A box counts; what is typed in it isn't content. */
    const t = { tag, hide: hide || tag === 'textarea' };
    if (t.hide) hidden++;
    const up = stack[stack.length - 1];
    if (tag === 'summary' && up && up.closed) t.summaryOf = up;
    if (tag === 'details' && !/\sopen(?=[\s=]|$)/.test(attrs)) t.closed = true;
    stack.push(t);
  }
  return out;
}
function measure(html) {
  const v = visible(html), els = v.filter(x => x.tag);
  const text = v.filter(x => x.text).map(x => x.text.replace(/&[#\w]+;/g, m => m === '&nbsp;' ? ' ' : 'x')).join(' ');
  return {
    words: (text.match(/\S+/g) || []).filter(w => /[A-Za-z0-9]/.test(w)).length,
    buttons: els.filter(x => x.tag === 'button' || /\srole="button"/.test(x.attrs)).length,
    inputs: els.filter(x => x.tag === 'input' || x.tag === 'select' || x.tag === 'textarea').length,
    chips: els.filter(x => x.cls.split(/\s+/).some(c => /^(badge|pill|tag|chip|chipbtn)$|-(chip|tag)$/.test(c))).length
  };
}
const shown = (html, re) => re.test(visible(html).map(x => x.text ? x.text : '<' + x.tag + x.attrs + '>').join(''));

rule('The visible-content counter skips closed details bodies, screen-reader text, hidden and aria-hidden content', () => {
  const html = '<p>One two</p><details><summary>Three</summary><p>four five</p><button>Six</button></details><details open><summary>Seven</summary><button>Eight</button></details>' +
    '<textarea>typed words</textarea><details><summary>x</summary><textarea></textarea></details><span class="sr">nine</span><div hidden><button>ten</button></div><span aria-hidden="true">eleven</span><span class="badge">Twelve</span><select><option selected>Thirteen</option><option>no</option></select>';
  assert.deepStrictEqual(measure(html), { words: 8, buttons: 1, inputs: 2, chips: 1 });
});

/* Today's numbers are the budgets; a slice that lightens a screen lowers its budget (SHOW=1 prints what each screen has now).
   target is where the lightness plan aims. */
/* Raised in 2.3.1 on purpose: a step tied to a run detail shows it in its text, ‹name› until it's set (six on the release
   checklist's process page and run), and the builder's Done became Review & publish (2 more words). */
/* Raised by 2 words and 2 buttons in 2.16 on purpose: the process page's view strip (Overview, Edit, Practice) replaces the
   owner panel's Edit and the header's How runs go. Also raised in 2.16: the run's header gains Finish the run (1 button, 3 words) and
   its rail and picker say This run's follow-ups; the skip link says Back to the step list (9 words in all); New checklist gains its
   way back, ‹ Checklists (1 word, 1 button); Home's plan rows read Review the plan (1 word). */
/* Raised in 4.0 on purpose: the run's checklist names its denominator (This checklist: X of Y, 4 words) and the current
   phase has Add something to do with its Add button (1 button) and the gate it comes before. */
/* Changed in 4.6 on purpose (docs/design.md section 49). Lowered: Checklists by half, and a checklist's page for its owner. Home
   lists the runs going, one line each, in place of a count: 2 words, 2 buttons and the step's Must do more. A checklist's page for
   everyone else gained How runs go's main numbers (how long, who has done each part, each phase's usual time), which were a
   second page: 60 words and 7 buttons more there, and one page fewer to open. A run gained one word, its step's time.
   Then each phase heading got its number (3 words on the release checklist and its run), and the end of a run shows what it
   was, its steps, time and people, above the ways to end it (15 words on Finish). */
const BUDGETS = {
  /* Raised by 25 words and 1 button for Split (GH-184): wider than a phone, Home lists the last three finished runs with when
     each ended, and All finished. */
  home: { words: 169, buttons: 16, chips: 2, target: { words: 120 } },
  /* Raised by 2 in 2.11 on purpose: the Find a checklist box's label. Raised in 4.1 on purpose: the example folder gains the
     Ship a service change family, four checklists in a new group (Engineering / Changes): 23 words, 4 buttons. */
  /* Raised in 4.3 on purpose: Recent, the four checklists run last, each with its last run and two buttons (61 words, 8 buttons). */
  /* Raised in 4.6 on purpose: Used lately leads with the three checklists run last, each saying in words when it was run and
     by whom (16 words). */
  processes: { words: 102, buttons: 27, chips: 2, target: { chips: 8 } },
  /* The harness also counts the CSS-hidden phone picker and skip links, so its run and process numbers sit above the browser's. */
  /* Every process page's words were raised by 2 in 4.6 on purpose: the key says what the ! mark means, Must do (F16). */
  'process page as a non-owner': { words: 345, buttons: 22, chips: 0, target: { words: 260, buttons: 16, chips: 12 } },
  /* Split, part 5: a run that needs you has Open the run beside the quiet all-runs link: one more button and word on the owner's pages. */
  'process page as its owner': { words: 364, buttons: 25, chips: 2, target: { words: 430 } },
  /* Lowered in 4.3: a run shows one step at a time (docs/design.md section 47). */
  /* Raised in 4.4 on purpose: the open step says each box is needed, where it goes and when to add the link, and who is checking
     off steps (11 words). */
  /* Raised by 13 words for Split (GH-184): the strip says how many steps are done and to go and about how long is left, and a
     step with no usual time says so. The current step is shown once, on its card. */
  'run, just started': { words: 192, buttons: 21, chips: 1, target: { words: 164, buttons: 21, chips: 1 } },
  /* Raised by 3 words and 1 button in 2.16 on purpose (one header): the Finish page gains More (1 button) and its tool row
     says who is recording (Recording as <name>). */
  /* Raised by 3 in 4.6 on purpose: the tool row says You're checking off steps as <name>, not Recording as (F15). */
  finish: { words: 64, buttons: 5, inputs: 0, target: { words: 70, inputs: 0 } },
  'new process': { words: 34, buttons: 7, inputs: 1, target: { inputs: 1 } },
  /* Raised by 3 on purpose: the builder banner now says the whole path (Save draft, then Done to publish). */
  /* Raised by 1 word and 1 button in 2.2: the editor's Practice button. */
  'builder, a step selected': { words: 282, buttons: 36, target: { words: 350, buttons: 36 } },
  'folder health': { words: 135, buttons: 6, target: { words: 110 } },
  /* The same screens for a checklist with conditions (2.1), Release with one on a step and one on a phase: each condition is
     one muted line, and the builder's is one closed "Only when…" until it's used. The release builder without them is the
     baseline: a step with a condition adds its open box and hint, and the outline's two condition lines. */
  /* Raised in 2.6.0 on purpose (entry boxes): each shown box says why under it, and the fields that wait sit behind
     "+ add" chips (9 for the fields every type accepts), so there are fewer open boxes and more words and buttons. */
  /* Raised in 2.7.0 on purpose (detail boxes): the step's text box can insert a run detail and says what tying one does,
     each detail box has Insert a detail (3 buttons), and a box that holds a ^detail shows it as a run will under it. */
  /* Raised in 2.8.0 on purpose (linked steps): a selected step says which details it uses (Uses ^a, ^b), so the builder
     shows what a step reads before a linked step is chosen to pass it on. */
  'builder, release, a step selected': { words: 645, buttons: 76, inputs: 10 },
  /* Raised in 3.0.0 on purpose (the library): a checklist's page has a folded Used by and similar, whose summary says how many
     links and look-alikes it holds, and the draft's design tips fold under one summary line. */
  'process page with conditions, its owner': { words: 353, buttons: 25, chips: 2 },
  'process page with conditions, a non-owner': { words: 334, buttons: 22, chips: 0 },
  /* Raised in 4.4 on purpose: the same words, and a run can't start without its environment, so the step that depends on it is listed
     with its two buttons. */
  'run with conditions, just started': { words: 192, buttons: 21, chips: 1 },
  'builder with conditions, a step selected': { words: 692, buttons: 76, inputs: 11 },
  'builder, a step without conditions selected': { words: 632, buttons: 76, inputs: 10 },
  /* A process with a staged version (2.1): staging lives in the closed All versions disclosure, so the page fits the process
     page budgets above for the owner and for everyone else. */
  'process page with a stage, its owner': { words: 364, buttons: 25, chips: 2 },
  'process page with a stage, a non-owner': { words: 345, buttons: 22, chips: 0 },
  /* A process with a test run on its stage (2.1 slice 5): the test run is one more labeled line in Recent runs and one more
     "you're recording" on Home, as any run being recorded is; its run page is the stage's checklist with its label. The
     budgets above are unchanged. */
  'run, a test run just started': { words: 162, buttons: 23, chips: 1 },
  'home with a test run': { words: 188, buttons: 17, chips: 2 },
  'process page with a test run, its owner': { words: 364, buttons: 25, chips: 2 },
  'process page with a test run, a non-owner': { words: 345, buttons: 22, chips: 0 },
  /* A version made the default from a stage whose test runs and sign-off count for it (2.1 slice 6): Ready for a skill says
     they were from while it was staged, in one clause. The budgets above are unchanged. */
  'process page made from a signed-off stage, its owner': { words: 408, buttons: 27, chips: 2 },
  'process page made from a signed-off stage, a non-owner': { words: 376, buttons: 23, chips: 0 }
};
/* One balanced element from index i: the tag at i through its matching close. */
const elAt = (h, i) => { const tag = /^<(\w+)/.exec(h.slice(i))[1], re = new RegExp('<(/?)' + tag + '\\b[^>]*>', 'g'); re.lastIndex = i; let d = 0, m; while ((m = re.exec(h))) { d += m[1] ? -1 : 1; if (!d) return h.slice(i, re.lastIndex); } return h.slice(i); };
async function screens() {
  const app = boot(), out = {}; await app.tick(60);
  const take = name => { out[name] = measure(app.html()); };
  app.choose('person-casey'); await app.tick();
  app.click('nav', 'home'); await app.tick(); take('home');
  app.click('nav', 'processes'); await app.tick(); take('processes');
  app.click('open-process', 'release'); await app.tick(); take('process page as its owner');
  app.choose('person-morgan'); await app.tick(); app.click('open-process', 'release'); await app.tick(); take('process page as a non-owner');
  app.choose('person-casey'); await app.tick();
  app.click('start', 'release'); await app.tick(); app.chooseApprovers().submitForm('start-form', {}); await app.tick(80); take('run, just started');
  app.click('pickup'); await app.tick(40); app.click('finish'); await app.tick(); take('finish');
  app.click('nav', 'settings'); await app.tick(); app.click('health'); await app.tick(200); take('folder health');
  app.click('nav', 'processes'); await app.tick(); app.click('new-process'); await app.tick(); take('new process');
  app.set('np-id', 'onboard'); app.set('np-title', 'Onboard a new hire'); app.submit('new-process-form'); await app.tick(150);
  app.click('ob-sel', 'first-step'); await app.tick(); take('builder, a step selected');
  await conditional(out);
  await withStage(out);
  await withTestRun(out);
  await withSigned(out);
  return out;
}
/* Release with a stage and one test run on it (2.1 slice 5): the test run is labeled where it's listed, and never counted. */
async function withTestRun(out) {
  const app = boot(); await app.tick(60);
  const take = name => { out[name] = measure(app.html()); };
  app.choose('person-casey'); await app.tick();
  const path = 'maps/drafts/release.md', md = app.fs.files[path].t;
  await app.fs.write(path, md.replace(/\n(## [^\n]*\n)/, '\n$1- [ ] {confirm} Tell the on-call channel {#tell-oncall}\n'));
  app.click('refresh'); await app.tick(80);
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick();
  app.set('change-note', 'Tell on-call first'); app.click('stage-draft', 'release'); await app.tick(200);
  const folder = JSON.parse(app.fs.files[app.files('staged/release/').filter(f => /publication\.json$/.test(f))[0]].t).folder;
  app.click('start-test', folder); await app.tick(); app.chooseApprovers().submitForm('start-form', {}); await app.tick(200);
  assert.ok(app.files('runs/release/').some(f => /run\.json$/.test(f) && JSON.parse(app.fs.files[f].t).test === true), 'set-up: a test run');
  take('run, a test run just started');
  await app.fs.write(path, md); app.click('refresh'); await app.tick(80);
  app.fire('toggle', { target: { dataset: { disc: 'vers:release' }, open: false } }); await app.tick();
  app.click('nav', 'home'); await app.tick(); take('home with a test run');
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick();
  take('process page with a test run, its owner');
  app.choose('person-morgan'); await app.tick(); app.click('open-process', 'release'); await app.tick(); take('process page with a test run, a non-owner');
}
/* Release staged without its linked-run step (a test run starts no linked runs), three clean test runs on the stage, its
   owner's sign-off, then made the default (2.1 slice 6). */
async function withSigned(out) {
  const app = boot(); await app.tick(60);
  const take = name => { out[name] = measure(app.html()); };
  app.choose('person-casey'); await app.tick();
  const path = 'maps/drafts/release.md', md = app.fs.files[path].t, plain = md.replace(/- \[ \] \{run\.process\}[^\n]*\n(  [^\n]*\n)*/, '');
  await app.fs.write(path, plain.replace(/\n(## [^\n]*\n)/, '\n$1- [ ] {confirm} Tell the on-call channel {#tell-oncall}\n'));
  app.click('refresh'); await app.tick(80);
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick();
  app.set('change-note', 'Tell on-call first'); app.click('stage-draft', 'release'); await app.tick(200);
  const folder = JSON.parse(app.fs.files[app.files('staged/release/').filter(f => /publication\.json$/.test(f))[0]].t).folder;
  const st = await app.PF.repo.readStage(app.fs, 'release', folder);
  for (let i = 1; i <= 3; i++) {
    const r = completeRun(app.PF, app.PF.run.create(st, { test: true, title: 'Try ' + i, id: 'run-try' + i, details: { ticket: 'T', commit: 'c', environment: 'p', tag: 'v1' }, roles: { 'release-lead': 'person-avery', qa: 'person-blake', backend: 'person-casey' }, by: 'person-avery', session: 'w', now: '2026-10-22T09:00:00.000Z', app: '2.1.0' }), '2026-10-22T09:00:00.000Z');
    await app.otherRepo().saveRun(app.fs, r, 'w');
  }
  app.click('refresh'); await app.tick(120);
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick();
  app.click('signoff-stage', folder); await app.tick(200);
  app.click('promote-stage', folder); await app.tick(300);
  await app.fs.write(path, md); app.click('refresh'); await app.tick(80);
  app.fire('toggle', { target: { dataset: { disc: 'vers:release' }, open: false } }); await app.tick();
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick();
  assert.ok(/while it was staged/.test(app.html()), 'set-up: counted for the version made from it');
  take('process page made from a signed-off stage, its owner');
  app.choose('person-morgan'); await app.tick(); app.click('open-process', 'release'); await app.tick(); take('process page made from a signed-off stage, a non-owner');
}
/* Release with its draft staged as a version only test runs use. */
async function withStage(out) {
  const app = boot(); await app.tick(60);
  const take = name => { out[name] = measure(app.html()); };
  app.choose('person-casey'); await app.tick();
  const path = 'maps/drafts/release.md', md = app.fs.files[path].t;
  await app.fs.write(path, md.replace(/\n(## [^\n]*\n)/, '\n$1- [ ] {confirm} Tell the on-call channel {#tell-oncall}\n'));
  app.click('refresh'); await app.tick(80);
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick();
  app.set('change-note', 'Tell on-call first'); app.click('stage-draft', 'release'); await app.tick(200);
  assert.ok(app.files('staged/release/').some(f => /publication\.json$/.test(f)), 'set-up: staged');
  await app.fs.write(path, md); app.click('refresh'); await app.tick(80);
  app.fire('toggle', { target: { dataset: { disc: 'vers:release' }, open: false } }); await app.tick();
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick();
  assert.ok(/data-act="promote-stage"/.test(app.html()) && !/<details data-disc="vers:release" open>/.test(app.html()), 'set-up: the stage is listed, folded');
  take('process page with a stage, its owner');
  app.choose('person-morgan'); await app.tick(); app.click('open-process', 'release'); await app.tick(); take('process page with a stage, a non-owner');
}
/* Release with a condition on a step and on a phase, published as its next version through the screens. */
async function conditional(out) {
  const app = boot(); await app.tick(60);
  const take = name => { out[name] = measure(app.html()); };
  app.choose('person-casey'); await app.tick();
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick(); app.click('ptab', 'edit'); await app.tick();
  app.click('ob-sel', 'flags'); await app.tick(); take('builder, release, a step selected');
  app.click('ob-done'); await app.tick();
  const path = 'maps/drafts/release.md', md = app.fs.files[path].t;
  const cond = md.replace(/(\n- \[[ !~]\] [^\n]*\{#flags\}\n)/, '$1  only when ^environment is set\n').replace(/(\n## Verify in production[^\n]*\n)/, '$1  only when ^tag is set\n');
  assert.ok(cond !== md && (cond.match(/only when/g) || []).length === 2, 'set-up: two conditions');
  await app.fs.write(path, cond);
  app.click('refresh'); await app.tick(80);
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick();
  app.set('change-note', 'Conditions'); app.click('publish', 'release'); await app.tick(200);
  assert.ok(app.files('publications/release/').some(f => /map\.md$/.test(f) && /only when/.test(app.fs.files[f].t)), 'set-up: published with its conditions');
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick();
  assert.ok(/class="pv-when"/.test(app.html()), 'set-up: the page shows them');
  take('process page with conditions, its owner');
  app.choose('person-morgan'); await app.tick(); app.click('open-process', 'release'); await app.tick(); take('process page with conditions, a non-owner');
  app.choose('person-casey'); await app.tick();
  app.click('start', 'release'); await app.tick(); app.chooseApprovers().submitForm('start-form', {}); await app.tick(80); take('run with conditions, just started');
  app.click('nav', 'processes'); await app.tick(); app.click('open-process', 'release'); await app.tick(); app.click('ptab', 'edit'); await app.tick();
  app.click('ob-sel', 'flags'); await app.tick();
  assert.ok(/<details class="ob-when" data-disc="ob-when:release:flags" open>/.test(app.html()), 'set-up: its condition is open');
  take('builder with conditions, a step selected');
  app.click('ob-sel', 'rollback'); await app.tick();
  assert.ok(/<details class="ob-when" data-disc="ob-when:release:rollback"><summary>/.test(app.html()), 'set-up: closed');
  take('builder, a step without conditions selected');
}
rule('Each screen keeps to its budget of visible words, buttons, boxes and chips', async () => {
  const got = await screens(), over = [];
  if (process.env.SHOW) console.log(JSON.stringify(got, null, 1));
  Object.keys(BUDGETS).forEach(name => {
    assert.ok(got[name], 'measured: ' + name);
    Object.keys(BUDGETS[name]).filter(k => k !== 'target').forEach(k => { if (got[name][k] > BUDGETS[name][k]) over.push(name + ' ' + k + ' ' + got[name][k] + ' > ' + BUDGETS[name][k]); });
  });
  assert.deepStrictEqual(over, [], 'over budget');
});

/* ---------- Practice (2.3): the run screen's practice header and each step row stay light ---------- */
rule('Practice: the header is at most 60 words and 12 controls; each step row at most 3 controls and 1 chip', async () => {
  for (const [pid, builder] of [['check-in', 'false'], ['release', 'true']]) {
    const app = boot({ localStore: { 'preflight:builder': builder } }); await app.tick(60);
    app.choose('person-casey'); await app.tick();
    app.click('open-process', pid); await app.tick(); app.click('ptab', 'edit'); await app.tick();
    app.click('pr-open'); await app.tick(60);
    const html = app.html(), i = html.indexOf('<header class="hd rw-head pr-head"'), k = html.indexOf('<div class="tr rw-strip pr-strip"'), j = k < 0 ? -1 : k + elAt(html, k).length;
    assert.ok(i >= 0 && j > i, pid + ': the practice header is drawn');
    const head = measure(html.slice(i, j));
    assert.ok(head.words <= 60, pid + ': header words ' + head.words);
    assert.ok(head.buttons + head.inputs <= 12, pid + ': header controls ' + (head.buttons + head.inputs));
    const rows = html.match(/<li class="step[\s\S]*?<\/li>/g) || [];
    assert.ok(rows.length > 3, pid + ': rows drawn');
    rows.forEach(r => { const m = measure(r); assert.ok(m.buttons + m.inputs <= 3 && m.chips <= 1, pid + ': a row has ' + JSON.stringify(m)); });
  }
});

/* ---------- Folder health: the passing checks fold into one line ---------- */
async function healthApp(conflict) {
  const app = boot(); await app.tick(60);
  app.choose('person-casey'); await app.tick();
  if (conflict) { const r = app.run(); await app.fs.write(r.path.replace('run.json', 'run.conflict-wx-1.json'), JSON.stringify(r.json)); }
  app.click('nav', 'settings'); await app.tick(); app.click('health'); await app.tick(200);
  return app;
}
rule('Folder health: the passing checks are one closed line with their count; Show opens the full list, and it stays open', async () => {
  const app = await healthApp(false), html = app.html();
  const m = /<details class="panel hz-sec" data-disc="hz-ok"><summary><h2 id="hz-ok">All clear<span class="dot">&nbsp;·&nbsp;<\/span>(\d+) checks passed<\/h2><\/summary><ul class="hz-clear">([\s\S]*?)<\/ul>/.exec(html);
  assert.ok(m, 'one closed line');
  const items = (m[2].match(/<li>/g) || []).length;
  assert.ok(items >= 10 && items === +m[1], 'the count is the list, and the list is all there: ' + items);
  assert.ok(!shown(html, /Nothing here was written by a newer Flightdeck/), 'folded');
  app.fire('toggle', { target: { dataset: { disc: 'hz-ok' }, open: true } }); app.click('health-again'); await app.tick(200);
  assert.ok(/<details class="panel hz-sec" data-disc="hz-ok" open>/.test(app.html()) && shown(app.html(), /Nothing here was written by a newer Flightdeck/), 'opened, and kept open across a redraw');
});

rule('Folder health: problems and things worth a look are never folded', async () => {
  const app = await healthApp(true), html = app.html();
  assert.ok(shown(html, /Needs action<span class="dot">&nbsp;·&nbsp;1/) && shown(html, /data-act="open-run"[^>]*>/) && shown(html, /Compare copies/), 'the problem and its button are on screen');
  assert.ok(/data-disc="hz-ok"><summary><h2 id="hz-ok">All clear<span class="dot">&nbsp;·&nbsp;<\/span>\d+ checks passed/.test(html), 'only the passing checks fold');
});

/* ---------- Builder: four parts, and the rest one click away ---------- */
async function builderApp() {
  const app = boot(); await app.tick(60);
  app.choose('person-casey'); await app.tick();
  app.click('open-process', 'release'); await app.tick(); app.click('ptab', 'edit'); await app.tick();
  return app;
}
const partsShown = html => [...visible(html.slice(html.indexOf('id="ob-plist'))).map(x => x.attrs || '').join(' ').matchAll(/data-act="ob-part" data-id="([^"]+)"/g)].map(m => m[1]);
rule('Builder parts: Phase, Gate, Step and Must-do, then All parts (N) holding every part', async () => {
  const app = await builderApp(), html = app.html();
  assert.deepStrictEqual(partsShown(html), ['phase', 'gate', 'step', 'must'], 'four parts on show');
  const all = [...html.slice(html.indexOf('id="ob-plist"'), html.indexOf('</aside>', html.indexOf('id="ob-plist"'))).matchAll(/data-act="ob-part" data-id="([^"]+)"/g)].map(m => m[1]);
  const n = (html.match(/All parts \((\d+)\)/) || [])[1];
  assert.ok(n && +n === new Set(all).size && all.indexOf('lanes') >= 0 && all.indexOf('process') >= 0 && all.indexOf('type:jenkins.job') >= 0 && all.indexOf('type:change.request') >= 0, 'every part is there: ' + n + ' / ' + all.length);
  assert.ok(/<details class="ob-all" data-disc="ob-all"><summary/.test(html), 'folded');
  app.fire('toggle', { target: { dataset: { disc: 'ob-all' }, open: true } }); app.click('ob-sel', 'flags'); await app.tick();
  assert.ok(partsShown(app.html()).length === +n, 'opened, and kept open across a redraw');
});

rule('Builder parts: a search shows every match, folded or not, and a folded part being placed shows itself', async () => {
  const app = await builderApp();
  app.input('ob-part-q', 'jenkins'); await app.tick();
  assert.ok(partsShown(app.html()).indexOf('type:jenkins.job') >= 0, 'found by search');
  app.input('ob-part-q', ''); await app.tick();
  app.click('ob-part', 'lanes'); await app.tick();
  assert.ok(partsShown(app.html()).indexOf('lanes') >= 0 && /data-id="lanes"[^>]*aria-pressed="true"/.test(app.html()), 'the part being placed is on show');
});

rule('Builder parts: the phone\'s Add a part sheet folds the same way', async () => {
  const app = await builderApp();
  app.click('ob-parts-open'); await app.tick();
  const o = app.overlay();
  assert.deepStrictEqual(partsShown(o), ['phase', 'gate', 'step', 'must']);
  assert.ok(/All parts \(\d+\)/.test(o));
});

/* ---------- New process: the ID pattern works in today's browsers ---------- */
rule('New process: the Process ID pattern compiles the way browsers compile pattern attributes (the v flag)', async () => {
  const app = boot(); await app.tick(60);
  app.choose('person-casey'); await app.tick();
  app.click('nav', 'processes'); await app.tick(); app.click('new-process'); await app.tick();
  const raw = (/id="np-id"[^>]*\spattern="([^"]*)"/.exec(app.html()) || /\spattern="([^"]*)"[^>]*id="np-id"/.exec(app.html()) || [])[1];
  assert.ok(raw, 'the box has a pattern');
  const pat = raw.replace(/&quot;/g, '"').replace(/&amp;/g, '&'), re = new RegExp('^(?:' + pat + ')$', 'v');
  ['release', 'code-review', 'a1'].forEach(s => assert.ok(re.test(s), s));
  ['-release', 'Release', 'code review', ''].forEach(s => assert.ok(!re.test(s), s));
});

run();
