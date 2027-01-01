/* A process page, and the form that starts a run. */
(function () {
  'use strict';
  var K = PF.vk, V = PF.views, U = PF.util, R = PF.run, M = PF.map, T = PF.types, I = PF.icons.icon, esc = U.esc;
  var ferr = function (s, id) { return K.ferr(s, id); };
  var person = K.person, nameOf = K.nameOf, avatar = K.avatar, notices = K.notices, ago = K.ago, runKey = K.runKey, freshness = K.freshness;
  /* Who a correction's member came from: a keep a tool filed is named as a tool, never as the person a tool's name may match. */
  function memberWho(ctx, m) { return m.byKind === 'tool' ? m.by + ' (a tool)' : nameOf(ctx, m.by); }
  /* ---------- process page ---------- */
  /* anchor, when given, ids each phase's heading so the flight plan can bring a phase into view. fixes, when given, counts open
     corrections per step ID (and "phase:<id>"), marked so whoever edits the draft sees them. */
  /* hl: what the builder has selected ({ line } of a step, or { phase } index), marked so the preview can show it. */
  function mapPreview(map, types, skills, anchor, fixes, hl, how) {
    if (how) return phaseCards(map, types, skills, anchor, how);
    var fixBadge = function (k) { var n = fixes && fixes[k]; return n ? ' <span class="badge b-warn">' + n + ' open correction' + (n === 1 ? '' : 's') + '</span>' : ''; };
    /* Which skills cover each step (skills mapped to the whole process are listed once, above). */
    var by = Object.create(null), whole = [];
    (skills || []).forEach(function (x) { if (!x.skill.steps) whole.push(x.skill.name); else x.skill.steps.forEach(function (id) { (by[id] = by[id] || []).push(x.skill.name); }); });
    /* The first 50 names (D10); the rest are in the process's Skills panel, 50 at a time, which the link opens. */
    var skillNames = function (names, id) {
      return esc(K.capJoin(names, null, ', ', id)) + (names.length > K.PAGE && PF.vk.PAGE_OFF !== id ? ' <button type="button" class="link" data-act="pv-skills" aria-label="See all ' + names.length.toLocaleString('en-US') + ' skills in Skills">See all in Skills</button>' : '');
    };
    var step = function (s) {
      var t = T.get(s.type, types), hs = hl && hl.line === s.line;
      var meta = (s.must ? K.mustMark() : '') + (by[s.id] ? '<span class="pv-skill">' + I('spark') + skillNames(by[s.id], 'pv-skills') + '</span>' : '') + (s.planned ? '<span class="badge b-plan">Automation planned</span>' : '') +
        (s.roles.length ? '<span class="pv-role">' + esc(K.atRoles(s.roles, 'pv-step-roles')) + '</span>' : '') + fixBadge(s.id), cond = K.whenWords(s);
      /* The checklist panel gives each step an anchor, so the flight plan (go() with a step) can open it there. */
      return '<li' + (hs ? ' class="pv-sel" id="pv-sel" aria-current="true"' : anchor ? ' id="cl-st-' + esc(s.id) + '" tabindex="-1"' : '') + '>' + (t ? I(t.icon, T.nameOf(t)) : '<span class="ic"></span>') + '<div class="pv-body"><span class="pv-copy">' + K.stepHtml(s, null) + '</span>' + (cond ? '<span class="pv-when">' + cond + '</span>' : '') + (meta ? '<span class="pv-meta">' + meta + '</span>' : '') + '</div></li>';
    };
    /* Lanes stay lanes: the steps before any lane, then each lane as a labeled group under "Do all lanes". */
    return (whole.length ? '<p class="small">' + I('spark') + ' The whole checklist: ' + skillNames(whole, 'pv-whole') + '</p>' : '') + map.phases.map(function (p, pi) {
      var hp = hl && hl.phase === pi, lead = p.steps.filter(function (s) { return !s.track; });
      var lanes = p.tracks.map(function (t) { return { t: t, steps: p.steps.filter(function (s) { return s.track === t.id && t.id; }) }; });
      var body = lead.length || !lanes.length ? '<ul>' + lead.map(step).join('') + '</ul>' : '';
      if (lanes.length) body += '<div class="pv-lanes"><p class="pv-lanes-h">Do all lanes</p>' + lanes.map(function (l) {
        return '<div class="pv-lane"><p class="pv-lane-h">' + esc(l.t.title || 'Untitled lane') + (l.t.roles.length ? ' <span class="pv-role">' + esc(K.atRoles(l.t.roles, 'pv-lane-roles')) + '</span>' : '') + '</p><ul>' + l.steps.map(step).join('') + '</ul></div>';
      }).join('') + '</div>';
      return '<div class="ph' + (hp ? ' pv-sel" id="pv-sel' : '') + '"><h3' + (anchor ? ' id="' + anchor + pi + '" tabindex="-1"' : '') + '>' + esc(p.title) + (p.mode ? ' <span class="cat mode">' + esc(K.modeWord(p.mode)) + '</span>' : '') + fixBadge('phase:' + p.id) + '</h3>' + (p.when ? '<p class="pv-when">' + K.whenWords(p) + '</p>' : '') + body +
        '<div class="g">' + I('gate') + '<span class="pv-gate-copy">Gate: ' + esc(p.gate.title) + (p.gate.approves ? ' · approves ' + K.detailWords(U.mdInline(p.gate.approves)) : '') + '</span></div></div>';
    }).join('');
  }
  /* A checklist on its own page (4.6): a card for each phase with its usual time and its gate, a line for each step, and a mark
     for each run that went off-script there. A step's other details (who, its skills, its type) open under it.
     how: { pid, disc, time: { phase: ms }, off: { step: { hits, n } } }, the numbers from one version's runs. */
  var MARKS = 5;
  function phaseCards(map, types, skills, anchor, how) {
    var by = Object.create(null), whole = [];
    (skills || []).forEach(function (x) { if (!x.skill.steps) whole.push(x.skill.name); else x.skill.steps.forEach(function (id) { (by[id] = by[id] || []).push(x.skill.name); }); });
    var all = function (names) { return names.length > K.PAGE ? ' <button type="button" class="link" data-act="pv-skills" aria-label="See all ' + names.length.toLocaleString('en-US') + ' skills in Skills">See all in Skills</button>' : ''; };
    var fold = function (id, line, body, cls) {
      var k = 'stp:' + how.pid + ':' + id;
      return '<details class="stp' + (cls || '') + '" data-disc="' + esc(k) + '"' + ((how.disc || {})[k] ? ' open' : '') + '><summary>' + line + '</summary><div class="stp-b">' + body + '</div></details>';
    };
    var step = function (s) {
      var t = T.get(s.type, types), cond = K.whenWords(s), o = how.off[s.id] || { hits: 0, n: 0 }, words = o.hits + ' of ' + o.n + ' runs went off-script here';
      var line = (t ? I(t.icon, T.nameOf(t)) : '<span class="ic"></span>') + '<span class="stp-t">' + K.stepHtml(s, null) + (cond ? '<span class="pv-when">' + cond + '</span>' : '') + '</span>' + (s.must ? K.mustMark() : '') +
        (o.hits ? '<span class="offs" title="' + words + '"><span aria-hidden="true">' + new Array(Math.min(MARKS, o.hits) + 1).join('<i></i>') + (o.hits > MARKS ? '<b>' + o.hits + '</b>' : '') + '</span><span class="sr">' + words + '</span></span>' : '');
      var body = (s.roles.length ? '<p><b>Who</b> ' + esc(K.atRoles(s.roles, 'pv-step-roles')) + '</p>' : '') + (t ? '<p><b>Kind</b> ' + esc(T.nameOf(t)) + (s.planned ? ' <span class="badge b-plan">Automation planned</span>' : '') + '</p>' : '') +
        (by[s.id] ? '<p><b>Skills</b> ' + esc(K.capJoin(by[s.id], null, ', ', 'pv-skills')) + all(by[s.id]) + '</p>' : '') + (o.hits ? '<p>' + words + '. <button type="button" class="link" data-act="ptab" data-id="insights">What happened</button></p>' : '');
      return '<li' + (anchor ? ' id="cl-st-' + esc(s.id) + '" tabindex="-1"' : '') + '>' + fold(s.id, line, body) + '</li>';
    };
    return (whole.length ? '<p class="small">' + I('spark') + ' The whole checklist: ' + esc(K.capJoin(whole, null, ', ', 'pv-whole')) + all(whole) + '</p>' : '') + '<div class="phs n' + Math.min(4, map.phases.length) + '">' + map.phases.map(function (p, pi) {
      var lead = p.steps.filter(function (s) { return !s.track; }), ms = how.time[p.id];
      var lanes = p.tracks.map(function (t) { return { t: t, steps: p.steps.filter(function (s) { return s.track === t.id && t.id; }) }; });
      var gb = (p.mode ? '<p>' + esc(K.modeWord(p.mode)) + '</p>' : '') + (p.gate.approves ? '<p>Approves ' + K.detailWords(U.mdInline(p.gate.approves)) + '</p>' : '') + (p.gate.owner ? '<p><b>Owner</b> @' + esc(p.gate.owner) + '</p>' : '');
      var gl = I('gate') + '<span class="stp-t">' + esc(p.gate.title) + '</span><span class="small">Gate</span>';
      return '<div class="phc"><h3 class="' + K.phaseBand(pi) + '"' + (anchor ? ' id="' + anchor + pi + '" tabindex="-1"' : '') + '>' + K.phaseNum(pi) + '<span class="ph-t">' + esc(p.title) + '</span>' + (ms != null ? '<span class="small" title="Usual time">' + esc(V.about(ms)) + '</span>' : '') + '</h3>' + (p.when ? '<p class="pv-when">' + K.whenWords(p) + '</p>' : '') +
        (lead.length || !lanes.length ? '<ul>' + lead.map(step).join('') + '</ul>' : '') + (lanes.length ? '<div class="phl"><p class="small">Do all lanes</p>' : '') +
        lanes.map(function (l) { return '<p class="phl-h"><b>' + esc(l.t.title || 'Untitled lane') + '</b>' + (l.t.roles.length ? ' <span class="small">' + esc(K.atRoles(l.t.roles, 'pv-lane-roles')) + '</span>' : '') + '</p><ul>' + l.steps.map(step).join('') + '</ul>'; }).join('') + (lanes.length ? '</div>' : '') +
        '<div class="phg">' + (gb ? fold('gate:' + p.gate.id, gl, gb) : '<div class="stp">' + gl + '</div>') + '</div></div>';
    }).join('') + '</div>';
  }
  /* What the checker found, 50 at a time (2.11): every one still blocks publishing; only the rows drawn are built. id names
     the list where it's drawn (the editor, the overview, a proposal's review). */
  /* Start and Plan draw this many role rows at a time (2.11). */
  var ROLE_PAGE = 20;
  function checkList(c, st, id, o) {
    var items = c.blockers.map(function (b) { return { lvl: 'bad', w: 'Fix', t: b }; })
      .concat(c.suggestions.map(function (s) { return { lvl: 'tip', w: 'Tip', t: s }; }));
    if (!items.length) return '<ul class="checks"><li><span class="lvl ok">Good</span><span>Ready to publish.</span></li></ul>';
    id = id || 'checks';
    /* Each by what it says, never its place: fixing one above never turns the row someone is on into another. */
    K.uniqKeys(items, function (x) { return x.lvl + '\n' + x.t; }).forEach(function (k, i) { items[i].k = K.domKey(k); });
    var row = function (x) { PF.perf.add('checks.row'); return '<li id="' + esc(id + '-' + x.k) + '" tabindex="-1"><span class="lvl ' + x.lvl + '">' + x.w + '</span><span>' + esc(x.t) + '</span></li>'; };
    return K.list(st || {}, id, items, { keyOf: function (x) { return x.k; }, focusOf: function (k) { return K.byId(id + '-' + k); }, inDialog: !!(o && o.inDialog), draw: function (shown) { return '<ul class="checks">' + shown.map(row).join('') + '</ul>'; } });
  }
  /* The library (3.0, PF.library): every checklist read into one shape, kept while the app's list of processes is the same
     one, so a redraw doesn't read every checklist again. What couldn't be read is passed on, never dropped. */
  var libCache = { procs: null, lib: null };
  function libraryOf(ctx) {
    var procs = ctx.processes ? ctx.processes() : [];
    if (libCache.procs === procs && libCache.lib) return libCache.lib;
    var failed = ctx.data.failed || {}, unread = [];
    ['publications', 'drafts'].forEach(function (k) { if (k in failed) unread.push({ process: null, path: k === 'drafts' ? 'maps/drafts/' : 'publications/', why: String(failed[k]) }); });
    (ctx.data.drafts && ctx.data.drafts.unreadable || []).forEach(function (u) { unread.push({ process: null, path: u.path, why: u.why }); });
    /* Every version that can't be read, even when an older one can: the newer one may link to something the older doesn't. */
    procs.forEach(function (p) { (p.broken || []).forEach(function (v) { unread.push({ process: p.id, path: 'publications/' + p.id + '/' + v.folder + '/', why: String(v.why || 'It can\'t be read here.') }); }); });
    libCache = { procs: procs, lib: PF.library.inspect(procs, unread, { types: (ctx.data.stepTypes || {}).types || {} }) };
    return libCache.lib;
  }
  /* Design tips (3.0): advice on the draft's shape, the same list flightdeck draft check prints as design.tips. Never a
     blocker, so it sits under the checks with its own heading. */
  /* Whether a fold the person opened stays open; its key names a process, so only its own entry counts. */
  function opened(ctx, k) { var d = ctx.state.disc; return !!d && Object.prototype.hasOwnProperty.call(d, k) && !!d[k]; }
  function designTips(ctx, text, pid, id) {
    var tips = PF.library.lints(text, { library: libraryOf(ctx), process: pid });
    if (!tips.length) return '';
    id = id || 'tips';
    /* Folded: advice, so it never crowds the checks that decide publishing (the screen's word budget, test/light.test.js). */
    var k = 'tips:' + pid + ':' + id;
    return '<details data-disc="' + esc(k) + '"' + (opened(ctx, k) ? ' open' : '') + '><summary class="small" id="' + esc(id) + '-h">Design tips · ' + tips.length + '</summary><p class="small">Advice, never a reason it can\'t publish.</p>' +
      '<ul class="tips" aria-labelledby="' + esc(id) + '-h">' + tips.slice(0, 50).map(function (t) { return '<li><span class="lvl tip">Tip</span><span>' + esc(t.text) + '</span></li>'; }).join('') + '</ul>' +
      (tips.length > 50 ? '<p class="small">And ' + (tips.length - 50) + ' more.</p>' : '') + '</details>';
  }
  var SIMILAR_WORDS = { 'same normalized JQL': 'Same Jira search', 'same saved filter': 'Same saved Jira filter', 'same type and fields': 'Same step type and fields', 'same gate approves pattern': 'Gate approves the same thing' };
  /* Used by and Similar in other checklists (3.0): who links to this checklist, and parts of other checklists that look like
     its own, each with why. Candidates only: two searches can match and still differ in who owns them or why. */
  function libraryPanel(ctx, p) {
    var lib = libraryOf(ctx), mine = PF.library.forProcess(lib, p.id), st = ctx.state;
    var of = function (id, source) { return lib.checklists.filter(function (x) { return x.process === id && x.source === source; })[0] || null; };
    var read = lib.checklists.map(function (x) { return x.process; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).length;
    var among = ', among the ' + read + ' checklist' + (read === 1 ? '' : 's') + ' read.';
    /* Opens what matched: a publication at its own version, a draft as the draft, so the step named is the one shown. */
    var open = function (id, source, step, words) {
      var c = of(id, source), ver = source === 'publication' && c && c.folder ? ' data-map-ver="' + esc(c.folder) + '"' : '';
      return '<button type="button" class="link" data-act="go" data-view="process" data-process="' + esc(id) + '"' + ver + (step ? ' data-step="' + esc(step) + '"' : '') + '>' + esc(words) + '</button>';
    };
    var titled = function (id, source) { var c = of(id, source) || of(id, 'publication') || of(id, 'draft'); return (c ? c.title : id) + (source === 'draft' ? ' (draft)' : ''); };
    /* 50 at a time (common.js list), each row keyed by what it names, so Show more reaches every one library inspect lists. */
    var paged = function (lid, rows, keyOf, drawRow) {
      var ks = K.uniqKeys(rows, keyOf), items = rows.map(function (r, i) { return { r: r, k: K.domKey(ks[i]) }; });
      return K.list(st, lid, items, { keyOf: function (x) { return x.k; }, focusOf: function (k) { return K.byId(lid + '-' + k); },
        draw: function (shown) { return '<ul class="small vlist">' + shown.map(function (x) { return '<li id="' + esc(lid + '-' + x.k) + '" tabindex="-1">' + drawRow(x.r) + '</li>'; }).join('') + '</ul>'; } });
    };
    var k = 'lib:' + p.id;
    /* Nothing uses it and nothing matches it: one line that opens, not a card (4.6). */
    if (mine.complete && !mine.usedBy.length && !mine.similar.length) return '<details class="cards-note" data-disc="' + esc(k) + '"' + (opened(ctx, k) ? ' open' : '') + '><summary class="small">' + I('fork') + 'Used by and similar: none</summary><p class="small">No other checklist links to this one, and none has matching searches, steps or gates' + esc(among) + '</p></details>';
    var h = '<details class="panel" data-disc="' + esc(k) + '"' + (opened(ctx, k) ? ' open' : '') + '><summary><h2 id="lib-h">' + I('fork') + 'Used by and similar<span class="dot">&nbsp;·&nbsp;</span>' + (mine.usedBy.length + mine.similar.length) + (mine.complete ? '' : '+') + '</h2></summary>' + '<h3 class="small">Used by</h3>';
    h += mine.usedBy.length ? paged('lib-used:' + p.id, mine.usedBy, function (e) { return e.by.process + '\n' + e.by.source + '\n' + e.by.step; }, function (e) {
      return open(e.by.process, e.by.source, e.by.step, titled(e.by.process, e.by.source)) + ' <span>step {#' + esc(e.by.step) + '}, ' + (e.by.version ? 'pinned to v' + e.by.version : 'follows the latest version') + '</span>';
    }) : '<p class="small">No other checklist links to this one' + esc(among) + '</p>';
    h += '<h3 class="small">Similar in other checklists</h3>';
    h += mine.similar.length ? paged('lib-sim:' + p.id, mine.similar, function (x) { return x.kind + '\n' + x.mine + '\n' + x.process + '\n' + x.source + '\n' + x.id; }, function (x) {
      return '<span><b>' + esc(SIMILAR_WORDS[x.reason] || x.reason) + '</b>: {#' + esc(x.mine) + '} here and </span>' + open(x.process, x.source, x.kind === 'gate' ? null : x.id, titled(x.process, x.source) + ' {#' + x.id + '}');
    }) + '<p class="small">Look before you change either: similar isn\'t always the same work.</p>' : '<p class="small">Nothing in other checklists matches this one\'s searches, steps or gates' + esc(among) + '</p>';
    if (!mine.complete) h += '<p class="small" role="status">' + esc(mine.note) + '</p>';
    return h + '</details>';
  }

  /* How runs of this process have gone, one version at a time (docs/design.md section 23; views/insights.js draws it). */
  function insights(ctx, p) { return V.insightsPage(ctx, p); }
  /* What in jira/workflows.json couldn't be used: one notice, with each problem 20 at a time in its fold past one (code review
     round 11, D10): a file with 50 issue types of 300 transitions each can have thousands. */
  function jiraErrs(ctx, errs) {
    if (!errs.length) return '';
    if (errs.length === 1) return '<div class="notice warn"><span>' + esc(errs[0]) + '</span></div>';
    var st = ctx.state, k = 'jira-errs', id = function (key) { return 'jira-err-' + key; }, ks = K.uniqKeys(errs, function (e) { return e; }), items = errs.map(function (e, i) { return { e: e, k: K.domKey(ks[i]) }; });
    return '<div class="notice warn jira-errs"><div><b>' + errs.length.toLocaleString('en-US') + ' problems in jira/workflows.json</b>. The issue types they\'re in aren\'t used until they\'re fixed.' +
      '<details data-disc="' + k + '"' + ((st.disc || {})[k] ? ' open' : '') + '><summary class="small">Which ones</summary>' +
      K.list(st, k, items, { page: 20, keyOf: function (x) { return x.k; }, focusOf: function (key) { return K.byId(id(key)); },
        draw: function (shown) { return '<ul class="small">' + shown.map(function (x) { return '<li id="' + esc(id(x.k)) + '" tabindex="-1">' + esc(x.e) + '</li>'; }).join('') + '</ul>'; } }) + '</details></div></div>';
  }
  /* The team's own step types and Jira workflows, with anything in those files that couldn't be used. */
  /* Jira workflows the folder defines (step types have their own page). */
  function teamSetup(ctx) {
    var jw = ctx.data.jira || { workflows: {}, errors: [] }, wf = Object.keys(jw.workflows || {});
    if (!wf.length && !jw.errors.length) return '';
    return '<section class="panel"><h2>' + I('ticket') + 'Jira workflows</h2>' + (wf.length ? '<ul class="vlist">' + wf.map(function (k) { var w = jw.workflows[k]; if (w.invalid) return '<li><b>' + esc(k === PF.jira.FILE ? 'The file' : k) + '</b> · not used: ' + esc(w.invalid) + '</li>'; var req = w.transitions.reduce(function (n, t) { return n + t.fields.length; }, 0); return '<li><b>' + esc(k) + '</b> · ' + w.statuses.length + ' statuses, ' + w.transitions.length + ' transitions' + (req ? ', ' + req + ' required fields' : '') + '</li>'; }).join('') + '</ul>' : '') +
      jiraErrs(ctx, jw.errors) + '<p class="small">Edit <code>jira/workflows.json</code> to change them.</p></section>';
  }

  var SKILL_PILL = { current: ['passed', 'in step'], unaffected: ['open', 'note version'], update: ['failed', 'needs update'], missing: ['failed', 'check it'] };
  /* Skills built from this process: one row each, opening the skill's own page. */
  /* bare: inside the Skills fold, as a heading and its content rather than a panel of its own. */
  function skillsPanel(ctx, p, bare) {
    var h = bare ? '<h3>Skills</h3>' : '<section class="panel" aria-labelledby="sk-h"><h2 id="sk-h" tabindex="-1">' + I('spark') + (p.staleSkills ? p.staleSkills + (p.staleSkills === 1 ? ' skill is' : ' skills are') + ' out of date' : 'Skills') + '</h2>', end = bare ? '' : '</section>';
    if (!p.skills.length) return h + '<p class="small">None yet. Once a version is signed off, copy its brief for your AI assistant.</p>' + end;
    /* 50 at a time (2.11); each is keyed by its file (made unique: two registrations can share a name), and Show more focuses
       its button. */
    var rows = p.skills.map(function (x) { return { x: x }; }), byK = Object.create(null);
    K.uniqKeys(p.skills, function (x) { return x.skill.file || x.skill.name; }).forEach(function (k, i) { rows[i].k = k; byK[k] = rows[i]; });
    return h + K.list(ctx.state, 'p-skills', rows, { draw: function (shown) { return '<ul class="plist">' + shown.map(function (r) {
      var s = r.x.skill, pill = SKILL_PILL[r.x.status.s] || SKILL_PILL.missing;
      return '<li><button data-act="open-skill" data-id="' + esc(s.file || s.name) + '"><span class="t">' + esc(s.name) + '</span><span class="pill ' + pill[0] + '">' + pill[1] + '</span></button></li>';
    }).join('') + '</ul>'; }, keyOf: function (r) { return r.k; }, focusOf: function (k) { var s = byK[k] ? byK[k].x.skill : { name: k }; return K.byAct('open-skill', s.file || s.name); } }) + end;
  }
  /* For someone who doesn't look after the checklist: Ready for a skill? and Skills as one closed line that says what they hold. */
  function skillsFold(ctx, p, pub) {
    var st = ctx.state, n = p.skills.length, stale = p.staleSkills || 0, line = 'Skills · ';
    if (n) line += n + (stale ? ' · ' + stale + ' need' + (stale === 1 ? 's' : '') + ' attention' : '');
    else if (!pub) line += 'none yet';
    else if (PF.skills.signoffs(ctx.data.validations, pub).length) line += 'none yet (v' + pub.info.version + ' signed off)';
    else if (PF.skills.signHold(ctx.data, pub)) line += PF.skills.signHold(ctx.data, pub).kind === 'newer' ? 'none yet (v' + pub.info.version + ' signed off with a newer Flightdeck)' : 'none yet (can\'t tell whether v' + pub.info.version + ' is signed off)';
    else { var ready = PF.skills.readiness(ctx.countedRuns ? ctx.countedRuns(pub.map.meta.process) : ctx.data.runs, pub, null); line += 'none yet (' + ready.clean + ' of ' + ready.needed + ' clean runs)'; }
    /* Open whenever it holds a warning: a sign-off file of this process that can't be read. */
    var warn = signUnread(ctx, p).length > 0;
    return '<details class="panel fold" data-disc="sk:' + esc(p.id) + '"' + ((st.disc || {})['sk:' + p.id] || warn ? ' open' : '') + '><summary><h2 id="sk-h" tabindex="-1">' + I('spark') + esc(line) + '</h2></summary>' +
      readyPanel(ctx, p, pub, true) + skillsPanel(ctx, p, true) + '</details>';
  }
  /* The last brief copied, shown so it can be read or selected by hand if the clipboard isn't available. */
  function briefBox(st, key) {
    if (!st.brief || st.brief.key !== key) return '';
    var open = !st.disc || !Object.prototype.hasOwnProperty.call(st.disc, 'brief:' + key) || st.disc['brief:' + key];
    return '<details' + (open ? ' open' : '') + ' class="brief" data-disc="brief:' + esc(key) + '"><summary class="small" id="sum-brief"><span id="copy-msg" role="status"></span> The brief</summary><pre id="brief-pre" class="source" tabindex="0">' + esc(st.brief.text) + '</pre></details>';
  }
  /* This process's sign-off files that couldn't be read, kept ones too (named on its page, as Folder health names them). */
  function signUnread(ctx, p) {
    return (ctx.data.valUnread || []).filter(function (u) { var proc = PF.skills.signFileProcess(u._file); return !u.ignored && (proc ? proc === p.id : u.claimed && u.process === p.id); });
  }
  function signUnreadNotice(ctx, p) {
    var u = signUnread(ctx, p);
    if (!u.length) return '';
    return '<div class="notice warn" role="status"><span>Couldn\'t read ' + (u.length === 1 ? 'a sign-off file' : u.length + ' sign-off files') + ': ' + u.slice(0, 3).map(function (x) { return '<code>' + esc(x.path) + '</code>'; }).join(', ') + (u.length > 3 ? ' and ' + (u.length - 3) + ' more' : '') +
      (u.every(function (x) { return x.kept; }) ? '. Showing what ' + (u.length === 1 ? 'it' : 'they') + ' said last time.' : '. It may still be arriving; if it stays this way, restore it from a backup or delete it.') + '</span></div>';
  }
  /* Clean test runs counted for a version made from a stage (2.1 slice 6), said only when there are some. */
  function testWords(ready) { return ready.tests ? ' (' + ready.tests + (ready.tests === 1 ? ' is a test run' : ' are test runs') + ' from while it was staged)' : ''; }
  /* Is the current version ready to become a skill? One line of status and the one thing to do next. */
  /* "Not yet" is one line of fact, so it sits under Versions instead of taking a card of its own (4.6). */
  function notYet(ctx, p, pub) {
    if (!pub || PF.skills.signoffs(ctx.data.validations, pub).length || PF.skills.signUnknown(ctx.data, pub) || signUnread(ctx, p).length) return false;
    return !PF.skills.readiness(ctx.countedRuns ? ctx.countedRuns(pub.map.meta.process) : ctx.data.runs, pub, null).enough;
  }
  function readyPanel(ctx, p, pub, bare) {
    if (!pub) return '';
    var st = ctx.state, ready = PF.skills.readiness(ctx.countedRuns ? ctx.countedRuns(pub.map.meta.process) : ctx.data.runs, pub, null), signs = PF.skills.signoffs(ctx.data.validations, pub), owner = pub.map.meta.owner;
    var h = bare ? '<h3>Ready for a skill?</h3>' : '<section class="panel" aria-labelledby="rd-h"><h2 id="rd-h">' + I('check') + 'Ready for a skill?</h2>';
    var hold = PF.skills.signHold(ctx.data, pub), unknown = PF.skills.signUnknown(ctx.data, pub);
    h += signUnreadNotice(ctx, p);
    if (signs.length) {
      h += '<p class="small"><b>Yes.</b> v' + pub.info.version + ' was signed off by ' + esc(nameOf(ctx, signs[0].by)) + (signs[0].as === 'backup' ? ', the backup owner,' : '') + (signs[0].stage ? ' while it was staged' : '') + ' ' + esc(U.day(signs[0].at)) + '.</p><button class="btn go" data-act="copy-brief" data-id="create:' + esc(p.id) + '">' + I('copy') + 'Copy the brief for your AI assistant</button>' + briefBox(st, 'create:' + p.id);
    } else if (unknown) {
      /* A sign-off that can't be read could be this version's: never "not signed off" (and no Sign off) until it reads. */
      if (hold.kind === 'newer') h += '<p class="small"><b>Signed off with a newer Flightdeck.</b> <code>' + esc(hold.path) + '</code> is a sign-off of v' + pub.info.version + ' this copy can\'t read. Update Flightdeck to see it.</p>';
      else h += '<p class="small"><b>Can\'t tell yet.</b> ' + esc(unknown) + ', so it isn\'t known whether v' + pub.info.version + ' was signed off. ' + ready.clean + ' of ' + ready.needed + ' clean runs' + testWords(ready) + '. ' +
        (hold.kind === 'failed' ? 'Try again once the folder can be read.' : 'It may still be arriving; if it stays this way, restore it from a backup or delete it.') + '</p>';
    } else if (!ready.enough) {
      h += '<p class="small"><b>Not yet.</b> ' + ready.clean + ' of ' + ready.needed + ' clean runs of v' + pub.info.version + testWords(ready) + '.</p>';
    } else if (PF.skills.signer(pub, ctx.data.people, st.me, !!(ctx.data.failed || {}).people)) {
      var asBackup = PF.skills.signer(pub, ctx.data.people, st.me, !!(ctx.data.failed || {}).people) === 'backup';
      h += '<p class="small"><b>Almost.</b> ' + ready.clean + ' clean runs of v' + pub.info.version + testWords(ready) + '. ' + (asBackup ? 'Its owner, ' + esc(nameOf(ctx, owner)) + ', is inactive or no longer on the team, so as its backup owner, you sign it off.' : 'As its owner, you sign it off.') + '</p>' + (st.pick && st.pick.kind === 'signoff'
        ? '<div class="row" data-scope="signoff"><label class="sr" for="pick-input">Note for the sign-off</label><input id="pick-input" maxlength="300" placeholder="Optional note" data-enter="signoff" data-id="' + esc(p.id) + '"><button class="btn go" data-act="signoff" data-id="' + esc(p.id) + '">Sign off</button><button class="mini" data-act="unpick">Cancel</button></div>'
        : '<button class="btn go" data-act="pick" data-kind="signoff" data-id="' + esc(p.id) + '">Sign off v' + pub.info.version + '</button>');
    } else h += '<p class="small"><b>Almost.</b> ' + ready.clean + ' clean runs' + testWords(ready) + '. ' + esc(nameOf(ctx, owner)) + ', the owner, signs it off' + (pub.map.meta.backup && pub.map.meta.backup !== owner ? ' (or ' + esc(nameOf(ctx, pub.map.meta.backup)) + ', the backup owner, while the owner is away)' : '') + '.</p>';
    /* Conditions (2.1), information only: steps that apply only sometimes and that no clean run has needed yet. */
    var un = ready.clean ? ready.unseen || [] : [];
    if (un.length) h += '<p class="small">Not yet seen in a clean run: ' + esc(un.slice(0, 5).map(function (x) { return K.stepPlain(x, null); }).join(', ')) + (un.length > 5 ? ' and ' + (un.length - 5) + ' more' : '') + '.</p>';
    var devOpen = st.disc && st.disc['dev:' + p.id] === true;
    if (ready.deviations.length) h += '<details' + (devOpen ? ' open' : '') + ' data-disc="dev:' + esc(p.id) + '"><summary class="small" id="sum-dev">Why some runs don\'t count (' + ready.deviations.length + ')</summary><ul class="small">' + ready.deviations.slice(0, 20).map(function (d) { return '<li>' + esc(d.run) + ': ' + (d.text ? '"' + esc(d.text) + '" ' : '') + esc(d.kind) + (d.note ? ': ' + esc(d.note) : '') + '</li>'; }).join('') + '</ul></details>';
    return h + (bare ? '' : '</section>');
  }

  /* ---------- corrections (docs/design.md section 19) ---------- */
  /* Every group of corrections on a process, with where it stands. The app memoizes this per folder read; views tests compute it. */
  function fixesOf(ctx, p) {
    return V.corrGroups(ctx, p.id);
  }
  /* Grouped by step in checklist order: each group is one proposed change, "Suggested in N runs" with the runs behind it,
     and two different changes to the same step are shown as alternatives. Anyone decides; declining needs a reason.
     2.11: 50 members at a time, counted across groups, so one change suggested in 400 runs or 300 changes of one each draw
     50; a group the page splits says how many more it has. The group being declined is drawn whatever the page or Open/All
     (marked when it's no longer open), and so is a group search or Home opened (state.justShown), marked as shown for that. */
  function fixesPanel(ctx, p) {
    var st = ctx.state, all = fixesOf(ctx, p), C = PF.corrections;
    /* The correction being declined that a newer read no longer has: drawn from the decline's snapshot (D4). */
    var pk = st.pick && st.pick.kind === 'corr-decline' && st.pick.snap && st.pick.snap.process === p.id ? st.pick : null;
    var removed = pk && !all.some(function (g) { return g.id === pk.id; }) ? pk : null;
    if (!all.length && !removed) return '';
    var open = all.filter(function (g) { return g.status === 'open'; });
    var showAll = st.fixFilter === 'all', map = p.latest ? p.latest.map : p.draft ? M.parse(p.draft.md) : null;
    var lid = 'fx:' + p.id, declining = st.pick && st.pick.kind === 'corr-decline' ? st.pick.id : null, js = st.justShown && st.justShown.lists ? st.justShown.lists[lid] : null, jsG = js ? String(js).split('#')[0] : null;
    var list = all.filter(function (g) { return showAll || g.status === 'open' || g.id === declining || g.id === jsG; });
    var h = '<p class="small">Recorded during runs: what the checklist said, what it should say, and what happened. Review one to apply it to the draft, or mark it as applied once the draft has it.</p>' +
      '<div class="seg" role="group" aria-label="Show">' + [['open', 'Open'], ['all', 'All']].map(function (x) { return '<button type="button" data-act="corr-filter" data-id="' + x[0] + '" aria-pressed="' + ((x[0] === 'all') === showAll) + '">' + x[1] + '</button>'; }).join('') + '</div>';
    var unread = (ctx.data.corrUnread || []).filter(function (u) { return u.process === p.id; });
    if (unread.length) h += '<div class="notice bad"><span>Couldn\'t read ' + unread.length + ' decision file' + (unread.length === 1 ? '' : 's') + ' in <code>corrections/' + esc(p.id) + '</code>' + (unread.every(function (u) { return u.kept; }) ? '. Showing what they said last time.' : '. Some corrections may show the wrong status until it syncs.') + '</span></div>';
    if (!list.length) h += '<p class="small">No open corrections.</p>';
    var order = [], groups = Object.create(null), at = Object.create(null);
    if (map) map.phases.forEach(function (ph) { order.push('phase:' + ph.id); ph.steps.forEach(function (x) { order.push(x.id); }); if (ph.gate && !ph.gate.implicit) order.push('gate:' + ph.gate.id); });
    order.forEach(function (k, i) { at[k] = i; });
    list.forEach(function (g) { var k = C.targetKey(g.target); if (!groups[k]) { groups[k] = []; if (!(k in at)) { at[k] = order.length; order.push(k); } } groups[k].push(g); });
    /* One item per member, in the order 2.10 draws them: target, then group, then member. */
    var items = [];
    order.filter(function (k) { return groups[k]; }).forEach(function (k) { groups[k].forEach(function (g) { var ks = fxKeys(g); g.members.forEach(function (m, i) { items.push({ k: k, g: g, m: m, i: i, key: ks[i] }); }); }); });
    var heading = function (k, gs) {
      var x = map && !/^(phase|gate):/.test(k) && M.findStep(map, k), ph = map && k.indexOf('phase:') === 0 && map.phases.filter(function (q) { return 'phase:' + q.id === k; })[0], gt = map && k.indexOf('gate:') === 0 && map.phases.filter(function (q) { return q.gate && 'gate:' + q.gate.id === k; })[0];
      var alts = gs.filter(function (g) { return g.status === 'open' && g.change.op !== 'describe'; }).length;
      return '<h3 class="fixgroup">' + (x ? K.stepHtml(x.step, null) : ph ? 'Phase: ' + esc(ph.title) : gt ? 'Gate: ' + esc(gt.gate.title) : esc(C.targetName(gs[0])) + ' <span class="small">(not in the current version)</span>') + '</h3>' +
        (alts > 1 ? '<p class="small corr-alts"><b>' + (alts === 2 ? 'Two' : alts) + ' proposed changes.</b> Each can be decided on its own.</p>' : '');
    };
    var draw = function (shown) {
      var out = '', i = 0;
      while (i < shown.length) {
        var k = shown[i].k, body = '';
        while (i < shown.length && shown[i].k === k) {
          var g = shown[i].g, ms = [];
          while (i < shown.length && shown[i].g === g) ms.push(shown[i++]);
          body += groupItem(ctx, p, g, ms, { gone: g.id === declining && !showAll && g.status !== 'open', opened: g.id === jsG && !showAll && g.status !== 'open' });
        }
        out += heading(k, groups[k]) + '<ul class="fixlist">' + body + '</ul>';
      }
      return out;
    };
    var decG = declining ? all.filter(function (g) { return g.id === declining; })[0] : null;
    h += K.list(st, lid, items, { draw: draw, keyOf: function (x) { return x.key; }, focusOf: function (key) { return K.byId('fxm-' + key); },
      keep: decG && decG.members.length ? [fxKeys(decG)[0]] : [], keptLabel: 'You\'re declining this one', shownWord: 'opened',
      /* A kept member of a group on the page is drawn in that group: one group, one Decline box, counted over every member drawn. */
      groupOf: function (x) { return x.g.id; } });
    if (removed) h += '<p class="small kept-h">You\'re declining this one</p><ul class="fixlist">' + removedItem(removed) + '</ul>';
    if (open.length) h += '<div class="row" style="margin-top:10px"><button class="btn" data-act="copy-corr-brief" data-id="' + esc(p.id) + '">' + I('copy') + 'Copy correction brief</button></div>' + briefBox(st, 'corrections:' + p.id);
    /* A line for each open change first (4.6): what it says and where, and how many runs asked. Choosing one, or Review them,
       opens the whole list in place. Open whenever it holds a warning or a decision under way. */
    var fk = 'fx:' + p.id, shut = !(st.disc || {})[fk] && !unread.length && !declining && !js, QUICK = 3;
    var quick = open.length ? '<ul class="plist fxq">' + open.slice(0, QUICK).map(function (g) {
      return '<li><button data-act="fix-open" data-id="' + esc(g.id) + '"><span class="t">' + esc(changeWords(g, map)) + '</span><span class="small">' + esc(C.targetName(g)) + (g.runs > 1 ? ', asked in ' + g.runs + ' runs' : '') + '</span></button></li>';
    }).join('') + '</ul>' : '';
    return '<section class="panel fixes" aria-labelledby="fx-h"><h2 id="fx-h" tabindex="-1">' + I('edit') + (open.length ? open.length.toLocaleString('en-US') + ' suggested change' + (open.length === 1 ? '' : 's') : 'Suggested changes') + '</h2>' + quick +
      '<details data-disc="' + esc(fk) + '"' + (shut ? '' : ' open') + '><summary class="small">' + (open.length ? 'Review ' + (open.length === 1 ? 'it' : 'them') : 'All decided') + '</summary>' + h + '</details></section>';
  }
  /* A change in a few words: what a new wording adds, when that's all it does, else the change itself. */
  function changeWords(g, map) {
    var C = PF.corrections, ch = g.change;
    if (ch.op === 'describe') return g.first.why || g.first.happened || 'Something is wrong here';
    if (ch.op === 'wording' && g.from) {
      var a = String(g.from).split(/\s+/), b = String(ch.to).split(/\s+/), i = 0, j = 0;
      while (i < a.length && a[i] === b[i]) i++;
      while (j < a.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
      if (i + j === a.length && b.length > a.length) return 'Say "' + b.slice(i, b.length - j).join(' ') + '"';
      return 'Say "' + ch.to + '"';
    }
    return C.proposal(g.first, map) || C.OP_LABEL[ch.op];
  }
  /* A correction being declined that's no longer in the folder (2.11, D4): what it said, from the decline's snapshot, and the
     reason typed, with Copy my text and Cancel, never Decline. */
  function removedItem(pk) {
    var sn = pk.snap, dl = '';
    if (sn.from) dl += '<dt>Checklist said</dt><dd>' + esc(sn.from) + '</dd>';
    if (sn.to) dl += '<dt>Suggested</dt><dd>' + esc(sn.to) + '</dd>';
    return '<li class="fx-removed" data-scope="corr:' + esc(pk.id) + '" id="' + esc('fxg-' + pk.id) + '" tabindex="-1"><div class="row"><span class="badge b-plan">' + esc(sn.op) + '</span><span class="small">' + esc(sn.target) + '</span></div>' +
      '<p class="small fx-gone" role="note"><b>Removed elsewhere.</b> This correction isn\'t in the folder anymore, so it can\'t be declined. Your reason is still here to copy.</p>' +
      (dl ? '<dl class="corr-dl">' + dl + '</dl>' : '') +
      '<div class="row"><label class="sr" for="pick-input">Why not?</label><input id="pick-input" maxlength="300" value="' + esc(pk.text || '') + '"><button class="btn" type="button" data-act="corr-copy-reason">Copy my text</button><button class="mini" type="button" data-act="unpick">Cancel</button></div></li>';
  }
  /* A group's members' keys (2.11): the group and each member's own note (V.memberKeys: its run, id and whole content), never
     its place in the group, so a member arriving above never turns the row someone is on into another. */
  function fxKeys(g) { return V.memberKeys(g).map(function (k) { return g.id + '#' + K.domKey(k); }); }
  /* One group, with the members the page draws (ms: { m, i, key }, i its place in the group). Each drawn member's Why, What
     happened, files and run are drawn in full; its first line (fxm-<key>) is where Show more puts focus. */
  function groupItem(ctx, p, g, ms, o) {
    var st = ctx.state, C = PF.corrections, d = g.decision, c = g.first, declining = st.pick && st.pick.kind === 'corr-decline' && st.pick.id === g.id;
    var map = p.latest ? p.latest.map : null;
    if (!ms) { var gk = fxKeys(g); ms = g.members.map(function (m, i) { return { m: m, i: i, key: gk[i] }; }); } o = o || {};
    var fid = function (x) { return 'fxm-' + x.key; }, first = ms[0] && ms[0].i === 0;
    var h = '<li data-scope="corr:' + esc(g.id) + '" id="' + esc('fxg-' + g.id) + '" tabindex="-1"><div class="row"><span class="badge b-plan">' + esc(C.OP_LABEL[g.change.op]) + '</span>' + V.corrPill(g) + (g.legacy ? '<span class="small">From a suggested fix</span>' : '') + '</div>';
    if (o.gone) h += '<p class="small fx-gone"><b>No longer open:</b> ' + esc(C.label(g).toLowerCase()) + (d ? ' by ' + esc(nameOf(ctx, d.by)) : '') + '</p>';
    if (o.opened) h += '<p class="small fx-opened">Shown because you opened it.</p>';
    var dl = '';
    if (g.change.op !== 'describe' && g.from) dl += '<dt>Checklist said (v' + esc(c.version) + ')</dt><dd>' + esc(g.from) + '</dd>';
    if (g.change.op === 'wording') dl += '<dt>Suggested</dt><dd>' + V.redline(g.from, g.change.to) + '</dd>';
    else if (g.change.op !== 'describe') dl += '<dt>Suggested</dt><dd>' + esc(C.proposal(c, map)) + '</dd>';
    /* A member without a Why or What happened is focused on its run's line. */
    var focused = Object.create(null);
    ms.forEach(function (x) {
      var m = x.m, tag = function () { if (focused[x.i]) return ''; focused[x.i] = true; return ' id="' + esc(fid(x)) + '" tabindex="-1"'; };
      if (m.why) dl += '<dt' + tag() + '>' + (g.change.op === 'describe' ? 'Problem' : 'Why') + ' · ' + esc(memberWho(ctx, m)) + '</dt><dd>' + esc(m.why) + '</dd>';
      if (m.happened) dl += '<dt' + tag() + '>What happened · ' + esc(memberWho(ctx, m)) + '</dt><dd>' + esc(m.happened) + '</dd>';
    });
    if (dl) h += '<dl class="corr-dl">' + dl + '</dl>';
    /* Kept for next time (4.0 slice 5): from a run's to-do or spread, each wording as it was kept, the owner choosing one. */
    if (g.keep) {
      var alts = g.alternatives || [], cwy = PF.learn.copiesWhy(g);
      if (cwy) h += '<div class="notice warn fx-copies" role="note"><span>' + esc(cwy) + '</span></div>';
      h += '<p class="small fx-keep">Kept for next time from ' + (g.members.length === 1 ? (g.first.keep.source.spread ? 'a spread' : 'a to-do') : g.members.length + ' to-dos and spreads') + '.' + (alts.length > 1 ? ' ' + alts.length + ' wordings; review and apply one, or write your own:' : '') + '</p>';
      /* Every wording, 50 at a time: Show more reveals the rest (OE). */
      /* Each wording is keyed by the keep that first suggested it, never by its place in the list. */
      var altNo = Object.create(null); alts.forEach(function (a, n) { altNo[a.members[0]] = n + 1; });
      if (alts.length > 1) h += K.list(st, 'keep-alts-' + g.id, alts, { noun: 'wording',
        draw: function (shown) { return '<ol class="small fx-alts">' + shown.map(function (a) { return '<li value="' + altNo[a.members[0]] + '" id="' + esc('kalt-' + K.domKey(g.id + '-' + a.members[0])) + '" tabindex="-1">' + esc(a.text) + ' <span class="small">(' + a.members.length + ')</span></li>'; }).join('') + '</ol>'; },
        keyOf: function (a) { return a.members[0]; }, focusOf: function (key) { return K.byId('kalt-' + K.domKey(g.id + '-' + key)); } });
      /* A place pushed past what one decision names (two computers at once, OB): said, with each keep no decision names, its
         author's and, while it is over, the checklist owner's to withdraw. Nothing is applied or decided until it is within. */
      var MAX = C.MEMBERS_MAX, n = g.members.length, named = Object.create(null), proof = Object.create(null);
      (ctx.data.corrDecisions || []).forEach(function (d) { if (d && d.process === p.id && d.group === g.id) (d.members || []).forEach(function (m) { named[m] = true; if (d.status === 'applied' || d.status === 'included') proof[m] = true; }); });
      /* Your own keeps here that no decision names: each withdrawn on its own. */
      var mineFree = n > MAX || !st.me ? [] : g.members.filter(function (m) { return m.by === st.me && m.byKind !== 'tool' && !named[m.id]; });
      if (mineFree.length) h += K.list(st, 'keep-mine-' + g.id, mineFree, { noun: 'keep',
        draw: function (shown) { return '<ul class="small fx-mine">' + shown.map(function (m) { return '<li id="' + esc('kmy-' + K.domKey(m.id)) + '" tabindex="-1">You kept: ' + esc(m.change.text) + ' <button class="mini" data-act="keep-withdraw" data-id="' + esc(m.id) + '" data-process="' + esc(p.id) + '">Withdraw</button></li>'; }).join('') + '</ul>'; },
        keyOf: function (m) { return m.id; }, focusOf: function (key) { return K.byId('kmy-' + K.domKey(key)); } });
      if (n > MAX) {
        var ow = ctx.keepOwnerWhy ? ctx.keepOwnerWhy(g, p.id) : 'no', free = g.members.filter(function (m) { return !proof[m.id]; }).slice().reverse();
        h += '<div class="notice warn fx-over" role="note"><span>This place has ' + n.toLocaleString('en-US') + ' keeps, more than the ' + MAX + ' one decision can name, so nothing is applied or decided until ' + (n - MAX) + ' ' + (n - MAX === 1 ? 'is' : 'are') + ' withdrawn. Each keep no applied decision names can be withdrawn by whoever kept it, or by the checklist\'s owner while the place is over; the decisions stay as they are.</span></div>';
        h += K.list(st, 'keep-over-' + g.id, free, { noun: 'keep',
          draw: function (shown) { return '<ul class="small fx-over-list">' + shown.map(function (m) { var can = !!st.me && ((m.by === st.me && m.byKind !== 'tool') || !ow); return '<li id="' + esc('kov-' + K.domKey(m.id)) + '" tabindex="-1">' + esc(m.change.text) + ' · ' + esc(memberWho(ctx, m)) + (can ? ' <button class="mini" data-act="keep-withdraw" data-id="' + esc(m.id) + '" data-process="' + esc(p.id) + '">Withdraw</button>' : '') + '</li>'; }).join('') + '</ul>'; },
          keyOf: function (m) { return m.id; }, focusOf: function (key) { return K.byId('kov-' + K.domKey(key)); } });
      }
    }
    ms.forEach(function (x) { h += V.attachments(ctx, x.m.id, x.m.files, x.m.fileInfo, 'corr', ctx.findRun && ctx.findRun(x.m.runKey || x.m.process + '/' + x.m.run), x.m.note); });
    /* The runs behind it, with names inside: a count of runs, never a vote. */
    h += '<details class="corr-runs"><summary class="small">Suggested in ' + g.runs + ' run' + (g.runs === 1 ? '' : 's') + '</summary><ul class="small">' + ms.map(function (x) {
      var m = x.m;
      return '<li' + (focused[x.i] ? '' : ' id="' + esc(fid(x)) + '" tabindex="-1"') + '>' + esc(memberWho(ctx, m)) + ' · ' + esc(U.day(m.at)) + ' · <button class="linkish" data-act="open-run" data-id="' + esc(m.runKey || m.process + '/' + m.run) + '">' + esc(m.runTitle) + '</button> · ' + (m.test ? 'test run, staged v' : 'v') + esc(m.version) + '</li>';
    }).join('') + '</ul></details>';
    var left = g.members.length - ms.length;
    if (left > 0) h += '<p class="small fx-more">' + left.toLocaleString('en-US') + ' more in this group</p>';
    if (!first && !declining) return h + '</li>';
    if (d) h += '<div class="small">' + esc(d.addressed ? 'Marked as addressed differently' : { applied: 'Marked as applied', declined: 'Declined', open: 'Reopened', withdrawn: 'Withdrawn', legacy: 'Accepted before 1.13', included: 'Said v' + d.version + ' has it' }[d.status] || d.status) + ' by ' + esc(nameOf(ctx, d.by)) + ' ' + esc(U.day(d.at)) + (d.reason ? ': ' + esc(d.reason) : '') + '</div>';
    if (g.landed) h += '<div class="small">v' + esc(g.landed.version) + ' has it' + (g.landed.at ? ', published ' + esc(U.day(g.landed.at)) : '') + '.</div>';
    if (g.proofless) {
      var said = g.decision && g.decision.status === 'included' ? esc(nameOf(ctx, g.decision.by)) + ' said v' + esc(g.decision.version) + ' has it, but that version doesn\'t make this change. ' : '';
      h += '<div class="small corr-proof">' + (said || (g.old ? 'Applied before 1.16. ' : 'A published version has this change but doesn\'t list it. ')) + 'Flightdeck can\'t confirm which version has it.</div>' + includedButtons(ctx, p, g);
    }
    if (g.again) h += '<div class="small">Suggested again after it was ' + esc(g.again.status) + (g.again.reason ? ': ' + esc(g.again.reason) : '') + '</div>';
    if (g.tie) h += '<div class="small"><b>Needs review:</b> two people decided at once. Decide again to settle it.</div>';
    if (C.changedSince(g, corrBase(ctx, p).text)) h += '<div class="small corr-since"><span class="pill review">Changed since applied</span> The draft\'s step no longer matches what was applied.</div>';
    if (!st.me || g.status === 'legacy') return h + '</li>';
    if (declining) return h + '<div class="row">' + ferr(st, 'corr-decline') + '<label class="sr" for="pick-input">Why not? The runs will show this.</label><input id="pick-input" maxlength="300" placeholder="Why not? The runs will show this." data-enter="corr-decline" data-id="' + esc(g.id) + '"' + (st.fieldErr && st.fieldErr.id === 'corr-decline' ? ' aria-invalid="true" aria-describedby="ferr-corr-decline"' : '') + '><button class="btn" data-act="corr-decline" data-id="' + esc(g.id) + '">Decline</button><button class="mini" data-act="unpick">Cancel</button></div></li>';
    var acts = '', ownerWhy = ctx.keepOwnerWhy ? ctx.keepOwnerWhy(g, p.id) : '';
    if (ownerWhy) return h + '<p class="small fx-owner" role="note">' + esc(ownerWhy) + '</p>' + (g.status === 'open' && C.canWithdraw(g, st.me) ? '<div class="row"><button class="mini" data-act="corr-withdraw" data-id="' + esc(g.id) + '" data-process="' + esc(p.id) + '">Withdraw</button></div>' : '') + '</li>';
    if (g.status === 'open' || g.tie) acts += '<button class="btn" data-act="corr-review" data-id="' + esc(g.id) + '">' + (C.applies(g) ? 'Review and apply' : 'Review') + '</button><button class="mini" data-act="corr-applied" data-id="' + esc(g.id) + '">Mark as applied</button><button class="mini" data-act="pick" data-kind="corr-decline" data-id="' + esc(g.id) + '">Decline</button>';
    if (g.status !== 'open' || g.tie) acts += '<button class="mini" data-act="corr-reopen" data-id="' + esc(g.id) + '">Reopen</button>';
    if (g.status === 'open' && C.canWithdraw(g, st.me)) acts += '<button class="mini" data-act="corr-withdraw" data-id="' + esc(g.id) + '" data-process="' + esc(p.id) + '">Withdraw</button>';
    return h + '<div class="row">' + acts + '</div></li>';
  }

  /* "It's in vN" for an item applied before 1.16: the published versions after the correction's own, newest first. */
  function includedButtons(ctx, p, g) {
    if (!ctx.state.me) return '';
    var own = Math.min.apply(null, g.members.map(function (c) { return c.version || 0; }));
    var vs = (p.all || []).filter(function (v) { return v.info.version > own && (p.clashes || []).indexOf(v.info.version) < 0; }).slice(0, 4);
    if (!vs.length) return '';
    return '<div class="row corr-in">' + vs.map(function (v) { return '<button class="mini" data-act="corr-included" data-id="' + esc(g.id) + '" data-folder="' + esc(v.info.folder) + '">It\'s in v' + v.info.version + '</button>'; }).join('') + '</div>';
  }
  /* What publishing this draft includes: applied corrections whose change it makes, and the applied ones it leaves out because
     the draft no longer matches what was applied. */
  function publishCorrections(ctx, p) {
    var C = PF.corrections, fp = C.forPublish(p.draft.md, fixesOf(ctx, p));
    if (!fp.groups.length && !fp.left.length) return '';
    var name = function (g) { return '"' + esc(C.targetName(g)) + '"'; };
    return '<p class="small corr-pub" role="status"><b>Included in this version: ' + fp.groups.length + ' correction' + (fp.groups.length === 1 ? '' : 's') + '.</b>' +
      (fp.left.length ? ' Left out, changed since applied: ' + K.capJoin(fp.left, name) + '.' : '') + '</p>';
  }
  /* The draft a correction is compared with and applied to: the editor's (what it started from, so applying and its Undo
     share one timeline), else the draft in the folder, else the latest version, which applying makes the draft. */
  function corrBase(ctx, p) {
    var st = ctx.state, ed = st.editor && st.editor.pid === p.id && st.editor.fsKey === ctx.fsKey ? st.editor : null;
    var text = ed ? ed.base : p.draft ? p.draft.md : p.latest ? p.latest.md : '';
    return { text: text, ed: ed, dirty: !!(ed && ed.text != null && ed.text !== ed.base) || st.obPending === p.id, conflict: !!(ed && ed.conflict),
      saving: (st.draftSaving || {})[ctx.fsKey + '\n' + p.id], fresh: !p.draft };
  }
  /* One column of the comparison: the step's wording, and who does it or where it is when that's what changes. */
  function caCol(id, head, v, op, other) {
    var body;
    if (!v) body = '<p class="ca-none">' + esc(other) + '</p>';
    else {
      body = v.text ? '<p class="ca-text">' + (v.redFrom != null && v.redFrom !== v.text ? V.redline(v.redFrom, v.text) : esc(v.text)) + '</p>' : '';
      if (op === 'roles' || v.rolesToo) body += '<p class="small">Who: ' + (v.roles.length ? esc(K.capJoin(v.roles, function (r) { return '@' + r; })) : 'anyone') + '</p>';
      if ((op === 'move' || op === 'add') && v.where) body += '<p class="small">' + esc(v.where) + '</p>';
    }
    return '<section class="ca-col" aria-labelledby="' + id + '"><h3 id="' + id + '">' + head + '</h3>' + body + '</section>';
  }
  /* The dialog that applies one group of corrections to the draft: From the run's vN | Draft now | Proposed result, and
     what can be done in the state it's in. Nothing is applied that isn't clean unless the person edits or confirms it. */
  function corrApply(ctx, ov) {
    var st = ctx.state, C = PF.corrections, p = ctx.processes().filter(function (x) { return x.id === ov.pid; })[0];
    var gs = p ? fixesOf(ctx, p) : [], g = gs.filter(function (x) { return x.id === ov.gid; })[0];
    var box = function (inner) { return '<div class="overlay" data-act="close-overlay"><div class="ca-box" role="dialog" aria-modal="true" aria-labelledby="ca-t">' + inner + '</div></div>'; };
    var bar = function (t) { return '<div class="ca-bar"><h2 id="ca-t" tabindex="-1">' + t + '</h2><button type="button" class="mini" id="ca-close" data-act="close-overlay">Close</button></div>'; };
    if (!g || (g.status !== 'open' && !g.tie)) return box(bar('Apply a correction') + '<p>' + (g ? 'This correction was decided meanwhile: ' + esc(C.label(g)) + '.' : 'This correction isn\'t here anymore.') + '</p>');
    var base = corrBase(ctx, p), c = g.first, ch = g.change, edited = ov.edit ? ov.edit.text : null;
    var applied = (st.corrApplied || {})[ctx.fsKey + '\n' + p.id + '\n' + g.id] || null;
    var rv = C.review(g, base.text, ov.edit && ov.edit.text != null && (ch.op === 'wording' || ch.op === 'add') ? edited : null, { applied: applied }), stepName = c.from || (rv.now && rv.now.text) || '';
    var h = bar('Apply to the draft: ' + (stepName ? '“' + esc(stepName) + '”' : (g.target.step ? 'step ' : '') + esc(C.targetName(g))));
    h += '<p class="small"><span class="badge b-plan">' + esc(C.OP_LABEL[ch.op]) + '</span> Suggested in ' + g.runs + ' run' + (g.runs === 1 ? '' : 's') + (base.fresh ? ' · There\'s no draft yet: applying starts one from v' + esc(p.latest ? p.latest.info.version : '') + '.' : '') + '</p>';
    var stateLine = { clean: '', already: 'This is already in the draft.', changed: rv.reason, gone: rv.reason || 'This step isn\'t in the draft anymore.', manual: 'Flightdeck can\'t apply this one for you. ' + rv.reason }[rv.state];
    if (ov.edit) stateLine = 'Your edit is applied as written. Check it against the draft now.';
    if (stateLine) h += '<div class="notice ' + (rv.state === 'already' && !ov.edit ? 'good' : 'warn') + '" role="status"><span>' + esc(stateLine) + '</span></div>';
    /* The run's version: its own record of what the step said and the change it proposed. */
    var from = { text: g.from, roles: [], where: '' }, prop = C.proposal(c, null);
    var result = rv.result ? Object.assign({}, rv.result, { redFrom: rv.now && !rv.now.anchor ? rv.now.text : null }) : null;
    var said = '<section class="ca-col" aria-labelledby="ca-h-from"><h3 id="ca-h-from">From the run\'s v' + esc(c.version) + '</h3>' + (from.text ? '<p class="ca-text">' + esc(from.text) + '</p>' : '<p class="ca-none">Not recorded.</p>') +
      '<p class="small">Suggested: ' + (ch.op === 'wording' ? esc(ch.to) : esc(prop || c.why || '')) + '</p></section>';
    h += '<div class="ca-cols">' + said +
      caCol('ca-h-now', 'Draft now', rv.now && (rv.now.text || rv.now.where) ? rv.now : null, ch.op, 'Not in the draft.') +
      caCol('ca-h-res', 'Proposed result', result, ch.op, rv.removed ? 'Removed from the checklist.' : rv.state === 'manual' ? 'Made by hand in the editor.' : rv.state === 'gone' ? 'Nothing to change.' : 'Nothing to change.') + '</div>';
    var err = ov.err ? '<p class="ferr" id="ferr-' + esc(ov.err.field) + '" role="alert">' + esc(ov.err.msg) + '</p>' : '';
    if (base.conflict) h += '<div class="notice bad" role="alert"><span>Someone else changed this draft while you were editing it. Settle that in the editor first.</span></div>';
    else if (base.dirty) h += '<div class="notice warn" role="alert"><span>You have unsaved changes to this draft. Save or discard them in the editor first, so applying can\'t mix with them.</span><button type="button" class="mini" data-act="corr-open-editor" data-id="' + esc(g.id) + '">Edit</button></div>';
    else if (base.saving) h += '<p class="small" role="status">Saving the draft…</p>';
    var blocked = base.conflict || base.dirty || !!base.saving || !st.me, dis = blocked ? ' disabled' : '';
    var alts = C.alternatives(gs, g), combine = alts.length > 1 && alts.every(function (x) { return x.change.op === 'wording'; });
    var acts = '';
    if (ov.declining) {
      acts = '<label class="sr" for="ca-reason">Why not? The runs will show this.</label><input id="ca-reason" maxlength="300" placeholder="Why not? The runs will show this." data-enter="corr-ca-decline" data-id="' + esc(g.id) + '"' + (ov.err && ov.err.field === 'ca-reason' ? ' aria-invalid="true" aria-describedby="ferr-ca-reason"' : '') + '>' +
        '<button type="button" class="btn" data-act="corr-ca-decline" data-id="' + esc(g.id) + '">Decline</button><button type="button" class="mini" data-act="corr-ca-cancel">Cancel</button>';
      return box(h + (ov.err && ov.err.field === 'ca-reason' ? err : '') + '<div class="row ca-acts">' + acts + '</div>');
    }
    if (ov.edit) {
      var txt = ch.op === 'wording' || ch.op === 'add';
      if (txt) h += '<label class="field" for="ca-edit">' + (ch.op === 'add' ? 'The new step' : 'Proposed result') + '<textarea id="ca-edit" rows="3" maxlength="2000"' + (ov.err && ov.err.field === 'ca-edit' ? ' aria-invalid="true" aria-describedby="ferr-ca-edit"' : '') + '>' + esc(edited != null ? edited : '') + '</textarea></label>' + (ov.err && ov.err.field === 'ca-edit' ? err : '');
      else h += '<p class="small">Applies "' + esc(prop) + '" to the step as the draft has it now.</p>';
      if (ov.combine) h += '<p class="small">Combining ' + ov.combine.length + ' proposals: applying marks each of them as applied.</p>';
      acts = '<button type="button" class="btn go" data-act="corr-apply" data-id="' + esc(g.id) + '" data-how="edit"' + dis + (rv.state === 'gone' || rv.state === 'manual' ? ' disabled' : '') + '>Apply to draft</button><button type="button" class="mini" data-act="corr-edit-cancel">Cancel</button>';
      if (rv.state === 'manual' || rv.state === 'gone') h += '<p class="small">' + esc(rv.reason) + '</p>';
      return box(h + (ov.err && ov.err.field !== 'ca-edit' ? err : '') + '<div class="row ca-acts">' + acts + '</div>');
    }
    var apply = function (label) { return '<button type="button" class="btn go" data-act="corr-apply" data-id="' + esc(g.id) + '"' + dis + '>' + label + '</button>'; };
    var addressed = '<button type="button" class="btn" data-act="corr-addressed" data-id="' + esc(g.id) + '"' + (st.me ? '' : ' disabled') + '>Already addressed</button>';
    if (rv.state === 'clean') acts = alts.length > 1 ? apply('Use this proposal') + (combine ? '<button type="button" class="btn" data-act="corr-combine" data-id="' + esc(g.id) + '"' + dis + '>Combine into a new proposal</button>' : '') : apply('Apply to draft');
    else if (rv.state === 'already') acts = '<button type="button" class="btn go" data-act="corr-link" data-id="' + esc(g.id) + '"' + (st.me ? '' : ' disabled') + '>Link this correction</button>';
    else if (rv.state === 'changed') acts = '<button type="button" class="btn go" data-act="corr-edit" data-id="' + esc(g.id) + '"' + dis + '>Edit proposed result</button>' + addressed;
    else if (rv.state === 'gone') acts = addressed + '<button type="button" class="btn" data-act="corr-ca-declining" data-id="' + esc(g.id) + '"' + (st.me ? '' : ' disabled') + '>Decline</button>';
    else acts = '<button type="button" class="btn go" data-act="corr-open-editor" data-id="' + esc(g.id) + '">Edit</button><button type="button" class="btn" data-act="corr-addressed" data-id="' + esc(g.id) + '"' + (st.me ? '' : ' disabled') + '>Mark as applied</button>';
    if (alts.length > 1 && rv.state === 'clean') h += '<p class="small">' + (alts.length === 2 ? 'Two' : alts.length) + ' proposed changes to this step. Use one, or combine them into your own wording.</p>';
    return box(h + err + '<div class="row ca-acts">' + acts + '</div>');
  }

  /* A draft that uses something new in 2.0 publishes a version older copies can't run: say which, and what that means. */
  function publishNeeds(ctx, p) {
    var map = M.parse(p.draft.md), n = PF.publish.needs(map, PF.types.freeze(M.usedTypes(map), (ctx.data.stepTypes || {}).types)); if (!n) return '';
    var list = n.names.length === 1 ? n.names[0] : n.names.slice(0, -1).join(', ') + ' and ' + n.names[n.names.length - 1];
    /* The release that first runs all of it (PF.envelope.minimum), and the last one that can't (for a major, the last release before it). */
    var need = n.needs || '2.0', nm = need.split('.'), before = +nm[1] > 0 ? nm[0] + '.' + (+nm[1] - 1) : ({ 2: '1.22', 3: '2.16' })[nm[0]] || '1.22';
    return '<p class="small pub-needs" role="note"><b>Needs Flightdeck ' + esc(need) + ':</b> ' + esc(list) + '. Teammates on Flightdeck ' + esc(before) + ' or earlier see this version but can\'t run it until they update. Leave ' + (n.names.length === 1 ? 'it' : 'these') + ' out if they need to run it now.</p>';
  }
  /* The checklist's views (2.16): one strip under the title, the same nav the workspace's view control is. Edit keeps its
     conditions (Edit anyway while someone else has the draft open; not during a restore, nor for a proposal only), and
     Practice has the same ones and counts the practice kept in this tab. */
  function stepsWords(n) { return n.toLocaleString('en-US') + ' step' + (n === 1 ? '' : 's'); }
  function viewStrip(ctx, p) {
    var st = ctx.state, tab = V.tabOf(ctx), restoring = (st.draftSaving || {})[ctx.fsKey + '\n' + p.id] === 'restore', others = (p.editing || []).length > 0;
    var canEdit = !restoring && !p.proposedOnly, cnt = canEdit && ctx.practiceCount ? ctx.practiceCount(p.id) : null;
    var b = function (act, id, text, cur, label) { return '<button type="button" class="pv-b" data-act="' + act + '"' + (id != null ? ' data-id="' + esc(id) + '"' : '') + (cur ? ' aria-current="page"' : '') + (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + text + '</button>'; };
    var h = b('ptab', 'overview', 'Overview', tab === 'overview');
    if (canEdit) h += b('ptab', 'edit', I('edit') + (others ? 'Edit anyway' : 'Edit'), false);
    if (canEdit) { var w = others ? 'Practice anyway' : 'Practice'; h += b('pv-practice', others ? 'anyway' : null, I('play') + w + (cnt && cnt.done ? ' · ' + cnt.done + ' of ' + cnt.total : ''), false, cnt && cnt.done ? w + ', ' + cnt.done + ' of ' + cnt.total + ' steps answered' : null); }
    if ((p.all || []).length) h += b('ptab', 'insights', I('chart') + 'How runs go', tab === 'insights');
    return '<nav class="pviews" aria-label="Checklist views">' + h + '</nav>';
  }
  function process(ctx) {
    var st = ctx.state, p = ctx.processes().filter(function (x) { return x.id === st.processId; })[0];
    if (!p) {
      /* Its draft was removed while it had edits that aren't saved: keep them reachable, to copy or to save again. */
      var lost = st.editor && st.editor.text != null ? st.editor : null;
      if (lost) return notices(ctx) + '<section class="panel stack" role="alert"><h2>This draft was removed from the folder</h2><p>Your edits that weren\'t saved are below. Save them as the draft again, or copy them.</p>' +
        '<div class="row"><button class="btn go" data-act="recover-draft">Save as the draft again</button><button class="mini" data-act="copy-map">' + I('copy') + 'Copy</button><span id="copy-msg" class="small" role="status"></span></div><pre class="source" id="map-source" tabindex="0">' + esc(lost.text) + '</pre></section>';
      return notices(ctx) + '<div class="panel">That checklist wasn\'t found. <button class="mini" data-act="home">Back to Home</button></div>';
    }
    /* Editing a draft takes the whole page (manage.js). */
    if (V.tabOf(ctx) === 'edit') return V.editTab(ctx, p);
    var pub = p.latest, h = '', shown = V.shownOf(p, st);
    /* The place frame's row 1 (2.16, docs/design.md section 34): ‹ Current version (an older version only) and the title with
       its status in LEFT, the view strip in CENTER, then Plan a run and Start a run (the one primary, green) on the right. */
    var older = V.tabOf(ctx) === 'overview' && shown && !shown.current;
    var runs = ctx.data.runs.filter(function (r) { return r.process === p.id; }).sort(function (a, b) { return a.created < b.created ? 1 : a.created > b.created ? -1 : runKey(a).localeCompare(runKey(b)); });
    var unreadRuns = (st.unread || {}).runs || {}, missingRuns = st.missing || {};
    var active = V.tabOf(ctx) === 'overview' ? runs.filter(function (r) {
      var key = runKey(r);
      return r.state === 'running' && !r.ended && !r._unrunnable && !R.isTest(r) &&
        !Object.prototype.hasOwnProperty.call(unreadRuns, key) && !Object.prototype.hasOwnProperty.call(missingRuns, key);
    }) : [];
    var nums = V.tabOf(ctx) === 'overview' ? V.runNumbers(ctx, p) : null;
    h += V.workHead({ hid: 'page-h', h1attrs: ' tabindex="-1"', cls: 'phd', h1: esc(p.title), back: older ? V.backc('back-current', null, 'Current version') : '',
      status: [{ kind: 'd', html: pub ? stepsWords(M.steps(pub.map).length) + (nums && nums.usual != null ? ', usually ' + esc(V.about(nums.usual)) : '') : 'Not published yet' }],
      views: viewStrip(ctx, p),
      acts: pub ? '<button class="btn" data-act="plan-run" data-id="' + esc(p.id) + '">Plan a run</button><button class="btn' + (active.length ? '' : ' go') + '" data-act="start" data-id="' + esc(p.id) + '">' + I('play') + (active.length ? 'Start a separate run' : 'Start a run') + '</button>' : '' }); h += notices(ctx);
    var allLabel = 'All ' + runs.length.toLocaleString('en-US') + ' runs';
    var allRuns = runs.length > 3 ? '<button class="btn" data-act="runs-of" data-id="' + esc(p.id) + '">' + allLabel + '</button>' : '';
    var shownActive = active.slice(0, 3), slots = 3 - shownActive.length;
    /* A run that needs you leads the page, above the checklist, as one row; the rest stay under it (DESIGN.md, Where to look). */
    var needs = shownActive.filter(function (r) { return R.standing(r, R.mapOf(r), st.me).s === 'need'; })[0], others = shownActive.filter(function (r) { return r !== needs; });
    var going = others.length ? '<section class="plain" aria-labelledby="active-run-h"><div class="sec"><h2 id="active-run-h">Going now</h2>' + allRuns + '</div>' + K.runRows(ctx, others) + '</section>' : '';
    var needRow = needs ? '<section class="cl-needs gold" aria-label="A run that needs you">' + K.runRows(ctx, [needs]) + '<button type="button" class="btn go" data-act="open-run" data-id="' + esc(runKey(needs)) + '">Open the run</button>' +
      (!others.length && runs.length > 3 ? '<button type="button" class="linkish" data-act="runs-of" data-id="' + esc(p.id) + '">' + allLabel + '</button>' : '') + '</section>' : '';
    var dWhy = p.draft && ((st.unread || {}).drafts || {})[p.draft.file];
    if (dWhy) h += '<div class="notice bad" role="alert"><span><b>' + esc(p.draft.file) + ' couldn\'t be read on the last check</b> (' + esc(dWhy) + '). This is the version read before. It isn\'t edited or saved over until it reads again.</span><span class="row"><button class="btn" data-act="refresh">Try again</button><button class="mini" data-act="recovery" data-id="a-file-cant-be-read">What to do</button></span></div>';
    /* Drafts sharing this process: named in the line when there are a few; past 3, one summary line and a fold naming them
       50 at a time (2.11, D10), built only for the names shown. */
    if (p.sharedDrafts) {
      var sd = p.sharedDrafts, sdk = 'dupes:' + p.id, code = function (f) { return '<code>' + esc(f) + '</code>'; };
      h += '<div class="notice bad shared-drafts" role="alert"><div><b>' + sd.length.toLocaleString('en-US') + ' drafts say process: ' + esc(p.id) + '</b>' + (sd.length <= 3 ? ' (' + sd.map(code).join(', ') + ')' : '') + '. This page shows ' + esc(p.draft.file) + '. Settle which one is right before you publish.' +
        (sd.length > 3 ? '<details data-disc="' + esc(sdk) + '"' + ((st.disc || {})[sdk] ? ' open' : '') + '><summary class="small">Which files</summary>' + K.list(st, sdk, sd, { keyOf: function (f) { return f; }, focusOf: function (f) { return K.byId('sd-' + p.id + '-' + f); },
          draw: function (shown) { return '<ul class="small sd-names">' + shown.map(function (f) { PF.perf.add('dupes.name'); return '<li id="' + esc('sd-' + p.id + '-' + f) + '" tabindex="-1">' + code(f) + '</li>'; }).join('') + '</ul>'; } }) + '</details>' : '') +
        '</div><button class="mini" data-act="recovery" data-id="onedrive-made-a-copy-of-a-draft-peoplejson-or-a-step-type">What to do</button></div>';
    }
    if (p.proposedOnly) h += '<div class="notice"><span><b>Proposed, not drafted yet.</b> Your AI assistant proposed this checklist. Review it below; applying it creates the draft.</span></div>';
    h += editingNote(ctx, p);
    if (p.clashes.length) h += '<div class="notice bad"><span>Two people published version ' + esc(K.capJoin(p.clashes)) + ' at the same time. Neither is used until one is removed from <code>publications/' + esc(p.id) + '</code>. Publish again to make a clean next version.</span></div>';
    /* One version that can't be used is one notice, as before; more are one notice with them 20 at a time (2.11). */
    if (p.broken.length === 1) h += '<div class="notice warn"><span>' + esc(p.broken[0].folder) + ': ' + esc(p.broken[0].why) + '</span></div>';
    else if (p.broken.length) h += '<div class="notice warn pub-broken"><div><b>' + p.broken.length.toLocaleString('en-US') + ' versions in <code>publications/' + esc(p.id) + '</code> can\'t be used.</b>' +
      '<details data-disc="pub-broken:' + esc(p.id) + '"' + ((st.disc || {})['pub-broken:' + p.id] ? ' open' : '') + '><summary class="small">Which ones, and why</summary>' +
      K.list(st, 'pub-broken:' + p.id, p.broken, { page: 20, keyOf: function (b) { return b.folder; }, focusOf: function (k) { return K.byId('pb-' + k); },
        draw: function (shown) { return '<ul class="small">' + shown.map(function (b) { PF.perf.add('pub.broken'); return '<li id="' + esc('pb-' + b.folder) + '" tabindex="-1">' + esc(b.folder) + ': ' + esc(b.why) + '</li>'; }).join('') + '</ul>'; } }) + '</details></div></div>';
    /* C3 (2.8): the latest version's linked steps that can't start their child as it is now. */
    /* One is one notice, as before; more are one notice, announced once, with each step 20 at a time in its fold (2.11, D10). */
    if (pub && ctx.procOf) {
      var lb = PF.links.broken(pub.map, PF.links.childrenFrom(ctx.procOf)), lbk = 'links-broken:' + p.id;
      var lbText = function (b) { PF.perf.add('links.broken'); return esc(U.stepLabel(b.step)) + ' passes ' + esc(b.names.slice(0, 50).join(', ') + (b.names.length > 50 ? ', and ' + (b.names.length - 50) + ' more' : '')) + ' to ' + esc(b.title) + ', whose latest version (v' + esc(b.version) + ') doesn\'t have ' + (b.names.length > 1 ? 'them' : 'it') + '.'; };
      if (lb.length === 1) h += '<div class="notice warn" role="status"><span>' + lbText(lb[0]) + ' New runs can\'t start that child until this checklist changes.</span></div>';
      else if (lb.length) h += '<div class="notice warn links-broken" role="status"><div><b>' + lb.length.toLocaleString('en-US') + ' linked steps can\'t start their child as it is now.</b> New runs can\'t start those children until this checklist changes.' +
        '<details data-disc="' + esc(lbk) + '"' + ((st.disc || {})[lbk] ? ' open' : '') + '><summary class="small">Which steps, and why</summary>' + K.list(st, lbk, lb, { page: 20, keyOf: function (b) { return b.step.id; }, focusOf: function (k) { return K.byId('lb-' + p.id + '-' + k); },
          draw: function (shown) { return '<ul class="small">' + shown.map(function (b) { return '<li id="' + esc('lb-' + p.id + '-' + b.step.id) + '" tabindex="-1">' + lbText(b) + '</li>'; }).join('') + '</ul>'; } }) + '</details></div></div>';
    }
    /* One page: the checklist in the middle, edited in place; how runs go opens on its own with a way back. */
    if (V.tabOf(ctx) === 'insights') return h + (insights(ctx, p) || '<section class="panel"><p class="small">No runs yet. This fills in after the first run.</p></section>');
    var head = h; h = '<div class="stack">' + needRow;
    if (p.draft && p.draftChanged) {
      var c = M.check(M.parse(p.draft.md), V.checkOptions(ctx));
      h += '<section class="panel"><div class="row between"><h2 style="margin:0">Draft · ' + esc(p.draft.file) + '</h2><span class="small">' + (p.typesChanged && p.typesChanged.length ? 'Step type ' + esc(K.capJoin(p.typesChanged)) + ' changed since v' + pub.info.version + '; publish to use it' : p.draftChanged ? 'Has changes not yet published' : 'Same as the published version') + '</span></div>' + (p.draftTitle ? '<p class="small">Renamed to ' + esc(p.draftTitle) + ' in the draft. Publishing makes it the checklist\'s name.</p>' : '') + checkList(c, ctx.state, 'checks-ov') + designTips(ctx, p.draft.md, p.id, 'tips-ov');
      if (p.draftChanged) {
        var cp = st.msg && st.msg.corrPractice;
        if (cp && cp.pid === p.id) h += '<p class="small">' + (pub ? 'New runs still use v' + esc(pub.info.version) + '.' : 'Publish the draft before starting a run.') + '</p>';
        /* Publishing takes the draft in the folder: while newer edits wait unsaved in the editor, it would publish the older text. */
        var base = corrBase(ctx, p), shots = ctx.shotBusy ? ctx.shotBusy(p.id) : 0, held = base.dirty || base.conflict || shots;
        h += '<div class="row" style="margin-top:12px"><label class="field" style="flex:1;min-width:240px" for="change-note">What changed (one line, required)<input id="change-note" maxlength="200"' + (pub ? '' : ' value="First version"') + ' placeholder="e.g. Require the full test gate after the rebase"></label>' +
          '<button class="btn go" data-act="publish" data-id="' + esc(p.id) + '"' + (c.blockers.length || !st.me || held ? ' disabled' : '') + (held ? ' aria-describedby="pub-why"' : '') + '>Publish v' + PF.publish.nextVersion(p.taken || p.all.map(function (x) { return x.info; })) + '</button></div>' +
          (held ? '<p class="small" id="pub-why">' + (base.dirty || base.conflict ? 'Your edits aren\'t saved, so they wouldn\'t be in this version. Save or discard them in the editor first.' : 'A screenshot is still being added to this draft. Publish when it\'s done.') + '</p>' : '') +
          '<p class="small">Anyone can publish. It\'s logged with your name, the time and the change note, and runs already started keep their version.</p>' + publishNeeds(ctx, p) + publishCorrections(ctx, p);
        /* Kept open through redraws (state.disc), so Show more and a refresh don't fold it away from the change someone is on. */
        var cmpKey = 'draft-diff:' + p.id;
        if (pub) h += '<details style="margin-top:8px" data-disc="' + esc(cmpKey) + '"' + ((st.disc || {})[cmpKey] ? ' open' : '') + '><summary class="small" style="cursor:pointer">Compare the draft with v' + pub.info.version + '</summary>' + diffHtml(PF.publish.diff(pub.md, p.draft.md), st, 'draft-diff') + '</details>';
      }
      h += '</section>';
    }
    h += proposalsPanel(ctx, p);
    h += V.checklistPanel(ctx, p, nums);
    h += '</div>' + going;
    var mine = K.keeps(ctx, p);
    var skillsLater = !mine || !!(pub && p.all.length === 1 && !p.skills.length && !runs.some(function (r) { return !R.isTest(r); }));
    /* The rest is a card a question, side by side: what to change, how runs go, and what's kept on it. */
    var later = !skillsLater && notYet(ctx, p, pub);
    var view = st.clView === 'plan' || st.clView === 'md';
    var split = !view && !!pub && runs.some(function (r) { return !R.isTest(r); }) && M.steps(pub.map).length <= SPLIT_STEPS;
    var fx = fixesPanel(ctx, p), skl = skillsLater ? '' : skillsPanel(ctx, p), seen = V.howLong(ctx, p, runs) + V.whoDone(ctx, p, nums), ready = skillsLater || later ? '' : readyPanel(ctx, p, pub);
    h += '<div class="cards cl-cards">' + (split ? skl + ready : fx + skl + seen + ready);
    /* Versions: the newest on show, earlier ones folded; one line each; the change note shows in full on hover and in Changes. */
    var verLi = function (v, i) {
      var older = p.all[i + 1];
      return '<li id="' + esc('ver-' + v.folder) + '" tabindex="-1"><b>v' + v.info.version + '</b><span><span class="clip" title="' + esc(v.info.changes) + '">' + esc(v.info.changes) + '</span><span class="small">' + esc(U.day(v.info.publishedAt)) + '</span></span>' +
        '<span class="row">' + (older ? '<button class="mini" data-act="diff" data-id="' + esc(v.folder) + '" aria-expanded="' + (st.diffOf === v.folder) + '">Changes</button>' : '') + '<button class="mini" data-act="view-version" data-id="' + esc(v.folder) + '" aria-pressed="' + (st.mapVer === v.folder) + '">View</button></span></li>' +
        (st.diffOf === v.folder && older ? '<li style="display:block">' + diffHtml(PF.publish.diff(older.md, v.md), st, 'ver-diff') + '</li>' : '');
    };
    /* Staging (2.1) lives inside the closed All versions disclosure, so nobody who never stages sees it. */
    var earlier = p.all.slice(1), stg = stagesHtml(ctx, p), verOpen = (st.disc || {})['vers:' + p.id] || earlier.some(function (v) { return st.diffOf === v.folder || st.mapVer === v.folder; });
    var next = h;
    h = '<section class="panel" aria-labelledby="ver-h"><h2 id="ver-h">Versions</h2>' + (pub ? '<p class="small">v' + pub.info.version + ' published ' + esc(U.day(pub.info.publishedAt)) + ' by ' + esc(nameOf(ctx, pub.info.publishedBy)) + '. Owner ' + esc(nameOf(ctx, pub.map.meta.owner)) + '. ' + esc(p.category) + '.</p>' : p.category ? '<p class="small">' + esc(p.category) + '</p>' : '') + '<ul class="vlist compact">' + (p.all.length ? verLi(p.all[0], 0) : '<li class="small">Not published yet. Edit the checklist, then publish it.</li>') + '</ul>' +
      (earlier.length || stg ? '<details data-disc="vers:' + esc(p.id) + '"' + (verOpen ? ' open' : '') + '><summary class="small">All versions' + (earlier.length ? ' (' + p.all.length + ')' : '') + '</summary>' + (earlier.length ? K.list(st, 'vers:' + p.id, earlier.map(function (v, i) { return { v: v, i: i + 1 }; }), { keyOf: function (x) { return x.v.folder; }, focusOf: function (k) { return K.byId('ver-' + k); },
        keep: earlier.filter(function (v) { return st.diffOf === v.folder || st.mapVer === v.folder; }).map(function (v) { return v.folder; }), keptLabel: 'The version you have open',
        draw: function (shown) { return '<ul class="vlist compact">' + shown.map(function (x) { return verLi(x.v, x.i); }).join('') + '</ul>'; } }) : '') + stg + '</details>' : '') + (later ? readyPanel(ctx, p, pub, true) : '') + '</section>';
    var recent = runs.filter(function (r) { return active.indexOf(r) < 0; }).slice(0, slots);
    /* Folded (4.6): the bars above already show when each ran, how long it took and how it ended. Their names are in here. */
    var rrh = '<h2 id="pr-h">Recent runs' + (recent.length ? ' · ' + recent.length : '') + '</h2>', rr = 'rr:' + p.id;
    if (recent.length || !runs.length) h += (recent.length ? '<details class="panel fold" data-disc="' + esc(rr) + '"' + ((st.disc || {})[rr] ? ' open' : '') + '><summary>' + rrh + '</summary>' : '<section class="panel" aria-labelledby="pr-h">' + rrh) + (recent.length ? '<ul class="plist">' + recent.map(function (r) {
      var hl = K.headline(r, R.mapOf(r));
      return '<li><button data-act="open-run" data-id="' + esc(runKey(r)) + '"><span class="t">' + esc(r.title) + '</span><span class="pill ' + hl.s + '">' + esc(r.ended ? R.outcomeText(r, K.outcomeWord) : 'Going') + '</span><span class="small">' + esc(U.day(r.created)) + ' · ' + esc(K.verWord(r)) + '</span></button></li>';
    }).join('') + '</ul>' + (active.length ? '' : allRuns) : '<p class="small">No runs yet. Start one with <b>Start a run</b>.</p>') + (recent.length ? '</details>' : '</section>');
    var tail = libraryPanel(ctx, p) + (skillsLater ? skillsFold(ctx, p, pub) : '');
    /* With runs behind it, and short enough to read in one column, the page has two sides (DESIGN.md, pages that aren't
       about time): the next run first in the page, how the past ones went beside it. A long checklist keeps the width. */
    if (split)
      return head + '<div class="cl-split"><div class="cl-next">' + next + tail + '</div></div><aside class="cl-past stack" aria-label="How past runs went"><div class="cards cl-cards">' + seen + fx + h + '</div></aside></div>';
    return head + next + h + tail + '</div>';
  }
  var SPLIT_STEPS = 60;

  /* ---------- proposals from AI assistants and who's editing (docs/design.md section 27) ---------- */
  var FIT_WORDS = {
    ready: 'Ready to apply: it starts from the draft as it is now.', older: 'This started from an older draft.', already: 'Already in the draft.',
    waiting: 'Waiting for an earlier proposal.', review: 'The proposal it follows was declined or replaced. Review it.', replaced: 'Replaced by a newer proposal.',
    invalid: 'Can\'t be used: it links to another session\'s proposal, or to itself.', applied: 'Applied.', 'applied-twice': 'Applied twice.', declined: 'Declined.',
    unknown: 'Can\'t tell what happened: a record about it can\'t be read yet.'
  };
  var REC_WORDS = { maybe: 'May already be applied.', tried: 'Tried before, not applied.', reopened: 'Reopened.', 'decided-twice': 'Decided twice.' };
  function propWords(x) {
    var w = FIT_WORDS[x.fit] || '', r = REC_WORDS[x.rec && x.rec.state];
    return r && x.fit !== 'applied' && x.fit !== 'applied-twice' && x.fit !== 'declined' && x.fit !== 'unknown' ? r + ' ' + w : w;
  }
  /* Apply straight from the list only for a fast-forward with no record at all; anything tried before goes through Review. */
  function listApply(x) { return x.fit === 'ready' && x.rec && x.rec.state === 'pending'; }
  function canDecide(x) { return x.fit !== 'invalid' && x.fit !== 'replaced' && x.fit !== 'applied' && x.fit !== 'applied-twice' && x.fit !== 'declined' && x.fit !== 'unknown'; }
  /* Stages (2.1, docs/design.md section 31): each with its status worked out from the saved files, Make vN the default, Retire
     and Reopen; and Stage the draft when there's a changed draft. Anyone may do these; each is logged with their name. */
  function stagesHtml(ctx, p) {
    var st = ctx.state, procs = (ctx.data.stages || {}).procs || {}, sp = Object.prototype.hasOwnProperty.call(procs, p.id) ? procs[p.id] : null, S = PF.staging, me = !!st.me, busy = st.stageBusy === p.id;
    var next = PF.publish.nextVersion(p.taken || p.all.map(function (x) { return x.info; }));
    var canStage = me && !!p.draft && !!p.draftChanged && !p.proposedOnly;
    if (!sp && !canStage) return '';
    /* Decisions that can't be read could say it's retired: no status is shown as settled and nothing can be changed until they read. */
    var held = !!sp && (!!(ctx.data.failed || {}).stages || !!sp.unlisted || sp.unread.length > 0 || sp.refused.some(function (r) { return /\/decisions\//.test(r.path); }));
    /* 50 at a time (2.11): a stage's status, sign-off and test runs are worked out only for the ones drawn. A stage just made
       is drawn whatever the page (state.justShown). */
    var row = function (s) {
      PF.perf.add('stage.row');
      var li = '<li class="stg" id="' + esc('stg-' + s.folder) + '" tabindex="-1">';
      if (s.newer) return li + '<b>Staged</b><span><span class="small">' + esc(s.folder) + ': ' + esc(s.why) + '</span></span></li>';
      if (!s.ok) return li + '<b>Staged</b><span><span class="small">' + esc(s.folder) + ' is incomplete: nothing runs from it.</span></span></li>';
      var x = S.status(s, sp.decisions, p.all), i = s.info, id = esc(s.folder), b = '';
      var word = x.status === 'promoted' ? 'Published as v' + x.pub.info.version : held ? 'Status unknown until its decisions can be read' : x.status === 'retired' ? 'Retired' : x.status === 'tie' ? 'Two decisions disagree' : '';
      if (held) b = '';
      else if (me && x.status === 'staged') b = '<button class="mini" data-act="start-test" data-id="' + id + '"' + (busy ? ' disabled' : '') + '>Start a test run</button><button class="mini" data-act="promote-stage" data-id="' + id + '"' + (busy ? ' disabled' : '') + '>Make v' + next + ' the default</button><button class="mini" data-act="retire-stage" data-id="' + id + '"' + (busy ? ' disabled' : '') + '>Retire</button>';
      else if (me && (x.status === 'retired' || x.status === 'tie')) b = (x.status === 'tie' ? '<button class="mini" data-act="retire-stage" data-id="' + id + '"' + (busy ? ' disabled' : '') + '>Retire</button>' : '') + '<button class="mini" data-act="reopen-stage" data-id="' + id + '"' + (busy ? ' disabled' : '') + '>Reopen</button>';
      /* Its test runs (2.1 slice 6): said only once it has some, with its sign-off, and Sign off for its owner once enough are clean. */
      var sg = stageSign(ctx, p, s.folder), tw = '';
      var anyTest = (ctx.data.runs || []).some(function (r) { return r.process === p.id && r.folder === s.folder && PF.run.isTest(r); });
      if (sg.ready && anyTest) tw = ' · ' + sg.ready.clean + ' of ' + sg.ready.needed + ' clean test runs' + (sg.signs.length ? ' · Signed off by ' + nameOf(ctx, sg.signs[0].by) : sg.hold && sg.hold.kind === 'newer' ? ' · Signed off with a newer Flightdeck: update to see it' : sg.unknown ? ' · Can\'t tell whether it was signed off: ' + sg.unknown : '');
      if (sg.as) b += '<button class="mini" data-act="signoff-stage" data-id="' + id + '"' + (busy ? ' disabled' : '') + '>Sign off staged v' + esc(i.stage.proposed) + '</button>';
      return li + '<b>Staged</b><span><span class="clip" title="' + esc(i.changes) + '">' + esc(i.changes) + '</span><span class="small">' + esc(U.day(i.stagedAt)) + ' by ' + esc(nameOf(ctx, i.stagedBy)) + (word ? ' · ' + esc(word) : '') + esc(tw) + '</span></span>' + (b ? '<span class="row">' + b + '</span>' : '') + '</li>';
    };
    var list = sp ? sp.stages : [];
    var gone = (ctx.data.failed || {}).stages;
    return (sp && (sp.unlisted || gone) ? '<p class="small">' + esc(sp.unlisted || 'staged/ couldn\'t be read (' + gone + ')') + '. Staged versions are shown as last read.</p>' : held ? '<p class="small">A decision on these staged versions can\'t be read now, so they can\'t be changed until it can. Folder health names it.</p>' : '') +
      (list.length ? K.list(st, 'stages:' + p.id, list, { keyOf: function (s) { return s.folder; }, focusOf: function (k) { return K.byId('stg-' + k); }, shownWord: 'staged',
        draw: function (shown) { return '<ul class="vlist compact">' + shown.map(row).join('') + '</ul>'; } }) : '') +
      (canStage ? '<p class="small"><button class="mini" data-act="stage-draft" data-id="' + esc(p.id) + '"' + (busy ? ' disabled' : '') + '>Stage the draft for testing</button> Only test runs use it until someone makes it the default.</p>' : '');
  }
  function proposalsPanel(ctx, p) {
    var pr = p.proposed;
    if (!pr || (!pr.list.length && !pr.bad.length)) return '';
    var h = '<section class="panel" aria-labelledby="pp-h"><h2 id="pp-h" tabindex="-1">Proposed changes · ' + pr.list.length + '</h2>' +
      '<p class="small">From your AI assistant, when the draft was open in an editor or had changed since it was read. Review one, then apply or decline it.</p>';
    if (pr.list.length) h += '<ul class="rlist props">' + pr.list.map(function (x) {
      var m = x.meta;
      return '<li class="prop"><div><b>' + esc(m.note || 'A change to the draft') + '</b><div class="small">' + esc(m.by ? nameOf(ctx, m.by) + '’s AI assistant' : 'Your AI assistant') + ' · ' + esc(U.when(m.at)) + '</div>' +
        '<div class="small prop-st">' + esc(propWords(x)) + '</div></div><div class="row">' +
        '<button class="mini" data-act="prop-review" data-id="' + esc(x.id) + '">Review</button>' +
        (listApply(x) ? '<button class="btn go" data-act="prop-apply" data-id="' + esc(x.id) + '">Apply</button>' : '') +
        (canDecide(x) ? '<button class="mini" data-act="prop-decline" data-id="' + esc(x.id) + '">Decline</button>' : '') +
        (x.fit === 'declined' ? '<button class="mini" data-act="prop-reopen" data-id="' + esc(x.id) + '">Reopen</button>' : '') + '</div></li>';
    }).join('') + '</ul>';
    if (pr.older) h += '<p class="small">… and ' + pr.older + ' older proposal' + (pr.older === 1 ? '' : 's') + '.</p>';
    if (pr.bad.length) h += '<p class="small">' + pr.bad.length + ' proposal' + (pr.bad.length === 1 ? ' can\'t' : 's can\'t') + ' be read yet (' + esc(pr.bad.slice(0, 3).map(function (b) { return b.name + ' ' + b.why; }).join('; ')) + '). Flightdeck tries again on the next refresh.</p>';
    return h + '</section>';
  }
  /* Who else has this draft open, as far as this computer can see right now: a courtesy, not a lock. */
  function editingNote(ctx, p) {
    var eds = p.editing || [];
    if (!eds.length) return '';
    var secs = function (ms) { var s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + ' second' + (s === 1 ? '' : 's') : Math.round(s / 60) + ' minute' + (Math.round(s / 60) === 1 ? '' : 's'); };
    /* 50 editors and how many more (D10, code review round 10): everyone on the team could have it open. */
    return '<div class="notice edit-by"><span>' + K.capJoin(eds, function (e) { return '<b>Being edited by ' + esc(nameOf(ctx, e.by)) + (e.device ? ' on ' + esc(e.device) : '') + '</b> (seen ' + secs(e.ago) + ' ago).'; }, ' ', 'edit-by', function (n) { return ' And ' + n.toLocaleString('en-US') + ' more.'; }) +
      ' Flightdeck shows the editors this computer can see right now.</span></div>';
  }
  /* The editor's line about which window is the main editor for this draft (the one that will apply proposals live). */
  function mainNote(ctx, p) {
    var m = p.main;
    if (!m && !(p.editing || []).length) return '';
    var btn = '<button type="button" class="mini" data-act="main-editor">Make this the main editor</button>';
    if (m && m.me) return '<div class="notice"><span>This is the main editor for this draft.</span></div>';
    if (m && m.ambiguous && m.claimRev) return '<div class="notice warn"><span>Two editors claimed this draft at once. Choose Make this the main editor to settle it.</span>' + btn + '</div>';
    if (m && m.by && m.lost) return '<div class="notice"><span>' + esc(nameOf(ctx, m.by)) + ' made their editor the main one for this draft. You can still edit and save.</span>' + btn + '</div>';
    return '<div class="notice"><span>More than one editor has this draft open.</span>' + btn + '</div>';
  }
  /* Review: what the change does to the draft, its checks, ID changes, what happened before (attempts and decisions), and
     only the actions that fit. ov: { item, proposal (read whole, on demand), draftText, records, err, busy }. */
  function proposalReview(ctx, ov) {
    var x = ov.item, m = x ? x.meta : null;
    var box = function (inner) { return '<div class="overlay" data-act="close-overlay"><div class="ca-box" role="dialog" aria-modal="true" aria-labelledby="pr-t">' + inner + '</div></div>'; };
    var bar = '<div class="ca-bar"><h2 id="pr-t" tabindex="-1">Review your AI assistant’s change</h2><button type="button" class="mini" id="pr-close" data-act="close-overlay">Close</button></div>';
    if (!x) return box(bar + '<p>This proposal isn\'t in the folder any more.</p>');
    var h = bar + '<p><b>' + esc(m.note || 'A change to the draft') + '</b></p><p class="small">' + esc(m.by ? nameOf(ctx, m.by) + '’s AI assistant' : 'Your AI assistant') + (m.label ? ' (' + esc(m.label) + ')' : '') + ' · ' + esc(U.when(m.at)) + '</p>';
    h += '<p class="prop-st">' + esc(propWords(x)) + '</p>';
    if (ov.err) h += '<div class="notice bad" id="pr-err"><span>' + esc(ov.err) + '</span></div>';
    if (!ov.proposal) return box(h + '<p class="small" role="status">' + (ov.loadErr ? esc(ov.loadErr) : 'Reading it…') + '</p>');
    var maybe = x.rec && (x.rec.state === 'maybe' || (x.rec.open && x.rec.open.length));
    if (maybe) h += '<div class="notice warn"><span>Flightdeck started applying this but couldn\'t record what happened. Compare it with the draft below, then mark it as applied or apply it again.</span></div>';
    var recs = ov.records || [];
    /* 20 at a time, in order (2.11); what the actions below allow is still worked out from every record. */
    var rec = function (r, k) {
      var li = '<li id="prop-rec-' + K.domKey(k) + '" tabindex="-1">';
      if (!r.rec) return li + '<code>' + esc(r.name) + '</code> can\'t be read yet. It may still be arriving.</li>';
      var who = esc(nameOf(ctx, r.rec.by)) + ' · ' + esc(U.when(r.rec.at));
      return li + (r.rec.kind === 'attempt' ? 'Started applying it' + (r.rec.how === 'live' ? ' in an editor' : '') : esc(DEC_WORDS[r.rec.status] || r.rec.status)) + ' · ' + who + '</li>';
    };
    if (recs.length) h += '<details open><summary class="small">What happened before (' + recs.length + ')</summary>' + K.list(ctx.state, 'prop-recs', recRows(recs), { page: 20, inDialog: true, keyOf: function (x) { return x.k; }, focusOf: function (k) { return '#prop-rec-' + K.domKey(k); }, draw: function (shown) { return '<ul class="small">' + shown.map(function (x) { return rec(x.r, x.k); }).join('') + '</ul>'; } }) + '</details>';
    var draftText = ov.draftText == null ? '' : ov.draftText, d = PF.proposals.diff(draftText, ov.proposal.text);
    h += '<h3 class="small">' + (ov.draftText == null ? 'Compared with nothing (there\'s no draft yet)' : 'Compared with the draft as it is now') + '</h3>';
    h += d.tooMany ? '<p class="small">Too many changes to show line by line.</p>' : capDiff(d.rows);
    var ids = PF.proposals.ids(draftText, ov.proposal.text);
    if (ids.removed.length || ids.renamed.length) h += '<div class="notice warn"><span>' + (ids.removed.length ? 'Step or phase IDs this removes: ' + esc(K.capJoin(ids.removed)) + '. ' : '') + (ids.renamed.length ? 'IDs it changes: ' + esc(K.capJoin(ids.renamed, function (r) { return r.from + ' → ' + r.to; })) + '. ' : '') + 'Runs and skills that name them will need a look.</span></div>';
    var c = M.check(M.parse(ov.proposal.text), V.checkOptions(ctx));
    h += '<h3 class="small">Checks on the proposed text</h3>' + checkList(c, ctx.state, 'checks-prop', { inDialog: true });
    var blocked = recs.some(function (r) { return !r.rec; }), acts = '';
    if (x.fit === 'ready' && !blocked && x.rec.state !== 'applied' && x.rec.state !== 'applied-twice') acts += '<button type="button" class="btn go" data-act="prop-apply" data-id="' + esc(x.id) + '"' + (ov.busy ? ' disabled' : '') + '>' + (recs.length ? 'Apply again' : 'Apply') + '</button>';
    if (maybe && !blocked) acts += '<button type="button" class="btn" data-act="prop-mark-applied" data-id="' + esc(x.id) + '">Mark as applied</button>';
    else if (x.fit === 'already' && !blocked && x.rec.state !== 'applied') acts += '<button type="button" class="btn" data-act="prop-mark-applied" data-id="' + esc(x.id) + '">Mark as applied</button>';
    if (canDecide(x)) acts += '<button type="button" class="mini" data-act="prop-decline" data-id="' + esc(x.id) + '">Decline</button>';
    if (x.fit === 'declined') acts += '<button type="button" class="mini" data-act="prop-reopen" data-id="' + esc(x.id) + '">Reopen</button>';
    h += '<div class="row ca-acts" id="pr-acts">' + acts + '<button type="button" class="mini" data-act="close-overlay">Close</button></div>';
    return box(h);
  }
  /* A proposal's records, each keyed by its file's name. */
  function recRows(recs) { var ks = K.uniqKeys(recs, function (r) { return r.name; }); return recs.map(function (r, i) { return { r: r, k: ks[i] }; }); }
  var DEC_WORDS = { applied: 'Applied', declined: 'Declined', reopened: 'Reopened', withdrawn: 'Taken back before it was saved', 'not-saved': 'Not saved: someone else changed the draft', cancelled: 'Stopped: the draft changed while it was being applied', overwritten: 'Saved, then replaced by another change before Flightdeck read it back' };
  function capDiff(rows) {
    if (!rows.some(function (r) { return r.op === '+' || r.op === '-'; })) return '<p class="small">No differences.</p>';
    return '<div class="diff">' + rows.map(function (r) { return r.op === '+' ? '<span class="add">+ ' + esc(r.text) + '</span>' : r.op === '-' ? '<span class="del">- ' + esc(r.text) + '</span>' : r.op === '…' ? '<span class="small">  … ' + esc(r.text) + '</span>\n' : '<span>  ' + esc(r.text) + '</span>\n'; }).join('') + '</div>';
  }

  /* The differences between two checklists: the changed lines 50 at a time (2.11), in order, each with a line of what's
     around it; longer stretches that didn't change are one line saying how many. id names the list (its Show more), and each
     change's line (id-<n>) is where Show more puts focus. */
  function diffHtml(rows, st, id) {
    var ch = [];
    rows.forEach(function (r, i) { if (r.op !== ' ') ch.push(i); });
    if (!ch.length) return '<p class="small">No differences.</p>';
    id = id || 'diff';
    /* Each change by what it says (added or removed, and the line), never its line number, so an edit above it doesn't turn
       the change someone is on into another. */
    var kOf = Object.create(null);
    K.uniqKeys(ch, function (i) { return rows[i].op + rows[i].text; }).forEach(function (k, j) { kOf[ch[j]] = K.domKey(k); });
    var line = function (i) {
      var r = rows[i];
      return r.op === '+' ? '<span class="add" id="' + esc(id + '-' + kOf[i]) + '" tabindex="-1">+ ' + esc(r.text) + '</span>' : r.op === '-' ? '<span class="del" id="' + esc(id + '-' + kOf[i]) + '" tabindex="-1">- ' + esc(r.text) + '</span>' : '<span>  ' + esc(r.text) + '</span>\n';
    };
    var gap = function (n) { return '<span class="small diff-gap">  … ' + n.toLocaleString('en-US') + ' unchanged line' + (n === 1 ? '' : 's') + '</span>\n'; };
    /* Unchanged lines from a to b (inclusive): all of them when there are 3 or fewer, else the first and last around a gap. */
    var same = function (a, b, lead, trail) {
      var n = b - a + 1, out = '';
      if (n <= 0) return '';
      if (n <= 3) { for (var k = a; k <= b; k++) out += line(k); return out; }
      if (lead) out += line(a);
      out += gap(n - (lead ? 1 : 0) - (trail ? 1 : 0));
      if (trail) out += line(b);
      return out;
    };
    /* Rows a to b hold changes this draw doesn't (a kept change's draw starts past the page): one line counting them and the
       unchanged lines among them, so no change is drawn twice or counted as unchanged. */
    var other = function (a, b) {
      var c = 0, u = 0;
      for (var k = a; k <= b; k++) { if (rows[k].op === ' ') u++; else c++; }
      return '<span class="small diff-gap">  … ' + c.toLocaleString('en-US') + ' other change' + (c === 1 ? '' : 's') + (u ? ' and ' + u.toLocaleString('en-US') + ' unchanged line' + (u === 1 ? '' : 's') : '') + '</span>\n';
    };
    /* What comes between row last and change i: the unchanged lines (around a gap) when none of them is a change; otherwise
       the line counting what's between, then the unchanged lines just before i. */
    var before = function (last, i) {
      var a = i;
      while (a - 1 > last && rows[a - 1].op === ' ') a--;
      if (a === last + 1) return same(last + 1, i - 1, last >= 0, true);
      return other(last + 1, a - 1) + same(a, i - 1, false, true);
    };
    var draw = function (shown) {
      var out = '', last = -1;
      shown.forEach(function (i) { out += before(last, i) + line(i); last = i; });
      var end = shown[shown.length - 1] === ch[ch.length - 1];
      out += end ? same(last + 1, rows.length - 1, true, false) : last + 1 < rows.length && rows[last + 1].op === ' ' ? line(last + 1) : '';
      return '<div class="diff">' + out + '</div>';
    };
    return K.list(st || {}, id, ch, { draw: draw, keyOf: function (i) { return kOf[i]; }, focusOf: function (k) { return K.byId(id + '-' + k); } });
  }

  /* The exact publication a person switched this plan to, if it was in this folder, on this plan, as it reads now. */
  function planTime(plan) {
    return V.planWhen(plan) == null ? 'No time scheduled' : 'Planned for ' + U.full(plan.when);
  }
  function leavePlan(plan) {
    return '<button class="mini" type="button" data-act="leave-plan" data-id="' + esc(plan.id) + '">Leave plan unchanged</button>';
  }
  function declinePlan(plan) {
    return '<button class="mini" type="button" data-act="ask-decline-plan" data-id="' + esc(plan.id) + '">Decline this plan</button>';
  }
  /* A plan/2 whose version can't be used: say which and why, and offer only an explicit switch to the latest. */
  function exactAsk(ctx, p, plan, pick) {
    var title = p.latest && p.latest.map ? p.latest.map.meta.title : p.title, to = plan._retarget ? plan._retarget.to : plan.pin;
    /* The way back to the checklist is the header's ‹ when it goes there; only otherwise is it offered here too (rule 1). */
    var o = ctx.formOrigin ? ctx.formOrigin(p.id) : null, page = PF.nav.format({ view: 'process', process: p.id });
    var h = V.slab(formBack(ctx, p.id).row + '<div class="runhead"><div><div class="eyebrow">' + esc(title) + ' · ' + esc(V.plannedBy(ctx, plan)) + '</div><h1 id="page-h" tabindex="-1">Review the plan</h1></div></div>') + notices(ctx);
    h += '<div class="notice bad" role="alert"><span>This plan starts on ' + esc(title) + ' v' + esc(to.version) + ' (' + esc(to.folder) + '), which can\'t be used here: ' + esc(pick.ask) + '. It won\'t start on another version by itself.</span>' +
      '<span class="row">' + (p.latest ? '<button class="btn" type="button" data-act="plan-retarget" data-id="' + esc(plan.id) + '" data-folder="' + esc(p.latest.info.folder) + '">Start on v' + esc(p.latest.info.version) + ' instead</button>' : '') +
      declinePlan(plan) + (o && o.hash === page ? '' : '<button class="mini" type="button" data-act="go-back" data-id="' + esc(page) + '">Back to the checklist</button>') + '</span></div>';
    return h + '<p class="small">' + esc(planTime(plan)) + '</p>' + leavePlan(plan);
  }
  /* Why a plan can't be started, declined or switched now, and what an earlier decision said: PF.plans, shared with reading for other apps. */
  var planHeldWhy = PF.plans.heldWhy, earlierWords = PF.plans.earlierWords;
  function planChoice(ctx, plan) {
    var c = ctx.state.planPick;
    return c && plan && c.plan === plan.id && c.hash === plan._sha && c.key === ctx.fsKey ? c.folder : null;
  }
  /* ---------- start a run, or plan one ---------- */
  /* The same form starts a run (from scratch or from a plan) or, with state.planning, saves a plan for later. */
  /* A test run (2.1) starts from a stage's line, on that stage only: never a plan (D5), never another version. */
  function testStage(ctx, p) {
    var procs = (ctx.data.stages || {}).procs || {}, sp = Object.prototype.hasOwnProperty.call(procs, p.id) ? procs[p.id] : null;
    var s = sp ? sp.stages.filter(function (x) { return x.folder === ctx.state.testStage; })[0] : null;
    if (!s || !s.ok) return { why: 'This staged version isn\'t in the folder, or can\'t be read now.' };
    var held = !!(ctx.data.failed || {}).stages || !!sp.unlisted || sp.unread.length > 0 || sp.refused.some(function (r) { return /\/decisions\//.test(r.path); });
    if (held) return { why: 'A decision on it can\'t be read now, so it isn\'t known whether it was retired. Try again once the folder has synced.' };
    var x = PF.staging.status(s, sp.decisions, p.all);
    if (x.status === 'promoted') return { why: 'It\'s already the default, v' + x.pub.info.version + '. Start an ordinary run on it.' };
    if (x.status !== 'staged') return { why: PF.staging.promoteWhy(x) };
    return { stage: s };
  }
  /* A stage's readiness and sign-off (2.1 slice 6), as its line shows them: { ready, signs, as } where as is who may sign it
     off now ("owner", "backup" or ""), only while it's staged, its decisions read and enough of its test runs are clean. */
  function stageSign(ctx, p, folder) {
    var procs = (ctx.data.stages || {}).procs || {}, sp = Object.prototype.hasOwnProperty.call(procs, p.id) ? procs[p.id] : null;
    var s = sp ? sp.stages.filter(function (x) { return x.folder === folder; })[0] : null;
    if (!s || !s.ok) return { why: 'This staged version isn\'t in the folder, or can\'t be read now.' };
    var ready = PF.skills.readiness(ctx.countedRuns ? ctx.countedRuns(s.map.meta.process) : ctx.data.runs, s, null), signs = PF.skills.signoffs(ctx.data.validations, s);
    var held = !!(ctx.data.failed || {}).stages || !!sp.unlisted || sp.unread.length > 0 || sp.refused.some(function (r) { return /\/decisions\//.test(r.path); });
    var x = PF.staging.status(s, sp.decisions, p.all);
    /* A sign-off of it that can't be read could be there already: it's never offered again until that reads. */
    var hold = signs.length ? null : PF.skills.signHold(ctx.data, s), unknown = hold ? PF.skills.signUnknown(ctx.data, s) : '';
    var as = !held && !unknown && x.status === 'staged' && ready.enough && !signs.length ? PF.skills.signer(s, ctx.data.people, ctx.state.me, !!(ctx.data.failed || {}).people) : '';
    return { stage: s, ready: ready, signs: signs, as: as, status: x.status, unknown: unknown, hold: hold };
  }
  /* What each role's box holds on the Start, Plan or test-run form, drawn or in a hidden field: what its <select> would hold in
     2.10, where every role is drawn (code review round 16). 2.10's rule (renderNow in app.js): every redraw draws a role's
     select at its default (the plan's choice, else, unless it approves, the rotation's suggestion; a test run, you), as
     someone on the team now or nobody; then, if the same select was on the page just before, in the same form drawn in the
     same place (the same screen, run, checklist, folder and folder generation, and the form's data-scope, which has no
     version in it) and the form isn't drawn afresh (planFormReset), the value it held then is put back when it's still one of
     its options (nobody, or someone on the team now). A select that wasn't on the page just before (the form just opened, On
     my own, a role the version didn't have) starts at its default. ctx.roleCarry(scope) keeps what every role held at the
     last redraw, drawn or not, under that same place and the role's name, and hands it back only to that form: so a hidden
     role follows the very same rule, and a new version, a refresh, Find, Show more or paging changes it exactly when 2.10
     would. value(role, default) gives { value, was }: what the box holds and its default (data-was, the unsaved check). */
  function roleBoxes(ctx, scope, onTeam) {
    var c = ctx.roleCarry ? ctx.roleCarry(scope) : null, prev = c ? c.prev : null, now = c ? c.now : null, own = Object.prototype.hasOwnProperty;
    return {
      value: function (role, dflt) {
        var d = typeof dflt === 'string' && onTeam[dflt] ? dflt : '', held = prev && own.call(prev.vals, role) ? prev.vals[role] : null;
        var v = typeof held === 'string' && (held === '' || onTeam[held]) ? held : d;
        if (now) { now.vals[role] = v; if (prev && prev.touched[role]) now.touched[role] = true; }
        return { value: v, was: d };
      },
      /* A role changed on this form (it stays drawn, as a kept row): only while its value is carried. */
      touched: function (role) { return !!(prev && prev.touched[role]); }
    };
  }
  /* A form's way back (2.16): ‹ <origin> top left, and Cancel beside its submit button going to the same place. */
  function formBack(ctx, pid) { var o = ctx.formOrigin ? ctx.formOrigin(pid) : { hash: '#/processes', place: 'Checklists', view: '' }; return { row: V.backRow(V.backc('go-back', o.hash, o.place, o.view)), cancel: '<button class="mini" type="button" data-act="go-back" data-id="' + esc(o.hash) + '">Cancel</button>' }; }
  /* A form that can't be used says why, with the way back to the checklist's page (or Checklists when there isn't one). */
  function formGone(ctx, p, why) { return notices(ctx) + V.backRow(V.backc('go-back', PF.nav.format(p ? { view: 'process', process: p.id } : { view: 'processes' }), p ? p.title : 'Checklists')) + '<div class="panel">' + why + '</div>'; }
  /* A start form sits beside what it starts (4.6): the checklist's phases, numbered, each step a line. The form comes first, so
     on a narrow screen the phases follow it. headLen: where the page's head ends. */
  function beside(ctx, h, headLen, p, pub) {
    var n = M.steps(pub.map).length;
    return h.slice(0, headLen) + '<div class="st-cols"><div class="st-form">' + h.slice(headLen) + '</div><section class="st-side" aria-labelledby="st-side-h"><h2 id="st-side-h">' + n + ' step' + (n === 1 ? '' : 's') + '</h2><div class="mapview">' +
      mapPreview(pub.map, pub.types, [], null, null, null, { pid: p.id, disc: ctx.state.disc, time: {}, off: {} }) + '</div></section></div>';
  }
  function start(ctx) {
    var st = ctx.state, p = ctx.processes().filter(function (x) { return x.id === st.processId; })[0];
    if (p && st.testStage) return startTest(ctx, p);
    var planning = st.planning && st.planning.process === st.processId ? st.planning : null;
    var plan = !planning && st.planId ? ctx.data.plans.filter(function (x) { return x.id === st.planId; })[0] : null;
    if (!p || !p.latest) return formGone(ctx, p, 'There\'s no published version of this checklist to run.');
    var fb = formBack(ctx, p.id);
    /* A plan starts on the version it was planned on, or the exact one the person switched to; see PF.plans.pick. A plan/2
       whose pinned version can't be used asks, and never starts on another version by itself. */
    /* A plan decided on an earlier version (2.1.1) is never offered to start, decline or switch: it says what was decided. */
    if (plan && plan._decidedEarlier && !plan._conflicting) return V.slab(fb.row + '<div class="runhead"><div><div class="eyebrow">' + esc(p.title) + ' · ' + esc(V.plannedBy(ctx, plan)) + '</div><h1 id="page-h" tabindex="-1">' + esc(plan.title || 'Planned run') + '</h1></div></div>') + notices(ctx) +
      '<div class="notice warn" role="status"><span>' + esc(planHeldWhy(plan, ctx.data)) + '</span></div>';
    var chosen = plan ? planChoice(ctx, plan) : null, pick = plan ? PF.plans.pick(p, plan, chosen) : { pub: p.latest };
    if (plan && pick.exact && !pick.pub) return exactAsk(ctx, p, plan, pick);
    var pub = pick.pub, latest = p.latest, meta = pub.map.meta, people = PF.people.sorted(ctx).filter(function (x) { return !x.inactive; }), pre = planning || plan || {};
    var defTitle = plan ? plan.title : planning ? planning.title || meta.title : meta.title + ' · ' + U.day(new Date().toISOString());
    var h = V.slab(fb.row + '<div class="runhead"><div><div class="eyebrow">' + esc(meta.title) + ' · v' + pub.info.version + (plan ? ' · ' + esc(V.plannedBy(ctx, plan)) : '') + '</div><h1 id="page-h" tabindex="-1">' + (planning ? 'Plan a run' : plan ? 'Review the plan' : 'Start a run') + '</h1>' + (plan && plan.note ? '<div class="small">' + esc(plan.note) + '</div>' : '') + '</div></div>') + notices(ctx), headLen = h.length;
    if (plan) {
      var saved = meta.roles.filter(function (role) { return Object.prototype.hasOwnProperty.call(plan.roles || {}, role) && plan.roles[role]; });
      h += '<section class="plain stf-sum" aria-labelledby="plan-summary"><h2 id="plan-summary">' + esc(plan.title || meta.title) + '</h2><p>' + esc(planTime(plan)) + '</p>' +
        (saved.length ? '<p class="small">Saved assignments · ' + K.capJoin(saved, function (role) {
          var who = person(ctx, plan.roles[role]);
          return esc(M.tidy(role)) + ' · ' + (who && !who.inactive ? esc(who.name) : 'Person unavailable');
        }, ' · ', 'plan-saved-roles') + '</p>' : '<p class="small">No assignments were saved.</p>') + '</section>';
    }
    var claim = plan ? PF.requests.claim(plan) : null, copies = plan ? V.planCopies(plan) : '';
    if (claim) h += '<p class="small">Requested by ' + esc(claim.name + ' ' + claim.version) + ', by its own account. Flightdeck can\'t confirm which tool or person wrote this file. Nothing starts until you start it.</p>';
    if (plan && plan._copiesDiffer) h += '<div class="notice bad" role="alert"><span>' + copies + ' The files: ' + K.capJoin(plan._files || [], function (f) { return '<code>proposals/' + esc(f) + '</code>'; }) + '. Compare them, then delete the wrong one (When something goes wrong, A planned run arrived twice).</span></div>';
    else if (copies) h += '<div class="notice" role="status"><span>' + copies + '</span></div>';
    if (plan && planHeldWhy(plan, ctx.data)) h += '<div class="notice bad" role="alert"><span>' + esc(planHeldWhy(plan, ctx.data)) + '</span></div>';
    if (plan && plan._conflicting) h += '<div class="notice bad" role="alert"><span><b>Two decisions on this plan disagree</b>: it was started and declined, or started twice. Someone may have started it already; check Runs before you start it again.</span></div>';
    if (plan && pick.older) {
      /* A to-do's plan starts on the exact version its to-do pins (4.0): it is never switched, here or by Use the latest. */
      var pinned = /^plan-ev-[0-9a-f]{24}$/.test(String(plan.id));
      h += '<div class="notice warn"><span>' + (pick.chosen ? 'You switched this plan to v' : 'This plan was made for v') + esc(pub.info.version) + '. v' + esc(latest.info.version) + ' is now published.' + (pinned ? ' Its to-do pins v' + esc(pub.info.version) + ', so it starts there.' : '') + '</span><span class="row"><button class="mini" type="button" data-act="plan-diff" aria-expanded="' + !!st.planDiff + '">See what changed</button>' +
        (pinned ? '' : pick.exact ? '<button class="btn" type="button" data-act="plan-retarget" data-id="' + esc(plan.id) + '" data-folder="' + esc(latest.info.folder) + '">Start on v' + esc(latest.info.version) + ' instead</button>' : '<button class="btn" type="button" data-act="plan-latest" data-id="' + esc(plan.id) + '">Switch to v' + esc(latest.info.version) + '</button>') + '</span></div>';
      if (st.planDiff) h += '<section class="panel" aria-label="Changes from v' + pub.info.version + ' to v' + latest.info.version + '">' + diffHtml(PF.publish.diff(pub.md, latest.md), st, 'plan-diff') + '</section>';
    } else if (plan && pick.missing) {
      /* Say why, when the version is in the folder but can't be used here (still syncing, damaged, or too new for this copy). */
      var gone = !chosen && (p.broken || []).filter(function (b) { return PF.publish.versionOf(b.folder) === +plan.version; })[0];
      h += '<div class="notice warn" role="status"><span>' + (chosen ? 'The version you switched to' : 'This plan was made for v' + esc(plan.version) + ', which') + (gone ? ' can\'t be used here: ' + esc(gone.why) : ' can\'t be used anymore.') + ' It starts on v' + latest.info.version + '. Check the roles and details still make sense.</span></div>';
    }
    else if (pick.chosen) h += '<div class="notice" role="status"><span>Switched to v' + pub.info.version + '. Check the roles and details still make sense.</span></div>';
    var formId = planning ? 'plan-form' : 'start-form', scope = planning ? 'plan:' + p.id + ':' + (planning.from || '') : 'start:' + p.id + ':' + (plan ? plan.id : '');
    h += '<form class="stack stf' + (plan ? ' rv' : '') + '" id="' + formId + '" data-scope="' + esc(scope) + '" data-process="' + esc(p.id) + '" data-folder="' + esc(pub.info.folder) + '"' + (plan ? ' data-plan-hash="' + esc(plan._sha) + '" data-plan-conflict="' + (plan._conflicting ? '1' : '') + '"' : '') + '><div class="grid2">';
    var nameBox = '<label class="field" for="run-title">Name of this run<input id="run-title" maxlength="100" value="' + esc(defTitle) + '"></label>';
    /* A plan's own question is when; it comes first there. */
    var whenErr = planning && st.fieldErr && st.fieldErr.id === 'plan-when';
    if (planning) h += '<label class="field" for="plan-when">When (optional)<input type="datetime-local" id="plan-when" value="' + esc(planning.when || '') + '"' + (whenErr ? ' aria-invalid="true" aria-describedby="ferr-plan-when"' : '') + '></label>' +
      (whenErr ? '<p class="ferr" id="ferr-plan-when" role="alert" style="grid-column:1/-1">' + esc(st.fieldErr.msg) + '</p>' : '');
    /* A detail a step produces during the run (sets:) isn't asked for here; the form says which step fills it in. */
    var setBy = M.setBy(pub.map), given = pre.details && typeof pre.details === 'object' ? pre.details : {};
    var later = meta.context.filter(function (f) { return Object.prototype.hasOwnProperty.call(setBy, f) && (!(plan && given[f]) || !!PF.run.boundSource(pub.map, f)); });
    var asked = meta.context.filter(function (f) { return later.indexOf(f) < 0; }), must = function (f) { return !planning && M.askOf(pub.map, f).needed; };
    var needed = asked.filter(must), rest = asked.filter(function (f) { return !must(f); });
    var box = function (f) {
      var g = typeof given[f] === 'string' ? given[f] : '', def = PF.run.typedDef({ snapshot: '' }, pub.map, 'details.' + f);
      if (!def) { h += askBox(ctx, pub.map, f, null, { value: g, quiet: !!planning }); return; }
      /* A typed detail (2.0) gets its kind's box. A plan's text that doesn't convert is shown beside it, never guessed. */
      var m = plan && g ? PF.run.migrateDetail(def, g) : null, shown = m && (m.verdict === 'exact' || m.verdict === 'converted') ? m.result : plan ? '' : g;
      h += askBox(ctx, pub.map, f, def, { value: shown, quiet: !!planning, note: m && m.verdict !== 'exact' && m.verdict !== 'converted' ? PF.values.ask(def, g) : '' });
    };
    needed.forEach(box);
    h += nameBox;
    rest.forEach(box);
    if (later.length) h += '<p class="small" style="grid-column:1/-1">' + K.capJoin(later, function (f) { return '<b>' + esc(M.askOf(pub.map, f).label) + '</b> is filled in for you at the step "' + esc(setBy[f][0].text) + '"'; }, '; ') + '.</p>';
    if (planning) {
      h += '<label class="field" for="plan-note">Note (optional)<input id="plan-note" maxlength="300" value="' + esc(planning.note || '') + '"></label>' +
        '<p class="small" style="grid-column:1/-1">Details can stay blank until the run starts.</p>';
    }
    h += '</div>';
    /* On my own or with others: the map suggests which (runs: solo), the person decides. A version with an approval role
       (2.10) opens With others unless On my own was chosen on this very form, so who approves is always a choice. */
    var aps = approvals(pub.map), apRole = Object.create(null); aps.forEach(function (a) { (apRole[a.role] = apRole[a.role] || []).push(a.title); });
    var choice = (st.startModeAt || {})[p.id], pickedHere = choice && choice.key === scope + ':' + pub.info.folder;
    var mode = meta.runs === 'solo' || !meta.roles.length ? 'solo' : 'team';
    if (aps.length || (plan && saved.length)) mode = 'team';
    else if (!plan && st.startMode[p.id]) mode = st.startMode[p.id];
    if (pickedHere) mode = choice.mode;
    var soloMap = mode === 'solo';
    /* The approvals named in a sentence, 50 and how many more (D10, code review round 10): a checklist can have a gate a phase. */
    var apNames = K.capJoin(aps, function (a) { return '"' + a.title + '"'; }, ' and ', 'start-approvals');
    h += '<input type="hidden" id="start-mode" value="' + mode + '"><div class="seg" role="radiogroup" aria-label="Who is running it"><button type="button" role="radio" aria-checked="' + soloMap + '" data-act="start-mode" data-id="solo" data-process="' + esc(p.id) + '">On my own</button><button type="button" role="radio" aria-checked="' + !soloMap + '" data-act="start-mode" data-id="team" data-process="' + esc(p.id) + '">With others</button></div>';
    if (soloMap) h += '<p class="small">' + (aps.length ? 'Every role is yours, including who approves ' + esc(apNames) + '.' : 'Every role is yours.') + ' If someone joins later, add them from the run.</p>';
    /* Find a role stays while it has text or focus, even when a newer version has no roles (K.findOn, code review round 20). */
    if ((meta.roles.length || K.findOn(st, 'start-roles', false)) && !soloMap) {
      h += '<div class="row" style="margin-top:6px"><h3 style="margin:0">Who\'s doing what</h3>' + (st.me ? '<button class="mini" type="button" data-act="just-me">Give me every role</button>' : '') + '</div><div class="grid2">';
      var nmStage = PF.people.labeler(people);
      /* 20 roles at a time in checklist order, with Find past 20 (2.11). A role the plan or this form has given someone is
         always drawn; a role not drawn keeps its value in a hidden field, so the form starts or plans exactly what it would. */
      var chosenOf = function (role) { return pre.roles && typeof pre.roles === 'object' && typeof pre.roles[role] === 'string' ? pre.roles[role] : ''; };
      /* One resolver for every role, drawn or in a hidden field (roleBoxes): each role's default is 2.10's (the plan's choice,
         else, unless it approves, the suggestion), and what it holds is what 2.10's select would. Each role also carries its
         default (data-was), so a value redrawn as the control's own still counts as unsaved, as 2.10's carried select does:
         navigation asks about it (pendingBox in app.js). */
      var onTeam = Object.create(null); people.forEach(function (x) { onTeam[x.id] = true; });
      var boxes = roleBoxes(ctx, scope, onTeam), sugOf = Object.create(null), rvOf = Object.create(null);
      meta.roles.forEach(function (role) { var sug = sugOf[role] = ctx.suggestRole(p.id, role), chosen = chosenOf(role); rvOf[role] = boxes.value(role, apRole[role] ? chosen : chosen || (sug && sug.person) || ''); });
      /* A refused role is pinned, drawn whatever the page or Find; one given someone is an ordinary kept row (its value is in a
         hidden field when it isn't drawn), so with Find the matches come first (K.list's tiers, code review round 12). */
      var errRole = function (role) { return !!(st.fieldErr && st.fieldErr.id === 'start-approver' && st.fieldErr.field === 'role-' + role); };
      var keepRole = function (role) { return !!chosenOf(role) || boxes.touched(role); };
      var rq = K.findQ(st, 'start-roles'), rhit = K.finds(rq), rfound = rq ? meta.roles.filter(function (role) { return rhit([role, M.tidy(role)]); }) : meta.roles;
      var rout = rq ? meta.roles.filter(function (role) { return !rhit([role, M.tidy(role)]); }) : null, drawnRole = Object.create(null), roleRows = '';
      var roleRow = function (role) {
        var h = '';
        drawnRole[role] = true;
        var sug = sugOf[role], rv = rvOf[role];
        /* Who approves is never preselected: a saved plan's choice stays, otherwise it's Choose a person, with the rotation's
           suggestion as a hint (what it knows: who had the role on past runs). */
        if (apRole[role]) {
          var bad = st.fieldErr && st.fieldErr.id === 'start-approver' && st.fieldErr.field === 'role-' + role;
          h += '<div><label class="field" for="role-' + esc(role) + '">' + esc(M.tidy(role)) + ' <span class="small">Approves ' + esc(K.capJoin(apRole[role], function (t) { return '"' + t + '"'; }, ' and ', 'start-approves')) + '</span><select id="role-' + esc(role) + '" data-role="' + esc(role) + '" data-was="' + esc(rv.was) + '"' + (sug ? ' data-suggested="' + esc(sug.person) + '"' : '') + (bad ? ' aria-invalid="true" aria-describedby="ferr-role-' + esc(role) + '"' : '') + '><option value="">Choose a person</option>' +
            people.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === rv.value ? ' selected' : '') + '>' + esc(nmStage(x)) + '</option>'; }).join('') + '</select></label>' +
            (sug && !chosenOf(role) ? '<p class="small">Suggested: ' + esc(nameOf(ctx, sug.person)) + ', ' + (sug.last ? 'last did it ' + esc(U.day(sug.last)) : 'first time') + '</p>' : '') +
            (bad ? '<p class="ferr" id="ferr-role-' + esc(role) + '" role="alert">' + esc(st.fieldErr.msg) + '</p>' : '') + '</div>';
          return h;
        }
        h += '<label class="field" for="role-' + esc(role) + '">' + esc(M.tidy(role)) + (sug && !chosenOf(role) ? ' <span class="small">Suggested: ' + esc(nameOf(ctx, sug.person)) + ', ' + (sug.last ? 'last did it ' + esc(U.day(sug.last)) : 'first time') + '</span>' : '') + '<select id="role-' + esc(role) + '" data-role="' + esc(role) + '" data-was="' + esc(rv.was) + '"><option value="">Nobody yet</option>' +
          people.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === rv.value ? ' selected' : '') + '>' + esc(nmStage(x)) + '</option>'; }).join('') + '</select></label>';
        return h;
      };
      var rlist = K.list(st, 'start-roles', rfound, { page: ROLE_PAGE, keep: meta.roles.filter(errRole), soft: meta.roles.filter(keepRole), outside: rout, keptLabel: 'Roles you\'ve chosen someone for', keyOf: function (role) { return role; }, focusOf: function (k) { return K.byId('role-' + k); },
        draw: function (shown) { return shown.map(roleRow).join(''); } });
      if (K.findOn(st, 'start-roles', meta.roles.length > ROLE_PAGE)) h = h.replace(/<div class="grid2">$/, '') + K.findBox(st, 'start-roles', 'Find a role', rfound.length, meta.roles.length, 'role', { kept: !rfound.length && K.drewAny('start-roles') }) + '<div class="grid2">';
      h += rlist;
      meta.roles.forEach(function (role) {
        if (drawnRole[role]) return;
        var rv = rvOf[role];
        roleRows += '<input type="hidden" id="role-' + esc(role) + '" data-role="' + esc(role) + '" value="' + esc(rv.value) + '" data-was="' + esc(rv.was) + '">';
      });
      h += '</div>' + roleRows + '<p class="small">Suggestions rotate roles to whoever did them least recently, so everyone gets the experience. Change anything.</p>';
    }
    if (planning) return beside(ctx, h + '<div class="row"><button class="btn go" type="submit" id="start-submit"' + (st.me ? '' : ' disabled') + '>Save the plan</button><span class="small">It waits under Runs until someone starts it.</span>' + fb.cancel + '</div></form>', headLen, p, pub);
    var when = plan ? V.planWhen(plan) : null, early = when != null && when > ctx.now();
    var act = '<div class="row stf-act"><button class="btn go" type="submit" id="start-submit"' + (st.me && !(plan && plan._copiesDiffer) ? '' : ' disabled') + '>' + I('play') + (early ? 'Start early' : 'Start the run') + '</button><span class="small">' + (soloMap ? 'It\'s your run. You can bring someone in at any time.' : 'You\'ll check off the steps. You can hand that to someone else at any time.') + '</span>' +
      (plan ? leavePlan(plan) + declinePlan(plan) : fb.cancel) + '</div>';
    if (plan) h = h.replace('<div class="grid2">', function () { return act + '<div class="grid2">'; });
    h += (plan ? '' : act) + '</form>';
    return beside(ctx, h, headLen, p, pub);
  }

  /* One run detail's box on a start form (4.4): the checklist's own label and example, and whether the run can start without it.
     o: { value, note, quiet (a plan or a test run: nothing is needed yet) }. */
  function askBox(ctx, map, f, def, o) {
    var a = M.askOf(map, f), id = 'detail-' + f, fe = ctx.state.fieldErr, bad = fe && fe.id === 'start-detail' && fe.field === id ? fe : null, use = a.needed || o.quiet ? null : M.firstUse(map, f);
    var hint = o.quiet ? '' : a.needed ? '<b class="need">Needed to start</b>' : use ? 'Can wait until "' + esc(U.excerpt(use.text, 44)) + '"' : 'Can wait';
    var kind = def ? PF.values.kindOf(def) : 'text', said = [bad ? 'ferr-' + id : '', hint ? 'ask-' + id : ''].filter(Boolean).join(' ');
    var attrs = 'data-detail="' + esc(f) + '"' + (bad ? ' aria-invalid="true"' : '') + (said ? ' aria-describedby="' + esc(said) + '"' : '') + (a.eg && /^(text|number|pattern)$/.test(kind) ? ' placeholder="For example ' + esc(a.eg) + '"' : '');
    if (a.eg && !/^(text|number|pattern)$/.test(kind)) hint += (hint ? '. ' : '') + 'For example ' + esc(a.eg);
    return '<div class="askbox">' + (def ? K.typedField(id, a.label, def, o.value, attrs) : '<label class="field" for="' + esc(id) + '">' + esc(a.label) + '<input id="' + esc(id) + '" maxlength="120" value="' + esc(o.value) + '" ' + attrs + '></label>') +
      (hint ? '<p class="small" id="ask-' + esc(id) + '">' + hint + '</p>' : '') + (bad ? '<p class="ferr" id="ferr-' + esc(id) + '" role="alert">' + esc(bad.msg) + '</p>' : '') + (o.note ? '<p class="small">' + esc(o.note) + '</p>' : '') + '</div>';
  }
  function startTest(ctx, p) {
    var st = ctx.state, ts = testStage(ctx, p), fb = formBack(ctx, p.id);
    if (!ts.stage) return formGone(ctx, p, esc(ts.why));
    var pub = ts.stage, meta = pub.map.meta, n = pub.info.stage.proposed, people = PF.people.sorted(ctx).filter(function (x) { return !x.inactive; });
    var h = V.slab(fb.row + '<div class="runhead"><div><div class="eyebrow">' + esc(meta.title) + ' · staged v' + esc(n) + '</div><h1 id="page-h" tabindex="-1">Start a test run</h1><div class="small">' + esc(pub.info.changes || '') + '</div></div></div>') + notices(ctx), headLen = h.length;
    h += '<form class="stack stf" id="start-form" data-scope="' + esc('test:' + p.id + ':' + pub.folder) + '" data-process="' + esc(p.id) + '" data-folder="' + esc(pub.folder) + '" data-test="1"><div class="grid2"><label class="field" for="run-title">Name of this run<input id="run-title" maxlength="100" value="' + esc(meta.title + ' (test) · ' + U.day(new Date().toISOString())) + '"></label>';
    var setBy = M.setBy(pub.map);
    meta.context.filter(function (f) { return !Object.prototype.hasOwnProperty.call(setBy, f); }).forEach(function (f) {
      var def = PF.run.typedDef({ snapshot: '' }, pub.map, 'details.' + f);
      h += askBox(ctx, pub.map, f, def, { value: '', quiet: true });
    });
    h += '</div>';
    if (meta.roles.length) {
      var nmRun = PF.people.labeler(people), meOn = people.some(function (x) { return x.id === st.me; }) ? st.me : '';
      /* 20 roles at a time with Find past 20 (2.11), as Start: a role changed on this form stays drawn, and one not drawn is
         you, as its box would have been, in a hidden field. */
      /* One resolver for a role drawn or hidden (roleBoxes): its default is you, and it holds what 2.10's select would. */
      var tOn = Object.create(null); people.forEach(function (x) { tOn[x.id] = true; });
      var tboxes = roleBoxes(ctx, 'test:' + p.id + ':' + pub.folder, tOn), tv = Object.create(null);
      meta.roles.forEach(function (role) { tv[role] = tboxes.value(role, meOn).value; });
      var tval = function (role) { return tv[role]; };
      var tr = K.roleRows(st, 'test-roles', meta.roles, { soft: meta.roles.filter(tboxes.touched), focusOf: function (k) { return K.byId('role-' + k); },
        row: function (role) { return '<label class="field" for="role-' + esc(role) + '">' + esc(M.tidy(role)) + '<select id="role-' + esc(role) + '" data-role="' + esc(role) + '" data-was="' + esc(meOn) + '"><option value="">Nobody yet</option>' +
          people.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === tval(role) ? ' selected' : '') + '>' + esc(nmRun(x)) + '</option>'; }).join('') + '</select></label>'; },
        hidden: function (role) { return '<input type="hidden" id="role-' + esc(role) + '" data-role="' + esc(role) + '" value="' + esc(tval(role)) + '" data-was="' + esc(meOn) + '">'; } });
      h += tr.box + '<div class="grid2">' + tr.rows + '</div>' + tr.hidden;
    }
    return beside(ctx, h + '<div class="row"><button class="btn go" type="submit" id="start-submit"' + (st.me ? '' : ' disabled') + '>' + I('play') + 'Start the test run</button><span class="small">A test run tries this staged version. It isn\'t counted in How runs go or toward a skill.</span>' + fb.cancel + '</div></form>', headLen, p, pub);
  }
  V.testStage = testStage; V.fxKeys = fxKeys;
  V.stageSign = stageSign; V.publishNeeds = publishNeeds; V.publishCorrections = publishCorrections;
  /* The approvals a version names a role for (2.10): who approves is chosen when it starts. */
  function approvals(map) { return (map.phases || []).filter(function (ph) { return ph.gate && !ph.gate.implicit && ph.gate.owner && map.meta.roles.indexOf(ph.gate.owner) >= 0; }).map(function (ph) { return { role: ph.gate.owner, title: ph.gate.title }; }); }
  V.approvals = approvals;
  V.process = process; V.libraryOf = libraryOf; V.designTips = designTips; V.libraryPanel = libraryPanel; V.readyPanel = readyPanel; V.start = start; V.teamSetup = teamSetup; V.checkList = checkList; V.mapPreview = mapPreview; V.fixesOf = fixesOf; V.corrBase = corrBase; V.corrApply = corrApply; V.briefBox = briefBox; V.diffHtml = diffHtml; V.planChoice = planChoice; V.planHeldWhy = planHeldWhy; V.earlierWords = earlierWords; V.proposalsPanel = proposalsPanel; V.proposalReview = proposalReview; V.editingNote = editingNote; V.mainNote = mainNote; V.propWords = propWords;
})();
