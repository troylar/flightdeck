/* Shapes for other apps (docs/apps.md): what `flightdeck processes | process | runs | run | next | followups --json` and
   `flightdeck plan request` print,
   built only from the app's own rules (R.nextUp, R.myNext, R.headline, R.totals, R.evidenceFor, PF.followups.list), so an
   app reads exactly what a person sees. Pure: no files. One versioned envelope (flightdeck-read/1); adding a field keeps
   the version, removing one or changing what it means is a new version. People are an ID and a name: people-directory
   email fields are omitted. (contract.js already means the AGENTS.md hash contract, hence this name.) */
PF.appjson = (function () {
  'use strict';
  var R = PF.run, M = PF.map, T = PF.types, P = PF.publish, F = PF.followups;
  var CONTRACT = 'flightdeck-read/1', CONTRACT2 = 'flightdeck-read/2', VERSIONS = [1, 2];
  var NOTE = 'Read from the team folder just now; another computer may be a minute ahead. A passed gate means passed for those details, by that person, at that time. People-directory email fields are omitted.';
  /* Every problem is one file or folder and one of these. */
  var KINDS = ['unreadable', 'nofile', 'malformed', 'newer', 'unusable', 'conflict', 'still-syncing', 'link', 'skipped', 'vanished', 'child-mark'];

  /* ---- the schema: what each command's data holds, checked by conforms() and documented in docs/apps.md ----
     'string', 'number', 'boolean'; [x] a list of x; { k: x } an object with exactly these keys; opt(x) x or null;
     map(x) an object of any keys whose values are x. */
  function opt(x) { return { $or: [x, 'null'] }; }
  function map(x) { return { $map: x }; }
  var PERSON = { id: 'string', name: opt('string') };
  var EVIDENCE = { name: 'string', label: 'string', kind: 'string', required: 'boolean', options: ['string'] };
  var TIMING = { at: opt('string'), due: opt('string'), after: opt('string') };
  var VERSION = { folder: 'string', version: opt('number'), publishedAt: opt('string'), publishedBy: opt('string'), usable: 'boolean', why: opt('string'), clash: 'boolean' };
  var ABOUT = { id: 'string', title: 'string', category: 'string', group: ['string'], tags: ['string'], owner: opt('string') };
  var HEADLINE = { status: 'string', text: 'string', detail: 'string' };
  var SUMMARY = { key: 'string', id: 'string', process: 'string', title: 'string', version: 'number', folder: 'string', state: 'string', paused: 'boolean',
    created: 'string', ended: opt({ outcome: 'string', at: 'string', by: opt(PERSON) }), recorder: opt(PERSON), details: map('string'),
    progress: { done: 'number', total: 'number' }, headline: HEADLINE, readOnly: opt('string'), marksComplete: 'boolean' };
  var DECISION = { status: 'string', by: opt(PERSON), at: 'string', rev: 'number', ticket: opt('string'), link: opt('string'), to: opt('string'), reason: opt('string'), note: opt('string') };
  var FOLLOWUP = { key: 'string', process: 'string', run: 'string', runTitle: 'string', runEnded: 'boolean', id: 'string', text: 'string', owner: opt(PERSON),
    ticket: 'string', step: 'string', at: 'string', status: 'string', label: 'string', tie: 'boolean', decision: opt(DECISION) };
  var ROLE = { role: 'string', person: opt(PERSON) };
  /* What a run waits on (4.1, next's waitingOn): a person in a role, a linked run, a report nobody decided, or a to-do. */
  var WAIT = { $or: [{ kind: 'string', role: 'string', person: opt(PERSON), step: opt('string'), gate: opt('string') }, { kind: 'string', step: 'string', process: 'string', id: 'string' },
    { kind: 'string', step: 'string', producer: { name: 'string', version: 'string' }, id: 'string', verdict: 'string' }, { kind: 'string', id: 'string', text: 'string', gate: 'string' }] };
  /* A {jira.search} step (2.16, design section 6.1) carries search: the template in a version, resolved from the run's details
     and its copied address in a run. Every other step is exactly as before, without the key. */
  var SEARCH_TPL = { query: opt('string'), filter: opt('string'), results: 'string', what: 'string', site: opt('string'), uses: ['string'] };
  var SEARCH_RUN = extend(SEARCH_TPL, { jql: opt('string'), link: opt('string'), searchId: opt('string'), ready: 'boolean', why: opt('string') });
  function orSearch(base, kind) { return { $or: [base, extend(base, { search: kind === 'run' ? SEARCH_RUN : SEARCH_TPL })] }; }
  /* A linked step with module results (3.0) carries their fields; every other step is exactly as before. */
  function orResult(base, more) { var o = base.$or ? base.$or : [base]; return { $or: o.concat(o.map(function (x) { return extend(x, more); })) }; }
  var SCHEMA = {
    envelope: { contract: 'string', app: 'string', readAt: 'string', complete: 'boolean', problems: [{ path: 'string', kind: 'string', why: 'string' }], note: 'string', data: map('any') },
    error: { contract: 'string', app: 'string', error: { kind: 'string', why: 'string' }, problems: [{ path: 'string', kind: 'string', why: 'string' }] },
    processes: { processes: [{ id: 'string', title: 'string', category: 'string', group: ['string'], tags: ['string'], owner: opt('string'), latest: opt({ version: 'number', folder: 'string' }), versions: [VERSION] }] },
    process: { process: ABOUT, version: VERSION, usable: 'boolean', evidenceFrom: 'string', context: ['string'], roles: ['string'], types: [{ id: 'string', label: 'string' }],
      phases: [{ id: 'string', title: 'string', mode: 'string', tracks: [{ id: 'string', title: 'string', roles: ['string'] }],
        steps: [{ id: 'string', text: 'string', type: 'string', must: 'boolean', planned: 'boolean', roles: ['string'], binds: ['string'], sets: ['string'], fields: map('string'), track: opt('string'), timing: TIMING, evidence: [EVIDENCE] }],
        gate: { id: 'string', title: 'string', implicit: 'boolean', owner: opt('string'), approves: 'string', binds: ['string'], note: 'string', timing: TIMING } }] },
    runs: { runs: [SUMMARY], planned: [{ id: 'string', process: 'string', title: 'string', version: opt('number'), when: opt('string'), by: 'string', created: opt('string'), note: 'string',
      details: map('string'), roles: map('string'), status: 'string', run: opt('string'), startsOn: opt({ version: 'number', folder: 'string' }), versionMissing: opt('boolean'),
      copies: 'number', copiesDiffer: 'boolean', requestedBy: opt({ name: 'string', version: 'string' }), held: opt({ why: 'string', files: [{ file: 'string', kind: 'string' }] }) }] },
    run: { run: opt(extend(SUMMARY, { roles: [ROLE],
      steps: [{ id: 'string', phase: 'string', text: 'string', type: 'string', must: 'boolean', roles: ['string'], state: 'string', by: opt(PERSON), at: opt('string'), reason: opt('string'),
        values: map('string'), differently: opt({ note: 'string', by: opt(PERSON), at: opt('string') }), marks: ['string'], child: opt({ process: 'string', id: 'string' }), evidence: [EVIDENCE] }],
      gates: [{ id: 'string', phase: 'string', title: 'string', status: 'string', by: opt(PERSON), at: opt('string'), reason: opt('string'), approved: map('string') }],
      followUps: [FOLLOWUP] })) },
    next: { run: 'string', person: opt(PERSON),
      next: opt({ kind: 'string', headline: HEADLINE, phase: opt({ index: 'number', id: 'string', title: 'string' }), step: opt(orSearch({ id: 'string', text: 'string', roles: [ROLE] }, 'run')),
        gate: opt({ id: 'string', title: 'string', status: 'string', owner: opt('string') }),
        tracks: [{ id: 'string', title: 'string', left: 'number', step: opt({ id: 'string', text: 'string' }), people: [PERSON] }], waitingOn: [WAIT] }),
      mine: opt({ phase: { index: 'number', id: 'string', title: 'string' }, step: { id: 'string', text: 'string' } }) },
    followups: { followUps: [FOLLOWUP] },
    /* flightdeck plan request (1.20): what it did, and the plan as written, as already in the folder, or as it would be written. */
    request: { request: { id: 'string', file: 'string', status: 'string', plan: opt({ id: 'string', process: 'string', version: 'number', title: 'string', details: map('string'),
      roles: map('string'), when: opt('string'), note: 'string', by: 'string', created: 'string' }), leftEmpty: ['string'], run: opt('string') } },
    /* flightdeck report check | write (2.0, flightdeck-read/2): the report as read, where it goes, and what it would mean. */
    report: { report: { file: 'string', sha256: opt('string'), status: 'string', run: 'string', step: 'string', id: 'string', verdict: 'string', producer: { name: 'string', version: 'string' },
      created: 'string', applies: opt('string'), warnings: ['string'] } },
    /* flightdeck report targets (2.0, flightdeck-read/2): running runs and the steps a report can be written for. */
    targets: { runs: [{ key: 'string', title: 'string', folder: 'string', version: 'number', recorder: opt(PERSON), details: map('string'),
      steps: [orSearch({ id: 'string', phase: 'string', text: 'string', type: 'string', state: 'string', binds: ['string'], evidence: [EVIDENCE], accepts: 'boolean', why: opt('string') }, 'run')] }] }
  };
  /* ---- contract 2 (Flightdeck 2.0): the same commands; 2.0 versions and run/3 runs are data, and values are typed ----
     A detail or evidence value: its kind, the stored text, the value (a string for numbers, a boolean for yes/no, null when
     empty, waiting or not valid), whether the stored text is valid, and the latest migration record about it. */
  var MIGRATION = { path: 'string', at: 'string', from: 'string', source: 'string', verdict: 'string', result: opt('string'), resolved: opt({ by: opt(PERSON), at: 'string', value: 'string' }), open: 'boolean' };
  var VALUE = { type: 'string', text: 'string', value: { $or: ['string', 'boolean', 'null'] }, valid: 'boolean', migration: opt(MIGRATION) };
  var EVIDENCE2 = extend(EVIDENCE, { type: 'string' });
  var PIN = { process: 'string', version: 'number', folder: 'string', mapHash: 'string', typesHash: 'string' };
  /* Conditions (2.1): whether a step or a phase (on its gate) applies in the run: true, false (Not needed) or null (held). */
  var APPLIES = { $or: ['boolean', 'null'] };
  /* Test runs (2.1): test says a run is one; stage names its stage folder (null for any other run). */
  /* Module results (3.0): result is the run's own (its checklist's result: and the value its decision set, '' until then),
     outcome how it ended in words ("Completed · needs-work"), null while it runs. Both appear only on a run of a checklist that declares a result. */
  var SUMMARY2 = extend(SUMMARY, { format: 'string', features: ['string'], details: map(VALUE), test: 'boolean', stage: opt({ folder: 'string' }) });
  var RESULT2 = { result: opt({ name: 'string', value: 'string' }), outcome: opt('string') };
  /* A linked step held by the result its run returned (3.0): that run, the result, and the reason the step gives. */
  var HELD_BY = { process: 'string', id: 'string', result: 'string', reason: 'string' };
  /* awaiting (3.0): the linked run ended (or changed) and only the parent's recorder settles the step; reads never write. */
  var CHANGED = { step: 'string', process: 'string', id: 'string', result: 'string', reason: 'string' };
  var AWAITING = { process: 'string', id: 'string', result: 'string', reason: 'string' };
  var FOLLOWUP2 = extend(FOLLOWUP, { test: 'boolean' });
  /* A detail that must match a pattern (2.16, Appendix A) carries pattern; every other detail is exactly as before. */
  var DETAIL = { name: 'string', type: 'string', options: ['string'] };
  var DESIGN_TIP = { id: 'string', at: 'string', ref: opt('string'), text: 'string' };
  var STEP_REF = { id: opt('string'), excerpt: 'string' };
  var LIB_CHECKLIST = { process: 'string', title: 'string', source: 'string', version: opt('number'), folder: opt('string'), owner: opt('string'), runs: 'string',
    context: [{ name: 'string', type: 'string' }], roles: ['string'],
    steps: [{ id: 'string', phase: 'string', type: 'string', text: 'string', must: 'boolean', roles: ['string'], fields: map('string') }],
    searches: [{ step: 'string', query: opt('string'), filter: opt('string'), normalized: opt('string'), results: opt('string'), site: opt('string') }],
    gates: [{ id: 'string', phase: 'string', title: 'string', implicit: 'boolean', owner: opt('string'), approves: 'string', pattern: opt('string') }],
    sets: [{ step: 'string', names: ['string'] }], children: [{ step: 'string', process: 'string', version: opt('number'), pass: ['string'], carry: ['string'] }],
    types: ['string'], teamTypes: ['string'], unknownTypes: ['string'], skills: [{ name: 'string', implements: opt('number'), steps: opt(['string']), status: 'string' }] };
  /* Living runs (4.0, docs/design.md 45): only a run that has to-dos (r.living) carries these, read as every window reads them
     (r._tdv, PF.todos.view, set by the reader with the run's to-do records). todoCounts: open and all to-dos, requests waiting
     for a person, and whether a to-do record couldn't be read (held: approval waits). todoHolds: why any gate is held by them. */
  var TODO_COUNTS = { open: 'number', total: 'number', waiting: 'number', held: 'boolean' };
  var TODO_ROW = { id: 'string', text: 'string', state: 'string', beforeGate: opt('string'), gate: opt('string'), owner: opt(PERSON), reason: opt('string'), addedReason: opt('string'), to: opt('string') };
  /* Who asked: a person, or a tool and its version, as the record says (and flightdeck todo list prints). */
  var TODO_BY = { $or: [{ person: 'string' }, { tool: 'string', version: 'string' }] };
  var TODO_REQ = { id: 'string', op: 'string', todo: opt('string'), status: 'string', why: opt('string'), by: opt(TODO_BY), requester: opt('string') };
  var NEXT2 = extend(SCHEMA.next, { next: opt(extend(SCHEMA.next.next.$or[0], { step: opt(orResult(orSearch({ id: 'string', text: 'string', roles: [ROLE] }, 'run'), { heldBy: opt(HELD_BY), awaiting: opt(AWAITING) })) })) });
  /* flightdeck draft check (2.13): the verdict the Publish dialog gives the text, from the folder as it is now. from: the draft
     in maps/drafts/ (ref its path) or the file given with --from (ref null); rev: SHA-256 of the text checked. */
  var DRAFT_CHECK = { process: 'string', from: { kind: 'string', ref: opt('string'), rev: 'string' }, checks: { blockers: ['string'], suggestions: ['string'],
    /* blockerSteps and suggestionSteps (3.0): the step each finding names, in the same order, or null. */
    blockerSteps: [opt(STEP_REF)], suggestionSteps: [opt(STEP_REF)] }, publish: { ok: 'boolean', blockers: ['string'] },
    /* design (3.0): PF.library.lints, advice that never stops publishing; library says whether every published checklist
       was read for the tips that compare with them. */
    design: { tips: [DESIGN_TIP], library: { complete: 'boolean', note: 'string' } } };
  var SCHEMA2 = {
    envelope: SCHEMA.envelope, error: SCHEMA.error, processes: SCHEMA.processes,
    next: orResult(NEXT2, { todos: { open: 'number', holds: ['string'] } }), followups: { followUps: [FOLLOWUP2] }, request: SCHEMA.request,
    /* stage: the staged version shown (process --stage), else null. */
    process: orResult(extend(SCHEMA.process, { format: 'string', features: ['string'], stage: opt({ folder: 'string', proposed: 'number', stagedBy: 'string', stagedAt: 'string' }), details: [{ $or: [DETAIL, extend(DETAIL, { pattern: 'string' })] }],
      phases: [extend(SCHEMA.process.phases[0], { when: ['string'], steps: [orResult(orSearch(extend(SCHEMA.process.phases[0].steps[0], { when: ['string'], evidence: [extend(EVIDENCE2, { min: opt('string'), max: opt('string'), unit: opt('string') })] }), 'template'), { accepts: opt(['string']), imports: opt('string') })] })] }), { result: { name: 'string', options: ['string'], step: opt('string') } }),
    /* testRunsLeftOut: test runs that match but aren't listed (D3: left out unless asked for with --tests). */
    runs: { runs: [orResult(orResult(SUMMARY2, RESULT2), { todoCounts: TODO_COUNTS })], planned: [extend(SCHEMA.runs.planned[0], { format: 'string', pin: opt({ folder: 'string', version: 'number' }) })], testRunsLeftOut: 'number' },
    run: { run: opt(orResult(orResult(orResult(extend(SUMMARY2, { roles: [ROLE], pins: map(PIN), migrations: [MIGRATION],
      steps: [orResult(orSearch(extend(SCHEMA.run.run.$or[0].steps[0], { values: map(VALUE), evidence: [EVIDENCE2], applies: APPLIES, held: opt('string') }), 'run'), { accepts: opt(['string']), result: opt('string'), heldBy: opt(HELD_BY), awaiting: opt(AWAITING) })],
      gates: [extend(SCHEMA.run.run.$or[0].gates[0], { applies: APPLIES })], followUps: [FOLLOWUP2] }), RESULT2), { resultsChanged: [CHANGED] }), { todoCounts: TODO_COUNTS, todos: [TODO_ROW], todoRequests: [TODO_REQ], todoHolds: ['string'], receipt: opt({ id: 'string', state: 'string', why: opt('string') }) })) },
    draftCheck: DRAFT_CHECK,
    /* flightdeck draft check with several drafts (4.2): one row per draft in the order asked (--all: by process ID), each
       with the verdict draftCheck gives one draft (its design tips with the route tips added) and no error, or no verdict
       and an error. */
    draftCheckBatch: { results: [{ $or: [{ process: 'string', verdict: DRAFT_CHECK, problems: SCHEMA.envelope.problems, error: 'null' }, { process: 'string', verdict: 'null', problems: SCHEMA.envelope.problems, error: SCHEMA.error.error }] }],
      summary: 'string', routeAdvice: { complete: 'boolean', note: 'string' } },
    /* flightdeck library inspect (3.0): PF.library.inspect, every checklist normalized, what links to what, and candidates
       that look alike across checklists, each with its reason. */
    library: { checklists: [LIB_CHECKLIST], usedBy: [{ process: 'string', by: { process: 'string', source: 'string', step: 'string', version: opt('number') } }],
      overlaps: [{ kind: 'string', reason: 'string', key: 'string', items: [{ process: 'string', source: 'string', id: 'string' }] }],
      stepTypes: [{ id: 'string', team: 'boolean', usedBy: [{ process: 'string', source: 'string', steps: ['string'] }] }],
      completeness: { complete: 'boolean', unread: [{ process: opt('string'), path: 'string', why: 'string' }], note: 'string' } },
    /* flightdeck type read and type list (2.14): one step-type file as the command reads it (state, the SHA-256 of its exact
       bytes, what the app makes of it), and every .json entry in step-types/ in the order the app's loader reads them. */
    stepType: { type: { id: 'string', path: 'string', state: 'string', rev: opt('string'), bytes: opt('number'), bom: opt('boolean'), lineEndings: opt('string'), utf8: opt('boolean'),
      text: opt('string'), def: { $or: [map('any'), 'null'] }, errors: ['string'], needs: opt('string'), position: opt('number'), selected: opt('boolean'), usable: opt('boolean') } },
    stepTypes: { types: [{ file: 'string', id: opt('string'), state: 'string', rev: opt('string'), kind: 'string', position: opt('number'), selected: opt('boolean'), usable: opt('boolean'),
      copyOf: opt('string'), errors: ['string'] }], limit: 'number', count: 'number' }
  };
  /* flightdeck-write/1 (2.14): what a checked write did. written is true, false or null (it may or may not have been
     written); back is what the read-back found; history and cleanup are reported on their own (docs/apps.md). */
  var WRITE1 = { contract: 'string', app: 'string', command: 'string', path: opt('string'), operation: opt('string'), outcome: 'string', written: { $or: ['boolean', 'null'] },
    rev: { expected: opt('string'), before: opt('string'), after: opt('string'), now: opt('string') }, back: opt('string'),
    load: opt({ position: 'number', limit: 'number', selected: 'boolean', from: 'string' }), existing: opt('string'), appLoads: opt('boolean'),
    checks: { errors: ['string'], warnings: ['string'], omitted: { before: opt('string'), after: opt('string') } }, askedBy: opt({ id: 'string', name: 'string' }),
    history: opt({ path: 'string', written: { $or: ['boolean', 'null'] }, why: opt('string') }), cleanup: opt({ leftover: ['string'], why: 'string' }),
    error: opt({ kind: 'string', why: 'string' }), words: 'string', readAt: 'string', complete: 'boolean', problems: [{ path: 'string', kind: 'string', why: 'string' }] };
  function extend(a, b) { var o = {}; Object.keys(a).forEach(function (k) { o[k] = a[k]; }); Object.keys(b).forEach(function (k) { o[k] = b[k]; }); return o; }

  /* What's wrong with a value against a schema entry: a list of "where: what" lines, empty when it conforms. */
  function conforms(v, d, at) {
    var out = [], here = at || 'data';
    function kind(x) { return x === null ? 'null' : Array.isArray(x) ? 'list' : typeof x; }
    if (typeof d === 'string') {
      if (d === 'any') return out;
      if (kind(v) !== (d === 'null' ? 'null' : d)) out.push(here + ': ' + kind(v) + ', not ' + d);
      return out;
    }
    if (Array.isArray(d)) {
      if (!Array.isArray(v)) return [here + ': ' + kind(v) + ', not a list'];
      v.forEach(function (x, i) { out = out.concat(conforms(x, d[0], here + '[' + i + ']')); });
      return out;
    }
    if (d.$or) {
      var tries = d.$or.map(function (x) { return conforms(v, x, here); });
      if (tries.some(function (e) { return !e.length; })) return [];
      /* The most useful complaint is the one about the shape that isn't null. */
      return tries.filter(function (e, i) { return d.$or[i] !== 'null'; })[0] || tries[0];
    }
    if (kind(v) !== 'object') return [here + ': ' + kind(v) + ', not an object'];
    if (d.$map) { Object.keys(v).forEach(function (k) { out = out.concat(conforms(v[k], d.$map, here + '.' + k)); }); return out; }
    Object.keys(d).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(v, k)) out.push(here + '.' + k + ': missing'); else out = out.concat(conforms(v[k], d[k], here + '.' + k)); });
    Object.keys(v).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(d, k)) out.push(here + '.' + k + ': extra'); });
    return out;
  }

  /* ---- the envelope ---- */
  /* A problem's identity, its path and kind: every list of problems keeps one per identity, the first met (repo's ledger,
     the route tips, the command's merges). */
  function problemKey(p) { return String(p.path) + '\u0000' + p.kind; }
  /* Several lists of problems as one, each identity once, the first met kept. join: every other why met for it, each once,
     is added after the first, so none is lost (two versions linked steps need from one process folder). */
  function problemUnion(lists, join) {
    var by = Object.create(null), out = [];
    (lists || []).forEach(function (list) {
      (list || []).forEach(function (x) {
        var k = problemKey(x), had = by[k];
        if (!had) { by[k] = had = { p: { path: x.path, kind: x.kind, why: x.why }, whys: [] }; out.push(had); }
        if (x.why && (had.whys.length ? join : true) && had.whys.indexOf(String(x.why)) < 0) had.whys.push(String(x.why));
      });
    });
    return out.map(function (h) { if (join && h.whys.length) h.p.why = h.whys.join(' '); return h.p; });
  }
  function problemList(problems) {
    (problems || []).forEach(function (p) { if (KINDS.indexOf(p.kind) < 0) throw new Error('Unknown problem kind: ' + p.kind); });
    return (problems || []).map(function (p) { return { path: String(p.path), kind: p.kind, why: String(p.why || '') }; })
      .sort(function (a, b) { return a.path < b.path ? -1 : a.path > b.path ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0; });
  }
  function contractOf(n) { return +n === 2 || n === CONTRACT2 ? CONTRACT2 : CONTRACT; }
  function envelope(app, readAt, problems, data, c) {
    var list = problemList(problems);
    return { contract: contractOf(c), app: String(app || ''), readAt: String(readAt || ''), complete: list.length === 0, problems: list, note: NOTE, data: data || {} };
  }
  /* No data at all: kind 'failed' (exit 1), 'not-found' (exit 5), 'contract' or 'usage' (exit 1). problems: what the read
     met before it stopped, the same ledger an envelope reports (empty when nothing was read). */
  function failure(app, kind, why, problems, c) { return { contract: contractOf(c), app: String(app || ''), error: { kind: kind, why: String(why) }, problems: problemList(problems) }; }

  /* draft check with several drafts (4.2): data for SCHEMA2.draftCheckBatch. rows: [{ process, verdict, problems,
     routesComplete } or { process, problems, error }]. A row is ready only with a verdict that publishes and no problem; a
     known blocker is a blocker even when part of the folder couldn't be read; anything else couldn't be fully checked.
     unlisted: drafts couldn't be listed, or one couldn't be read and has no row. */
  function draftBatch(rows, unlisted) {
    var ready = 0, blocked = 0, unchecked = 0, tips = 0, routes = !unlisted;
    var results = (rows || []).map(function (r) {
      var v = r.error ? null : r.verdict, problems = problemList(r.problems);
      if (v) tips += v.design.tips.length;
      if (v && !v.publish.ok) blocked++; else if (v && !problems.length) ready++; else unchecked++;
      if (!v || !r.routesComplete) routes = false;
      return { process: String(r.process), verdict: v, problems: problems, error: v ? null : { kind: r.error.kind, why: String(r.error.why) } };
    });
    var summary = ready + ' ready to publish \u00b7 ' + blocked + ' with blockers \u00b7 ' + tips + (tips === 1 ? ' tip' : ' tips') +
      (unchecked ? ' \u00b7 ' + unchecked + ' couldn\'t be fully checked' : '') + (unlisted ? ' \u00b7 Some drafts couldn\'t be listed or read' : '');
    return { results: results, summary: summary, routeAdvice: { complete: routes, note: routes ? PF.library.ROUTE_NOTE.complete : PF.library.ROUTE_NOTE.skipped } };
  }

  /* People are an ID and the name people.json gives it; nothing else from the directory, emails least of all. */
  function names(people) {
    var byId = Object.create(null);
    (people || []).forEach(function (p) { if (p && typeof p.id === 'string') byId[p.id] = typeof p.name === 'string' ? p.name : null; });
    return function (id) { if (!id || typeof id !== 'string') return null; return { id: id, name: Object.prototype.hasOwnProperty.call(byId, id) ? byId[id] : null }; };
  }
  /* Text from a file's value: a string, number or boolean as text, anything else (an object, even one with its own
     toString) as empty, so a value in the wrong shape can never throw or show up as code. */
  function s(v) { return typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : ''; }
  function orNull(v) { var t = s(v); return t === '' ? null : t; }
  function strMap(o) { var c = Object.create(null); Object.keys(o || {}).forEach(function (k) { c[k] = s(o[k]); }); return c; }
  function list(v) { return String(v || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  function timing(f) { f = f || {}; return { at: orNull(f.at), due: orNull(f.due), after: orNull(f.after) }; }
  function evidence(listIn) {
    return (listIn || []).map(function (d) { return { name: s(d.name), label: s(d.label || d.name), kind: s(d.kind || 'text'), required: !!d.required, options: Array.isArray(d.options) ? d.options.map(s) : [] }; });
  }

  /* ---- contract 1 keeps what Flightdeck 1.x could read (docs/apps.md) ----
     It shows exactly what 1.18 showed, so a script that never asked for more never sees a 2.0 record as data: a 2.0 version
     (preflight-publication/2) is named as newer, never usable and never the latest; a run/3 is listed by name only, as
     newer. Both stay problems (exit 4), as 1.18 names them. */
  var V1_WHY = ' flightdeck-read/1 shows only what Flightdeck 1.x reads, so it names this instead of reading it.';
  function v1Pub(p) {
    if (!p || !p.ok || !p.info || p.info.format !== P.FORMAT2) return p;
    var out = {}; Object.keys(p).forEach(function (k) { out[k] = p[k]; });
    var v = typeof p.info.version === 'number' ? 'v' + p.info.version : 'This version';
    out.ok = false; out.unusable = true; out.newer = true; out.needs = '2.0';
    out.why = v + ' was published with Flightdeck 2.0 (it uses ' + (Array.isArray(p.info.features) ? p.info.features.join(', ') : 'its features') + ').' + V1_WHY;
    return out;
  }
  function v1Processes(list) {
    return (list || []).map(function (proc) {
      var pubs = (proc.pubs || []).map(v1Pub), out = {};
      if (pubs.every(function (p, i) { return p === proc.pubs[i]; })) return proc;
      Object.keys(proc).forEach(function (k) { out[k] = proc[k]; });
      out.pubs = pubs; out.index = P.index(pubs);
      return out;
    });
  }
  function v1Run(r) {
    if (!r || r.format !== R.FORMAT3) return r;
    var out = R.nameOnly(r, '2.0');
    if (out) out._unrunnable = R.NEWER + ' Made with Flightdeck 2.0.' + V1_WHY;
    return out;
  }

  /* ---- processes and versions ---- */
  /* Why a version can't be used, as a problem kind: from a newer Flightdeck, unusable here, still arriving, or damaged. */
  function pubProblem(res) {
    var why = s(res && res.why);
    if (res && res.unusable) return { kind: res.newer || why.indexOf(P.NEWER) === 0 ? 'newer' : 'unusable', why: why };
    if (/^Still syncing|^Files don't match/.test(why)) return { kind: 'still-syncing', why: why };
    return { kind: 'malformed', why: why || 'This version can\'t be read.' };
  }
  /* ---- One run's verdict (runs, run and next, and every evidence read, CLI and app alike) ---- */
  /* A run this copy can only list by name: saved by a newer Flightdeck (its format, fields this copy doesn't know, or its own
     frozen checklist and step types using features this copy can't read). A run on a version that's only unusable here
     still reads; its version is named instead. */
  function newerRun(r) {
    var why = r._unrunnable || '';
    if (!why) return false;
    if (r.snapshot === '' || why.indexOf(R.NEWER) === 0) return true;
    return why.indexOf(P.NEWER) === 0 && !!P.unrunnable(r.snapshot, r.types);
  }
  /* Which times R.sanitize couldn't read (r._badTimes), in words, or ''. */
  function badTimesWhy(b) {
    if (!b) return '';
    var names = { created: 'the start', ended: 'the end', pauses: 'an earlier pause', paused: 'the pause under way', log: 'a log entry' };
    return Object.keys(b).map(function (k) { return k === 'log' && Array.isArray(b.log) && b.log.length > 1 ? b.log.length + ' log entries' : names[k] || k; }).join(', ');
  }
  /* Whether a place where the file and what the app reads differ is already named: the same place, one inside the other, or
     another entry of the same list (dropping one entry shifts the rest). */
  function explained(p, named) {
    var base = function (x) { return x.replace(/\[\d+\].*$/, ''); }, starts = function (a, b) { return a.indexOf(b) === 0; };
    return named.some(function (e) { return p === e || starts(p, e + '.') || starts(p, e + '[') || starts(e, p + '.') || starts(e, p + '[') || (/\[/.test(p) && /\[/.test(e) && base(p) === base(e)); });
  }
  function runProblems(r) {
    var out = [], key = r.process + '/' + r.id, dir = 'runs/' + key + '/', isNewer = newerRun(r);
    if (isNewer) out.push({ path: dir + 'run.json', kind: 'newer', why: '"' + r.title + '" (' + key + '): ' + r._unrunnable });
    /* Times sanitize couldn't read, and every other record it dropped, cut or replaced: one problem for the file, naming each. */
    var bt = isNewer ? '' : badTimesWhy(r._badTimes), fixed = isNewer ? [] : (r._repairs || []).map(function (x) { return x.at + ' (' + x.what + ')'; }), parts = [];
    if (bt) parts.push('Some times in this file couldn\'t be read (' + bt + ').');
    if (fixed.length) parts.push('Records this copy dropped or changed: ' + fixed.slice(0, 20).join(', ') + (fixed.length > 20 ? ', and ' + (fixed.length - 20) + ' more' : '') + '.');
    /* The safety net: anywhere else sanitize's result differs from the file (R.unexplained), not already named above. */
    var named = (r._repairs || []).map(function (x) { return x.at; }).concat(Object.keys(r._badTimes || {}));
    var other = isNewer ? [] : (r._drift || []).filter(function (p) { return !explained(p, named); });
    if (other.length) parts.push('Other places this copy reads differently from the file: ' + other.slice(0, 20).join(', ') + (other.length > 20 ? ', and ' + (other.length - 20) + ' more' : '') + '.');
    if (parts.length) out.push({ path: dir + 'run.json', kind: 'malformed', why: parts.join(' ') + ' The run is shown as the app shows it, without them.' });
    /* VE: its own checklist can't be run by this copy (a step type it doesn't have, for one) and nothing above says so: named at
       the run, so a reader holds rather than reporting nothing. */
    var snapWhy = isNewer || !r._unrunnable ? '' : P.unrunnable(r.snapshot, r.types);
    if (snapWhy) out.push({ path: dir + 'run.json', kind: 'unusable', why: '"' + r.title + '" (' + key + '): its checklist can\'t be run by this copy: ' + snapWhy });
    /* WB: a part of the run an ordinary read couldn't take in (repo's run._parts: a link, a notes file gone when read). */
    (r._parts || []).forEach(function (x) { if (x && typeof x.path === 'string' && x.path.indexOf(dir) === 0) out.push({ path: x.path, kind: String(x.kind || 'unreadable'), why: String(x.why || '') }); });
    if (r._conflicts && r._conflicts.length) out.push({ path: dir, kind: 'conflict', why: 'Conflict copies or lost saves beside this run: ' + r._conflicts.join(', ') + '. A person resolves them in the app.' });
    return out;
  }
  /* One run, judged the same way by runs, run and next, so a summary never says other than the run itself: its version
     (pub: what readVersion or the version list found; a version that isn't in the folder reads as missing files, as
     readVersion finds it; null when the command doesn't read versions) decides why it's read-only, as the app decides it
     (unusable here, or changed since the run started: R's own reason comes first), then every problem of the run file
     and of that version. Sets r._unrunnable; returns the problems. */
  function judgeRun(r, pub) {
    /* A test run's version is its stage (2.1): staged/<process>/<stage>/, whose proposed number is the run's version. */
    var test = R.isTest(r) && typeof r.folder === 'string' && P.STAGE.test(r.folder);
    var out = [], valid = typeof r.folder === 'string' && (test || !!P.versionOf(r.folder)) && /^[a-z0-9][a-z0-9-]{0,59}$/.test(r.process);
    var dir = R.pubDir(r);
    if (pub && valid && !pub._readFailed) {
      var info = pub.ok && test ? { folder: pub.info.folder, mapHash: pub.info.mapHash, version: pub.info.stage.proposed } : pub.info;
      var why = pub.unusable ? pub.why : pub.ok ? PF.repo.runMismatch(r, info) : '';
      if (why && !r._unrunnable) r._unrunnable = why;
      if (!pub.ok) { var x = pubProblem(pub); out.push({ path: dir, kind: x.kind, why: x.why }); }
      /* The version is fine; the run doesn't match it. Named at the run, so the version is never taken as unreadable. */
      else if (why) out.push({ path: 'runs/' + r.process + '/' + r.id + '/run.json', kind: 'unusable', why: 'This run doesn\'t match its version ' + r.folder + ' (its checklist or version number differs from the version\'s record), so the app opens it read-only.' });
    }
    return out.concat(runProblems(r));
  }
  /* A source run's checked read (PF.repo.readRunOnly: { run, pub, bad, nofile }) and its version, judged as runs judges them:
     one verdict for every writer that rests on a run, the command line's and the app's alike (WD). Every problem by path and
     kind, from the read's own diagnostics (a run.json missing, malformed, with an unknown field, from a newer Flightdeck, or
     with a damaged snapshot) to a version that couldn't be read at all. [] when it can be trusted. what: how the caller names
     it ("The run this keeps from"), used: what can't be done ("nothing can be kept from it"). */
  function sourceProblems(one, proc, runId, what, used) {
    var out = [], add = function (q) { if (!out.some(function (x) { return x.path === q.path && x.kind === q.kind; })) out.push(q); }, runFile = 'runs/' + proc + '/' + runId + '/run.json';
    (one.bad || []).filter(function (b) { return b && typeof b.path === 'string' && b.path.indexOf('runs/' + proc + '/' + runId + '/') === 0; }).forEach(function (b) { add({ path: b.path, kind: b.kind || 'unreadable', why: String(b.why || 'It couldn\'t be read.') }); });
    if (one.nofile) add({ path: runFile, kind: 'nofile', why: what + ' has no run.json in the team folder, so ' + used + '.' });
    var r = one.run;
    if (!r) { if (!out.length) add({ path: runFile, kind: 'unreadable', why: what + ' couldn\'t be read, so ' + used + '.' }); return out; }
    if (newerRun(r)) add({ path: runFile, kind: 'newer', why: 'This run was made with a newer Flightdeck: ' + r._unrunnable });
    judgeRun(r, one.pub).forEach(add);
    if (one.pub && one.pub._readFailed) add({ path: R.pubDir(r), kind: 'unreadable', why: 'The version this run was made from couldn\'t be read (' + String(one.pub.why || 'it couldn\'t be read') + '), so what rests on it can\'t be checked.' });
    return out;
  }
  function version(p, clashes) {
    var info = p.info || {}, v = typeof info.version === 'number' ? info.version : P.versionOf(p.folder);
    return { folder: s(p.folder), version: typeof v === 'number' ? v : null, publishedAt: orNull(info.publishedAt), publishedBy: orNull(info.publishedBy),
      usable: !!p.ok, why: p.ok ? null : s(p.why), clash: !!p.ok && (clashes || []).indexOf(info.version) >= 0 };
  }
  function about(proc) {
    var latest = proc.index && proc.index.latest, meta = latest ? latest.map.meta : null, any = (proc.pubs || []).filter(function (p) { return p.info && p.info.title; })[0];
    return { id: s(proc.process), title: s(meta ? meta.title : any ? any.info.title : proc.process), category: s(meta && meta.category || 'Other'),
      group: meta ? meta.group.map(s) : [], tags: meta ? meta.tags.map(s) : [], owner: meta ? orNull(meta.owner) : null };
  }
  function byVersion(a, b) { return (b.version || 0) - (a.version || 0) || (a.folder < b.folder ? -1 : 1); }
  function processes(procs) {
    return { processes: (procs || []).slice().sort(function (a, b) { return a.process < b.process ? -1 : 1; }).map(function (proc) {
      var latest = proc.index && proc.index.latest, o = about(proc);
      o.latest = latest ? { version: latest.info.version, folder: latest.info.folder } : null;
      o.versions = (proc.pubs || []).map(function (p) { return version(p, proc.index && proc.index.clashes); }).sort(byVersion);
      return o;
    }) };
  }
  /* One version of a checklist. Evidence here is the publication's schema (what its step types record); a run's own
     evidence (filled-in fields, fields an issue tracker's transition requires) comes from `run`. */
  function process(proc, pub) {
    var out = { process: about(proc), version: version(pub, proc.index && proc.index.clashes), usable: !!pub.ok, evidenceFrom: 'publication', context: [], roles: [], types: [], phases: [] };
    if (!pub.ok) return out;
    var mp = pub.map, types = pub.types || {};
    out.context = mp.meta.context.map(s); out.roles = mp.meta.roles.map(s);
    var used = Object.create(null);
    M.steps(mp).forEach(function (x) { if (x.step.type) used[x.step.type] = true; });
    out.types = Object.keys(used).sort().map(function (id) { var t = T.get(id, types); return { id: id, label: s(t && t.label || id) }; });
    out.phases = mp.phases.map(function (ph) {
      return { id: s(ph.id), title: s(ph.title), mode: s(ph.mode), tracks: (ph.tracks || []).map(function (t) { return { id: s(t.id), title: s(t.title), roles: t.roles.map(s) }; }),
        steps: ph.steps.map(function (st) {
          var t = T.get(st.type, types);
          return { id: s(st.id), text: s(st.text), type: s(st.type), must: !!st.must, planned: !!st.planned, roles: st.roles.map(s), binds: st.binds.map(s), sets: M.setNames(st.fields.sets).map(s),
            fields: strMap(st.fields), track: orNull(st.track), timing: timing(st.fields), evidence: evidence(t ? T.recordFields(t, st.fields) : []) };
        }),
        gate: { id: s(ph.gate.id), title: s(ph.gate.title), implicit: !!ph.gate.implicit, owner: orNull(ph.gate.owner), approves: s(ph.gate.approves), binds: ph.gate.binds.map(s), note: s(ph.gate.note), timing: timing(ph.gate.fields) } };
    });
    return out;
  }

  /* ---- runs ---- */
  function headline(h) { return { status: s(h.s), text: s(h.text), detail: s(h.sub) }; }
  function summary(r, nameOf) {
    var mp = R.mapOf(r), t = R.totals(r, mp);
    return { key: r.process + '/' + r.id, id: s(r.id), process: s(r.process), title: s(r.title), version: +r.version || 0, folder: s(r.folder), state: s(r.state), paused: !!r.paused,
      created: s(r.created), ended: r.ended ? { outcome: s(r.ended.outcome), at: s(r.ended.at), by: nameOf(r.ended.by) } : null, recorder: nameOf(r.recorder && r.recorder.person),
      details: strMap(r.details), progress: { done: t.done, total: t.total }, headline: headline(R.headline(r, mp)), readOnly: orNull(r._unrunnable),
      /* Whether marks were kept from the run's start: false means a step showing none may still have had some (unknown). */
      marksComplete: r.marksFrom === 'start' };
  }
  function byCreated(a, b) { return a.created < b.created ? 1 : a.created > b.created ? -1 : a.key < b.key ? -1 : 1; }
  /* Plans as the app shows them: pending, accepted (started, with its run), declined, conflicting (two decisions disagree)
     or changed (edited after a decision). */
  /* procs: the processes as loaded, to say which version a person starting the plan gets (P.forPlan, as the app picks it).
     unsure(process): true when some of that process's versions couldn't be read, so both are unknown (null). */
  /* Held (2.1.1): a plan nothing has decided yet that the app still won't start, decline or switch, because a decision on it
     (or proposals/ itself) can't be read: the app's words (PF.plans.heldWhy) and the files that hold it. null otherwise. */
  function held(p, data) {
    if (p._status || p._decidedEarlier) return null;
    var why = PF.plans.heldWhy(p, data || {});
    if (!why) return null;
    var f = data && data.failed && Object.prototype.hasOwnProperty.call(data.failed, 'proposals') ? [{ file: 'proposals/', kind: 'unreadable' }]
      : (p._statusHeld || []).map(function (u) { return { file: s(u.path), kind: s(u.kind) }; });
    return { why: s(why), files: f };
  }
  function plan(p, procs, unsure, data) {
    var st = p._status, status = p._conflicting ? 'conflicting' : st ? s(st.status) : p._changedAfterDecision ? 'changed' : 'pending';
    var v = typeof p.version === 'number' ? p.version : /^\d+$/.test(s(p.version)) ? +p.version : null;
    var out = { id: s(p.id), process: s(p.process), title: s(p.title || p.process), version: v, when: orNull(p.when), by: s(p.by), created: orNull(p.created), note: s(p.note),
      details: strMap(p.details && typeof p.details === 'object' ? p.details : {}), roles: strMap(p.roles && typeof p.roles === 'object' ? p.roles : {}), status: status,
      run: st && st.status === 'accepted' && st.run ? p.process + '/' + st.run : null, startsOn: null, versionMissing: false,
      /* OneDrive copies: how many files hold this plan, and whether they differ (then each is listed and none can be started). */
      copies: typeof p._copies === 'number' ? p._copies : 1, copiesDiffer: !!p._copiesDiffer, requestedBy: PF.requests.claim(p), held: held(p, data) };
    var proc = (procs || []).filter(function (x) { return x.process === p.process; })[0], pick = proc && proc.index ? P.forPlan(proc.index, p.version, null) : { pub: null, missing: false };
    out.startsOn = pick.pub ? { version: pick.pub.info.version, folder: s(pick.pub.info.folder) } : null;
    out.versionMissing = !!pick.missing || (p.version != null && !pick.pub);
    if (unsure && unsure(p.process)) { out.startsOn = null; out.versionMissing = null; }
    return out;
  }
  /* data: the folder as read (repo.loadAll), for why a plan is held; without it, only what the plans themselves say. */
  function runs(runList, plans, nameOf, procs, unsure, data) {
    return { runs: (runList || []).map(function (r) { return summary(r, nameOf); }).sort(byCreated),
      planned: plannedPairs(plans, procs, unsure, data).map(function (x) { return x.o; }) };
  }
  function followUp(x, nameOf) {
    var d = x.decision;
    return { key: s(x.key), process: s(x.process), run: s(x.run), runTitle: s(x.runTitle), runEnded: !!x.runEnded, id: s(x.id), text: s(x.text), owner: nameOf(x.owner),
      ticket: s(x.f && x.f.ticket), step: s(x.f && x.f.step), at: s(x.at), status: s(x.status), label: s(x.label), tie: !!x.tie,
      decision: d ? { status: s(d.status), by: nameOf(d.by), at: s(d.at), rev: d.rev, ticket: orNull(d.ticket), link: orNull(d.link),
        to: d.to ? (d.to.plan ? 'plan:' + d.to.plan : s(d.to.run)) : null, reason: orNull(d.reason), note: orNull(d.note) } : null };
  }
  function followUps(items, nameOf) { return { followUps: (items || []).map(function (x) { return followUp(x, nameOf); }) }; }
  function rolePeople(r, roles, nameOf) { return (roles || []).map(function (ro) { return { role: s(ro), person: nameOf(r.roles[ro]) }; }); }
  /* Every kind of mark a step ever had, as Insights counts them: its durable marks and the answers the run still holds. */
  var MARK_ORDER = ['blocked', 'recheck', 'na', 'differently'];
  function marksOf(r, id) { var set = PF.insights.evidence(r, id).set; return MARK_ORDER.filter(function (k) { return set[k]; }); }
  /* A run in full: each step's state with who and when, its values, and the evidence this run asks for (R.evidenceFor). */
  function run(r, items, nameOf) {
    var mp = R.mapOf(r), out = summary(r, nameOf), mine = F.forRun(items, r);
    out.roles = Object.keys(r.roles || {}).map(function (ro) { return { role: s(ro), person: nameOf(r.roles[ro]) }; });
    out.steps = [];
    mp.phases.forEach(function (ph) {
      ph.steps.forEach(function (st) {
        var a = r.steps[st.id] || null, ev = R.evidenceFor(r, st).list;
        out.steps.push({ id: s(st.id), phase: s(ph.id), text: s(st.text), type: s(st.type), must: !!st.must, roles: st.roles.map(s), state: a ? s(a.s) : 'open',
          by: a ? nameOf(a.by) : null, at: a ? orNull(a.at) : null, reason: a ? orNull(a.reason) : null, values: strMap(a && a.values),
          differently: a && a.differently ? { note: s(a.differently.note), by: nameOf(a.differently.by), at: orNull(a.differently.at) } : null,
          marks: marksOf(r, st.id),
          child: a && a.child ? { process: s(a.child.process), id: s(a.child.id) } : null, evidence: evidence(ev) });
      });
    });
    out.gates = mp.phases.map(function (ph, pi) {
      var g = r.gates[ph.gate.id] || null;
      return { id: s(ph.gate.id), phase: s(ph.id), title: s(ph.gate.title), status: R.gateStatus(r, mp, pi), by: g ? nameOf(g.by) : null, at: g ? orNull(g.at) : null,
        reason: g ? orNull(g.reason) : null, approved: strMap(g && g.approved) };
    });
    out.followUps = mine.map(function (x) { return followUp(x, nameOf); });
    return { run: out };
  }
  /* What the run waits on (4.1), for the step or gate next points at (n, next's own output): the open to-dos before that
     phase's gate, the linked runs its steps started that haven't settled them, the reports nobody has decided yet on an
     unanswered step of an open phase, then the roles the checklist names (the step's, or the gate's owner) with who holds
     each. o: { todos, reports } under contract 2 only; contract 1 reads run.json alone. A paused, complete or ended run
     waits on nobody. */
  function waitingOn(r, mp, n, nameOf, o) {
    o = o || {};
    if (!n || (n.kind !== 'step' && n.kind !== 'blocked' && n.kind !== 'gate') || !n.phase || !mp.phases[n.phase.index]) return [];
    var ph = mp.phases[n.phase.index], out = [];
    (o.todos || []).forEach(function (x) { if (x && x.state === 'open' && x.placement && x.placement.beforeGate === ph.gate.id) out.push({ kind: 'todo', id: s(x.id), text: s(x.text), gate: s(ph.gate.id) }); });
    ph.steps.forEach(function (x) {
      var a = r.steps[x.id];
      if (x.type === 'run.process' && a && a.child && !a.child.failed && a.s !== 'blocked' && !R.answered(r, x)) out.push({ kind: 'run', step: s(x.id), process: s(a.child.process), id: s(a.child.id) });
    });
    if (o.reports) reportsWaiting(r, mp, o.reports).forEach(function (x) { out.push(x); });
    if (n.kind === 'gate') { var ow = n.gate && n.gate.owner; if (ow) out.push({ kind: 'person', role: s(ow), person: nameOf(r.roles[ow]), step: null, gate: s(n.gate.id) }); }
    else if (n.step) (n.step.roles || []).forEach(function (x) { out.push({ kind: 'person', role: x.role, person: x.person, step: n.step.id, gate: null }); });
    return out;
  }
  /* A report waits on the recorder while nobody has decided it (or it was reopened, or two decisions tie: PF.reports'
     undecided), on a step of an open phase not answered yet. rep: { list (PF.reports.group's), decisions }. */
  function reportsWaiting(r, mp, rep) {
    if (r.ended || r.state !== 'running') return [];
    var X = PF.reports, cur = X.current(rep.decisions || []), out = [];
    (rep.list || []).forEach(function (g) {
      if (!g || !g.report || g.differ || (g.unreadable || []).length) return;
      var x = M.findStep(mp, g.step);
      if (!x || R.answered(r, x.step) || !R.phaseOpen(r, mp, x.phaseIndex)) return;
      var st = X.decided(g, cur, r, x.step).state;
      if (st !== 'none' && st !== 'open' && st !== 'tie') return;
      out.push({ kind: 'report', step: s(g.step), producer: { name: s(g.report.producer.name), version: s(g.report.producer.version) }, id: s(g.report.id), verdict: s(g.report.verdict) });
    });
    return out;
  }
  /* What's waiting and on whom: R.nextUp exactly, the same for everyone who asks; with a person, R.myNext too (mine). */
  function next(r, nameOf, personId) {
    var mp = R.mapOf(r), nu = R.nextUp(r, mp), ph = nu.phaseIndex != null && mp.phases[nu.phaseIndex] ? mp.phases[nu.phaseIndex] : null;
    var out = { kind: s(nu.kind), headline: headline(nu.hl), phase: ph && (nu.kind === 'step' || nu.kind === 'gate' || nu.kind === 'blocked') ? { index: nu.phaseIndex, id: s(ph.id), title: s(ph.title) } : null,
      step: nu.step ? { id: s(nu.step.id), text: s(nu.step.text), roles: rolePeople(r, nu.step.roles, nameOf) } : null,
      gate: nu.gate ? { id: s(nu.gate.id), title: s(nu.gate.title), status: s(nu.status), owner: orNull(nu.gate.owner) } : null,
      tracks: (nu.tracks || []).map(function (t) { return { id: s(t.track.id), title: s(t.track.title), left: t.left, step: t.step ? { id: s(t.step.id), text: s(t.step.text) } : null, people: t.people.map(nameOf).filter(Boolean) }; }) };
    if (nu.step && R.isSearchStep(nu.step)) out.step.search = searchRun(r, mp, nu.step);
    out.waitingOn = waitingOn(r, mp, out, nameOf);
    var my = personId ? R.myNext(r, mp, personId) : null, mph = my ? mp.phases[my.phaseIndex] : null;
    return { run: r.process + '/' + r.id, person: personId ? nameOf(personId) : null, next: out,
      mine: my ? { phase: { index: my.phaseIndex, id: s(mph.id), title: s(mph.title) }, step: { id: s(my.step.id), text: s(my.step.text) } } : null };
  }

  /* ---- contract 2 ---- */
  var V = PF.values, KIND_TYPE = { url: 'link', link: 'link', pattern: 'text' };
  function typeOf(def) { var k = def ? V.kindOf(def) : 'text'; return KIND_TYPE[k] || k; }
  function migration(m, nameOf) {
    return { path: s(m.path), at: s(m.at), from: s(m.from), source: s(m.source), verdict: s(m.verdict), result: m.result == null ? null : s(m.result),
      resolved: m.resolved ? { by: nameOf(m.resolved.by), at: s(m.resolved.at), value: s(m.resolved.value) } : null, open: R.isOpenMigration(m) };
  }
  function value(r, mp, path, text, nameOf) {
    var def = r.format === R.FORMAT3 ? R.typedDef(r, mp, path) : null, t = s(text), mig = null;
    (Array.isArray(r.migrations) ? r.migrations : []).forEach(function (m) { if (m && m.path === path) mig = m; });
    var open = !!mig && R.isOpenMigration(mig), ok = !def || t === '' || V.valid(def, t);
    return { type: typeOf(def), text: t, value: open || !ok || t === '' ? null : def ? V.json(def, t) : t, valid: ok, migration: mig ? migration(mig, nameOf) : null };
  }
  function details2(r, mp, nameOf) { var o = Object.create(null); Object.keys(r.details || {}).forEach(function (k) { o[k] = value(r, mp, 'details.' + k, r.details[k], nameOf); }); return o; }
  function head2(r, out) { out.format = s(r.format); out.features = Array.isArray(r.features) ? r.features.map(s) : []; return out; }
  function summary2(r, nameOf) {
    var out = summary(r, nameOf), res = r._unrunnable ? null : R.resultOf(r);
    out.details = details2(r, R.mapOf(r), nameOf); head2(r, out); out.test = R.isTest(r); out.stage = r.test === true && r.stage ? { folder: s(r.stage.folder) } : null;
    if (!r._unrunnable && M.resultDef(R.mapOf(r))) { out.result = res ? { name: s(res.name), value: s(res.value) } : null; out.outcome = r.ended ? s(R.outcomeText(r)) : null; }
    if (living(r)) out.todoCounts = todoCounts(r);
    return out;
  }
  /* ---- Living runs (4.0): a run's to-dos, as the reader read them (r._tdv). Without it, nothing is known: held. ---- */
  /* A run with to-dos landed (r.living), or with to-do records that haven't landed yet (r._tdv set by the reader): pending
     requests are visible before the run gains living (4.0 slice 6). A run with neither prints exactly as before. */
  function living(r) { return !!r && !r._unrunnable && (!!r.living || !!r._tdv); }
  function todoCounts(r) {
    var V = r._tdv;
    if (!V) return { open: 0, total: 0, waiting: 0, held: true };
    var open = V.todos.filter(function (x) { return x.state === 'open'; }).length;
    return { open: open, total: V.todos.length, waiting: PF.todos.requestsOf(V).filter(function (q) { return q.status === 'waiting'; }).length, held: !!(V.broken || V.unread.length || V.held.length || (r._todos && r._todos.missing && r._todos.missing.length)) };
  }
  function todoHolds(r) {
    var mp = R.mapOf(r), out = [];
    mp.phases.forEach(function (p, pi) { (R.phaseHeld(r, mp, pi) || []).forEach(function (w) { if (out.indexOf(s(w)) < 0) out.push(s(w)); }); });
    return out;
  }
  function todoBy(b) { return !b || typeof b !== 'object' ? null : typeof b.tool === 'string' ? { tool: s(b.tool), version: s(b.version) } : typeof b.person === 'string' ? { person: s(b.person) } : null; }
  function todoRows(r, nameOf) {
    var V = r._tdv, mp = R.mapOf(r);
    if (!V) return { todos: [], todoRequests: [] };
    return {
      todos: V.todos.map(function (x) { return { id: s(x.id), text: s(x.text), state: s(x.state), beforeGate: x.placement ? s(x.placement.beforeGate) : null, gate: x.placement ? s(PF.todos.gateTitle(mp, x.placement.beforeGate)) || null : null,
        owner: x.owner ? nameOf(x.owner) : null, reason: x.why ? s(x.why) : null, addedReason: x.reason ? s(x.reason) : null, to: x.to ? s(x.to.ticket || x.to.run || x.to.link) : null }; }),
      todoRequests: PF.todos.requestsOf(V).map(function (q) { return { id: s(q.id), op: s(q.op), todo: q.todo ? s(q.todo) : null, status: s(q.status), why: q.why ? s(q.why) : null, by: todoBy(q.by), requester: q.requester ? s(q.requester) : null }; })
    };
  }
  /* A step that carries module results' fields: a linked step that accepts results, or whose link recorded one. */
  function resulted(r, step, a) { return step.type === 'run.process' && (!!R.acceptsOf(r, step) || !!(a && a.child && typeof a.child.result === 'string')); }
  /* A step whose linked run (kids: 'process/id' -> run, read but never written) ended or changed since this run last settled it. */
  function awaiting(r, step, a, kids) {
    var c = a && a.child && !a.child.failed && kids && Object.prototype.hasOwnProperty.call(kids, a.child.process + '/' + a.child.id) ? kids[a.child.process + '/' + a.child.id] : null;
    if (!c || !c.ended || r.state !== 'running' || !R.childCurrent(r, step, a) || a.s === 'na') return null;
    /* Settled for exactly this answer, and the run still stands (no gate reopened since): nothing waits. */
    if (typeof a.child.answer === 'string' && a.child.answer === R.answerOf(c) && !R.childCheck(c)) return null;
    var res = R.resultOf(c), val = res ? res.value : '', who = String(c.title || c.process).slice(0, 50);
    var what = typeof a.child.answer === 'string' ? who + ' changed after this step counted it (now ' + R.outcomeText(c) + ')' : who + ' ended: ' + R.outcomeText(c);
    return { process: s(a.child.process), id: s(a.child.id), result: s(val), reason: s(what + '; this run\'s recorder settles this step when they next open Flightdeck') };
  }
  function heldBy(r, step, a) { var why = a ? R.resultHeld(r, step, a) : ''; return why ? { process: s(a.child.process), id: s(a.child.id), result: s(a.child.result), reason: s(why) } : null; }
  /* next with contract 2: the blocked step says when the result its linked run returned holds it (heldBy). */
  function next2(r, nameOf, personId, o) {
    var out = next(r, nameOf, personId), mp = R.mapOf(r);
    /* A step awaiting its recorder's settlement comes before any work further on (3.0): what it settles to can reopen a gate. */
    var wait = null;
    /* Only work further on than the awaiting step gives way to it; a pause and earlier unfinished work keep their place. */
    var at = function (id) { var f = M.findStep(mp, id); return f ? f.phaseIndex * 10000 + mp.phases[f.phaseIndex].steps.indexOf(f.step) : -1; };
    mp.phases.forEach(function (ph) { ph.steps.forEach(function (x) { var a = r.steps[x.id]; if (!wait && x.type === 'run.process' && R.acceptsOf(r, x) && awaiting(r, x, a, o && o.kids)) wait = { step: x, pi: mp.phases.indexOf(ph), pos: at(x.id) }; }); });
    var n = out.next, ph = wait ? mp.phases[wait.pi] : null;
    var later = function (kind, stepId, pi) { return kind === 'complete' || ((kind === 'step' || kind === 'blocked') && stepId != null && at(stepId) > wait.pos) || (kind === 'gate' && pi != null && pi * 10000 + 9999 > wait.pos); };
    if (wait && n && later(n.kind, n.step && n.step.id, n.phase && n.phase.index)) {
      n.kind = 'step'; n.phase = { index: wait.pi, id: s(ph.id), title: s(ph.title) }; n.gate = null; n.tracks = [];
      n.step = { id: s(wait.step.id), text: s(wait.step.text), roles: rolePeople(r, wait.step.roles, nameOf) };
    }
    if (wait && out.mine && later('step', out.mine.step.id)) out.mine = { phase: { index: wait.pi, id: s(ph.id), title: s(ph.title) }, step: { id: s(wait.step.id), text: s(wait.step.text) } };
    var st = out.next && out.next.step, x = st ? M.findStep(mp, st.id) : null;
    if (st && x && resulted(r, x.step, r.steps[st.id])) { st.heldBy = heldBy(r, x.step, r.steps[st.id]); st.awaiting = awaiting(r, x.step, r.steps[st.id], o && o.kids); }
    if (living(r)) out.todos = { open: todoCounts(r).open, holds: todoHolds(r) };
    if (out.next) out.next.waitingOn = waitingOn(r, mp, out.next, nameOf, { todos: living(r) && r._tdv ? r._tdv.todos : null, reports: o && o.reports });
    return out;
  }
  function followUps2(items, nameOf) { return { followUps: (items || []).map(function (x) { var o = followUp(x, nameOf); o.test = !!x.test; return o; }) }; }
  function evidence2(listIn) {
    return (listIn || []).map(function (d) {
      var e = evidence([d])[0]; e.type = (PF.values.isNew(d.kind) || (d.detailKind && d.detailKind !== 'text')) ? typeOf(d) : 'text';
      return e;
    });
  }
  var JS = PF.jsearch;
  function searchTpl(step, mp) {
    var f = step.fields || {}, rule = JS.parseResults(f.results), q = f.query != null && String(f.query).trim() ? String(f.query) : null;
    return { query: q, filter: !q && f.filter != null && String(f.filter).trim() ? String(f.filter).trim() : null, results: s(rule.ok ? rule.text : f.results), what: s(f.what),
      site: JS.siteName(f), uses: JS.uses(f, mp.meta.context).map(s) };
  }
  /* Resolved from the run alone (R.searchState): jql and link only when ready, searchId null when a generation is damaged. */
  function searchRun(r, mp, step) {
    var out = searchTpl(step, mp), st = R.searchState(r, mp, step), link = st.ok && st.link && st.link.length <= 8000 ? st.link : null;
    out.jql = st.ok && !st.filter ? s(st.jql) : null; out.link = link; out.searchId = st.ok ? s(st.id) : null; out.ready = !!st.ok; out.why = st.ok ? null : s(st.why);
    return out;
  }
  function process2(proc, pub) {
    var out = process(proc, pub), si = pub.info || {};
    out.format = s(si.format); out.features = Array.isArray(si.features) ? si.features.map(s) : [];
    out.stage = pub.stage && si.stage ? { folder: s(si.folder), proposed: +si.stage.proposed || 0, stagedBy: s(si.stagedBy), stagedAt: s(si.stagedAt) } : null;
    out.details = [];
    if (!pub.ok) return out;
    var mp = pub.map, types = pub.types || {}, dt = mp.meta.detailTypes || {}, rd = M.resultDef(mp);
    if (rd) out.result = { name: s(rd.name), options: rd.options.map(s), step: rd.step ? s(rd.step.id) : null };
    out.details = mp.meta.context.map(function (n) { var d = Object.prototype.hasOwnProperty.call(dt, n) ? dt[n] : null; var o = { name: s(n), type: d ? typeOf(d) : 'text', options: d && d.options ? d.options.map(s) : [] }; if (d && d.kind === 'pattern') o.pattern = s(d.pattern); return o; });
    out.phases.forEach(function (ph, pi) {
      var when = function (o) { return (o.when || []).map(function (w) { return s(w.text); }); };
      ph.when = when(mp.phases[pi]);
      ph.steps.forEach(function (st, si) {
        st.when = when(mp.phases[pi].steps[si]);
        var x = mp.phases[pi].steps[si], t = T.get(x.type, types), list = t ? T.recordFields(t, x.fields) : [];
        if (R.isSearchStep(x)) st.search = searchTpl(x, mp);
        if (x.type === 'run.process' && (x.fields.accepts != null || M.setsOf(x.fields.sets).some(function (b) { return b.from === 'result'; }))) {
          st.accepts = x.fields.accepts != null ? String(x.fields.accepts).split(',').map(function (v) { return v.trim(); }).filter(Boolean).map(s) : null;
          st.imports = M.setsOf(x.fields.sets).filter(function (b) { return b.from === 'result'; }).map(function (b) { return s(b.name); })[0] || null;
        }
        st.evidence = evidence2(list).map(function (e, i) { var d = list[i]; e.min = d.kind === 'number' && d.min != null ? s(d.min) : null; e.max = d.kind === 'number' && d.max != null ? s(d.max) : null; e.unit = d.kind === 'number' && d.unit != null ? s(d.unit) : null; return e; });
      });
    });
    return out;
  }
  /* Plans for runs' planned list, each with its entry, in the list's order: by ID, then by file. */
  function plannedPairs(plans, procs, unsure, data) {
    return (plans || []).map(function (p) { return { p: p, o: plan(p, procs, unsure, data) }; }).sort(function (a, b) { return a.o.id < b.o.id ? -1 : a.o.id > b.o.id ? 1 : s(a.p._file) < s(b.p._file) ? -1 : 1; });
  }
  function runs2(runList, plans, nameOf, procs, unsure, leftOut, data) {
    var out = runs(runList, plans, nameOf, procs, unsure, data);
    out.testRunsLeftOut = leftOut || 0;
    out.runs = (runList || []).map(function (r) { return summary2(r, nameOf); }).sort(byCreated);
    /* Each entry with its own plan (copies of one plan that differ share an ID, so never joined by ID). */
    out.planned = plannedPairs(plans, procs, unsure, data).map(function (x) {
      var o = x.o, p = x.p, two = !!p && p.format === PF.plans.FORMAT2;
      o.format = two ? s(p.format) : 'flightdeck-plan/1'; o.pin = two && p.pin ? { folder: s(p.pin.folder), version: +p.pin.version || 0 } : null;
      /* A plan/2 starts on its pin (or the version it was switched to), never on another: no fallback to the latest. */
      if (two && o.versionMissing !== null) {
        var proc = (procs || []).filter(function (x) { return x.process === p.process; })[0], pick = proc && proc.index ? PF.plans.pick(proc.index, p, null) : { pub: null };
        o.startsOn = pick.pub ? { version: pick.pub.info.version, folder: s(pick.pub.info.folder) } : null; o.versionMissing = !pick.pub;
      }
      return o;
    });
    return out;
  }
  function run2(r, items, nameOf, o) {
    var mp = R.mapOf(r), out = run(r, items, nameOf).run, base = summary2(r, nameOf);
    /* An ended run that uses results (3.0): each step whose linked run (o.kids) changed since, read-only. */
    if (Array.isArray(r.features) && r.features.indexOf('module-results') >= 0) {
      out.resultsChanged = [];
      Object.keys(r.steps || {}).forEach(function (id) {
        var a = r.steps[id], x = M.findStep(mp, id), k = a && a.child ? a.child.process + '/' + a.child.id : '', c = k && o && o.kids && Object.prototype.hasOwnProperty.call(o.kids, k) ? o.kids[k] : null;
        var why = x && c ? R.resultChanged(r, x.step, a, c) : '';
        if (why) { var res = R.resultOf(c); out.resultsChanged.push({ step: s(id), process: s(a.child.process), id: s(a.child.id), result: s(res && !res.conflict ? res.value : ''), reason: s(why) }); }
      });
    }
    out.details = base.details; head2(r, out); out.test = base.test; out.stage = base.stage; if ('result' in base) { out.result = base.result; out.outcome = base.outcome; }
    out.pins = {}; if (r.pins && r.pins.children) Object.keys(r.pins.children).forEach(function (k) { var c = r.pins.children[k]; out.pins[k] = { process: s(c.process), version: +c.version || 0, folder: s(c.folder), mapHash: s(c.mapHash), typesHash: s(c.typesHash) }; });
    out.followUps.forEach(function (f) { f.test = R.isTest(r); });
    out.migrations = (r._archivedMigrations || []).concat(Array.isArray(r.migrations) ? r.migrations : []).map(function (m) { return migration(m, nameOf); });
    out.steps.forEach(function (st) {
      var x = M.findStep(mp, st.id), a = r.steps[st.id] || null, vals = Object.create(null);
      Object.keys((a && a.values) || {}).forEach(function (k) { vals[k] = value(r, mp, 'steps.' + st.id + '.values.' + k, a.values[k], nameOf); });
      st.values = vals; st.evidence = evidence2(x ? R.evidenceFor(r, x.step).list : []);
      var ap = x ? R.applies(r, mp, x.phaseIndex, x.step) : { applies: true };
      st.applies = ap.applies; st.held = ap.applies === null ? s(ap.why) : null;
      if (x && resulted(r, x.step, a)) { st.accepts = R.acceptsOf(r, x.step) || null; st.result = a && a.child && typeof a.child.result === 'string' ? s(a.child.result) : null; st.heldBy = heldBy(r, x.step, a); st.awaiting = awaiting(r, x.step, a, o && o.kids); }
      if (x && R.isSearchStep(x.step)) st.search = searchRun(r, mp, x.step);
    });
    out.gates.forEach(function (g, pi) { g.applies = R.applies(r, mp, pi).applies; });
    if (living(r)) { var tr = todoRows(r, nameOf); out.todoCounts = base.todoCounts; out.todos = tr.todos; out.todoRequests = tr.todoRequests; out.todoHolds = todoHolds(r); }
    /* The receipt an ended living run names (4.0 slice 6), as PF.receipts.stateOf reads it (r._rcpt, set by the reader). */
    if (living(r) && r._rcpt) out.receipt = { id: s(r.living.receipt || ''), state: s(r._rcpt.state), why: r._rcpt.why ? s(r._rcpt.why) : null };
    return { run: out };
  }

  /* What plan request prints: status requested (written now), already (in the folder; nothing written), would-request
     (--dry-run), held (nothing written: problems says what couldn't be read). p: the plan file's fields, or null. */
  function request(id, file, status, p, leftEmpty, runKey) {
    var plain = p ? { id: s(p.id), process: s(p.process), version: typeof p.version === 'number' ? p.version : /^\d+$/.test(s(p.version)) ? +p.version : 0, title: s(p.title),
      details: strMap(p.details && typeof p.details === 'object' ? p.details : {}), roles: strMap(p.roles && typeof p.roles === 'object' ? p.roles : {}), when: orNull(p.when),
      note: s(p.note), by: s(p.by), created: s(p.created) } : null;
    return { request: { id: s(id), file: s(file), status: s(status), plan: plain, leftEmpty: (leftEmpty || []).map(s), run: runKey || null } };
  }

  /* What report check and write print. rep: PF.reports.clean's report; t: PF.reports.target's result, or null without a folder. */
  function reportOut(file, sha, status, rep, t) {
    return { report: { file: s(file), sha256: sha || null, status: s(status), run: s(rep.process) + '/' + s(rep.run), step: s(rep.step), id: s(rep.id), verdict: s(rep.verdict),
      producer: { name: s(rep.producer.name), version: s(rep.producer.version) }, created: s(rep.created), applies: t && t.applies ? s(t.applies) : null, warnings: t ? t.warnings.map(s) : [] } };
  }
  /* What report targets prints: each running run with its steps, the evidence each records (R.evidenceFor, the run's own),
     and whether a person could accept a report on it (PF.reports.eligible's rules that don't depend on the report). */
  function targets(runList, nameOf) {
    return { runs: (runList || []).map(function (r) {
      var mp = R.mapOf(r), steps = [];
      mp.phases.forEach(function (ph) { ph.steps.forEach(function (st) {
        var a = r.steps && Object.prototype.hasOwnProperty.call(r.steps, st.id) ? r.steps[st.id] : null;
        var why = st.type === 'run.process' ? 'Checked by its linked run, never by a report.' : R.isSearchStep(st) && /^This step sets /.test(R.searchProblem(r, mp, st)) ? s(R.searchProblem(r, mp, st)) : !PF.reports.parseName(r.id + '.' + st.id + '.x.aaaaaaaa.json') ? 'Its step ID can\'t be part of a report\'s file name.' : null;
        var o = { id: s(st.id), phase: s(ph.id), text: s(st.text), type: s(st.type), state: s(a && a.s || 'open'), binds: (st.binds || []).map(s), evidence: evidence(R.evidenceFor(r, st).list), accepts: !why, why: why };
        if (R.isSearchStep(st)) o.search = searchRun(r, mp, st);
        steps.push(o);
      }); });
      return { key: r.process + '/' + r.id, title: s(r.title), folder: s(r.folder), version: +r.version || 0, recorder: r.recorder && r.recorder.person ? nameOf(r.recorder.person) : null, details: strMap(r.details || {}), steps: steps };
    }).sort(function (a, b) { return a.key < b.key ? -1 : 1; }) };
  }

  return { CONTRACT: CONTRACT, CONTRACT2: CONTRACT2, WRITE1: WRITE1, reportOut: reportOut, targets: targets, SCHEMA2: SCHEMA2, process2: process2, next2: next2, runs2: runs2, followUps2: followUps2, run2: run2, summary2: summary2, CONTRACT_OF: contractOf, VERSIONS: VERSIONS, NOTE: NOTE, KINDS: KINDS, SCHEMA: SCHEMA, opt: opt, map: map, conforms: conforms, envelope: envelope, failure: failure, draftBatch: draftBatch, problemKey: problemKey, problemUnion: problemUnion, names: names,
    v1Pub: v1Pub, v1Processes: v1Processes, v1Run: v1Run, pubProblem: pubProblem, newerRun: newerRun, runProblems: runProblems, judgeRun: judgeRun, sourceProblems: sourceProblems, processes: processes, process: process, runs: runs, run: run, next: next, followUps: followUps, summary: summary, request: request };
})();
