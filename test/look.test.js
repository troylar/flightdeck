// 4.3, docs/design.md section 46: the look the three tools share. The top block opens every page and its notices come under it;
// Ask your assistant copies the question with where to look; the switcher draws only addresses a browser can open safely.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadViews, rule, run } = require('./harness');
const { boot } = require('./app-harness');
const PF = loadViews(), V = PF.views;
const page = fs.readFileSync(path.join(__dirname, '..', 'dist', 'flightdeck.html'), 'utf8');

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

run();
