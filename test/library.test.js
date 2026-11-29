// The library view (3.0): every checklist read into one shape, what links to what, what looks alike across checklists, and
// the design tips a draft gets. Advice only: nothing here blocks publishing.
'use strict';
const assert = require('assert');
const { load, rule, run, example } = require('./harness');
const PF = load(), L = PF.library, M = PF.map;
const same = (a, b, m) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m);

const md = (head, lines) => ['---'].concat(head, ['---', '']).concat(lines).join('\n') + '\n';
const pubOf = (text, version) => ({ info: { version: version || 1, folder: 'v' + (version || 1) + '-abcd' }, map: M.parse(text), types: {} });
const RELEASE = md(['process: release', 'title: Release', 'context: version, env', 'roles: lead, qa'], [
  '## Scope · DO-CONFIRM {#scope}',
  '- [ ] {jira.search} The release has stories @lead {#stories}', '  query: project = PAY AND fixVersion = ^version ORDER BY rank', '  results: at least 1',
  '- [ ] {run.process} Validate each story @qa {#validate}', '  process: story-check', '  version: 3', '  carry: version',
  '- [ ] {jenkins.job} Deploy ^version to ^env @lead {#deploy}', '  job: deploy-prod',
  '## Gate: Release approved · owner @lead {#approved}', '  approves: release of ^version to ^env', '']);
const CLEANUP = md(['process: cleanup', 'title: Sprint cleanup', 'context: fix_version'], [
  '## Look · DO-CONFIRM {#look}',
  '- [ ] {jira.search} Stories in the version {#in}', '  query: PROJECT  =  PAY and FIXVERSION = ^fix_version', '  results: any',
  '- [ ] {jenkins.job} Run the deploy job {#job}', '  job: Deploy-Prod',
  '## Gate: Done {#done}', '  approves: Release of ^fix_version to   ^target', '']);
const STORY = md(['process: story-check', 'title: Story check', 'context: version'], ['## Check · READ-DO {#check}', '- [ ] {confirm} Read the story ^version {#read}', '']);

function procs() {
  return [
    { id: 'release', latest: pubOf(RELEASE, 4), draft: null, draftChanged: false, skills: [{ skill: { name: 'release-runner', implements: 4, steps: ['stories'] }, status: { s: 'current' } }] },
    { id: 'cleanup', latest: null, draft: { file: 'cleanup.md', md: CLEANUP }, draftChanged: true, skills: [] },
    { id: 'story-check', latest: pubOf(STORY, 3), draft: null, draftChanged: false, skills: [] }
  ];
}

rule('A query is compared as Jira reads it: case, spacing, detail names and ORDER BY don\'t count; quoted values do', () => {
  assert.strictEqual(L.normQuery('project = PAY AND fixVersion = ^version ORDER BY rank'), 'project = pay and fixversion = ^?');
  assert.strictEqual(L.normQuery('PROJECT  =  PAY and FIXVERSION = ^fix_version'), 'project = pay and fixversion = ^?');
  assert.strictEqual(L.normQuery('status IN (Done,"In Review")'), 'status in (done, "In Review")');
  assert.notStrictEqual(L.normQuery('summary ~ "Login"'), L.normQuery('summary ~ "login"'), 'a quoted value is kept as written');
  assert.strictEqual(L.normQuery('project = "PAY'), null, 'a query that doesn\'t lex is never "the same"');
  assert.strictEqual(L.normApproves('Release of **^fix_version** to   ^target'), 'release of ^? to ^?');
});

rule('Inspect: each checklist normalized with its steps, searches, gates, children and pins, types and skills; a draft that differs is listed as a draft', () => {
  const lib = L.inspect(procs(), []);
  same(lib.checklists.map(c => c.process + ':' + c.source + ':' + c.version), ['release:publication:4', 'cleanup:draft:null', 'story-check:publication:3']);
  const rel = lib.checklists[0];
  same(rel.context, [{ name: 'version', type: 'text' }, { name: 'env', type: 'text' }]);
  same(rel.searches, [{ step: 'stories', query: 'project = PAY AND fixVersion = ^version ORDER BY rank', filter: null, normalized: 'project = pay and fixversion = ^?', results: 'at least 1', site: 'jira-base-url' }]);
  same(rel.children, [{ step: 'validate', process: 'story-check', version: 3, pass: [], carry: ['version'] }]);
  same(rel.gates, [{ id: 'approved', phase: 'scope', title: 'Release approved', implicit: false, owner: 'lead', approves: 'release of ^version to ^env', pattern: 'release of ^? to ^?' }]);
  same(rel.types, ['jira.search', 'run.process', 'jenkins.job']);
  same(rel.skills, [{ name: 'release-runner', implements: 4, steps: ['stories'], status: 'current' }]);
  same(lib.usedBy, [{ process: 'story-check', by: { process: 'release', source: 'publication', step: 'validate', version: 3 } }]);
  same(lib.stepTypes.find(t => t.id === 'jenkins.job').usedBy, [{ process: 'release', source: 'publication', steps: ['deploy'] }, { process: 'cleanup', source: 'draft', steps: ['job'] }]);
  assert.strictEqual(lib.completeness.complete, true);
});

rule('Overlaps are candidates with a reason: the same normalized JQL, the same type and fields, the same gate approves pattern; never within one checklist', () => {
  const lib = L.inspect(procs(), []);
  same(lib.overlaps.map(o => o.kind + ': ' + o.reason + ': ' + o.items.map(x => x.process + '#' + x.id).join(' ')), [
    'search: same normalized JQL: release#stories cleanup#in',
    'step: same type and fields: release#deploy cleanup#job',
    'gate: same gate approves pattern: release#approved cleanup#done']);
  const p = procs(); p[1].draft.md = p[1].draft.md.replace('{#done}', '{#done}').replace('cleanup', 'release').replace('Sprint cleanup', 'Release');
  p[1].id = 'release';
  assert.strictEqual(L.inspect([p[0], p[1]], []).overlaps.length, 0, 'a draft and its own publication are one checklist');
  const mine = L.forProcess(lib, 'cleanup');
  same(mine.similar.map(x => x.kind + ' ' + x.mine + ' ~ ' + x.process + '#' + x.id), ['search in ~ release#stories', 'step job ~ release#deploy', 'gate done ~ release#approved']);
  same(L.forProcess(lib, 'story-check').usedBy.map(e => e.by.process + '#' + e.by.step + ' v' + e.by.version), ['release#validate v3']);
});

rule('An incomplete read never reads as "nothing similar": the unread parts are named and the note says overlaps can\'t be ruled out', () => {
  const lib = L.inspect(procs(), [{ process: 'payments', path: 'publications/payments/v2-x/', why: 'couldn\'t be read' }]);
  assert.strictEqual(lib.completeness.complete, false);
  same(lib.completeness.unread, [{ process: 'payments', path: 'publications/payments/v2-x/', why: 'couldn\'t be read' }]);
  assert.ok(/can't be ruled out/.test(lib.completeness.note));
  const f = L.forProcess(lib, 'story-check');
  assert.ok(!f.complete && /can't be ruled out/.test(f.note));
  assert.ok(L.lints(STORY, { library: lib, process: 'story-check' }).some(t => t.id === 'library-unread'), 'the draft tips say it too');
});

const ids = (text, o) => L.lints(text, o).map(t => t.id + (t.ref ? '#' + t.ref : ''));
const tip = (text, id, o) => L.lints(text, o).filter(t => t.id === id).map(t => t.text);

rule('Tip: a search with an explicit results: any that reads like a readiness check', () => {
  const t = md(['process: x', 'title: X'], ['## S {#s}', '- [ ] {jira.search} No open blockers {#b}', '  query: priority = Blocker', '  results: any', '- [ ] {jira.search} List the stories {#l}', '  query: a = 1', '  results: any', '- [ ] {jira.search} No open bugs {#n}', '  query: a = 2', '  results: none', '- [ ] {jira.search} No open tasks {#u}', '  query: a = 3', '']);
  same(ids(t).filter(x => /^results-any/.test(x)), ['results-any#b'], 'collecting facts, a real rule and a left-out results: line get nothing');
  assert.strictEqual(tip(t, 'results-any')[0], 'Step "No open blockers" {#b} has results: any, so it passes whatever the search finds, yet it reads like a readiness check ("No open blockers"). Say what must be true, like results: none or results: at least 1, or word it as collecting facts.');
});

rule('Tip: one confirm over a whole collection suggests one result per item, and points to {for.each}', () => {
  const t = md(['process: x', 'title: X'], ['## S {#s}', '- [ ] {confirm} Each blocker is grouped by owner {#g}', '- [ ] {confirm} All stories are done {#a}', '- [ ] {confirm} Tag the release {#t}', '- [ ] {jira.issue} Every ticket linked {#j}', '']);
  same(ids(t).filter(x => /^whole-set/.test(x)), ['whole-set#g', 'whole-set#a']);
  assert.ok(/^Step "All stories are done" \{#a\} confirms a whole set at once \("All stories…"\)\. One check can't show which items were looked at\. Give each item its own result: a \{for\.each\} step that starts one run per item, or one step per item when the list is short and fixed\.$/.test(tip(t, 'whole-set')[1]), tip(t, 'whole-set')[1]);
});

rule('Tip: a verdict not on a decide step or a gate', () => {
  const t = md(['process: x', 'title: X'], ['## S {#s}', '- [ ] {confirm} Mark the release READY or NOT READY {#v}', '- [ ] {decide} READY or NOT READY {#d}', '  options: READY, NOT READY', '- [ ] {review} Approve the design doc {#r}', '- [ ] {communicate} Share the go/no-go call {#c}', '- [ ] {confirm} Approve the change {#p}', '- [ ] {confirm} Ready the servers {#lower}', '']);
  same(ids(t).filter(x => /^verdict/.test(x)), ['verdict#v', 'verdict#c', 'verdict#p']);
  assert.ok(/^Step "Mark the release READY or NOT READY" \{#v\} reads like a verdict \("READY"\), but as a \{confirm\} step a run records only that it was checked, not which way it went\. Make it a \{decide\} step with the choices, or a named gate when a person approves it\.$/.test(tip(t, 'verdict')[0]), tip(t, 'verdict')[0]);
});

rule('Tip: runs: solo with more than one role at work; declared roles and run details nobody uses', () => {
  const t = md(['process: x', 'title: X', 'runs: solo', 'roles: lead, qa, spare', 'context: version, ticket, unused, made'], ['## S {#s}', '- [ ] {confirm} Check ^version @lead {#a}', '- [ ] {confirm} Note it @qa {#b}', '  link: https://example.com/^ticket', '- [ ] {confirm} Make it {#m}', '  sets: made', '## Gate: G · owner @lead {#g}', '']);
  same(ids(t).filter(x => /^(solo|unused)/.test(x)), ['solo-roles', 'unused-role', 'unused-detail']);
  same(tip(t, 'unused-role'), ['The role @spare is declared but no step or gate uses it. Use it or take it out of roles.']);
  same(tip(t, 'unused-detail'), ['The run detail ^unused is asked for at the start but no step, gate or condition uses it. Use it or take it out of context.']);
  assert.strictEqual(tip(t, 'solo-roles')[0], 'This checklist says runs: solo, but its steps and gates use 2 roles (@lead, @qa). If more than one person does the work, take out runs: solo. A solo run that hands a report to someone is fine.');
  const linked = t.replace('- [ ] {confirm} Make it {#m}', '- [ ] {run.process} Hand off {#h}\n  process: other\n- [ ] {confirm} Make it {#m}');
  assert.ok(!ids(linked).some(x => x === 'unused-detail'), 'a linked step without carry: passes every detail its child has');
});

rule('Tip: a search or gate another checklist already has, named with where', () => {
  const lib = L.inspect(procs(), []);
  const t = CLEANUP;
  same(L.lints(t, { library: lib, process: 'cleanup' }).filter(x => x.id === 'duplicate').map(x => x.text), [
    'Step "Stories in the version" {#in} runs the same search as Release {#stories}. If both need it, consider one shared checklist both link to; otherwise say in a note how they differ.',
    'Gate "Done" approves the same thing as Release {#approved}. Check whether one approval should serve both.']);
  assert.ok(!L.lints(t, {}).some(x => x.id === 'duplicate' || x.id === 'library-unread'), 'without the library, no duplicate tip and no claim');
});

rule('A role or run detail named with pattern characters never stops the tips: each name is matched as written', () => {
  const t = md(['process: x', 'title: X', 'roles: lead(, qa', 'context: env(, tag'], ['## S {#s}', '- [ ] {confirm} Check ^tag @qa {#a}', '']);
  let got; assert.doesNotThrow(() => { got = ids(t); });
  assert.ok(got.every(x => /^(unused-role|unused-detail)$/.test(x)), JSON.stringify(got));
});

rule('Tip: a verdict on a step that records which way it went (a required choice or yes/no) is no misplaced verdict', () => {
  const t = md(['process: x', 'title: X'], ['## S {#s}', '- [ ] {review} Review the READY or NOT READY verdict {#r}', '  document: https://example.com/d', '  require: verdict',
    '- [ ] {review} Review the READY call {#o}', '  document: https://example.com/d', '- [ ] {confirm} Say READY or NOT READY {#y}', '  evidence: yes-no', '- [ ] {review} Approve: READY {#all}', '  require: all', '']);
  same(ids(t).filter(x => /^verdict/.test(x)), ['verdict#o'], 'a review whose verdict isn\'t required can still be checked without one');
});

rule('Inspect: a draft with a line Flightdeck doesn\'t understand keeps what it read, and the library says it\'s partial', () => {
  const p = procs(); p[1].draft.md = CLEANUP.replace('## Gate: Done {#done}', 'stray line\n## Gate: Done {#done}');
  const lib = L.inspect(p, []);
  assert.ok(lib.checklists.some(c => c.process === 'cleanup' && c.source === 'draft' && c.searches.length === 1), 'what it read is kept');
  assert.strictEqual(lib.completeness.complete, false);
  same(lib.completeness.unread.map(u => u.process + ' ' + u.path), ['cleanup maps/drafts/cleanup.md']);
  assert.ok(/Line \d+/.test(lib.completeness.unread[0].why), lib.completeness.unread[0].why);
  same(L.inspect(p, [{ process: 'cleanup', path: 'maps/drafts/cleanup.md', why: 'named already' }]).completeness.unread.length, 1, 'named once');
});

rule('Inspect: versions that clash leave a checklist out, so the library says it\'s partial; a type that isn\'t known is neither built-in nor the team\'s', () => {
  const p = procs(); p[0] = { id: 'release', latest: null, all: [], clashes: [4], draft: null, draftChanged: false, skills: [] };
  const lib = L.inspect(p, []);
  assert.strictEqual(lib.completeness.complete, false);
  same(lib.completeness.unread.map(u => u.process + ' ' + u.path), ['release publications/release/']);
  assert.ok(/v4/.test(lib.completeness.unread[0].why), lib.completeness.unread[0].why);
  const q = procs(); q[0].clashes = [2];
  assert.strictEqual(L.inspect(q, []).completeness.complete, true, 'an older clash under a usable latest leaves nothing out');
  const r = procs(); r[1].draft.md = CLEANUP.replace('{jenkins.job} Run the deploy job', '{t100} Run the deploy job');
  const c = L.inspect(r, []).checklists.find(x => x.process === 'cleanup');
  same([c.types.indexOf('t100'), c.teamTypes.indexOf('t100'), c.unknownTypes], [-1, -1, ['t100']]);
});

rule('Design tips are advice: a checklist with every tip still publishes', () => {
  const t = md(['process: x', 'title: X', 'runs: solo', 'roles: lead, qa'], ['## S · READ-DO {#s}', '- [!] {confirm} All stories are READY @lead {#a}', '- [ ] {jira.search} No blockers @qa {#b}', '  query: a = 1', '  results: any', '']);
  assert.ok(L.lints(t).length >= 4);
  same(M.check(M.parse(t), {}).blockers, []);
});

// Route tips (4.2): a family of checklists read as one view, drafts first, then each process's latest version.
const REVIEW = md(['process: review', 'title: Review', 'context: verdict:choice(approved|needs-work)', 'result: verdict'], [
  '## Review · DO-CONFIRM {#r}', '- [ ] {decide} Ready? {#verdict}', '  options: approved, needs-work', '  sets: verdict=decision', '']);
/* A parent: its linked step's own lines, then later phases (each line of a phase as written). */
const parent = (link, later) => md(['process: ship', 'title: Ship', 'context: service, outcome:choice(approved|needs-work|rejected)'],
  ['## Start · READ-DO {#start}', '- [ ] {run.process} Review it {#rev}', '  process: review'].concat(link, ['## Gate: Reviewed {#g1}'], later || [], ['']));
const LATER = (cond) => ['## Rework · READ-DO {#rework}', '  only when ' + cond, '- [ ] {confirm} Rework it {#fix}', '## Gate: Done {#g2}'];
const draftOf = (id, text) => ({ file: id + '.md', md: text });
/* The view from drafts and publications ({ id: [version, text] }), with what couldn't be read. */
const view = (drafts, pubs, unread) => {
  const processes = Object.keys(pubs || {}).map(id => {
    const all = (Array.isArray(pubs[id][0]) ? pubs[id] : [pubs[id]]).map(([v, text]) => ({ ok: true, info: { version: v, folder: 'v' + v + '-abcd', mapHash: PF.util.hash(text) }, map: M.parse(text), types: {} }));
    return { process: id, index: PF.publish.index(all), pubs: all };
  });
  return L.routeIndex(L.entriesOf({ processes, drafts: Object.keys(drafts || {}).map(id => draftOf(id, drafts[id])) }), unread || []);
};
const routes = (a) => a.tips.map(t => t.id + ':' + (t.ref || '') + ':' + (/"(approved|needs-work|rejected|deferred)"/.exec(t.text) || [])[1]);

rule('Route tip: a result the child returns that no parent accepts or routes on; none when every result is accepted', () => {
  const gap = view({ ship: parent(['  accepts: approved']), review: REVIEW });
  same(routes(L.routeAdvice(gap, 'review', REVIEW)), ['unused-child-result:verdict:needs-work']);
  assert.ok(/no checklist that starts this one accepts it/.test(L.routeAdvice(gap, 'review', REVIEW).tips[0].text) && /Add it to accepts: on Ship's step "Review it" \{#rev\}, or import the result/.test(L.routeAdvice(gap, 'review', REVIEW).tips[0].text));
  same(L.routeAdvice(view({ ship: parent(['  accepts: approved, needs-work']), review: REVIEW }), 'review', REVIEW).tips, []);
  same(L.routeAdvice(view({ ship: parent([]), review: REVIEW }), 'review', REVIEW).tips, [], 'no accepts: counts any Completed run, whatever it returned');
  same(L.routeAdvice(view({ review: REVIEW }), 'review', REVIEW), { tips: [], complete: true, note: L.ROUTE_NOTE.complete, problems: [] }, 'a checklist nothing starts returns its result to no one');
});

rule('Route tip: the shipped service-change family has a route for every result and a source for every condition', () => {
  const sc = example('maps/drafts/service-change.md'), cr = example('maps/drafts/change-review.md');
  const ix = view({ 'service-change': sc, 'change-review': cr });
  same([L.routeAdvice(ix, 'change-review', cr), L.routeAdvice(ix, 'service-change', sc)].map(a => [a.tips, a.complete]), [[[], true], [[], true]]);
});

rule('Route tip: an imported result routes only on what a later condition tells apart; is set routes on none, and another step\'s detail counts for nothing', () => {
  const imp = ['  accepts: approved', '  sets: outcome=result'];
  same(L.routeAdvice(view({ ship: parent(imp, LATER('^outcome is needs-work')), review: REVIEW }), 'review', REVIEW).tips, [], 'is needs-work routes on needs-work');
  same(L.routeAdvice(view({ ship: parent(imp, LATER('^outcome is not approved')), review: REVIEW }), 'review', REVIEW).tips, []);
  same(routes(L.routeAdvice(view({ ship: parent(imp, LATER('^outcome is set')), review: REVIEW }), 'review', REVIEW)), ['unused-child-result:verdict:needs-work']);
  /* ^outcome comes from an earlier step that starts another checklist; this link's own sets: is not where the value comes from. */
  const other = md(['process: ship', 'title: Ship', 'context: outcome:choice(approved|needs-work|rejected)'], ['## Start · READ-DO {#start}',
    '- [ ] {run.process} Audit it {#audit}', '  process: audit', '  accepts: approved', '  sets: outcome=result',
    '- [ ] {run.process} Review it {#rev}', '  process: review', '  accepts: approved', '  sets: outcome=result', '## Gate: Reviewed {#g1}'].concat(LATER('^outcome is needs-work'), ['']));
  same(routes(L.routeAdvice(view({ ship: other, review: REVIEW, audit: REVIEW.replace('process: review', 'process: audit') }), 'review', REVIEW)), ['unused-child-result:verdict:needs-work']);
});

rule('Route tip: a loop counts only what it accepts; a link pinned to a version starts that version, which takes nothing in the draft unless it is this very text', () => {
  const loop = md(['process: ship', 'title: Ship', 'context: service'], ['## Each · READ-DO {#each}', '- [ ] {for.each} Review each {#each-rev}', '  process: review', '  items: item', '  accepts: approved', '## Gate: Reviewed {#g1}', '']);
  same(routes(L.routeAdvice(view({ ship: loop, review: REVIEW }), 'review', REVIEW)), ['unused-child-result:verdict:needs-work']);
  /* v1 is another text: the link starts v1, so nothing in this draft is taken, and the words say what it's set to. */
  const older = REVIEW.replace('title: Review', 'title: Review it');
  const pin = L.routeAdvice(view({ ship: parent(['  version: 1']), review: REVIEW }, { review: [1, older] }), 'review', REVIEW);
  same(routes(pin), ['unused-child-result:verdict:approved', 'unused-child-result:verdict:needs-work']);
  assert.ok(/is set to version: 1, so it doesn't start this draft/.test(pin.tips[0].text), pin.tips[0].text);
  /* v1 is this very text (the draft is unchanged since it was published): the link starts it and takes what it accepts. */
  const v2 = REVIEW.replace('approved|needs-work', 'approved|needs-work|deferred').replace('options: approved, needs-work', 'options: approved, needs-work, deferred');
  const pinNow = (link, kind) => view({ ship: kind ? kind(link) : parent(link), review: v2 }, { review: [[1, REVIEW], [2, v2]] });
  same(L.routeAdvice(pinNow(['  version: 2', '  accepts: approved, needs-work, deferred']), 'review', v2).tips, [], 'a migrated pin covers every result it accepts');
  const part = L.routeAdvice(pinNow(['  version: 2', '  accepts: approved, needs-work']), 'review', v2);
  same(routes(part), ['unused-child-result:verdict:deferred']);
  assert.ok(/Add it to accepts: on Ship's step/.test(part.tips[0].text), part.tips[0].text);
  const each = (link) => md(['process: ship', 'title: Ship', 'context: service'], ['## Each · READ-DO {#each}', '- [ ] {for.each} Review each {#each-rev}', '  process: review', '  items: item'].concat(link, ['## Gate: Reviewed {#g1}', '']));
  same(L.routeAdvice(pinNow(['  version: 2', '  accepts: approved, needs-work, deferred'], each), 'review', v2).tips, [], 'a pinned loop too');
  /* The pinned version couldn't be read: it may be this text, so what it takes isn't known. */
  const unread = L.routeAdvice(view({ ship: parent(['  version: 2', '  accepts: approved']), review: v2 }, { review: [[1, REVIEW], [2, v2]] }, [{ path: 'publications/review/v2-abcd/', kind: 'unreadable', why: 'denied' }]), 'review', v2);
  same([unread.tips, unread.complete, unread.problems.map(x => x.path)], [[], false, ['publications/review/v2-abcd/']]);
});

rule('Route tip: a draft stands for its process, even over a published version that says otherwise; without a draft the latest version does', () => {
  const all = parent(['  accepts: approved, needs-work']), one = parent(['  accepts: approved']);
  same(L.routeAdvice(view({ ship: all, review: REVIEW }, { ship: [1, one] }), 'review', REVIEW).tips, [], 'the draft accepts both');
  same(routes(L.routeAdvice(view({ ship: one, review: REVIEW }, { ship: [1, all] }), 'review', REVIEW)), ['unused-child-result:verdict:needs-work'], 'the draft is what the next version will be');
  same(routes(L.routeAdvice(view({ review: REVIEW }, { ship: [[1, all], [2, one]] }), 'review', REVIEW)), ['unused-child-result:verdict:needs-work'], 'no draft: the latest version');
  /* The text checked (the open editor's) stands for its own draft. */
  const edited = REVIEW.replace('approved|needs-work', 'approved|needs-work|rejected').replace('options: approved, needs-work', 'options: approved, needs-work, rejected');
  same(routes(L.routeAdvice(view({ ship: all, review: REVIEW }), 'review', edited)), ['unused-child-result:verdict:rejected']);
});

rule('Route tip: a condition on a linked run\'s result that none of its results can pass; a held result, a pinned version\'s results and a detail people fill in all count', () => {
  const ship = (cond, link) => parent((link || ['  accepts: approved']).concat(['  sets: outcome=result']), LATER(cond));
  const never = L.routeAdvice(view({ review: REVIEW }), 'ship', ship('^outcome is rejected'));
  same(never.tips.map(t => [t.id, t.at, t.ref]), [['unavailable-condition-value', 'checklist', null]]);
  assert.ok(/Phase "Rework" \{#rework\} applies only when \^outcome is rejected/.test(never.tips[0].text) && /approved or needs-work/.test(never.tips[0].text), never.tips[0].text);
  same(L.routeAdvice(view({ review: REVIEW }), 'ship', ship('^outcome is needs-work')).tips, [], 'needs-work holds the step, and is still imported');
  same(L.routeAdvice(view({ review: REVIEW }), 'ship', ship('^outcome is not set')).tips, [], 'true before the result comes back');
  const v1 = REVIEW.replace('approved|needs-work', 'approved|rejected').replace('options: approved, needs-work', 'options: approved, rejected');
  same(L.routeAdvice(view({ review: REVIEW }, { review: [1, v1] }), 'ship', ship('^outcome is rejected', ['  version: 1', '  accepts: approved'])).tips, [], 'v1 returns rejected');
  const step = md(['process: ship', 'title: Ship', 'context: outcome:choice(approved|needs-work|rejected)'], ['## Start · READ-DO {#start}', '- [ ] {run.process} Review it {#rev}', '  process: review', '  accepts: approved', '  sets: outcome=result', '## Gate: G {#g1}',
    '## Later · READ-DO {#later}', '- [ ] {confirm} Escalate {#esc}', '  only when ^outcome is rejected', '## Gate: G2 {#g2}', '']);
  same(L.routeAdvice(view({ review: REVIEW }), 'ship', step).tips.map(t => [t.id, t.at, t.ref]), [['unavailable-condition-value', 'step', 'esc']]);
  const free = md(['process: ship', 'title: Ship', 'context: risk:choice(low|high)'], ['## Start · READ-DO {#start}', '  only when ^risk is high', '- [ ] {confirm} Look {#look}', '## Gate: G {#g1}', '']);
  same(L.routeAdvice(view({}), 'ship', free), { tips: [], complete: true, note: L.ROUTE_NOTE.complete, problems: [] }, 'a detail people fill in can hold any value');
});

rule('Route tips: what couldn\'t be read leaves out only the tips that need it, and says so; a tip from what was read stays', () => {
  const both = (unread) => {
    const ix = view({ ship: parent(['  accepts: approved']), review: REVIEW }, {}, unread);
    return [L.routeAdvice(ix, 'review', REVIEW), L.routeAdvice(ix, 'ship', parent(['  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected')))];
  };
  const fine = both([]);
  same(fine.map(a => [a.tips.length, a.complete]), [[1, true], [1, true]]);
  /* Another draft couldn't be read: it may start review too, so no parent can be ruled out; review's own draft still reads. */
  const lost = both([{ path: 'maps/drafts/other.md', kind: 'unreadable', why: 'couldn\'t be read' }]);
  same(lost.map(a => [a.tips.map(t => t.id), a.complete, a.note, a.problems]), [[[], false, L.ROUTE_NOTE.skipped, [{ path: 'maps/drafts/other.md', kind: 'unreadable', why: 'couldn\'t be read' }]], [['unavailable-condition-value'], true, L.ROUTE_NOTE.complete, []]]);
  same(both([{ path: 'publications/', why: 'couldn\'t be listed' }]).map(a => [a.tips.length, a.complete]), [[0, false], [1, true]]);
  /* The child's draft couldn't be read: nothing it returns is known, and no published version stands in for it. */
  const gone = L.routeAdvice(view({ ship: parent(['  accepts: approved']) }, { review: [1, REVIEW] }, [{ path: 'maps/drafts/review.md', why: 'couldn\'t be read' }]), 'ship', parent(['  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected')));
  same([gone.tips, gone.complete], [[], false]);
  /* A draft with a line this copy can't read proves nothing about its routes. */
  const broken = view({ ship: parent(['  accepts: approved'], LATER('^nowhere is set')), review: REVIEW });
  assert.ok(M.parse(parent([], LATER('^nowhere is set'))).errors.length, 'a condition on a detail it doesn\'t list is a line it can\'t read');
  same([L.routeAdvice(broken, 'review', REVIEW).tips, L.routeAdvice(broken, 'review', REVIEW).problems.map(x => [x.path, x.kind])], [[], [['maps/drafts/ship.md', 'malformed']]]);
  /* A file the drafts loader never reads (a README beside them) is no evidence either way. */
  same(both([{ path: 'maps/drafts/README.txt', kind: 'link', why: 'a link' }]).map(a => [a.tips.length, a.complete]), [[1, true], [1, true]]);
});

rule('Route tips: what a known link takes stays taken when another checklist couldn\'t be read; only a result left over waits on it', () => {
  const ix = view({ ship: parent(['  accepts: approved, needs-work']), review: REVIEW }, {}, [{ path: 'maps/drafts/other.md', kind: 'unreadable', why: 'couldn\'t be read' }]);
  same([L.routeAdvice(ix, 'review', REVIEW).tips, L.routeAdvice(ix, 'review', REVIEW).complete], [[], true]);
});

rule('Route tips: each skipped tip names what it needed, with the problem kinds other apps already read', () => {
  const cond = parent(['  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected'));
  /* The child has neither a draft nor a version. */
  same(L.routeAdvice(view({}), 'ship', cond).problems.map(x => [x.path, x.kind]), [['maps/drafts/review.md', 'nofile']]);
  /* A pinned version that isn't there. */
  const pin9 = parent(['  version: 9', '  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected'));
  same(L.routeAdvice(view({}, { review: [1, REVIEW] }), 'ship', pin9).problems.map(x => [x.path, x.kind]), [['publications/review/', 'nofile']]);
  /* Two versions share the top number: which one is latest can't be told. */
  const clash = view({}, { review: [[1, REVIEW], [1, REVIEW.replace('title: Review', 'title: Review again')]] });
  same(L.routeAdvice(clash, 'ship', cond).problems.map(x => [x.path, x.kind]), [['publications/review/', 'conflict']]);
  /* The text checked can't be read in full itself. */
  same(L.routeAdvice(view({}), 'ship', cond.replace('title: Ship', 'title: Ship\nformat: flightdeck-checklist/99'), 'maps/drafts/ship.md').problems.map(x => [x.path, x.kind]), [['maps/drafts/ship.md', 'newer']]);
});

rule('Route tips: an unread higher version leaves the latest unknown, while a version: pin to a version that reads still counts', () => {
  const v1 = REVIEW, v2Unread = [{ path: 'publications/review/v2-ffff/', kind: 'unreadable', why: 'couldn\'t be read' }];
  const latest = parent(['  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected'));
  const atV1 = parent(['  version: 1', '  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected'));
  same(L.routeAdvice(view({}, { review: [1, v1] }), 'ship', latest).tips.map(t => t.id), ['unavailable-condition-value'], 'v1 is the latest: the tip');
  const a = L.routeAdvice(view({}, { review: [1, v1] }, v2Unread), 'ship', latest);
  same([a.tips, a.problems.map(x => x.path)], [[], ['publications/review/v2-ffff/']], 'v2 may be the latest, and may return rejected');
  same(L.routeAdvice(view({}, { review: [1, v1] }, v2Unread), 'ship', atV1).tips.map(t => t.id), ['unavailable-condition-value'], 'pinned to v1, which reads');
});

rule('Route tips: a version: line that isn\'t a version number proves nothing, and a link that can\'t take the child counts for nothing', () => {
  const cond = (pin) => parent(['  version: ' + pin, '  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected'));
  ['1e0', '01', '1.0'].forEach((pin) => {
    assert.ok(M.check(M.parse(cond(pin)), {}).blockers.some(b => /should be a version number/.test(b)), pin + ' is a blocker');
    same(L.routeAdvice(view({}, { review: [1, REVIEW] }), 'ship', cond(pin)).tips, [], pin);
  });
  same(L.routeAdvice(view({}, { review: [1, REVIEW] }), 'ship', cond('1')).tips.map(t => t.id), ['unavailable-condition-value'], 'version: 1 is v1');
  /* Incoming: a parent pinned to a version that isn't a number can't start this draft, so nothing it says is taken. */
  const bad = view({ ship: parent(['  version: 01', '  accepts: approved, needs-work']), review: REVIEW }, { review: [1, REVIEW] });
  same(routes(L.routeAdvice(bad, 'review', REVIEW)), ['unused-child-result:verdict:approved', 'unused-child-result:verdict:needs-work']);
  /* accepts: that names nothing, and an import into a detail that can't hold every result, are blockers on the parent. */
  same(routes(L.routeAdvice(view({ ship: parent(['  accepts: ,']), review: REVIEW }), 'review', REVIEW)), ['unused-child-result:verdict:approved', 'unused-child-result:verdict:needs-work']);
  const narrow = md(['process: ship', 'title: Ship', 'context: outcome:choice(approved|needs-work)'], ['## Start · READ-DO {#start}', '- [ ] {run.process} Review it {#rev}', '  process: review', '  accepts: approved', '  sets: outcome=result', '## Gate: G {#g1}'].concat(LATER('^outcome is needs-work'), ['']));
  const three = REVIEW.replace('approved|needs-work', 'approved|needs-work|rejected').replace('options: approved, needs-work', 'options: approved, needs-work, rejected');
  same(L.routeAdvice(view({ ship: narrow, review: REVIEW }), 'review', REVIEW).tips, [], 'it fits two results and routes on needs-work');
  same(routes(L.routeAdvice(view({ ship: narrow, review: three }), 'review', three)), ['unused-child-result:verdict:approved', 'unused-child-result:verdict:needs-work', 'unused-child-result:verdict:rejected'], '^outcome can\'t hold rejected, so the link can\'t start this draft');
  /* A child whose result no decision sets returns nothing, so it proves no condition impossible (its own checks say so). */
  const noDecision = REVIEW.replace('  sets: verdict=decision\n', '');
  same(L.routeAdvice(view({ review: noDecision }), 'ship', parent(['  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected'))).tips, []);
});

rule('Route tips: the checklist\'s own process: line says who it is, whatever its file or the name it was asked by', () => {
  const ix = view({ ship: parent(['  accepts: approved']), review: REVIEW });
  same(routes(L.routeAdvice(ix, 'filename', REVIEW)), ['unused-child-result:verdict:needs-work']);
});

rule('Route tips: drafts or versions the app kept from an earlier read prove nothing; another process\'s versions that can\'t be read leave a version: pin standing', () => {
  const failed = [{ path: 'maps/drafts/', kind: 'unreadable', why: 'couldn\'t be listed' }];
  const kept = L.routeIndex(L.entriesOf({ drafts: [draftOf('ship', parent(['  accepts: approved'])), draftOf('review', REVIEW)] }), failed, { staleDrafts: failed });
  same([L.routeAdvice(kept, 'review', REVIEW).tips, L.routeAdvice(kept, 'review', REVIEW).complete], [[], false], 'the parent kept from before may have changed');
  const cond = parent(['  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected'));
  same(L.routeAdvice(L.routeIndex(L.entriesOf({ drafts: [draftOf('review', REVIEW)] }), failed, { staleDrafts: failed }), 'ship', cond).tips, [], 'nor the child kept from before');
  const pubs = (unread) => {
    const all = [{ ok: true, info: { version: 1, folder: 'v1-abcd', mapHash: 'h' }, map: M.parse(REVIEW), types: {} }];
    return L.routeIndex(L.entriesOf({ processes: [{ process: 'review', index: PF.publish.index(all), pubs: all }] }), unread);
  };
  /* The app keeps the versions it read before when publications/ fails: that one problem stands for all of them. */
  const root = [{ path: 'publications/', kind: 'unreadable', why: 'couldn\'t be listed' }];
  const atV1 = parent(['  version: 1', '  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected'));
  same(L.routeAdvice(pubs(root), 'ship', cond).tips, [], 'the latest kept from before may not be the latest now');
  same(L.routeAdvice(pubs(root), 'ship', atV1).tips, [], 'publications/ itself couldn\'t be read');
  const other = [{ path: 'publications/check-in/', kind: 'unreadable', why: 'couldn\'t be listed' }];
  same(L.routeAdvice(pubs(other), 'ship', atV1).tips.map(t => t.id), ['unavailable-condition-value'], 'v1 was read, and another process failed');
});

rule('Route tips: a parent pinned to a version is told what it\'s set to and to check its whole accepts: after moving it, never what that version takes or starts', () => {
  const three = REVIEW.replace('approved|needs-work', 'approved|needs-work|rejected').replace('options: approved, needs-work', 'options: approved, needs-work, rejected');
  const told = (ix) => L.routeAdvice(ix, 'review', three).tips.map(t => t.text);
  /* v1 reads and takes everything (no accepts:); v9 isn't there at all. Neither is simulated against the draft. */
  [view({ ship: parent(['  version: 1']), review: three }, { review: [1, REVIEW] }), view({ ship: parent(['  version: 9', '  accepts: approved']), review: three })].forEach((ix) => {
    const tips = told(ix);
    same(tips.length, 3, 'a pinned link takes nothing of this draft');
    tips.forEach((t) => {
      assert.ok(/is set to version: \d, so it doesn't start this draft\. Once this one is published, move that link to the new version and check its whole accepts: list/.test(t), t);
      assert.ok(!/takes it already|starts v\d|Add it to accepts: on|add it to accepts: there/.test(t), t);
    });
  });
});

rule('Route tips: a result or link publishing refuses proves nothing either way', () => {
  const cond = (link, child) => [L.routeAdvice(view({ review: child || REVIEW }), 'ship', parent(link.concat(['  sets: outcome=result']), LATER('^outcome is rejected'))).tips.map(t => t.id)];
  const gap = (link, child) => routes(L.routeAdvice(view({ ship: parent(link), review: child || REVIEW }), 'review', child || REVIEW));
  same(cond(['  accepts: approved']), [['unavailable-condition-value']], 'control: a sound link and result');
  same(gap(['  accepts: approved']), ['unused-child-result:verdict:needs-work'], 'control');
  /* The child's result as publishing refuses it: not a {decide} step, options that aren't the result's, or a second writer. */
  const confirm = REVIEW.replace('{decide} Ready?', '{confirm} Ready?');
  const options = REVIEW.replace('options: approved, needs-work', 'options: needs-work, approved');
  const writer = REVIEW.replace('## Review · DO-CONFIRM {#r}', '## Review · DO-CONFIRM {#r}\n- [ ] {confirm} Note it {#note}\n  sets: verdict');
  [confirm, options, writer].forEach((child) => {
    assert.ok(M.check(M.parse(child), {}).blockers.length, 'a blocker on the child');
    same(cond(['  accepts: approved'], child), [[]], child);
    same(L.routeAdvice(view({ ship: parent(['  accepts: approved']), review: child }), 'review', child).tips, [], child);
  });
  /* The link as publishing refuses it: accepts: twice, the child's own result passed to it, or the detail it imports passed on. */
  const twice = ['  accepts: approved, approved'], passes = ['  accepts: approved', '  pass: verdict=^outcome'];
  [twice, passes].forEach((link) => same(cond(link), [[]], link.join(' ')));
  same(gap(twice), ['unused-child-result:verdict:approved', 'unused-child-result:verdict:needs-work'], 'accepts: twice takes nothing');
  assert.ok(/Fix Ship's step "Review it"/.test(L.routeAdvice(view({ ship: parent(twice), review: REVIEW }), 'review', REVIEW).tips[0].text));
  /* A loop that imports a result, or accepts twice, takes nothing. */
  const loop = (lines) => md(['process: ship', 'title: Ship', 'context: outcome:choice(approved|needs-work)'], ['## Each · READ-DO {#each}', '- [ ] {for.each} Review each {#each-rev}', '  process: review', '  items: item'].concat(lines, ['## Gate: Reviewed {#g1}', '']));
  same(routes(L.routeAdvice(view({ ship: loop(['  accepts: approved, needs-work']), review: REVIEW }), 'review', REVIEW)), [], 'control: the loop accepts both');
  same(routes(L.routeAdvice(view({ ship: loop(['  accepts: approved, needs-work', '  sets: outcome=result']), review: REVIEW }), 'review', REVIEW)).length, 2);
  same(routes(L.routeAdvice(view({ ship: loop(['  accepts: approved, needs-work, needs-work']), review: REVIEW }), 'review', REVIEW)).length, 2);
  /* Every other line of the link publishing refuses, each alone: a pass: entry it can't read, a detail the child doesn't
     have, a source this checklist doesn't list, a fixed value the child's detail can't hold, the same detail given twice,
     and the result imported twice. Each makes a blocker on the step, and the step then takes nothing and proves nothing. */
  const typedChild = REVIEW.replace('context: verdict:choice(approved|needs-work)', 'context: verdict:choice(approved|needs-work), count:number');
  const refused = [
    [['  accepts: approved', '  pass: oops'], REVIEW],
    [['  accepts: approved', '  pass: missing=fixed'], REVIEW],
    [['  accepts: approved', '  pass: verdictx=^nowhere'], REVIEW],
    [['  accepts: approved', '  carry: nowhere'], REVIEW],
    [['  accepts: approved', '  pass: count=many'], typedChild],
    [['  accepts: approved', '  carry: service', '  pass: service=^service'], REVIEW],
    [['  accepts: approved', '  sets: outcome=result, outcome=result'], REVIEW]
  ];
  refused.forEach(([link, child]) => {
    const pm = M.parse(parent(link));
    assert.ok(M.blockedSteps(pm, { children: () => ({ map: M.parse(child), title: 'Review', version: '1', latest: true }) }).some(x => x.id === 'rev'), 'publishing refuses ' + link.join(' '));
    same(gap(link, child), ['unused-child-result:verdict:approved', 'unused-child-result:verdict:needs-work'], link.join(' '));
    const withSets = link.some(l => /sets:/.test(l)) ? link : link.concat(['  sets: outcome=result']);
    same(L.routeAdvice(view({ review: child }), 'ship', parent(withSets, LATER('^outcome is rejected'))).tips, [], link.join(' '));
  });
  /* The child's decision: the same binding twice, or a choice whose words hold a | (options: approved|needs-work is one
     choice, not the two the result has). */
  const bound = REVIEW.replace('  sets: verdict=decision', '  sets: verdict=decision, verdict=decision');
  const piped = md(['process: review', 'title: Review', 'context: verdict:choice(a|b|c)', 'result: verdict'], ['## Review · DO-CONFIRM {#r}', '- [ ] {decide} Ready? {#verdict}', '  options: a|b, c', '  sets: verdict=decision', '']);
  [bound, piped].forEach((child) => {
    same(cond(['  accepts: a'], child), [[]], child);
    same(L.routeAdvice(view({ ship: parent(['  accepts: a']), review: child }), 'review', child).tips, [], child);
  });
  /* A loop's pass: as publishing refuses it: an entry it can't read, a detail the child doesn't have, or carry:. */
  [['  accepts: approved, needs-work', '  pass: oops'], ['  accepts: approved, needs-work', '  pass: missing=item:key'], ['  accepts: approved, needs-work', '  carry: outcome']].forEach((lines) =>
    same(routes(L.routeAdvice(view({ ship: loop(lines), review: REVIEW }), 'review', REVIEW)).length, 2, lines.join(' ')));
  /* A linked step with no process: starts nothing, and one naming its own checklist is a blocker: no tip, nothing missing. */
  const none = parent(['  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected')).replace('  process: review\n', '');
  same(L.routeAdvice(view({}), 'ship', none), { tips: [], complete: true, note: L.ROUTE_NOTE.complete, problems: [] });
  const self = REVIEW.replace('context: verdict:choice(approved|needs-work)', 'context: verdict:choice(approved|needs-work), again:choice(approved|needs-work|rejected)')
    .replace('  sets: verdict=decision', '  sets: verdict=decision\n- [ ] {run.process} Again {#again}\n  process: review\n  accepts: approved\n  sets: again=result\n## Gate: G {#g0}\n## Later · READ-DO {#later}\n  only when ^again is rejected\n- [ ] {confirm} Late {#late}');
  assert.ok(!M.parse(self).errors.length, M.parse(self).errors.map(e => e.msg).join());
  same(L.routeAdvice(view({}), 'review', self).tips, [], 'a link to itself takes nothing and proves nothing');
});

rule('Route tips: two versions linked steps need from one process folder are both named', () => {
  const two = md(['process: ship', 'title: Ship', 'context: a:choice(approved|needs-work|rejected), b:choice(approved|needs-work|rejected)'], ['## Start · READ-DO {#start}',
    '- [ ] {run.process} Review v3 {#r3}', '  process: review', '  version: 3', '  accepts: approved', '  sets: a=result',
    '- [ ] {run.process} Review v5 {#r5}', '  process: review', '  version: 5', '  accepts: approved', '  sets: b=result', '## Gate: G {#g1}',
    '## Later · READ-DO {#later}', '  only when ^a is rejected', '- [ ] {confirm} One {#one}', '  only when ^b is rejected', '## Gate: G2 {#g2}', '']);
  const raw = L.routeAdvice(view({}, { review: [1, REVIEW] }), 'ship', two).problems, got = PF.appjson.problemUnion([raw], true);
  same(got.map(x => [x.path, x.kind]), [['publications/review/', 'nofile']]);
  assert.ok(/review v3/.test(got[0].why) && /review v5/.test(got[0].why), got[0].why);
  same(PF.appjson.problemUnion([raw, raw.slice().reverse()], true), got, 'each reason once, however many lists say it');
});

rule('Route tips: a newer format is said as newer, even with a line this copy can\'t read', () => {
  const cond = parent(['  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected'));
  const newer = cond.replace('title: Ship', 'title: Ship\nformat: flightdeck-checklist/99');
  same(L.routeAdvice(view({}), 'ship', newer + 'Something this copy can\'t read\n', 'maps/drafts/ship.md').problems.map(x => x.kind), ['newer']);
  same(L.routeAdvice(view({}), 'ship', cond + 'Something this copy can\'t read\n', 'maps/drafts/ship.md').problems.map(x => x.kind), ['malformed'], 'control');
});

rule('Route tips read what the loaders read: a draft named .md counts, a file beside the versions doesn\'t, a version folder does', () => {
  same([L.draftInput('maps/drafts/.md'), L.draftInput('maps/drafts/a.MD'), L.draftInput('maps/drafts/README.txt'), L.draftInput('maps/drafts/sub/a.md')], [true, true, false, false]);
  same([L.routeInput('publications'), L.routeInput('publications/review/'), L.routeInput('publications/review/v1-torn/'), L.routeInput('publications/review/v1-torn/map.md'),
    L.routeInput('publications/ambient/README.txt'), L.routeInput('publications/review/notes'), L.routeInput('publications/ambient/v0-other')], [true, true, true, true, false, false, false]);
  /* The loaders' own tests (repo's loadDrafts and loadPublications): what they'd read is what route tips take. */
  same(['.md', 'a.MD', 'README.txt'].map(PF.util.isDraftFile), [true, true, false]);
  same(['v1-torn', 'v0-other', 'v01-x', 'notes'].map(PF.publish.isVersionFolder), [true, false, true, false]);
  const unread = (path) => [{ path, kind: 'skipped', why: 'too large' }];
  const ix = (u) => view({ ship: parent(['  accepts: approved, needs-work']), review: REVIEW }, {}, u);
  same([L.routeAdvice(ix(unread('maps/drafts/.md')), 'review', REVIEW).complete, L.routeAdvice(ix(unread('publications/ambient/README.txt')), 'review', REVIEW).complete], [true, true], 'what is known still covers both');
  const gap = (u) => L.routeAdvice(view({ ship: parent(['  accepts: approved']), review: REVIEW }, {}, u), 'review', REVIEW);
  same([gap(unread('maps/drafts/.md')).tips.length, gap(unread('maps/drafts/.md')).complete], [0, false], '.md may start review too');
  same([gap(unread('publications/ambient/README.txt')).tips.length, gap(unread('publications/ambient/README.txt')).complete], [1, true], 'a README is no checklist');
  same([gap(unread('publications/ambient/v0-other')).tips.length, gap(unread('publications/ambient/v0-other')).complete], [1, true], 'a v0 folder is never a version');
});


rule('Route tips: a link that passes a team value counts as publishing judges it with the team values read; ones that couldn\'t be read leave out only the tips that need them', () => {
  const child = REVIEW.replace('context: verdict:choice(approved|needs-work)', 'context: verdict:choice(approved|needs-work), base');
  const tv = (values) => PF.teamValues.parse(JSON.stringify({ format: 'flightdeck-team-values/1', values }));
  const known = tv({ 'base-url': { value: 'https://example.com' } });
  const unread = [{ state: 'unreadable', doc: null, why: 'team-values.json couldn\'t be read (denied).' }, PF.teamValues.parse(JSON.stringify({ format: 'flightdeck-team-values/99', values: {} }))];
  const gap = (ship, teamValues) => L.routeAdvice(L.routeIndex(L.entriesOf({ drafts: [draftOf('ship', ship), draftOf('review', child)] }), [], { teamValues }), 'review', child);
  const link = (accepts) => parent(['  accepts: ' + accepts, '  pass: base=team:base-url']);
  same(routes(gap(link('approved'), known)), ['unused-child-result:verdict:needs-work'], 'control: a value the folder has');
  same(gap(link('approved, needs-work'), known).tips, [], 'control');
  /* A value the folder doesn't have, no team-values.json, or one that isn't valid: publishing refuses the link, so it takes nothing. */
  [tv({}), PF.teamValues.parse(null), PF.teamValues.parse('{ not json')].forEach((v) => {
    const a = gap(link('approved, needs-work'), v);
    same([routes(a).length, a.complete], [2, true], v.state);
    assert.ok(/Fix Ship's step "Review it"/.test(a.tips[0].text), a.tips[0].text);
  });
  /* Couldn't be read, or a newer Flightdeck wrote it: whether the link takes anything isn't known, and team-values.json is named. */
  unread.forEach((v) => {
    const a = gap(link('approved'), v);
    same([a.tips, a.complete, a.problems.map(x => [x.path, x.kind])], [[], false, [['team-values.json', v.state]]], v.state);
    same(routes(gap(parent(['  accepts: approved']), v)), ['unused-child-result:verdict:needs-work'], v.state + ': a link without a team value never waits on it');
  });
  /* The condition tip, on the parent's own link. */
  const cond = (teamValues) => L.routeAdvice(L.routeIndex(L.entriesOf({ drafts: [draftOf('review', child)] }), [], { teamValues }), 'ship',
    parent(['  accepts: approved', '  pass: base=team:base-url', '  sets: outcome=result'], LATER('^outcome is rejected')));
  same(cond(known).tips.map(t => t.id), ['unavailable-condition-value']);
  same([cond(tv({})).tips, cond(tv({})).complete], [[], true], 'publishing refuses the link: it has a blocker already');
  unread.forEach((v) => same([cond(v).tips, cond(v).complete, cond(v).problems.map(x => x.path)], [[], false, ['team-values.json']], v.state));
});

rule('Route tips: a published parent\'s link follows the pin its version saved, never another folder with that number or files that changed', () => {
  const shipText = parent(['  version: 1', '  accepts: approved, needs-work']), h = PF.util.hash(REVIEW);
  const pub = (v, folder, text, extra) => ({ ok: true, info: Object.assign({ version: v, folder, mapHash: PF.util.hash(text), typesHash: '00000000' }, extra || {}), map: M.parse(text), types: {} });
  const pinTo = (folder, mapHash) => ({ process: 'review', version: 1, folder, mapHash, typesHash: '00000000' });
  /* ship v1 is published, and saved its pin to review v1; the review draft is unchanged since review v1 was published. */
  const ix = (reviewFolder, saved, shipDraft) => {
    const ship = pub(1, 'v1-aaaa', shipText, { payload: { pins: { children: { rev: saved }, skills: {} } } }), rev = pub(1, reviewFolder, REVIEW);
    const processes = [{ process: 'ship', pubs: [ship], index: PF.publish.index([ship]) }, { process: 'review', pubs: [rev], index: PF.publish.index([rev]) }];
    return L.routeIndex(L.entriesOf({ processes, drafts: [draftOf('review', REVIEW)].concat(shipDraft ? [draftOf('ship', shipDraft)] : []) }), []);
  };
  same(L.routeAdvice(ix('v1-abcd', pinTo('v1-abcd', h)), 'review', REVIEW).tips, [], 'the folder and files it pinned are this text: both results taken');
  const other = L.routeAdvice(ix('v1-other', pinTo('v1-abcd', h)), 'review', REVIEW);
  same([routes(other).length, other.complete], [2, true], 'another folder numbered v1, even with the same text, isn\'t the one it pinned');
  same(routes(L.routeAdvice(ix('v1-abcd', pinTo('v1-abcd', 'ffffffff')), 'review', REVIEW)).length, 2, 'files that don\'t match the pin');
  /* A draft of ship has no saved pin: its version: line reads review v1, whatever folder holds it. */
  same(L.routeAdvice(ix('v1-other', pinTo('v1-abcd', h), shipText), 'review', REVIEW).tips, [], 'a draft parent reads its version: line');
});

rule('Route tips: a pin to an older version is told the version this text is published as, never to wait for one', () => {
  const v2 = REVIEW.replace('approved|needs-work', 'approved|needs-work|deferred').replace('options: approved, needs-work', 'options: approved, needs-work, deferred');
  [parent(['  version: 1', '  accepts: approved, needs-work']), md(['process: ship', 'title: Ship', 'context: service'], ['## Each · READ-DO {#each}', '- [ ] {for.each} Review each {#each-rev}', '  process: review', '  items: item', '  version: 1', '  accepts: approved', '## Gate: Reviewed {#g1}', ''])].forEach((ship) => {
    const ix = view({ ship, review: v2 }, { review: [[1, REVIEW], [2, v2]] }), tips = L.routeAdvice(ix, 'review', v2).tips.map(t => t.text);
    same(tips.length, 3, 'a pinned link takes nothing of this text');
    tips.forEach((t) => {
      assert.ok(/is set to version: 1, so it doesn't start this checklist as it is now, which is published as v2\. Move that link to version: 2 and check its whole accepts: list/.test(t), t);
      assert.ok(!/Once this one is published/.test(t), t);
    });
    /* Changed since v2: not published yet. */
    const edited = v2.replace('title: Review', 'title: Review again');
    L.routeAdvice(ix, 'review', edited).tips.forEach((t) => assert.ok(/so it doesn't start this draft\. Once this one is published, move that link to the new version/.test(t.text), t.text));
  });
});

rule('Route tip: results different parents accept together are all taken; a result neither takes still gets its tip', () => {
  const audit = (accepts) => parent(['  accepts: ' + accepts]).replace('process: ship', 'process: audit').replace('title: Ship', 'title: Audit');
  same(L.routeAdvice(view({ ship: parent(['  accepts: approved']), audit: audit('needs-work'), review: REVIEW }), 'review', REVIEW).tips, [], 'Ship takes approved, Audit needs-work');
  same(routes(L.routeAdvice(view({ ship: parent(['  accepts: approved']), audit: audit('approved'), review: REVIEW }), 'review', REVIEW)), ['unused-child-result:verdict:needs-work'], 'control: neither takes needs-work');
});

rule('Route tips: team-values.json its reader met no file at (lost) is unread, never a folder without team values; a problem list never decides it', () => {
  const child = REVIEW.replace('context: verdict:choice(approved|needs-work)', 'context: verdict:choice(approved|needs-work), base');
  const lost = Object.assign(PF.teamValues.parse(null), { lost: { path: 'team-values.json', kind: 'vanished', why: 'was listed, then gone before it could be read' } });
  const ix = (drafts, teamValues, unread) => L.routeIndex(L.entriesOf({ drafts: drafts.map(d => draftOf(d[0], d[1])) }), unread || [], { teamValues });
  const gap = L.routeAdvice(ix([['ship', parent(['  accepts: approved', '  pass: base=team:base-url'])], ['review', child]], lost), 'review', child);
  same([gap.tips, gap.complete, gap.problems.map(x => [x.path, x.kind])], [[], false, [['team-values.json', 'vanished']]]);
  const cond = L.routeAdvice(ix([['review', child]], lost), 'ship', parent(['  accepts: approved', '  pass: base=team:base-url', '  sets: outcome=result'], LATER('^outcome is rejected')));
  same([cond.tips, cond.complete, cond.problems.map(x => x.path)], [[], false, ['team-values.json']]);
  /* A malformed file is known as it is, whatever problem a reader noted for it. */
  const bad = L.routeAdvice(ix([['ship', parent(['  accepts: approved, needs-work', '  pass: base=team:base-url'])], ['review', child]], PF.teamValues.parse('{ not json'), [{ path: 'team-values.json', kind: 'malformed', why: 'team-values.json isn\'t valid JSON.' }]), 'review', child);
  assert.ok(bad.complete && /Fix Ship's step "Review it"/.test(bad.tips[0].text), 'malformed: publishing refuses the link, and so do the tips');
});

rule('Route tip: a loop that passes something no item can fill (? or a team value) takes nothing, and its words say so', () => {
  const child = REVIEW.replace('context: verdict:choice(approved|needs-work)', 'context: verdict:choice(approved|needs-work), base');
  const loop = (pass) => md(['process: ship', 'title: Ship', 'context: service'], ['## Each · READ-DO {#each}', '- [ ] {for.each} Review each {#each-rev}', '  process: review', '  items: item', '  accepts: approved, needs-work', '  pass: ' + pass, '## Gate: Reviewed {#g1}', '']);
  const tv = { state: 'unreadable', doc: null, why: 'team-values.json couldn\'t be read (denied).' };
  const advice = (pass, teamValues) => L.routeAdvice(L.routeIndex(L.entriesOf({ drafts: [draftOf('ship', loop(pass)), draftOf('review', child)] }), [], { teamValues }), 'review', child);
  same(advice('base=item:key').tips, [], 'control: every item has a key');
  /* Pinned to a version that couldn't be read: no version would let an item start. */
  const v1Unread = [{ path: 'publications/review/v1-abcd/', kind: 'unreadable', why: 'denied' }];
  const pinned = (pass) => L.routeAdvice(L.routeIndex(L.entriesOf({ drafts: [draftOf('ship', loop(pass).replace('  accepts:', '  version: 1\n  accepts:')), draftOf('review', child)] }), v1Unread, { teamValues: tv }), 'review', child);
  same([pinned('base=item:key').tips, pinned('base=item:key').complete], [[], false], 'control: an item can start, so the version it\'s pinned to matters');
  ['base=?', 'base=team:base-url'].forEach((pass) => {
    [advice(pass, tv), pinned(pass)].forEach((a, i) => {
      same([routes(a), a.complete], [['unused-child-result:verdict:approved', 'unused-child-result:verdict:needs-work'], true], pass + (i ? ', pinned' : '') + ': known, whatever team-values.json or the pinned version holds');
      assert.ok(/Fix Ship's loop "Review each" \{#each-rev\}: it passes base with \? or a team value, which a loop never fills, so none of its items can start\./.test(a.tips[0].text), a.tips[0].text);
    });
  });
});

rule('Route tip: a condition read from the child\'s draft says so; one read from its published version doesn\'t', () => {
  const cond = parent(['  accepts: approved', '  sets: outcome=result'], LATER('^outcome is rejected'));
  const draft = L.routeAdvice(view({ review: REVIEW }), 'ship', cond).tips[0].text, pub = L.routeAdvice(view({}, { review: [1, REVIEW] }), 'ship', cond).tips[0].text;
  assert.ok(/its draft \(maps\/drafts\/review\.md\) can only return approved or needs-work\. So once that draft is published, it never applies\./.test(draft), draft);
  assert.ok(/that can only be approved or needs-work\. So it never applies\./.test(pub) && !/draft/.test(pub), pub);
});

rule('Route tips: pin words never send a link to a version no pin can use, or ask it to move to the number it already has', () => {
  const v2 = REVIEW.replace('approved|needs-work', 'approved|needs-work|deferred').replace('options: approved, needs-work', 'options: approved, needs-work, deferred');
  const pub = (v, folder, text, extra) => ({ ok: true, info: Object.assign({ version: v, folder, mapHash: PF.util.hash(text), typesHash: '00000000' }, extra || {}), map: M.parse(text), types: {} });
  /* This text is published as v2, but two folders are numbered v2: no link can be pinned to it yet. */
  const all = [pub(1, 'v1-abcd', REVIEW), pub(2, 'v2-aaaa', v2), pub(2, 'v2-bbbb', v2)];
  const ix = L.routeIndex(L.entriesOf({ processes: [{ process: 'review', pubs: all, index: PF.publish.index(all) }], drafts: [draftOf('ship', parent(['  version: 1', '  accepts: approved, needs-work'])), draftOf('review', v2)] }), []);
  const clash = L.routeAdvice(ix, 'review', v2).tips.map(t => t.text);
  same(clash.length, 3, 'a pinned link takes nothing of this text');
  clash.forEach((t) => assert.ok(/which is published as v2\. No link can be pinned to v2 yet: two versions are numbered review v2 here/.test(t) && !/Move that link/.test(t), t));
  /* ship v1 is published and saved a pin to review v1 whose files no longer match: never "move version: 1 to version: 1". */
  const shipText = parent(['  version: 1', '  accepts: approved']), saved = { process: 'review', version: 1, folder: 'v1-abcd', mapHash: 'ffffffff', typesHash: '00000000' };
  const ship = pub(1, 'v1-aaaa', shipText, { payload: { pins: { children: { rev: saved }, skills: {} } } }), rev = pub(1, 'v1-abcd', REVIEW);
  const mis = L.routeIndex(L.entriesOf({ processes: [{ process: 'ship', pubs: [ship], index: PF.publish.index([ship]) }, { process: 'review', pubs: [rev], index: PF.publish.index([rev]) }], drafts: [draftOf('review', REVIEW)] }), []);
  const told = L.routeAdvice(mis, 'review', REVIEW).tips.map(t => t.text);
  same(told.length, 2, 'the broken pin takes nothing');
  /* Publishing Ship again is its own check (the link may not fit the v1 here now, or Ship's draft may have nothing new): the
     words ask for the link to be checked and updated first, never that publishing alone pins it. */
  told.forEach((t) => assert.ok(/is set to version: 1, but the pin it was published with can't be used \(its files don't match what was pinned \(v1-abcd\)\)\. The v1 here now is this checklist\. Check that link's whole accepts: list, and any result it imports and routes on, against what v1 returns and update it, then publish Ship again/.test(t) && !/Move that link|again to pin/.test(t), t));
  /* The saved v1 is gone and this text is v2: publishing ship as written can't pin v1, so it's told to move to v2, not to publish again. */
  const now = pub(2, 'v2-cccc', REVIEW);
  const moved = L.routeIndex(L.entriesOf({ processes: [{ process: 'ship', pubs: [ship], index: PF.publish.index([ship]) }, { process: 'review', pubs: [now], index: PF.publish.index([now]) }], drafts: [draftOf('review', REVIEW)] }), []);
  const words = L.routeAdvice(moved, 'review', REVIEW).tips.map(t => t.text);
  same(words.length, 2);
  words.forEach((t) => assert.ok(/can't be used \(v1-abcd isn't in this folder\), so it doesn't start this checklist as it is now, which is published as v2\. Move that link to version: 2/.test(t) && !/publish Ship again/i.test(t), t));
  /* Another folder numbered v2 couldn't be read: whether a link can be pinned to v2 isn't known, so the tips wait, naming it. */
  const v2Unread = [{ path: 'publications/review/v2-dddd/', kind: 'unreadable', why: 'denied' }];
  const unsure = L.routeAdvice(L.routeIndex(L.entriesOf({ processes: [{ process: 'ship', pubs: [ship], index: PF.publish.index([ship]) }, { process: 'review', pubs: [now], index: PF.publish.index([now]) }], drafts: [draftOf('review', REVIEW)] }), v2Unread), 'review', REVIEW);
  same([unsure.tips, unsure.complete, unsure.problems.map(x => x.path)], [[], false, ['publications/review/v2-dddd/']]);
  /* Control: one numbered v3 that couldn't be read says nothing about v2. */
  const v3Unread = [{ path: 'publications/review/v3-eeee/', kind: 'unreadable', why: 'denied' }];
  same(L.routeAdvice(L.routeIndex(L.entriesOf({ processes: [{ process: 'ship', pubs: [ship], index: PF.publish.index([ship]) }, { process: 'review', pubs: [now], index: PF.publish.index([now]) }], drafts: [draftOf('review', REVIEW)] }), v3Unread), 'review', REVIEW).tips.length, 2);
  /* Published as a number no version: line takes: told so, never to move to it. */
  const huge = pub(1000000, 'v1000000-dddd', REVIEW);
  const far = L.routeIndex(L.entriesOf({ processes: [{ process: 'review', pubs: [huge], index: PF.publish.index([huge]) }], drafts: [draftOf('ship', parent(['  version: 1', '  accepts: approved'])), draftOf('review', REVIEW)] }), []);
  L.routeAdvice(far, 'review', REVIEW).tips.forEach((t) => assert.ok(/No link can be pinned to v1000000 yet: a version: line takes a number of at most six digits\./.test(t.text) && !/Move that link/.test(t.text), t.text));
});

run();
