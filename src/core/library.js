/* The library view (3.0): every checklist the folder holds, read into one normalized shape, with what links to what and which
   parts look alike across checklists. Shared by flightdeck library inspect (docs/apps.md) and a checklist's page (Used by,
   Similar in other checklists). Also the design tips: advice on a draft's shape that never blocks publishing, shared by the
   draft editor, flightdeck draft check and (for the tips that need no library) check_folder.py --draft. Pure, ES5.
   A similarity is a candidate with its reason, never a verdict: two searches can match and still differ in scope, owner or
   authority. What couldn't be read is said, and never reads as "nothing similar". */
PF.library = (function () {
  'use strict';
  var M = PF.map, T = PF.types, S = PF.jsearch, U = PF.util;
  var NAME = '[A-Za-z0-9_-]';
  /* Fields that say when or how strictly, not what the step does: two steps differing only in these are the same work. */
  var TIMING = { at: 1, due: 1, after: 1, expect: 1, deadline: 1, require: 1, evidence: 1, sets: 1 };

  /* A query as Jira reads it, so two spellings of one search compare equal: words lower-cased, quoted values kept as written
     (in double quotes), every run detail one placeholder (^version and ^fix_version are both ^?), ORDER BY left out (it
     changes the order, not what's found). null when it doesn't lex. */
  function normQuery(q) {
    if (q == null || !String(q).trim()) return null;
    var L = S.lex(String(q)); if (!L.ok) return null;
    var out = [], toks = L.tokens;
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (t.t === 'word' && t.v.toUpperCase() === 'ORDER' && toks[i + 1] && toks[i + 1].t === 'word' && toks[i + 1].v.toUpperCase() === 'BY') break;
      out.push(t.t === 'word' ? t.v.toLowerCase() : t.t === 'str' ? '"' + t.v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"' : t.t === 'ph' ? '^?' : t.t === 'op' ? t.v : t.t === 'lp' ? '(' : t.t === 'rp' ? ')' : ',');
    }
    return out.join(' ').replace(/\( /g, '(').replace(/ \)/g, ')').replace(/ ,/g, ',');
  }
  /* What a gate approves, compared the same way: case and spacing don't count, and every run detail is one placeholder. */
  function normApproves(a) {
    var t = String(a || '').replace(new RegExp('\\^' + NAME + '+', 'g'), '^?').replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    return t || null;
  }
  function list(s) { return String(s || '').split(/[,\s]+/).filter(Boolean); }
  function own(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  /* A name from the draft, matched as written: a draft that can't publish (roles: lead() still gets its tips. */
  function reEsc(s) { return String(s).replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&'); }

  /* One checklist, normalized: a publication ({ info, map, types }) or a draft's text. */
  function describe(id, source, map, info, types, skills) {
    var meta = map.meta, out = { process: id, title: meta.title || id, source: source, version: info ? +info.version || null : null, folder: info ? info.folder || null : null,
      owner: meta.owner || null, runs: meta.runs === 'solo' ? 'solo' : 'team', context: meta.context.map(function (n) { var t = own(meta.detailTypes, n) ? meta.detailTypes[n] : null; return { name: n, type: t && t.kind ? t.kind : 'text' }; }),
      roles: meta.roles.slice(), steps: [], searches: [], gates: [], sets: [], children: [], types: [], teamTypes: [], unknownTypes: [], skills: [] };
    var seen = Object.create(null);
    map.phases.forEach(function (p) {
      p.steps.forEach(function (s) {
        var f = Object.create(null); Object.keys(s.fields).forEach(function (k) { f[k] = String(s.fields[k]); });
        out.steps.push({ id: s.id, phase: p.id, type: s.type, text: s.text, must: !!s.must, roles: s.roles.slice(), fields: f });
        if (s.type && !seen[s.type]) {
          seen[s.type] = true;
          var def = T.get(s.type, types);
          /* A type neither built in nor read from step-types/ (its file unreadable, or past the 100 read) is unknown. */
          (!def ? out.unknownTypes : def.custom ? out.teamTypes : out.types).push(s.type);
        }
        if (s.type === 'jira.search') {
          var r = S.parseResults(s.fields.results);
          out.searches.push({ step: s.id, query: own(s.fields, 'query') ? String(s.fields.query) : null, filter: own(s.fields, 'filter') ? String(s.fields.filter).trim() : null,
            normalized: normQuery(s.fields.query), results: r.ok ? r.text : null, site: S.siteName(s.fields) || null });
        }
        var sets = PF.map.setNames(s.fields.sets);
        if (sets.length) out.sets.push({ step: s.id, names: sets });
        if ((s.type === 'run.process' || s.type === 'for.each') && s.fields.process) {
          var pass = own(s.fields, 'pass') ? PF.links.parse(s.fields.pass, { items: s.type === 'for.each' }).entries || [] : [];
          out.children.push({ step: s.id, process: String(s.fields.process).trim(), version: own(s.fields, 'version') ? +s.fields.version || null : null,
            pass: pass.map(function (e) { return e.source === 'item' ? e.name + '=item:' + e.item : PF.links.entryText(e); }), carry: PF.links.carryList(s) });
        }
      });
      var g = p.gate;
      out.gates.push({ id: g.id, phase: p.id, title: g.title, implicit: !!g.implicit, owner: g.owner || null, approves: g.approves || '', pattern: normApproves(g.approves) });
    });
    (skills || []).forEach(function (x) {
      var k = x.skill; if (!k) return;
      out.skills.push({ name: String(k.name || ''), implements: typeof k.implements === 'number' ? k.implements : null, steps: Array.isArray(k.steps) ? k.steps.slice() : null, status: String((x.status || {}).s || '') });
    });
    return out;
  }

  /* What a step does, for comparing across checklists: its type and the fields that say what (not when), with run details as
     one placeholder. null when there's nothing to compare beyond the type (a bare confirm matches every bare confirm). */
  function stepKey(s) {
    var keys = Object.keys(s.fields).filter(function (k) { return !TIMING[k] && String(s.fields[k]).trim(); }).sort();
    if (!s.type || !keys.length || s.type === 'jira.search' || s.type === 'run.process') return null;
    return s.type + '|' + keys.map(function (k) { return k + '=' + String(s.fields[k]).replace(new RegExp('\\^' + NAME + '+', 'g'), '^?').replace(/\s+/g, ' ').trim().toLowerCase(); }).join('|');
  }

  /* procs: the processes as the app lists them ({ id, latest, draft, draftChanged, skills }); unread: [{ process, path, why }],
     the parts that couldn't be read. The latest usable version is what new runs use; a draft that differs from it is listed too. */
  function inspect(procs, unread, opts) {
    opts = opts || {};
    /* Keyed by names from files, so no inherited key (constructor, __proto__) can be one. */
    var lists = [], usedBy = [], typeUse = Object.create(null);
    var bad = (unread || []).map(function (u) { return { process: u.process || null, path: String(u.path || ''), why: String(u.why || '') }; });
    (procs || []).forEach(function (p) {
      /* Versions numbered alike at or above the usable latest: which one new runs use can't be told, so it's left out. */
      var top = p.latest && p.latest.info ? +p.latest.info.version || 0 : 0, clash = (p.clashes || []).filter(function (n) { return n >= top; });
      if (clash.length && !bad.some(function (u) { return u.path === 'publications/' + p.id + '/'; }))
        bad.push({ process: p.id, path: 'publications/' + p.id + '/', why: 'More than one version is numbered v' + clash[0] + ', so which one new runs use can\'t be told.' });
      if (p.latest && p.latest.map) lists.push(describe(p.id, 'publication', p.latest.map, p.latest.info, p.latest.types, p.skills));
      if (p.draft && p.draft.md != null && (p.draftChanged || !p.latest)) {
        var dm = M.parse(p.draft.md), at = 'maps/drafts/' + (p.draft.file || p.id + '.md');
        lists.push(describe(p.id, 'draft', dm, null, opts.types || {}, null));
        /* What it read is kept; a line it couldn't makes the library partial, since that line may be a link or a search. */
        if (dm.errors.length && !bad.some(function (u) { return u.path === at; }))
          bad.push({ process: p.id, path: at, why: 'Line ' + dm.errors[0].line + ': ' + dm.errors[0].msg + (dm.errors.length > 1 ? ' (and ' + (dm.errors.length - 1) + ' more)' : '') });
      }
    });
    lists.forEach(function (c) {
      c.children.forEach(function (k) { usedBy.push({ process: k.process, by: { process: c.process, source: c.source, step: k.step, version: k.version } }); });
      c.steps.forEach(function (s) {
        if (!s.type) return;
        var u = typeUse[s.type] = typeUse[s.type] || { id: s.type, team: c.teamTypes.indexOf(s.type) >= 0, usedBy: [] };
        var row = u.usedBy.filter(function (x) { return x.process === c.process && x.source === c.source; })[0];
        if (!row) u.usedBy.push(row = { process: c.process, source: c.source, steps: [] });
        row.steps.push(s.id);
      });
    });
    var overlaps = [];
    function group(kind, reason, keyOf) {
      var by = Object.create(null);
      lists.forEach(function (c) { keyOf(c).forEach(function (x) { if (!x.key) return; (by[x.key] = by[x.key] || []).push({ process: c.process, source: c.source, id: x.id }); }); });
      Object.keys(by).sort().forEach(function (k) {
        var items = by[k], procsIn = items.map(function (x) { return x.process; }).filter(function (x, i, a) { return a.indexOf(x) === i; });
        if (procsIn.length > 1) overlaps.push({ kind: kind, reason: reason(k), key: k, items: items });
      });
    }
    group('search', function (k) { return k.charAt(0) === 'f' ? 'same saved filter' : 'same normalized JQL'; }, function (c) {
      return c.searches.map(function (s) { return { id: s.step, key: s.normalized ? 'q:' + s.normalized : s.filter ? 'f:' + s.filter : null }; });
    });
    group('step', function () { return 'same type and fields'; }, function (c) {
      return c.steps.map(function (s) { return { id: s.id, key: stepKey(s) }; });
    });
    group('gate', function () { return 'same gate approves pattern'; }, function (c) {
      return c.gates.map(function (g) { return { id: g.id, key: g.pattern }; });
    });
    return {
      checklists: lists, usedBy: usedBy, overlaps: overlaps,
      stepTypes: Object.keys(typeUse).sort().map(function (k) { return typeUse[k]; }),
      completeness: { complete: !bad.length, unread: bad,
        note: bad.length ? 'Some checklists couldn\'t be read, so a link to them or an overlap with them can\'t be ruled out.' : 'Every checklist in the folder was read.' }
    };
  }

  /* The processes as the app lists them, from what the loader read (repo.loadAll: processes, drafts, skills), for a reader
     without the app's state (flightdeck library inspect, draft check). A draft is the one named for its process, else the
     first by name, as the app shows it. */
  function entriesOf(d) {
    var by = Object.create(null), order = [];
    var entry = function (id) { if (!by[id]) { by[id] = { id: id, latest: null, all: [], clashes: [], broken: [], draft: null, draftChanged: false, skills: [] }; order.push(id); } return by[id]; };
    (d.processes || []).forEach(function (p) { var e = entry(p.process); e.latest = p.index.latest; e.all = p.index.all; e.clashes = p.index.clashes || []; e.broken = (p.pubs || []).filter(function (x) { return !x.ok; }); });
    (d.drafts || []).slice().sort(function (a, b) { return a.file < b.file ? -1 : a.file > b.file ? 1 : 0; }).forEach(function (x) {
      var m = M.parse(x.md), id = m.meta.process || x.file.replace(/\.md$/i, ''), e = entry(id);
      if (e.draft && e.draft.file === id + '.md') return;
      if (e.draft && x.file !== id + '.md') return;
      e.draft = x; e.draftChanged = !e.latest || U.hash(x.md) !== e.latest.info.mapHash;
    });
    (d.skills || []).forEach(function (x) {
      var e = x.skill && by[x.skill.process]; if (!e) return;
      e.skills.push({ skill: x.skill, status: x.unmatched ? { s: 'unmatched' } : (x.errors || []).length ? { s: 'missing' } : PF.skills.status(x.skill, e.all, e.latest, e) });
    });
    return order.map(function (k) { return by[k]; });
  }

  /* One process's part of the library: who links to it, and what in other checklists looks like its steps, searches and
     gates (each with this checklist's own step or gate it matches). */
  function forProcess(lib, id) {
    var usedBy = lib.usedBy.filter(function (e) { return e.process === id && e.by.process !== id; });
    var similar = [];
    lib.overlaps.forEach(function (o) {
      var mine = o.items.filter(function (x) { return x.process === id; });
      if (!mine.length) return;
      o.items.filter(function (x) { return x.process !== id; }).forEach(function (x) {
        if (!similar.some(function (y) { return y.kind === o.kind && y.process === x.process && y.id === x.id && y.mine === mine[0].id; }))
          similar.push({ kind: o.kind, reason: o.reason, mine: mine[0].id, process: x.process, source: x.source, id: x.id });
      });
    });
    return { usedBy: usedBy, similar: similar, complete: lib.completeness.complete, note: lib.completeness.note };
  }

  /* ---- Design tips: advice only, never a blocker. Each { id, at: 'step' | 'gate' | 'checklist', ref, text }. ---- */
  var READINESS = /\b(ready|readiness|no (?:open )?\w+|none|blockers?|blocking|clear|all\b.*\b(?:done|closed|merged|resolved)|green|passes|safe)\b/i;
  var WHOLE_SET = /\b(?:each|every)\s+[a-z]|\ball\s+(?:of\s+)?(?:the\s+)?(?:[a-z-]+\s+){0,2}[a-z-]+s\b/i;
  var VERDICT = /\bNOT READY\b|\bREADY\b|\bgo\s*\/\s*no[- ]go\b|\bgo or no[- ]go\b/;
  var APPROVAL = /\b(?:approve|approves|approved|approval|verdict|sign[- ]?off|signs? off)\b/i;
  /* Types where approving or signing off is the work itself, so the wording is no sign of a misplaced verdict. */
  var APPROVES_BY_TYPE = { review: 1, decide: 1, 'github.pr': 1, 'bitbucket.pr': 1 };
  function quoted(re, text) { var m = re.exec(text); return m ? m[0] : ''; }
  /* Whether a run must record which way the step went: a required choice (a review's verdict with require: verdict) or a
     yes/no answer. Built-in types only, as check_folder.py --draft knows them. */
  function recordsVerdict(s) {
    var def = T.get(s.type);
    return T.recordFields(def, s.fields).some(function (d) { return d.required && (d.kind === 'choice' || d.kind === 'yes-no'); });
  }
  /* The text after the front matter, where ^details and @roles are used. */
  function body(md) {
    var t = String(md || '').replace(/\r\n?/g, '\n'), m = /^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/.exec(t);
    return m ? t.slice(m[0].length) : t;
  }
  /* md: the draft's text; opts.library (inspect's output, or null when it wasn't read) and opts.process, for the tip about a
     search or gate another checklist already has. */
  function lints(md, opts) {
    opts = opts || {};
    var map = M.parse(md), meta = map.meta, out = [], text = body(md);
    var add = function (id, at, ref, t) { out.push({ id: id, at: at, ref: ref, text: t }); };
    var label = function (s) { return U.stepLabel(s); };
    M.steps(map).forEach(function (x) {
      var s = x.step;
      if (s.type === 'jira.search' && own(s.fields, 'results')) {
        var r = S.parseResults(s.fields.results), what = s.text + ' ' + String(s.fields.what || '');
        if (r.ok && r.op === 'any' && READINESS.test(what)) add('results-any', 'step', s.id, label(s) + ' has results: any, so it passes whatever the search finds, yet it reads like a readiness check ("' + quoted(READINESS, what) + '"). Say what must be true, like results: none or results: at least 1, or word it as collecting facts.');
      }
      if ((s.type === 'confirm' || !s.type) && WHOLE_SET.test(s.text)) add('whole-set', 'step', s.id, label(s) + ' confirms a whole set at once ("' + quoted(WHOLE_SET, s.text) + '…"). One check can\'t show which items were looked at. Give each item its own result: a {for.each} step that starts one run per item, or one step per item when the list is short and fixed.');
      if (s.type !== 'decide' && !recordsVerdict(s)) {
        var v = quoted(VERDICT, s.text) || (!APPROVES_BY_TYPE[s.type] ? quoted(APPROVAL, s.text) : '');
        if (v) add('verdict', 'step', s.id, label(s) + ' reads like a verdict ("' + v + '"), but as a {' + (s.type || 'step') + '} step a run records only that it was checked, not which way it went. Make it a {decide} step with the choices, or a named gate when a person approves it.');
      }
    });
    var used = Object.create(null);
    var addRole = function (r) { if (r) used[r] = true; };
    map.phases.forEach(function (p) {
      p.steps.forEach(function (s) { s.roles.forEach(addRole); });
      p.tracks.forEach(function (t) { t.roles.forEach(addRole); });
      addRole(p.gate.owner);
    });
    var roles = Object.keys(used);
    if (meta.runs === 'solo' && roles.length > 1) add('solo-roles', 'checklist', null, 'This checklist says runs: solo, but its steps and gates use ' + roles.length + ' roles (' + roles.map(function (r) { return '@' + r; }).join(', ') + '). If more than one person does the work, take out runs: solo. A solo run that hands a report to someone is fine.');
    meta.roles.forEach(function (r) {
      if (!used[r] && !new RegExp('@' + reEsc(r) + '(?!' + NAME + ')').test(text)) add('unused-role', 'checklist', null, 'The role @' + r + ' is declared but no step or gate uses it. Use it or take it out of roles.');
    });
    var carried = Object.create(null), asksAll = false;
    M.steps(map).forEach(function (x) {
      var s = x.step;
      PF.map.setNames(s.fields.sets).forEach(function (n) { carried[n] = true; });
      if (s.type === 'run.process') { var c = PF.links.carryList(s); if (!c.length) asksAll = true; c.forEach(function (n) { carried[n] = true; }); }
    });
    /* A linked step without carry: passes every detail its child also has, so none of them can be called unused. */
    if (!asksAll) meta.context.forEach(function (n) {
      if (!carried[n] && !new RegExp('\\^' + reEsc(n) + '(?!' + NAME + ')').test(text)) add('unused-detail', 'checklist', null, 'The run detail ^' + n + ' is asked for at the start but no step, gate or condition uses it. Use it or take it out of context.');
    });
    var lib = opts.library;
    if (lib) {
      /* Published checklists only: they're what teams run, and what flightdeck draft check reads too. */
      var self = opts.process || meta.process, others = lib.checklists.filter(function (c) { return c.process !== self && c.source === 'publication'; });
      var titled = function (c) { return c.title + (c.source === 'draft' ? ' (draft)' : ''); };
      M.steps(map).forEach(function (x) {
        var s = x.step; if (s.type !== 'jira.search') return;
        var n = normQuery(s.fields.query), fl = own(s.fields, 'filter') ? String(s.fields.filter).trim() : null, hits = [];
        others.forEach(function (c) { c.searches.forEach(function (o) { if ((n && o.normalized === n) || (fl && o.filter === fl)) hits.push(titled(c) + ' {#' + o.step + '}'); }); });
        if (hits.length) add('duplicate', 'step', s.id, label(s) + ' runs the same search as ' + hits.slice(0, 3).join(', ') + (hits.length > 3 ? ', and ' + (hits.length - 3) + ' more' : '') + '. If both need it, consider one shared checklist both link to; otherwise say in a note how they differ.');
      });
      map.phases.forEach(function (p) {
        var g = p.gate, pat = normApproves(g.approves); if (!pat) return;
        var hits = [];
        others.forEach(function (c) { c.gates.forEach(function (o) { if (o.pattern === pat) hits.push(titled(c) + ' {#' + o.id + '}'); }); });
        if (hits.length) add('duplicate', 'gate', g.id, 'Gate "' + g.title + '" approves the same thing as ' + hits.slice(0, 3).join(', ') + (hits.length > 3 ? ', and ' + (hits.length - 3) + ' more' : '') + '. Check whether one approval should serve both.');
      });
      if (lib.completeness.unread.some(function (u) { return /^publications(\/|$)/.test(u.path); })) add('library-unread', 'checklist', null, 'Some checklists couldn\'t be read, so searches and gates they share with this one weren\'t compared.');
    }
    return out;
  }

  /* ---- Route tips (4.2): advice on the routes between a checklist and the ones it starts or that start it. Each a design
     tip, never a blocker. They read one view of the family: for each process its draft when it has one (what the family
     becomes once published), else its latest usable version; a version: pin reads that exact version. What couldn't be read
     never stands for "nothing links here" or "nothing sets this": a tip that would need it is left out, and the problems
     that kept it out come back with the tips. ---- */
  var ROUTE_NOTE = { complete: 'Route tips use the drafts and linked versions checked here.', skipped: 'Some route tips were skipped because a checklist or linked version couldn\'t be checked.' };
  function noSlash(p) { return String(p || '').replace(/\/+$/, ''); }
  /* What route tips read, as the loaders read it (repo's loadDrafts and loadPublications): a .md file in maps/drafts/ and the
     folders that hold it (U.isDraftFile); publications/, a process folder in it, and a version folder
     (PF.publish.isVersionFolder) with what's in it. Any other file (a README.txt beside the drafts or the versions) is no
     evidence either way. */
  function draftInput(p) { p = noSlash(p); var seg = p.split('/'); return p === 'maps' || p === 'maps/drafts' || (seg.length === 3 && seg[0] === 'maps' && seg[1] === 'drafts' && U.isDraftFile(seg[2])); }
  function routeInput(p) {
    p = noSlash(p);
    var seg = p.split('/');
    return draftInput(p) || (seg[0] === 'publications' && (seg.length <= 2 || PF.publish.isVersionFolder(seg[2])));
  }
  /* Why a checklist can't be read in full (a line it can't read may be a link or a condition, and a newer format may mean
     anything), as a problem at its path, or null. A newer format is said as one whatever else is in it. */
  function refusal(map, path) {
    var f = PF.envelope.markdown(map.meta, map);
    if (!f.ok && f.kind === 'newer') return { path: path, kind: 'newer', why: path + ': ' + f.why };
    if (map.errors.length) return { path: path, kind: 'malformed', why: path + ' has a line this copy of Flightdeck can\'t read (line ' + map.errors[0].line + ': ' + String(map.errors[0].msg).slice(0, 120) + ').' };
    return f.ok ? null : { path: path, kind: 'malformed', why: path + ': ' + f.why };
  }
  function orList(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' or ' + a[a.length - 1]; }

  /* procs: the processes as the app lists them (the app's processes(), or entriesOf), each with its draft, latest, all,
     broken and clashes. unread: [{ path, kind, why }], what couldn't be read; only what routeInput takes counts. A
     problem at publications/ means the versions in procs weren't read this time (the app keeps showing
     the last ones read when a read fails), so they prove nothing. o.staleDrafts: the problems that mean the same of the
     drafts. o.teamValues: team-values.json as PF.teamValues.parse (or repo.readTeamValues) gave it, which publishing checks a
     link's team values against (teamsUnreadOf says when they aren't known). Built once per read of the folder; routeAdvice
     reads it for each checklist checked. */
  function routeIndex(procs, unread, o) {
    o = o || {};
    var items = (unread || []).filter(function (u) { return u && u.kind !== 'nofile' && routeInput(u.path); }).map(function (u) { return { path: String(u.path), kind: u.kind || 'unreadable', why: String(u.why || ''), at: noSlash(u.path) }; });
    var under = function (test) { return items.filter(function (u) { return test(u.at, u.at.split('/')); }); };
    var staleDrafts = (o.staleDrafts || []).slice(), tv = o.teamValues || null, teamsUnread = teamsUnreadOf(tv);
    var ix = { by: Object.create(null), under: under, pubsDown: under(function (p) { return p === 'publications'; }),
      teamValues: teamsUnread ? null : tv, teamsUnread: teamsUnread,
      /* A draft that couldn't be read may say any process, so it may stand in front of a published version or another file. */
      shadow: under(function (p) { return p === 'maps' || p.indexOf('maps/') === 0; }).concat(staleDrafts) };
    (procs || []).forEach(function (p) {
      var c = { proc: p, map: null, pub: null, problems: [] }, canon = 'maps/drafts/' + p.id + '.md', bad = under(function (x) { return x === canon; });
      if (bad.length) c.problems = bad;
      else if (p.draft && p.draft.md != null) {
        var m = staleDrafts.length ? null : M.parse(p.draft.md), no = m && refusal(m, 'maps/drafts/' + p.draft.file);
        if (!m) c.problems = staleDrafts;
        else if (no) c.problems = [no];
        else if (p.draft.file !== p.id + '.md' && ix.shadow.length) c.problems = ix.shadow;
        else c.map = m;
      } else if (ix.shadow.length) c.problems = ix.shadow;
      else { c.problems = latestTrouble(ix, p.id, p); if (!c.problems.length && p.latest && p.latest.map) { c.map = p.latest.map; c.pub = p.latest; } }
      ix.by[p.id] = c;
    });
    return ix;
  }
  /* Why the team values a link is checked against aren't known, as a problem, or null: team-values.json couldn't be read, a
     newer Flightdeck wrote it, or its reader met no file where it listed one (tv.lost: { path, kind, why }, as that reader
     names it: gone, or a folder). A malformed one is known: publishing reads it as it is. */
  function teamsUnreadOf(tv) {
    var F = PF.teamValues.FILE;
    if (!tv) return null;
    if (tv.lost) return { path: String(tv.lost.path || F), kind: String(tv.lost.kind || 'unreadable'), why: String(tv.lost.why || '') };
    return tv.state === 'unreadable' || tv.state === 'newer' ? { path: F, kind: tv.state, why: String(tv.why || F + ' couldn\'t be read.') } : null;
  }
  /* What keeps a process's latest version from being told: versions not read this time, a listing that failed, two versions
     sharing the top number, or one numbered at or above the latest usable one that couldn't be read. [] when nothing does. */
  function latestTrouble(ix, id, p) {
    var down = ix.pubsDown.concat(ix.under(function (x) { return x === 'publications/' + id; }));
    if (down.length) return down;
    var top = p && p.latest && p.latest.info ? +p.latest.info.version || 0 : 0, clash = (p && p.clashes || []).filter(function (n) { return n >= top; });
    if (clash.length) return [{ path: 'publications/' + id + '/', kind: 'conflict', why: 'More than one version is numbered v' + clash[0] + ', so which one new runs use can\'t be told.' }];
    return ix.under(function (x, seg) { return seg[0] === 'publications' && seg[1] === id && seg.length > 2 && (PF.publish.versionOf(seg[2]) || 0) >= top; });
  }
  /* The checklist a process is in the view: { map, draft } (draft: its path when it's read from its draft, else null), or
     { problems } ([] when there's no such checklist at all). */
  function current(ix, id) {
    var c = ix.by[id];
    if (c) return c.map ? { map: c.map, draft: c.pub ? null : 'maps/drafts/' + c.proc.draft.file } : { problems: c.problems };
    return { problems: ix.shadow.length ? ix.shadow : latestTrouble(ix, id, null) };
  }
  /* version: N on a linked step: that exact version, never another. saved (a published parent): the pin its version recorded
     for the step ({ folder, mapHash, typesHash }), which only that folder with those files answers (PF.pins.find). */
  function pinned(ix, id, n, saved) {
    var bad = ix.pubsDown.concat(ix.under(function (x, seg) { return seg[0] === 'publications' && seg[1] === id && (seg.length === 2 || PF.publish.versionOf(seg[2]) === n); }));
    if (bad.length) return { problems: bad };
    var c = ix.by[id], got = saved ? PF.pins.find(procOf(c), saved) : PF.pins.atVersion(procOf(c), id, n);
    if (got.pub && got.pub.map) return { map: got.pub.map, pub: got.pub };
    return { why: got.why, problems: [{ path: 'publications/' + id + '/', kind: got.clash || (!saved && c && (c.proc.clashes || []).indexOf(n) >= 0) ? 'conflict' : 'nofile', why: 'A linked step starts ' + id + ' v' + n + ', but ' + got.why + '.' }] };
  }
  /* A process in the view as PF.pins reads one, or null. */
  function procOf(c) { return c ? { all: c.proc.all || [], broken: c.proc.broken || [] } : null; }
  /* The pin a published version recorded for its step id, or null (a draft records none: its version: line is read). */
  function savedPin(pub, id) {
    var kids = pub && pub.info && pub.info.payload && pub.info.payload.pins && pub.info.payload.pins.children;
    return kids && own(kids, id) && PF.pins.childOk(kids[id]) ? kids[id] : null;
  }
  /* Whether a linked step s in pm can take the result of cmap (the checklist it starts) as written: publishing's own check
     of pm, with cmap as that child and the team values ix has, gives s no blocker (M.blockedSteps: what it accepts, imports,
     passes and carries, as linkChecks, resultLink, bindChecks and loopChecks judge them). null when only team values that
     couldn't be read would tell (a link that passes one). The caller has made sure cmap's result is one publishing lets it
     return (M.resultProducer), and that a loop can start an item (loopNeeds). */
  function canTake(ix, pm, s, cmap) {
    var child = { map: cmap, title: cmap.meta.title, version: '', latest: true };
    if (M.blockedSteps(pm, { teamValues: ix.teamValues || undefined, children: function (id) { return String(id || '').trim() === String(s.fields.process || '').trim() ? child : null; } }).indexOf(s) >= 0) return false;
    return ix.teamsUnread && PF.links.teams(s).length ? null : true;
  }
  /* What a loop's pass: line gives no item, whatever the run and the item hold (? and team: values, which a loop never fills,
     PF.loop.inputsFor): with any, none of its items can start. [] for any other step. */
  function loopNeeds(s) {
    if (s.type !== T.LOOP) return [];
    var details = Object.create(null);
    PF.links.parse(s.fields.pass, { items: true }).entries.forEach(function (e) { if (e.source === 'detail') details[e.from] = 'x'; });
    return PF.loop.inputsFor({ details: details }, s.fields, { key: 'x', title: 'x' }).missing;
  }
  /* Which results of the checklist cmap a linked step y in pm takes: the ones it accepts (a {run.process} without accepts:
     counts any Completed run; a loop only what it accepts), and the ones a later phase or step routes on after it imports the
     result (sets: <detail>=result), held ones included: a route picks some results and not others, so a test every result
     passes (is set) routes on none. false when it can't take cmap as written, null when that isn't known (canTake). */
  function takes(ix, pm, y, cmap) {
    var s = y.step, cres = M.resultDef(cmap), acc = PF.run.acceptsOf({}, s), can = canTake(ix, pm, s, cmap);
    if (!can) return can;
    if (s.type !== 'run.process') return acc.slice();
    var imp = M.setsOf(s.fields.sets).filter(function (e) { return e.from === 'result'; });
    var got = acc ? acc.slice() : cres.options.slice();
    imp.forEach(function (e) {
      var b = PF.run.boundSource(pm, e.name), def = PF.conditions.defOf(pm.meta.detailTypes, e.name);
      if (!b || b.step !== s) return;
      pm.phases.forEach(function (p, i) {
        if (i <= y.phaseIndex) return;
        var ts = (p.when || []).slice();
        p.steps.forEach(function (st) { ts = ts.concat(st.when || []); });
        ts.forEach(function (t) {
          if (t.name !== e.name) return;
          var yes = cres.options.filter(function (v) { return PF.conditions.evaluate(t, v, def, false) === true; });
          if (yes.length < cres.options.length) got = got.concat(yes);
        });
      });
    });
    return got;
  }
  /* A step in another checklist (pm, process id; pub, the version it is when it isn't a draft) that starts the one checked
     (cmap): what it takes of this text (covers). pin: the version: it's set to, which takes nothing of this draft unless that
     version is this very text (same(pin, the pin pub recorded for the step): { same, why, again }; why, when the pin pub
     recorded can't be used; again, when publishing pm again would pin this text at that number). broken: it can't start
     this text as written; needs: the pass: entries a loop can't fill, when that's why. pinWhy: why the pin its published
     version recorded can't be used. unknown: whether it can isn't known (canTake). */
  function linkOf(ix, pm, id, y, cmap, same, pub) {
    var s = y.step, k = { title: pm.meta.title || id, step: s, loop: s.type !== 'run.process', pin: null, broken: false, unknown: false, covers: [], needs: loopNeeds(s), pinWhy: null, again: false };
    /* A loop none of whose items can start takes nothing, whichever version it's set to. */
    if (k.needs.length) { k.broken = true; return k; }
    if (own(s.fields, 'version')) {
      k.pin = T.pinVersion(s.fields.version); k.broken = k.pin == null;
      if (k.broken) return k;
      var at = same(k.pin, savedPin(pub, s.id));
      if (!at.same) { k.pinWhy = at.why; k.again = !!at.again; return k; }
      k.pin = null;
    }
    var use = takes(ix, pm, y, cmap);
    if (use) k.covers = use; else if (use === null) k.unknown = true; else k.broken = true;
    return k;
  }
  /* What to do about a result v no link takes, link by link: each kind of link takes a different change. A pinned link is
     described as written, never as what that version does: this draft is all that's read of the child. now: { n, why }, the
     version this very text is published as (why: why a link can't be pinned to it), or null when it isn't yet. */
  function unusedText(step, v, links, now) {
    var where = function (k) { return k.title + '\'s ' + U.stepLabel(k.step, k.loop ? 'loop' : 'step'); };
    var acts = links.map(function (k) {
      if (k.broken && k.needs.length) return 'Fix ' + where(k) + ': it passes ' + orList(k.needs) + ' with ? or a team value, which a loop never fills, so none of its items can start.';
      if (k.broken) return 'Fix ' + where(k) + ': as written it can\'t start this checklist (what it accepts, imports or passes doesn\'t fit the results this one returns, or its version: isn\'t a version number).';
      var check = ' and check its whole accepts: list' + (k.loop ? '' : ', and any result it imports and routes on,') + ' against what ';
      /* Publishing the parent again is its own check: these words never promise it passes, or that there's a change to publish. */
      if (k.pin && k.pinWhy && k.again) return where(k) + ' is set to version: ' + k.pin + ', but the pin it was published with can\'t be used (' + k.pinWhy + '). The v' + k.pin + ' here now is this checklist. Check that link\'s whole accepts: list' + (k.loop ? '' : ', and any result it imports and routes on,') + ' against what v' + k.pin + ' returns and update it, then publish ' + k.title + ' again so the link is pinned to this v' + k.pin + '.';
      var set = where(k) + ' is set to version: ' + k.pin + (k.pinWhy ? ', but the pin it was published with can\'t be used (' + k.pinWhy + ')' : '') + ', so it doesn\'t start this ';
      if (k.pin && now && now.why) return set + 'checklist as it is now, which is published as v' + now.n + '. No link can be pinned to v' + now.n + ' yet: ' + now.why + '.';
      if (k.pin && now) return set + 'checklist as it is now, which is published as v' + now.n + '. Move that link to version: ' + now.n + check + 'v' + now.n + ' returns.';
      if (k.pin) return set + 'draft. Once this one is published, move that link to the new version' + check + 'the new version returns.';
      return k.loop ? 'Add it to accepts: on ' + where(k) + '.' : 'Add it to accepts: on ' + where(k) + ', or import the result with sets: and give it a route with only when.';
    });
    return U.stepLabel(step) + ' can return "' + v + '", but no checklist that starts this one accepts it or takes a route on it. ' + acts.slice(0, 3).join(' ') + (acts.length > 3 ? ' And ' + (acts.length - 3) + ' more.' : '');
  }

  /* The newest usable version of process id whose checklist is this very text (hash, its record's mapHash), as { n }, with
     why when a link can't be pinned to it (two versions numbered alike, say), problems when what was read can't tell (a
     version with that number, or the process's versions, couldn't be read: pinned's own evidence), or null. */
  function publishedAs(ix, id, hash) {
    var c = ix.by[id], n = null;
    ((c && c.proc.all) || []).forEach(function (x) { var v = x.info && x.info.mapHash === hash ? +x.info.version : null; if (v && (n == null || v > n)) n = v; });
    if (n == null) return null;
    if (T.pinVersion(String(n)) == null) return { n: n, why: 'a version: line takes a number of at most six digits' };
    var at = pinned(ix, id, n, null);
    if (at.pub) return { n: n };
    var unread = at.problems.filter(function (q) { return q.kind !== 'nofile' && q.kind !== 'conflict'; });
    return unread.length ? { n: n, problems: unread } : { n: n, why: at.why };
  }
  /* The route tips for one checklist: ix from routeIndex; pid its process when the text names none (the text's process: line
     decides); text the checklist's text (the open editor's, or the draft checked), which stands in for that process's draft;
     path where the text is, for a problem with it. { tips, complete, note, problems }: problems, what kept a tip out, as met
     (complete is false when there's any); the same path and kind can come with more than one why, and PF.appjson.problemUnion
     says them as one. */
  function routeAdvice(ix, pid, text, path) {
    var map = M.parse(text), out = [], missing = [], met = [];
    pid = map.meta.process || pid;
    /* Each problem met once, however many tips it kept out. */
    var skip = function (list) { list.forEach(function (q) { if (met.indexOf(q) < 0) { met.push(q); missing.push({ path: q.path, kind: q.kind, why: q.why }); } }); };
    var answer = function () { return { tips: out, complete: !missing.length, note: missing.length ? ROUTE_NOTE.skipped : ROUTE_NOTE.complete, problems: missing }; };
    var no = refusal(map, path || 'maps/drafts/' + pid + '.md');
    if (no) { skip([no]); return answer(); }
    /* The checklist a linked step starts, as { map } or { problems }; null when it starts none this can read (no process:, its
       own process, or a version: that isn't a number: each a blocker, or nothing at all, on this checklist). */
    var childOf = function (s) {
      var id = String(s.fields.process || '').trim();
      if (!id || id === pid) return null;
      if (own(s.fields, 'version')) { var n = T.pinVersion(s.fields.version); return n == null ? null : pinned(ix, id, n); }
      var got = current(ix, id);
      return got.map || got.problems.length ? got : { problems: [{ path: 'maps/drafts/' + id + '.md', kind: 'nofile', why: 'There\'s no draft or published version of "' + id + '", which ' + U.stepLabel(s) + ' starts.' }] };
    };

    /* A condition nothing can make true: its detail is a linked run's result (sets: <detail>=result, with accepts:) and no
       value it can hold passes the test: not blank (before the run returns), and none of the results the child can return,
       held ones included (an unaccepted result is still imported). Only for a link that can take that child (canTake) and a
       child whose result its decision sets as publishing requires: otherwise publishing already has a blocker. A detail people fill in, pass or
       set from a step's own box can hold any value, so it's never one; a decision's options are the detail's own (a blocker
       otherwise), so every value a condition names is one it can give. */
    var tests = [];
    map.phases.forEach(function (p) {
      (p.when || []).forEach(function (t) { tests.push({ t: t, phase: p }); });
      p.steps.forEach(function (s) { (s.when || []).forEach(function (t) { tests.push({ t: t, phase: p, step: s }); }); });
    });
    tests.forEach(function (x) {
      var t = x.t, def = PF.conditions.defOf(map.meta.detailTypes, t.name), src = PF.run.boundSource(map, t.name);
      if (!src || src.from !== 'result' || src.step.type !== 'run.process' || !(PF.run.acceptsOf({}, src.step) || []).length || PF.conditions.evaluate(t, '', def, false) === true) return;
      var got = childOf(src.step);
      if (!got) return;
      if (!got.map) { skip(got.problems); return; }
      var cres = M.resultDef(got.map);
      if (!cres || !M.resultProducer(got.map)) return;
      var can = canTake(ix, map, src.step, got.map);
      if (can === null) { skip([ix.teamsUnread]); return; }
      if (!can) return;
      if (cres.options.some(function (v) { return PF.conditions.evaluate(t, v, def, false) === true; })) return;
      var what = x.step ? U.stepLabel(x.step) : 'Phase "' + x.phase.title + '" {#' + x.phase.id + '}';
      out.push({ id: 'unavailable-condition-value', at: x.step ? 'step' : 'checklist', ref: x.step ? x.step.id : null,
        text: what + ' applies only when ' + t.text + ', but ^' + t.name + ' is blank until ' + U.stepLabel(src.step) + ' sets it from what ' + (got.map.meta.title || src.step.fields.process) + ' returns, and ' +
          (got.draft ? 'its draft (' + got.draft + ') can only return ' + orList(cres.options) + '. So once that draft is published, it never applies.' : 'that can only be ' + orList(cres.options) + '. So it never applies.') + ' Change the condition, or what sets ^' + t.name + '.' });
    });

    /* A result this checklist returns that no checklist starting it takes. Only for a checklist something starts: a
       standalone one returns its result to no one. A link pinned to a version (version:) starts that version, which takes
       nothing here unless it is this very text. */
    var res = M.resultDef(map), producer = M.resultProducer(map);
    if (producer) {
      var links = [], unknown = ix.shadow.concat(ix.pubsDown), hash = U.hash(text);
      /* A pin to a version of this process that is this text (the unchanged-draft check: its record's mapHash) starts it.
         One that couldn't be read may be, so what it takes is unknown; one the folder doesn't have, or two numbered alike,
         isn't. A pin a published version recorded that can't be used says why. */
      var same = function (n, saved) {
        var got = pinned(ix, pid, n, saved);
        if (got.pub) return { same: !!(got.pub.info && got.pub.info.mapHash === hash) };
        var known = true;
        got.problems.forEach(function (q) { if (q.kind !== 'nofile' && q.kind !== 'conflict') { unknown.push(q); known = false; } });
        if (!saved || !known) return { same: false, why: null };
        /* The number as written, read afresh (what publishing the parent again would pin): this very text, or not. */
        var now = pinned(ix, pid, n, null);
        return { same: false, why: got.why, again: !!(now.pub && now.pub.info && now.pub.info.mapHash === hash) };
      };
      Object.keys(ix.by).forEach(function (id) {
        if (id === pid) return;
        var c = ix.by[id];
        if (!c.map) { unknown = unknown.concat(c.problems); return; }
        M.steps(c.map).forEach(function (y) {
          if (!T.takesResults(y.step.type) || String(y.step.fields.process || '').trim() !== pid) return;
          var k = linkOf(ix, c.map, id, y, map, same, c.pub);
          links.push(k);
          if (k.unknown) unknown.push(ix.teamsUnread);
        });
      });
      /* A process whose versions couldn't be listed at all isn't in the list, but may start this one. */
      unknown = unknown.concat(ix.under(function (x, seg) { return seg[0] === 'publications' && seg[1] && seg[1] !== pid && !ix.by[seg[1]]; }));
      var covered = Object.create(null);
      links.forEach(function (k) { k.covers.forEach(function (v) { covered[v] = true; }); });
      var open = res.options.filter(function (v) { return !covered[v]; });
      /* What a known link takes stays taken; a checklist that couldn't be read may start this one and take what's left. */
      if (open.length && unknown.length) skip(unknown);
      else if (links.length) {
        /* Where a pinned link could move is told only from what was read of that version. */
        var now = links.some(function (k) { return k.pin; }) ? publishedAs(ix, pid, hash) : null;
        if (now && now.problems) skip(now.problems);
        else open.forEach(function (v) { out.push({ id: 'unused-child-result', at: 'step', ref: producer.id, text: unusedText(producer, v, links, now) }); });
      }
    }
    return answer();
  }

  return { normQuery: normQuery, normApproves: normApproves, describe: describe, entriesOf: entriesOf, inspect: inspect, forProcess: forProcess, lints: lints, routeIndex: routeIndex, routeAdvice: routeAdvice, draftInput: draftInput, routeInput: routeInput, ROUTE_NOTE: ROUTE_NOTE };
})();
