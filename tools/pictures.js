#!/usr/bin/env node
'use strict';
// Retakes the pictures in docs/images, light and dark, each at the size the file has now: the screens from the built app
// and its made-up examples, the README drawings from tools/drawings.js. It needs Playwright, which Flightdeck doesn't depend on (CONTRIBUTING.md, "Retake the pictures").
//   python3 build.py && node tools/pictures.js            every picture
//   node tools/pictures.js run runs                       only these
//   node tools/pictures.js --out /tmp/pictures run        write somewhere else first
const fs = require('fs');
const http = require('http');
const path = require('path');
const { BASE, DRAWINGS } = require('./drawings.js');

const ROOT = path.join(__dirname, '..');
const IMAGES = path.join(ROOT, 'docs', 'images');
// A fixed Wednesday, so the examples' dates, which count from today, come out the same on every retake.
const NOW = new Date('2026-12-16T15:00:00Z');

function size(name) {
  const head = fs.readFileSync(path.join(IMAGES, name + '-light.png')).subarray(0, 24);
  return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) };
}

// ---- driving the app ----

async function open(env, name, scheme, width, height) {
  const want = size(name);
  const scale = want.w / width;
  const ctx = await env.browser.newContext({
    viewport: { width: width, height: height || Math.round(want.h / scale) }, deviceScaleFactor: height ? 1 : scale,
    colorScheme: scheme, locale: 'en-US', timezoneId: 'America/New_York', reducedMotion: 'reduce'
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  await p.clock.setFixedTime(NOW);
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto(env.url);
  await p.click('[data-act="setup-mode"][data-id="examples"]');
  await p.waitForSelector('[data-act="open-run"]');
  const s = {
    p: p, ctx: ctx, errors: errors, want: want, scale: scale, scheme: scheme,
    wait: (ms) => p.waitForTimeout(ms || 450),
    async me(id) { await p.selectOption('#me', id); await s.wait(); },
    async go(hash) { await p.evaluate((h) => { location.hash = h; }, hash); await s.wait(); },
    // The first one that can be seen.
    async click(selector) { await p.locator(selector).filter({ visible: true }).first().click(); await s.wait(); },
    async fill(selector, value) { await p.locator(selector).filter({ visible: true }).first().fill(value); await s.wait(150); },
    async runKey(process, title) {
      await s.go('#/');
      await s.go('#/runs');
      const ids = await p.$$eval('[data-act="open-run"]', (els) => els.map((e) => [e.dataset.id, e.textContent]));
      const hit = ids.find((x) => x[0].indexOf(process + '/') === 0 && (!title || x[1].indexOf(title) >= 0));
      if (!hit) throw new Error('No ' + process + ' run ' + (title || ''));
      return hit[0];
    },
    seen(selector) { return p.locator(selector).filter({ visible: true }).first(); },
    async scrollTo(selector, above) {
      const box = await s.seen(selector).boundingBox();
      await p.evaluate((y) => window.scrollBy(0, y), box.y - above);
      await s.wait(200);
    },
    // Where nothing is being typed or pointed at. `focus` keeps a box's caret and the list under it.
    async settle(focus) {
      if (!focus) {
        await p.mouse.move(0, 0);
        await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
      }
      await p.evaluate(() => document.fonts.ready);
      await s.wait(600);
    }
  };
  return s;
}

// The window as it is, from where the scene left it.
async function shot(s, focus) {
  await s.settle(focus);
  return s.p.screenshot({ animations: 'disabled' });
}

// A part of the page: from one element down to another, with `pad` around it, at the picture's own shape. These scenes
// open a tall window (`height`) so that the part is inside it, and Chrome scales the part to the file's size.
// The part sits in the middle of the picture, or `pad` below its top with `top`.
async function crop(s, from, to, pad, focus, top) {
  await s.settle(focus);
  const a = await s.seen(from).boundingBox(), b = await s.seen(to || from).boundingBox();
  const left = Math.floor(Math.min(a.x, b.x) - pad);
  let width = Math.ceil(Math.max(a.x + a.width, b.x + b.width) + pad) - left;
  // Chrome takes whole CSS pixels, so widen the part until both sides scale to the file's size.
  while (Math.round(Math.round(s.want.h * width / s.want.w) * s.want.w / width) !== s.want.h) width++;
  const scale = s.want.w / width, height = Math.round(s.want.h / scale);
  const need = b.y + b.height - a.y;
  if (need > height + 1) throw new Error('The part is ' + Math.round(need) + 'px tall; the picture holds ' + height);
  const y = Math.max(0, Math.floor(a.y - (top ? pad : (height - need) / 2)));
  // Boxes are measured in the window; Chrome clips in the page.
  const at = await s.p.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
  const cdp = await s.ctx.newCDPSession(s.p);
  const made = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: left + at.x, y: y + at.y, width: width, height: height, scale: scale } });
  return Buffer.from(made.data, 'base64');
}

// ---- the scenes: one for each screen picture ----

async function releaseRun(s) {
  await s.go('#/run/' + await s.runKey('release'));
  const pick = s.p.locator('[data-act="pickup"]').filter({ visible: true });
  if (await pick.count()) { await pick.first().click(); await s.wait(900); }
}

const SCENES = {
  home: { width: 1366, async take(s) { await s.go('#/'); return shot(s); } },
  runs: { width: 1366, async take(s) { await s.go('#/runs'); return shot(s); } },
  processes: { width: 1366, async take(s) { await s.go('#/processes'); return shot(s); } },
  process: { width: 1366, async take(s) { await s.go('#/process/release'); return shot(s); } },
  run: { width: 1366, async take(s) { await releaseRun(s); return shot(s); } },
  types: { width: 1280, async take(s) {
    await s.go('#/types');
    await s.p.$$eval('main details', (all) => all.forEach((d) => { d.open = !/What it asks for|Which checklists/.test(d.querySelector('summary').textContent); }));
    return shot(s);
  } },
  skills: { width: 1280, async take(s) { await s.go('#/skills'); return shot(s); } },
  skill: { width: 1280, async take(s) {
    await s.go('#/skills');
    await s.click('main [data-act="open-skill"]:has-text("release-deploy")');
    return shot(s);
  } },
  plan: { width: 1440, async take(s) {
    await s.go('#/process/release/plan');
    await s.fill('#run-title', 'Release 2026.10.30');
    await s.fill('#detail-ticket', 'ABC-4791');
    await s.fill('#detail-commit', '7f5c3e1');
    await s.fill('#detail-environment', 'production');
    await s.fill('input[type="datetime-local"]', '2026-12-17T18:00');
    await s.fill('input[type="text"]:below(input[type="datetime-local"])', 'Morgan\'s first time on QA.').catch(() => {});
    await s.p.selectOption('#role-release-lead', 'person-blake');
    await s.p.selectOption('#role-qa', 'person-morgan');
    await s.p.selectOption('#role-backend', 'person-avery');
    await s.scrollTo('#page-h', 40);
    return shot(s);
  } },
  review: { width: 1366, async take(s) {
    await s.go('#/');
    await s.click('[data-act="review-plan"][data-id="plan-release-example-next"]');
    return shot(s);
  } },
  join: { width: 1280, height: 2000, async take(s) {
    await s.go('#/process/release');
    return crop(s, 'main h2:has-text("Going now")', 'main [data-act="open-run"]', 16);
  } },
  flight: { width: 1280, async take(s) {
    await s.go('#/process/release');
    await s.click('[data-act="view-version"][data-id^="v1-"], main select');
    const pick = s.p.locator('main select:has(option[value^="v1-"])');
    if (await pick.count()) { await pick.selectOption({ index: (await pick.locator('option').count()) - 1 }); await s.wait(); }
    await s.click('main button:has-text("Flight plan")');
    await s.click('main button:has-text("Hide all steps")');
    await s.scrollTo('main button:has-text("Flight plan")', 130);
    return shot(s);
  } },
  builder: { width: 1280, async take(s) {
    await savedChange(s);
    await s.click('[data-act="ob-sel"][data-id="jenkins"]');
    await s.p.evaluate(() => { for (let e = document.querySelector('#ob-fld-stage'); e; e = e.parentElement) if (e.scrollTop) e.scrollTop = 0; });
    await s.wait();
    return shot(s);
  } },
  autocomplete: { width: 1024, async take(s) {
    await s.go('#/process/release/edit');
    await s.click('[data-act="ob-sel"][data-id="jenkins"]');
    await s.click('#ob-fld-parameters');
    await s.p.$eval('#ob-fld-parameters', (e) => e.setSelectionRange(e.value.length, e.value.length));
    await s.p.keyboard.type(' ENV=^en', { delay: 30 });
    await s.wait();
    return shot(s, true);
  } },
  rename: { width: 1024, async take(s) {
    await s.go('#/process/release/edit');
    await s.click('[data-act="ob-sel-details"]');
    await s.click('[data-act="ob-ren"][data-id="tag"]');
    await s.p.keyboard.press('Meta+a');
    await s.p.keyboard.type('build_tag', { delay: 20 });
    await s.wait();
    return shot(s, true);
  } },
  edit: { width: 1280, async take(s) {
    await savedChange(s);
    await s.click('[data-act="ed-mode"][data-id="markdown"]');
    await s.click('main button:has-text("Preview")');
    return shot(s);
  } },
  nested: { width: 1280, height: 2400, async take(s) {
    await s.go('#/process/release/edit');
    await passDetails(s);
    return crop(s, 'h3:has-text("Which checklist")', '#ob-link-src-story', 16, false, true);
  } },
  'child-start': { width: 900, height: 1400, async take(s) {
    await passDetails(s);
    await s.click('[data-act="save-draft"]');
    await publish(s, '[data-act="publish"]');
    await startRelease(s);
    await s.click('[data-act="select"][data-id="notes"]');
    await s.click('[data-act="start-child"]');
    await s.fill('#cs-branch', 'release/2026.10.27');
    await s.p.selectOption('#cs-role-author', 'person-casey');
    await s.p.selectOption('#cs-role-reviewer', 'person-avery');
    return crop(s, '#overlay [role="dialog"]', null, 8);
  } },
  correction: { width: 1280, async take(s) {
    await releaseRun(s);
    await s.click('[data-act="select"][data-id="pods"]');
    await s.click('#rw-ins summary:has-text("More for this step")');
    await s.click('[data-act="corr-open"][data-id="pods"]:has-text("Correct this step")');
    const boxes = s.p.locator('.corrform textarea').filter({ visible: true });
    await boxes.first().fill('New pods stay up for 20 minutes with no restarts');
    await boxes.last().fill('The cache warms slowly after a restart; 10 minutes missed a crash loop.');
    await s.wait();
    await s.scrollTo('.corrform', 90);
    return shot(s);
  } },
  corrections: { width: 1280, async take(s) {
    await s.go('#/process/release');
    await s.click('main summary:has-text("Review them")');
    await s.scrollTo('main summary:has-text("Review them")', 140);
    return shot(s);
  } },
  testrun: { width: 1280, async take(s) {
    // A change board step that only a high-risk release needs, tried out before anyone gets it as the default.
    await s.go('#/process/release/edit');
    await s.click('[data-act="ed-mode"][data-id="markdown"]');
    const text = s.seen('main textarea');
    const md = await text.inputValue();
    await text.fill(md.replace('context: ticket, commit, environment, tag', 'context: ticket, commit, environment, tag, risk:choice(low|high)')
      .replace('  require: number\n', '  require: number\n  only when ^risk is high\n'));
    await s.wait(900);
    await publish(s, '[data-act="stage-draft"]');
    await s.click('[data-act="start-test"]');
    await s.fill('#run-title', 'Release 2026.10.23 (test)');
    await s.fill('#detail-ticket', 'ABC-4890');
    await s.fill('#detail-commit', 'a41c9e0');
    await s.fill('#detail-environment', 'production');
    await s.click('main label:has-text("low")');
    await s.click('#start-submit');
    await s.wait(900);
    await s.click('main summary:has-text("not needed")');
    await s.scrollTo('main summary:has-text("not needed")', 420);
    return shot(s);
  } },
  ticket: { width: 1280, height: 1000, me: 'person-morgan', async take(s) {
    await s.go('#/followups');
    const row = 'main li:has-text("cache warm-up") ';
    await s.click(row + 'summary:has-text("Something else")');
    await s.click(row + '[data-act="fu-pick"]:has-text("Moved to a ticket")');
    await s.fill('main input[id$="-ticket"]', 'ABC-123');
    await s.click('main [data-act="fu-save"]');
    await s.wait(900);
    return crop(s, '.notice', null, 24);
  } },
  impact: { width: 1280, height: 1600, async take(s) {
    await s.go('#/process/check-in/start');
    await s.fill('#run-title', 'Check in code');
    await s.fill('#detail-branch', 'example-branch');
    await s.fill('#detail-commit', '9f3c2ab');
    await s.fill('#detail-story', 'ABC-482');
    await s.p.selectOption('#role-author', 'person-casey');
    await s.click('#start-submit');
    await s.wait(900);
    for (const id of await s.p.$$eval('main [data-act="toggle"]', (els) => els.filter((e) => e.getAttribute('aria-label').indexOf('9f3c2ab') >= 0).map((e) => e.dataset.id))) {
      // The step on the card has no row on show, so press its row's own button without looking for it.
      await s.p.$eval('main [data-act="toggle"][data-id="' + id + '"]', (e) => e.click());
      await s.wait();
    }
    await s.click('#ws-more-btn');
    await s.click('[data-act="run-details"]');
    await s.click('[data-act="edit"][data-id="detail:commit"]');
    await s.fill('#edit-input', 'abcd1234');
    await s.wait();
    return crop(s, '#rw-details > p >> nth=0', '#rw-details > p >> nth=-1', 8, true);
  } },
  practice: { width: 1440, async take(s) {
    await supportQueue(s);
    await s.click('[data-act="save-draft"]');
    await s.wait(900);
    await s.click('[data-act="pr-open"]');
    await s.click('main button:has-text("Done")');
    await s.p.evaluate(() => window.scrollTo(0, 0));
    return shot(s);
  } },
  receipt: { width: 1680, async take(s) {
    await supportQueue(s);
    await publish(s, '[data-act="publish"]');
    await s.click('main button:has-text("Start a run with v1")');
    await s.fill('#run-title', 'Monday queue review');
    await s.click('[data-act="start-mode"][data-id="solo"]').catch(() => {});
    await s.click('#start-submit');
    await s.wait(900);
    await s.click('main button.go:has-text("Done")');
    await s.click('main button.go:has-text("Done")');
    await s.click('main button:has-text("Confirm and continue")');
    await s.click('main button:has-text("Finish the run")');
    await s.click('main summary:has-text("Add a follow-up")');
    await s.fill('#fu-text', 'Update the queue rotation');
    await s.p.selectOption('#fu-owner', 'person-casey');
    await s.click('[data-act="add-followup"]');
    await s.click('main button:has-text("End as Completed")');
    await s.wait(900);
    await s.p.evaluate(() => window.scrollTo(0, 0));
    return shot(s);
  } },
  change: { width: 1280, height: 1000, async take(s) {
    await s.go('#/process/release');
    await s.click('main summary:has-text("Review them")');
    await s.click('[data-act="corr-review"]');
    await s.click('[data-act="corr-apply"]:not([data-how])');
    await s.wait(900);
    await s.p.evaluate(() => window.scrollTo(0, 0));
    return crop(s, '.notice', null, 24);
  } }
};

// Saves the draft, opens the Publish dialog, says what changed and presses one of its two buttons.
async function publish(s, button) {
  const save = s.p.locator('[data-act="save-draft"]').filter({ visible: true });
  if (await save.count()) { await save.first().click(); await s.wait(900); }
  await s.click('[data-act="publish-open"]');
  await s.fill('#change-note', 'Watch the deploy job');
  await s.click(button);
  await s.wait(1200);
}

// The run guide's first checklist: two steps, saved as a draft.
async function supportQueue(s) {
  await s.go('#/processes');
  await s.click('[data-act="new-process"]');
  await s.click('[data-act="np-tpl"][data-id="blank"]');
  await s.fill('#np-title', 'Review the support queue');
  await s.click('main button:has-text("Create the draft")');
  await s.wait(900);
  for (const step of ['Read the queue', 'Assign urgent requests']) {
    await s.fill('#ob-new-text', step);
    await s.p.keyboard.press('Enter');
    await s.wait(900);
  }
}

// The release's linked step, set to pass the commit and the ticket and to ask for the branch.
/* A saved change the published version doesn't have, so the editor's header offers Publish. */
async function savedChange(s) {
  await s.go('#/process/release/edit');
  await s.click('[data-act="ob-sel"][data-id="jenkins"]');
  await s.fill('#ob-fld-stage', 'Stage 5 asks for the release ticket number.');
  await s.p.keyboard.press('Tab');
  await s.wait();
  await s.click('[data-act="save-draft"]');
  await s.wait(3500);
}
async function passDetails(s) {
  await s.go('#/process/release/edit');
  await s.click('[data-act="ob-sel"][data-id="notes"]');
  for (const pick of [['branch', '?'], ['commit', '^commit'], ['story', '^ticket']]) {
    await s.p.selectOption('#ob-link-src-' + pick[0], pick[1]);
    await s.wait();
  }
}

// A new release run with its own commit and ticket, checked off by one person.
async function startRelease(s) {
  await s.go('#/process/release/start');
  await s.fill('#run-title', 'Release 2026.10.27');
  await s.fill('#detail-ticket', 'REL-482');
  await s.fill('#detail-commit', '9f3c2ab');
  await s.fill('#detail-environment', 'production');
  await s.click('[data-act="start-mode"][data-id="team"]');
  await s.p.selectOption('#role-release-lead', 'person-casey');
  await s.p.selectOption('#role-qa', 'person-blake');
  await s.p.selectOption('#role-backend', 'person-avery');
  await s.click('#start-submit');
  await s.wait(900);
}

// A README drawing, on a page with only the app's fonts and color tokens.
async function draw(env, name, scheme) {
  const want = size(name), width = want.w / 2, height = want.h / 2;
  const fonts = (env.html.match(/@font-face\s*\{[^}]*\}/g) || []).join('\n');
  // The color and font tokens: the :root block and the two dark ones, up to the page's first element rule.
  const tokens = env.page.slice(env.page.indexOf('\n:root {'), env.page.indexOf('\n* { box-sizing'));
  const ctx = await env.browser.newContext({ viewport: { width: width, height: height }, deviceScaleFactor: 2, colorScheme: scheme });
  try {
    const p = await ctx.newPage();
    await p.setContent('<!doctype html><meta charset="utf-8"><style>' + fonts + tokens + BASE + '</style>' + DRAWINGS[name]());
    await p.evaluate(() => document.fonts.ready);
    const fits = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
    if (fits[0] > width || fits[1] > height) throw new Error('the drawing is ' + fits.join('x') + ', over ' + width + 'x' + height);
    return await p.screenshot();
  } finally {
    await ctx.close();
  }
}

// A screen picture, from the running app.
async function take(env, name, scheme) {
  const scene = SCENES[name];
  const s = await open(env, name, scheme, scene.width, scene.height);
  try {
    await s.me(scene.me || 'person-casey');
    const png = await scene.take(s);
    if (s.errors.length) throw new Error(s.errors[0]);
    return png;
  } finally {
    await s.ctx.close();
  }
}

// ---- run ----

async function main(args) {
  let out = IMAGES;
  const at = args.indexOf('--out');
  if (at >= 0) { out = path.resolve(args[at + 1]); args.splice(at, 2); }
  const all = Object.keys(SCENES).concat(Object.keys(DRAWINGS));
  const unknown = args.filter((a) => all.indexOf(a) < 0);
  if (unknown.length) throw new Error('No picture called ' + unknown.join(', ') + '. There are: ' + all.join(' '));
  let chromium;
  try { chromium = require('playwright').chromium; } catch (e) {
    throw new Error('Playwright isn\'t installed here. See CONTRIBUTING.md, "Retake the pictures".');
  }
  const html = fs.readFileSync(path.join(ROOT, 'dist', 'flightdeck.html'));
  // Served only to this computer, so the page has the origin its browser storage needs.
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(req.url === '/' ? html : '');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const env = {
    url: 'http://127.0.0.1:' + server.address().port + '/', browser: await chromium.launch(),
    html: html.toString(), page: fs.readFileSync(path.join(ROOT, 'src', 'page.html'), 'utf8')
  };
  fs.mkdirSync(out, { recursive: true });
  let failed = 0;
  for (const name of args.length ? args : all) {
    for (const scheme of ['light', 'dark']) {
      try {
        const want = size(name);
        const png = await (DRAWINGS[name] ? draw : take)(env, name, scheme);
        const got = { w: png.readUInt32BE(16), h: png.readUInt32BE(20) };
        if (got.w !== want.w || got.h !== want.h) throw new Error('came out ' + got.w + 'x' + got.h + ', not ' + want.w + 'x' + want.h);
        fs.writeFileSync(path.join(out, name + '-' + scheme + '.png'), png);
        console.log('ok  ' + name + '-' + scheme + ' ' + got.w + 'x' + got.h);
      } catch (e) {
        failed++;
        console.log('FAIL ' + name + '-' + scheme + ': ' + String(e.message).split('\n')[0]);
      }
    }
  }
  await env.browser.close();
  server.close();
  if (failed) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
