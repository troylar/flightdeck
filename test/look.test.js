// 4.3, docs/design.md section 46: the look the three tools share. The top block opens every page and its notices come under it;
// Ask your assistant copies the question with where to look; the switcher draws only addresses a browser can open safely.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadViews, rule, run, sampleDone } = require('./harness');
const { boot } = require('./app-harness');
const PF = loadViews(), V = PF.views;
const page = fs.readFileSync(process.env.APP_HTML || path.join(__dirname, '..', 'dist', 'flightdeck.html'), 'utf8');

rule('Every page opens on its title, one h1, under the top bar, and a page\'s notices come under it', async () => {
  const app = boot(); await app.tick(60);
  app.choose('person-casey'); await app.tick();
  for (const [act, id] of [['nav', 'home'], ['nav', 'runs'], ['nav', 'processes'], ['nav', 'settings'], ['nav', 'followups'], ['nav', 'skills'], ['nav', 'types'], ['open-process', 'release'], ['plan-run', 'release']]) {
    app.click(act, id); await app.tick();
    const h = app.html().replace(/^<div class="split-(home|runs)">/, ''), at = h.search(/<div class="slab(?: quiet sr)?">|<header class="hd phd"/);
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

rule('Pages stop at one width, 1320px, and the top bar, the page, the Ask bar and the run screen share its edges', () => {
  const css = page.slice(page.indexOf('<style>'), page.indexOf('</style>'));
  assert.strictEqual(css.split('1320px').length - 1, 1, 'the width is written once');
  assert.ok(/--page-w: 1320px;/.test(css) && /--page-l: max\([^;]*var\(--page-w\)/.test(css) && /--page-r: max\([^;]*var\(--page-w\)/.test(css));
  assert.ok(/<header class="top wrap">/.test(page) && /<main class="wrap" id="app">/.test(page) && /\.wrap \{ padding-left: var\(--page-l\); padding-right: var\(--page-r\); \}/.test(css), 'the top bar and the page');
  assert.ok(/#ask \{[^}]*padding: 10px var\(--page-r\) [^;]*var\(--page-l\);/.test(css), 'the Ask bar');
  for (const sel of ['.fpe.rw > :is(.hd, .tr, .fpe-alerts, .fpe-panes):not(:empty)', '.cx-foot']) assert.ok(css.includes(sel + ' { padding-left: var(--page-l); padding-right: var(--page-r); }'), sel);
  assert.ok(!/(^|[\s,}])(main|\.top-in) \{[^}]*max-width/m.test(css), 'no second limit, and nothing that takes this one away');
  const stacked = '@media screen and (min-width: 801px) and (max-width: 1024px), screen and (min-width: 801px) and (max-height: 700px) { .rw .rw-list :is(.step, .rw-gl, .rw-line:not(.ph-band)) { max-width: 760px; } }';
  assert.ok(css.includes(stacked), 'a list under its step ends its rows early, on a narrow window and on a short one');
  assert.ok(/html:is\(\.fpe-on, \.tfe-on\) \{ --page-w: 100%; \}/.test(css), 'the editors have the whole window');
  /* No layout engine here, so this holds the two ways a page has got wider than the limit: another --page-w, and a
     margin that bleeds out to the window's edge. The widths themselves are measured in a browser. */
  assert.strictEqual((css.match(/--page-w:\s*[^;}]+/g) || []).length, 2, 'only the editors change the page width');
  assert.ok(!/margin[^;{}]*:[^;{}]*100vw/.test(css), 'no margin bleeds past the page width');
});

rule('Times and dates keep their own spacing: the font\'s tabular numbers open a gap around a colon and a comma', () => {
  assert.ok(!/tabular-nums|['"]tnum['"]/.test(page));
});

/* Just enough of WOFF2 to read which characters the font's tabular numbers swap for a wider form. */
function tabularSwaps(file) {
  const b = fs.readFileSync(file), known = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB'];
  let at = 48;
  const size = () => { let n = 0, x; do { x = b[at++]; n = n * 128 + (x & 127); } while (x & 128); return n; };
  const dir = [];
  for (let i = 0; i < b.readUInt16BE(12); i++) {
    const flags = b[at++], named = (flags & 63) === 63, tag = named ? b.toString('latin1', at, at += 4) : known[flags & 63] || '?';
    const length = size(), changed = tag === 'glyf' || tag === 'loca' ? flags >> 6 !== 3 : flags >> 6 !== 0;
    dir.push([tag, changed ? size() : length]);
  }
  const data = require('zlib').brotliDecompressSync(b.subarray(at, at + b.readUInt32BE(20))), tables = {};
  let from = 0;
  dir.forEach(([tag, length]) => { tables[tag] = data.subarray(from, from += length); });
  const u = (t, o) => t.readUInt16BE(o), chars = new Map(), cmap = tables.cmap;
  for (let i = 0; i < u(cmap, 2); i++) {
    const t = cmap.subarray(cmap.readUInt32BE(8 + i * 8));
    if (u(t, 0) !== 4) continue;
    const n = u(t, 6) / 2;
    for (let s = 0; s < n; s++) {
      const end = u(t, 14 + s * 2), start = u(t, 16 + n * 2 + s * 2), delta = u(t, 16 + n * 4 + s * 2), ro = 16 + n * 6 + s * 2, range = u(t, ro);
      for (let c = start; c <= end && c < 0xffff; c++) { const g = range ? (u(t, ro + range + (c - start) * 2) + delta) & 0xffff : (c + delta) & 0xffff; if (g) chars.set(g, String.fromCharCode(c)); }
    }
  }
  const gsub = tables.GSUB, features = gsub.subarray(u(gsub, 6)), lookups = gsub.subarray(u(gsub, 8)), swapped = new Set();
  const covered = t => { const out = []; if (u(t, 0) === 1) for (let i = 0; i < u(t, 2); i++) out.push(u(t, 4 + i * 2)); else for (let i = 0; i < u(t, 2); i++) for (let g = u(t, 4 + i * 6); g <= u(t, 6 + i * 6); g++) out.push(g); return out; };
  let found = 0;
  for (let i = 0; i < u(features, 0); i++) {
    if (features.toString('latin1', 2 + i * 6, 6 + i * 6) !== 'tnum') continue;
    const f = features.subarray(u(features, 6 + i * 6));
    for (let j = 0; j < u(f, 2); j++) {
      const l = lookups.subarray(u(lookups, 2 + u(f, 4 + j * 2) * 2));
      for (let k = 0; k < u(l, 4); k++) {
        let t = l.subarray(u(l, 6 + k * 2)), type = u(l, 0);
        if (type === 7) { type = u(t, 2); t = t.subarray(t.readUInt32BE(4)); }
        assert.strictEqual(type, 1, 'tabular numbers are single swaps');
        covered(t.subarray(u(t, 2))).forEach(g => { found++; swapped.add(chars.get(g)); });
      }
    }
  }
  assert.ok(found >= 10, 'the reader found the tabular digits');
  return swapped;
}
rule('The font\'s tabular numbers leave punctuation its own width, so a time never reads "10 : 25"', () => {
  const swapped = tabularSwaps(path.join(__dirname, '..', 'src', 'fonts', 'schibsted-grotesk.woff2'));
  assert.deepStrictEqual(['.', ',', ':', ';', '#', '%', '!', '?'].filter(c => swapped.has(c)), []);
  assert.ok(swapped.has('1'), 'digits still line up');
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
/* The gold parts on a screen: Home's lead, a run's card, Finish, the welcome's one choice. */
const gold = h => (h.match(/class="rw-card gold"|class="fin-part gold"|class="su-choice gold"|<section class="big1 (?!idle)/g) || []).length;
const styles = () => /<style>([\s\S]*?)<\/style>/.exec(page)[1].replace(/\/\*[\s\S]*?\*\//g, '');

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

rule('On a phone, Home shows the run you just finished for a day, to the people who were on it', async () => {
  const app = boot({ narrow: true }); await app.tick(60); app.choose('person-casey'); await app.tick();
  const file = await checkIn(app);
  const home = async () => { app.click('nav', 'home'); await app.tick(60); const h = app.html(), at = h.indexOf('<section class="just"'); return at < 0 ? '' : h.slice(at, h.indexOf('</section>', at)); };
  assert.strictEqual(await home(), '', 'still going');
  await edit(app, file, (r, m) => { passAll(r, m); PF.run.end(r, m, 'Completed', 'person-casey', 'Casey Nguyen', new Date().toISOString()); r.rev++; });
  assert.ok(/Just finished/.test(await home()) && /Look/.test(await home()), 'just finished');
  app.choose('person-morgan'); await app.tick(); assert.strictEqual(await home(), '', 'not someone who had no part in it');
  app.choose('person-casey'); await app.tick();
  await edit(app, file, r => { r.ended.at = new Date(Date.now() - 25 * 3600000).toISOString(); r.rev++; });
  assert.strictEqual(await home(), '', 'gone after a day');
});

rule('Wider than a phone, Home lists the last three finished runs, whatever the day, each with when it ended', async () => {
  const app = await casey(), file = await checkIn(app);
  await edit(app, file, (r, m) => { passAll(r, m); PF.run.end(r, m, 'Completed', 'person-casey', 'Casey Nguyen', new Date().toISOString()); r.ended.at = new Date(Date.now() + 60000).toISOString(); r.rev++; });
  app.click('nav', 'home'); await app.tick(60);
  const h = app.html(), at = h.indexOf('<section class="just"'), list = h.slice(at, h.indexOf('</section>', at));
  assert.ok(at >= 0 && /<h2 id="just-h">Finished<\/h2><button class="btn" data-act="nav" data-id="runs">All finished<\/button>/.test(list), 'a way to all of them');
  assert.strictEqual((list.match(/<li>/g) || []).length, 3, 'three at most');
  assert.ok(/<b title="Look">Look<\/b><span class="small">[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+, \d+:\d\d\s[AP]M<\/span>/.test(list), 'newest first, with when: ' + list.slice(0, 600));
});

rule('Wider than a phone, the done steps fold into one button that keeps focus as it shows and hides them', async () => {
  const app = await casey(), file = await checkIn(app);
  await edit(app, file, (r, m) => { answer(r, m, 1); PF.run.pass(r, m, 0, 'person-casey', new Date().toISOString()); r.rev++; });
  app.click('nav', 'home'); await app.tick(); app.click('open-run', 'check-in/' + file.split('/')[2]); await app.tick(80);
  const shut = () => /<section class="rw-past" aria-label="Done" hidden>/.test(app.html());
  assert.ok(shut() && /data-act="unfold" data-id="phases:past" aria-expanded="false" aria-label="Show the done steps">Show</.test(app.html()), 'folded at first');
  app.click('unfold', 'phases:past'); await app.tick();
  assert.ok(!shut(), 'shown');
  assert.ok(/data-act="fold"\]\[data-id="phases\\?:past"/.test(app.focused()), app.focused());
  app.click('fold', 'phases:past'); await app.tick();
  assert.ok(shut(), 'hidden again');
  assert.ok(/data-act="unfold"\]\[data-id="phases\\?:past"/.test(app.focused()), app.focused());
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

/* ---------- The pages after the first round: welcome, checklists, which, follow-ups, start, settings, how runs go ---------- */

rule('The welcome has one gold choice, the thing to do here, and the examples one draws a run from them', async () => {
  for (const [picker, gilded] of [[undefined, 'examples'], [{}, 'start']]) {
    const app = boot(picker ? { firstRun: true, picker } : { firstRun: true }); await app.tick(60);
    const h = app.html();
    assert.strictEqual(gold(h), 1, gilded);
    assert.strictEqual(/class="su-choice gold" data-act="setup-mode" data-id="([a-z]+)"/.exec(h)[1], gilded);
    const card = /data-id="examples"[\s\S]*?<\/button>/.exec(h)[0];
    assert.ok(/class="su-run"><span class="small">[\s\S]*?\d+ of \d+ steps<\/span><span class="ln"/.test(card), card);
  }
});

rule('Checklists: the 3 used lately lead, each with its last run drawn, and aren\'t listed twice until you look for one', async () => {
  const app = await casey(); app.click('nav', 'processes'); await app.tick();
  const h = app.html(), lead = h.slice(h.indexOf('<section class="plain recent"'), h.indexOf('<section class="plain cklist"'));
  const ids = x => [...x.matchAll(/class="t" data-act="open-process" data-id="([^"]+)"/g)].map(m => m[1]);
  assert.strictEqual(ids(lead).length, 3, lead.slice(0, 200));
  assert.strictEqual((lead.match(/<li class="ck lead">/g) || []).length, 3);
  assert.strictEqual((lead.match(/class="ln"/g) || []).length, 3, 'each one\'s last run is drawn');
  const rest = ids(h.slice(h.indexOf('<section class="plain cklist"')));
  assert.deepStrictEqual(rest.filter(id => ids(lead).includes(id)), []);
  app.input('find-processes', 'a'); await app.tick(60);
  assert.ok(!/<section class="plain recent"/.test(app.html()), 'under Find there\'s no lead');
  assert.ok(ids(app.html()).includes(ids(lead)[0]), 'and the lead ones are found with the rest');
});

rule('Which checklist? shows each one\'s picture, steps and last run, the last used first', async () => {
  const app = await casey(); app.click('nav', 'runs'); await app.tick(); app.click('runs-start'); await app.tick();
  const rows = [...app.overlay().matchAll(/<button type="button" class="wc-row"[\s\S]*?<\/button>/g)].map(m => m[0]);
  assert.ok(rows.length > 3 && rows.every(x => /class="ico"><span class="ic"/.test(x) && /class="(sds|small)"/.test(x) && /last run |not run yet/.test(x)), rows[0]);
  const never = rows.findIndex(x => /not run yet/.test(x)), ran = rows.filter(x => /last run /.test(x)).length;
  assert.ok(ran > 0 && (never < 0 || never >= ran), 'every one that has run comes before one that hasn\'t');
});

rule('An open follow-up offers Done, and the other three under Something else, which stays open while one is filled in', async () => {
  const app = await casey(); app.click('nav', 'followups'); await app.tick();
  let h = app.html();
  const row = /<div class="row fu-acts"[\s\S]*?<\/details>/.exec(h)[0];
  assert.deepStrictEqual([...row.split('<details')[0].matchAll(/data-status="([a-z]+)"/g)].map(m => m[1]), ['done']);
  assert.deepStrictEqual([...row.split('<details')[1].matchAll(/data-status="([a-z]+)"/g)].map(m => m[1]), ['ticket', 'moved', 'wont']);
  assert.ok(/<details class="fin-else" data-disc="fu-else:[^"]+"><summary>Something else<\/summary>/.test(row), 'folded');
  const key = /data-act="fu-pick" data-id="([^"]+)" data-status="ticket"/.exec(row)[1];
  app.click('fu-pick', key, { status: 'ticket' }); await app.tick();
  assert.ok(app.html().includes('data-disc="fu-else:' + key + '" open>'), 'open around the form');
});

rule('A start form sits beside the checklist\'s numbered phases, with the form first', async () => {
  const app = await casey();
  for (const act of ['start', 'plan-run']) {
    app.click(act, 'release'); await app.tick(60);
    const h = app.html(), form = h.indexOf('<div class="st-form">'), side = h.indexOf('<section class="st-side"');
    assert.ok(form > 0 && side > form, act);
    assert.deepStrictEqual([...h.slice(side).matchAll(/class="ph-band ph-b(\d)"[^>]*><span class="ph-n"><span class="sr">Phase <\/span>(\d)/g)].map(m => m[1] + ':' + m[2]), ['0:1', '1:2', '2:3'], act);
    app.click('nav', 'home'); await app.tick();
  }
  assert.ok(/\.st-cols \{ display: grid; grid-template-columns: minmax\(0, 720px\) minmax\(0, 1fr\);/.test(styles()), 'the form is at most 720px wide');
});

rule('Settings: the folder and its people come before the assistant\'s files, whose rows are folded', async () => {
  const app = await casey(); app.click('nav', 'settings'); await app.tick();
  const h = app.html(), at = id => h.indexOf('id="' + id + '"');
  assert.ok(at('set-folder') > 0 && at('set-people') > at('set-folder') && at('set-team') > at('set-people') && at('set-ai') > at('set-team'), 'people first');
  assert.ok(/<details class="af-fold" data-disc="set-af"><summary>\d+ files<\/summary><ul class="af-list">/.test(h), 'folded');
});

rule('How runs go: each phase wears its number and color, and how the numbers are counted is folded', async () => {
  const app = await casey(); app.click('open-process', 'release'); await app.tick(); app.click('ptab', 'insights'); await app.tick(60);
  const h = app.html();
  assert.deepStrictEqual([...h.matchAll(/<li class="ph-b(\d)"><div class="ins-row"><span class="ins-lab"[^>]*><span class="ph-n"><span class="sr">Phase <\/span>(\d)/g)].map(m => m[1] + ':' + m[2]), ['0:1', '1:2', '2:3']);
  assert.ok(/<details class="ins-about" data-disc="ins-about"><summary class="small">About these numbers/.test(h) && h.indexOf('As of ') > h.indexOf('class="ins-about"'), 'folded');
  assert.ok(/class="bx ins-bx"/.test(h), 'a square for each run');
});

rule('A page with nothing to do now has no gold: no gold part on it, and its charts are drawn in ink', async () => {
  const app = await casey();
  const seen = async (what) => { await app.tick(60); assert.strictEqual(gold(app.html()), 0, what); };
  for (const p of ['processes', 'followups', 'settings']) { app.click('nav', p); await seen(p); }
  app.click('start', 'release'); await seen('start');
  app.click('open-process', 'release'); await app.tick(); app.click('ptab', 'insights'); await seen('how runs go');
  const css = styles(), inks = [...css.matchAll(/--ink: (#[0-9A-F]{6});[^}]*?--chart-mark: (#[0-9A-F]{6});/gi)];
  assert.ok(inks.length >= 1 && inks.every(m => m[1] === m[2]), 'the charts\' mark is the ink: ' + JSON.stringify(inks.map(m => [m[1], m[2]])));
  assert.strictEqual((css.match(/--chart-mark: #E6B566/gi) || []).length, 0);
});

/* ---------- The rest of the pages: runs, search, a missing detail, the editor, recovery, export, a checklist, a phone ---------- */

/* Casey's release run, just started, with one detail taken away again, as a run started without it would be. */
async function withoutCommit(app) {
  app.click('start', 'release'); await app.tick(80);
  app.set('run-title', 'No commit yet');
  app.chooseApprovers().submitForm('start-form', {}); await app.tick(180);
  const file = Object.keys(app.fs.files).filter(p => /^runs\/release\/[^/]+\/run\.json$/.test(p)).find(p => JSON.parse(app.fs.files[p].t).title === 'No commit yet');
  assert.ok(file, 'set-up: started');
  await edit(app, file, r => { r.details.commit = ''; r.rev++; });
  return file;
}
const stepNeeding = map => map.phases[0].steps.filter(s => s.binds.includes('commit'))[0];

rule('Going runs sit under what needs you, each group with its count, and a long name gets two lines', async () => {
  const app = await casey(); app.click('nav', 'runs'); await app.tick();
  const h = app.html(), groups = [...h.matchAll(/<h3 class="rl-grp">([^<]+?)(?: ·|<)[^]*?(\d+)/g)].map(m => [m[1].trim(), +m[2]]);
  assert.ok(groups.length >= 2 && groups.every(g => /^(Needs you|Stuck|Waiting|Paused)$/.test(g[0]) && g[1] > 0), JSON.stringify(groups));
  assert.ok(/\.rl \.nm b \{[^}]*-webkit-line-clamp: 2/.test(styles()), 'two lines, then cut');
});

rule('A step that needs a detail asks for it there: Set is the main button, checking without it the second', async () => {
  const app = await casey(), file = await withoutCommit(app), map = PF.run.mapOf(JSON.parse(app.fs.files[file].t)), st = stepNeeding(map);
  app.click('select', st.id); await app.tick();
  let h = app.html();
  const box = h.slice(h.indexOf('class="notice warn rw-missing"'));
  assert.ok(/id="setd-commit"/.test(box) && /<button type="button" class="btn go" data-act="set-from-step" data-id="commit">Set commit</.test(box), box.slice(0, 400));
  assert.ok(!/class="btn go" data-act="(record|done)"/.test(h), 'one main button');
  app.input('setd-commit', ''); app.click('set-from-step', 'commit'); await app.tick();
  assert.ok(/Type the commit first\./.test(app.html() + app.live()), 'an empty box is said');
  app.input('setd-commit', '0a1b2c3'); app.click('set-from-step', 'commit'); await app.tick(160);
  assert.strictEqual(JSON.parse(app.fs.files[file].t).details.commit, '0a1b2c3', 'set, from the step');
  assert.ok(!/class="notice warn rw-missing"/.test(app.html()) && !/data-scope="edit:detail:commit"/.test(app.html()), 'and Details doesn\'t open');
});

rule('Set on a step keeps an unsaved Details edit, the step\'s own boxes and the note', async () => {
  const app = await casey(), file = await withoutCommit(app), map = PF.run.mapOf(JSON.parse(app.fs.files[file].t)), st = stepNeeding(map);
  app.click('select', st.id); await app.tick();
  const box = (app.html().match(/<input id="((?!setd-)[^"]*)"[^>]*data-enter="record"/) || [])[1];
  assert.ok(box && /id="note-text"/.test(app.html()), 'set-up: the step has an evidence box and a note');
  app.input(box, '412'); app.input('note-text', 'Half a note');
  app.click('run-details'); await app.tick();
  app.click('edit', 'detail:tag'); await app.tick();
  app.input('edit-input', 'v9.9.9-typed');
  app.input('setd-commit', '0a1b2c3'); app.click('set-from-step', 'commit'); await app.tick(160);
  assert.strictEqual(JSON.parse(app.fs.files[file].t).details.commit, '0a1b2c3', 'set');
  assert.ok(/data-scope="edit:detail:tag"/.test(app.html()), 'the other edit is still open');
  assert.strictEqual(app.el('edit-input').value, 'v9.9.9-typed', 'and holds what was typed');
  assert.strictEqual(app.el(box).value, '412', 'the evidence box');
  assert.strictEqual(app.el('note-text').value, 'Half a note', 'the note');
  app.click('save-edit'); await app.tick(160);
  assert.strictEqual(JSON.parse(app.fs.files[file].t).details.tag, 'v9.9.9-typed', 'and it can still be saved');
});

rule('Set on a gate keeps the reason being typed in another open form', async () => {
  const app = await casey(), file = await withoutCommit(app), gate = PF.run.mapOf(JSON.parse(app.fs.files[file].t)).phases[0].gate;
  await edit(app, file, (r, m) => { answer(r, m, 1); r.details.environment = ''; r.rev++; });
  app.click('goto', 'gate-' + gate.id); await app.tick();
  app.click('pick', gate.id, { kind: 'fail' }); await app.tick();
  assert.ok(/id="pick-input"/.test(app.html()) && /id="setd-commit"/.test(app.html()), 'set-up: a reason and the blank detail on screen together');
  app.input('pick-input', 'The pipeline is red');
  app.input('setd-environment', 'production');
  app.input('setd-commit', '0a1b2c3'); app.click('set-from-step', 'commit'); await app.tick(160);
  assert.strictEqual(JSON.parse(app.fs.files[file].t).details.commit, '0a1b2c3', 'set');
  assert.ok(/id="pick-input"/.test(app.html()), 'the form is still open');
  assert.strictEqual(app.el('pick-input').value, 'The pipeline is red');
  assert.strictEqual(app.el('setd-environment').value, 'production', 'the other blank box keeps its text');
});

rule('A gate that would approve a blank detail says which and offers to set it, and can still be passed', async () => {
  const app = await casey(), file = await withoutCommit(app), gate = PF.run.mapOf(JSON.parse(app.fs.files[file].t)).phases[0].gate;
  assert.ok(/\^commit/.test(gate.approves), 'set-up: the approval names the commit');
  await edit(app, file, (r, m) => { answer(r, m, 1); r.rev++; });
  app.click('goto', 'gate-' + gate.id); await app.tick();
  const h = app.html();
  assert.ok(/id="rw-gate-missing">commit is not set, so this approval would not name it\.</.test(h) && /data-act="set-from-step" data-id="commit">Set commit</.test(h), 'said, with the box');
  assert.ok(/<button[^>]*data-act="(pass|pick)"(?![^>]*disabled)/.test(h), 'never a block');
});

rule('The editor says gate, names each detail and draws icons: no Markdown marks in the Builder', async () => {
  const app = await casey(); app.click('open-process', 'release'); await app.tick(); app.click('ptab', 'edit'); await app.tick(60);
  const h = app.html(), words = h.slice(h.indexOf('class="fpe-panes')).replace(/<(textarea|svg)[^]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ');
  assert.ok(/<b>Gate<\/b><small>Someone approves before the next stage<\/small>/.test(h) && />Edit gate</.test(h) && !/>Edit approval<|<b>Approval<\/b>/.test(h), 'one word');
  assert.ok(/<span class="ob-chip"><span class="sr">detail <\/span>commit<\/span>/.test(h) && !/##|\[ \]|\[!\]|\^[a-z]/.test(words), (/.{0,40}(##|\[ \]|\[!\]|\^[a-z]).{0,40}/.exec(words) || [''])[0]);
});

rule('Search shows a run as Runs does, and the Ask bar suggests a question for the page', async () => {
  const asked = ['home', 'runs', 'followups', 'processes', 'skills', 'types', 'settings', 'more', 'health', 'connection', 'recovery'].map(view => V.askHint({ state: { view } }));
  assert.strictEqual(new Set(asked).size, asked.length, JSON.stringify(asked));
  const app = await casey();
  app.keyOn('k', { ctrlKey: true }); await app.tick(40);
  const q = app.el('sx-q'); q.tagName = 'INPUT'; q.type = 'search'; app.input('sx-q', 'release'); await app.tick(80);
  const runs = [...app.overlay().matchAll(/<li role="option"[^>]*>(?:(?!<\/li>)[^])*?<span class="sx-s"><span>v\d+<\/span>(?:(?!<\/li>)[^])*<\/li>/g)].map(m => m[0]);
  const words = x => x.slice(x.indexOf('class="sx-s"')).replace(/<[^>]+>/g, ' ');
  assert.ok(runs.length && runs.every(x => /class="stat /.test(x) && !/\bRunning\b/.test(words(x))), runs.map(words).join(' | ') || app.overlay().slice(0, 600));
});

rule('What went wrong folds each cause under its count, the first open, and all open while finding', async () => {
  const app = await casey(); app.click('recovery', ''); await app.tick();
  const folds = h => [...h.matchAll(/<details class="rv-g" data-disc="rv:[^"]+"( open)?><summary><h2[^>]*>[^<]+<\/h2><span class="rv-n">(\d+)</g)];
  let f = folds(app.html());
  assert.ok(f.length >= 3 && f[0][1] && f.slice(1).every(x => !x[1]) && f.every(x => +x[2] > 0), f.length + ' folds');
  app.input('rv-find', 'a'); await app.tick(60);
  assert.ok(folds(app.html()).every(x => x[1]), 'under Find, all open');
});

rule('A checklist\'s key says what ! means, and what has nothing to show is one line', async () => {
  const app = await casey(); app.click('open-process', 'release'); await app.tick(60);
  const h = app.html();
  assert.ok(/<span class="mustmark" aria-hidden="true">!<\/span>Must do/.test(h), 'in the key');
  assert.ok(!/<section[^>]*aria-labelledby="rd-h"/.test(h) && /<h3>Ready for a skill\?<\/h3><p class="small"><b>Not yet\.<\/b>/.test(h), 'under Versions');
  assert.ok(/<details class="cards-note"[^>]*><summary class="small">[^]{0,400}?Used by and similar: none<\/summary>/.test(h), 'one line that opens');
});

rule('A phone\'s buttons and boxes are 44 pixels tall, and the top bar has no stripes', () => {
  const css = styles();
  assert.ok(/:is\(button:not\(\.todo-go, \.t, \.link, \.linkish\), summary, select, input:not\([^)]*\)\) \{ min-height: 44px; \}/.test(css), 'phone targets');
  assert.ok(/\.ob-check \{[^}]*flex-shrink: 0/.test(css) || /\.ob-check[^{]*\{[^}]*flex-shrink: 0/.test(css), 'Must be done keeps its box');
  assert.ok(/\.rw-ins \.gate > \.row:has\(input, \[id\^="gwhy-"\]\) \{ flex-wrap: wrap; \}/.test(css), 'a gate that says why it can\'t pass yet wraps, so nothing runs off the card');
  assert.ok(!/repeating-linear-gradient\([^;]*var\(--(?:terracotta|dailies|sightline)\)/.test(css), 'no stripes');
  assert.ok(!/\.(hz-issue|cx-card|ob-ph-head|headline\[data-s\])[^{}]*\{[^}]*border-left:\s*[3-9]px solid/.test(css), 'no colored left edges on cards');
});

rule('Follow-ups on a phone: the line under a follow-up wraps like text, a name and an age stay whole, and its link keeps a 44px target', async () => {
  const app = boot(); await app.tick(60);
  app.choose('person-casey'); await app.tick(); app.click('nav', 'followups'); await app.tick();
  assert.ok(/<span class="fu-bit">Casey Nguyen<\/span>[^]*?<span class="fu-bit">open \d+ days?<\/span>/.test(app.html()), 'owner and age are each one piece');
  const css = styles();
  assert.ok(/\.fu-bit \{ display: inline-block; \}/.test(css), 'a piece never splits');
  assert.ok(/\.fu-meta button\.linkish \{ min-height: 0; display: inline-block; padding-block: calc\(22px - \.5lh\); margin-block: calc\(\.5lh - 22px\); \}/.test(css), '22px above and below the middle of the line, and the margin takes it back');
});

rule('A phone run: the header and the step card stand close so Done comes sooner, the stripes stay under the text, and nothing is under 44px', () => {
  const css = styles();
  assert.ok(/\.fpe\.rw > header\.hd\.rw-head \{ padding-block: 6px 10px; \}/.test(css), 'header');
  assert.ok(/\.rw-head \.hd-id \.hd-st \{ margin: 0 0 0 calc\(-1 \* var\(--sep-w\)\); \}/.test(css), 'the checklist\'s name starts under the title, so who you are fits beside it');
  assert.ok(/\.rw-card \.rw-ins-body \{ gap: 8px; \}/.test(css), 'card');
  const target = re => +(re.exec(css) || [0, 0])[1];
  assert.ok(target(/\.rw-card \.vals \.val \{[^}]*min-height: (\d+)px/) >= 44, 'values to copy');
  assert.ok(target(/\.rw-card :is\(input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\), select\) \{ min-height: (44)px; \}/) === 44, 'boxes');
});

rule('Checklist details: a run detail\'s name and count, then How to ask, Rename and Remove together; Rename and Cancel together', async () => {
  const app = boot(); await app.tick(60);
  app.choose('person-casey'); await app.tick();
  app.click('open-process', 'release'); await app.tick(); app.click('ptab', 'edit'); await app.tick();
  app.click('ob-sel-details'); await app.tick();
  const button = text => '<button[^>]*>' + text + '</button>';
  assert.ok(new RegExp('<li class="ob-d"><span class="ob-chip">\\^tag</span><span class="small">used in \\d+ places</span><span class="ob-acts">' + button('How to ask') + button('Rename') + button('Remove') + '</span></li>').test(app.html()), 'the three actions are one group');
  app.click('ob-ren', 'tag'); await app.tick();
  assert.ok(new RegExp('<input id="ob-ren-ctx"[^>]*><span class="ob-acts">' + button('Rename') + button('Cancel') + '</span>').test(app.html()), 'the box, then both buttons as one group');
  const css = styles();
  assert.ok(/\.ob-d > \.small \{ white-space: nowrap; \}/.test(css), 'the count is one line');
  assert.ok(/\.ob-d > \.ob-acts \{ flex-basis: 100%; \}/.test(css), 'the actions take their own line, so the name keeps the first one');
  assert.ok(/\.ob-metalist li\.ob-ren \{[^}]*flex-wrap: nowrap;/.test(css), 'the rename box has no empty second line');
});

rule('Radios take the design\'s own color, light and dark, not the browser\'s', () => {
  assert.ok(/input\[type="radio"\] \{ accent-color: var\(--go\);/.test(styles()));
});

rule('A phone\'s ended run: Receipt and More end above the 20px of stripes', () => {
  const pad = /\.fpe\.rw > header\.hd\.rw-head:has\(\.hd-r \.btn\) \{ padding-bottom: (\d+)px; \}/.exec(styles());
  assert.ok(pad && +pad[1] > 20, String(pad && pad[0]));
});

rule('A phase\'s band says its tally and its gate in full: never cut, whatever the width', () => {
  assert.ok(/\.rw \.phase \.ph-band \.e \{ max-width: 100%; white-space: normal; \}/.test(styles()));
});

run();
