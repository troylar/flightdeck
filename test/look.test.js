// 4.3, docs/design.md section 46: the look the three tools share. The top block opens every page and its notices come under it;
// Ask your assistant copies the question with where to look; the switcher draws only addresses a browser can open safely.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadViews, rule, run, sampleDone } = require('./harness');
const { boot } = require('./app-harness');
const PF = loadViews(), V = PF.views;
const page = fs.readFileSync(process.env.APP_HTML || path.join(__dirname, '..', 'dist', 'flightdeck.html'), 'utf8');

rule('Every page opens on its title, one h1, under the gold bar, and a page\'s notices come under it', async () => {
  const app = boot(); await app.tick(60);
  app.choose('person-casey'); await app.tick();
  for (const [act, id] of [['nav', 'home'], ['nav', 'runs'], ['nav', 'processes'], ['nav', 'settings'], ['nav', 'followups'], ['nav', 'skills'], ['nav', 'types'], ['open-process', 'release'], ['plan-run', 'release']]) {
    app.click(act, id); await app.tick();
    const h = app.html(), at = h.search(/<div class="slab(?: quiet sr)?">|<header class="hd phd"/);
    assert.strictEqual(at, 0, id + ' opens on its title: ' + h.slice(0, 120));
    assert.strictEqual((h.match(/<h1\b/g) || []).length, 1, id + ': one h1');
    const note = h.indexOf('class="notice'); assert.ok(note < 0 || note > h.indexOf('<h1'), id + ': notices come after the headline');
  }
});

rule('Home\'s headline counts what needs you, and a page that is its own place doesn\'t say its name twice', async () => {
  const app = boot(); await app.tick(60);
  app.choose('person-casey'); await app.tick(); app.click('nav', 'home'); await app.tick();
  const h = app.html(), n = +(/<h1[^>]*>(\d+) things? needs? you<\/h1>/.exec(h) || [])[1];
  assert.ok(n > 0 && /<section class="big1 run"/.test(h) && new RegExp('>' + (n - 1) + ' more needs? you<').test(h), 'counted: one drawn big, and the rest beside it');
  app.click('nav', 'runs'); await app.tick();
  assert.ok(/<div class="eyebrow">Runs<\/div><h1[^>]*>(\d+ runs? going|Nothing is running)<\/h1>/.test(app.html()));
});

rule('Ask your assistant copies the question, the team folder and the open run or checklist by name and key', () => {
  const state = { view: 'home', fs: { kind: 'folder', name: 'Team checklists' }, processId: 'release' }, r = { process: 'release', id: 'abcd1234', title: 'Release 7' };
  const ctx = { state, run: () => r, procOf: () => ({ id: 'release', title: 'Production release' }) };
  const home = V.askText(ctx, '  What is left?  ');
  assert.ok(home.indexOf('What is left?\n\n') === 0 && home.includes('our team folder "Team checklists"') && home.includes('AGENTS.md') && !home.includes('Release 7'), home);
  state.view = 'run'; assert.ok(V.askText(ctx, 'q').includes('the run "Release 7" (release/abcd1234)'), V.askText(ctx, 'q'));
  state.view = 'process'; assert.ok(V.askText(ctx, 'q').includes('the checklist "Production release" (release)'));
  state.fs = { kind: 'examples', name: 'Examples' }; assert.ok(!V.askText(ctx, 'q').includes('Examples'), 'the examples aren\'t a team folder');
  assert.ok(/<form id="ask"[^>]* hidden><label for="ask-q">Ask your assistant<\/label><input id="ask-q"/.test(page), 'in the page, labeled, and hidden until the app shows it');
});

rule('The switcher: only web and file addresses are drawn, escaped, and there is none until a tool is linked', async () => {
  ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x', 'example.com', 'https://a b', 'https://a"onclick=x', 'https://a<b', '', null, 'https://' + 'a'.repeat(500)].forEach(x => assert.strictEqual(V.linkOf(x), '', String(x)));
  [['https://example.com/s?a=1', 'https://example.com/s?a=1'], ['http://127.0.0.1:8765/now', 'http://127.0.0.1:8765/now'], ['C:\\Team Files\\sightline.html', 'file:///C:/Team%20Files/sightline.html'], ['/Users/x/a#b.html', 'file:///Users/x/a%23b.html']].forEach(([a, b]) => assert.strictEqual(V.linkOf(a), b));
  const none = boot(); await none.tick(60);
  assert.ok(!/class="tools"/.test(none.top()), 'none linked');
  const app = boot({ localStore: { 'preflight:links': JSON.stringify({ sightline: 'https://example.com/?a=1&b=2', dailies: 'javascript:alert(1)', other: 'https://example.com' }) } }); await app.tick(60);
  assert.ok(/<a class="tool" data-tool="sightline" href="https:\/\/example\.com\/\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer"/.test(app.top()), app.top().slice(-600));
  assert.ok(!/javascript:|data-tool="dailies"/.test(app.top()), 'an address kept some other way is checked again');
});

rule('An address that\'s refused says why under its own field, tied to it for a screen reader, and the other field stays clear', async () => {
  const app = boot(); await app.tick(60);
  app.click('nav', 'settings'); await app.tick();
  const field = t => (new RegExp('<input id="link-' + t + '"[^>]*>').exec(app.html()) || [''])[0];
  assert.ok(field('sightline') && !/aria-invalid/.test(field('sightline') + field('dailies')), 'nothing is wrong yet');
  app.input('link-sightline', 'https://example.com'); app.input('link-dailies', 'example.com'); app.submit('links-form'); await app.tick();
  assert.ok(/aria-invalid="true" aria-describedby="ferr-link-dailies"/.test(field('dailies')), field('dailies'));
  assert.ok(!/aria-invalid/.test(field('sightline')), field('sightline'));
  assert.ok(/<p class="ferr" id="ferr-link-dailies" role="alert">Use a web address/.test(app.html()), 'the reason is there to read');
  app.input('link-dailies', 'https://example.com/now'); app.submit('links-form'); await app.tick();
  assert.ok(!/aria-invalid|ferr-link/.test(field('sightline') + field('dailies')), 'and gone once it saves');
});

rule('What the Ask bar says after Copy sits beside the button on a wide screen, inside the height the panes keep free', () => {
  assert.ok(/@media \(min-width: 801px\) \{ #asked \{ flex: 0 1 \d+px;/.test(page), 'it never takes a row of its own there');
  assert.ok(/html\.asks \{ --ask-h: 65px;/.test(page), 'the height kept free');
});

/* ---------- 4.6, docs/design.md section 49: gold, one meaning for each color, numbered phases, the end of a run ---------- */

async function casey() { const app = boot(); await app.tick(60); app.choose('person-casey'); await app.tick(); return app; }
/* Casey's own check-in run, just started, and its file. */
async function checkIn(app) {
  app.click('start', 'check-in'); await app.tick(80);
  app.set('run-title', 'Look'); app.click('just-me'); await app.tick();
  app.chooseApprovers().submitForm('start-form'); await app.tick(180);
  return Object.keys(app.fs.files).filter(p => /^runs\/check-in\/[^/]+\/run\.json$/.test(p)).find(p => JSON.parse(app.fs.files[p].t).title === 'Look');
}
/* The team's copy changed, as another window would change it, and read again. */
async function edit(app, file, change) {
  const r = JSON.parse(app.fs.files[file].t); change(r, PF.run.mapOf(r));
  await app.fs.write(file, JSON.stringify(r)); app.focus(); await app.tick(120);
}
const answer = (r, map, phases) => { const done = sampleDone(PF), now = new Date().toISOString(); map.phases.slice(0, phases).forEach(p => p.steps.forEach(s => done(r, map, s.id, 'person-casey', now))); };
const passAll = (r, map) => { const done = sampleDone(PF), now = new Date().toISOString(); map.phases.forEach((p, i) => { p.steps.forEach(s => done(r, map, s.id, 'person-casey', now)); PF.run.pass(r, map, i, 'person-casey', now); }); };
/* The gold parts on a screen: Home's lead, a run's card, Finish. */
const gold = h => (h.match(/class="rw-card gold"|class="fin-part gold"|<section class="big1 (?!idle)/g) || []).length;

rule('Gold is only on the thing to do now: Home\'s lead, the run\'s step, a ready gate and Finish, one on a page', async () => {
  const app = await casey();
  app.click('nav', 'home'); await app.tick(); assert.strictEqual(gold(app.html()), 1, 'Home\'s lead');
  const file = await checkIn(app), map = PF.run.mapOf(JSON.parse(app.fs.files[file].t)), first = map.phases[0];
  assert.strictEqual(gold(app.html()), 1, 'the step to do now');
  app.click('select', first.steps[1].id); await app.tick(); assert.strictEqual(gold(app.html()), 0, 'a later step is only being looked at');
  await edit(app, file, (r, m) => answer(r, m, 1));
  app.click('goto', 'gate-' + first.gate.id); await app.tick();
  assert.ok(/data-act="(pass|pick)"/.test(app.html()) && gold(app.html()) === 1, 'a ready gate');
  await edit(app, file, passAll);
  assert.strictEqual(gold(app.html()), 0, 'a gate already passed');
  app.click('finish'); await app.tick(); assert.strictEqual(gold(app.html()), 1, 'Finish');
  app.click('end', 'Completed'); await app.tick(200);
  assert.ok(/Ended: Completed/.test(app.html()), 'set-up: the receipt');
  assert.strictEqual(gold(app.html()), 0, 'a receipt has nothing to do');
});

rule('A run this window can\'t check off, and a blocked step, get no gold card', async () => {
  const app = await casey();
  const other = Object.keys(app.fs.files).filter(p => /^runs\/incident\/[^/]+\/run\.json$/.test(p)).find(p => !JSON.parse(app.fs.files[p].t).ended);
  app.click('open-run', other.split('/').slice(1, 3).join('/')); await app.tick(80);
  assert.ok(/class="rw-card/.test(app.html()), 'set-up: the run\'s card');
  assert.strictEqual(gold(app.html()), 0, 'someone else records it');
  const file = await checkIn(app), step = PF.run.mapOf(JSON.parse(app.fs.files[file].t)).phases[0].steps[0].id;
  app.click('pick', step, { kind: 'block' }); await app.tick(); app.click('block', step, { reason: 'waiting' }); await app.tick(120);
  assert.ok(/Blocked/.test(app.html()), 'set-up: blocked');
  assert.strictEqual(gold(app.html()), 0, 'nothing to check off while it\'s blocked');
});

rule('Finish is one part with the run\'s dots, time and people and one main button; the other endings are under Something else', async () => {
  const app = await casey(), file = await checkIn(app);
  app.click('finish'); await app.tick();
  let h = app.html();
  assert.ok(/<h2 id="fin-h">Not finished yet\.<\/h2>/.test(h) && !/class="btn go" data-act="end"/.test(h) && !/class="fin-else"/.test(h), 'before the gates: no main button, the ways to stop are on show');
  await edit(app, file, passAll);
  h = app.html();
  const part = h.slice(h.indexOf('<section class="fin-part'), h.indexOf('</section>', h.indexOf('<section class="fin-part')));
  assert.ok(/class="ln"/.test(part) && /7 of 7 steps done/.test(part) && /<li>Took [^<]+<\/li>/.test(part) && /class="fin-who">.*?Casey Nguyen/.test(part), part);
  assert.strictEqual((part.match(/class="btn go"/g) || []).length, 1, 'one main button');
  const under = /<details class="fin-else"[^>]*><summary>Something else<\/summary>([\s\S]*?)<\/details>/.exec(part)[1];
  assert.deepStrictEqual([...under.matchAll(/data-id="([^"]+)"/g)].map(m => m[1]), ['Stopped early', 'Cancelled']);
  app.click('end', 'Completed'); await app.tick(200);
  h = app.html();
  assert.ok(/<section class="fin-part"[\s\S]*?<h2 id="rc-h">Ended: Completed<\/h2>[\s\S]*?class="ln"[\s\S]*?class="fin-who"/.test(h), 'the receipt leads with how it ended, its dots and its people');
});

rule('Home shows the run you just finished for a day, to the people who were on it', async () => {
  const app = await casey(), file = await checkIn(app);
  const home = async () => { app.click('nav', 'home'); await app.tick(60); const h = app.html(), at = h.indexOf('<section class="just"'); return at < 0 ? '' : h.slice(at, h.indexOf('</section>', at)); };
  assert.strictEqual(await home(), '', 'still going');
  await edit(app, file, (r, m) => { passAll(r, m); PF.run.end(r, m, 'Completed', 'person-casey', 'Casey Nguyen', new Date().toISOString()); r.rev++; });
  assert.ok(/Just finished/.test(await home()) && /Look/.test(await home()), 'just finished');
  app.choose('person-morgan'); await app.tick(); assert.strictEqual(await home(), '', 'not someone who had no part in it');
  app.choose('person-casey'); await app.tick();
  await edit(app, file, r => { r.ended.at = new Date(Date.now() - 25 * 3600000).toISOString(); r.rev++; });
  assert.strictEqual(await home(), '', 'gone after a day');
});

rule('Phases are numbered, on terracotta, rust, olive and then again, on a checklist and in a run', async () => {
  const bands = Array.from({ length: 12 }, (x, i) => PF.vk.phaseBand(i) + ' ' + PF.vk.phaseNum(i).replace(/<span class="sr">|<\/span>/g, '').replace('<span class="ph-n">', ''));
  assert.deepStrictEqual(bands.slice(0, 4), ['ph-band ph-b0 Phase 1', 'ph-band ph-b1 Phase 2', 'ph-band ph-b2 Phase 3', 'ph-band ph-b0 Phase 4']);
  assert.strictEqual(bands[11], 'ph-band ph-b2 Phase 12');
  const app = await casey(), seen = h => [...h.matchAll(/class="(?:placard|rw-line)? ?ph-band ph-b(\d)"[^>]*>(?:<span class="ph-n">)<span class="sr">Phase <\/span>(\d+)</g)].map(m => m[1] + ':' + m[2]);
  app.click('open-process', 'release'); await app.tick();
  assert.deepStrictEqual(seen(app.html()), ['0:1', '1:2', '2:3'], 'the checklist');
  await checkIn(app);
  assert.deepStrictEqual(seen(app.html()), ['0:1', '1:2'], 'a run\'s list');
});

rule('One meaning for each color: rust is a phase\'s band, never the step to do now, a person or an off-script mark', async () => {
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  const rust = [...css.matchAll(/([^{}]*)\{([^{}]*var\(--dailies\)[^{}]*)\}/g)].map(m => m[1].trim()).filter(sel => !/^:root/.test(sel));
  /* The stripes under the top bar and a work screen's head, the switcher's square for Dailies, and a second phase. */
  rust.forEach(sel => assert.ok(/^(a\.tool\[data-tool="dailies"\]|\.ph-b1|(main > )?\.hd:not\(\.phd\)|\.top)$/.test(sel), 'rust on ' + sel));
  assert.ok(/\.ln i\.now \{[^}]*border: 4px solid var\(--ink\)/.test(css), 'the step to do now: gold with an ink edge');
  assert.ok(/#ask button \{[^}]*background: transparent/.test(css), 'Copy is outlined');
  const app = await casey(); await checkIn(app);
  assert.ok(/class="avatar(?: lg)?"/.test(app.html()) && !/class="avatar av/.test(app.html()), 'plain initials');
});

rule('On a phone a page head\'s actions wrap, so a receipt\'s Copy for Jira never runs off the left edge', () => {
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(/\.hd-acts \{ flex: 0 1 auto; min-width: 0; flex-wrap: wrap;/.test(css), 'the actions can take a second line');
  assert.ok(/\.receipt h4 \{[^}]*flex-wrap: wrap; align-items: flex-start;/.test(css), 'a gate\'s pill keeps its own shape beside a long phase title');
});

rule('A run\'s phase bands are its dividers: no line is drawn above or below a phase', () => {
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  const lines = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter(m => /(^|,)\s*\.rw \.phase(\[data-cur\])?\s*(,|$)/.test(m[1].trim())).filter(m => /border-(top|bottom)\s*:/.test(m[2])).map(m => m[1].trim());
  assert.deepStrictEqual(lines, []);
});

run();
