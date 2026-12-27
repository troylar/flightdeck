/* Runs: one execution of one published map. Pure functions over a plain run object (saved as run.json). */
PF.run = (function () {
  'use strict';
  var U = PF.util, M = PF.map;
  var FORMAT = 'preflight-run/2', FORMAT3 = 'preflight-run/3';
  /* A run's ID, as the reader accepts it (also what PF.nav accepts in a link). */
  var RUN_ID = /^[a-z0-9-]{1,40}$/i;
  var LOG_MAX = 300;

  function create(pub, o) {
    /* Only a version this copy fully understands can start a run; P.verify already sets the others aside. */
    var two = !!pub.info && pub.info.format === PF.publish.FORMAT2;
    /* o.explicit: a person chose a Flightdeck 2.0 run on a /1 version (R2-4), the one case a /1 version gets a run/3: a run/2
       parent's linked child needs it (see continuation). */
    var explicit = !two && !!o.explicit;
    var bad = !pub.info ? PF.publish.NEWER : PF.publish.newerOf(pub.info) || (pub.info.format !== PF.publish.FORMAT && !two ? PF.publish.NEWER : PF.publish.unrunnable(pub.md, pub.types));
    if (bad) throw new Error(bad);
    /* A stage (2.1) takes test runs only, and a test run starts only on a stage: on its proposed number, never a version's. */
    var staged = two && Array.isArray(pub.info.features) && pub.info.features.indexOf('staged') >= 0;
    if (o.test && !(staged && pub.info.stage && typeof pub.info.stage.proposed === 'number' && PF.publish.STAGE.test(String(pub.info.folder)))) throw new Error('Only a staged version takes test runs.');
    if (staged && !o.test) throw new Error('A staged version takes test runs only, until someone makes it the default.');
    var map = pub.map, details = {}, roles = {}, migs = [];
    /* A bound result (3.0) is set by its decision or its linked run, never by the start or a plan. */
    map.meta.context.forEach(function (f) { details[f] = boundSource(map, f) ? '' : String((o.details || {})[f] || '').trim(); });
    /* Typed run details (2.0) are stored canonical. Text they came from (o.from: a plan, a carried value, a request) is
       migrated, never guessed: what didn't convert starts empty, with a record a person resolves (docs/design.md, slice 3). */
    if (two) migs = startDetails(map, details, o);
    map.meta.roles.forEach(function (r) { roles[r] = (o.roles || {})[r] || ''; });
    var id = o.id || U.randomId(8);
    var r = {
      format: FORMAT, id: id, process: map.meta.process, version: staged ? pub.info.stage.proposed : pub.info.version, folder: pub.info.folder, mapHash: pub.info.mapHash,
      title: String(o.title || map.meta.title).trim().slice(0, 100), category: map.meta.category || 'Other',
      snapshot: pub.md, types: pub.types, details: details, roles: roles,
      recorder: { person: o.by, session: o.session }, state: 'running', created: o.now, createdBy: o.by,
      steps: {}, gates: {}, fields: {}, followUps: [], log: [], ended: null, rev: 0, tz: o.tz || '',
      /* Publications that record their screenshots also hold copies of them; a run of one never shows images/ instead. */
      shotsFrozen: !!(pub.info && pub.info.images),
      /* The Jira workflows this map's steps use, copied when the run starts so a later edit to the file can't change it. */
      jira: jiraFor(map, o.workflows),
      /* Marks (every deviation per step) are kept from the start, so they're complete for this run. */
      marksFrom: 'start',
      pauses: [], paused: null
    };
    /* A run of a /2 version is run/3 (the lowest sufficient format follows the version): it names the version's features and
       keeps its types fingerprint and frozen payload, so a run says exactly what it ran. */
    if (two) {
      var env = PF.envelope.stamp('preflight-run', pub.info.features || [], o.app), head = { format: env.format || FORMAT3 };
      if (env.features) head.features = env.features;
      if (env.app) head.app = env.app;
      r = order3(Object.assign(head, r, { format: head.format, typesHash: pub.info.typesHash, payload: JSON.parse(JSON.stringify(pub.info.payload)) }));
    }
    if (explicit) r = order3(Object.assign({ format: FORMAT3, features: [] }, PF.envelope.semver(o.app) ? { app: o.app } : {}, r, { format: FORMAT3, typesHash: pub.info.typesHash }));
    /* Pins (2.0): a run/3 follows one fixed set of children, pinned now: the version's own (version: on the step), then the
       ones the caller resolved at the latest (PF.pins.atStart). A run/2 records none; its format is frozen. */
    if (two || explicit) {
      var kids = {}, own2 = two && pub.info.payload && pub.info.payload.pins ? pub.info.payload.pins.children || {} : {};
      Object.keys(o.pins || {}).forEach(function (k) { if (STEP_ID.test(k) && PF.pins.childOk(o.pins[k])) kids[k] = JSON.parse(JSON.stringify(o.pins[k])); });
      Object.keys(own2).forEach(function (k) { if (STEP_ID.test(k)) kids[k] = JSON.parse(JSON.stringify(own2[k])); });
      if (Object.keys(kids).length) { r.pins = { children: kids }; addFeature(r, 'pinned-children'); r = withPins(r); }
    }
    if (migs.length) { r.migrations = migs; r = withPins(r); }
    if (two) r = startSearch(r, map, o);
    /* A linked run started from a test run (2.1) names no parent folder: a stage's isn't a version, and 2.0.0 would read the
       child read-only for it. */
    if (o.parent && o.parent.process && o.parent.id && o.parent.step) { r.parent = { process: String(o.parent.process), id: String(o.parent.id), step: String(o.parent.step) }; if (o.parent.inputs) r.parent.inputs = Object.assign({}, o.parent.inputs); if ((two || explicit) && folderOk(o.parent.folder)) r.parent.folder = o.parent.folder;
      /* A loop's child (3.0) names its item and attempt, so the parent counts it for that item only. */
      if (two && o.parent.item && PF.loop.itemRef(o.parent.item)) { r.parent.item = PF.loop.itemRef(o.parent.item); addFeature(r, 'loops'); } }
    addLog(r, o.by, o.now, staged ? 'Started the test run' : 'Started the run');
    /* A test run: test-run named, and the frozen test and stage fields last (test/fixtures/v2 run-t). */
    if (staged) { addFeature(r, 'test-run'); r.test = true; r.stage = { folder: pub.info.folder }; }
    return r;
  }
  /* Whether a run is a test run (2.1): one read in full (test: true), or one listed by name only that says it is. */
  function isTest(r) { return !!r && (r.test === true || r._test === true); }
  /* The folder a run's version lives in: its stage's under staged/ for a test run, else its publication's. */
  function pubDir(r) { return (isTest(r) ? 'staged/' : 'publications/') + r.process + '/' + r.folder + '/'; }
  /* Why a run/3's test-run fields aren't the frozen shape, or '': test: true, stage: { folder } naming the run's own stage
     folder, staged and test-run both listed, and the stage's payload. Anything else is read-only here (never rewritten). */
  function testProblem(o) {
    var f = Array.isArray(o.features) ? o.features : [], has = own(o, 'test') || own(o, 'stage') || f.indexOf('test-run') >= 0 || f.indexOf('staged') >= 0;
    if (!has) return typeof o.folder === 'string' && PF.publish.STAGE.test(o.folder) ? 'its folder is a stage, but it isn\'t a test run' : '';
    var st = o.stage;
    if (o.test !== true) return 'its "test" isn\'t true';
    if (!st || typeof st !== 'object' || Array.isArray(st) || Object.keys(st).join() !== 'folder') return 'its "stage" isn\'t { folder }';
    if (typeof st.folder !== 'string' || !PF.publish.STAGE.test(st.folder) || st.folder !== o.folder) return 'its stage isn\'t its own stage folder';
    if (f.indexOf('staged') < 0 || f.indexOf('test-run') < 0) return 'it doesn\'t list staged and test-run';
    if (o.payload == null) return 'it has no payload';
    if (typeof o.version !== 'number' || o.version < 1 || Math.floor(o.version) !== o.version) return 'its version isn\'t the number its stage proposes';
    var ks = Object.keys(o);
    if (ks[ks.length - 2] !== 'test' || ks[ks.length - 1] !== 'stage') return 'its "test" and "stage" aren\'t its last fields';
    return '';
  }
  /* A copy of a run with its test and stage fields moved last, the frozen order (anything added after them moves before). */
  function testLast(o) {
    if (!o || typeof o !== 'object' || !own(o, 'test')) return o;
    var c = Object.create(null); Object.keys(o).forEach(function (k) { if (k !== 'test' && k !== 'stage') c[k] = o[k]; });
    c.test = o.test; if (own(o, 'stage')) c.stage = o.stage;
    return c;
  }


  /* ---------- Typed values (2.0, typed-details and typed-evidence) ---------- */
  var V = PF.values;
  var MIG_SOURCES = { plan: 1, 'switch': 1, carry: 1, request: 1, report: 1 }, MIG_VERDICTS = { converted: 1, ambiguous: 1, invalid: 1 }, MIG_MAX = 200, MIG_TEXT = 300;
  var KIND_WORD = { number: 'a number', 'yes-no': 'a yes or no', date: 'a date', choice: 'a choice', url: 'a link', pattern: 'a value that matches its pattern' };
  var SOURCE_WORD = { plan: 'in the plan', 'switch': 'in the plan', carry: 'in the parent run', request: 'in the request', report: 'in the report' };
  function own(o, k) { return !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function badValue(msg, field) { var e = new Error(msg); e.field = field; return e; }
  /* A run detail's text from a plan or a parent run, as its kind: V.migrate, and a result longer than a run detail can hold
     isn't one, so it waits for a person like any other that didn't convert. */
  function migrateDetail(def, src) {
    var m = V.migrate(def, src);
    return (m.verdict === 'exact' || m.verdict === 'converted') && !V.parse(def, m.result, { max: V.DETAIL_MAX }).ok ? { verdict: 'invalid', result: null } : m;
  }
  function startDetails(map, details, o) {
    var from = o.from && typeof o.from === 'object' && typeof o.from.source === 'string' && own(MIG_SOURCES, o.from.source) && o.from.source !== 'report' ? o.from : null, out = [];
    map.meta.context.forEach(function (f) {
      var def = detailValueDef(map, f);
      if (!def || boundSource(map, f)) return;
      var mine = own(o.details, f) && o.details[f] != null ? o.details[f] : '', src = from && own(from.details, f) && typeof from.details[f] === 'string' ? from.details[f] : null;
      var m = src != null && src !== '' ? migrateDetail(def, src) : null;
      var open = !!m && (m.verdict === 'ambiguous' || m.verdict === 'invalid');
      /* Untouched: the box still holds the plan's text, what the form showed for it, or (one that didn't convert) nothing.
         A box the person cleared or changed is theirs. */
      var untouched = !!m && (mine === src || (open ? mine === '' : mine === m.result));
      if (untouched) {
        details[f] = open ? '' : m.result;
      } else {
        var p = V.parse(def, mine, { max: V.DETAIL_MAX });
        if (!p.ok) throw badValue(p.why, f);
        details[f] = p.canonical;
      }
      if (!m || m.verdict === 'exact' || (!open && !untouched)) return;
      out.push({ path: 'details.' + f, at: o.now, from: src.slice(0, MIG_TEXT), source: from.source, verdict: m.verdict, result: m.verdict === 'converted' ? m.result : null,
        resolved: open && !untouched && details[f] ? { by: o.by, at: o.now, value: details[f] } : null });
    });
    return out;
  }
  function isOpen(m) { return !!m && (m.verdict === 'ambiguous' || m.verdict === 'invalid') && m.resolved === null; }
  function openMigrations(r) { return (Array.isArray(r.migrations) ? r.migrations : []).filter(isOpen); }
  /* Why a run detail still waiting for a person can't be used yet (answering a step bound to it, passing a gate that approves
     it, carrying it to a child run), or ''. */
  function consumption(r, names) {
    var open = openMigrations(r), map = open.length ? mapOf(r) : null;
    for (var i = 0; i < (names || []).length; i++) {
      for (var j = 0; j < open.length; j++) {
        if (open[j].path !== 'details.' + names[i]) continue;
        var def = detailValueDef(map, names[i]), word = (def && KIND_WORD[V.kindOf(def)]) || 'a value', n = String(names[i]);
        return n.charAt(0).toUpperCase() + n.slice(1) + ' still needs ' + word + ' (it was "' + String(open[j].from).slice(0, 60) + '" ' + (SOURCE_WORD[open[j].source] || 'before') + ').';
      }
    }
    return '';
  }
  /* The definition a typed value at a run-file path follows (details.<name>, steps.<id>.values.<name>), or null for text. */
  function typedDef(r, map, path) {
    var m = /^details\.(.+)$/.exec(path);
    if (m) return detailValueDef(map, m[1]);
    m = /^steps\.([^.]+)\.values\.(.+)$/.exec(path);
    var x = m ? M.findStep(map, m[1]) : null;
    if (!x) return null;
    var d = evidenceFor(r, x.step).list.filter(function (e) { return e.name === m[2]; })[0];
    return d && (V.isNew(d.kind) || (d.detailKind && d.detailKind !== 'text')) ? d : null;
  }
  /* A value as people read it: a typed one (run/3) shown in its kind, with the stored text in brackets where they differ
     (yes/no just Yes or No); text as written. */
  function shown(r, map, path, v) {
    var d = r && r.format === FORMAT3 ? typedDef(r, map, path) : null;
    return !d ? String(v == null ? '' : v) : V.kindOf(d) === 'yes-no' ? V.show(d, v) : V.both(d, v);
  }
  /* Every typed value in a run/3 that isn't exactly canonical: { path: { raw, why } }. Never coerced, never saved. */
  function invalidValues(r, map) {
    var out = {};
    Object.keys(r.details).forEach(function (k) { var d = detailValueDef(map, k), v = r.details[k]; if (d && v && !V.valid(d, v)) out['details.' + k] = { raw: v, why: V.invalidWhy(d, v) }; });
    Object.keys(r.steps).forEach(function (id) {
      var vals = r.steps[id].values;
      if (vals) Object.keys(vals).forEach(function (n) { var path = 'steps.' + id + '.values.' + n, d = vals[n] ? typedDef(r, map, path) : null; if (d && !V.valid(d, vals[n])) out[path] = { raw: vals[n], why: V.invalidWhy(d, vals[n]) }; });
    });
    return Object.keys(out).length ? out : null;
  }
  /* A migration list is read only when every entry is exactly the frozen shape, about a typed value this run has: a run/3
     holding anything else is listed by name only, since saving it would rewrite it. */
  var MIG_KEYS = ['path', 'at', 'from', 'source', 'verdict', 'result', 'resolved'];
  function migrationsOk(o, map, r) {
    var list = o.migrations;
    if (list == null) return true;
    if (!Array.isArray(list) || list.length > MIG_MAX) return false;
    return list.every(function (m) { return migrationOk(m, map, r); });
  }
  /* One migration record in its exact frozen shape, about a typed value this run's version has. Archived ones are checked
     the same way before anything reads them. */
  function migrationOk(m, map, r) {
    var txt = function (v) { return typeof v === 'string' && v.length <= MIG_TEXT; };
    if (!m || typeof m !== 'object' || Array.isArray(m) || JSON.stringify(Object.keys(m)) !== JSON.stringify(MIG_KEYS)) return false;
    if (!txt(m.path) || !isoOrNull(m.at) || !txt(m.from) || typeof m.source !== 'string' || !own(MIG_SOURCES, m.source) || typeof m.verdict !== 'string' || !own(MIG_VERDICTS, m.verdict)) return false;
    var def = typedDef(r, map, m.path);
    if (!def) return false;
    if (m.verdict === 'converted' ? !(typeof m.result === 'string' && V.valid(def, m.result)) : m.result !== null) return false;
    if (m.resolved === null) return true;
    var z = m.resolved;
    return !!z && typeof z === 'object' && !Array.isArray(z) && JSON.stringify(Object.keys(z)) === '["by","at","value"]' && txt(z.by) && z.by.length <= 80 && !!isoOrNull(z.at) && typeof z.value === 'string' && V.valid(def, z.value);
  }
  /* Past 200 records, the oldest closed ones move to the run's history file (r._overflow); open ones never move, and neither
     do carry records (at most one per detail): a parent's settlement of this run reads them (childVerdict). */
  function trimMigrations(r) {
    var list = r.migrations;
    if (!Array.isArray(list)) return;
    for (var i = 0; list.length > MIG_MAX && i < list.length;) {
      if (isOpen(list[i]) || list[i].source === 'carry') { i++; continue; }
      (r._overflow = r._overflow || []).push(Object.assign({ kind: 'migration', av: 1 }, list.splice(i, 1)[0]));
    }
  }
  /* A pin's step ID (never __proto__ or another key an object treats specially). */
  var STEP_ID = /^[a-z0-9][a-z0-9-]{0,59}$/i;
  /* A must-understand feature a run/3 now uses, kept in the frozen order. */
  /* What an approval records of the to-do records in its scope (PF.todos.cutFor), or null when it records nothing: a living
     run's always; before the first application, only when its scope already holds records (a dispute's participants), so a run
     without to-dos saves exactly as before. A run/2 can't hold one, so such an approval waits (nothing is set). */
  function approvalCut(r, kind, id) {
    if (!r._todos) return null;
    var c = PF.todos.cutFor(r._todos, kind, id);
    if (r.living) return c;
    if (!c.cut.length) return null;
    if (r.format !== FORMAT3) throw new Error('To-do requests on this run were decided two ways before any landed, and a run from an earlier Flightdeck can\'t record which this approval counted. It waits until one of its to-dos lands.');
    return c;
  }
  /* Marks a run/3 living with nothing landed yet (living.head ''), as an approval's cut needs. */
  function livingNow(r) {
    if (r.living) return;
    r.living = { head: '' }; addFeature(r, PF.todos.FEATURE);
    var re = withPins(order3(r)); Object.keys(r).forEach(function (k) { delete r[k]; }); Object.keys(re).forEach(function (k) { r[k] = re[k]; });
  }
  function addFeature(r, f) { var list = (r.features || []).concat([f]); r.features = PF.envelope.FROZEN.filter(function (x) { return list.indexOf(x) >= 0; }); }
  /* run/3's pins and migrations sit right before its steps, as in the frozen samples. */
  function withPins(r) {
    var out = {};
    Object.keys(r).forEach(function (k) {
      if (k === 'pins' || k === 'migrations') return;
      if (k === 'steps') { if (r.pins) out.pins = r.pins; if (r.migrations) out.migrations = r.migrations; }
      out[k] = r[k];
    });
    return out;
  }

  /* A run's checklist, parsed once for every run that shares it: keyed by version folder and fingerprint, and used only
     when the stored text is exactly the run's. Entries stay while loaded runs use them (mapMemo.keep after each accepted
     load) and go with the folder (mapMemo.clear), so there's no fixed size for many interleaved versions to thrash. The
     map is shared, so nothing may change it; tests deep-freeze it (mapMemo.freeze) to prove that. */
  var memo = Object.create(null), memoStats = { parses: 0 };
  function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.keys(o).forEach(function (k) { deepFreeze(o[k]); }); } return o; }
  function parsed(text) { memoStats.parses++; var m = M.parse(text); return mapMemo.freeze ? deepFreeze(m) : m; }
  function mapOf(r) {
    var k = r.folder + '|' + r.mapHash, e = memo[k];
    if (e && e.snapshot === r.snapshot) return e.map;
    if (e) return parsed(r.snapshot);
    e = memo[k] = { snapshot: r.snapshot, map: parsed(r.snapshot) };
    return e.map;
  }
  var mapMemo = {
    freeze: false, deepFreeze: deepFreeze,
    keep: function (runs) { var used = Object.create(null); (runs || []).forEach(function (r) { if (r) used[r.folder + '|' + r.mapHash] = true; }); Object.keys(memo).forEach(function (k) { if (!used[k]) delete memo[k]; }); },
    clear: function () { memo = Object.create(null); },
    stats: function () { return { parses: memoStats.parses, size: Object.keys(memo).length }; }
  };
  function jiraFor(map, workflows) {
    var out = Object.create(null);
    if (!workflows) return out;
    /* Every workflow, not just the ones the map names: an issue type or status can be filled in during the run. */
    if (M.steps(map).some(function (x) { return x.step.type === 'jira.issue'; })) Object.keys(workflows).forEach(function (k) { out[k] = workflows[k]; });
    return out;
  }
  /* A step's evidence: what its type asks for, plus, for a Jira transition, the fields the team's workflow requires. */
  /* map: the checklist to read a sets: detail's kind from; left out, it's the run's own (mapOf). Practice passes the draft's
     admitted map, since its stand-in has no snapshot (docs/design.md section 34). */
  function evidenceFor(r, step, fields, map) {
    var t = PF.types.get(step.type, r.types), f = fields || fieldsOf(r, step), extra = [];
    if (step.type === 'jira.issue' && String(f.action || '').toLowerCase() === 'transition' && f.status && r.jira) {
      var w = PF.jira.forType(r.jira, f.issueType);
      if (w) PF.jira.requiredFields(w.workflow, f.status).forEach(function (j) {
        var d = { name: PF.jira.key(j.name), label: j.name, kind: j.options ? 'choice' : 'text', required: true, hint: j.hint, source: j.source, jira: true };
        if (j.options) d.options = j.options;
        extra.push(d);
      });
    }
    var bound = [];
    M.setsOf(f.sets).forEach(function (b) {
      /* Module results (3.0): sets: <detail>=decision makes the decision itself the result, one value and one box; a linked
         step's =result is filled in by settlement, never asked. */
      if (b.from) { if (b.from === 'decision') bound.push(b.name); return; }
      var d = b.name;
      /* A typed run detail (2.0) is asked for with its kind, so the step stores it canonical. */
      var dt = detailDef(map || mapOf(r), d), e = { name: detailKey(d), label: d, kind: 'text', required: true, cap: V.DETAIL_MAX, hint: 'A run detail: later steps use it as ^' + d + '.', source: 'detail:' + d, detail: d };
      if (dt) { e.kind = dt.kind === 'link' ? 'url' : dt.kind; e.detailKind = dt.kind; if (dt.options) e.options = dt.options.slice(); if (dt.kind === 'pattern') e.pattern = dt.pattern; }
      extra.push(e);
    });
    var rec = PF.types.recordFields(t, f, extra);
    if (bound.length) rec.forEach(function (d) { if (d.name === 'decision' && !d.detail) { d.detail = bound[0]; d.required = true; d.source = 'detail:' + bound[0]; d.hint = 'The checklist\'s result: later steps use it as ^' + bound[0] + '.'; } });
    return { type: t, fields: f, extra: extra, list: rec };
  }
  /* A run detail's kind (2.0, typed-details): { kind, options? } from the run's own checklist, or null for text. */
  function detailDef(map, name) { var t = map && map.meta && map.meta.detailTypes; return t && Object.prototype.hasOwnProperty.call(t, name) ? t[name] : null; }
  /* The same as a value definition PF.values reads ({ kind, label, options }), or null. */
  function detailValueDef(map, name) { var d = detailDef(map, name); if (!d) return null; var v = { kind: d.kind, label: name, options: d.options }; if (d.kind === 'pattern') v.pattern = d.pattern; return v; }
  /* How a run's details and gate approvals are measured (2.16, Appendix A.5): by the features of the published version it was
     started from (its snapshot), never its own features list. 'cp' with detail-patterns, 'utf16' (exactly as before) otherwise. */
  function detailUnit(o) {
    if (!o || o.format !== FORMAT3 || typeof o.snapshot !== 'string' || o.snapshot.indexOf('pattern(') < 0) return 'utf16';
    var map = mapOf({ folder: o.folder, mapHash: o.mapHash, snapshot: o.snapshot });
    return V.unitOf(M.features(map));
  }
  /* The evidence key a step stores a run detail it sets under: short and safe as a run-file key. */
  function detailKey(d) { return 'rd-' + U.slug(String(d), 20) + '-' + U.hash(String(d)); }
  /* ---------- Module results (3.0, docs/design.md 43) ---------- */
  /* The step a bound run detail comes from: { step, from: 'decision' | 'result' }, or null for a detail people set. */
  function boundSource(map, field) {
    var all = M.steps(map);
    for (var i = 0; i < all.length; i++) { var b = M.boundFrom(all[i].step, field); if (b === 'decision' || (b === 'result' && all[i].step.type === 'run.process')) return { step: all[i].step, from: b }; }
    return null;
  }
  /* A run's result, as its checklist declares it: { name, value, step, at } ('' until its decision is Done), or null when
     the checklist has none. A run file whose detail disagrees with the decision that sets it (only a hand-edited or damaged
     file can) has no result: value '' and conflict { detail, decision }, never one of the two guessed. */
  function resultOf(r) {
    var map; try { map = mapOf(r); } catch (e) { return null; }
    var d = M.resultDef(map);
    if (!d || !d.step) return null;
    var a = r.steps && r.steps[d.step.id], ok = !!a && a.s === 'done';
    /* No recorded decision is no result too: a detail alone never stands for the decision that sets it. */
    var det = String((r.details || {})[d.name] || ''), dec = ok && a.values && a.values.decision != null ? String(a.values.decision) : '';
    if (ok && dec.trim().toLowerCase() !== det.trim().toLowerCase()) return { name: d.name, value: '', step: d.step.id, at: a.at || null, conflict: { detail: det.slice(0, 40), decision: dec.slice(0, 40) } };
    return { name: d.name, value: ok ? det : '', step: d.step.id, at: ok ? a.at || null : null };
  }
  /* Which answer of a run a settled step counted (3.0): when its decision was made and when the run ended. A result that
     comes back with another identity is a new answer, even when it reads the same. */
  function answerOf(child) { var res = resultOf(child); return String((res && res.at) || '') + ' ' + String((child && child.ended && child.ended.at) || ''); }
  /* Why a settled step's run no longer stands for what it counted, or '' (3.0): it was reopened or corrected since, or now
     returns another answer. Only a step that accepts results, settled by this copy (it recorded the answer), in a running run. */
  function resultMoved(r, step, a, child, procOf) {
    if (!r || r.state !== 'running' || !step || step.type !== 'run.process' || !acceptsOf(r, step)) return '';
    if (!a || !a.child || a.child.failed || typeof a.child.answer !== 'string' || (a.s !== 'done' && a.s !== 'blocked') || !child) return '';
    var title = String(child.title || child.process).slice(0, 50), v = child.ended ? childVerdict(r, step, a, child, procOf) : null;
    if (!v || v.s === 'review' || v.s === 'blocked') return title + ' changed after this step counted it: it was reopened or corrected';
    if (answerOf(child) !== a.child.answer || String(v.result) !== String(a.child.result)) return title + ' changed after this step counted it: it returned ' + (v.result || 'no result') + ' again';
    return '';
  }
  /* An ended parent is never rewritten or settled (3.0): one read-only verdict, shared by the run screen, Folder health and
     contract 2, says when the run a step counted no longer reads as it did. */
  var RESULT_CHANGED = 'A linked run\'s result changed after this run ended';
  function resultChanged(r, step, a, child) {
    if (!r || !r.ended || !step || step.type !== 'run.process' || !a || !a.child || a.child.failed || typeof a.child.answer !== 'string' || !child) return '';
    var res = resultOf(child), now = res && !res.conflict ? res.value : '';
    if (child.ended && answerOf(child) === a.child.answer && !childCheck(child) && now === String(a.child.result || '')) return '';
    return RESULT_CHANGED + ': this step counted ' + String(child.title || child.process).slice(0, 50) + ' as ' + (a.child.result || 'no result') + ', and it now reads ' + (child.ended ? outcomeText(child) + (childCheck(child) ? ', reopened' : '') : 'in progress') + '. This run stays as it ended.';
  }
  /* The folder pass for Folder health: [{ process, run, step, child, text }]. */
  function resultMarks(runs) {
    var by = Object.create(null), out = [];
    (runs || []).forEach(function (r) { if (r && r.process && r.id) by[r.process + '/' + r.id] = r; });
    (runs || []).forEach(function (r) {
      if (!r || r._unrunnable || !r.ended || !usesResults(r)) return;
      var map; try { map = mapOf(r); } catch (e) { return; }
      Object.keys(r.steps || {}).forEach(function (id) {
        var a = r.steps[id], x = M.findStep(map, id), c = a && a.child ? by[a.child.process + '/' + a.child.id] : null;
        var why = x && c ? resultChanged(r, x.step, a, c) : '';
        if (why) out.push({ process: r.process, run: r.id, step: id, child: c.process + '/' + c.id, text: why });
      });
    });
    return out;
  }
  /* The step goes back for a re-check, its link kept (the same run settles it again), and an approved gate goes to review. */
  function unsettleResult(r, map, id, why, who, now) {
    var x = M.findStep(map, id), a = r.steps[id];
    if (!x || !a || !a.child) throw new Error('That isn\'t a linked step.');
    answer(r, id, { s: 'recheck', reason: String(why).slice(0, 120), by: who, at: now });
    var c = r.steps[id].child; delete c.result; delete c.answer;
    var gid = map.phases[x.phaseIndex].gate.id, g = r.gates[gid];
    if (g && (g.s === 'passed' || g.s === 'waived')) r.gates[gid] = { s: 'review', was: g.s, by: g.by, at: g.at, reason: 'A linked run returned a new result', approved: g.approved };
    addLog(r, who, now, 'Re-check "' + x.step.text + '": ' + String(why).slice(0, 120));
  }
  /* A loop's approval no longer stands (3.0): the step goes back for review, every reason listed, the earlier approval kept
     in its history; its gate goes to review. Sticky: only a new approval clears it. */
  function unsettleLoop(r, map, id, reasons, who, now, request) {
    var x = M.findStep(map, id), a = r.steps[id];
    if (!x || x.step.type !== 'for.each' || !a || a.s !== 'done' || !a.loop) throw new Error('That isn\'t an approved loop.');
    var why = 'Approval needs review: ' + reasons.join(' ');
    var vals = { changes: reasons.join('\n').slice(0, 2000) }; if (request) vals.request = String(request).slice(0, 130);
    answer(r, id, { s: 'recheck', reason: why.slice(0, 120), by: who, at: now, values: vals });
    var gid = map.phases[x.phaseIndex].gate.id, g = r.gates[gid];
    if (g && (g.s === 'passed' || g.s === 'waived')) r.gates[gid] = { s: 'review', was: g.s, by: g.by, at: g.at, reason: 'A loop\'s approval needs review', approved: g.approved };
    addLog(r, who, now, 'Approval needs review "' + x.step.text + '": ' + reasons.join(' ').slice(0, 200));
  }
  /* Living runs (4.0, docs/design.md section 45): the recorder lands an application already written in proposals/. Only on
     the head it was prepared on; a run/2 becomes a run/3 with its version's types fingerprint (o.typesHash). An addition or
     reopening sends a passed or waived gate in its phase to review, or an approved loop it belongs to back for review.
     o: { who, now, typesHash, app, todo (the to-do as the reduction reads it, for a change to existing work) }. */
  var TODO_WORDS = { add: 'To-do added', done: 'To-do done', wont: 'To-do won\'t be done', move: 'To-do moved', reopen: 'To-do reopened',
    'spread-add': 'Spread added', 'spread-include': 'Spread includes an item', 'spread-bind': 'Spread bound to a run', 'spread-stop': 'Spread stopped' };
  function todoLand(r, map, rec, o) {
    o = o || {};
    var ap = rec && (rec.kind === 'compound' ? rec.application : rec), head = r.living ? r.living.head : '';
    if (!ap || !ap.effect || !own(TODO_WORDS, ap.effect.op)) throw new Error('That isn\'t an application of a to-do.');
    if (r.ended) throw new Error('The run has ended, so it takes no new work.');
    if ((ap.previous || '') !== head) throw new Error('The run\'s to-dos changed since this was prepared, so it wasn\'t applied; it will be prepared again.');
    if (r.format !== FORMAT3) {
      if (!(typeof o.typesHash === 'string' && /^[0-9a-f]{8}$/.test(o.typesHash))) throw new Error('This run\'s version can\'t be read here, so its to-dos can\'t be applied.');
      r.format = FORMAT3; r.features = []; if (PF.envelope.semver(o.app)) r.app = o.app; r.typesHash = o.typesHash;
    }
    r.living = { head: rec.id };
    addFeature(r, PF.todos.FEATURE);
    var re = withPins(order3(r)); Object.keys(r).forEach(function (k) { delete r[k]; }); Object.keys(re).forEach(function (k) { r[k] = re[k]; });
    var e = ap.effect, x = o.todo || null, sp = o.spread || null, text = String(e.op === 'add' || e.op === 'spread-add' ? e.text : x ? x.text : sp ? sp.text : e.todo || e.spread).slice(0, 200);
    addLog(r, o.who, o.now, TODO_WORDS[e.op] + ': "' + text + '"' + (e.reason ? ' (' + String(e.reason).slice(0, 120) + ')' : ''));
    /* A spread (4.0 slice 3) that owes work (added, an item included, a run bound) sends its loop's approval back and its
       phase's gate to review, as an item's to-do does; stopping one releases work and reopens nothing. */
    if (PF.todos.isSpreadOp(e.op)) {
      var ls = e.op === 'spread-add' ? e.loopStep : sp ? sp.loopStep : '', SP = ls && !PF.todos.loopWhy(map, ls) ? PF.todos.placeOf(map, { step: ls }) : null;
      if (e.op === 'spread-stop' || !SP || SP.why) return;
      var sla = r.steps[ls];
      if (sla && sla.s === 'done' && sla.loop) unsettleLoop(r, map, ls, ['A spread was changed on this loop after this approval: "' + text + '".'], o.who, o.now);
      var sg = r.gates[SP.gate];
      if (sg && (sg.s === 'passed' || sg.s === 'waived')) {
        r.gates[SP.gate] = { s: 'review', was: sg.s, by: sg.by, at: sg.at, reason: 'A spread was changed after it was ' + sg.s, approved: sg.approved };
        addLog(r, o.who, o.now, 'Gate needs review: a spread was changed after it was ' + sg.s);
      }
      return;
    }
    if (e.op !== 'add' && e.op !== 'reopen') return;
    var t = e.op === 'add' ? e.target : x && x.target, P = t ? PF.todos.placeOf(map, t) : null, did = e.op === 'add' ? 'added' : 'reopened';
    if (!P || P.why) return;
    /* An item's work is governed by its loop's approval and by its phase's gate: both are sent back, the gate whether or not
       the loop was ever approved (an optional loop's phase may have been waived without it). */
    if (t.item && P.loop) {
      var la = r.steps[P.loop];
      if (la && la.s === 'done' && la.loop) unsettleLoop(r, map, P.loop, ['A to-do was ' + did + ' on one of its items after this approval: "' + text + '".'], o.who, o.now);
    }
    var g = r.gates[P.gate];
    if (g && (g.s === 'passed' || g.s === 'waived')) {
      r.gates[P.gate] = { s: 'review', was: g.s, by: g.by, at: g.at, reason: 'A to-do was ' + did + ' after it was ' + g.s, approved: g.approved };
      addLog(r, o.who, o.now, 'Gate needs review: a to-do was ' + did + ' after it was ' + g.s);
    }
  }
  /* Whether a linked step can count the version its run starts on (3.0): what it accepts must be results that version
     returns, and the detail it imports into must hold every one of them. '' when it can, or why not. */
  function resultFit(r, step, cmap, version) {
    if (!step || step.type !== 'run.process' || !cmap) return '';
    var f = fieldsOf(r, step), acc = f.accepts == null ? [] : list(f.accepts), imp = M.setsOf(f.sets).filter(function (b) { return b.from === 'result'; });
    if (!acc.length && !imp.length) return '';
    var rd = M.resultDef(cmap), who = String(cmap.meta.title || f.process).slice(0, 50) + (version ? ' v' + version : '');
    if (!rd) return who + ' returns no result, so this step can\'t count it. Publish this checklist again against it.';
    var bad = acc.filter(function (v) { return rd.options.indexOf(v) < 0; });
    if (bad.length) return 'This step accepts ' + bad.join(', ') + ', which ' + who + ' doesn\'t return. Publish this checklist again against it.';
    var pmap = mapOf(r);
    for (var i = 0; i < imp.length; i++) {
      var dt = detailDef(pmap, imp[i].name), opts = dt && dt.kind === 'choice' ? dt.options : [];
      var miss = rd.options.filter(function (o) { return opts.indexOf(o) < 0; });
      if (miss.length) return '^' + imp[i].name + ' can\'t hold every result ' + who + ' returns (' + miss.join(', ') + '). Publish this checklist again against it.';
    }
    return '';
  }
  /* How a run ended, in words: "Completed · needs-work" for a checklist with a result, else the outcome; '' while it runs. */
  function outcomeText(r, word) {
    if (!r || !r.ended) return '';
    var o = word ? word(r.ended.outcome) : r.ended.outcome, res = r.ended.outcome === 'Completed' && !r._unrunnable ? resultOf(r) : null;
    return res && res.value ? o + ' \u00b7 ' + res.value : o;
  }
  /* The results a linked step accepts (accepts:), or null when it names none (any Completed run counts, as before 3.0). */
  function acceptsOf(r, step) { var v = fieldsOf(r, step).accepts; return v == null ? null : list(v); }
  /* Why a linked step is held by the result its run returned, or '': its run completed, but with a result it doesn't accept. */
  function resultHeld(r, step, a) {
    var acc = step && step.type === 'run.process' ? acceptsOf(r, step) : null;
    if (!acc || !a || a.s !== 'blocked' || !a.child || a.child.failed || typeof a.child.result !== 'string') return '';
    return acc.indexOf(a.child.result) < 0 ? a.reason || '' : '';
  }
  /* Every linked step of a run in checklist order, for the run screen's Linked runs (4.1): the run it started (findRun(key),
     the folder's copy), how that run stands and its result, and whether the step counted it. Reads only; settling stays
     settleChild's. state: not-needed (why), na (marked N/A, no run), not-started, not-visible (linked, but not in this folder yet), running or ended
     (outcome, result). counted: the step's own answer once its run ended: done, held (reason) or open (not settled yet). */
  function linkedRuns(r, map, findRun) {
    var out = [];
    (map.phases || []).forEach(function (p, pi) {
      p.steps.forEach(function (s) {
        if (s.type !== 'run.process') return;
        var a = r.steps && r.steps[s.id], link = a && a.child, row = { phase: p.id, step: s.id, process: String(fieldsOf(r, s).process || ''), state: 'not-started', key: '', run: null, outcome: '', result: '', counted: '', why: '', reason: '' };
        var ap = applies(r, map, pi, s);
        if (ap.applies === false) { row.state = 'not-needed'; row.why = ap.why; out.push(row); return; }
        if (!link) { if (a && a.s === 'na') row.state = 'na'; out.push(row); return; }
        row.key = link.process + '/' + link.id;
        var cr = findRun ? findRun(row.key) : null;
        if (!cr || cr.process !== link.process || cr.id !== link.id) { row.state = 'not-visible'; out.push(row); return; }
        row.run = cr;
        if (!cr.ended) { row.state = 'running'; out.push(row); return; }
        row.state = 'ended'; row.outcome = outcomeText(cr);
        var res = cr.ended.outcome === 'Completed' && !cr._unrunnable ? resultOf(cr) : null;
        row.result = res && res.value ? String(res.value) : '';
        row.counted = a.s === 'done' ? 'done' : a.s === 'blocked' ? 'held' : 'open';
        if (row.counted === 'held') row.reason = String(a.reason || '');
        out.push(row);
      });
    });
    return out;
  }
  function heldWords(child, value, acc) { return String(child.title || child.process).slice(0, 50) + ' returned ' + (value || 'no result') + '; this step accepts ' + acc.join(' or '); }
  /* After a step that sets run details is checked or corrected, its values become the run's details, re-checking later
     steps tied to them, but never the step that set them. */
  function applySets(r, map, step, who, now, only) {
    var a = r.steps[step.id];
    if (!a || a.s !== 'done' || !a.values) return;
    evidenceFor(r, step).list.forEach(function (d) { if (d.detail && a.values[d.name] != null && (!only || only.indexOf(d.detail) >= 0)) setDetail(r, map, d.detail, a.values[d.name], who, now, step.id); });
  }
  /* A Jira transition the run's copy of the team workflow doesn't have. Without a workflow file, nothing is checked. */
  function jiraProblem(r, step, fields) {
    var f = fields || fieldsOf(r, step), keys = Object.keys(r.jira || {});
    if (step.type !== 'jira.issue' || String(f.action || '').toLowerCase() !== 'transition' || !keys.length) return null;
    var fp = PF.jira.fileProblem(r.jira);
    if (fp) return 'The team\'s jira/workflows.json couldn\'t be read when this run started (' + fp + '), so Jira transitions can\'t be checked in it. Fix the file, then start a new run.';
    var w = PF.jira.forType(r.jira, f.issueType);
    if (!w) return f.issueType ? 'The team\'s Jira workflows have no issue type "' + f.issueType + '". Use one of: ' + keys.join(', ') + '.' : 'Fill in the issue type (' + keys.join(', ') + ') so Flightdeck knows which workflow and required fields apply.';
    if (w.workflow.invalid) return 'The team\'s ' + w.type + ' workflow has errors (' + w.workflow.invalid + '), so this transition can\'t be checked until jira/workflows.json is fixed and a new run is started.';
    if (!f.status) return 'Fill in the status this step moves the issue to.';
    if (w.workflow.statuses.indexOf(f.status) < 0 || !PF.jira.into(w.workflow, f.status).length) return 'Jira\'s ' + w.type + ' workflow has no transition to "' + f.status + '". Statuses: ' + w.workflow.statuses.join(', ') + '.';
    return null;
  }
  function checkEvidence(r, step, fields, values, partial, map) {
    var e = evidenceFor(r, step, fields, map), chk = PF.types.checkRecord(e.type, e.fields, values, partial, e.extra);
    if (chk.error || !r || r.practice || !isSearchStep(step)) return chk;
    /* Round 4 (settled): a search's results carry the searchId they were entered for, and only results for the search as
       the run stands now count, whichever path brings them (typed, saved, reported, carried). */
    var v = values || {}, any = JS.SEARCH_FIELDS.some(function (k) { return k !== 'searchId' && own(v, k) && v[k] != null && String(v[k]).trim() !== ''; });
    if (!any) return chk;
    var st; try { st = searchState(r, map || mapOf(r), step); } catch (err) { st = { ok: false, why: 'This search can\'t be built.' }; }
    if (!st.ok) return { error: st.why, field: '' };
    var have = own(v, 'searchId') && v.searchId != null ? String(v.searchId) : '';
    if (!have) return { error: 'These results don\'t say which search they are for. Search again.', field: 'searchId' };
    if (have !== st.id) return { error: 'These results are for an earlier search (a run detail it used has changed). Search again.', field: 'searchId' };
    return chk;
  }
  /* run.json keeps the latest LOG_MAX log entries and HISTORY_MAX earlier answers per step, so it stays small to read and save.
     Older ones aren't dropped: they go to r._overflow, which the save appends to the run's history file (see repo.saveRun). */
  function archive(r, rec) { rec.id = rec.id || U.randomId(10); (r._overflow = r._overflow || []).push(rec); }
  function addLog(r, by, at, what) {
    r.log.push({ at: at, by: by, what: what });
    if (r.log.length > LOG_MAX) r.log.splice(0, r.log.length - LOG_MAX).forEach(function (l) { archive(r, { kind: 'log', at: l.at, by: l.by, what: l.what }); });
  }

  /* ---------- Conditions (2.1): whether a phase or step applies, from the run's own details on every read ---------- */
  var C = PF.conditions;
  /* One test's verdict: true, false or null (the detail is waiting for a person, or its stored value isn't valid). */
  function testOf(r, map, w) {
    var def = detailValueDef(map, w.name) || { kind: 'text', label: w.name }, v = own(r.details, w.name) ? r.details[w.name] : '';
    var open = openMigrations(r).some(function (m) { return m.path === 'details.' + w.name; });
    return C.evaluate(w, typeof v === 'string' ? v : '', def, open);
  }
  /* A list of tests combined (three-valued AND), with the first test that decided it. */
  function verdictOf(r, map, tests) {
    var vs = tests.map(function (w) { return testOf(r, map, w); }), v = C.combine(vs), at = -1;
    for (var i = 0; i < vs.length && at < 0; i++) if (vs[i] === v || (v === null && vs[i] !== true)) at = i;
    return { v: v, test: at >= 0 ? tests[at] : null };
  }
  function cap(s) { s = String(s); return s.charAt(0).toUpperCase() + s.slice(1); }
  /* Why a decided-false test is false ("only when ^risk is high (risk is low)") or why an unresolved one waits. */
  function whyOf(r, map, v, w) {
    if (!w) return '';
    var val = own(r.details, w.name) ? String(r.details[w.name] || '') : '';
    if (v === false) return 'only when ' + w.text + ' (' + w.name + ' is ' + (val || 'not set') + ')';
    var waiting = consumption(r, [w.name]);
    return (waiting || cap(w.name) + ' has a value that isn\'t valid ("' + val.slice(0, 60) + '").') + ' Set it in the run\'s details first.';
  }
  /* Whether a phase (no step) or a step applies in this run: { applies: true | false | null, why }. A phase is Not needed
     when its own conditions are false or every one of its steps is Not needed; a step when its phase's and its own are. */
  function applies(r, map, pi, step) {
    var p = map.phases[pi];
    if (!p) return { applies: true, why: '' };
    if (step) {
      if (!p.when && !step.when) return { applies: true, why: '' };
      var sv = verdictOf(r, map, (p.when || []).concat(step.when || []));
      return { applies: sv.v, why: sv.v === true ? '' : whyOf(r, map, sv.v, sv.test) };
    }
    var pv = p.when ? verdictOf(r, map, p.when) : { v: true, test: null };
    if (pv.v === false) return { applies: false, why: whyOf(r, map, false, pv.test) };
    if (p.steps.length && p.steps.every(function (s) { return !!(s.when || p.when) && applies(r, map, pi, s).applies === false; })) return { applies: false, why: 'none of its steps is needed in this run' };
    return { applies: pv.v, why: pv.v === true ? '' : whyOf(r, map, pv.v, pv.test) };
  }
  /* Why a step that applies can't be answered yet (its condition is unresolved), or ''. */
  function held(r, map, step) {
    var x = M.findStep(map, step && step.id);
    if (!x) return '';
    var a = applies(r, map, x.phaseIndex, x.step);
    return a.applies === null ? a.why : '';
  }
  /* Edit permission only: '' when the step's conditions are resolved and true, else why not. Asked by every write on a step. */
  function stepNeeded(r, map, id) {
    var x = M.findStep(map, id);
    if (!x) return '';
    var a = applies(r, map, x.phaseIndex, x.step);
    if (a.applies === false) return 'This step isn\'t needed in this run: ' + a.why + '.';
    return a.applies === null ? a.why : '';
  }
  /* Whether a linked run can be started for a step right now: '' or why not. Asked before the first write and again when the
     queued write runs. */
  function canStartChild(r, map, id) {
    var x = M.findStep(map, id);
    if (!x) return 'Unknown step.';
    if (isTest(r)) return 'A test run doesn\'t start linked runs: they would be real runs, counted with the others. Mark this step done differently or not needed for the test.';
    if (r.state !== 'running') return 'This run has ended.';
    if (r.paused) return 'The run is paused. Resume it to change steps.';
    var why = stepNeeded(r, map, id);
    if (why) return why;
    return phaseOpen(r, map, x.phaseIndex) ? '' : 'That phase isn\'t open.';
  }
  /* Whether a phase's or step's conditions test this run detail. */
  function condUses(phase, step, field) { return C.names(phase, step).indexOf(field) >= 0; }

  /* ---------- Reading state ---------- */
  function answered(r, s) {
    var a = r.steps[s.id];
    if (!a) return false;
    /* A step whose linked child run was for other details isn't answered, however it's marked. */
    if (a.s === 'done' && s.type === 'run.process' && a.child && !childCurrent(r, s, a)) return false;
    /* A loop (3.0) whose approval the folder no longer matches (PF.loop.markStale, read-only) isn't answered either. */
    if (a.s === 'done' && s.type === 'for.each' && r._loopStale && Object.prototype.hasOwnProperty.call(r._loopStale, s.id)) return false;
    /* Nor one an item's open or disputed to-do holds, or that was approved before work in its scope (4.0, PF.todos.markHolds). */
    if (a.s === 'done' && s.type === 'for.each' && loopHeld(r, s.id)) return false;
    return a.s === 'done' || (a.s === 'na' && !s.must);
  }
  /* Living runs (4.0, docs/design.md section 45): what holds approval, read-only (r._todos, PF.todos.markHolds, never saved).
     A living run whose to-dos haven't been read is held whole; an ended run holds nothing. */
  function todoHolds(r) {
    /* Practice's stand-in (r.practice) never has to-dos. */
    if (!r || r.practice || r.memo || r.ended) return null;
    if (r._todos) return r._todos;
    if (!r.living) return null;
    var none = function () { return Object.create(null); };
    return { all: ['This run\'s to-dos haven\'t been read, so approval waits until they are.'], phases: none(), loops: none(), stale: { gate: none(), loop: none() }, scope: { gate: none(), loop: none() }, open: 0 };
  }
  /* Why a phase's gate is held by to-dos, or null: its own work, and an item's open or disputed work in any of its loops, so
     neither passing nor waiving the phase (an optional loop's included) gets past work that isn't resolved. */
  /* A loop's run or version that couldn't be read holds the phase too (round 8, ZB: r._loopUnread, set by the reader on every
     read, never saved), with or without to-dos: its approval stays as recorded, and the gate waits until they read again.
     Practice's stand-in has no loops read, so it is never asked. */
  function phaseHeld(r, map, pi) {
    var H = todoHolds(r), p = map.phases[pi], U = r && !r.practice && !r.ended ? r._loopUnread : null;
    if ((!H && !U) || !p) return null;
    var why = H ? H.all.concat(own(H.phases, p.id) ? H.phases[p.id] : []) : [];
    p.steps.forEach(function (s) {
      if (s.type !== 'for.each') return;
      if (H && own(H.loops, s.id)) why = why.concat(H.loops[s.id]);
      if (U && own(U, s.id)) why = why.concat(U[s.id]);
    });
    return why.length ? why : null;
  }
  function loopHeld(r, sid) {
    var H = todoHolds(r);
    if (!H) return null;
    var why = H.all.concat(own(H.loops, sid) ? H.loops[sid] : [], own(H.stale.loop, sid) ? H.stale.loop[sid] : []);
    return why.length ? why : null;
  }
  /* r.memo (practice's stand-in only, docs/design.md section 34): a run that never changes while it's read keeps each phase's
     info and gate status, so a long checklist isn't walked again for every earlier gate. A real run has no memo. */
  function phaseInfo(r, map, pi) {
    if (r.memo) { var mk = 'i' + pi; return own(r.memo, mk) ? r.memo[mk] : (r.memo[mk] = phaseInfoNow(r, map, pi)); }
    return phaseInfoNow(r, map, pi);
  }
  function phaseInfoNow(r, map, pi) {
    var p = map.phases[pi], cond = !!p.when || p.steps.some(function (s) { return !!s.when; });
    var info = { total: cond ? 0 : p.steps.length, done: 0, left: 0, mustLeft: 0, blocked: [], recheck: 0 };
    /* Conditions (2.1): a Not needed step isn't counted at all; a held one (unresolved) counts as left and must-do left,
       whatever its answer, so a passed or waived gate on its phase needs review. */
    if (cond) { info.held = []; info.notNeeded = []; info.skipped = applies(r, map, pi).applies === false; }
    p.steps.forEach(function (s) {
      var ap = cond ? applies(r, map, pi, s).applies : true;
      if (ap === false) { info.notNeeded.push(s); return; }
      if (cond) info.total++;
      var a = r.steps[s.id];
      if (ap === null) { info.held.push(s); info.left++; info.mustLeft++; }
      else if (answered(r, s)) info.done++;
      else { info.left++; if (s.must) info.mustLeft++; }
      if (a && a.s === 'blocked') info.blocked.push(s);
      if (a && a.s === 'recheck') info.recheck++;
    });
    return info;
  }
  /* What a gate approves right now: the run details it depends on. */
  function gateInputs(r, map, gate) {
    var out = {};
    gate.binds.forEach(function (f) { out[f] = r.details[f] || ''; });
    return out;
  }
  function sameInputs(a, b) {
    var ka = Object.keys(a || {}), kb = Object.keys(b || {});
    if (ka.length !== kb.length) return false;
    return ka.every(function (k) { return (a[k] || '') === (b[k] || ''); });
  }
  function gateOk(st) { return st === 'passed' || st === 'waived' || st === 'skipped'; }

  /* passed | waived | failed | review | ready | open | locked, and skipped (2.1): the phase isn't needed in this run. */
  function gateStatus(r, map, pi) {
    if (r.memo) { var mk = 'g' + pi; return own(r.memo, mk) ? r.memo[mk] : (r.memo[mk] = gateStatusNow(r, map, pi)); }
    return gateStatusNow(r, map, pi);
  }
  function gateStatusNow(r, map, pi) {
    /* An earlier gate that isn't through locks this phase whether or not it's needed: skipping never opens the way past it. */
    if (pi > 0 && !gateOk(gateStatus(r, map, pi - 1))) return 'locked';
    /* A to-do on a phase that isn't needed still holds it until the work is resolved (4.0). */
    var held = phaseHeld(r, map, pi);
    if (map.phases[pi] && !held && phaseSkipped(r, map, pi)) return 'skipped';
    var g = map.phases[pi].gate, rec = r.gates[g.id], info = phaseInfo(r, map, pi), H = todoHolds(r);
    if (rec && rec.s === 'failed') return 'failed';
    if (rec && rec.s === 'review') return 'review';
    if (rec && (rec.s === 'passed' || rec.s === 'waived')) {
      var stillValid = sameInputs(rec.approved, gateInputs(r, map, g)) && !info.blocked.length &&
        (rec.s === 'passed' ? info.left === 0 : info.mustLeft === 0) && !held && !(H && own(H.stale.gate, g.id));
      return stillValid ? rec.s : 'review';
    }
    if (info.left === 0 && !info.blocked.length && !held) return 'ready';
    return 'open';
  }
  function phaseOpen(r, map, pi) {
    if (r.state !== 'running') return false;
    if (pi > 0 && !gateOk(gateStatus(r, map, pi - 1))) return false;
    var st = gateStatus(r, map, pi);
    return st !== 'passed' && st !== 'waived' && st !== 'skipped';
  }
  /* A phase that isn't needed in this run (2.1); never one without conditions. */
  function phaseSkipped(r, map, pi) {
    var p = map.phases[pi];
    if (!p.when && !p.steps.some(function (s) { return !!s.when; })) return false;
    return applies(r, map, pi).applies === false;
  }
  function blockedSteps(r, map) {
    var out = [];
    M.steps(map).forEach(function (x) { var a = r.steps[x.step.id]; if (a && a.s === 'blocked' && applies(r, map, x.phaseIndex, x.step).applies !== false) out.push(x); });
    return out;
  }
  function canPass(r, map, pi) { var st = gateStatus(r, map, pi); return r.state === 'running' && !phaseHeld(r, map, pi) && (st === 'ready' || (st === 'review' && phaseInfo(r, map, pi).left === 0 && !phaseInfo(r, map, pi).blocked.length)); }
  function canWaive(r, map, pi) {
    var st = gateStatus(r, map, pi);
    var info = phaseInfo(r, map, pi);
    return r.state === 'running' && st !== 'locked' && st !== 'passed' && st !== 'waived' && st !== 'skipped' && info.mustLeft === 0 && !info.blocked.length && !phaseHeld(r, map, pi);
  }
  function allGatesOk(r, map) { for (var i = 0; i < map.phases.length; i++) if (!gateOk(gateStatus(r, map, i))) return false; return true; }

  /* The one sentence that says where the run is. */
  /* opts.shown(step), for screens (2.3.1): a step's text as shown there; without it, the text as the file and other apps read it. */
  function headline(r, map, opts) {
    if (r.paused && !r.ended) return { s: 'paused', text: 'Paused: ' + r.paused.reason, sub: 'Paused since ' + U.hm(r.paused.at) + '. Resume to continue.' };
    if (r.ended) return { s: r.ended.outcome === 'Completed' ? 'complete' : 'stopped', text: 'Ended: ' + outcomeText(r), sub: 'by ' + r.ended.byName };
    var blocked = blockedSteps(r, map);
    if (blocked.length) { var b = blocked[0], a = r.steps[b.step.id]; return { s: 'stopped', text: 'Stopped: ' + (opts && opts.shown ? opts.shown(b.step) : b.step.text), sub: 'Blocked (' + a.reason + '). Resolve it before anyone moves on.', step: b.step.id }; }
    for (var pi = 0; pi < map.phases.length; pi++) {
      var st = gateStatus(r, map, pi), g = map.phases[pi].gate, info = phaseInfo(r, map, pi);
      if (gateOk(st)) continue;
      if (st === 'failed') return { s: 'stopped', text: 'Gate failed: ' + g.title, sub: 'Reopen it once the problem is fixed, or end the run.', gate: g.id };
      if (st === 'review') return { s: 'working', text: 'Needs review: ' + g.title, sub: 'Something it approved has changed. Check again, then pass it.', gate: g.id };
      var tw = phaseHeld(r, map, pi);
      if (tw && st !== 'review' && info.left === 0) return { s: 'working', text: map.phases[pi].title + ': waiting on to-dos', sub: tw[0] + (tw.length > 1 ? ' (and ' + (tw.length - 1) + ' more)' : ''), phase: pi };
      if (st === 'ready') return { s: 'ready', text: 'Ready: ' + g.title, sub: g.implicit ? 'Every step is answered. Confirm ' + (solo(r) ? 'it' : 'together') + ', then move on.' : 'Every step is answered. ' + (g.approves ? 'It approves ' + fill(g.approves, r.details, map.meta.context) + '.' : 'Confirm it to move on.'), gate: g.id };
      return { s: 'working', text: map.phases[pi].title + ': ' + info.left + ' step' + (info.left === 1 ? '' : 's') + ' to go', sub: (info.mustLeft ? info.mustLeft + ' must-do. ' : '') + 'Then ' + (g.implicit ? (solo(r) ? 'confirm the phase.' : 'confirm together.') : 'the "' + g.title + '" gate.'), phase: pi };
    }
    return { s: 'complete', text: 'Every gate passed', sub: 'End the run as Completed when you\'re done.' };
  }

  /* A run is solo when nobody but the recorder is assigned to it: a developer or product owner working through a checklist alone. */
  function solo(r) {
    var who = Object.create(null); if (r.recorder.person) who[r.recorder.person] = 1;
    Object.keys(r.roles).forEach(function (k) { if (r.roles[k]) who[r.roles[k]] = 1; });
    return Object.keys(who).length <= 1;
  }
  /* Who took part in a run, each once: its recorder, whoever holds a role, and whoever answered a step or decided a gate. */
  function involved(r) {
    var seen = Object.create(null), out = [];
    var add = function (p) { if (p && !seen[p]) { seen[p] = 1; out.push(p); } };
    add(r.recorder.person);
    Object.keys(r.roles).forEach(function (k) { add(r.roles[k]); });
    Object.keys(r.steps).forEach(function (k) { add(r.steps[k].by); });
    Object.keys(r.gates).forEach(function (k) { add(r.gates[k].by); });
    return out;
  }
  /* A box's text with the run's details in place. names (2.7): the run details of the checklist being shown; a ^word that isn't
     one of them (grep ^ERROR) stays as written. Without names, every ^word is a detail, as before 2.7. */
  function fill(text, details, names) { return String(text || '').replace(/\^([\w-]+)/g, function (all, f) { return names && names.indexOf(f) < 0 ? all : (own(details, f) && details[f]) || ('(' + f + ' not set)'); }); }

  /* ---------- Jira searches (2.16, design section 5) ----------
     Flightdeck never calls Jira. A search step's results are tied to the exact search they answer by its searchId: the
     address copied at start (searchSites), the JQL with its run details filled in, each detail's generation (searchGen)
     and the step's recovery generation (searchRec). Every write that changes what a search would find writes new
     generations and moves its results to history; the reader reopens a done search whose record no longer counts. */
  var JS = PF.jsearch, SEARCH_PREFIX = 'Reopened when read: ', REOPEN_GATE = 'A search was reopened when read', SITES_MAX = 20, GEN_MAX = 40, REC_MAX = 200;
  function isSearchStep(step) { return !!step && step.type === PF.types.SEARCH; }
  function searchSteps(map) { return M.steps(map).filter(function (x) { return isSearchStep(x.step); }); }
  function searchUses(map, step) { return JS.uses(step.fields, map.meta.context); }
  function searchIn(o) { return !!o && typeof o.snapshot === 'string' && o.snapshot.indexOf('{' + PF.types.SEARCH + '}') >= 0; }
  function hasSearch(r) { return own(r, 'searchGen') || own(r, 'searchRec') || own(r, 'searchSites'); }
  /* searchSites, searchGen and searchRec sit right after jira in the run's key order. */
  function afterJira(r, add) {
    var out = {}, put = false;
    Object.keys(r).forEach(function (k) {
      if (k === 'searchSites' || k === 'searchGen' || k === 'searchRec') return;
      out[k] = r[k];
      if (k === 'jira') { put = true; Object.keys(add).forEach(function (a) { out[a] = add[a]; }); }
    });
    if (!put) Object.keys(add).forEach(function (a) { out[a] = add[a]; });
    Object.keys(r).forEach(function (k) { delete r[k]; }); Object.keys(out).forEach(function (k) { r[k] = out[k]; });
    return r;
  }
  function siteOf(teamValues, name) {
    var tl = teamValues ? PF.teamValues.lookup(teamValues, name) : {};
    if (!own(tl, 'value')) return { missing: true };
    var b = JS.checkBase(tl.value);
    return b.ok ? { base: b.base } : { invalid: String(b.why || 'isn\'t a Jira address').slice(0, 200) };
  }
  /* At start: the addresses (team values, read once), a generation for every context detail and every search step. */
  function startSearch(r, map, o) {
    var ss = searchSteps(map);
    if (!ss.length) return r;
    var sites = {}, gen = {}, rec = {};
    ss.forEach(function (x) { var n = JS.siteName(x.step.fields); if (n && !own(sites, n)) sites[n] = siteOf(o.teamValues, n); });
    map.meta.context.forEach(function (d) { gen[d] = JS.token(null); });
    ss.forEach(function (x) { rec[x.step.id] = JS.token(null); });
    addFeature(r, 'jira-search');
    return afterJira(r, { searchSites: sites, searchGen: gen, searchRec: rec });
  }
  /* The search as the run stands: { ok, id, jql, filter, base, link, rule } or { ok: false, why, waiting, damaged }. */
  function searchState(r, map, step) {
    var f = step.fields, rule = JS.parseResults(f.results), n = JS.siteName(f), e = n && r.searchSites && own(r.searchSites, n) ? r.searchSites[n] : null;
    var base = e && typeof e.base === 'string' ? e.base : '', out = { rule: rule, base: base, site: n, siteEntry: e };
    var q = f.query != null && String(f.query).trim(), filter = !q && f.filter != null && String(f.filter).trim() ? String(f.filter).trim() : '';
    var sub = null;
    /* A consumed detail whose typed value isn't valid (a pattern it breaks, a value kept as written) builds no search. */
    var badD = searchUses(map, step).filter(function (d) { var dd = detailValueDef(map, d), v = r.details && r.details[d]; return dd && v && !V.valid(dd, v); })[0];
    if (badD) return Object.assign(out, { ok: false, invalid: true, why: 'The run detail ' + badD + ' isn\'t a valid value (' + String(V.invalidWhy(detailValueDef(map, badD), r.details[badD])).replace(/\.$/, '') + '), so this search can\'t be built.' });
    if (!filter) {
      sub = JS.substitute(String(f.query || ''), r.details, map.meta.context);
      if (!sub.ok) return Object.assign(out, { ok: false, waiting: !!(sub.missing && sub.missing.length), why: sub.why });
      var c = JS.contained(sub.template, sub);
      if (!c.ok) return Object.assign(out, { ok: false, why: 'This search can\'t be built safely (' + c.why + ').' });
    }
    var sets = M.setNames(f.sets).filter(function (d) { return searchUses(map, step).indexOf(d) >= 0; });
    if (sets.length) return Object.assign(out, { ok: false, why: 'This step ' + JS.setsWhy(sets) });
    var idn = JS.identity(base, f, sub || {}, r.searchGen || {}, r.searchRec ? r.searchRec[step.id] : null);
    if (!idn) return Object.assign(out, { ok: false, damaged: true, why: 'This search\'s record of a run detail or of its recovery is damaged, so it has no current search. Refresh the search, then search again.' });
    var link = base ? JS.buildLink(base, filter ? { filter: filter } : { jql: sub.jql }) : null;
    return Object.assign(out, { ok: true, id: JS.fingerprint(idn), jql: sub ? sub.jql : '', filter: filter, link: link && link.ok ? link.href : '', linkWhy: link && !link.ok ? link.why : '', used: sub ? sub.used : {} });
  }
  function list(s) { return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  /* Why the search can't be answered now, or ''. */
  /* What a step reopened when read says (section 5.9 R14-3, R14-7): its reason, then what to do next, the same on the run
     screen and in Folder health. A completed run's step is answered again with Done; it has no Refresh search. */
  function reopenNotice(r, a) {
    var why = String(a && a.reason || 'Reopened when read').replace(/\.$/, '') + '.';
    if (a && a.reopened === 'stuck') return why + ' Start a new run of this checklist; this run stays as recorded.';
    if (r && r.state === 'completed') return why + ' The run stays Completed; answer this step again with Done. Every other step stays closed.';
    return why + ' Refresh the search, search again, then choose Done.';
  }
  function searchProblem(r, map, step) { var s = searchState(r, map, step); return s.ok ? '' : s.why; }
  function searchId(r, map, step) { var s = searchState(r, map, step); return s.ok ? s.id : null; }
  /* The record-time check (section 5.7): the step's complete evidence, checked as Done checks it, with the search fields in
     their canonical form for the current search, meeting the rule. { values } or { error, field }. o.partial: recording on an
     open or blocked step (shape and searchId only); o.practice: no identity. */
  function searchCheck(r, map, step, values, now, o) {
    o = o || {};
    var st = o.practice ? { ok: true, rule: JS.parseResults(step.fields.results), id: null } : searchState(r, map, step);
    if (!st.ok) return { error: st.why, field: '' };
    if (!st.rule.ok) return { error: st.rule.why, field: '' };
    var all = checkEvidence(r, step, null, values || {}, !!o.partial, map);
    if (all.error) return all;
    var e = evidenceFor(r, step, null, map), names = e.list.map(function (d) { return d.name; });
    var extra = Object.keys(values || {}).filter(function (k) { return names.indexOf(k) < 0 && values[k] != null && String(values[k]) !== ''; });
    if (extra.length) return { error: '"' + extra[0] + '" isn\'t something this step records.', field: extra[0] };
    if (o.partial && !(values && values.count != null && String(values.count).trim())) {
      if (!o.practice && values && values.searchId != null && String(values.searchId) !== '' && String(values.searchId) !== st.id) return { error: 'These results are for an earlier search (a run detail it used has changed). Search again.', field: 'searchId' };
      return { values: all.values, meets: false };
    }
    var ms = typeof now === 'number' ? now : Date.parse(now);
    /* Recording on an open or blocked step checks the shape only: failing results may be recorded (section 5.2). */
    var sc = JS.checkEvidence(o.partial ? { ok: true, op: 'any', n: null, text: 'any' } : st.rule, values, st.id, isNaN(ms) ? Date.now() : ms, { practice: !!o.practice });
    if (sc.error) return sc;
    if (o.partial) sc.meets = JS.meets(st.rule, +sc.values.count);
    var out = Object.assign({}, all.values);
    JS.SEARCH_FIELDS.forEach(function (k) { delete out[k]; if (own(sc.values, k)) out[k] = sc.values[k]; });
    return { values: out, meets: sc.meets, why: sc.why };
  }
  /* Results stop counting: the answer goes to history, done, N/A and blocked go to re-check, an open step stays open (its
     values cleared), and gates that approved the phase go to review. */
  function searchStale(r, map, x, reason, who, now) {
    var a = r.steps[x.step.id];
    if (!a) return false;
    if (a.s === 'done' || a.s === 'na' || a.s === 'blocked') answer(r, x.step.id, { s: 'recheck', reason: String(reason).slice(0, 120), by: who, at: now });
    else if (a.values) {
      var h = (a.history || []).slice(); h.push({ s: a.s, by: a.by, at: a.at, reason: a.reason, values: a.values });
      if (h.length > HISTORY_MAX) h.splice(0, h.length - HISTORY_MAX).forEach(function (o) { archive(r, Object.assign({ kind: 'answer', step: x.step.id }, o)); });
      a.history = h; delete a.values;
    }
    else return false;
    var g = r.gates[x.phase.gate.id];
    if (g && (g.s === 'passed' || g.s === 'waived')) r.gates[x.phase.gate.id] = { s: 'review', was: g.s, by: g.by, at: g.at, reason: String(reason).slice(0, 120), approved: g.approved };
    return true;
  }
  /* A detail was written: a new generation, and every search that uses it loses its results (section 5.3). */
  function searchDetailWritten(r, map, field, who, now, preview) {
    if (!hasSearch(r)) return;
    if (!preview) {
      r.searchGen = r.searchGen && typeof r.searchGen === 'object' && !Array.isArray(r.searchGen) ? r.searchGen : {};
      r.searchGen[field] = JS.token(r.searchGen[field]);
    }
    searchSteps(map).forEach(function (x) { if (searchUses(map, x.step).indexOf(field) >= 0) searchStale(r, map, x, field + ' changed', who, now); });
  }
  function genDamaged(r, map, step) {
    var used = searchUses(map, step), g = r.searchGen, out = [];
    used.forEach(function (d) { if (!(g && own(g, d) && JS.genOk(g[d]))) out.push(d); });
    return { details: out, rec: !(r.searchRec && own(r.searchRec, step.id) && JS.genOk(r.searchRec[step.id])) };
  }
  /* Refresh search (section 5.6): fresh generations for what's damaged, and the affected searches' results to history. */
  function refreshSearch(r, map, id, who, now) {
    var x = M.findStep(map, id);
    if (!x || !isSearchStep(x.step)) throw new Error('That isn\'t a Jira search step.');
    if (r.state !== 'running') throw new Error('This run has ended.');
    notPaused(r);
    var dmg = genDamaged(r, map, x.step);
    if (!dmg.details.length && !dmg.rec) return 0;
    r.searchGen = r.searchGen && typeof r.searchGen === 'object' && !Array.isArray(r.searchGen) ? r.searchGen : {};
    r.searchRec = r.searchRec && typeof r.searchRec === 'object' && !Array.isArray(r.searchRec) ? r.searchRec : {};
    dmg.details.forEach(function (d) { r.searchGen[d] = JS.token(null); });
    if (dmg.rec) r.searchRec[x.step.id] = JS.token(null);
    var n = 0;
    searchSteps(map).forEach(function (y) { if (y.step.id === x.step.id || searchUses(map, y.step).some(function (d) { return dmg.details.indexOf(d) >= 0; })) { if (searchStale(r, map, y, 'The search was refreshed', who, now)) n++; } });
    addLog(r, who, now, 'Refreshed the search "' + x.step.text + '"');
    return n;
  }
  /* Recovery (section 5.5): both maps from scratch, every search step a fresh recovery generation, every consumed detail a
     fresh one, every search's results to history. */
  function searchRecover(cur, map, who, now) {
    var ss = searchSteps(map);
    if (!ss.length) return;
    var gen = {}, rec = {}, old = cur.searchGen && typeof cur.searchGen === 'object' && !Array.isArray(cur.searchGen) ? cur.searchGen : {}, used = {};
    ss.forEach(function (x) { searchUses(map, x.step).forEach(function (d) { used[d] = 1; }); });
    map.meta.context.forEach(function (d) { gen[d] = used[d] ? JS.token(JS.genOk(old[d]) ? old[d] : null) : (JS.genOk(old[d]) ? old[d] : JS.token(null)); });
    ss.forEach(function (x) { rec[x.step.id] = JS.token(cur.searchRec && JS.genOk(cur.searchRec[x.step.id]) ? cur.searchRec[x.step.id] : null); });
    afterJira(cur, { searchSites: cleanSites(cur.searchSites).sites, searchGen: gen, searchRec: rec });
    /* A completed copy keeps Completed: its done searches take the read-reopened path (history and outcome kept), so Done
       answers them again (R14-4); a running one sends them to re-check. */
    var n = 0; ss.forEach(function (x) {
      if (cur.state !== 'completed') { if (searchStale(cur, map, x, 'Recovered a copy: Jira searches need fresh results', who, now)) n++; return; }
      var a = cur.steps[x.step.id];
      if (!a || a.s !== 'done' || applies(cur, map, x.phaseIndex, x.step).applies === false) return;
      var st = cur.state;
      answer(cur, x.step.id, { s: 'open', reason: (SEARCH_PREFIX + 'a copy was recovered, so its results are for an earlier search').slice(0, 120) }, true);
      delete cur.steps[x.step.id].values;
      cur.state = st;
      cur.steps[x.step.id].reopened = searchState(cur, map, x.step).ok ? true : 'stuck';
      if (cur.steps[x.step.id].reopened === 'stuck') cur.steps[x.step.id].reason = (SEARCH_PREFIX + 'this run\'s record is damaged and can\'t be repaired here; start a new run').slice(0, 120);
      var g = cur.gates[x.phase.gate.id];
      if (g && (g.s === 'passed' || g.s === 'waived')) cur.gates[x.phase.gate.id] = { s: 'review', was: g.s, by: g.by, at: g.at, reason: REOPEN_GATE, approved: g.approved };
      n++;
    });
    if (n) addLog(cur, who, now, 'Recovered a copy: Jira searches need fresh results.');
  }
  /* The reader's containers (section 5.6): fresh plain objects with only valid entries for known names, and what was damaged. */
  function cleanSites(o) {
    var sites = {}, bad = [];
    if (o == null) return { sites: sites, bad: o === undefined ? [] : ['searchSites container'] };
    if (typeof o !== 'object' || Array.isArray(o)) return { sites: sites, bad: ['searchSites container'] };
    Object.keys(o).slice(0, SITES_MAX).forEach(function (k) {
      var v = o[k], ok = /^[a-z0-9][a-z0-9-]{0,39}$/.test(k) && !(k in Object.prototype) && v && typeof v === 'object' && !Array.isArray(v);
      var ks = ok ? Object.keys(v).join(' ') : '';
      if (ok && ks === 'base' && typeof v.base === 'string' && v.base.length <= 120 && JS.checkBase(v.base).ok && JS.checkBase(v.base).base === v.base) sites[k] = { base: v.base };
      else if (ok && ks === 'missing' && v.missing === true) sites[k] = { missing: true };
      else if (ok && ks === 'invalid' && typeof v.invalid === 'string' && v.invalid.length <= 200) sites[k] = { invalid: v.invalid };
      else bad.push('searchSites.' + String(k).slice(0, 40) + ' dropped');
    });
    if (Object.keys(o).length > SITES_MAX) bad.push('searchSites cut to ' + SITES_MAX + ' entries');
    return { sites: sites, bad: bad };
  }
  function cleanGens(o, names, what, most) {
    var out = {}, bad = [];
    if (o === undefined) return { gens: out, bad: [what + ' missing'] };
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { gens: out, bad: [what + ' container'] };
    Object.keys(o).forEach(function (k) {
      if (names.indexOf(k) < 0 || k in Object.prototype) { bad.push(what + '.' + String(k).slice(0, 40) + ' dropped'); return; }
      if (JS.genOk(o[k])) out[k] = o[k]; else bad.push(what + '.' + k + ' damaged');
    });
    names.forEach(function (n) { if (!own(o, n)) bad.push(what + '.' + n + ' damaged'); });
    if (Object.keys(out).length > most) bad.push(what + ' too many entries');
    return { gens: out, bad: bad };
  }
  /* Whether a stored done search still counts as read (section 5.7): '' or the reason it doesn't. */
  function searchStands(r, map, step, a) {
    var st = searchState(r, map, step);
    if (!st.ok) return st.damaged ? 'refresh the search: its record is damaged' : st.waiting ? 'it waits for a run detail' : st.why;
    var v = a.values || {};
    if (v.searchId !== st.id) return 'refresh the search: the results are for an earlier search';
    var chk = searchCheck(r, map, step, v, a.at || r.savedAt || new Date().toISOString(), {});
    if (chk.error) return 'its results can\'t check this search';
    if (!chk.meets) return 'its results don\'t meet the rule';
    var same = JS.SEARCH_FIELDS.every(function (k) { return (v[k] == null ? '' : String(v[k])) === (chk.values[k] == null ? '' : String(chk.values[k])); });
    return same ? '' : 'its results aren\'t in the form Done records';
  }
  /* The end of the reader (sections 5.7, 5.9): a done search whose record doesn't count is reopened through answer(); an open
     one the reader reopened before is marked again; a completed run's damaged generations are rebuilt (R14-7). */
  function reopenAtRead(r, o) {
    if (!r || r._unrunnable || !r.snapshot) return r;
    var map; try { map = mapOf(r); } catch (e) { return r; }
    var ss = searchSteps(map);
    Object.keys(r.steps || {}).forEach(function (k) { if (r.steps[k] && own(r.steps[k], 'reopened')) delete r.steps[k].reopened; });
    if (!ss.length) return r;
    var rebuilt = [];
    if (r.state === 'completed') {
      var gBad = map.meta.context.some(function (d) { return ss.some(function (x) { return searchUses(map, x.step).indexOf(d) >= 0; }) && !(r.searchGen && JS.genOk(r.searchGen[d])); });
      var rBad = ss.some(function (x) { return !(r.searchRec && JS.genOk(r.searchRec[x.step.id])); });
      if (gBad || rBad) {
        var gen = Object.assign({}, r.searchGen || {}), rec = {}, was = { searchGen: JSON.stringify(r.searchGen), searchRec: JSON.stringify(r.searchRec) };
        /* Derived from the run as read (its frozen definition included), never drawn at random: rereading the same bytes
           (a refresh) repairs them the same way, so results typed for the repaired search still count; changed bytes, or a
           save that writes the repair, give the next one. Each still moves on from what was there, so no earlier result
           matches. */
        var seed = PF.sha256.create().update(JSON.stringify(o === undefined ? null : o)).digest();
        var next = function (prev, k) { return JS.tokenFrom(JS.genOk(prev) ? prev : null, seed + '|' + k); };
        ss.forEach(function (x) { searchUses(map, x.step).forEach(function (d) { gen[d] = next(gen[d], 'gen:' + d); }); rec[x.step.id] = next(r.searchRec && r.searchRec[x.step.id], 'rec:' + x.step.id); });
        r.searchGen = gen; r.searchRec = rec;
        /* Both maps move on (so no earlier result matches), so each one that changed is named, damaged or not. */
        ['searchGen', 'searchRec'].forEach(function (k) { if (JSON.stringify(r[k]) !== was[k]) rebuilt.push(k); });
      }
    }
    var reopened = [];
    ss.forEach(function (x) {
      var a = r.steps[x.step.id];
      if (!a) return;
      /* A step this run doesn't need (only when) counts for nothing, so its record is left as it is. */
      if (applies(r, map, x.phaseIndex, x.step).applies === false) return;
      /* A completed run's details can't change, so a search it can't build (any reason) can't be answered again here. */
      var stuck = function () { return r.state === 'completed' && !searchState(r, map, x.step).ok; };
      if (a.s === 'done') {
        var why = searchStands(r, map, x.step, a);
        if (!why) return;
        var s = r.state;
        answer(r, x.step.id, { s: 'open', reason: (SEARCH_PREFIX + why).slice(0, 120) }, true);
        delete r.steps[x.step.id].values;
        r.steps[x.step.id].reopened = stuck() ? 'stuck' : true;
        if (r.steps[x.step.id].reopened === 'stuck') r.steps[x.step.id].reason = (SEARCH_PREFIX + 'this run\'s record is damaged and can\'t be repaired here; start a new run').slice(0, 120);
        r.state = s;
        reopened.push({ id: x.step.id, why: why });
        var g = r.gates[x.phase.gate.id];
        if (g && (g.s === 'passed' || g.s === 'waived')) r.gates[x.phase.gate.id] = { s: 'review', was: g.s, by: g.by, at: g.at, reason: REOPEN_GATE, approved: g.approved };
      } else if (a.s === 'open' && typeof a.reason === 'string' && a.reason.indexOf(SEARCH_PREFIX) === 0) {
        var h = (a.history || [])[(a.history || []).length - 1];
        if (h && h.s === 'done' && searchStands(r, map, x.step, h)) r.steps[x.step.id].reopened = stuck() ? 'stuck' : true;
      }
    });
    if (reopened.length || rebuilt.length) { Object.defineProperty(r, '_searchRepairs', { value: { reopened: reopened, rebuilt: rebuilt }, enumerable: false, configurable: true, writable: true }); }
    return r;
  }
  /* R14-4: a completed run's step the reader reopened, on a search step by the frozen definition, takes Done again. */
  function rereadable(r, id) {
    if (!r || r.state !== 'completed' || r._unrunnable) return false;
    var a = r.steps && r.steps[id];
    if (!a || a.s !== 'open' || a.reopened !== true) return false;
    var map; try { map = mapOf(r); } catch (e) { return false; }
    var x = M.findStep(map, id);
    return !!x && isSearchStep(x.step);
  }
  /* R14-2: the browser copy's own overflow first, then the records its reading moved out, each once by id. */
  function mergeOverflow(older, newer) {
    var out = [], seen = Object.create(null);
    [older, newer].forEach(function (l) { (Array.isArray(l) ? l : []).forEach(function (x) { if (!x || typeof x !== 'object') return; var k = typeof x.id === 'string' ? x.id : JSON.stringify(x); if (seen[k]) return; seen[k] = 1; out.push(x); }); });
    return out;
  }

  /* ---------- Changing state (the recorder's window only) ---------- */
  /* Why a step can't be answered now (how: 'done', 'na' or 'open'), or ''. The general refusals only: child runs, evidence
     and Jira are checked by done() itself. Every answer goes through it; practice (docs/design.md, Practice) asks it too. */
  function answerable(r, map, id, how) {
    var x = M.findStep(map, id);
    if (!x) return 'Unknown step.';
    var nw = stepNeeded(r, map, id);
    if (nw) return nw;
    /* R14-4: in a completed run, only Done on a search step the reader reopened. */
    if (r.state === 'completed' && rereadable(r, id)) return how === 'reread' ? '' : 'This run has ended. Only Done can answer a step reopened when read.';
    if (how === 'reread') return 'That phase isn\'t open.';
    if (!phaseOpen(r, map, x.phaseIndex)) return 'That phase isn\'t open.';
    if (r.paused) return 'The run is paused. Resume it to change steps.';
    if (how === 'na' && x.step.must) return 'Must-do steps can\'t be N/A.';
    return '';
  }
  function guardStep(r, map, id, how) {
    var why = answerable(r, map, id, how || 'done');
    if (why) throw new Error(why);
    return M.findStep(map, id);
  }
  /* Every new answer keeps the earlier ones (who, when, how), so nothing done during a run is erased. */
  var HISTORY_MAX = 10;
  /* Every deviation a step ever had in this run (blocked, re-checked, N/A, done differently), kept even after older answers are
     archived, so "was this run clean?" never depends on how much history run.json still holds. */
  function mark(r, id, kind) { var m = (r.marks = r.marks || {}), k = Object.prototype.hasOwnProperty.call(m, id) ? m[id] : (m[id] = []); if (k.indexOf(kind) < 0) k.push(kind); }
  function answer(r, id, rec, exact) {
    if (rec.s === 'blocked' || rec.s === 'recheck' || rec.s === 'na') mark(r, id, rec.s);
    var prev = r.steps[id] || {}, history = (prev.history || []).slice();
    /* A run/3 skill step's earlier answer keeps the registration it observed (skill), so a re-check never loses it. */
    if (prev.s && prev.s !== 'open' && prev.loop) history.push({ s: prev.s, by: prev.by, at: prev.at, reason: prev.reason, differently: prev.differently, values: prev.values, loop: prev.loop });
    else if (prev.s && prev.s !== 'open') history.push(prev.skill ? { s: prev.s, by: prev.by, at: prev.at, reason: prev.reason, differently: prev.differently, values: prev.values, skill: prev.skill } : { s: prev.s, by: prev.by, at: prev.at, reason: prev.reason, differently: prev.differently, values: prev.values });
    /* Anything leaving run.json for the archive leaves its mark behind, so readiness never depends on how much history is kept. */
    if (prev.s === 'blocked' || prev.s === 'recheck' || prev.s === 'na') mark(r, id, prev.s);
    if (prev.differently) mark(r, id, 'differently');
    if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX).forEach(function (h) { if (h.s === 'blocked' || h.s === 'recheck' || h.s === 'na') mark(r, id, h.s); if (h.differently) mark(r, id, 'differently'); archive(r, Object.assign({ kind: 'answer', step: id }, h)); });
    rec.started = prev.started; rec.deadline = prev.deadline; if (prev.child) rec.child = prev.child;
    /* Values noted so far stay with the step, except when a changed detail makes them stale (a re-check). */
    if (!rec.values && prev.values && rec.s !== 'recheck' && !exact) rec.values = prev.values;
    if (history.length) rec.history = history;
    r.steps[id] = rec;
  }
  /* A step's map fields, with any values filled in for this run. */
  /* Fill in is offered only where it can hold something (2.3.1): evidence to record (unless evidence is left out, as in
     practice), a value already in one of the step's fields, or a field its type adds beyond the ones every type gets. An
     empty plain step has nothing to fill in. Which fields Fill in offers, once shown, is unchanged (PF.types.editable). */
  var BASE_FIELDS = { where: true, looks: true, link: true };
  function fillOffered(r, map, step, type, noEvidence) {
    if (!noEvidence && evidenceFor(r, step, fieldsOf(r, step), map).list.length) return true;
    var ed = type ? PF.types.editable(type) : [], f = fieldsOf(r, step);
    return ed.some(function (k) { return !BASE_FIELDS[k] || (f[k] != null && String(f[k]).trim() !== ''); });
  }
  function fieldsOf(r, step) { return Object.assign({}, step.fields, fieldsAt(r, step.id) || {}); }
  /* The fields a run changed on a step, its own only: a hand-edited run's step can be named like constructor. */
  function fieldsAt(r, id) { return own(r.fields, id) ? r.fields[id] : null; }
  /* The step as this run has it: its fields with what Fill in changed (carry: can change; pass: can't). */
  function effStep(r, step) { return Object.assign({}, step, { fields: fieldsOf(r, step) }); }
  /* Evidence the map requires (require: build) is checked here, so a step can't be done without it. Values noted earlier count,
     except with o.exact (an accepted report): then the step records exactly these values and nothing earlier. */
  function done(r, map, id, who, now, values, o) {
    var again = r.state === 'completed' && rereadable(r, id);
    var x = guardStep(r, map, id, again ? 'reread' : 'done'), t = PF.types.get(x.step.type, r.types), rec = { s: 'done', by: who, at: now }, exact = !!(o && o.exact);
    var waiting = consumption(r, x.step.binds || []);
    if (waiting) throw new Error(waiting);
    var prev = r.steps[id] && r.steps[id].s !== 'recheck' && !exact ? r.steps[id].values : null;
    var jp = jiraProblem(r, x.step);
    if (jp) throw new Error(jp);
    var cur = r.steps[id];
    /* A loop (3.0) is approved with its roll-up: the caller passes _loop, the approval PF.loop.approval made from a roll-up
       whose every item in scope has an accepted result or an approved exception (or an empty scope acknowledged). */
    if (x.step.type === 'for.each') {
      var lv = values && values._loop;
      if (!lv || !lv.ok || !PF.loop.cleanSnapshot(lv.snapshot)) throw new Error('This step is approved when every item in scope has an accepted result or an approved exception. Approve it from its item list.');
      rec.loop = PF.loop.cleanSnapshot(lv.snapshot);
      var lh = todoHolds(r), lw = lh ? lh.all.concat(own(lh.loops, id) ? lh.loops[id] : []) : [];
      if (lw.length) throw new Error('This loop waits on to-dos: ' + lw[0]);
      var lc = approvalCut(r, 'loop', id);
      if (lc) { rec.todos = lc; livingNow(r); }
      answer(r, id, rec, exact);
      addLog(r, who, now, 'Approved "' + x.step.text + '": ' + rec.loop.summary);
      return x;
    }
    if (x.step.type === 'run.process' && !(cur && cur.child)) throw new Error('Start the ' + (fieldsOf(r, x.step).process || 'linked') + ' run for this step; the step is checked when it completes.');
    if (x.step.type === 'run.process' && cur && cur.child && cur.child.retired && values && values._child) throw new Error(RETIRED);
    if (x.step.type === 'run.process' && cur && cur.child && !(values && values._child === cur.child.id)) {
      throw new Error(childCurrent(r, x.step, cur) ? 'This step is checked when its ' + cur.child.process + ' run completes.' : 'Its ' + cur.child.process + ' run was for different details. Start a new one; this step is checked when it completes.');
    }
    if (values && values._child) { values = Object.assign({}, values); delete values._child; }
    /* A skill step in a run/3 keeps the registration as observed when it was checked (PF.skills.observed). It doesn't prove
       which skill ran. A run/2 records nothing new: its format is frozen. */
    var seen = values && values._skill;
    if (values && '_skill' in values) { values = Object.assign({}, values); delete values._skill; }
    var chk = checkEvidence(r, x.step, null, Object.assign({}, prev || {}, values || {}));
    if (chk.error) throw new Error(chk.error);
    /* A search counts only when it was accepted when recorded (section 5.7). */
    if (isSearchStep(x.step)) {
      var sc = searchCheck(r, map, x.step, Object.assign({}, prev || {}, values || {}), now);
      if (sc.error) { var se = new Error('These results can\'t check this search: ' + sc.error.charAt(0).toLowerCase() + sc.error.slice(1)); se.field = sc.field ? 'rec-' + sc.field : ''; throw se; }
      if (!sc.meets) throw new Error('These results can\'t check this search: ' + (sc.why || 'its results don\'t meet the rule.'));
      chk = { values: sc.values };
      if (again) {
        var moved = evidenceFor(r, x.step, null, map).list.filter(function (d) { return d.detail && chk.values[d.name] != null && String(chk.values[d.name]) !== String(r.details[d.detail] || ''); })[0];
        if (moved) throw new Error('This run has ended, so this Done can\'t change ^' + moved.detail + '. Search with the details the run ended with.');
      }
    }
    if (Object.keys(chk.values).length) rec.values = chk.values;
    if (seen && r.format === FORMAT3 && x.step.type === 'run.skill' && cleanSkill(seen)) { rec.skill = cleanSkill(seen); addFeature(r, 'pinned-skills'); }
    answer(r, id, rec, exact);
    if (again) {
      addLog(r, who, now, 'Answered again after it was reopened when read: ' + x.step.text);
      /* The gates re-derive: one the reopen sent to review is as it was once nothing in its phase is reopened. */
      var gid = map.phases[x.phaseIndex].gate.id, gg = r.gates[gid];
      var still = map.phases[x.phaseIndex].steps.some(function (st) { var sa = r.steps[st.id]; return sa && sa.s === 'open' && sa.reopened; });
      if (gg && gg.s === 'review' && gg.reason === REOPEN_GATE && !still) r.gates[gid] = gg.was === 'waived' ? { s: 'waived', reason: 'Waived before a search was reopened when read', by: gg.by, at: gg.at, approved: gg.approved } : { s: gg.was || 'passed', by: gg.by, at: gg.at, approved: gg.approved };
      return x;
    }
    applySets(r, map, x.step, who, now);
    return x;
  }
  /* A step's registration snapshot: { id, rev, sha, snapshot } with a snapshot of at most 2 KB, or null. Its rev is a whole
     number from 1 to 999999, as a registration's is: anything else (Infinity from 1e999) couldn't be saved as it was read. */
  function cleanSkill(s) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !/^sk-[a-z0-9]{8}$/.test(s.id) || typeof s.rev !== 'number' || !isFinite(s.rev) || s.rev < 1 || s.rev > 999999 || Math.floor(s.rev) !== s.rev || typeof s.sha !== 'string' || !/^[0-9a-f]{64}$/.test(s.sha)) return null;
    var snap = s.snapshot, text = snapOk(snap) ? JSON.stringify(snap) : '';
    if (!text || text.length > 2048) return null;
    return { id: s.id, rev: s.rev, sha: s.sha, snapshot: JSON.parse(text) };
  }
  /* A link's record of the team values its child was passed (2.9), by the child's names: { text } (read when it started),
     { typed: true } (missing, so the person typed it) or { text, confirmed: { by, at } } (Link it). teamEntry is one entry
     cleaned, or null; teamRecord is the whole record, or null when any part isn't one this copy writes. */
  function teamEntry(e) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
    var k = Object.keys(e).sort().join(' ');
    if (k === 'typed') return e.typed === true ? { typed: true } : null;
    if (typeof e.text !== 'string' || PF.teamValues.valueProblem(e.text)) return null;
    if (k === 'text') return { text: e.text };
    var c = e.confirmed;
    if (k !== 'confirmed text' || !c || typeof c !== 'object' || Object.keys(c).sort().join(' ') !== 'at by' || typeof c.by !== 'string' || !c.by || c.by.length > 80 || !isoOrNull(c.at)) return null;
    return { text: e.text, confirmed: { by: c.by, at: c.at } };
  }
  function teamKey(k) { return /^[\w-]{1,120}$/.test(k) && k !== '__proto__'; }
  function teamRecord(tp) {
    if (!tp || typeof tp !== 'object' || Array.isArray(tp)) return null;
    var keys = Object.keys(tp), out = {};
    if (keys.length > 60) return null;
    for (var i = 0; i < keys.length; i++) { var e = teamKey(keys[i]) ? teamEntry(tp[keys[i]]) : null; if (!e) return null; out[keys[i]] = e; }
    return out;
  }
  function usesTeam(r) { return r.format === FORMAT3 && Array.isArray(r.features) && r.features.indexOf('team-values') >= 0; }
  /* A run of a version with module results (3.0), the only one whose links record a result. */
  function usesResults(r) { return r.format === FORMAT3 && Array.isArray(r.features) && r.features.indexOf('module-results') >= 0; }
  /* A registration's snapshot exactly as PF.skills.observed writes it: name and version text, and only text where it has more
     (the exact pin, step IDs, location, description). Anything else isn't one this copy wrote, so the run is read-only. */
  function snapOk(n) {
    var obj = function (v) { return !!v && typeof v === 'object' && !Array.isArray(v); }, txt = function (v, max) { return typeof v === 'string' && v.length <= max; };
    if (!obj(n) || Object.keys(n).some(function (k) { return ['name', 'version', 'implements', 'steps', 'location', 'description'].indexOf(k) < 0; })) return false;
    if (!txt(n.name, 80) || !n.name || !txt(n.version, 40)) return false;
    if (n.implements !== undefined && !(obj(n.implements) && Object.keys(n.implements).every(function (k) { return ['process', 'folder', 'mapHash', 'typesHash'].indexOf(k) >= 0 && (n.implements[k] == null || txt(n.implements[k], 80)); }))) return false;
    if (n.steps !== undefined && !(Array.isArray(n.steps) && n.steps.length <= 200 && n.steps.every(function (x) { return txt(x, 60); }))) return false;
    if (n.location !== undefined && !txt(n.location, 500)) return false;
    if (n.description !== undefined && !txt(n.description, 300)) return false;
    return true;
  }
  /* What a {run.skill} step expects (skillVersion:) against the registration the team folder holds now, or '' (a warning,
     never a block). */
  function skillWarning(r, step, reg) {
    var want = String(fieldsOf(r, step).skillVersion || '').trim();
    if (!want || !reg) return '';
    return reg.version === want ? '' : 'This step expects ' + (reg.name || fieldsOf(r, step).skill) + ' ' + want + '. The team folder registers ' + (reg.version || 'no version') + '.';
  }
  /* Fill in or correct a step's values for this run as they become known: map fields (a Jenkins parameter, the issue)
     and evidence (a PR link) before or after the step is checked. Clarifying never sends anything back for a re-check, but it's logged. */
  function setFields(r, map, id, fields, values, who, now) {
    var x = M.findStep(map, id);
    if (!x) throw new Error('Unknown step.');
    /* Edit permission (2.1): a step that isn't needed, or whose condition waits for a detail, takes nothing. No phase-open
       check: Fill in after a gate passes keeps working. */
    var nw = stepNeeded(r, map, id);
    if (nw) throw new Error(nw);
    if (r.state !== 'running') throw new Error('This run has ended.');
    notPaused(r);
    var changed = [], checked = r.steps[id] && r.steps[id].s === 'done';
    var prior = { fields: Object.assign({}, fieldsOf(r, x.step)), values: Object.assign({}, (r.steps[id] && r.steps[id].values) || {}) };
    function fail(msg, field) { var e = new Error(msg); e.field = field; return e; }
    function shown(v) { return v ? '"' + String(v).slice(0, 60) + '"' : 'empty'; }
    var cf = checkFill(r, x.step, fields);
    if (cf.error) throw fail(cf.error, cf.field);
    var own = cf.own;
    changed.push.apply(changed, cf.changed);
    /* A refused correction must leave the run exactly as it was, so keep copies to put back. */
    var keepF = r.fields && r.fields[id] ? JSON.parse(JSON.stringify(r.fields[id])) : null, keepS = r.steps[id] ? JSON.parse(JSON.stringify(r.steps[id])) : null, keepG = JSON.parse(JSON.stringify(r.gates || {})), keepLog = r.log.length, keepO = (r._overflow || []).length;
    function undo() { if (r._overflow) r._overflow.length = Math.min(r._overflow.length, keepO); if (keepF) r.fields[id] = keepF; else delete r.fields[id]; if (keepS) r.steps[id] = keepS; else delete r.steps[id]; r.gates = keepG; r.log.length = Math.min(r.log.length, keepLog); }
    r.fields = r.fields || {};
    if (Object.keys(own).length) r.fields[id] = own; else delete r.fields[id];
    var ca = r.steps[id];
    if (changed.length && x.step.type === 'run.process' && ca && ca.child && ca.s === 'done' && !childCurrent(r, x.step, ca)) {
      answer(r, id, { s: 'recheck', reason: 'The step changed: its ' + ca.child.process + ' run no longer matches', by: who, at: now });
      var g = r.gates[map.phases[x.phaseIndex].gate.id];
      if (g && (g.s === 'passed' || g.s === 'waived')) r.gates[map.phases[x.phaseIndex].gate.id] = { s: 'review', was: g.s, by: g.by, at: g.at, reason: 'A child-run step changed', approved: g.approved };
    }
    if (values) {
      /* A search's correction is checked with the results it corrects, so the searchId they were recorded with goes with it. */
      var chk = checkEvidence(r, x.step, null, isSearchStep(x.step) ? Object.assign({}, (r.steps[id] && r.steps[id].values) || {}, values) : values, true);
      if (chk.error) { undo(); throw fail(chk.error, chk.field ? 'rec-' + chk.field : ''); }
      /* A search's results (section 5.2): the shape and the searchId always; a checked one must still meet the rule. */
      if (isSearchStep(x.step)) {
        var sv = Object.assign({}, (r.steps[id] && r.steps[id].values) || {}, values);
        var sc = searchCheck(r, map, x.step, sv, now, { partial: !checked });
        if (sc.error) { undo(); throw fail(sc.error, sc.field ? 'rec-' + sc.field : ''); }
        if (checked && !sc.meets) { undo(); throw fail('This would make a checked search fail. Uncheck the step first, then record the new results.', 'rec-count'); }
        chk = { values: Object.assign({}, chk.values, sc.values) };
      }
      var a = r.steps[id] = r.steps[id] || { s: 'open' }, old = a.values || {}, merged = {};
      evidenceFor(r, x.step).list.forEach(function (d) {
        var v = Object.prototype.hasOwnProperty.call(values, d.name) ? chk.values[d.name] || '' : old[d.name] || '';
        if (v) merged[d.name] = v;
        if ((old[d.name] || '') !== v) changed.push(d.label + ': ' + shown(old[d.name]) + ' → ' + shown(v));
      });
      if (Object.keys(merged).length) a.values = merged; else delete a.values;
      var producedChanged = evidenceFor(r, x.step).list.filter(function (d) { return d.detail && (old[d.name] || '') !== (merged[d.name] || ''); }).map(function (d) { return d.detail; });
    }
    /* A checked step keeps the evidence its map requires: a correction can change it, never remove it. */
    if (checked) {
      /* The shared check, with what applies (a field's notAt: keys at zero results), on the values as they'll be. */
      var ek = evidenceFor(r, x.step, Object.assign({}, x.step.fields, own), map), missing = PF.types.missingRequired(ek.type, ek.fields, r.steps[id].values || {}, ek.extra);
      if (missing) { undo(); throw fail(missing.label + ' is required for this step, so it can\'t be removed while the step is checked. Undo the check first if it really wasn\'t done.', 'rec-' + missing.name); }
    }
    /* Correcting a checked step keeps the full earlier record in its history, including evidence the new values no longer use. */
    if (changed.length && checked) {
      var a2 = r.steps[id], h = (a2.history || []).slice();
      h.push({ s: 'corrected', by: who, at: now, fields: prior.fields, values: prior.values });
      if (h.length > HISTORY_MAX) h.splice(0, h.length - HISTORY_MAX).forEach(function (o) { archive(r, Object.assign({ kind: 'answer', step: id }, o)); });
      a2.history = h;
    }
    if (changed.length) addLog(r, who, now, 'Filled in ' + changed.join(', ') + ' on "' + x.step.text + '"' + (r.steps[id] && r.steps[id].s === 'done' ? ' (after it was checked)' : ''));
    if (typeof producedChanged !== 'undefined' && producedChanged.length) applySets(r, map, x.step, who, now, producedChanged);
    return changed;
  }
  /* Fill in's own checks, without changing anything: which map fields a run may fill in (PF.types.editable), each value
     trimmed, a choice made canonical or refused. Returns { own, changed } (the step's filled-in fields after it, and what
     changed in words) or { error, field }. Checked on the merged fields: the Jira workflow, and with o.keep ({ values, map })
     the evidence a checked answer must keep. setFields and practice (docs/design.md section 34) both use it. */
  function checkFill(r, step, fields, o) {
    var t = PF.types.get(step.type, r.types), allowed = PF.types.editable(t), own = Object.assign({}, fieldsAt(r, step.id) || {}), changed = [], keys = Object.keys(fields || {});
    function shown(v) { return v ? '"' + String(v).slice(0, 60) + '"' : 'empty'; }
    for (var i = 0; i < keys.length; i++) {
      var f = keys[i];
      if (allowed.indexOf(f) < 0) return { error: '"' + f + '" can\'t be changed during a run.', field: 'fld-' + f };
      var v = String(fields[f] == null ? '' : fields[f]).trim().slice(0, 300), before = fieldsOf(r, step)[f] || '';
      if (v === before) continue;
      /* 2.8: a step with a pass: line passes exactly what its published version says; carry: is fixed like pass:. */
      if (f === 'carry' && PF.links.has(step)) return { error: 'This step passes details with a pass: line, so what it passes can\'t change during a run. Change the checklist instead.', field: 'fld-' + f };
      var def = PF.types.fieldDef(t, f);
      if (v && def.kind === 'choice' && PF.types.hasOption(def, fieldsOf(r, step), v)) v = PF.types.canonical(def, fieldsOf(r, step), v);
      if (v && def.kind === 'choice' && !PF.types.hasOption(def, fieldsOf(r, step), v)) return { error: def.label + ' should be one of: ' + PF.types.options(def, fieldsOf(r, step)).join(', ') + '.', field: 'fld-' + f };
      if (v === (step.fields[f] || '')) delete own[f]; else own[f] = v;
      changed.push(def.label + ': ' + shown(before) + ' → ' + shown(v));
    }
    if (!changed.length) return { own: own, changed: changed };
    var merged = Object.assign({}, step.fields, own), jp = jiraProblem(r, step, merged);
    if (jp) return { error: jp, field: '' };
    var keep = o && o.keep;
    if (keep) {
      var missing = evidenceFor(r, step, merged, keep.map).list.filter(function (d) { return d.required && !((keep.values || {})[d.name]); })[0];
      if (missing) return { error: missing.label + ' is required for this step, so it can\'t be removed while the step is checked. Undo the check first if it really wasn\'t done.', field: 'rec-' + missing.name };
    }
    return { own: own, changed: changed };
  }
  function na(r, map, id, who, now) { var x = guardStep(r, map, id, 'na'); answer(r, id, { s: 'na', by: who, at: now }); return x; }
  function block(r, map, id, reason, who, now, values) {
    var x = guardStep(r, map, id), rec = { s: 'blocked', reason: String(reason || 'Blocked').slice(0, 120), by: who, at: now };
    /* Block with these (2.16): a search step's shape-valid results for the current search stay on the blocked answer. */
    if (values) {
      if (!isSearchStep(x.step)) throw new Error('Only a Jira search step can be blocked with its results.');
      var sc = searchCheck(r, map, x.step, values, now);
      if (sc.error) { var e = new Error(sc.error); e.field = sc.field ? 'rec-' + sc.field : ''; throw e; }
      rec.values = sc.values; rec.reason = JS.foundWords(sc.values);
    }
    answer(r, id, rec, !!values); addLog(r, who, now, 'Blocked "' + x.step.text + '": ' + r.steps[id].reason); return x;
  }
  function clear(r, map, id, who, now) {
    var x = guardStep(r, map, id), prev = r.steps[id];
    if (!prev || prev.s === 'open') return x;
    /* A run/2 step continued in a 2.0 run stays blocked here: reopening it would start the child this run can't follow. */
    if (r.format !== FORMAT3 && prev.s === 'blocked' && /^Continued in run /.test(prev.reason || '')) throw new Error('This step ' + prev.reason.charAt(0).toLowerCase() + prev.reason.slice(1) + ', made with Flightdeck 2.0. Open that run, or start it as a Flightdeck 2.0 run again.');
    answer(r, id, { s: 'open' });
    if (prev.s === 'blocked') addLog(r, who, now, 'Unblocked "' + x.step.text + '"');
    return x;
  }
  function differently(r, map, id, note, who, now) {
    notPaused(r);
    var nw = stepNeeded(r, map, id);
    if (nw) throw new Error(nw);
    var a = r.steps[id];
    if (!a || a.s !== 'done') throw new Error('Mark the step done first.');
    a.differently = { note: String(note || '').slice(0, 500), by: who, at: now };
    mark(r, id, 'differently');
  }
  /* Done differently answers the step: every rule of Done applies first (required evidence, a child run, a pause, must-do),
     so it's never a way around them. What happened is required. A step already done just gains the note. */
  function doneDifferently(r, map, id, happened, who, now, values) {
    if (r.state === 'completed' && rereadable(r, id)) throw new Error('This run has ended. Only Done can answer a step reopened when read.');
    var nw = stepNeeded(r, map, id);
    if (nw) throw new Error(nw);
    var note = String(happened || '').replace(/\s+/g, ' ').trim();
    if (!note) { var e = new Error('Say what happened.'); e.field = 'corr-happened'; throw e; }
    var a = r.steps[id];
    if (!(a && a.s === 'done')) done(r, map, id, who, now, values);
    differently(r, map, id, note, who, now);
    addLog(r, who, now, 'Done differently "' + M.findStep(map, id).step.text + '": ' + note.slice(0, 120));
  }
  function start(r, map, id, who, now) { guardStep(r, map, id); var a = r.steps[id] = r.steps[id] || { s: 'open' }; a.started = { by: who, at: now }; }
  function setDeadline(r, map, id, iso, who, now) { var x = guardStep(r, map, id); var a = r.steps[id] = r.steps[id] || { s: 'open' }; a.deadline = { at: iso, by: who, set: now }; addLog(r, who, now, 'Set the deadline for "' + x.step.text + '" to ' + U.hm(iso) + ' (copied from the external system)'); }

  function pass(r, map, pi, who, now) {
    notPaused(r);
    if (!canPass(r, map, pi)) throw new Error('This gate isn\'t ready to pass.');
    var g = map.phases[pi].gate, waiting = consumption(r, g.binds);
    if (waiting) throw new Error(waiting);
    /* The record is built whole before the gate is set: a refusal (an approval counting too many to-do records) leaves the
       run as it was. */
    var rec = { s: 'passed', by: who, at: now, approved: gateInputs(r, map, g) }, pc = approvalCut(r, 'gate', g.id);
    if (pc) { rec.todos = pc; livingNow(r); }
    r.gates[g.id] = rec;
    addLog(r, who, now, 'Passed gate "' + g.title + '"' + (g.binds.length ? ' for ' + describe(r.gates[g.id].approved) : ''));
  }
  function waive(r, map, pi, reason, who, now) {
    notPaused(r);
    if (!canWaive(r, map, pi)) throw new Error('This gate can\'t be waived: every must-do step has to be done, and nothing can be blocked.');
    if (!String(reason || '').trim()) throw new Error('Say why the gate is waived.');
    var g = map.phases[pi].gate, waiting = consumption(r, g.binds);
    if (waiting) throw new Error(waiting);
    var rec = { s: 'waived', reason: String(reason).slice(0, 200), by: who, at: now, approved: gateInputs(r, map, g) }, wc = approvalCut(r, 'gate', g.id);
    if (wc) { rec.todos = wc; livingNow(r); }
    r.gates[g.id] = rec;
    addLog(r, who, now, 'Waived gate "' + g.title + '": ' + r.gates[g.id].reason);
  }
  function fail(r, map, pi, reason, who, now) {
    notPaused(r);
    var g = map.phases[pi].gate;
    if (gateStatus(r, map, pi) === 'locked') throw new Error('That gate isn\'t open yet.');
    if (gateStatus(r, map, pi) === 'skipped') throw new Error('That phase isn\'t needed in this run.');
    r.gates[g.id] = { s: 'failed', reason: String(reason || 'Failed').slice(0, 200), by: who, at: now };
    addLog(r, who, now, 'Failed gate "' + g.title + '": ' + r.gates[g.id].reason);
  }
  /* The gates a reopen clears: this phase's and every later one's. */
  function reopenIds(map, pi) { var out = []; for (var i = pi; i < map.phases.length; i++) out.push(map.phases[i].gate.id); return out; }
  /* Reopening never undoes work done outside Flightdeck; it only asks for the gate (and later ones) to be checked again. */
  function reopen(r, map, pi, who, now) {
    notPaused(r);
    reopenIds(map, pi).forEach(function (id) { delete r.gates[id]; });
    addLog(r, who, now, 'Reopened gate "' + map.phases[pi].gate.title + '"');
  }

  /* Changing a run detail sends tied steps back for a re-check; tied gates turn to "needs review" on their own. */
  function setDetail(r, map, field, value, who, now, except, preview) {
    notPaused(r);
    if (map.meta.context.indexOf(field) < 0) throw new Error('Unknown run detail.');
    /* A bound detail (3.0) has one source: its decision, or its linked run's result. */
    var src = boundSource(map, field);
    if (src && src.step.id !== except) throw badValue('^' + field + ' is the result ' + (src.from === 'decision' ? 'its decision sets: answer "' + src.step.text + '" to change it.' : 'its linked run returns: it changes only when "' + src.step.text + '" settles again.'), field);
    var old = String(r.details[field] || '').trim(), v = V.cut(null, String(value || '').trim(), V.DETAIL_MAX, detailUnit(r)).value, def = r.format === FORMAT3 ? detailValueDef(map, field) : null;
    if (def) { var p = V.parse(def, value == null ? '' : value, { max: V.DETAIL_MAX }); if (!p.ok) throw badValue(p.why, field); v = p.canonical; old = String(r.details[field] || ''); }
    /* Conditions (2.1) that test this detail: what applies before the change (a held step included), for the log line. */
    var tested = M.steps(map).filter(function (x) { return condUses(x.phase, x.step, field); }), before = tested.map(function (x) { return applies(r, map, x.phaseIndex, x.step).applies; });
    /* Filling in a value that didn't migrate resolves its record, once; later changes change the value only. */
    var waiting = def && v ? openMigrations(r).filter(function (m) { return m.path === 'details.' + field; })[0] : null;
    if (waiting) waiting.resolved = { by: who, at: now, value: v };
    /* A search's damaged generation for this detail is repaired by its next write, even with the same value (5.6). */
    if (old === v && hasSearch(r) && !(r.searchGen && typeof r.searchGen === 'object' && JS.genOk(r.searchGen[field])) && searchSteps(map).some(function (x) { return searchUses(map, x.step).indexOf(field) >= 0; })) { searchDetailWritten(r, map, field, who, now, preview); if (!preview) addLog(r, who, now, 'Refreshed the generation of ' + field); return 0; }
    if (old === v) return 0;
    r.details[field] = v;
    searchDetailWritten(r, map, field, who, now, preview);
    var n = 0, viaChildren = [];
    M.steps(map).forEach(function (x) {
      var a = r.steps[x.step.id];
      var viaChild = x.step.type === 'run.process' && a && a.child && Object.prototype.hasOwnProperty.call(childInputs(r, x.step, a.child.inputs), field);
      /* A detail a condition tests counts as a binding: an answered step goes back for a re-check (2.1). */
      var byCond = condUses(x.phase, x.step, field);
      if (x.step.id !== except && (x.step.binds.indexOf(field) >= 0 || viaChild || byCond) && a && (a.s === 'done' || a.s === 'na')) { if (viaChild) viaChildren.push(x.step.id); answer(r, x.step.id, { s: 'recheck', reason: field + ' changed' + (viaChild ? ': its ' + a.child.process + ' run was for the old value' : x.step.binds.indexOf(field) < 0 && byCond ? ': this step\'s condition uses it' : ''), by: who, at: now }); n++;
      }
      /* One rule (2.1): when a detail a step's condition tests changes and the step is answered or waiting for a re-check, its
         linked child is retired, whether or not it also carries or binds that detail. Retirement is saved on the link: no
         path settles the step from that child again; a person, or a new child, does. */
      var ra = r.steps[x.step.id];
      if (x.step.id !== except && byCond && ra && ra.child && (ra.s === 'recheck' || ra.s === 'done' || ra.s === 'na')) retire(ra.child);
    });
    /* Conditions: what applies now, and the steps that weren't needed before and are now (needed or held). */
    var after = tested.map(function (x) { return applies(r, map, x.phaseIndex, x.step).applies; });
    var became = tested.filter(function (x, k) { return before[k] === false && after[k] !== false; }).map(function (x) { return x.step.id; });
    /* Gates that approved the old value, whose phase now has a re-check, or whose phase has work it didn't have when it was
       passed, stay "needs review" until someone passes them again. */
    map.phases.forEach(function (p) {
      var g = r.gates[p.gate.id];
      if (!g || (g.s !== 'passed' && g.s !== 'waived')) return;
      var tied = p.gate.binds.indexOf(field) >= 0 || p.steps.some(function (st) { var a = r.steps[st.id]; return became.indexOf(st.id) >= 0 || (a && a.s === 'recheck' && (st.binds.indexOf(field) >= 0 || viaChildren.indexOf(st.id) >= 0 || condUses(p, st, field))); });
      if (tied) r.gates[p.gate.id] = { s: 'review', was: g.s, by: g.by, at: g.at, reason: field + ' changed', approved: g.approved };
    });
    if (preview) return n;
    var nowNeeded = 0, notNeeded = 0;
    tested.forEach(function (x, k) { if (after[k] !== before[k]) { if (after[k] === false) notNeeded++; else if (before[k] === false) nowNeeded++; } });
    var plural = function (k, what) { return k + ' step' + (k === 1 ? '' : 's') + ' ' + what; };
    var parts = [n ? plural(n, 'need a re-check') : '', nowNeeded ? plural(nowNeeded, 'now needed') : '', notNeeded ? plural(notNeeded, 'not needed now') : ''].filter(Boolean);
    addLog(r, who, now, 'Changed ' + field + (old ? ' from ' + old : '') + ' to ' + (v || '(empty)') + (parts.length ? '; ' + parts.join(', ') : ''));
    return n;
  }
  /* Ask the same detail writer on a working copy. History and log records have no bearing on which work changes. */
  function detailImpact(r, map, field, value) {
    var trial = Object.assign({}, r, { details: Object.assign({}, r.details), gates: Object.assign({}, r.gates),
      steps: Object.create(null), marks: Object.create(null), log: [], _overflow: [],
      migrations: (r.migrations || []).map(function (m) { return Object.assign({}, m); }) });
    Object.keys(r.steps).forEach(function (id) {
      var a = r.steps[id]; trial.steps[id] = Object.assign({}, a, { history: [] });
      if (a.child) trial.steps[id].child = Object.assign({}, a.child);
    });
    setDetail(trial, map, field, value, '', r.created, null, true);
    var steps = [], gates = [];
    M.steps(map).forEach(function (x) {
      var id = x.step.id, a = trial.steps[id], prev = r.steps[id];
      if (a && a.s === 'recheck' && (!prev || prev.s !== 'recheck')) steps.push(id);
    });
    map.phases.forEach(function (ph) {
      var id = ph.gate.id, a = trial.gates[id], prev = r.gates[id];
      if (a && a.s === 'review' && (!prev || prev.s !== 'review')) gates.push(id);
    });
    return { steps: steps, gates: gates };
  }
  function unsetDetails(r, map, step) {
    return step.binds.filter(function (field) {
      return map.meta.context.indexOf(field) >= 0 && !String(r.details[field] || '').trim() && !boundSource(map, field);
    });
  }
  function setRole(r, map, role, person, who, now) {
    notPaused(r);
    if (map.meta.roles.indexOf(role) < 0) throw new Error('Unknown role.');
    r.roles[role] = person || '';
    addLog(r, who, now, 'Assigned ' + role + ' to ' + (person || 'nobody'));
  }

  /* ---------- Recording ---------- */
  /* Handing off names the exact revision being passed on (the one this save writes). The new recorder can pick up only once
     that revision has reached their computer, so nobody records on top of a copy that's still syncing. */
  /* links: the child runs this run's steps link to (legacyLinks). A run/2 parent linked to a run/3 child can't change hands
     in 2.0: the next recorder could be an older copy, which would read the child by name only and settle the step from its
     outcome alone (review #1). */
  function refuseLegacy(links) {
    var bad = (links || []).filter(function (l) { return l && l.legacy; })[0];
    if (bad) throw new Error(LEGACY_LINK.replace('<step>', bad.text || bad.step));
  }
  function handOff(r, toPerson, who, now, links) {
    refuseLegacy(links);
    r.recorder = { person: toPerson, session: null, handoff: { from: who, rev: (r.rev || 0) + 1, at: now } };
    addLog(r, who, now, 'Handed recording to ' + toPerson);
  }
  function waitingForHandoff(r) { var h = r.recorder.handoff; return !!h && (r.rev || 0) < h.rev; }
  function pickUp(r, person, session, now, links) {
    refuseLegacy(links);
    if (waitingForHandoff(r)) throw new Error('The handed-over copy hasn\'t reached this computer yet. OneDrive is still syncing it; try again in a moment.');
    r.recorder = { person: person, session: session };
    addLog(r, person, now, 'Picked up recording at revision ' + (r.rev || 0));
  }
  /* For emergencies. The other computer may still have changes OneDrive hasn't delivered; if it does, they arrive as a conflict copy to review. */
  function takeOver(r, person, session, now, links) {
    refuseLegacy(links);
    var from = r.recorder.person;
    r.recorder = { person: person, session: session };
    addLog(r, person, now, 'Took over recording from ' + from + ' at revision ' + (r.rev || 0));
  }

  /* What differs between two copies of the same run, in plain sentences, for choosing which to keep.
     Covers everything a person could have recorded: answers and their evidence, filled-in values, gates, details, roles,
     who's recording, follow-ups and how the run ended. */
  function migText(m) { return !m ? '' : m.verdict + (m.result != null ? ' to ' + m.result : '') + (m.resolved ? ', resolved as ' + m.resolved.value : isOpen(m) ? ', waiting' : ''); }
  function compare(cur, other, map, nameOf) {
    var out = [], T = PF.types;
    function word(a) { return !a || a.s === 'open' ? 'not checked' : { done: 'done', na: 'N/A', blocked: 'blocked', recheck: 'needs a re-check' }[a.s]; }
    function vals(o) { return Object.keys(o || {}).sort().map(function (k) { return k + '=' + o[k]; }).join(', '); }
    function pair(label, a, b) { if ((a || '') !== (b || '')) out.push(label + ': "' + (a || '') + '" here, "' + (b || '') + '" in the copy'); }
    if (other.id !== cur.id || other.mapHash !== cur.mapHash) out.push('The copy is for a different run or checklist version, so it can\'t be kept.');
    M.steps(map).forEach(function (x) {
      var a = cur.steps[x.step.id], b = other.steps[x.step.id], name = '"' + x.step.text + '"';
      if (word(a) !== word(b)) out.push(name + ': ' + word(a) + ' here, ' + word(b) + ' in the copy' + (b && b.by ? ' (' + nameOf(b.by) + ')' : ''));
      else if (a && b) { pair(name + ' answered by', a.by && nameOf(a.by), b.by && nameOf(b.by)); pair(name + ' answered at', a.at, b.at); pair(name + ' reason', a.reason, b.reason); }
      var t = T.get(x.step.type, cur.types), av = (a && a.values) || {}, bv = (b && b.values) || {};
      evidenceFor(cur, x.step, Object.assign({}, x.step.fields, fieldsAt(cur, x.step.id), fieldsAt(other, x.step.id))).list.forEach(function (d) { pair(name + ' ' + d.label, av[d.name], bv[d.name]); });
      if (vals(av) !== vals(bv) && !evidenceFor(cur, x.step, x.step.fields).list.length) pair(name + ' evidence', vals(av), vals(bv));
      pair(name + ' done differently', a && a.differently && a.differently.note, b && b.differently && b.differently.note);
      var ah = JSON.stringify((a && a.history) || []), bh = JSON.stringify((b && b.history) || []);
      if (ah !== bh) out.push(name + ': earlier answers differ (' + ((a && a.history) || []).length + ' here, ' + ((b && b.history) || []).length + ' in the copy)');
      pair(name + ' deadline', a && a.deadline && a.deadline.at, b && b.deadline && b.deadline.at);
      pair(name + ' started', a && a.started && a.started.at, b && b.started && b.started.at);
      var af = fieldsAt(cur, x.step.id) || {}, bf = fieldsAt(other, x.step.id) || {};
      Object.keys(Object.assign({}, af, bf)).forEach(function (f) { var d = T.fieldDef(t, f); pair(name + ' ' + (d ? d.label : f), af[f], bf[f]); });
    });
    map.phases.forEach(function (p) {
      var a = cur.gates[p.gate.id] || {}, b = other.gates[p.gate.id] || {};
      if ((a.s || 'open') !== (b.s || 'open')) out.push('Gate "' + p.gate.title + '": ' + (a.s || 'open') + ' here, ' + (b.s || 'open') + ' in the copy');
      else if (JSON.stringify([a.by, a.at, a.reason, a.approved]) !== JSON.stringify([b.by, b.at, b.reason, b.approved])) out.push('Gate "' + p.gate.title + '": passed for different details or by someone else (' + (a.approved ? JSON.stringify(a.approved) : '-') + ' here, ' + (b.approved ? JSON.stringify(b.approved) : '-') + ' in the copy)');
    });
    Object.keys(Object.assign({}, cur.details, other.details)).forEach(function (k) { pair(k, cur.details[k], other.details[k]); });
    var ma = cur.migrations || [], mb = other.migrations || [];
    for (var mi = 0; mi < Math.max(ma.length, mb.length); mi++) { var xa = ma[mi], xb = mb[mi]; if (JSON.stringify(xa || null) !== JSON.stringify(xb || null)) pair('Migration ' + ((xa || xb).path || ''), migText(xa), migText(xb)); }
    Object.keys(Object.assign({}, cur.roles, other.roles)).forEach(function (k) { pair('Role ' + k, cur.roles[k] && nameOf(cur.roles[k]), other.roles[k] && nameOf(other.roles[k])); });
    pair('Recording', nameOf(cur.recorder.person), nameOf(other.recorder.person));
    function fu(list) { return (list || []).map(function (f) { return f.text + (f.owner ? ' (' + nameOf(f.owner) + ')' : '') + (f.ticket ? ' [' + f.ticket + ']' : ''); }).join('; '); }
    pair('Follow-ups', fu(cur.followUps), fu(other.followUps));
    pair('Ended', cur.ended ? cur.ended.outcome : 'still running', other.ended ? other.ended.outcome : 'still running');
    pair('Paused', cur.paused ? 'paused at ' + cur.paused.at + ' by ' + nameOf(cur.paused.by) + ': ' + cur.paused.reason : 'not paused', other.paused ? 'paused at ' + other.paused.at + ' by ' + nameOf(other.paused.by) + ': ' + other.paused.reason : 'not paused');
    if (JSON.stringify(cur.pauses || []) !== JSON.stringify(other.pauses || [])) out.push('Pause history: ' + (cur.pauses || []).length + ' pauses here, ' + (other.pauses || []).length + ' in the copy');
    if (JSON.stringify(cur.jira || {}) !== JSON.stringify(other.jira || {})) out.push('The copy has a different copy of the Jira workflows.');
    pair('Part of', cur.parent && JSON.stringify(cur.parent), other.parent && JSON.stringify(other.parent));
    /* Living runs (4.0): the last to-do application each copy has landed. */
    if (cur.living || other.living) pair('To-dos applied up to', cur.living ? cur.living.head : 'none', other.living ? other.living.head : 'none');
    M.steps(map).forEach(function (x) { var a = cur.steps[x.step.id], b = other.steps[x.step.id]; pair('"' + x.step.text + '" child run', a && a.child && JSON.stringify(a.child), b && b.child && JSON.stringify(b.child)); });
    if (!out.length) out.push('No differences in answers, evidence, values, gates, details, roles, follow-ups, pauses or outcome.');
    return out;
  }
  /* Make a conflict copy the current version. Everything a person recorded comes from the copy; both versions' activity stays
     in the log. Refuses a copy of another run or of another map version. The caller keeps the displaced version.
     o.typesHash (4.0): the types fingerprint of the run's own version, as the folder's publication says it; a run/2 whose
     copy a to-do made a run/3 is made a run/3 with it, so the copy's landed to-dos are never dropped. */
  /* A kept copy with no head left (4.0): its approvals' cuts counted to-dos the run no longer holds, so each approval made with
     one goes to review (a loop back for review, a passed or waived gate to review) and the cuts go, since a run without a head
     can't hold them and still be read. */
  function dropCuts(r, who, now) {
    var map = null, why = 'Its approval counted to-dos the kept copy doesn\'t keep.';
    Object.keys(r.steps || {}).forEach(function (k) {
      var a = r.steps[k]; if (!a || a.todos === undefined) return;
      delete a.todos;
      if (a.s === 'done' && a.loop) unsettleLoop(r, map || (map = mapOf(r)), k, [why], who, now);
    });
    Object.keys(r.gates || {}).forEach(function (k) {
      var g = r.gates[k]; if (!g || g.todos === undefined) return;
      delete g.todos;
      if (g.s !== 'passed' && g.s !== 'waived') return;
      r.gates[k] = { s: 'review', was: g.s, by: g.by, at: g.at, reason: 'It counted to-dos the kept copy doesn\'t keep', approved: g.approved };
      addLog(r, who, now, 'Gate needs review: it counted to-dos the kept copy doesn\'t keep');
    });
  }
  function adopt(cur, copy, who, now, o) {
    if (!copy || copy.id !== cur.id || copy.process !== cur.process) throw new Error('That copy belongs to a different run.');
    if (copy._unrunnable) throw new Error(copy._unrunnable + ' That copy can only be read here, so it wasn\'t kept.');
    if (copy.mapHash !== cur.mapHash || copy.folder !== cur.folder) throw new Error('That copy was made from a different version of the checklist, so it can\'t replace this one.');
    var promote = cur.format !== FORMAT3 && copy.format === FORMAT3 && !!copy.living;
    if (promote && !(o && typeof o.typesHash === 'string' && /^[0-9a-f]{8}$/.test(o.typesHash) && o.typesHash === copy.typesHash)) throw new Error('That copy has to-dos, but its step types aren\'t the ones this run\'s version publishes' + (o && o.typesHash ? '' : ' (the version can\'t be read here)') + ', so it wasn\'t kept.');
    /* Every deviation either version shows (in its marks, its answers or their earlier answers), taken before the copy's
       answers replace this version's, so a run from before marks existed can't lose a block by being recovered. */
    var seenMarks = [cur, copy].map(function (v) { var m = {}; Object.keys(v.marks || {}).forEach(function (k) { m[k] = (v.marks[k] || []).slice(); }); Object.keys(v.steps || {}).forEach(function (k) { var a = v.steps[k] || {}; [a].concat(a.history || []).forEach(function (h) { var kind = h.s === 'blocked' || h.s === 'recheck' || h.s === 'na' ? h.s : null; [kind, h.differently ? 'differently' : null].forEach(function (x) { if (!x) return; var l = Object.prototype.hasOwnProperty.call(m, k) ? m[k] : (m[k] = []); if (l.indexOf(x) < 0) l.push(x); }); }); }); return m; });
    /* A retired child link (2.1) stays retired in whichever version is kept: retirement is never undone by a copy. */
    var retired = [cur, copy].map(function (v) { var o = Object.create(null); Object.keys(v.steps || {}).forEach(function (k) { var c = v.steps[k] && v.steps[k].child; if (c && c.retired) o[k] = c.process + '/' + c.id; }); return o; });
    ['steps', 'gates', 'fields', 'details', 'roles', 'followUps', 'title', 'state', 'ended', 'tz', 'shotsFrozen', 'paused', 'pauses', 'jira', 'parent'].forEach(function (k) { cur[k] = JSON.parse(JSON.stringify(copy[k] == null ? (k === 'ended' || k === 'paused' || k === 'parent' ? null : cur[k]) : copy[k])); });
    Object.keys(cur.steps || {}).forEach(function (k) { var c = cur.steps[k] && cur.steps[k].child; if (c && retired.some(function (o) { return o[k] === c.process + '/' + c.id; })) retire(c); });
    /* Verified promotion first (4.0), so every run/3 branch below (migrations, pins, the living head) takes the copy's. */
    if (promote) { cur.format = FORMAT3; cur.features = []; if (PF.envelope.semver(copy.app)) cur.app = copy.app; cur.typesHash = o.typesHash; }
    /* A run/3's migration records come with the copy taken over (they sit before its steps). */
    if (cur.format === FORMAT3 && (copy.migrations || cur.migrations)) { if (Array.isArray(copy.migrations)) cur.migrations = JSON.parse(JSON.stringify(copy.migrations)); else delete cur.migrations; }
    /* A child pinned when it first started (linkChild) is in only the version that started it: the copy's pins win for the
       steps it pins, this version's stay for the rest, so a kept copy never lets a linked step fall back to the latest. */
    var cpins = copy.pins && copy.pins.children;
    if (cur.format === FORMAT3 && cpins && Object.keys(cpins).length) {
      var kids = Object.create(null), mine = cur.pins && cur.pins.children || {};
      Object.keys(mine).forEach(function (k) { kids[k] = mine[k]; });
      Object.keys(cpins).forEach(function (k) { kids[k] = JSON.parse(JSON.stringify(cpins[k])); });
      cur.pins = { children: kids };
      (copy.features || []).forEach(function (f) { addFeature(cur, f); });
    }
    /* Living runs (4.0): a kept copy never drops landed to-dos. Its head is kept, or this version's when it has none; an approval
       either made without counting the work lands back in review (PF.todos.markHolds), never quietly kept. */
    /* o.head (4.0): the head to keep, as the caller checked it (PF.todos.keepHead: a copy's head is kept only as far as its
       applications this run never landed are still authorized; '' keeps none). */
    var lv = cur.format !== FORMAT3 ? null : o && typeof o.head === 'string' ? (o.head ? { head: o.head } : null) : copy.living || cur.living;
    if (!lv) { delete cur.living; if (cur.features) cur.features = cur.features.filter(function (f) { return f !== PF.todos.FEATURE; }); dropCuts(cur, who, now); }
    /* A receipt (4.0 slice 6) stays with the head it was written on, and only on a run kept ended. */
    var rcpt = lv && lv.receipt ? lv.receipt : lv && o && typeof o.head === 'string' && copy.living && copy.living.head === lv.head ? copy.living.receipt : '';
    if (lv) { cur.living = rcpt && cur.ended ? { head: lv.head, receipt: rcpt } : { head: lv.head }; addFeature(cur, PF.todos.FEATURE); var lo = order3(cur); Object.keys(cur).forEach(function (k) { delete cur[k]; }); Object.keys(lo).forEach(function (k) { cur[k] = lo[k]; }); }
    if (cur.format === FORMAT3) { var re = withPins(cur); Object.keys(cur).forEach(function (k) { delete cur[k]; }); Object.keys(re).forEach(function (k) { cur[k] = re[k]; }); }
    /* Deviation marks record what happened in this run in either version, so keeping a copy keeps both versions' marks;
       they're complete only if both versions' were. */
    var marks = {};
    seenMarks.forEach(function (m) { Object.keys(m).forEach(function (k) { (Array.isArray(m[k]) ? m[k] : []).forEach(function (v) { var l = Object.prototype.hasOwnProperty.call(marks, k) ? marks[k] : (marks[k] = []); if (l.indexOf(v) < 0) l.push(v); }); }); });
    if (Object.keys(marks).length) cur.marks = marks; else delete cur.marks;
    if (cur.marksFrom !== 'start' || copy.marksFrom !== 'start') delete cur.marksFrom;
    var seen = {}, merged = cur.log.concat(copy.log).filter(function (l) { var k = l.at + '|' + l.by + '|' + l.what; if (seen[k]) return false; seen[k] = 1; return true; }).sort(function (x, y) { return x.at < y.at ? -1 : x.at > y.at ? 1 : 0; });
    cur.log = [];
    merged.forEach(function (l) { addLog(cur, l.by, l.at, l.what); });
    addLog(cur, who, now, 'Kept a conflict copy as the current version');
    if (hasSearch(cur) || hasSearch(copy)) { var amap = mapOf(cur); if (searchSteps(amap).length) searchRecover(cur, amap, who, now); }
  }

  /* ---------- Follow-ups: work a run turns up that outlives it ---------- */
  function addFollowUp(r, f, who, now) {
    var text = String(f.text || '').trim().slice(0, 300);
    if (!text) throw new Error('Say what needs doing.');
    if ((r.followUps || []).length >= 100) throw new Error('This run already has 100 follow-ups. Track the rest in Jira.');
    var item = { id: f.id || U.randomId(8), text: text, owner: String(f.owner || '').slice(0, 80), ticket: String(f.ticket || '').trim().slice(0, 120), step: f.step || '', from: f.from || '', by: who, at: now };
    (r.followUps = r.followUps || []).push(item);
    addLog(r, who, now, 'Follow-up: ' + text);
    return item;
  }
  function removeFollowUp(r, id, who, now) {
    var list = r.followUps || [], i = list.map(function (x) { return x.id; }).indexOf(id);
    if (i < 0) return;
    addLog(r, who, now, 'Removed follow-up: ' + list[i].text);
    list.splice(i, 1);
  }
  /* What a step's record says about how it went differently: a run's corrections and "done differently" answers, in
     checklist order (PF.corrections.forRun). */
  function corrections(r, map, notes) { return PF.corrections.forRun(notes ? Object.assign({}, r, { _notes: notes }) : r, map); }
  /* ---------- Pause and resume ---------- */
  /* A paused run keeps its answers but can't change until it's resumed. Timers stop; deadlines copied from another tool
     keep counting, because that tool doesn't pause. */
  function notPaused(r) { if (r.paused) throw new Error('The run is paused. Resume it first.'); }
  function pause(r, reason, who, now) {
    if (r.state !== 'running') throw new Error('Only a running run can be paused.');
    if (r.paused) return;
    if ((r.pauses || []).length >= 500) throw new Error('This run has been paused 500 times. End it and start a new one.');
    var why = String(reason || '').trim().slice(0, 120);
    if (!why) throw new Error('Say why the run is paused, so others know what it\'s waiting for.');
    r.paused = { by: who, at: now, reason: why };
    addLog(r, who, now, 'Paused the run: ' + why);
  }
  function resume(r, who, now) {
    if (!r.paused) return;
    (r.pauses = r.pauses || []).push({ from: r.paused.at, to: now, by: r.paused.by, reason: r.paused.reason });
    r.paused = null;
    addLog(r, who, now, 'Resumed the run');
  }
  /* Milliseconds between two moments, not counting time the run was paused. */
  function activeMs(r, fromIso, toMs) {
    var a = new Date(fromIso).getTime(), b = toMs, ms = Math.max(0, b - a);
    (r.pauses || []).concat(r.paused ? [{ from: r.paused.at, to: new Date(b).toISOString() }] : []).forEach(function (p) {
      var s1 = Math.max(a, new Date(p.from).getTime()), e1 = Math.min(b, new Date(p.to).getTime());
      if (e1 > s1) ms -= e1 - s1;
    });
    return Math.max(0, ms);
  }

  /* ---------- Schedule: at / due clock times on the run's day, or after a duration from the start ---------- */
  function schedule(r, map, nowMs) {
    var items = [], day = r.created;
    function when(fields) {
      if (fields.at) return { kind: 'at', ms: new Date(U.timeOnDayIn(fields.at, day, r.tz)).getTime() };
      if (fields.due) return { kind: 'due', ms: new Date(U.timeOnDayIn(fields.due, day, r.tz)).getTime() };
      if (fields.after && U.duration(fields.after) != null) return { kind: 'due', ms: new Date(r.created).getTime() + U.duration(fields.after) };
      return null;
    }
    map.phases.forEach(function (p, pi) {
      /* Conditions (2.1): work that isn't needed in this run has no time to keep. */
      var cond = !!p.when || p.steps.some(function (s) { return !!s.when; });
      if (cond && applies(r, map, pi).applies === false) return;
      p.steps.forEach(function (st) {
        if (cond && applies(r, map, pi, st).applies === false) return;
        var w = when(fieldsOf(r, st)); if (!w || isNaN(w.ms)) return;
        var a = r.steps[st.id], doneAt = a && (a.s === 'done' || a.s === 'na') ? new Date(a.at).getTime() : null;
        items.push({ what: 'step', id: st.id, title: M.shownText(st, M.valuesOf(r)), phase: p.title, kind: w.kind, ms: w.ms, doneAt: doneAt, status: status(w, doneAt) });
      });
      var g = p.gate, gw = g.fields && when(g.fields);
      if (gw && !isNaN(gw.ms)) { var gr = r.gates[g.id], gs = gateStatus(r, map, pi), gDone = (gs === 'passed' || gs === 'waived') && gr ? new Date(gr.at).getTime() : null;
        items.push({ what: 'gate', id: g.id, title: g.implicit ? 'Confirm ' + p.title : g.title, phase: p.title, kind: gw.kind, ms: gw.ms, doneAt: gDone, status: status(gw, gDone) }); }
    });
    function status(w, doneAt) {
      if (doneAt != null) return doneAt > w.ms && w.kind === 'due' ? 'done late' : 'done';
      if (nowMs > w.ms) return w.kind === 'due' ? 'late' : 'started?';
      if (w.ms - nowMs <= 15 * 60000) return 'soon';
      return 'upcoming';
    }
    return items.sort(function (x, y) { return x.ms - y.ms; });
  }

  /* ---------- Nested processes: a run.process step starts a linked child run ---------- */
  /* opts (run/3): { run: the child run itself, procOf, findRun }, so the pin is judged by PF.pins.childMatch. */
  /* ---------- Linked runs: decided when settled, marked when read (2.16, section 5.7.4) ---------- */
  var CHILD_HEIGHT = 16, CHILD_LINKS = 5000;
  function stepApplies(r, map, id) { var x = M.findStep(map, id); return !!x && applies(r, map, x.phaseIndex, x.step).applies !== false; }
  /* A Completed child stands only when every gate that applies is gateOk as read: '' or why its completion doesn't stand. */
  /* Every gate is asked for a new settlement; the folder pass (childMarks) asks only children with Jira searches, the only
     ones a read can reopen, so recorded parent answers stay as they were. */
  function childCheck(child) {
    if (!child || !child.ended || child.ended.outcome !== 'Completed') return '';
    var cmap; try { cmap = mapOf(child); } catch (e) { return ''; }
    for (var pi = 0; pi < cmap.phases.length; pi++) {
      var gs = gateStatus(child, cmap, pi);
      if (!gateOk(gs)) {
        var g = cmap.phases[pi].gate, reo = reopenedIn(child, cmap);
        if (reo) return 'its step "' + reo.text + '" was reopened when read' + (reo.stuck ? ' and that run\'s record is damaged' : '') + ', so its completion doesn\'t stand';
        return 'its gate "' + g.title + '" reads ' + gs + ' there, so its completion doesn\'t stand';
      }
    }
    return '';
  }
  function reopenedIn(child, cmap) {
    var ids = Object.keys(child.steps || {}).filter(function (k) { return child.steps[k] && child.steps[k].reopened; });
    if (!ids.length) return null;
    var x = M.findStep(cmap, ids[0]);
    return x ? { id: ids[0], text: M.shownText(x.step, M.valuesOf(child)), stuck: child.steps[ids[0]].reopened === 'stuck' } : null;
  }
  /* The folder pass (R.childMarks): a parent's done linked step whose loaded child says Completed but doesn't stand as read.
     It never changes a run; one level, by design. */
  function childMarks(runs) {
    var by = Object.create(null), out = [];
    (runs || []).forEach(function (r) { if (r && r.process && r.id) by[r.process + '/' + r.id] = r; });
    (runs || []).forEach(function (r) {
      if (!r || r._unrunnable || !r.snapshot) return;
      var map; try { map = mapOf(r); } catch (e) { return; }
      Object.keys(r.steps || {}).forEach(function (id) {
        var a = r.steps[id];
        if (!a || a.s !== 'done' || !a.child || a.child.retired || !stepApplies(r, map, id)) return;
        var c = by[a.child.process + '/' + a.child.id];
        if (!c || !c.ended || c.ended.outcome !== 'Completed') return;
        var why = childCheck(c);
        if (!why) return;
        var cmap; try { cmap = mapOf(c); } catch (e) { return; }
        var reo = reopenedIn(c, cmap), title = c.title || c.process;
        var text = 'settled by the ' + title + ' run (' + c.id + '), which says Completed, but ' + why + '. ' +
          (reo && reo.stuck ? 'That run can\'t be repaired here; start a new ' + c.process + ' run; this step stays as recorded' :
            reo ? 'Open that run and answer its step "' + reo.text + '" again with Done; this run then stands as recorded' : 'Open that run to check it');
        out.push({ process: r.process, run: r.id, step: id, child: c.process + '/' + c.id, childStep: reo ? reo.id : null, stuck: !!(reo && reo.stuck), text: text });
      });
    });
    return out;
  }
  /* R14-5: an upward edge from run at to its recorded parent p counts only when p's step still links exactly at, unretired,
     and applies. */
  function edgeHolds(at, p) {
    if (!at || !at.parent || !p || p._unrunnable || !p.snapshot) return false;
    var map; try { map = mapOf(p); } catch (e) { return false; }
    var x = M.findStep(map, at.parent.step);
    if (!x || x.step.type !== 'run.process') return false;
    var a = p.steps && p.steps[at.parent.step];
    if (!a || !a.child || a.child.retired || a.child.process !== at.process || a.child.id !== at.id) return false;
    return stepApplies(p, map, at.parent.step);
  }
  /* The link-time walk: up the new parent's own parent records, and level by level below the child through the loaded runs.
     '' or why linking would make a loop, too long a chain, or more links than Flightdeck reads. */
  function linkShape(r, child, findRun) {
    if (typeof findRun !== 'function') return '';
    var key = function (x) { return x.process + '/' + x.id; }, ck = key(child), up = [key(r)], at = r, reads = 0;
    if (ck === key(r)) return 'Linking that run would make a loop: it is this run. Link or start a different run.';
    while (at && at.parent && reads < CHILD_LINKS) {
      reads++;
      var p = findRun(at.parent.process + '/' + at.parent.id);
      if (!p || !edgeHolds(at, p)) break;
      if (key(p) === ck) return 'Linking that run would make a loop: the ' + (p.title || p.process) + ' run (' + p.id + ') is already above this one. Link or start a different run.';
      if (up.indexOf(key(p)) >= 0) break;
      up.push(key(p)); at = p;
    }
    /* Below the child: a depth-first walk that remembers each run's longest chain, so a cycle anywhere below is found
       (a run met again while still on the path) and the longest chain is measured, not the first one found. Each link is
       read once, within the 5,000-link budget; the walk stops as soon as a chain can't fit in 16. */
    var room = CHILD_HEIGHT - up.length, memo = Object.create(null), onPath = Object.create(null), why = '';
    var LONG = 'Linking that run would put more than 16 linked runs in one chain, or its linked runs loop. Link or start a run with fewer linked runs below it.';
    function height(c, k, d) {
      if (memo[k] != null) return memo[k];
      if (d > room) { why = LONG; return -1; }
      var h = 1, cmap = null;
      if (!c || !c.steps || !c.snapshot) { memo[k] = h; return h; }
      try { cmap = mapOf(c); } catch (e) { memo[k] = h; return h; }
      onPath[k] = 1;
      var ids = Object.keys(c.steps);
      for (var j = 0; j < ids.length; j++) {
        var a = c.steps[ids[j]];
        if (!a || !a.child || a.child.retired || !stepApplies(c, cmap, ids[j])) continue;
        if (++reads > CHILD_LINKS) { why = 'That run has more than 5,000 links below it, more than Flightdeck reads when linking. Link or start a different run.'; return -1; }
        var kk = a.child.process + '/' + a.child.id;
        if (up.indexOf(kk) >= 0) { why = 'Linking that run would make a loop: its linked runs lead back to the ' + (r.title || r.process) + ' run. Link or start a different run.'; return -1; }
        if (onPath[kk]) { why = 'Linking that run would make a loop: its linked runs lead back to each other below it. Link or start a different run.'; return -1; }
        var g = findRun(kk);
        if (!g) continue;
        var hh = height(g, kk, d + 1);
        if (hh < 0) return -1;
        if (hh + 1 > h) h = hh + 1;
        if (h > room) { why = LONG; return -1; }
      }
      onPath[k] = 0; memo[k] = h; return h;
    }
    var hc = height(child, ck, 1);
    if (hc < 0) return why;
    return hc > room ? LONG : '';
  }
  function linkChild(r, map, stepId, child, who, now, opts) {
    /* Linking records a run that already exists, so it's allowed while paused; starting one (in the app) isn't. */
    var x = M.findStep(map, stepId);
    if (!x) throw new Error('Unknown step.');
    if (r.state !== 'running') throw new Error('This run has ended.');
    if (x.step.type !== 'run.process') throw new Error('Only a "run another process" step starts a child run.');
    var nw = stepNeeded(r, map, stepId);
    if (nw) throw new Error(nw);
    /* Module results (3.0): the step must be able to count the version this run starts on, before anything changes. */
    if (opts && opts.run) { var cm = null; try { cm = mapOf(opts.run); } catch (e) { cm = null; } var rf = resultFit(r, x.step, cm, opts.run.version); if (rf) throw new Error(rf); }
    var a = r.steps[stepId] = r.steps[stepId] || { s: 'open' };
    var o = opts || {}, pinNow = childPin(r, stepId);
    /* A link whose run is here and fails the pin doesn't hold the step: a new run on the pin replaces it. One not visible yet
       (still syncing) still holds it. */
    var had = pinNow && a.child && typeof o.findRun === 'function' ? o.findRun(a.child.process + '/' + a.child.id) : null, offPin = !!had && !!PF.pins.childMatch(pinNow, had, o.procOf);
    if (a.child && childCurrent(r, x.step, a) && !a.child.failed && !offPin && !resultHeld(r, x.step, a)) throw new Error('This step already started a run.');
    if (a.child && a.child.retired && a.child.process === child.process && a.child.id === child.id) throw new Error(RETIRED);
    /* A run/2 parent never adopts a child made with Flightdeck 2.0 (review #1): offer a 2.0 run instead. */
    if (r.format !== FORMAT3 && isTwo(child)) throw new Error(LEGACY_CHILD);
    /* Loops and depth are decided when linking (5.7.4), for every checklist; existing links keep their settlement. */
    /* The walk reads the loaded child (its own links), not the link's descriptor. */
    var shape = linkShape(r, o.run || (typeof o.findRun === 'function' && o.findRun(child.process + '/' + child.id)) || child, o.findRun);
    if (shape) throw new Error(shape);
    /* A run/3 adopts only a run of the exact version its step is pinned to (folder and fingerprints), however it was found. */
    /* With no pin yet (the child process wasn't published when the run started), the step is pinned to the adopted run's
       verified version (PF.pins.pinOfRun); one that can't be verified is refused. */
    if (r.format === FORMAT3) {
      var use = pinNow || (child.pin && PF.pins.childOk(child.pin) ? child.pin : null);
      if (!use) { var po = PF.pins.pinOfRun(o.run, o.procOf); if (!po.pin) throw new Error(po.why); use = po.pin; child = Object.assign({}, child, { pin: use }); }
      var pm = PF.pins.childMatch(use, o.run, o.procOf); if (pm) throw new Error(pm);
    }
    if (a.child) {
      addLog(r, who, now, 'Replaced the ' + a.child.process + ' run for "' + x.step.text + '": ' + (a.child.retired ? 'its link was retired when a detail its condition tests changed' : a.child.failed ? 'it didn\'t complete' : resultHeld(r, x.step, a) ? 'it returned ' + (a.child.result || 'no result') : 'its details changed'));
      /* The old child's answer goes to history; the new child settles the step from scratch. */
      if (a.s !== 'open') { answer(r, stepId, { s: 'open' }); a = r.steps[stepId]; }
    }
    a.child = { process: child.process, id: child.id, inputs: child.inputs && typeof child.inputs === 'object' ? Object.assign({}, child.inputs) : childInputs(r, x.step) };
    /* run/3: the exact version the child runs, and the pin it follows (taken now when the child process wasn't published
       when this run started). */
    if (r.format === FORMAT3) {
      if (typeof child.folder === 'string' && child.folder) a.child.folder = child.folder;
      if (usesTeam(r) && child.teamPassed && typeof child.teamPassed === 'object') {
        var tp = {}; Object.keys(child.teamPassed).slice(0, 60).forEach(function (k) { var e = teamKey(k) ? teamEntry(child.teamPassed[k]) : null; if (e) tp[k] = e; });
        a.child.teamPassed = tp;
      }
      if (child.pin && PF.pins.childOk(child.pin) && !(r.pins && r.pins.children && Object.prototype.hasOwnProperty.call(r.pins.children, stepId))) {
        r.pins = r.pins || { children: {} }; r.pins.children = r.pins.children || {};
        r.pins.children[stepId] = JSON.parse(JSON.stringify(child.pin)); addFeature(r, 'pinned-children');
        var re = withPins(r); Object.keys(r).forEach(function (k) { delete r[k]; }); Object.keys(re).forEach(function (k) { r[k] = re[k]; });
      }
    }
    addLog(r, who, now, 'Started a ' + child.process + ' run for "' + x.step.text + '"');
    var conf = a.child.teamPassed ? Object.keys(a.child.teamPassed).filter(function (k) { return a.child.teamPassed[k].confirmed; }) : [];
    if (conf.length) addLog(r, who, now, 'Confirmed ' + conf.join(', ') + ' of that run as the team values it was meant to get (linked after it started)');
  }
  /* The run details a child run was started for: the step's ^details and what it carries. If any change, the child no longer counts. */
  /* The details a child run is started with: those named in carry:, or, without carry:, every parent detail the child's map
     also has (childContext). They and the step's own ^details are the child's inputs; `keys` limits them to a snapshot's. */
  /* Why a child of this process can't be started for the step: carry: names a detail the child's map doesn't have. */
  function childProblem(r, step, childContext) {
    /* 2.8: a step with a pass: line (PF.links). Its sources are checked by the parent's names, so a renamed source still
       waits for its own unresolved migration; carry: and pass: names the child lacks are refused before anything starts. */
    if (PF.links.has(step)) {
      step = effStep(r, step);
      /* The step's own ^details too: an asked or fixed target never makes a tied detail's open conversion go away. */
      var lw = consumption(r, PF.links.sources(step, Object.keys(r.details), childContext).concat(step.binds || []));
      if (lw) return lw;
      var st = PF.links.rows(step, Object.keys(r.details), childContext).stale.map(function (x) { return x.name; });
      return st.length ? 'The ' + fieldsOf(r, step).process + ' checklist has no run detail ' + st.join(', ') + ', so this step can\'t pass ' + (st.length > 1 ? 'them' : 'it') + ' on. Change this checklist or that one.' : null;
    }
    var waiting = consumption(r, Object.keys(childDetails(r, step, childContext)));
    if (waiting) return waiting;
    var miss = String(fieldsOf(r, step).carry || '').split(/[,\s]+/).filter(Boolean).filter(function (k) { return (childContext || []).indexOf(k) < 0; });
    return miss.length ? 'The ' + fieldsOf(r, step).process + ' checklist has no run detail ' + miss.join(', ') + ', so this step can\'t pass ' + (miss.length > 1 ? 'them' : 'it') + ' on. Change carry: or that checklist.' : null;
  }
  function childDetails(r, step, childContext) {
    if (PF.links.has(step)) return PF.links.values(r, effStep(r, step), childContext);
    var want = String(fieldsOf(r, step).carry || '').split(/[,\s]+/).filter(Boolean), out = {};
    if (!want.length) want = (childContext || []).filter(function (k) { return Object.prototype.hasOwnProperty.call(r.details, k); });
    want.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(r.details, k)) out[k] = r.details[k] || ''; });
    return out;
  }
  /* A retired link (2.1): saved as failed (so every path that skips a failed link skips it) and retired (so it says why). */
  function retire(link) { link.failed = true; link.retired = true; }
  var RETIRED = 'This step\'s linked run was retired when a detail its condition tests changed. Start or link a new run, or answer it yourself.';
  /* The run details a step's conditions and its phase's test (2.1). */
  function condFields(r, step) {
    if (!step || !r) return [];
    var map; try { map = mapOf(r); } catch (e) { return []; }
    var x = map && M.findStep(map, step.id);
    return x ? C.names(x.phase, x.step) : [];
  }
  function childInputs(r, step, snapshot) {
    var f = fieldsOf(r, step), want = snapshot ? Object.keys(snapshot) : String(f.carry || '').split(/[,\s]+/).filter(Boolean), out = {};
    if (!snapshot && !want.length) want = Object.keys(r.details);
    /* What the step itself produces (sets:) is its output, not something its child was started for. */
    var own = M.setNames(f.sets);
    (step.binds || []).concat(want).filter(function (k) { return own.indexOf(k) < 0; }).forEach(function (k) { if (Object.prototype.hasOwnProperty.call(r.details, k)) out[k] = r.details[k] || ''; });
    return out;
  }
  function childCurrent(r, step, a) {
    if (!a || !a.child) return false;
    var f = fieldsOf(r, step), own = M.setNames(f.sets), was = Object.create(null), now = childInputs(r, step, a.child.inputs);
    Object.keys(a.child.inputs || {}).forEach(function (k) { if (own.indexOf(k) < 0) was[k] = a.child.inputs[k]; });
    /* A different process, or carry: naming a detail the child wasn't started with, means it's not the run this step asks for. */
    if ((f.process || '') !== a.child.process) return false;
    if (String(f.carry || '').split(/[,\s]+/).filter(Boolean).some(function (k) { return !Object.prototype.hasOwnProperty.call(was, k); })) return false;
    /* 2.8: every detail pass: names as a source must be one the child was started from. */
    if (PF.links.has(step) && PF.links.parse(f.pass).entries.some(function (e) { return e.source === 'detail' && own.indexOf(e.from) < 0 && !Object.prototype.hasOwnProperty.call(was, e.from); })) return false;
    return Object.keys(now).concat(Object.keys(was)).every(function (k) { return (was[k] || '') === (now[k] || ''); });
  }
  /* The only way a step with a linked child is checked or blocked: by that exact child, current, once it has ended. */
  /* What the linked child means for its step: done only if it completed with the same values it was started with; blocked
     (and marked failed, so a new child can replace it) if it ended any other way or its carried values were changed. */
  /* The one verdict on whether this child run can stand for the step at all, whatever its details: '' or why not. A run/2
     parent never takes a child made with Flightdeck 2.0 (it offers a 2.0 run instead); a run/3 takes only a run on its pin
     (PF.pins.childMatch). Settlement (childVerdict, settleChild) and the step on screen both ask this, so they can't disagree. */
  function childHeld(r, stepId, child, procOf) {
    if (!child) return '';
    if (r.format !== FORMAT3) return isTwo(child) ? LEGACY_CHILD : '';
    return PF.pins.childMatch(childPin(r, stepId), child, procOf);
  }
  /* opts.noTeam: leave team rows out (orphan discovery: a link rebuilt by Link it has no record of them yet). */
  function childVerdict(r, step, a, child, procOf, opts) {
    if (!a || !a.child || !child || child.process !== a.child.process || child.id !== a.child.id || !child.ended) return null;
    if (childHeld(r, step.id, child, procOf)) return null;
    var carried = String(fieldsOf(r, step).carry || '').split(/[,\s]+/).filter(Boolean), missing = carried.filter(function (k) { return !Object.prototype.hasOwnProperty.call(child.details || {}, k); });
    if (missing.length) return { s: 'blocked', reason: 'The ' + child.process + ' run has no ' + missing.join(', ') + ' to carry, so it can\'t stand for this step' };
    if (PF.links.has(step)) return passVerdict(r, step, a, child, opts);
    /* A carried value the child migrated (its own record, from the carried text) is the same value; one still waiting there
       keeps this step open. */
    var cm = Array.isArray(child.migrations) ? child.migrations : [], held = false;
    var changed = Object.keys(a.child.inputs || {}).filter(function (k) {
      if (!Object.prototype.hasOwnProperty.call(child.details || {}, k) || (child.details[k] || '') === (a.child.inputs[k] || '')) return false;
      var m = cm.filter(function (x) { return x && x.path === 'details.' + k && x.from === a.child.inputs[k]; })[0];
      if (m && isOpen(m)) { held = true; return false; }
      return !(m && child.details[k] === (m.resolved ? m.resolved.value : m.result));
    });
    if (held) return null;
    if (changed.length) return { s: 'blocked', reason: 'The ' + child.process + ' run ended with ' + changed.map(function (k) { return k + ' "' + child.details[k] + '"'; }).join(', ') + ', not the ' + changed.join(', ') + ' it was started for' };
    if (child.ended.outcome !== 'Completed') return { s: 'blocked', reason: 'The ' + child.process + ' run ended: ' + child.ended.outcome };
    var cc = childCheck(child); if (cc) return { s: 'review', reason: 'The ' + (child.title || child.process) + ' run completed, but ' + cc + '. Open that run to check it. This step wasn\'t settled.' };
    return resultVerdict(r, step, child);
  }
  /* childVerdict for a step with a pass: line (2.8): each child detail is compared with what it was started from, through the
     step's rows (the child's own map says which names it has): a detail source with the parent's snapshot under the source's
     name, a fixed value with the value. Asked ones are the child's own. A value the child migrated from that text is the same. */
  /* A team row compares with the link's record of what the child was passed ({ text }, like a fixed value; { typed } is the
     child's own); with no record for it the step is held, never rebuilt from today's team values or the child (2.9). */
  function passVerdict(r, step, a, child, opts) {
    var cmap; try { cmap = mapOf(child); } catch (e) { return null; }
    var pmap; try { pmap = mapOf(r); } catch (e) { return null; }
    var inputs = a.child.inputs || {}, cm = Array.isArray(child.migrations) ? child.migrations : [], held = false, changed = [];
    var tp = a.child.teamPassed, noTeam = !!(opts && opts.noTeam);
    PF.links.rows(effStep(r, step), pmap.meta.context, cmap).rows.forEach(function (x) {
      var te = x.source === 'team' && !noTeam && tp && Object.prototype.hasOwnProperty.call(tp, x.name) ? teamEntry(tp[x.name]) : null;
      if (x.source === 'team' && !noTeam && !te) { held = true; return; }
      var was = x.source === 'detail' ? (Object.prototype.hasOwnProperty.call(inputs, x.from) ? inputs[x.from] || '' : null) : x.source === 'value' ? x.value : te && !te.typed ? te.text : null;
      if (was == null) return;
      if (!Object.prototype.hasOwnProperty.call(child.details || {}, x.name)) return;
      var now = child.details[x.name] || '';
      if (now === was) return;
      var m = cm.filter(function (y) { return y && y.path === 'details.' + x.name && y.from === was; })[0];
      if (m && isOpen(m)) { held = true; return; }
      if (m && now === (m.resolved ? m.resolved.value : m.result)) return;
      changed.push(x.name);
    });
    if (held) return null;
    if (changed.length) return { s: 'blocked', reason: 'The ' + child.process + ' run ended with ' + changed.map(function (k) { return k + ' "' + ((child.details || {})[k] || '') + '"'; }).join(', ') + ', not the ' + changed.join(', ') + ' it was started for' };
    if (child.ended.outcome !== 'Completed') return { s: 'blocked', reason: 'The ' + child.process + ' run ended: ' + child.ended.outcome };
    var cc = childCheck(child); if (cc) return { s: 'review', reason: 'The ' + (child.title || child.process) + ' run completed, but ' + cc + '. Open that run to check it. This step wasn\'t settled.' };
    return resultVerdict(r, step, child);
  }
  /* A Completed child, through what its step accepts (3.0): done with the result it returned, or held when the step doesn't
     accept it (the run completed its assessment; this step just can't count it). A step without accepts: is done. */
  function resultVerdict(r, step, child) {
    var acc = acceptsOf(r, step);
    if (!acc) return { s: 'done' };
    var res = resultOf(child), v = res ? res.value : '';
    if (res && res.conflict) return { s: 'review', reason: String(child.title || child.process).slice(0, 50) + ' says ^' + res.name + ' is ' + res.conflict.detail + ', but its decision ' + (res.conflict.decision ? 'says ' + res.conflict.decision : 'says nothing') + '. Correct that run first. This step wasn\'t settled.' };
    return acc.indexOf(v) >= 0 && v ? { s: 'done', result: v } : { s: 'held', result: v, reason: heldWords(child, v, acc) };
  }
  /* The only way a step with a linked child is checked or blocked: by that exact child, current, once it has ended. */
  function settleChild(r, map, id, child, who, now, procOf) {
    var x = M.findStep(map, id), a = r.steps[id];
    if (!x || !a || !a.child || !child || child.process !== a.child.process || child.id !== a.child.id) throw new Error('That isn\'t the run linked to this step.');
    if (a.child.retired) throw new Error(RETIRED);
    var nw = stepNeeded(r, map, id);
    if (nw) throw new Error(nw);
    var held = childHeld(r, id, child, procOf); if (held) throw new Error(held);
    if (!childCurrent(r, x.step, a)) throw new Error('The linked run was for different details.');
    var v = childVerdict(r, x.step, a, child, procOf);
    if (!v) throw new Error('The linked run hasn\'t ended yet.');
    if (v.s === 'review') throw new Error(v.reason);
    if (v.result != null) return settleResult(r, map, x, child, v, who, now);
    if (v.s === 'done') done(r, map, id, who, now, { _child: child.id });
    else if (a.s === 'blocked') { a.child.failed = true; addLog(r, who, now, v.reason + '; a new run can replace it'); }
    else { block(r, map, id, v.reason, who, now); r.steps[id].child.failed = true; }
    return v.s;
  }
  /* Settling a step that accepts results (3.0): the result is recorded on the link and imported (sets: <detail>=result) with
     where it came from; a result it doesn't accept holds the step, the link kept, so a new run can replace it. A gate that
     approved this phase goes to review: a new result is a change, even when it reads the same. */
  function settleResult(r, map, x, child, v, who, now) {
    var id = x.step.id, g = r.gates[map.phases[x.phaseIndex].gate.id], was = r.steps[id], ans = answerOf(child);
    /* The same answer settled again changes nothing (no answer, no review). */
    if (was && was.child && was.child.answer === ans && was.child.result === v.result && (v.s === 'done' ? was.s === 'done' : was.s === 'blocked' && was.reason === v.reason)) return v.s;
    if (v.s === 'done') done(r, map, id, who, now, { _child: child.id });
    else if (r.steps[id].s !== 'blocked' || r.steps[id].reason !== v.reason) block(r, map, id, v.reason, who, now);
    r.steps[id].child.result = v.result; r.steps[id].child.answer = ans;
    M.setsOf(fieldsOf(r, x.step).sets).forEach(function (b) {
      if (b.from !== 'result' || map.meta.context.indexOf(b.name) < 0 || String(r.details[b.name] || '') === v.result) return;
      setDetail(r, map, b.name, v.result, who, now, id);
      addLog(r, who, now, 'Set ' + b.name + ': ' + (v.result || '(no result)') + ', from the ' + (child.title || child.process) + ' run (' + child.id + ')');
    });
    if (g && (g.s === 'passed' || g.s === 'waived')) r.gates[map.phases[x.phaseIndex].gate.id] = { s: 'review', was: g.s, by: g.by, at: g.at, reason: 'A linked run returned a new result', approved: g.approved };
    return v.s;
  }
  /* Why a linked step is held for want of its team record, or '': a link written without one (Link it on a lost link). */
  function teamUnrecorded(r, step, a) {
    if (!a || !a.child || !PF.links.has(step)) return '';
    var tp = a.child.teamPassed, gone = PF.links.parse(fieldsOf(r, step).pass).entries.filter(function (e) { return e.source === 'team' && !(tp && Object.prototype.hasOwnProperty.call(tp, e.name) && teamEntry(tp[e.name])); });
    return gone.length ? 'Flightdeck can\'t tell whether this run kept the team value' + (gone.length > 1 ? 's ' : ' ') + gone.map(function (e) { return e.team; }).join(', ') + ' it was passed.' : '';
  }
  /* What a parent's step should become, given its child run: done when the child completed, blocked if it ended otherwise. */
  function childOutcome(child) {
    if (!child || !child.ended) return null;
    return child.ended.outcome === 'Completed' ? (childCheck(child) ? 'review' : 'done') : 'blocked';
  }

  /* The pin a run/3's {run.process} step follows, or null. */
  function childPin(r, stepId) { return r && r.format === FORMAT3 && r.pins && r.pins.children && Object.prototype.hasOwnProperty.call(r.pins.children, stepId) ? r.pins.children[stepId] : null; }
  /* The one child-pin verdict (PF.pins.childMatch) for a run/3's step: '' or why the child can't stand for it. */
  function childPinProblem(r, stepId, c, procOf) { return r && r.format === FORMAT3 ? PF.pins.childMatch(childPin(r, stepId), c, procOf) : ''; }
  /* A child run made with Flightdeck 2.0 (run/3), or one this copy reads by name only: a run/2 parent never follows it. */
  function isTwo(child) { return !!child && (child.format === FORMAT3 || (!!child._unrunnable && child._needs != null)); }
  var LEGACY_CHILD = 'That run was made with Flightdeck 2.0, which an older Flightdeck recording this run would read by name only. Start it as a Flightdeck 2.0 run instead.';
  var LEGACY_LINK = '"<step>" is linked to a run made with Flightdeck 2.0, which an older Flightdeck would read by name only. Start it as a Flightdeck 2.0 run first.';
  /* The steps of a run/2 parent linked to a run/3 child (never written by 2.0; a hand-made link): [{ step, text, child, legacy }].
     findRun(key): a loaded run by process/id. */
  function legacyLinks(r, findRun) {
    if (!r || r.format === FORMAT3) return [];
    var map = mapOf(r), out = [];
    Object.keys(r.steps || {}).forEach(function (sid) {
      var a = r.steps[sid], c = a && a.child && findRun(a.child.process + '/' + a.child.id), x = map && M.findStep(map, sid);
      if (c && isTwo(c) && a.s !== 'done' && a.s !== 'na') out.push({ step: sid, text: x ? x.step.text : sid, child: c, legacy: true });
    });
    return out;
  }
  /* "Start it as a Flightdeck 2.0 run" (review #1, R2-4): a run/3 on the same /1 version as a run/2 parent whose linked child
     needs Flightdeck 2.0, chosen by a person. Its details and roles are copied (like Plan another like this), its answers
     aren't; its children are pinned now (o.pins, from PF.pins.atStart). pub: the old run's own version. */
  function continuation(old, pub, o) {
    if (old.format === FORMAT3) throw new Error('This run was already made with Flightdeck 2.0.');
    if (!pub || !pub.info || pub.info.folder !== old.folder) throw new Error('The new run must use the same version as this one (v' + old.version + ').');
    var details = {}, roles = {};
    Object.keys(old.details || {}).forEach(function (k) { details[k] = old.details[k]; });
    Object.keys(old.roles || {}).forEach(function (k) { roles[k] = old.roles[k]; });
    var title = String(old.title || pub.map.meta.title).replace(/ \(continued\)$/, '').slice(0, 88) + ' (continued)';
    var n = create(pub, { id: o.id, title: title, details: details, roles: roles, by: o.by, session: o.session, now: o.now, tz: o.tz, workflows: o.workflows, app: o.app, explicit: true, pins: o.pins });
    addLog(n, o.by, o.now, 'Continued from run ' + old.process + '/' + old.id + ', made with an older Flightdeck');
    return n;
  }
  /* The old parent's step, once its continuation is saved: Blocked, "Continued in run <key>", an answer every copy reads. */
  function continued(old, map, stepId, n, who, now) { return block(old, map, stepId, 'Continued in run ' + n.process + '/' + n.id, who, now); }

  /* ---------- Across runs: rotation history, and the Flight plan's analytics (an adapter over PF.insights) ---------- */
  function rotation(runs, processId) {
    var grid = Object.create(null), roles = [];
    runs.filter(function (r) { return r.process === processId && r.state !== 'cancelled' && !isTest(r); }).forEach(function (r) {
      Object.keys(r.roles || {}).forEach(function (ro) {
        var p = r.roles[ro]; if (!p) return;
        if (roles.indexOf(ro) < 0) roles.push(ro);
        var c = (grid[p] = grid[p] || Object.create(null))[ro] = grid[p][ro] || { count: 0, last: '' };
        c.count++; if (r.created > c.last) c.last = r.created;
      });
    });
    return { roles: roles.sort(), grid: grid };
  }
  /* The Flight plan's numbers for one publication folder, from PF.insights (docs/design.md section 23): typical phase times,
     the typical completed run and the steps that most often go off-script, each counted once per run against its own
     denominator. A folder is required: versions are never pooled. Runs still going count, since the flight plan shows a
     version as it's being flown. input: the runs, or PF.insights' input. */
  function analytics(input, processId, folder, now) {
    if (!folder) throw new Error('Analytics are for one publication folder; versions are never pooled.');
    var res = PF.insights.forProcess(Array.isArray(input) ? { runs: input } : input, processId, { folder: folder, now: now, includeRunning: true });
    var deviated = res.steps.filter(function (s) { return s.offScript.hits > 0; }).map(function (s, i) {
      return { id: s.id, text: s.text, phase: s.phase, offScript: s.offScript.hits, n: s.offScript.n, q: s.offScript.q, blocked: s.blocked.hits, redone: s.redone.hits, na: s.na.hits, differently: s.differently.hits, at: i };
    }).sort(function (a, b) { return b.offScript - a.offScript || a.at - b.at; });
    /* Every number keeps its qualifications (q: what it counted and what it left out, and why), and the runs left out of
       everything and a load still under way are passed on, so the flight plan says what the numbers don't include. */
    return { runs: res.runs.n, ended: res.runs.n - res.runs.running, running: res.runs.running, medianMs: res.duration.median, completed: res.duration.n, durationQ: res.duration.q,
      phasesById: res.phases.map(function (p) { return { id: p.id, medianMs: p.median, n: p.n, of: p.of, q: p.q }; }),
      deviated: deviated, steps: deviated.slice(0, 10), notes: res.notes, excluded: res.excluded.map(function (e) { return e.text; }), final: res.final };
  }

  /* o.receipt (4.0 slice 6): a living run ends with the receipt record its recorder wrote (PF.receipts), named in living in
     the same save that sets ended. Everything is checked before anything is set. */
  function end(r, map, outcome, who, whoName, now, o) {
    if (outcome === 'Completed' && !allGatesOk(r, map)) throw new Error('Pass or waive every gate before ending as Completed.');
    if (['Completed', 'Stopped early', 'Cancelled'].indexOf(outcome) < 0) throw new Error('Unknown outcome.');
    var rc = o && o.receipt != null ? o.receipt : null;
    if (rc != null && !(r.living && PF.todos.cleanLiving({ head: r.living.head, receipt: rc }))) throw new Error('That receipt can\'t be named by this run, so it wasn\'t ended.');
    if (r.paused) resume(r, who, now);
    if (rc != null) r.living = { head: r.living.head, receipt: rc };
    r.ended = { outcome: outcome, by: who, byName: whoName, at: now };
    r.state = outcome === 'Completed' ? 'completed' : outcome === 'Cancelled' ? 'cancelled' : 'stopped';
    addLog(r, who, now, 'Ended the run: ' + outcome);
  }

  /* ---------- Reading for people ---------- */
  function myNext(r, map, personId) {
    if (!personId || r.state !== 'running') return null;
    var mine = Object.keys(r.roles).filter(function (k) { return r.roles[k] === personId; });
    var rec = r.recorder.person === personId, out = null;
    M.steps(map).some(function (x) {
      if (!phaseOpen(r, map, x.phaseIndex) || answered(r, x.step) || applies(r, map, x.phaseIndex, x.step).applies !== true) return false;
      var assigned = x.step.roles.some(function (ro) { return mine.indexOf(ro) >= 0; });
      if (assigned || (rec && !x.step.roles.length)) { out = x; return true; }
      return false;
    });
    return out;
  }
  /* What the run screen points at next, from the same rules as the headline: a blocked step, a gate to review, failed or
     ready, else the next unanswered step of the open phase (one assigned to this person first; a step everyone can do counts
     for the recorder). Parallel tracks each say what's next in them. It depends on the run, never on what someone is looking at. */
  function nextUp(r, map, personId, opts) {
    var hl = headline(r, map, opts);
    if (r.ended) return { kind: 'ended', hl: hl };
    if (r.paused) return { kind: 'paused', hl: hl };
    if (hl.step) { var bx = M.findStep(map, hl.step); return { kind: 'blocked', hl: hl, step: bx ? bx.step : null, phaseIndex: bx ? bx.phaseIndex : 0 }; }
    if (hl.gate) {
      var gi = -1; map.phases.forEach(function (p, i) { if (p.gate.id === hl.gate) gi = i; });
      return { kind: 'gate', hl: hl, gate: map.phases[gi].gate, phaseIndex: gi, status: gateStatus(r, map, gi) };
    }
    if (hl.phase == null) return { kind: 'complete', hl: hl };
    var p = map.phases[hl.phase], mine = Object.keys(r.roles).filter(function (k) { return r.roles[k] === personId; }), rec = !!personId && r.recorder.person === personId;
    var waiting = p.steps.filter(function (s) { var a = r.steps[s.id]; return !answered(r, s) && !(a && a.s === 'blocked') && applies(r, map, hl.phase, s).applies === true; });
    var forMe = waiting.filter(function (s) { return s.roles.some(function (ro) { return mine.indexOf(ro) >= 0; }) || (rec && !s.roles.length); })[0];
    /* The recorder reads the list in order; anyone else is pointed at their own work first. */
    var step = (rec ? waiting[0] : forMe || waiting[0]) || null;
    var tracks = (p.tracks || []).map(function (t) {
      var ts = waiting.filter(function (s) { return s.track === t.id; });
      return { track: t, left: ts.length, step: ts[0] || null, people: t.roles.map(function (ro) { return r.roles[ro] || ''; }).filter(Boolean) };
    });
    var track = step && step.track ? (p.tracks || []).filter(function (t) { return t.id === step.track; })[0] || null : null;
    return { kind: 'step', hl: hl, step: step, phaseIndex: hl.phase, left: phaseInfo(r, map, hl.phase).left, mine: !!forMe, track: track, tracks: tracks };
  }
  /* A paused run as it stands apart from the pause: where it will go on from. */
  function unpaused(r) { var c = {}; Object.keys(r).forEach(function (k) { if (k !== 'paused') c[k] = r[k]; }); return c; }
  /* A run as a row of marks (4.6): one for each step this run needs and each named gate, in order. s: 'done', 'now' (the
     one place the run is at) or 'left'; gate: a gate's mark; first: the first of its phase. Past max marks the row keeps its
     length and shows the share done, so it says how far along a long run is and never how many steps. */
  function marks(r, map, max) {
    var nx = nextUp(r.paused ? unpaused(r) : r, map, ''), out = [], at = nx.step ? nx.step.id : null, gate = nx.kind === 'gate' ? nx.gate.id : null;
    map.phases.forEach(function (p, pi) {
      var n = out.length;
      p.steps.forEach(function (s) {
        if (applies(r, map, pi, s).applies === false) return;
        out.push({ s: s.id === at ? 'now' : answered(r, s) ? 'done' : 'left' });
      });
      if ((!p.gate.implicit || p.gate.id === gate) && !(phaseInfo(r, map, pi).skipped)) out.push({ s: p.gate.id === gate ? 'now' : gateOk(gateStatus(r, map, pi)) ? 'done' : 'left', gate: true });
      if (n && out[n]) out[n].first = true;
    });
    if (!max || out.length <= max) return out;
    var now = out.map(function (x) { return x.s; }).indexOf('now'), done = out.filter(function (x) { return x.s === 'done'; }).length;
    var full = done === out.length, k = full ? max : Math.min(max - 1, Math.floor((now >= 0 ? now : done) / out.length * max)), few = [];
    for (var i = 0; i < max; i++) few.push({ s: i < k ? 'done' : i === k && now >= 0 ? 'now' : 'left' });
    return few;
  }
  /* How a run stands for the person reading (4.6), one word for every list: { s, who }. need: it waits on them; wait: on who;
     stuck: a blocked step or a failed gate; pause; done; stop: ended any other way. */
  function standing(r, map, personId) {
    if (r.ended) return { s: r.ended.outcome === 'Completed' ? 'done' : 'stop', who: '' };
    if (r.paused) return { s: 'pause', who: '' };
    var nx = nextUp(r, map, personId);
    if (nx.hl.s === 'stopped') return { s: 'stuck', who: '' };
    if (personId && r.recorder.person === personId) return { s: 'need', who: personId };
    /* Until someone picks a handoff up, it's them everyone waits for, whoever does the step. */
    if (!r.recorder.session) return { s: 'wait', who: r.recorder.person || '' };
    if (personId && myNext(r, map, personId)) return { s: 'need', who: personId };
    var who = nx.step ? nx.step.roles.map(function (ro) { return r.roles[ro]; }).filter(Boolean)[0] : '';
    return { s: 'wait', who: who || r.recorder.person || '' };
  }
  /* After a step is answered, the next one to work on in the same phase: the first unanswered, unblocked step after it,
     then any earlier one still open. Null when the phase has nothing left but its gate. */
  function nextInPhase(r, map, id) {
    var x = M.findStep(map, id); if (!x) return null;
    var steps = map.phases[x.phaseIndex].steps, i = steps.map(function (s) { return s.id; }).indexOf(id);
    var open = function (s) { var a = r.steps[s.id]; return !answered(r, s) && !(a && a.s === 'blocked') && applies(r, map, x.phaseIndex, s).applies === true; };
    return steps.slice(i + 1).filter(open)[0] || steps.slice(0, i).filter(open)[0] || null;
  }
  function totals(r, map) { var d = 0, n = 0; map.phases.forEach(function (p, pi) { var i = phaseInfo(r, map, pi); d += i.done; n += i.total; }); return { done: d, total: n }; }
  function describe(o) { return Object.keys(o || {}).map(function (k) { return k + ' ' + (o[k] || '(not set)'); }).join(', '); }

  /* Plain text for a Jira comment. Leaves out notes' attachments and file paths. */
  /* reportOf (optional): stepId → where a done step's answer came from ('' for none), with reportOf.lines: one line per
     report on the run (PF.reports.lines). */
  function receipt(r, map, nameOf, now, notes, statusOf, fuStatusOf, reportOf) {
    var h = headline(r, map), lines = [];
    lines.push((isTest(r) ? 'Flightdeck receipt (TEST RUN): ' : 'Flightdeck receipt: ') + r.title);
    lines.push('Process: ' + map.meta.title + ' (' + (isTest(r) ? 'test run on staged v' + r.version + ', not a published version' : 'v' + r.version) + ')');
    var det = map.meta.context.filter(function (f) { return r.details[f]; }).map(function (f) { return f + ': ' + shown(r, map, 'details.' + f, r.details[f]); }).join(' · ');
    if (det) lines.push(det);
    lines.push('Status: ' + (r.ended ? h.text : 'In progress. ' + h.text));
    var roles = map.meta.roles.filter(function (ro) { return r.roles[ro]; }).map(function (ro) { return ro + ': ' + nameOf(r.roles[ro]); }).join(' · ');
    if (roles) lines.push('Roles: ' + roles);
    lines.push('Started ' + U.when(r.created) + ' · captured ' + U.when(now) + ' · run ' + r.id, '');
    /* Conditions (2.1): what wasn't needed, with why, in one short block after the phases. */
    var notNeeded = [];
    map.phases.forEach(function (p, pi) {
      var g = p.gate, gr = r.gates[g.id], st = gateStatus(r, map, pi);
      if (st === 'skipped') { lines.push(p.title + ' (not needed)', ''); notNeeded.push(p.title + ' (phase): ' + applies(r, map, pi).why); return; }
      lines.push(p.title);
      p.steps.forEach(function (s) {
        var ap = applies(r, map, pi, s);
        if (ap.applies === false) { notNeeded.push(M.shownText(s, M.valuesOf(r)) + ': ' + ap.why); return; }
        var a = r.steps[s.id], word = ap.applies === null ? 'WAITING - ' + ap.why : !a ? 'NOT CHECKED' : a.s === 'done' ? 'DONE' : a.s === 'na' ? 'N/A' : a.s === 'blocked' ? 'BLOCKED - ' + a.reason : a.s === 'recheck' ? 'RE-CHECK - ' + a.reason : 'NOT CHECKED';
        var from = reportOf && a && a.s === 'done' ? reportOf(s.id) : '';
        lines.push('  [' + word + '] ' + M.shownText(s, M.valuesOf(r)) + (from ? ' (' + from + ')' : '') + (a && a.differently ? ' (done differently: ' + a.differently.note + ')' : ''));
        if (a && a.s === 'done' && a.values) { evidenceFor(r, s).list.forEach(function (d) { if (!a.values[d.name]) return; lines.push('      ' + (d.system && d.name === 'searchId' ? 'Search: ' + String(a.values[d.name]).replace(/^sha256:/, '').slice(0, 8) : d.label + ': ' + shown(r, map, 'steps.' + s.id + '.values.' + d.name, a.values[d.name]))); }); }
      });
      var gw = st === 'passed' ? 'PASSED' : st === 'waived' ? 'WAIVED - ' + gr.reason : st === 'failed' ? 'FAILED - ' + gr.reason : st === 'review' ? 'NEEDS REVIEW' : 'NOT PASSED';
      lines.push('  Gate: ' + g.title + ' [' + gw + ']' + (gr && gr.by && (st === 'passed' || st === 'waived') ? ' by ' + nameOf(gr.by) + ' ' + U.hm(gr.at) : ''), '');
    });
    if (notNeeded.length) { lines.push('Not needed in this run'); notNeeded.forEach(function (x) { lines.push('  - ' + x); }); lines.push(''); }
    if ((r.pauses || []).length) { lines.push('Pauses'); r.pauses.forEach(function (p) { lines.push('  ' + U.hm(p.from) + '-' + U.hm(p.to) + ' ' + nameOf(p.by) + ': ' + p.reason); }); lines.push(''); }
    var reps = reportOf && reportOf.lines ? reportOf.lines : [];
    if (reps.length) { lines.push('Reports · ' + reps.length); reps.forEach(function (x) { lines.push('  - ' + x); }); lines.push(''); }
    /* Follow-ups, with what became of each when the caller knows the decisions (fuStatusOf). */
    var fus = r.followUps || [];
    if (fus.length) { lines.push('Follow-ups'); fus.forEach(function (f) { lines.push('  - ' + f.text + (f.owner ? ' (' + nameOf(f.owner) + ')' : '') + (f.ticket ? ' [' + f.ticket + ']' : '') + (fuStatusOf ? ' · ' + fuStatusOf(f) : '')); }); lines.push(''); }
    /* Corrections, with where each stands (the caller knows the decisions; a run on its own says Open or One-off). */
    var cor = corrections(r, map, notes);
    if (cor.length) {
      lines.push('Corrections · ' + cor.length);
      cor.forEach(function (c) {
        lines.push('  - ' + (c.stepText || 'Step ' + c.step) + ' [' + (statusOf ? statusOf(c) : c.oneOff ? 'One-off' : 'Open') + '] ' + nameOf(c.by) + ' ' + U.hm(c.at));
        if (c.change && c.change.op !== 'describe' && c.from) lines.push('      Checklist said: ' + c.from);
        if (c.proposed) lines.push('      Suggested: ' + c.proposed);
        if (c.why) lines.push('      ' + (c.change && c.change.op === 'describe' ? 'Problem' : 'Why') + ': ' + c.why);
        if (c.happened) lines.push('      What happened: ' + c.happened);
      });
      lines.push('');
    }
    var exceptions = r.log.filter(function (l) { return /^(Blocked|Waived|Failed|Took over|Changed)/.test(l.what); });
    if (exceptions.length) { lines.push('Exceptions'); exceptions.forEach(function (l) { lines.push('  ' + U.hm(l.at) + ' ' + nameOf(l.by) + ': ' + l.what); }); lines.push(''); }
    var noteCount = (notes || []).length;
    if (noteCount) lines.push(noteCount + ' note' + (noteCount === 1 ? '' : 's') + ' in Flightdeck.');
    return lines.join('\n').replace(/\n+$/, '');
  }

  /* run/3's fields in the frozen order (test/fixtures/v2): the envelope, then the version's fingerprints, then the rest as run/2. */
  var ORDER3 = ['format', 'features', 'app', 'id', 'process', 'version', 'folder', 'mapHash', 'typesHash', 'title', 'category', 'snapshot', 'types', 'payload', 'living'];
  function order3(r) {
    var out = {};
    ORDER3.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(r, k)) out[k] = r[k]; });
    Object.keys(r).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(out, k)) out[k] = r[k]; });
    return out;
  }
  function valid(o) { return !!o && (o.format === FORMAT || o.format === FORMAT3) && typeof o.id === 'string' && RUN_ID.test(o.id) && typeof o.snapshot === 'string' && !!o.steps && !!o.gates && !!o.recorder; }

  /* Runs come from a shared folder anyone can edit, so keep only values the app understands. */
  /* Without a prototype, so a state named like an inherited property (constructor, toString) is never a state. */
  var STEP_STATES = Object.assign(Object.create(null), { done: 1, na: 1, blocked: 1, recheck: 1, open: 1 }), GATE_STATES = Object.assign(Object.create(null), { passed: 1, waived: 1, failed: 1, review: 1 });
  var RUN_STATES = { running: 1, completed: 1, stopped: 1, cancelled: 1 }, OUTCOMES = { Completed: 1, 'Stopped early': 1, Cancelled: 1 };
  /* An outcome is exactly one of these as text: a list or a number that reads as one when made into text isn't. */
  function outcomeOk(v) { return typeof v === 'string' && Object.prototype.hasOwnProperty.call(OUTCOMES, v); }
  function str(v, max) { return typeof v === 'string' ? v.slice(0, max || 200) : ''; }
  /* A time in a run: exactly the form Flightdeck writes (toISOString: YYYY-MM-DDTHH:mm:ss.sssZ, a six-digit signed year
     outside 0000-9999), a real calendar time within the date range. Every copy since 1.10 writes only this; anything else
     (a bare number, a date alone, an offset, no milliseconds) is no time, as the pack reader reads it too (4.0, NB). */
  var ISO_TIME = /^(\d{4}|[+-]\d{6})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  function isoOrNull(v) { if (typeof v !== 'string' || !ISO_TIME.test(v)) return null; var d = new Date(v); return !isNaN(d) && d.toISOString() === v ? v : null; }
  /* A child's input snapshot keeps every run-detail name a map can declare, so nothing it was started for is lost on reload. */
  function inputsOf(o) { var c = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 60).forEach(function (k) { if (/^[\w-]{1,120}$/.test(k)) c[k] = str(o[k], 300); }); return c; }
  function values(o) { var c = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 120).forEach(function (k) { if (/^[\w-]{1,40}$/.test(k)) c[k] = str(o[k], 300); }); return c; }
  function stamp(o) { return o && typeof o === 'object' && isoOrNull(o.at) ? { by: str(o.by, 80), at: o.at } : undefined; }
  /* Every field a run file holds as this copy writes it. Anything else, or a state this copy doesn't know, came from a newer
     Flightdeck: sanitize would drop it, so a save from here would erase it. */
  var NEWER = 'This run uses checklist features this copy of Flightdeck doesn\'t understand. Update Flightdeck to run it.';
  var KNOWN = {
    run: 'format id process version folder mapHash title category snapshot types details roles recorder followUps shotsFrozen jira pauses paused lineage state created createdBy tz steps gates fields log ended rev savedAt savedBy marksFrom marks parent',
    recorder: 'person session handoff', handoff: 'from rev at', step: 's by at reason started deadline differently values child history reopened', history: 's by at reason differently values fields',
    gate: 's by at reason was approved', ended: 'outcome by byName at', paused: 'by at reason', pause: 'from to by reason', child: 'process id inputs failed', parent: 'process id step inputs',
    followUp: 'id text owner ticket step from by at', log: 'at by what', deadline: 'at by set', differently: 'note by at', started: 'by at',
    workflow: 'statuses transitions invalid', transition: 'from to fields', jiraField: 'name hint source options'
  };
  KNOWN.run3 = KNOWN.run + ' features app typesHash payload pins migrations test stage searchSites searchGen searchRec living';
  KNOWN.step3 = KNOWN.step + ' skill loop todos'; KNOWN.gate3 = KNOWN.gate + ' todos'; KNOWN.history3 = KNOWN.history + ' skill loop'; KNOWN.child3 = KNOWN.child + ' folder retired teamPassed result answer'; KNOWN.parent3 = KNOWN.parent + ' folder item';
  KNOWN.pins = 'children'; KNOWN.skillSeen = 'id rev sha snapshot';
  Object.keys(KNOWN).forEach(function (k) { var o = {}; KNOWN[k].split(' ').forEach(function (f) { o[f] = 1; }); KNOWN[k] = o; });
  var HEX64 = /^[0-9a-f]{64}$/;
  /* Why a run/3 can't be read in full here, or '': a top-level field this copy doesn't know, or a payload it can't check (a pin
     or extension it doesn't have). Such a run is listed by name only, like a newer major, never sanitized and saved. */
  function unknown3(o) {
    var extra = Object.keys(o).filter(function (f) { return !Object.prototype.hasOwnProperty.call(KNOWN.run3, f) && f[0] !== '_'; })[0];
    if (extra != null) return 'The run has "' + String(extra).slice(0, 40) + '".';
    var p = o.payload, obj = function (v) { return !!v && typeof v === 'object' && !Array.isArray(v); };
    /* Every run/3 says its features and its types fingerprint; one without is no run/3 this copy wrote. */
    if (!Array.isArray(o.features) || !(typeof o.typesHash === 'string' && /^[0-9a-f]{8}$/.test(o.typesHash))) return 'It doesn\'t say its features and step types as a 2.0 run does.';
    /* A run/3 on a /1 version (an explicit 2.0 run) has no payload: its version's is implied. */
    if (p != null) {
      if (!obj(p) || !(typeof p.map === 'string' && HEX64.test(p.map)) || !(typeof p.types === 'string' && HEX64.test(p.types)) || !obj(p.images) || !obj(p.extensions) || !obj(p.pins)) return 'Its payload isn\'t one this copy reads.';
      if (Object.keys(p).some(function (k) { return ['map', 'types', 'images', 'extensions', 'pins'].indexOf(k) < 0; })) return 'Its payload isn\'t one this copy reads.';
      if (Object.keys(p.images).some(function (k) { return !(typeof p.images[k] === 'string' && HEX64.test(p.images[k])); })) return 'Its payload isn\'t one this copy reads.';
      if (Object.keys(p.extensions).length) return 'It holds extensions.';
      if (!PF.pins.shapeOk(p.pins)) return 'It pins versions in a way this copy doesn\'t read.';
    }
    /* Its own pins: children only, each a pin this copy reads. */
    if (o.pins != null && (!obj(o.pins) || Object.keys(o.pins).some(function (k) { return k !== 'children'; }) || !PF.pins.shapeOk({ children: o.pins.children || {} }))) return 'It pins versions in a way this copy doesn\'t read.';
    return '';
  }
  /* The Flightdeck a run/3 this copy can't fully read needs: its writer's own version when that's 2.0 or later, else 2.0. */
  function needs3(o) { var m = /^(\d+)\.(\d+)\.\d+/.exec(typeof o.app === 'string' ? o.app : ''); return m && +m[1] >= 2 ? m[1] + '.' + m[2] : '2.0'; }
  var MARKS = { blocked: 1, recheck: 1, na: 1, differently: 1 };
  function folderOk(f) { return typeof f === 'string' && !!PF.publish.versionOf(f); }
  function newer(o) {
    var why = '';
    function obj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
    /* Names starting with "_" are this window's own bookkeeping, never saved, so they're no sign of a newer copy. */
    function look(v, kind, where) {
      if (why || !obj(v)) return;
      var extra = Object.keys(v).filter(function (f) { return !Object.prototype.hasOwnProperty.call(KNOWN[kind], f) && !(kind === 'run' && f[0] === '_'); })[0];
      if (extra != null) why = where + ' has "' + String(extra).slice(0, 40) + '".';
    }
    function each(list, kind, where) { if (Array.isArray(list)) list.forEach(function (v) { look(v, kind, where); }); }
    /* run/3: null isn't text either (sanitize would save it as empty, rewriting what the file holds). */
    /* run/3: nor is text longer than this copy keeps (sanitize would cut it, and a typed value cut short can still look valid). */
    function text(v, where, max, unit) {
      if (why || !obj(v)) return;
      var k = Object.keys(v).filter(function (f) { return (three ? v[f] !== undefined : v[f] != null) && typeof v[f] !== 'string'; })[0];
      if (k != null) { why = where + ' "' + k.slice(0, 40) + '" isn\'t text.'; return; }
      var l = three && max ? Object.keys(v).filter(function (f) { return typeof v[f] === 'string' && V.len(v[f], unit || 'utf16') > max; })[0] : null;
      if (l != null) why = where + ' "' + l.slice(0, 40) + '" is longer than ' + max + (unit === 'cp' ? ' code points.' : ' characters.');
    }
    function state(ok, v, where) { if (!why && v != null && !Object.prototype.hasOwnProperty.call(ok, v)) why = where + ' is "' + String(v).slice(0, 40) + '".'; }
    var three = o.format === FORMAT3, unit = three ? detailUnit(o) : 'utf16';
    look(o, three ? 'run3' : 'run', 'The run');
    state(RUN_STATES, o.state, 'Its state');
    look(o.recorder, 'recorder', 'Its recorder'); look(o.recorder && o.recorder.handoff, 'handoff', 'Its hand-off');
    look(o.ended, 'ended', 'How it ended'); if (obj(o.ended) && !why && o.ended.outcome != null && !outcomeOk(o.ended.outcome)) why = 'How it ended is "' + String(o.ended.outcome).slice(0, 40) + '".';
    look(o.paused, 'paused', 'Its pause'); each(o.pauses, 'pause', 'A pause'); each(o.followUps, 'followUp', 'A follow-up'); each(o.log, 'log', 'A log entry');
    look(o.parent, three ? 'parent3' : 'parent', 'Its parent run');
    if (!why && three && obj(o.parent) && o.parent.item !== undefined && !PF.loop.itemRef(o.parent.item)) why = 'Its parent run\'s item isn\'t one this copy reads.';
    /* run/3's own fields are kept exactly as written or the run is read-only: sanitize never drops or rewrites one (a version
       folder that isn't one, an app that isn't a version, features out of their frozen order). */
    if (three) {
      if (!why && obj(o.parent) && o.parent.folder !== undefined && !folderOk(o.parent.folder)) why = 'Its parent run\'s version isn\'t a version folder.';
      if (!why && o.app !== undefined && !(typeof o.app === 'string' && o.app.length <= 40 && /^\d+\.\d+\.\d+/.test(o.app))) why = 'The version of Flightdeck that wrote it isn\'t a version.';
      ['features', 'app', 'typesHash', 'payload', 'pins', 'migrations'].forEach(function (k) { if (!why && o[k] === null) why = 'Its "' + k + '" is empty.'; });
      if (!why && obj(o.pins) && !(obj(o.pins.children) && Object.keys(o.pins.children).length)) why = 'Its pins name no linked runs.';
      if (!why && Array.isArray(o.features) && JSON.stringify(PF.envelope.FROZEN.filter(function (f) { return o.features.indexOf(f) >= 0; })) !== JSON.stringify(o.features)) why = 'Its features aren\'t listed as this copy writes them.';
      /* A living run (4.0) names its last application and the living-runs feature, both or neither. */
      var lf = Array.isArray(o.features) && o.features.indexOf(PF.todos.FEATURE) >= 0;
      if (!why && o.living !== undefined && !PF.todos.cleanLiving(o.living)) why = 'Its record of its to-dos isn\'t one this copy reads.';
      if (!why && (o.living !== undefined) !== lf) why = lf ? 'It names the living-runs feature without its record of its to-dos.' : 'It records to-dos without naming the living-runs feature.';
      /* Its receipt (4.0 slice 6) is named only by a run that has ended. */
      if (!why && obj(o.living) && o.living.receipt !== undefined && !obj(o.ended)) why = 'It names the receipt it ended with, but it hasn\'t ended.';
    }
    if (three && obj(o.pins)) look(o.pins, 'pins', 'Its pins'); if (obj(o.parent)) text(o.parent.inputs, 'Its parent run\'s details', 300);
    /* Maps of text (details, roles, answers, approvals): anything else in them is dropped on load. */
    text(o.details, 'A run detail', V.DETAIL_MAX, unit); text(o.roles, 'A role', 80);
    if (obj(o.fields)) Object.keys(o.fields).forEach(function (k) { text(o.fields[k], 'A filled-in value on step "' + k.slice(0, 60) + '"', 300); });
    if (Array.isArray(o.lineage) && o.lineage.some(function (t) { return typeof t !== 'string'; })) why = why || 'A save receipt in it isn\'t a name.';
    /* The run's copy of the Jira workflows, as PF.jira.check writes it (an issue type, its transitions, their required fields). */
    if (obj(o.jira)) Object.keys(o.jira).forEach(function (k) {
      var w = o.jira[k], where = 'The Jira workflow "' + k.slice(0, 40) + '"';
      look(w, 'workflow', where);
      if (obj(w) && Array.isArray(w.transitions)) w.transitions.forEach(function (t) { look(t, 'transition', where); if (obj(t)) each(t.fields, 'jiraField', where); });
    });
    if (o.marksFrom != null && o.marksFrom !== 'start') why = why || 'Its "marksFrom" is "' + String(o.marksFrom).slice(0, 40) + '".';
    if (obj(o.marks)) Object.keys(o.marks).forEach(function (k) { if (Array.isArray(o.marks[k])) o.marks[k].forEach(function (m) { state(MARKS, m, 'A mark on step "' + k.slice(0, 60) + '"'); }); });
    if (obj(o.steps)) Object.keys(o.steps).forEach(function (k) {
      var a = o.steps[k], w = 'Step "' + k.slice(0, 60) + '"';
      if (!obj(a)) return;
      look(a, three ? 'step3' : 'step', w); state(STEP_STATES, a.s, w + '\'s state');
      look(a.started, 'started', w); look(a.deadline, 'deadline', w); look(a.differently, 'differently', w); look(a.child, three ? 'child3' : 'child', w);
      if (three && !why && obj(a.child) && a.child.folder !== undefined && !folderOk(a.child.folder)) why = w + '\'s linked run\'s version isn\'t a version folder.';
      if (three && !why && obj(a.child) && a.child.teamPassed !== undefined && !(usesTeam(o) && teamRecord(a.child.teamPassed))) why = w + '\'s record of the team values its run was passed isn\'t one this copy reads.';
      if (three && !why && obj(a.child) && a.child.result !== undefined && !(usesResults(o) && typeof a.child.result === 'string' && a.child.result.length <= 40)) why = w + '\'s record of the result its run returned isn\'t one this copy reads.';
      if (three && !why && obj(a.child) && a.child.answer !== undefined && !(usesResults(o) && typeof a.child.answer === 'string' && /^[0-9TZ:.+-]{0,40} [0-9TZ:.+-]{0,40}$/.test(a.child.answer))) why = w + '\'s record of which answer its run gave isn\'t one this copy reads.';
      if (three) { look(a.skill, 'skillSeen', w + '\'s skill'); if (!why && a.skill !== undefined && !cleanSkill(a.skill)) why = w + '\'s skill registration isn\'t one this copy reads.'; }
      if (three && !why && a.loop !== undefined && !PF.loop.cleanSnapshot(a.loop)) why = w + '\'s loop approval isn\'t one this copy reads.';
      if (three && !why && a.todos !== undefined && !(o.living !== undefined && PF.todos.cleanCut(a.todos))) why = w + '\'s record of the to-dos its approval counted isn\'t one this copy reads.';
      text(a.values, w + '\'s evidence', 300); if (obj(a.child)) text(a.child.inputs, w + '\'s child run detail', 300);
      if (Array.isArray(a.history)) a.history.forEach(function (h) { look(h, three ? 'history3' : 'history', w + '\'s history'); if (three && obj(h)) { look(h.skill, 'skillSeen', w + '\'s earlier skill'); if (!why && h.skill !== undefined && !cleanSkill(h.skill)) why = w + '\'s earlier skill registration isn\'t one this copy reads.'; } if (obj(h) && h.s !== 'corrected') state(STEP_STATES, h.s, w + '\'s history'); if (obj(h)) { look(h.differently, 'differently', w + '\'s history'); text(h.values, w + '\'s earlier evidence'); text(h.fields, w + '\'s earlier value'); } });
    });
    if (obj(o.gates)) Object.keys(o.gates).forEach(function (k) {
      var g = o.gates[k], w = 'Gate "' + k.slice(0, 60) + '"';
      if (!obj(g)) return;
      look(g, three ? 'gate3' : 'gate', w); state(GATE_STATES, g.s, w + '\'s state');
      if (three && !why && g.todos !== undefined && !(o.living !== undefined && PF.todos.cleanCut(g.todos))) why = w + '\'s record of the to-dos it counted isn\'t one this copy reads.'; state(GATE_STATES, g.was, w + '\'s earlier state'); text(g.approved, w + '\'s approval of', V.DETAIL_MAX, unit);
    });
    return why ? NEWER + ' ' + why : '';
  }
  /* A run naming someone by an ID longer than the 80 characters a run keeps: cleaning cuts it, so the run would match someone
     else whose ID starts the same (who may recover it) and saving would write the cut ID. Read-only instead, never cut (2.0.1). */
  function longIds(o) {
    var where = '';
    function id(v, w) { if (!where && typeof v === 'string' && v.length > 80) where = w; }
    function obj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
    /* Every shape cleaning reads entries from by name: a list read that way (Object.keys) is checked too. */
    function keyed(v) { return !!v && typeof v === 'object'; }
    function each(list, f) { if (Array.isArray(list)) list.forEach(function (x) { if (obj(x)) f(x); }); }
    if (obj(o.recorder)) { id(o.recorder.person, 'its recorder'); if (obj(o.recorder.handoff)) id(o.recorder.handoff.from, 'its hand-off'); }
    if (obj(o.ended)) id(o.ended.by, 'who ended it');
    id(o.createdBy, 'who started it');
    if (obj(o.paused)) id(o.paused.by, 'who paused it');
    each(o.pauses, function (p) { id(p.by, 'a pause'); });
    if (keyed(o.roles)) Object.keys(o.roles).forEach(function (k) { id(o.roles[k], 'a role'); });
    each(o.followUps, function (f) { id(f.owner, 'a follow-up\'s owner'); id(f.by, 'a follow-up'); });
    each(o.log, function (l) { id(l.by, 'its log'); });
    if (keyed(o.steps)) Object.keys(o.steps).forEach(function (k) {
      var a = o.steps[k]; if (!keyed(a)) return;
      [a].concat(Array.isArray(a.history) ? a.history : []).forEach(function (h) {
        if (!keyed(h)) return;
        id(h.by, 'an answer'); if (obj(h.started)) id(h.started.by, 'an answer'); if (obj(h.deadline)) id(h.deadline.by, 'a deadline'); if (obj(h.differently)) id(h.differently.by, 'an answer');
      });
    });
    if (keyed(o.gates)) Object.keys(o.gates).forEach(function (k) { if (keyed(o.gates[k])) id(o.gates[k].by, 'a gate'); });
    return where ? 'It names someone (' + where + ') by an ID longer than the 80 characters Flightdeck keeps, so this copy shows it but can\'t record it or save over it.' : '';
  }
  /* A run file in a run format this copy doesn't know (a newer Flightdeck's) is listed by name, read-only, with no steps:
     this copy can't tell what any of it means, so it shows nothing it might misread and never writes the file. */
  function newerFormat(o) {
    if (!o || typeof o !== 'object' || typeof o.format !== 'string' || !/^preflight-run\//.test(o.format)) return null;
    var env = PF.envelope.judge('preflight-run', o);
    /* A run/3 this copy can't read as a run (missing what every run has) is still a 2.0 file: listed by name, as the bridge did. */
    if (env.ok && o.format === FORMAT3) return nameOnly(o, needs3(o));
    if (env.ok || env.kind !== 'newer') return null;
    return nameOnly(o, env.needs || '');
  }
  /* What this copy says about a run it can only list by name: the Flightdeck it needs (from the file's own app and features, or
     the contract), and whether it's a 2.0 test run. */
  function nameOnly(o, needs) {
    if (typeof o.id !== 'string' || !RUN_ID.test(o.id)) return null;
    var r = sanitize({ format: FORMAT, id: o.id, process: o.process, title: o.title, created: o.created, createdBy: o.createdBy, version: o.version, folder: o.folder, state: o.state, ended: o.ended, snapshot: '', steps: {}, gates: {}, recorder: { person: o.recorder && o.recorder.person } });
    /* Anything claiming a test run's fields, a stage feature or a stage folder is labeled a test run, so it's never counted. */
    var f = Array.isArray(o.features) ? o.features : [];
    var test = o.test === true || own(o, 'test') || own(o, 'stage') || f.indexOf('staged') >= 0 || f.indexOf('test-run') >= 0 || (typeof o.folder === 'string' && PF.publish.STAGE.test(o.folder));
    r._unrunnable = (test ? 'Test run · needs ' + (needs ? 'Flightdeck ' + needs : 'a newer Flightdeck') + '. ' : 'Made with ' + (needs ? 'Flightdeck ' + needs : 'a newer Flightdeck') + '. ') + 'This copy shows its name only and won\'t change it.';
    r._needs = needs; if (test) r._test = true;
    return r;
  }
  /* A copy beside a run (run.conflict-*, run-<COMPUTER>, candidate-*, replaced-*), read as a run, except the placeholder an older
     copy's Restore leaves next to a run it could only list by name (docs/design.md section 28, H10): preflight-run/2 with no
     steps, gates or checklist and the run's own id. It holds no answers, so it's named and never kept, compared or counted. */
  var PLACEHOLDER = 'An older Flightdeck left this placeholder. It holds no answers.';
  function isPlaceholder(o, current) {
    if (!o || typeof o !== 'object' || o.format !== FORMAT || o.snapshot !== '' || !o.steps || typeof o.steps !== 'object' || Object.keys(o.steps).length || !o.gates || typeof o.gates !== 'object' || Object.keys(o.gates).length) return false;
    /* Beside a run: only when that run.json is a run/3 or one this copy lists by name only (a newer format), with the same id:
       an older copy that left it could only list that run by name, even when this copy reads it in full. */
    return !current || (o.id === current.id && ((!!current._unrunnable && !Object.keys(current.steps || {}).length) || current.format === FORMAT3));
  }
  function cleanCopy(o, current) {
    if (isPlaceholder(o, current)) { var r = sanitize(o); if (r) { r._unrunnable = PLACEHOLDER; r._placeholder = true; } return r; }
    return sanitize(o);
  }
  /* Records archived from a run (history-*.jsonl): log and answer lines, unversioned, read as they always were; a 2.0 migration
     record (kind migration, av 1) is kept for 2.0 and never shown here; anything else, or a newer av, is refused with a reason.
     Returns { ok: true, rec } or a refusal. */
  var ARCHIVE_SHOWN = { log: 1, answer: 1 };
  function cleanArchive(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return { ok: false, kind: 'malformed', why: 'isn\'t an archived record' };
    /* Kind and id are read as text before any lookup: one line holding an object there is refused alone, never read further. */
    if (typeof x.kind !== 'string' || (x.id != null && typeof x.id !== 'string')) return { ok: false, kind: 'malformed', why: 'isn\'t an archived record' };
    var shown = Object.prototype.hasOwnProperty.call(ARCHIVE_SHOWN, x.kind);
    if (!shown && x.kind !== 'migration') return { ok: false, kind: 'newer', why: 'is an archived record this copy doesn\'t know ("' + PF.envelope.txt(x.kind).slice(0, 40) + '"). ' + PF.envelope.needsText(''), needs: '' };
    var env = PF.envelope.judge('flightdeck-run-archive', x);
    if (!env.ok) return env;
    return { ok: true, rec: x, shown: shown };
  }
  /* The times in a run file that sanitize can't read, from the file as parsed (docs/design.md section 23). Sanitize keeps
     1.16's shapes, so every copy reads and writes the same file: it drops a pause, the pause under way, a log entry or an
     end whose time it can't read, and makes such a start 1970. Insights needs to know, so this says what was dropped, for
     this load only (_badTimes is never saved): once any copy saves the run, those records are gone, as they always were.
     null when every time could be read. */
  function badTimes(o, r) {
    var b = {}, n = 0, bad = function (v) { return v != null && !isoOrNull(v); };
    if (bad(o.created)) { b.created = true; n++; }
    if (o.ended && typeof o.ended === 'object' && outcomeOk(o.ended.outcome) && !r.ended) { b.ended = o.ended.outcome; n++; }
    if (Array.isArray(o.pauses) && o.pauses.slice(0, 500).some(function (p) { return p && (!isoOrNull(p.from) || !isoOrNull(p.to)); })) { b.pauses = true; n++; }
    if (o.paused && typeof o.paused === 'object' && r.state === 'running' && !r.paused) { b.paused = true; n++; }
    var lost = (Array.isArray(o.log) ? o.log.slice(-LOG_MAX) : []).filter(function (l) { return l && typeof l === 'object' && !isoOrNull(l.at); });
    if (lost.length) { b.log = lost.map(function (l) { return { what: str(l.what, 300) }; }); n++; }
    return n ? b : null;
  }
  /* The one end validation (DB): how every reader judges a run file's ended record, as newer() (an unknown field, an outcome
     this copy doesn't know, a receipt named without an end), badTimes() (a time it can't read) and repairs() (an end it drops,
     a who or name that isn't text or is over 80 characters) judge it, in that order and those words. null when the end is
     read as written. { kind: 'newer' | 'malformed', why }: a newer why is newer()'s (NEWER and the place); a malformed one is
     the reader's sentence for the file. The export keeps it for the run it packs; check_folder.py ports it. */
  /* The living record (4.0) as newer() judges it on a run/3 file: one cleanLiving refuses, or the living-runs feature without
     it (or it without the feature), is newer. Shared by the export and mirrored by the checker (living_problem). */
  function livingProblem(o) {
    if (!o || typeof o !== 'object' || o.format !== FORMAT3) return null;
    var lf = Array.isArray(o.features) && o.features.indexOf(PF.todos.FEATURE) >= 0;
    if (o.living !== undefined && !PF.todos.cleanLiving(o.living)) return { kind: 'newer', why: NEWER + ' Its record of its to-dos isn\'t one this copy reads.' };
    if ((o.living !== undefined) !== lf) return { kind: 'newer', why: NEWER + ' ' + (lf ? 'It names the living-runs feature without its record of its to-dos.' : 'It records to-dos without naming the living-runs feature.') };
    return null;
  }
  function endObj(o) { var e = o.ended; return !!e && typeof e === 'object' && !Array.isArray(e); }
  /* A receipt named without an end (no end, null, or an end that isn't a record). */
  function noEnd(o) { return !endObj(o) && o.living && typeof o.living === 'object' && o.living.receipt !== undefined ? { kind: 'newer', why: NEWER + ' It names the receipt it ended with, but it hasn\'t ended.' } : null; }
  /* An end field this copy doesn't know, or an outcome that isn't exactly one it knows as text. */
  function endNewer(o) {
    if (!endObj(o)) return null;
    var e = o.ended, extra = Object.keys(e).filter(function (f) { return !Object.prototype.hasOwnProperty.call(KNOWN.ended, f); })[0];
    if (extra != null) return { kind: 'newer', why: NEWER + ' How it ended has "' + String(extra).slice(0, 40) + '".' };
    if (e.outcome != null && !outcomeOk(e.outcome)) return { kind: 'newer', why: NEWER + ' How it ended is "' + String(e.outcome).slice(0, 40) + '".' };
    return null;
  }
  /* A time badTimes() can't read, and what repairs() drops or cuts. */
  function endMalformed(o) {
    var e = o.ended, isObj = endObj(o);
    if (e == null) return null;
    var parts = [], fixed = [];
    if (isObj && outcomeOk(e.outcome) && !isoOrNull(e.at)) parts.push('Some times in this file couldn\'t be read (the end).');
    if (!isObj || !outcomeOk(e.outcome)) fixed.push('ended (dropped: not an outcome this copy knows)');
    else ['by', 'byName'].forEach(function (k) { var v = e[k]; if (v == null) return; if (typeof v !== 'string') fixed.push('ended.' + k + ' (dropped: not text)'); else if (v.length > 80) fixed.push('ended.' + k + ' (cut to 80 characters)'); });
    if (fixed.length) parts.push('Records this copy dropped or changed: ' + fixed.join(', ') + '.');
    return parts.length ? { kind: 'malformed', why: parts.join(' ') + ' The run is shown as the app shows it, without them.' } : null;
  }
  function endProblem(o) {
    if (!o || typeof o !== 'object') return null;
    return noEnd(o) || endNewer(o) || endMalformed(o);
  }
  /* FA: the one validation of a raw run file's end and living record, in newer()'s order (a run/2 with living work, the
     end's fields, then the living record, then a receipt named without an end), then what the readers drop or can't read. Applied to the file as written,
     before any "no living work" gate, by the export and both Python checkers (raw_problem), so sanitizing never hides it. */
  /* Whether a raw run file says anything about living work: a living record (any value) or the living-runs feature. */
  function livingWork(o) { return !!o && typeof o === 'object' && (o.living !== undefined || (Array.isArray(o.features) && o.features.indexOf(PF.todos.FEATURE) >= 0)); }
  /* FD: living work needs run/3. A run/2 that names the living-runs feature or holds a living record has a field run/2 doesn't
     know, so it is newer, worded as newer() words it (the first such field, in the file's order). */
  function envelopeProblem(o) {
    if (o.format !== FORMAT || !livingWork(o)) return null;
    var extra = Object.keys(o).filter(function (f) { return !Object.prototype.hasOwnProperty.call(KNOWN.run, f) && f[0] !== '_'; })[0];
    return extra == null ? null : { kind: 'newer', why: NEWER + ' The run has "' + String(extra).slice(0, 40) + '".' };
  }
  function rawProblem(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    return envelopeProblem(o) || endNewer(o) || livingProblem(o) || noEnd(o) || endMalformed(o);
  }
  /* Reading for other apps: every record in a run file that sanitize drops, cuts short or replaces, by where it is
     (gates.ready, followUps[2], steps.tests.values.url, log[40]…), worked out from the file as parsed. Pure, never saved, and
     never called by the app, which reads runs exactly as before. Times sanitize can't read are badTimes' (not repeated
     here), and fields or states a newer Flightdeck wrote are newer()'s. [] when the file is clean. */
  function repairs(o) {
    var out = [];
    if (!valid(o)) return out;
    var unit = detailUnit(o);
    /* Details and gate approvals: the reader's own cut decides, so the report and what's read can't disagree. */
    function cutMap(v, at) {
      if (v == null) return;
      if (!obj(v)) { add(at, 'dropped: not a list of names and values'); return; }
      Object.keys(v).forEach(function (k) { if (typeof v[k] !== 'string') add(at + '.' + k, 'dropped: not text'); else if (V.cut(null, v[k], V.DETAIL_MAX, unit).cut) add(at + '.' + k, 'cut to ' + V.DETAIL_MAX + (unit === 'cp' ? ' code points' : ' characters')); });
    }
    function add(at, what) { out.push({ at: at, what: what }); }
    function obj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
    function text(v, max, at) { if (v == null) return; if (typeof v !== 'string') add(at, 'dropped: not text'); else if (v.length > max) add(at, 'cut to ' + max + ' characters'); }
    function time(v, at) { if (v != null && !isoOrNull(v)) add(at, 'dropped: not a time'); }
    function textMap(v, max, at, keyOk, most) {
      if (v == null) return;
      if (!obj(v)) { add(at, 'dropped: not a list of names and values'); return; }
      var keys = Object.keys(v);
      if (most && keys.length > most) add(at, 'cut to ' + most + ' entries');
      keys.slice(0, most || keys.length).forEach(function (k) { if (keyOk && !keyOk.test(k)) add(at + '.' + k, 'dropped: not a name this copy reads'); else text(v[k], max, at + '.' + k); });
    }
    function list(v, at, most) {
      if (v == null) return [];
      if (!Array.isArray(v)) { add(at, 'dropped: not a list'); return []; }
      if (v.length > most) add(at, 'cut to ' + most + ' entries');
      return v;
    }
    function count(v, at) { if (v != null && !(typeof v === 'number' && v >= 0 && Math.floor(v) === v)) add(at, 'replaced: not a whole number'); }
    [['process', 60], ['folder', 60], ['mapHash', 16], ['title', 100], ['category', 60], ['createdBy', 80], ['tz', 60], ['savedBy', 40]].forEach(function (f) { text(o[f[0]], f[1], f[0]); });
    count(o.version, 'version'); count(o.rev, 'rev'); time(o.savedAt, 'savedAt');
    if (o.types != null && (typeof o.types !== 'object' || Array.isArray(o.types))) add('types', 'dropped: not step types');
    cutMap(o.details, 'details'); textMap(o.roles, 80, 'roles');
    var rec = o.recorder;
    if (!obj(rec)) add('recorder', 'replaced: not a recorder');
    else {
      text(rec.person, 80, 'recorder.person'); text(rec.session, 40, 'recorder.session');
      if (rec.handoff != null) {
        if (!obj(rec.handoff)) add('recorder.handoff', 'dropped: not a hand-off');
        else if (typeof rec.session === 'string' && rec.session) add('recorder.handoff', 'dropped: the run has a recorder window');
        else { text(rec.handoff.from, 80, 'recorder.handoff.from'); count(rec.handoff.rev, 'recorder.handoff.rev'); time(rec.handoff.at, 'recorder.handoff.at'); }
      }
    }
    list(o.followUps, 'followUps', 100).slice(0, 100).forEach(function (f, i) {
      var at = 'followUps[' + i + ']';
      if (!f || typeof f.text !== 'string' || !f.text.trim()) { add(at, 'dropped: no text'); return; }
      [['id', 20], ['text', 300], ['owner', 80], ['ticket', 120], ['step', 60], ['from', 20], ['by', 80]].forEach(function (x) { text(f[x[0]], x[1], at + '.' + x[0]); });
      time(f.at, at + '.at');
    });
    if (o.shotsFrozen != null && typeof o.shotsFrozen !== 'boolean') add('shotsFrozen', 'replaced: not true or false');
    if (o.jira != null && PF.jira.check(o.jira).errors.length) add('jira', 'replaced: ' + String(PF.jira.check(o.jira).errors[0]).slice(0, 120));
    list(o.pauses, 'pauses', 500).slice(0, 500).forEach(function (x, i) {
      var at = 'pauses[' + i + ']';
      if (!obj(x)) { add(at, 'dropped: not a pause'); return; }
      text(x.by, 80, at + '.by'); text(x.reason, 120, at + '.reason');
    });
    if (o.paused != null) {
      if (!obj(o.paused)) add('paused', 'dropped: not a pause');
      else if (!RUN_STATES[o.state] || o.state === 'running') { text(o.paused.by, 80, 'paused.by'); text(o.paused.reason, 120, 'paused.reason'); }
    }
    list(o.lineage, 'lineage', 200).forEach(function (t, i) { if (typeof t !== 'string' || !/^[\w-]{1,40}\.[a-z0-9]{8}$/.test(t)) add('lineage[' + i + ']', 'dropped: not a save receipt name'); });
    if (o.marks != null) {
      if (!obj(o.marks)) add('marks', 'dropped: not marks');
      else {
        var mk = Object.keys(o.marks);
        if (mk.length > 5000) add('marks', 'cut to 5000 steps');
        mk.slice(0, 5000).forEach(function (k) {
          var v = o.marks[k];
          if (!/^[\w-]{1,120}$/.test(k) || !Array.isArray(v)) add('marks.' + k, 'dropped: not marks on a step');
          else v.forEach(function (m, i) { if (!MARKS[m]) add('marks.' + k + '[' + i + ']', 'dropped: not a mark this copy knows'); });
        });
      }
    }
    if (o.parent != null) {
      if (!obj(o.parent) || !/^[a-z0-9][a-z0-9-]*$/.test(String(o.parent.process)) || !/^[a-z0-9-]{1,40}$/i.test(String(o.parent.id))) add('parent', 'dropped: not a parent run');
      else { text(o.parent.step, 60, 'parent.step'); if (o.parent.inputs != null) textMap(o.parent.inputs, 300, 'parent.inputs', /^[\w-]{1,120}$/, 60); }
    }
    if (o.fields != null) {
      if (!obj(o.fields)) add('fields', 'dropped: not filled-in values');
      else Object.keys(o.fields).forEach(function (k) { if (!/^[a-z0-9][a-z0-9-]{0,59}$/i.test(k)) add('fields.' + k, 'dropped: not a step ID'); else textMap(o.fields[k], 300, 'fields.' + k, /^[\w-]{1,40}$/, 120); });
    }
    if (!obj(o.steps)) add('steps', 'replaced: not a list of steps');
    if (!obj(o.gates)) add('gates', 'replaced: not a list of gates');
    if (obj(o.steps)) Object.keys(o.steps).forEach(function (k) {
      var a = o.steps[k], at = 'steps.' + k;
      if (!obj(a) || !STEP_STATES[a.s]) { add(at, 'dropped: no state this copy knows'); return; }
      text(a.by, 80, at + '.by'); time(a.at, at + '.at'); text(a.reason, 120, at + '.reason');
      if (a.started != null && !stamp(a.started)) add(at + '.started', 'dropped: not a time');
      else if (a.started != null) text(a.started.by, 80, at + '.started.by');
      if (a.deadline != null) { if (!obj(a.deadline) || !isoOrNull(a.deadline.at)) add(at + '.deadline', 'dropped: not a time'); else { text(a.deadline.by, 80, at + '.deadline.by'); time(a.deadline.set, at + '.deadline.set'); } }
      if (a.differently != null) { if (!obj(a.differently)) add(at + '.differently', 'dropped: not a note'); else { text(a.differently.note, 500, at + '.differently.note'); text(a.differently.by, 80, at + '.differently.by'); time(a.differently.at, at + '.differently.at'); } }
      if (a.values != null) textMap(a.values, 300, at + '.values', /^[\w-]{1,40}$/, 120);
      if (a.child != null) {
        if (!obj(a.child) || !/^[a-z0-9][a-z0-9-]*$/.test(String(a.child.process)) || !/^[a-z0-9-]{1,40}$/i.test(String(a.child.id))) add(at + '.child', 'dropped: not a child run');
        else if (a.child.inputs != null) textMap(a.child.inputs, 300, at + '.child.inputs', /^[\w-]{1,120}$/, 60);
      }
      if (a.history != null) {
        var hs = list(a.history, at + '.history', HISTORY_MAX), off = Math.max(0, hs.length - HISTORY_MAX);
        hs.slice(off).forEach(function (h, j) {
          var hat = at + '.history[' + (off + j) + ']';
          if (!obj(h) || !(STEP_STATES[h.s] || h.s === 'corrected')) { add(hat, 'dropped: no state this copy knows'); return; }
          text(h.by, 80, hat + '.by'); time(h.at, hat + '.at'); text(h.reason, 120, hat + '.reason');
          if (h.differently != null) { if (!obj(h.differently)) add(hat + '.differently', 'dropped: not a note'); else text(h.differently.note, 500, hat + '.differently.note'); }
          if (h.values != null) textMap(h.values, 300, hat + '.values', /^[\w-]{1,40}$/, 120);
          if (h.fields != null) textMap(h.fields, 300, hat + '.fields', /^[\w-]{1,40}$/, 120);
        });
      }
    });
    if (obj(o.gates)) Object.keys(o.gates).forEach(function (k) {
      var g = o.gates[k], at = 'gates.' + k;
      if (!obj(g) || !GATE_STATES[g.s]) { add(at, 'dropped: no state this copy knows'); return; }
      text(g.by, 80, at + '.by'); time(g.at, at + '.at'); text(g.reason, 200, at + '.reason');
      if (g.was != null && !GATE_STATES[g.was]) add(at + '.was', 'dropped: not a state this copy knows');
      cutMap(g.approved, at + '.approved');
    });
    var logs = list(o.log, 'log', LOG_MAX), from = Math.max(0, logs.length - LOG_MAX);
    logs.slice(from).forEach(function (l, i) {
      var at = 'log[' + (from + i) + ']';
      if (!obj(l)) { add(at, 'dropped: not a log entry'); return; }
      text(l.by, 80, at + '.by'); text(l.what, 300, at + '.what');
    });
    if (o.ended != null) {
      if (!obj(o.ended) || !outcomeOk(o.ended.outcome)) add('ended', 'dropped: not an outcome this copy knows');
      else { text(o.ended.by, 80, 'ended.by'); text(o.ended.byName, 80, 'ended.byName'); }
    }
    /* A typed value (run/3) that isn't exactly canonical is kept as written and named here, never changed. */
    if (o.format === FORMAT3) { var sr = sanitize(o); if (sr && sr._invalid) Object.keys(sr._invalid).forEach(function (k) { add(k, 'malformed: ' + sr._invalid[k].why); }); }
    /* Jira searches (2.16): damaged or dropped container entries, steps the reader reopened, and maps it rebuilt. */
    if (o.format === FORMAT3 && searchIn(o)) {
      var sr = searchRead(o);
      if (sr) sr.bad.forEach(function (b) { var m = /^(\S+) (.*)$/.exec(b); add(m[1], m[2]); });
      var rr = sanitize(o), sx = rr && rr._searchRepairs;
      if (sx) {
        sx.rebuilt.forEach(function (k) { add(k, 'rebuilt from the published version (earlier reports no longer match)'); });
        sx.reopened.forEach(function (x) { add('steps.' + x.id, 'reopened: ' + x.why); });
      }
    }
    return out;
  }
  /* What sanitize may add where a run file says nothing (older copies didn't write these, and a missing value gets this
     default), and what it leaves out by design. Everything else sanitize changes is a difference reading for other apps
     reports (unexplained(), through U.drift). Keep this next to sanitize: a change there that adds a default or drops a
     field belongs here, or reading for other apps calls every run with it malformed. */
  var DRIFT_ALLOW = {
    added: ['title', 'state', 'version', 'rev', 'shotsFrozen', 'paused.reason', 'recorder.handoff.rev'],
    /* An earlier answer keeps only the note of a "done differently" (1.11 wrote who and when too); a pause left on a run that
       has ended is history (the run isn't paused any more). A pause on a running run that can't be read is badTimes'. */
    dropped: ['steps.*.history[*].differently.by', 'steps.*.history[*].differently.at', 'paused']
  };
  /* Every place a run file says something sanitize doesn't keep as written (U.drift between the file and sanitize's
     result), for reading for other apps: the safety net under repairs(), which names the same places in words. */
  function unexplained(o) {
    var r = sanitize(o);
    if (!r) return null;
    var d = U.drift(o, JSON.parse(JSON.stringify(r)), DRIFT_ALLOW), sx = r._searchRepairs;
    if (!sx) return d;
    /* What the search repairs changed is named by repairs(): the reopened steps, their gates and the rebuilt maps. */
    var map = mapOf(r), pre = sx.rebuilt.slice();
    sx.reopened.forEach(function (x) { pre.push('steps.' + x.id); var f = M.findStep(map, x.id); if (f) pre.push('gates.' + f.phase.gate.id); });
    return d.filter(function (p) { return !pre.some(function (q) { return p === q || p.indexOf(q + '.') === 0 || p.indexOf(q + '[') === 0; }); });
  }
  /* A dependency run as the export confirms it (4.0 slice 6): exactly what the cleaner keeps, read as its JSON. The first
     place it isn't, or ''. Two allowances, and DRIFT_ALLOW's documented ones: a key the file leaves out where the cleaner
     fills in an empty value ('', null, {} or []), and a null the cleaner leaves out. Nothing else is coerced, trimmed, cut,
     repaired or dropped, numbers are finite, and a value the cleaner keeps as written after looking it up in a table (the
     run's state, a step's and an earlier answer's s, a gate's s and was, the outcome) is a string. The app's own reading of
     a run is unchanged. */
  function canonical(o) {
    var r = sanitize(o);
    if (!r || !o || typeof o !== 'object') return '';
    var c = JSON.parse(JSON.stringify(r)), first = '';
    var segs = function (p) { return String(p).replace(/\[(\d+|\*)\]/g, '.$1').split('.'); };
    var added = DRIFT_ALLOW.added.map(segs), dropped = DRIFT_ALLOW.dropped.map(segs);
    var allowed = function (list, path) { var x = segs(path); return list.some(function (q) { return q.length === x.length && q.every(function (y, i) { return y === '*' || y === x[i]; }); }); };
    var kind = function (v) { return Array.isArray(v) ? 'list' : v === null ? 'null' : typeof v; };
    var bare = function (v) { return v === '' || v === null || (Array.isArray(v) && !v.length) || (kind(v) === 'object' && !Object.keys(v).length); };
    var plain = function (v) { return kind(v) === 'object' ? Object.keys(v).filter(function (k) { return k.charAt(0) !== '_'; }) : []; };
    /* A key the file names is read as its own, never an inherited name (constructor, toString). */
    var ownAt = function (x, k) { return Object.prototype.hasOwnProperty.call(x, k) ? x[k] : undefined; };
    var walk = function (a, b, path) {
      if (first) return;
      if (a === undefined) { if (b !== undefined && !bare(b) && !allowed(added, path)) first = path; return; }
      if (b === undefined) { if (a !== null && !allowed(dropped, path)) first = path; return; }
      /* A documented drop the cleaner writes as null (a pause left on an ended run). */
      if (b === null && a !== null && allowed(dropped, path)) return;
      if (kind(a) !== kind(b)) { first = path; return; }
      if (Array.isArray(a)) { for (var i = 0; i < Math.max(a.length, b.length) && !first; i++) walk(ownAt(a, i), ownAt(b, i), path + '[' + i + ']'); return; }
      if (kind(a) === 'object') { Object.keys(a).concat(plain(b).filter(function (k) { return !Object.prototype.hasOwnProperty.call(a, k); })).forEach(function (k) { walk(ownAt(a, k), ownAt(b, k), path ? path + '.' + k : k); }); return; }
      if (a !== b) first = path;
    };
    var str = function (v, path) { if (!first && v != null && typeof v !== 'string') first = path; };
    var isObj = function (v) { return kind(v) === 'object'; };
    str(o.state, 'state');
    if (isObj(o.steps)) Object.keys(o.steps).forEach(function (k) { var a = o.steps[k]; if (!isObj(a)) return; str(a.s, 'steps.' + k + '.s'); if (Array.isArray(a.history)) a.history.forEach(function (h, i) { if (isObj(h)) str(h.s, 'steps.' + k + '.history[' + i + '].s'); }); });
    if (isObj(o.gates)) Object.keys(o.gates).forEach(function (k) { var g = o.gates[k]; if (!isObj(g)) return; str(g.s, 'gates.' + k + '.s'); str(g.was, 'gates.' + k + '.was'); });
    if (isObj(o.ended)) str(o.ended.outcome, 'ended.outcome');
    walk(o, c, '');
    return first;
  }
  function sanitize(o) {
    if (!valid(o)) return newerFormat(o);
    /* A run/2 with a must-understand feature this copy doesn't know is listed by name only, never read for meaning. */
    if (o.features != null || o.format === FORMAT3) { var env = PF.envelope.judge('preflight-run', o); if (!env.ok) return env.kind === 'newer' ? nameOnly(o, env.needs || '') : null; }
    var three = o.format === FORMAT3, unit = detailUnit(o);
    if (three && unknown3(o)) return nameOnly(o, needs3(o));
    var r = {
      format: FORMAT, id: o.id, process: str(o.process, 60), version: Math.max(0, parseInt(o.version, 10) || 0), folder: str(o.folder, 60), mapHash: str(o.mapHash, 16),
      title: str(o.title, 100) || 'Untitled run', category: str(o.category, 60), snapshot: o.snapshot, types: o.types && typeof o.types === 'object' ? o.types : {},
      details: {}, roles: {}, recorder: { person: str(o.recorder.person, 80), session: typeof o.recorder.session === 'string' ? o.recorder.session.slice(0, 40) : null },
      followUps: [], shotsFrozen: o.shotsFrozen === true, jira: o.jira ? PF.jira.check(o.jira).workflows : {}, pauses: [], paused: null,
      lineage: Array.isArray(o.lineage) ? o.lineage.filter(function (t) { return typeof t === 'string' && /^[\w-]{1,40}\.[a-z0-9]{8}$/.test(t); }).slice(-200) : [],
      state: RUN_STATES[o.state] ? o.state : 'running', created: isoOrNull(o.created) || new Date(0).toISOString(), createdBy: str(o.createdBy, 80), tz: str(o.tz, 60),
      steps: {}, gates: {}, fields: {}, log: [], ended: null, rev: Math.max(0, parseInt(o.rev, 10) || 0), savedAt: isoOrNull(o.savedAt), savedBy: str(o.savedBy, 40)
    };
    (Array.isArray(o.pauses) ? o.pauses.slice(0, 500) : []).forEach(function (p) { if (p && isoOrNull(p.from) && isoOrNull(p.to)) r.pauses.push({ from: p.from, to: p.to, by: str(p.by, 80), reason: str(p.reason, 120) }); });
    /* Marks are kept for every step that has one; if a file ever holds more than can be kept, the run no longer claims its
       marks are complete, so readiness won't call it clean on partial information. */
    var markKeys = o.marks && typeof o.marks === 'object' ? Object.keys(o.marks) : [];
    if (o.marksFrom === 'start' && markKeys.length <= 5000) r.marksFrom = 'start';
    if (o.marks && typeof o.marks === 'object') markKeys.slice(0, 5000).forEach(function (k) { if (k !== '__proto__' && /^[\w-]{1,120}$/.test(k) && Array.isArray(o.marks[k])) { var v = o.marks[k].filter(function (x) { return x === 'blocked' || x === 'recheck' || x === 'na' || x === 'differently'; }); if (v.length) (r.marks = r.marks || {})[k] = v; } });
    if (o.paused && isoOrNull(o.paused.at) && r.state === 'running') r.paused = { by: str(o.paused.by, 80), at: o.paused.at, reason: str(o.paused.reason, 120) || 'Paused' };
    if (o.parent && typeof o.parent === 'object' && /^[a-z0-9][a-z0-9-]*$/.test(String(o.parent.process)) && /^[a-z0-9-]{1,40}$/i.test(String(o.parent.id))) { r.parent = { process: o.parent.process, id: o.parent.id, step: str(o.parent.step, 60) }; if (o.parent.inputs && typeof o.parent.inputs === 'object') r.parent.inputs = inputsOf(o.parent.inputs); if (three && folderOk(o.parent.folder)) r.parent.folder = o.parent.folder; if (three && PF.loop.itemRef(o.parent.item)) r.parent.item = PF.loop.itemRef(o.parent.item); }
    var ho = o.recorder.handoff;
    if (ho && typeof ho === 'object' && !r.recorder.session) r.recorder.handoff = { from: str(ho.from, 80), rev: Math.max(0, parseInt(ho.rev, 10) || 0), at: isoOrNull(ho.at) };
    (Array.isArray(o.followUps) ? o.followUps.slice(0, 100) : []).forEach(function (f) {
      if (f && typeof f.text === 'string' && f.text.trim()) r.followUps.push({ id: str(f.id, 20), text: str(f.text, 300), owner: str(f.owner, 80), ticket: str(f.ticket, 120), step: str(f.step, 60), from: str(f.from, 20), by: str(f.by, 80), at: isoOrNull(f.at) });
    });
    /* Step IDs are what a map accepts (letters, numbers and dashes, up to 60), so every correction survives a reload. */
    Object.keys(o.fields || {}).forEach(function (k) { if (/^[a-z0-9][a-z0-9-]{0,59}$/i.test(k)) { var v = values(o.fields[k]); if (Object.keys(v).length) r.fields[k] = v; } });
    Object.keys(o.details || {}).forEach(function (k) { r.details[k] = typeof o.details[k] === 'string' ? V.cut(null, o.details[k], V.DETAIL_MAX, unit).value : ''; });
    Object.keys(o.roles || {}).forEach(function (k) { r.roles[k] = str(o.roles[k], 80); });
    Object.keys(o.steps).forEach(function (k) {
      var a = o.steps[k];
      /* Written to a plain object, this one key would set its prototype. No step can have it as an id. */
      if (!a || !STEP_STATES[a.s] || k === '__proto__') return;
      var c = { s: a.s, by: str(a.by, 80), at: isoOrNull(a.at), reason: str(a.reason, 120) || undefined, started: stamp(a.started) };
      if (a.deadline && isoOrNull(a.deadline.at)) c.deadline = { at: a.deadline.at, by: str(a.deadline.by, 80), set: isoOrNull(a.deadline.set) };
      if (a.differently && typeof a.differently === 'object') c.differently = { note: str(a.differently.note, 500), by: str(a.differently.by, 80), at: isoOrNull(a.differently.at) };
      if (a.values) c.values = values(a.values);
      if (a.child && /^[a-z0-9][a-z0-9-]*$/.test(String(a.child.process)) && /^[a-z0-9-]{1,40}$/i.test(String(a.child.id))) { c.child = { process: a.child.process, id: a.child.id }; if (a.child.inputs && typeof a.child.inputs === 'object') c.child.inputs = inputsOf(a.child.inputs); if (a.child.failed === true) c.child.failed = true; if (three && a.child.retired === true) c.child.retired = true; if (three && folderOk(a.child.folder)) c.child.folder = a.child.folder; if (three && usesTeam(o) && teamRecord(a.child.teamPassed)) c.child.teamPassed = teamRecord(a.child.teamPassed); if (three && usesResults(o) && typeof a.child.result === 'string') c.child.result = a.child.result.slice(0, 40); if (three && usesResults(o) && typeof a.child.answer === 'string') c.child.answer = a.child.answer.slice(0, 81); }
      if (three && a.skill) { var sk = cleanSkill(a.skill); if (sk) c.skill = sk; }
      if (three && a.loop) { var lp = PF.loop.cleanSnapshot(a.loop); if (lp) c.loop = lp; }
      if (three && a.todos) { var tc = PF.todos.cleanCut(a.todos); if (tc) c.todos = tc; }
      if (Array.isArray(a.history)) c.history = a.history.slice(-HISTORY_MAX).filter(function (h) { return h && (STEP_STATES[h.s] || h.s === 'corrected'); }).map(function (h) { return { s: h.s, by: str(h.by, 80), at: isoOrNull(h.at), reason: str(h.reason, 120) || undefined, differently: h.differently ? { note: str(h.differently.note, 500) } : undefined, values: h.values ? values(h.values) : undefined, fields: h.fields ? values(h.fields) : undefined, skill: three && h.skill ? cleanSkill(h.skill) || undefined : undefined, loop: three && h.loop ? PF.loop.cleanSnapshot(h.loop) || undefined : undefined }; });
      r.steps[k] = c;
    });
    Object.keys(o.gates).forEach(function (k) {
      var g = o.gates[k];
      if (!g || !GATE_STATES[g.s] || k === '__proto__') return;
      var c = { s: g.s, by: str(g.by, 80), at: isoOrNull(g.at), reason: str(g.reason, 200) || undefined, was: GATE_STATES[g.was] ? g.was : undefined, approved: {} };
      Object.keys(g.approved || {}).forEach(function (f) { c.approved[f] = typeof g.approved[f] === 'string' ? V.cut(null, g.approved[f], V.DETAIL_MAX, unit).value : ''; });
      if (three && g.todos) { var gc = PF.todos.cleanCut(g.todos); if (gc) c.todos = gc; }
      r.gates[k] = c;
    });
    (Array.isArray(o.log) ? o.log.slice(-LOG_MAX) : []).forEach(function (l) { if (l && isoOrNull(l.at)) r.log.push({ at: l.at, by: str(l.by, 80), what: str(l.what, 300) }); });
    if (o.ended && outcomeOk(o.ended.outcome) && isoOrNull(o.ended.at)) r.ended = { outcome: o.ended.outcome, by: str(o.ended.by, 80), byName: str(o.ended.byName, 80), at: o.ended.at };
    var bt = badTimes(o, r); if (bt) r._badTimes = bt;
    /* A run on a version this copy can't fully read, or with fields or states it doesn't know (a newer Flightdeck saved it), is
       shown but never recorded or saved here: sanitizing just dropped what this copy doesn't know, so saving would erase it.
       Not saved itself ("_"). */
    var bad = PF.publish.unrunnable(r.snapshot, r.types) || newer(o) || longIds(o);
    /* The one feature that decides how details are measured must be in the run's own list (A.5). */
    if (!bad && three && unit === 'cp' && !(Array.isArray(o.features) && o.features.indexOf('detail-patterns') >= 0)) bad = 'This run\'s features leave out detail-patterns, which its version uses, so it\'s shown read-only.';
    if (bad) r._unrunnable = bad;
    if (three) {
      r.format = FORMAT3;
      if (Array.isArray(o.features)) r.features = PF.envelope.FROZEN.filter(function (f) { return o.features.indexOf(f) >= 0; });
      if (typeof o.app === 'string' && /^\d+\.\d+\.\d+/.test(o.app)) r.app = o.app.slice(0, 40);
      r.typesHash = str(o.typesHash, 16);
      if (o.payload != null) r.payload = JSON.parse(JSON.stringify(o.payload));
      if (o.pins && o.pins.children && Object.keys(o.pins.children).length) r.pins = { children: JSON.parse(JSON.stringify(o.pins.children)) };
      if (Array.isArray(o.migrations)) r.migrations = JSON.parse(JSON.stringify(o.migrations));
      if (o.living !== undefined && PF.todos.cleanLiving(o.living)) r.living = PF.todos.cleanLiving(o.living);
      r = withPins(order3(r));
      /* Jira searches (2.16): the containers read into fresh plain objects with only valid entries (section 5.6). */
      if (searchIn(o)) { var sc3 = searchRead(o); if (sc3) afterJira(r, sc3.add); }
      /* Typed values are checked against the run's own checklist and types; one that isn't canonical stays as written and is
         named (this load only), and migration records not in their frozen shape make the run name-only. */
      var tmap = r.snapshot && !r._unrunnable ? mapOf(r) : null;
      if (tmap && !migrationsOk(o, tmap, r)) return nameOnly(o, needs3(o));
      if (!tmap && Array.isArray(o.migrations) && o.migrations.length) return nameOnly(o, needs3(o));
      var inv = tmap ? invalidValues(r, tmap) : null;
      if (inv) r._invalid = inv;
      /* A test run (2.1) keeps its frozen fields last; any other shape of them is read-only. */
      var tp = testProblem(o);
      /* Anything that claims a test run's fields or a stage is read-only and labeled a test run, so it's never counted. */
      if (tp) { if (!r._unrunnable) r._unrunnable = 'This test run\'s record isn\'t one Flightdeck writes (' + tp + '), so it\'s shown read-only.'; r._test = true; }
      else if (o.test === true) { r.test = true; r.stage = { folder: o.stage.folder }; }
    }
    return three ? reopenAtRead(r, o) : r;
  }
  /* The reader's view of a run file's search containers: { add, bad } with the names it damaged or dropped, or null. */
  function searchRead(o) {
    var map; try { map = mapOf({ folder: o.folder, mapHash: o.mapHash, snapshot: o.snapshot }); } catch (e) { return null; }
    var ids = searchSteps(map).map(function (x) { return x.step.id; });
    var a = cleanSites(o.searchSites), g = cleanGens(o.searchGen, map.meta.context, 'searchGen', GEN_MAX), c = cleanGens(o.searchRec, ids, 'searchRec', REC_MAX);
    return { add: { searchSites: a.sites, searchGen: g.gens, searchRec: c.gens }, bad: a.bad.concat(g.bad, c.bad) };
  }

  return { answerable: answerable, reopenIds: reopenIds, gateInputs: gateInputs, detailValueDef: detailValueDef, detailUnit: detailUnit,
    childCheck: childCheck, childMarks: childMarks, edgeHolds: edgeHolds, linkShape: linkShape, CHILD_HEIGHT: CHILD_HEIGHT, CHILD_LINKS: CHILD_LINKS, isSearchStep: isSearchStep, searchSteps: searchSteps, searchState: searchState, searchProblem: searchProblem, reopenNotice: reopenNotice, searchId: searchId, searchCheck: searchCheck, genDamaged: genDamaged, refreshSearch: refreshSearch, rereadable: rereadable, mergeOverflow: mergeOverflow, SEARCH_PREFIX: SEARCH_PREFIX,
    RUN_ID: RUN_ID, isTest: isTest, pubDir: pubDir, testProblem: testProblem, testLast: testLast,
    FORMAT: FORMAT, FORMAT3: FORMAT3, LOG_MAX: LOG_MAX, openMigrations: openMigrations, shown: shown, consumption: consumption, trimMigrations: trimMigrations, typedDef: typedDef, migrateDetail: migrateDetail, migrationOk: migrationOk, isOpenMigration: isOpen, NEWER: NEWER, PLACEHOLDER: PLACEHOLDER, cleanCopy: cleanCopy, isPlaceholder: isPlaceholder, cleanArchive: cleanArchive, nameOnly: nameOnly, create: create, mapOf: mapOf, mapMemo: mapMemo, valid: valid, sanitize: sanitize, endProblem: endProblem, livingProblem: livingProblem, rawProblem: rawProblem, livingWork: livingWork, repairs: repairs, unexplained: unexplained, canonical: canonical, DRIFT_ALLOW: DRIFT_ALLOW, answered: answered, phaseInfo: phaseInfo, gateStatus: gateStatus, gateOk: gateOk, phaseHeld: phaseHeld,
    phaseOpen: phaseOpen, applies: applies, linkedRuns: linkedRuns, held: held, stepNeeded: stepNeeded, canStartChild: canStartChild, phaseSkipped: phaseSkipped, condFields: condFields, canPass: canPass, canWaive: canWaive, allGatesOk: allGatesOk, headline: headline, fill: fill, fillOffered: fillOffered, solo: solo, involved: involved, log: addLog, evidenceFor: evidenceFor, checkEvidence: checkEvidence, checkFill: checkFill,
    pause: pause, resume: resume, activeMs: activeMs, schedule: schedule, linkChild: linkChild, settleChild: settleChild, childPinProblem: childPinProblem, childVerdict: childVerdict, resultMoved: resultMoved, resultChanged: resultChanged, resultMarks: resultMarks, RESULT_CHANGED: RESULT_CHANGED, unsettleResult: unsettleResult, todoLand: todoLand, unsettleLoop: unsettleLoop, resultFit: resultFit, answerOf: answerOf, resultOf: resultOf, outcomeText: outcomeText, resultHeld: resultHeld, acceptsOf: acceptsOf, boundSource: boundSource, teamUnrecorded: teamUnrecorded, childHeld: childHeld, childCurrent: childCurrent, childDetails: childDetails, detailKey: detailKey, childProblem: childProblem, jiraProblem: jiraProblem, jiraFor: jiraFor, childOutcome: childOutcome, rotation: rotation, analytics: analytics, fieldsOf: fieldsOf, effStep: effStep, setFields: setFields,
    done: done, na: na, block: block, clear: clear, differently: differently, doneDifferently: doneDifferently, start: start, setDeadline: setDeadline,
    pass: pass, waive: waive, fail: fail, reopen: reopen, setDetail: setDetail, detailImpact: detailImpact, unsetDetails: unsetDetails, setRole: setRole,
    handOff: handOff, pickUp: pickUp, takeOver: takeOver, legacyLinks: legacyLinks, continuation: continuation, continued: continued, skillWarning: skillWarning, cleanSkill: cleanSkill, LEGACY_CHILD: LEGACY_CHILD, waitingForHandoff: waitingForHandoff, compare: compare, adopt: adopt, addFollowUp: addFollowUp, removeFollowUp: removeFollowUp, corrections: corrections, end: end, myNext: myNext, nextUp: nextUp, marks: marks, standing: standing, nextInPhase: nextInPhase, totals: totals, receipt: receipt, blockedSteps: blockedSteps
  };
})();
