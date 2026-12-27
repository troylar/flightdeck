'use strict';
// The seven README drawings in docs/images that aren't screens. Each is a page of HTML in the app's own fonts and colors
// (tools/pictures.js adds them), following DESIGN.md: flat, one set of stripes at the top, a status is a shape and a word.

const MARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 16h18v4H3zM9 10h12v4H9zM15 4h6v4h-6z" fill="currentColor"/></svg>';

const SHAPES = {
  needs: '<path d="M10 0 20 10 10 20 0 10z" fill="currentColor"/><path d="M10 5v6M10 13v2" stroke="var(--mark-bg)" stroke-width="2.2"/>',
  working: '<circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 2a8 8 0 0 1 0 16z" fill="currentColor"/>',
  waiting: '<circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 5v5h4" fill="none" stroke="currentColor" stroke-width="2"/>',
  stuck: '<path d="M10 1.5 19 18H1z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 7v5M10 14v1.8" stroke="currentColor" stroke-width="2"/>',
  done: '<circle cx="10" cy="10" r="9" fill="currentColor"/><path d="M5.8 10.3l2.9 2.9 5.6-6" fill="none" stroke="var(--mark-bg)" stroke-width="2.2"/>',
  empty: '<circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="2"/>',
  gate: '<path d="M10 2 18 10 10 18 2 10z" fill="none" stroke="currentColor" stroke-width="2"/>'
};
const shape = (k) => '<svg class="shape" viewBox="0 0 20 20" aria-hidden="true">' + SHAPES[k] + '</svg>';

const STRIPES = '<div class="stripes"><i></i><i></i><i></i><i></i></div>';

const BASE = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: var(--paper); color: var(--ink); font: 500 16px/1.4 var(--body); overflow: hidden; }
  h1, h2, h3 { font-family: var(--headline); font-weight: 800; letter-spacing: -0.02em; }
  b { font-weight: 700; }
  .mono { font-family: var(--mono); }
  .stripes { display: flex; flex-direction: column; }
  .stripes i { display: block; height: 5px; }
  .stripes i:nth-child(1) { background: var(--cream); }
  .stripes i:nth-child(2) { background: var(--terracotta); }
  .stripes i:nth-child(3) { background: var(--dailies); }
  .stripes i:nth-child(4) { background: var(--sightline); }
  .top { background: var(--tool); }
  .shape { width: 18px; height: 18px; flex: none; --mark-bg: var(--paper); }
  .card { background: var(--chip); border-radius: 16px; }
  .eyebrow { font-size: 14px; font-weight: 700; color: var(--muted); }
  .muted { color: var(--muted); }
  .pill { display: inline-flex; align-items: center; gap: 6px; border: 2px solid var(--ink); border-radius: 22px; padding: 3px 12px; font-size: 14px; font-weight: 700; white-space: nowrap; }
  .tag { display: inline-flex; align-items: center; gap: 6px; background: var(--paper); border: 1px solid var(--line); border-radius: 10px; padding: 3px 10px; font-size: 14px; white-space: nowrap; }
  .status { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 700; white-space: nowrap; }
  .gold { background: var(--tool); color: var(--on-tool); border-color: var(--tool); }
`;

function banner() {
  /* A short piece of a run: the step to do now beside its checklist. */
  const row = (mark, text, word) => `<div class="line ${word.toLowerCase()}">${shape(mark)}<span>${text}</span><b>${word}</b></div>`;
  return `<style>
    .top { height: 282px; position: relative; color: var(--on-tool); padding: 52px 80px 0; }
    .name { display: flex; align-items: center; gap: 22px; }
    .name svg { width: 92px; height: 92px; }
    h1 { font-size: 104px; line-height: 1.05; }
    h2 { font-size: 40px; line-height: 1.2; margin-top: 22px; }
    .piece { position: absolute; right: 80px; top: 36px; width: 456px; height: 212px; display: grid; grid-template-columns: 172px 1fr; gap: 10px; padding: 12px; background: var(--paper); color: var(--ink); border-radius: 18px; }
    .step { display: flex; flex-direction: column; align-items: flex-start; justify-content: space-between; background: var(--tool); color: var(--on-tool); border-radius: 12px; padding: 14px; }
    .step .status { font-size: 17px; --mark-bg: var(--tool); }
    .step h3 { font-size: 26px; line-height: 1.15; }
    .step .done { background: var(--on-tool); color: var(--tool); border-radius: 22px; padding: 6px 18px; font-size: 17px; font-weight: 700; }
    .lines { display: grid; grid-template-rows: repeat(4, 1fr); }
    .line { display: flex; align-items: center; gap: 8px; padding: 0 8px; font-size: 17px; white-space: nowrap; border-radius: 10px; }
    .line b { margin-left: auto; font-size: 15px; color: var(--muted); }
    .line.now { background: var(--tool); color: var(--on-tool); font-weight: 700; --mark-bg: var(--tool); }
    .line.now b { color: var(--on-tool); }
    .line.now .shape { --mark-bg: var(--tool); }
    .under { display: flex; justify-content: space-between; align-items: center; gap: 40px; padding: 22px 80px 0; }
    .under p { font-size: 21px; line-height: 1.45; max-width: 900px; color: var(--muted); }
    .under .row { display: flex; gap: 10px; }
    .under .pill { font-size: 16px; padding: 6px 16px; }
  </style>
  <div class="top"><div class="name">${MARK}<h1>Flightdeck</h1></div><h2>Fly it by hand. Then put it on autopilot.</h2>
    <div class="piece"><div class="step"><span class="status">${shape('working')}Do this now</span><h3>Start the deploy</h3><span class="done">✓ Done</span></div>
      <div class="lines">${row('done', 'Merge the branch', 'Done')}${row('done', 'Tests are green', 'Done')}${row('working', 'Start the deploy', 'Now')}${row('empty', 'Check the site', 'Next')}</div></div></div>${STRIPES}
  <div class="under"><p>Turn your team's processes into checklists you run and prove. Then your AI assistant builds skills from them, and Flightdeck flags the ones a new version changes.</p>
    <div class="row"><span class="pill">Checklist</span><span class="pill">Run</span><span class="pill">Skill</span></div></div>`;
}

function loop() {
  const cards = [
    ['01', 'Write', 'The process as a <b>checklist</b>: a question per box, phases, gates, roles.'],
    ['02', 'Practice', 'Try the draft on the <b>real run screen</b>. Nothing is recorded.'],
    ['03', 'Publish', 'A <b>frozen version</b>. Runs always point at the exact one they used.'],
    ['04', 'Run', 'The team <b>flies it</b>. One recorder, everyone watching, every answer kept.'],
    ['05', 'Learn', '<b>Corrections</b>, how runs go and the flight plan, from real runs.']
  ].map(([n, t, p], i) => `<div class="card step" style="left:${44 + i * 244}px"><span class="eyebrow">${n}</span><h2>${t}</h2><p>${p}</p></div>` +
    (i < 4 ? `<span class="next" style="left:${262 + i * 244}px">→</span>` : '')).join('');
  return `<style>
    .step { position: absolute; top: 90px; width: 216px; height: 220px; padding: 20px; }
    .step h2 { font-size: 34px; line-height: 1.15; margin: 4px 0 8px; }
    .step p { font-size: 15px; }
    .next { position: absolute; top: 182px; font-size: 22px; color: var(--muted); }
    svg.lines { position: absolute; inset: 0; }
    .back { position: absolute; top: 37px; left: 306px; width: 500px; text-align: center; font-size: 16px; color: var(--muted); }
    .foot { position: absolute; left: 44px; top: 342px; }
    .foot h3 { font-size: 21px; }
    .foot h3 span { font: 500 17px var(--body); color: var(--muted); }
    .foot p { margin-top: 6px; color: var(--muted); }
    .foot .status { vertical-align: -4px; }
    .skill { position: absolute; left: 930px; top: 368px; width: 320px; font-size: 15px; color: var(--muted); }
  </style>${STRIPES}
  <svg class="lines" width="1280" height="450" viewBox="0 0 1280 450" fill="none" stroke="var(--ink)" stroke-width="2" stroke-dasharray="8 6" aria-hidden="true">
    <path d="M1128 90V46H816"/><path d="M296 46H152V84"/><path d="M144 76l8 9 8-9" stroke-dasharray="none"/>
    <path d="M884 310v46h264"/><path d="M1140 348l9 8-9 8" stroke-dasharray="none"/></svg>
  <p class="back">a step done differently becomes a <b style="color:var(--ink)">correction</b> for the next version</p>
  ${cards}
  <div class="foot"><h3>The checklist <span>says what to do ·</span> the run <span>records what happened ·</span> the skill <span>gives AI the steps</span></h3>
    <p>A new version flags the skills it changes: <span class="status" style="color:var(--ink);font-size:16px">${shape('needs')}Needs an update</span></p></div>
  <p class="skill">3 clean runs and a sign-off: your AI assistant builds a <b style="color:var(--ink)">skill</b> from the brief</p>`;
}

function features() {
  const card = (label, title, text, art) => `<section class="card"><span class="eyebrow">${label}</span><h2>${title}</h2><p>${text}</p><div class="art">${art}</div></section>`;
  const who = (t) => `<span class="who">${t}</span>`;
  return `<style>
    .grid { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: repeat(4, 280px); gap: 16px; padding: 24px 28px 0; }
    .card { padding: 20px 22px; display: flex; flex-direction: column; }
    .card h2 { font-size: 24px; line-height: 1.2; margin: 2px 0 6px; }
    .card p { font-size: 15px; line-height: 1.45; color: var(--muted); }
    .art { margin-top: auto; background: var(--paper); border-radius: 10px; padding: 12px 14px; min-height: 100px; display: flex; flex-direction: column; justify-content: center; gap: 8px; }
    .art .row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 14px; }
    .art .tag { background: var(--chip); }
    .art .shape { --mark-bg: var(--paper); }
    .art .tight { flex-wrap: nowrap; gap: 6px; }
    .tight .tag { font-size: 13px; padding-inline: 8px; }
    .gatebar { background: var(--ink); color: var(--paper); border-radius: 10px; padding: 8px 12px; }
    .gatebar .row .shape { --mark-bg: var(--ink); }
    .gatebar .mono { font-size: 13px; }
    .who { width: 34px; height: 34px; border: 2px solid var(--ink); border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 700; }
    .bar { height: 12px; border: 2px solid var(--ink); border-radius: 6px; background: var(--chip); flex: 1; overflow: hidden; }
    .bar i { display: block; height: 100%; background: var(--tool); }
    .child { margin-left: 36px; border: 1px dashed var(--ink); border-radius: 10px; padding: 6px 10px; justify-content: space-between; }
    .parent { border: 1px solid var(--line); border-radius: 10px; padding: 6px 10px; justify-content: space-between; }
  </style>${STRIPES}<div class="grid">` + [
    card('Gates', 'Checklists with teeth', 'Nothing after a <b>gate</b> opens until someone passes it, and it approves exactly what it says. Change the commit mid-run and every step tied to it comes back.',
      `<div class="gatebar"><div class="row">${shape('gate')}<b>Gate · Ready to deploy</b></div><div class="mono">approves deploy of d9d8514 to production</div></div>
       <div class="row"><span class="tag">Must do</span><span class="tag">↻ re-check: commit changed</span></div>`),
    card('Together', 'One recorder, everyone watching', 'One person checks steps; everyone else follows on their own screen and adds notes and screenshots. Two saves at once never overwrite each other.',
      `<div class="row">${who('CN')}${who('BO')}${who('AL')}<span><b>Casey</b> is recording · 2 watching</span></div>
       <div class="row"><span class="tag">note</span><span class="tag">screenshot.png</span><span class="tag">copy kept to compare</span></div>`),
    card('Step types', 'Steps that know their tools', 'Each step has a type that asks for the evidence that matters (a build number, a PR link, a decision), only where the checklist requires it.',
      `<div class="row mono"><span class="tag">jenkins.job</span><span class="tag">bitbucket.pr</span><span class="tag">jira.issue</span></div>
       <div class="row mono"><span class="tag">run.command</span><span class="tag">decide</span><span class="tag">review</span><span class="tag">+ your own</span></div>`),
    card('Jira', 'Jira, the way it really is', 'Point it at your real workflow: a transition Jira can\'t make won\'t publish, and checking one asks for its required fields, filled in from the run where it can.',
      `<div class="row"><span class="tag">In Review</span>→<span class="tag"><b>Done</b></span></div>
       <div class="row"><span>Resolution *</span><span class="tag mono">Fixed</span><span class="muted">· Release *</span><span class="tag mono">v2026.10.16</span></div>`),
    card('Time', 'Time, tracks and pauses', 'Clock times, deadlines and "within 2 hours" get badges, a day timeline and reminders. Split a phase into parallel tracks; paused time never counts.',
      `<div class="row"><span class="tag mono">14:02</span><span class="tag mono">⏱ due 12:29</span><span class="tag">paused 8 min</span></div>
       <div class="row"><span class="bar" style="flex:none;width:72%"><i style="width:100%"></i></span></div>
       <div class="row"><span class="bar" style="flex:none;width:48%"><i style="width:100%"></i></span></div>`),
    card('Linked runs', 'Processes inside processes', 'A step can start another process as a linked run, passing on what it needs. The step is checked only when that run completes.',
      `<div class="row parent"><span>Check in the release notes</span><span class="status">${shape('waiting')}Waiting</span></div>
       <div class="row child"><span>└ <b>Check in code</b> v1 · <span class="mono">^commit</span></span><span class="status">${shape('working')}Working</span></div>`),
    card('Run details', 'Values that flow', 'A step can <b>set</b> a run detail: the merge records the release tag, and every later <span class="mono">^tag</span> uses it. Correct it and those steps come back.',
      `<div class="row tight"><span class="tag">Merge the release branch</span><span>sets</span><span class="tag mono gold">^tag = v2026.10.16</span></div>
       <div class="row muted">→ deploy job &nbsp;→ release notes &nbsp;→ Jira fix version</div>`),
    card('Insights', 'Runs that teach the checklist', 'Every block, re-check and "did it differently" is kept. How runs go shows time per phase, the steps that go off-script, and who\'s never held a role.',
      `<div class="row"><span style="width:52px">Prep</span><span class="bar"><i style="width:30%"></i></span><span class="mono">18m</span></div>
       <div class="row"><span style="width:52px">Deploy</span><span class="bar"><i style="width:70%"></i></span><span class="mono">41m</span></div>
       <div class="row">Off-script: Feature flags done differently in 3 of 8 runs</div>`)
  ].join('') + '</div>';
}

function folder() {
  const P = '<span class="pill">People</span>', A = '<span class="pill">AI assistant</span>', F = '<span class="pill gold">Flightdeck</span>', O = '<span class="pill">Other apps</span>';
  const rows = [
    ['people.json', P, 'who\'s on the team, with the folder owner and backup owner'],
    ['maps/drafts/', P + A, 'checklists being written'],
    ['publications/', F, 'published versions, frozen'],
    ['staged/', F, 'staged versions that only test runs use'],
    ['runs/', F, 'every run: answers, each window\'s notes, attached files'],
    ['validations/', P, 'sign-offs that a version is ready for a skill'],
    ['corrections/', P, 'decisions on corrections, each written once'],
    ['followups/', P, 'what became of each follow-up, written once'],
    ['step-types/', P + A, 'your own step types'],
    ['proposals/', P + A + O, 'planned runs, waiting for a person to start them'],
    ['proposed/', A, 'draft changes, waiting to be applied or declined'],
    ['skills/', A, 'older skill registrations'],
    ['skill-registrations/', A, 'flightdeck skill register writes one file per revision'],
    ['jira/workflows.json', A, 'your real Jira workflows, with required fields'],
    ['reports/', O, 'reports from tools that did a step\'s work'],
    ['report-decisions/', P, 'the recorder\'s accept or decline on each report'],
    ['.flightdeck/', '', 'skills and instructions for your AI assistant (flightdeck install)']
  ].map(([f, w, t]) => `<div class="line"><span class="mono">${f}</span><span class="writers">${w}</span><span class="muted">${t}</span></div>`).join('');
  return `<style>
    .card { margin: 20px 28px 0; padding: 18px 26px; }
    header { display: flex; align-items: center; justify-content: space-between; }
    h2 { font-size: 30px; line-height: 1.2; }
    .keys { display: flex; gap: 8px; }
    .team { margin: 4px 0 6px; font-size: 15px; }
    .team .mono { font-weight: 700; margin-right: 8px; }
    .line { display: grid; grid-template-columns: 180px 290px 1fr; align-items: center; height: 32px; border-top: 1px solid var(--line); padding-left: 16px; font-size: 14px; line-height: 1.25; }
    .line .mono { font-size: 14px; }
    .line .muted { font-size: 13.5px; }
    .writers { display: flex; gap: 6px; }
    .writers .pill, .keys .pill { font-size: 13px; padding: 1px 10px; }
    footer { margin-top: 8px; font-size: 14px; color: var(--muted); }
  </style>${STRIPES}<div class="card"><header><h2>The team folder</h2><div class="keys">${P}${A}${F}${O}</div></header>
    <p class="team"><span class="mono">Team /</span><span class="muted">a shared folder: OneDrive, SharePoint, or any synced folder</span></p>${rows}
    <footer>Every file has one writer, and shared ones save only over the version you opened. People publish, stage, run and sign off in the app; Flightdeck writes those files for them.</footer></div>`;
}

function skillsTraced() {
  const step = (title, sub) => `<div class="step${sub ? ' changed' : ''}">${shape('empty')}<span>${sub ? '<b>' + title + '</b><small>' + sub + '</small>' : title}</span></div>`;
  const skill = (name, mark, word, follows) => `<div class="skill"><div><b>${name}</b><span class="status">${shape(mark)}${word}</span></div><small>${follows}</small></div>`;
  return `<style>
    .card { position: absolute; top: 40px; height: 310px; padding: 18px 20px; }
    .left { left: 28px; width: 450px; } .right { left: 544px; width: 428px; }
    .head { display: flex; justify-content: space-between; align-items: center; }
    h2 { font-size: 26px; line-height: 1.2; margin: 2px 0 8px; }
    .step { display: flex; gap: 12px; padding: 9px 12px; border-radius: 10px; font-size: 15px; }
    .step .shape { margin-top: 1px; }
    .step small { display: block; font-size: 14px; }
    .changed { background: var(--tool); color: var(--on-tool); --mark-bg: var(--tool); }
    .arrow { position: absolute; left: 478px; top: 160px; width: 66px; text-align: center; font-size: 14px; font-weight: 700; color: var(--muted); }
    .arrow i { display: block; font-style: normal; font-size: 30px; color: var(--ink); line-height: 1; }
    .skill { background: var(--paper); border-radius: 10px; padding: 10px 14px; margin-top: 10px; }
    .skill div { display: flex; justify-content: space-between; align-items: center; }
    .skill b { font-size: 17px; }
    .skill small { display: block; font-size: 14px; color: var(--muted); }
    .skill small b { font-size: 14px; color: var(--ink); }
    .brief { position: absolute; left: 28px; top: 366px; width: 944px; height: 184px; background: var(--bar); color: var(--cream); border: 1px solid var(--line); border-radius: 16px; padding: 16px 20px; }
    .brief .eyebrow { color: var(--bar-hint); }
    .brief p { font: 500 13.5px/1.65 var(--mono); }
    .brief b { color: var(--tool); }
    .brief .in { padding-left: 2ch; }
  </style>${STRIPES}
  <div class="card left"><div class="head"><span class="eyebrow">Process</span><span><span class="tag">v1</span> → <span class="tag gold">v2 published</span></span></div>
    <h2>Production release</h2>
    ${step('Merge the release branch to master')}${step('Start the production deploy job', 'changed in v2: 25 minutes, and when to type the ticket number')}${step('Approve the deploy in Jenkins')}${step('New pods stay up with no restarts')}</div>
  <div class="arrow"><i>→</i>Skills<br>checked</div>
  <div class="card right"><span class="eyebrow">Registered skills</span>
    ${skill('release-deploy', 'needs', 'Needs an update', 'follows v1 · steps: merge, <b>deploy job</b>')}
    ${skill('release-notes', 'needs', 'Needs an update', 'follows v1 · the whole process')}
    ${skill('pr-opener', 'done', 'Current', 'follows Check in code v1 · not affected')}</div>
  <div class="brief"><span class="eyebrow">Update brief (abridged) · one click to copy for your AI assistant</span>
    <p># Update the skill <b>release-deploy</b> (0.4.0)</p>
    <p>It was built from Production release v1. The process is now v2.</p>
    <p>- <b>jenkins</b> changed.</p>
    <p class="in">Before: expect: 20m · note: The job asks for the ticket number partway through.</p>
    <p class="in">Now: expect: 25m · note: The job stops at stage 5 and asks for the release ticket number. Type it exactly as it appears in Jira.</p></div>`;
}

function trace() {
  const cards = [
    ['1', 'Prove it', '3 clean runs of one published version.'],
    ['2', 'Sign off', 'The owner, or the backup owner while they\'re away, for that exact version.'],
    ['3', 'Brief', 'One click copies everything your AI assistant needs.'],
    ['4', 'Register', 'The skill\'s source, version, and the steps it follows.'],
    ['5', 'Stay in step', 'A new version flags the skills it affects.']
  ].map(([n, t, p]) => `<div class="card one"><span class="n">${n}</span><h2>${t}</h2><p>${p}</p></div>`).join('');
  const state = (mark, word, what) => `<span class="pill">${shape(mark)}${word} · ${what}</span>`;
  return `<style>
    .row { display: grid; grid-template-columns: repeat(5, 1fr); gap: 14px; padding: 28px 28px 0; }
    .one { height: 228px; padding: 20px; }
    .n { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; background: var(--tool); color: var(--on-tool); font-weight: 700; }
    h2 { font-size: 23px; line-height: 1.2; margin: 14px 0 6px; }
    .one p { font-size: 15px; color: var(--muted); }
    .states { margin: 16px 28px 0; padding: 18px 20px; display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; }
    .states .eyebrow { margin-right: 8px; }
    .states .pill { background: var(--paper); }
  </style>${STRIPES}<div class="row">${cards}</div>
  <div class="card states"><span class="eyebrow">Skill status</span>${state('done', 'Current', 'nothing to do')}${state('empty', 'Note version', 'its steps didn\'t change')}${state('needs', 'Needs an update', 'brief with before and after')}${state('stuck', 'Check it', 'can\'t be matched')}</div>`;
}

function safe() {
  const cards = [
    ['Private', 'Nothing leaves your machine', 'No network requests, nothing loaded from the internet. Fonts and code are inside the file.'],
    ['Simple', 'No server, no accounts', 'Your data is files in a folder you already control.'],
    ['Safe saves', 'Saves that check first', 'Two computers saving a run never overwrite each other. Drafts save only over the version you opened.'],
    ['Sync', 'Built for OneDrive', 'Folders that sync a minute late are expected. A gate means passed for this commit, never a live lock.'],
    ['Careful', 'A careful command', 'No dependencies, nothing runs on install, atomic writes, never replaces a newer copy.'],
    ['For everyone', 'Accessible', 'Every control labeled, errors next to their field, shortcuts you can turn off, full keyboard use.']
  ].map(([l, t, p]) => `<div class="card one"><span class="eyebrow">${l}</span><h2>${t}</h2><p>${p}</p></div>`).join('');
  return `<style>
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(2, 180px); gap: 16px; padding: 28px 28px 0; }
    .one { padding: 18px 20px; }
    h2 { font-size: 23px; line-height: 1.2; margin: 2px 0 8px; }
    .one p { font-size: 15px; color: var(--muted); }
  </style>${STRIPES}<div class="grid">${cards}</div>`;
}

module.exports = { BASE, DRAWINGS: { banner, loop, features, folder, 'skills-traced': skillsTraced, trace, safe } };
