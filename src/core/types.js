/* Built-in step types (v1). Every step has one.
   fields: written in the map, telling people what to do. Filling them in is optional: a step can name only what's known,
     and the recorder can fill in or correct values for one run as they become known.
   record: evidence that can be noted when the step is checked. Optional unless the map's "require:" line asks for it,
     so ordinary steps check in one click and strict processes (a release) can insist on a build number or a PR link. */
PF.types = (function () {
  'use strict';
  var VERSION = 2;
  /* A team type's ID, as the reader accepts it (also what PF.nav accepts in a link). */
  var ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/, ID_MAX = 40;

  /* Map fields every type accepts. */
  var COMMON = {
    link: { label: 'Link', kind: 'url' },
    expect: { label: 'Usually takes', kind: 'duration' },
    deadline: { label: 'Deadline', kind: 'deadline' },
    /* number, yes-no and date (2.0, typed-evidence): an older copy refuses them as values the field can't take. */
    evidence: { label: 'Evidence needed', kind: 'choice', options: ['link', 'note', 'number', 'yes-no', 'date'] },
    require: { label: 'Required when checked', kind: 'require' },
    /* Schedule: clock times on the run's day, or a duration after the run starts. */
    at: { label: 'At', kind: 'time' },
    due: { label: 'Due by', kind: 'time' },
    after: { label: 'Due after start', kind: 'duration' },
    /* Run details this step produces (a release tag, say): checking it asks for them, and later ^details use them. */
    sets: { label: 'Sets run details', kind: 'sets' }
  };
  /* Map fields that shape the step rather than describe it, so a run can't change them. */
  var FIXED = { expect: 1, deadline: 1, evidence: 1, require: 1, sets: 1 };
  /* Record fields added when the map asks for evidence. */
  var EVIDENCE = {
    link: { name: 'evidence', label: 'Link to the evidence', kind: 'url', required: true },
    note: { name: 'evidence', label: 'What you saw', kind: 'text', long: true, required: true },
    number: { name: 'evidence', label: 'The number you saw', kind: 'number', required: true },
    'yes-no': { name: 'evidence', label: 'Your answer', kind: 'yes-no', required: true },
    date: { name: 'evidence', label: 'The date', kind: 'date', required: true }
  };

  var LIST = [
    { id: 'confirm', label: 'Confirm', icon: 'check', hint: 'Check that something is true.',
      fields: { where: { label: 'Where to check', kind: 'text' }, looks: { label: 'True when', kind: 'text' } },
      record: [] },
    { id: 'communicate', label: 'Communicate', icon: 'chat', hint: 'Tell people something.',
      fields: { channel: { label: 'Channel', kind: 'text', required: true }, audience: { label: 'Audience', kind: 'text' }, message: { label: 'Message', kind: 'message' } },
      record: [{ name: 'sent', label: 'Link to the message', kind: 'url' }] },
    { id: 'meeting', label: 'Meeting', icon: 'people', hint: 'A scheduled conversation.',
      fields: { attendees: { label: 'Attendees', kind: 'text' }, agenda: { label: 'Agenda', kind: 'url' }, join: { label: 'Join', kind: 'url' }, outcome: { label: 'Leave with', kind: 'text' } },
      record: [{ name: 'outcome', label: 'Outcome', kind: 'text', long: true }] },
    { id: 'decide', label: 'Decide', icon: 'fork', hint: 'A go/no-go or a choice.',
      fields: { options: { label: 'Options', kind: 'list', required: true }, decider: { label: 'Who decides', kind: 'text' }, criteria: { label: 'Decide on', kind: 'text' } },
      record: [{ name: 'decision', label: 'Decision', kind: 'choice', optionsFrom: 'options' }, { name: 'why', label: 'Why', kind: 'text', long: true }] },
    { id: 'review', label: 'Review', icon: 'doc', hint: 'Read or approve a document.',
      fields: { document: { label: 'Document', kind: 'url', required: true }, focus: { label: 'Look for', kind: 'text' } },
      record: [{ name: 'verdict', label: 'Verdict', kind: 'choice', options: ['Approved', 'Approved with comments', 'Changes needed'] }, { name: 'comments', label: 'Link to comments', kind: 'url' }] },
    { id: 'wait', label: 'Wait', icon: 'hourglass', hint: 'Waiting on someone or something outside the team.',
      fields: { for: { label: 'Waiting for', kind: 'text', required: true }, contact: { label: 'Who to chase', kind: 'text' } },
      record: [{ name: 'arrived', label: 'What arrived', kind: 'text', long: true }] },
    { id: 'ui.action', label: 'Do in a tool', icon: 'cursor', hint: 'Do something by hand in a web tool.',
      fields: { system: { label: 'Tool', kind: 'text', required: true }, page: { label: 'Page', kind: 'url' } },
      record: [{ name: 'reference', label: 'Reference (ID or link)', kind: 'text' }] },
    { id: 'jenkins.job', label: 'Jenkins job', icon: 'gear', hint: 'Start or follow a Jenkins job by hand.',
      fields: { job: { label: 'Job', kind: 'text', required: true }, page: { label: 'Job page', kind: 'url' }, parameters: { label: 'Parameters', kind: 'code' }, stage: { label: 'Watch for', kind: 'text' } },
      record: [{ name: 'build', label: 'Build number', kind: 'text' }, { name: 'buildLink', label: 'Build link', kind: 'url' }] },
    { id: 'bitbucket.pr', label: 'Pull request', icon: 'merge', hint: 'Open, review or merge a Bitbucket pull request.',
      fields: { action: { label: 'Action', kind: 'choice', options: ['open', 'review', 'merge'], required: true }, repo: { label: 'Repository', kind: 'text', required: true }, from: { label: 'From branch', kind: 'text' }, to: { label: 'Into branch', kind: 'text' } },
      record: [{ name: 'pr', label: 'Pull request link', kind: 'url' }, { name: 'mergeCommit', label: 'Merge commit', kind: 'text', when: { action: 'merge' } }] },
    { id: 'jira.issue', label: 'Jira', icon: 'ticket', hint: 'Create or change a Jira issue by hand.',
      fields: { action: { label: 'Action', kind: 'choice', options: ['create', 'update', 'transition', 'assign', 'link'], required: true }, issue: { label: 'Issue', kind: 'text', requiredUnless: { action: 'create' } },
        project: { label: 'Project', kind: 'text', requiredWhen: { action: 'create' } }, issueType: { label: 'Issue type', kind: 'text' }, status: { label: 'Move to', kind: 'text', requiredWhen: { action: 'transition' } },
        assignee: { label: 'Assign to', kind: 'text', requiredWhen: { action: 'assign' } }, linkTo: { label: 'Link to', kind: 'text', requiredWhen: { action: 'link' } }, set: { label: 'Fields to set', kind: 'text' } },
      record: [{ name: 'key', label: 'Issue key', kind: 'text', when: { action: 'create' } }] },
    { id: 'run.process', label: 'Run another process', icon: 'nest', hint: 'Start a linked run of another process; this step is done when it completes.',
      fields: { process: { label: 'Process', kind: 'text', required: true }, carry: { label: 'Details passed on', kind: 'text' } },
      record: [] },
    { id: 'run.command', label: 'Run a command', icon: 'terminal', hint: 'Shown as text to copy. Flightdeck never runs it.',
      fields: { command: { label: 'Command', kind: 'code', required: true }, where: { label: 'Where', kind: 'text' }, expected: { label: 'Expected result', kind: 'text' } },
      record: [{ name: 'result', label: 'What you saw', kind: 'text', long: true }] },
    { id: 'run.script', label: 'Run a script', icon: 'script', hint: 'Shown as text to copy. Flightdeck never runs it.',
      fields: { script: { label: 'Script', kind: 'code', required: true }, args: { label: 'Arguments', kind: 'code' }, where: { label: 'Where', kind: 'text' }, expected: { label: 'Expected result', kind: 'text' } },
      record: [{ name: 'result', label: 'What you saw', kind: 'text', long: true }] },
    { id: 'run.skill', label: 'Run a skill', icon: 'spark', hint: 'Run a skill.',
      fields: { skill: { label: 'Skill', kind: 'text', required: true }, inputs: { label: 'Inputs', kind: 'text' }, expected: { label: 'Expected result', kind: 'text' } },
      record: [{ name: 'output', label: 'Link to the output', kind: 'url' }] },
    { id: 'ci.gate', label: 'Pipeline result', icon: 'pipeline', hint: 'A build or test result for a specific commit.',
      fields: { pipeline: { label: 'Pipeline', kind: 'text', required: true }, page: { label: 'Pipeline page', kind: 'url' } },
      record: [{ name: 'run', label: 'Run number', kind: 'text' }, { name: 'runLink', label: 'Run link', kind: 'url' }] },
    { id: 'jira.sprint', label: 'Jira sprint', icon: 'flag', hint: 'Start or close a Jira sprint, move its unfinished issues, or set its goal.',
      fields: { action: { label: 'Action', kind: 'choice', options: ['start', 'close', 'move-incomplete', 'set-goal'], required: true }, board: { label: 'Board', kind: 'text', required: true },
        sprint: { label: 'Sprint', kind: 'text', required: true }, goal: { label: 'Sprint goal', kind: 'text', requiredWhen: { action: 'set-goal' } } },
      record: [{ name: 'sprintLink', label: 'Sprint link', kind: 'url' }, { name: 'name', label: 'Sprint name', kind: 'text', when: { action: 'start' } }, { name: 'dates', label: 'Sprint dates', kind: 'text', when: { action: 'start' } },
        { name: 'carriedOver', label: 'Issues carried over', kind: 'text', when: { action: 'close' } }, { name: 'moved', label: 'Issues moved', kind: 'text', when: { action: 'move-incomplete' } }] },
    { id: 'deploy', label: 'Deploy', icon: 'deploy', hint: 'Deploy a version of something to an environment.',
      fields: { environment: { label: 'Environment', kind: 'text', required: true }, artifact: { label: 'What to deploy', kind: 'text', required: true }, version: { label: 'Version', kind: 'text' },
        tool: { label: 'Deploy tool', kind: 'url' }, rollback: { label: 'Roll back to', kind: 'text' } },
      record: [{ name: 'deployed', label: 'Version deployed', kind: 'text' }, { name: 'deployLink', label: 'Deploy link', kind: 'url' }, { name: 'finished', label: 'Finished at', kind: 'text' }] },
    { id: 'verify.health', label: 'Health check', icon: 'pulse', hint: 'Watch a dashboard or metric for a while and say whether it stayed healthy.',
      fields: { dashboard: { label: 'Dashboard', kind: 'url', required: true }, metric: { label: 'Metric', kind: 'text', required: true }, threshold: { label: 'Healthy when', kind: 'text' }, watch: { label: 'Watch for', kind: 'text' } },
      record: [{ name: 'result', label: 'Result', kind: 'choice', options: ['Pass', 'Fail'] }, { name: 'observed', label: 'Value you saw', kind: 'text' }, { name: 'snapshot', label: 'Screenshot or link', kind: 'url' }] },
    { id: 'github.pr', label: 'GitHub pull request', icon: 'merge', hint: 'Open, review, approve or merge a GitHub pull request.',
      fields: { action: { label: 'Action', kind: 'choice', options: ['open', 'review', 'approve', 'merge'], required: true }, repo: { label: 'Repository', kind: 'text', required: true },
        pull: { label: 'Pull request', kind: 'url', requiredUnless: { action: 'open' } }, from: { label: 'From branch', kind: 'text' }, to: { label: 'Into branch', kind: 'text' } },
      record: [{ name: 'pr', label: 'Pull request link', kind: 'url' }, { name: 'checks', label: 'Checks', kind: 'choice', options: ['Passing', 'Failing', 'Pending'] }, { name: 'mergeCommit', label: 'Merge commit', kind: 'text', when: { action: 'merge' } }] },
    { id: 'measure', label: 'Measure', icon: 'chart', hint: 'Record a number with its unit, like velocity or points carried over.',
      fields: { metric: { label: 'What to measure', kind: 'text', required: true }, unit: { label: 'Unit', kind: 'text' }, where: { label: 'Where to read it', kind: 'text' } },
      record: [{ name: 'value', label: 'Value', kind: 'text' }, { name: 'unit', label: 'Unit', kind: 'text' }] },
    /* 2.16 (jira-search): a search, about a set of issues rather than one key, so its own type (docs/map-format.md). Its four
       search fields are fixed for a run; searchId is Flightdeck's own (system), and keys don't apply at zero results (notAt). */
    { id: 'jira.search', label: 'Jira search', icon: 'ticket', hint: 'Search Jira with a query or a saved filter, and record what it found.',
      fields: { query: { label: 'Query (JQL)', kind: 'jql' }, filter: { label: 'Saved filter', kind: 'jira-filter' }, results: { label: 'Should find', kind: 'results' },
        site: { label: 'Jira address', kind: 'team-ref' }, what: { label: 'In plain words', kind: 'text' } },
      record: [{ name: 'searchId', label: 'Search', kind: 'text', system: true }, { name: 'count', label: 'Results found', kind: 'number', min: '0' },
        { name: 'keys', label: 'Issue keys', kind: 'text', long: true, notAt: { count: '0' } }, { name: 'resultsLink', label: 'Results link', kind: 'url' },
        { name: 'ranAt', label: 'When it ran', kind: 'text' }] },
    /* 3.0 (loops): one linked run of a child checklist per item of a living scope (docs/design.md 44). items: is a kind of
       item (PF.loop.KINDS, the same list); from: a {jira.search} step of this checklist (jira.issue), or none for a list kept by
       hand; source: the one tool feed an items: item list syncs from; noun: what its rows are called (one / many).
       Its pass: and accepts: are map lines, as on {run.process}. It records nothing itself: its items do. */
    { id: 'for.each', label: 'For each item', icon: 'nest', hint: 'Start a linked run of another checklist for each item in a list; done when every item is cleared or excused.',
      fields: { process: { label: 'Checklist', kind: 'text', required: true }, from: { label: 'Items from', kind: 'text' }, items: { label: 'Kind of item', kind: 'choice', options: ['jira.issue', 'item'], required: true },
        max: { label: 'Most items', kind: 'text' }, source: { label: 'Fed by', kind: 'text' }, noun: { label: 'Called', kind: 'text' } },
      record: [] }
  ];
  /* The search type freezes as version 4, which 2.0 to 2.14 refuse; every other built-in stays at VERSION. */
  /* The loop type freezes as version 5, which every copy before 3.0 refuses. */
  var LOOP = 'for.each', LOOP_VERSION = 5;
  var SEARCH = 'jira.search', SEARCH_VERSION = 4, SEARCH_FIXED = { query: 1, filter: 1, results: 1, site: 1, what: 1 };
  function isSearch(type) { return !!type && type.id === SEARCH && !type.custom; }

  var BY = Object.create(null);
  LIST.forEach(function (t) { t.version = t.id === SEARCH ? SEARCH_VERSION : t.id === LOOP ? LOOP_VERSION : VERSION; BY[t.id] = t; });

  /* Own entries only: a step typed {constructor} or {toString} must not find something every object inherits. */
  function own(o, k) { return !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k) && o[k] && typeof o[k] === 'object' ? o[k] : null; }
  function get(id, frozen) { return own(frozen, id) || own(BY, id); }

  /* ---- Team step types: step-types/<id>.json in the team folder. Checked as strictly as a map, so a bad file never reaches a run. ---- */
  var FIELD_KINDS = { text: 1, url: 1, code: 1, message: 1, list: 1, choice: 1 }, RECORD_KINDS = { text: 1, url: 1, choice: 1 };
  /* Evidence kinds a 2.0 step type (flightdeck-step-type/2, typed-evidence) may also record, and the keys only a number has. */
  var RECORD_KINDS2 = { text: 1, url: 1, choice: 1, number: 1, 'yes-no': 1, date: 1 }, NUMBER_KEYS = ['min', 'max', 'unit'];
  var NEEDS2 = ' evidence needs Flightdeck 2.0; add "format": "flightdeck-step-type/2" and "features": ["typed-evidence"] to the file';
  /* Keys from file data are looked up only as text: an array or object there would be coerced to a name. */
  function has(o, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k); }
  function numberKeys(d) { return NUMBER_KEYS.filter(function (k) { return has(d, k); }); }
  var NAME = /^[a-zA-Z][\w-]{0,29}$/;
  function checkCustom(def) {
    var errs = [];
    if (!def || typeof def !== 'object') return ['must be a JSON object'];
    /* A step type from a newer Flightdeck (its own format, a newer major or a feature this copy doesn't know) is named for what
       it is, never read field by field (docs/design.md section 28). */
    var two = false, enveloped = false;
    if (def.format != null || def.features != null) {
      var env = PF.envelope.judge('flightdeck-step-type', def);
      if (!env.ok && env.kind === 'newer') return ['This step type needs ' + (env.needs ? 'Flightdeck ' + env.needs : 'a newer Flightdeck') + '. This copy shows it but can\'t use or change it.'];
      if (!env.ok) return ['"format" or "features" isn\'t one this copy can read (' + env.why + ')'];
      enveloped = true; two = env.major === 2;
    }
    if (typeof def.id !== 'string' || !ID.test(def.id) || def.id.length > ID_MAX) errs.push('"id" must be lowercase letters, numbers, dashes and dots, like "change.request"');
    else if (def.id in Object.prototype) errs.push('"' + def.id + '" is a name Flightdeck keeps for itself; choose another id');
    else if (BY[def.id]) errs.push('"' + def.id + '" is a built-in type; choose another id');
    if (typeof def.label !== 'string' || !def.label.trim() || def.label.length > 40) errs.push('"label" must be 1-40 characters');
    if (def.hint != null && (typeof def.hint !== 'string' || def.hint.length > 120)) errs.push('"hint" must be at most 120 characters');
    var extra = Object.keys(def).filter(function (k) { return ['id', 'label', 'hint', 'icon', 'fields', 'record', 'group', 'tags'].concat(enveloped ? ['format', 'features', 'app'] : []).indexOf(k) < 0; });
    /* Checked as the app writes them (levels joined with " / ", tags without "#"), so opening and saving never changes validity. */
    if (def.group != null && (typeof def.group !== 'string' || groupText(def.group).length > 80)) errs.push('"group" must be text of at most 80 characters, like "Releases / Approvals"');
    if (def.tags != null && (!Array.isArray(def.tags) || def.tags.length > 10 || def.tags.some(function (t) { return typeof t !== 'string' || !tagText(t) || tagText(t).length > 30 || /,/.test(t); }))) errs.push('"tags" must be a list of up to 10 short words, without commas');
    if (extra.length) errs.push('unknown field(s): ' + extra.join(', '));
    var fields = def.fields || {};
    if (typeof fields !== 'object' || Array.isArray(fields)) errs.push('"fields" must be an object of field definitions');
    else Object.keys(fields).forEach(function (f) {
      var d = fields[f];
      if (!NAME.test(f) || COMMON[f]) errs.push('field "' + f + '": names are letters, numbers and dashes, and can\'t reuse ' + Object.keys(COMMON).join(', '));
      if (!d || !has(FIELD_KINDS, d.kind)) errs.push('field "' + f + '": kind must be one of ' + Object.keys(FIELD_KINDS).join(', '));
      if (d && (typeof d.label !== 'string' || !d.label || d.label.length > 40)) errs.push('field "' + f + '": label must be 1-40 characters');
      if (d && d.options != null && d.kind !== 'choice') errs.push('field "' + f + '": only a choice has "options"');
      if (d && d.kind === 'choice' && (!Array.isArray(d.options) || !d.options.length || d.options.some(function (o) { return typeof o !== 'string' || !o || o.length > 40; }))) errs.push('field "' + f + '": a choice needs "options", a list of short texts');
      else if (two && d && d.kind === 'choice') { var fc = PF.values.foldClash(d.options); if (fc) errs.push('field "' + f + '": ' + fc[0] + ' and ' + fc[1] + ' differ only in capitals; keep one'); }
    });
    var rec = def.record || [], seenRec = Object.create(null);
    if (Array.isArray(rec) && rec.length > 20) errs.push('"record" lists ' + rec.length + ' kinds of evidence; the most a step type can record is 20');
    if (typeof fields === 'object' && fields && Object.keys(fields).length > 30) errs.push('"fields" has ' + Object.keys(fields).length + ' fields; the most a step type can have is 30');
    if (Array.isArray(rec)) rec.forEach(function (d) {
      var n = d && String(d.name || '').toLowerCase();
      if (!n) return;
      if (seenRec[n]) errs.push('record "' + d.name + '" is listed twice; give each kind of evidence its own name');
      if (/^(jf|rd)-/.test(n)) errs.push('record "' + d.name + '": names starting with "jf-" are kept for Jira fields');
      if (n === 'evidence' || n === '__proto__' || n in Object.prototype || String(d.name) in Object.prototype) errs.push('record "' + d.name + '": that name is kept for Flightdeck; choose another');
      seenRec[n] = 1;
    });
    if (!Array.isArray(rec)) errs.push('"record" must be a list');
    else rec.forEach(function (d, i) {
      if (!d || !NAME.test(d.name)) errs.push('record ' + (i + 1) + ': "name" must be letters, numbers and dashes');
      var at = 'record ' + (i + 1);
      if (d && !has(RECORD_KINDS, d.kind) && has(RECORD_KINDS2, d.kind) && !two) errs.push(at + ': ' + d.kind + NEEDS2);
      else if (!d || !has(RECORD_KINDS2, d.kind)) errs.push(at + ': kind must be one of ' + Object.keys(RECORD_KINDS2).join(', '));
      if (d && (typeof d.label !== 'string' || !d.label || d.label.length > 40)) errs.push(at + ': label must be 1-40 characters');
      if (d && d.options != null && d.kind !== 'choice') errs.push(at + ': only a choice has "options"');
      if (d && d.kind === 'choice' && (!Array.isArray(d.options) || !d.options.length || d.options.some(function (o) { return typeof o !== 'string' || !o || o.length > 40; }))) errs.push(at + ': a choice needs "options", a list of short names');
      else if (two && d && d.kind === 'choice') { var rc = PF.values.foldClash(d.options); if (rc) errs.push(at + ': ' + rc[0] + ' and ' + rc[1] + ' differ only in capitals; keep one'); }
      if (d && typeof d === 'object' && numberKeys(d).length) {
        if (d.kind !== 'number') errs.push(at + ': only a number has "min", "max" and "unit"');
        else PF.values.numberDefProblems(d, at).forEach(function (m) { errs.push(m); });
      }
    });
    return errs;
  }
  /* A checked team type, in the same shape as a built-in. */
  function groupText(g) { return String(g).split('/').map(function (x) { return x.trim(); }).filter(Boolean).join(' / '); }
  function tagText(t) { return String(t).replace(/^[#\s]+/, '').trim().toLowerCase(); }
  function customType(def) {
    var fields = {};
    Object.keys(def.fields || {}).forEach(function (f) { var d = def.fields[f]; fields[f] = { label: d.label, kind: d.kind, required: d.required === true }; if (d.options) fields[f].options = d.options.map(String); });
    var group = typeof def.group === 'string' ? groupText(def.group).split(' / ').filter(Boolean) : [];
    var tags = Array.isArray(def.tags) ? def.tags.map(tagText).filter(Boolean) : [];
    var record = (def.record || []).map(function (d) { var c = { name: d.name, label: d.label, kind: d.kind }; if (d.options) c.options = d.options.map(String); if (d.long) c.long = true; numberKeys(d).forEach(function (k) { c[k] = d[k]; }); return c; });
    /* A definition using a 2.0 kind or key is version 3 when frozen (1.x copies refuse it there too); every other stays VERSION. */
    return { id: def.id, label: def.label, icon: ICONS_OK.indexOf(def.icon) >= 0 ? def.icon : 'check', hint: def.hint || '', fields: fields, version: uses2(record) ? 3 : VERSION, custom: true, group: group, tags: tags,
      record: record };
  }
  /* Whether evidence definitions use a kind or key only 2.0 knows. */
  function uses2(record) { return Array.isArray(record) && record.some(function (d) { return !!d && typeof d === 'object' && (PF.values.isNew(d.kind) || numberKeys(d).length > 0); }); }
  var ICONS_OK = ['check', 'chat', 'people', 'fork', 'doc', 'hourglass', 'cursor', 'gear', 'merge', 'ticket', 'terminal', 'script', 'spark', 'pipeline', 'nest'];
  /* Pins (2.0): version: on a {run.process} step and skillVersion: on a {run.skill} step, and (2.8) pass: on a {run.process}
     step, which uses the passed-details feature. Map lines only, never a field of the
     built-in type (its frozen definition, and so every version that uses it, stays as 1.x copies know it), never changed
     during a run; a 1.x copy refuses them as fields its type doesn't have, so a checklist with them can't publish there. */
  /* accepts: (3.0, module-results) is one more such line: the child's results that let the step count as done. */
  var PINS = { 'run.process': { version: { label: 'Version', kind: 'pin' }, pass: { label: 'Passes', kind: 'pass' }, accepts: { label: 'Accepts', kind: 'accepts' } },
    'for.each': { version: { label: 'Version', kind: 'pin' }, pass: { label: 'Passes', kind: 'pass' }, accepts: { label: 'Accepts', kind: 'accepts' } }, 'run.skill': { skillVersion: { label: 'Skill version', kind: 'pin' } } };
  /* The number a version: line names (one to six digits, no leading zero), or null when it isn't one. */
  function pinVersion(v) { var t = String(v == null ? '' : v).trim(); return /^[1-9]\d{0,5}$/.test(t) ? +t : null; }
  /* Whether a built-in step type starts a linked run whose result it can accept (accepts:). */
  function takesResults(id) { return Object.prototype.hasOwnProperty.call(PINS, id) && !!own(PINS[id], 'accepts'); }
  function pinDef(type, name) { return type && typeof type.id === 'string' && !type.custom && Object.prototype.hasOwnProperty.call(PINS, type.id) ? own(PINS[type.id], name) : undefined; }
  function fieldDef(type, name) { return own(type && type.fields, name) || own(COMMON, name) || pinDef(type, name); }
  function matches(cond, fields) { return Object.keys(cond).every(function (k) { return String(fields[k] || '').toLowerCase() === cond[k]; }); }
  function options(def, fields) {
    if (def.optionsFrom) return String(fields[def.optionsFrom] || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    return def.options || [];
  }
  /* Choices match without regard to case, and are stored as the type spells them. */
  function canonical(def, fields, v) { var want = String(v).trim().toLowerCase(); return options(def, fields).filter(function (o) { return String(o).toLowerCase() === want; })[0]; }
  function hasOption(def, fields, v) { return canonical(def, fields, v) != null; }
  function list(s) { return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
  /* Problems with one step's map fields. errors stop publishing (a field the type doesn't have, a value it can't take);
     tips only point out a field that's usually filled in, because a map may describe a step without every value. */
  /* ctx (2.16, for {jira.search}): { context, teamValues }, the checklist's run detail names and team-values.json as parsed. */
  function checkFields(type, fields, ctx) {
    var errors = [], tips = [];
    Object.keys(type.fields || {}).forEach(function (f) {
      var d = type.fields[f], usual = d.required || (d.requiredWhen && matches(d.requiredWhen, fields)) || (d.requiredUnless && !matches(d.requiredUnless, fields));
      if (usual && !fields[f]) tips.push('usually says "' + f + ':"' + (d.requiredWhen || d.requiredUnless ? ' for this action' : '') + '. Fine to leave out if it varies; it can be filled in during a run.');
    });
    Object.keys(fields).forEach(function (f) {
      var d = fieldDef(type, f);
      if (!d) { errors.push('has a field "' + f + '" that {' + type.id + '} doesn\'t use.'); return; }
      if (d.kind === 'choice' && !hasOption(d, fields, fields[f])) errors.push('"' + f + '" should be one of: ' + options(d, fields).join(', ') + '.');
      if (d.kind === 'time' && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(fields[f]).trim())) errors.push('"' + f + '" should be a time like 15:00.');
      if (d.kind === 'duration' && f === 'after' && PF.util.duration(fields[f]) == null) errors.push('"after" should be a duration like 2h or 30m.');
      if (d.kind === 'pin' && f === 'version' && pinVersion(fields[f]) == null) errors.push('"version" should be a version number, like 4.');
      if (d.kind === 'pin' && f === 'skillVersion' && !/^[\w.+-]{1,40}$/.test(String(fields[f]).trim())) errors.push('"skillVersion" should be the skill\'s version, like 1.2.0.');
      /* pass: (2.8), a map line like the pins: what the step passes to its child (PF.links). */
      if (d.kind === 'pass') PF.links.parse(fields[f], { items: type.id === LOOP && !type.custom }).errors.forEach(function (m) { errors.push(m); });
      if (d.kind === 'list' && list(fields[f]).length < 2) errors.push('"' + f + '" needs at least two choices, separated by commas.');
      if (d.kind === 'require') {
        var names = ((type.record) || []).map(function (r) { return r.name; });
        list(fields[f]).forEach(function (n) { if (n !== 'all' && names.indexOf(n) < 0) errors.push('"require" names "' + n + '", which {' + type.id + '} doesn\'t record. It records: ' + (names.join(', ') || 'nothing (use "evidence:" instead)') + '.'); });
      }
    });
    if (!isSearch(type)) return { errors: errors, tips: tips };
    /* siteError: the team's Jira address problem, which the checklist check says once for every search on that site. */
    var sc = PF.jsearch.checkFields(fields, ctx);
    return { errors: errors.concat(sc.errors), tips: tips.concat(sc.tips), siteError: sc.siteError };
  }
  /* Whether a step type frozen into a version uses only what this copy knows: a newer type version, or a property, field
     kind or evidence kind it doesn't know, could change how the step works, so such a version isn't run here. */
  var TYPE_KEYS = { id: 1, label: 1, icon: 1, hint: 1, fields: 1, record: 1, version: 1, custom: 1, group: 1, tags: 1 };
  var FIELD_KEYS = { label: 1, kind: 1, required: 1, requiredWhen: 1, requiredUnless: 1, options: 1 }, RECORD_KEYS = { name: 1, label: 1, kind: 1, long: 1, optionsFrom: 1, options: 1, when: 1, min: 1, max: 1, unit: 1, system: 1, notAt: 1 };
  var KNOWN_KINDS = { text: 1, url: 1, code: 1, message: 1, list: 1, choice: 1, duration: 1, deadline: 1, require: 1, time: 1, sets: 1, jql: 1, 'jira-filter': 1, results: 1, 'team-ref': 1 };
  /* notAt (2.16): the canonical values at which a field doesn't apply, { count: '0' }; system (2.16): Flightdeck fills it in. */
  function notAtOk(n) { return n === undefined || (plainObj(n) && Object.keys(n).length > 0 && Object.keys(n).every(function (k) { return !inherited(k) && typeof n[k] === 'string'; })); }
  function plainObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function only(o, keys) { return Object.keys(o).every(function (k) { return Object.prototype.hasOwnProperty.call(keys, k); }); }
  /* A name every plain object already has, or one that isn't text. Looked up in a step's fields or answers it reads what's
     inherited, and an answer under __proto__ is never stored. checkCustom refuses these for a team's type, so no version
     publishes one: only a hand-written types.json or run file gets here. */
  function inherited(n) { return typeof n === 'string' ? n in Object.prototype : n != null; }
  function condOk(c) { return !plainObj(c) || !Object.keys(c).some(inherited); }
  function understood(def) {
    if (!plainObj(def) || !only(def, TYPE_KEYS)) return false;
    /* Version 3 (2.0): a definition with typed evidence. The 2.0 kinds and keys are read only there, and only with values
       this copy can check (a min that isn't an exact decimal could never be compared). */
    if (def.version != null && !(typeof def.version === 'number' && (def.version <= VERSION || def.version === 3 || def.version === SEARCH_VERSION || def.version === LOOP_VERSION))) return false;
    if (def.fields != null && (!plainObj(def.fields) || !Object.keys(def.fields).every(function (f) { var d = def.fields[f]; return !inherited(f) && plainObj(d) && only(d, FIELD_KEYS) && has(KNOWN_KINDS, d.kind) && condOk(d.requiredWhen) && condOk(d.requiredUnless); }))) return false;
    if (def.record != null && (!Array.isArray(def.record) || !def.record.every(function (d) { return plainObj(d) && only(d, RECORD_KEYS) && has(RECORD_KINDS2, d.kind) && !inherited(d.name) && !inherited(d.optionsFrom) && condOk(d.when) && (d.system === undefined || d.system === true) && notAtOk(d.notAt) && (!numberKeys(d).length || (d.kind === 'number' && !PF.values.numberDefProblems(d, '').length)); }))) return false;
    if (uses2(def.record) && !(def.version >= 3)) return false;
    /* The 2.16 kinds and keys are read only in a version 4 definition. */
    var v4 = Object.keys(def.fields || {}).some(function (f) { return ['jql', 'jira-filter', 'results', 'team-ref'].indexOf(def.fields[f].kind) >= 0; }) || (def.record || []).some(function (d) { return d.system !== undefined || d.notAt !== undefined; });
    if (v4 && def.version !== SEARCH_VERSION) return false;
    return true;
  }
  function editable(type) { var lock = isSearch(type) ? SEARCH_FIXED : {}; return Object.keys((type && type.fields) || {}).concat(['link']).filter(function (f) { return !FIXED[f] && !lock[f]; }); }
  /* The editable fields worth showing for this step: skip ones that only apply to another action, unless they already have a value. */
  function relevant(type, fields) {
    return editable(type).filter(function (f) { var d = fieldDef(type, f); return fields[f] || !d.requiredWhen || matches(d.requiredWhen, fields); });
  }
  /* Whether a field applies to a step as it stands (the editor's list): a field asked for only for one action applies only
     then, one asked for unless an action applies otherwise. The run's Fill in uses relevant(), which is unchanged. */
  function applies(type, name, fields) {
    var d = fieldDef(type, name); if (!d) return false;
    if (d.requiredWhen) return matches(d.requiredWhen, fields || {});
    if (d.requiredUnless) return !matches(d.requiredUnless, fields || {});
    return true;
  }
  /* The record fields that apply to this step. */
  function recordFields(type, fields, extra) {
    var req = list(fields.require), all = req.indexOf('all') >= 0;
    var out = ((type && type.record) || []).filter(function (d) { return !d.when || matches(d.when, fields); }).map(function (d) {
      var c = JSON.parse(JSON.stringify(d)); if (d.optionsFrom) c.options = options(d, fields); c.required = (all && !d.system) || req.indexOf(d.name) >= 0; return c;
    });
    var ev = EVIDENCE[String(fields.evidence || '').toLowerCase()];
    if (ev) out.push(JSON.parse(JSON.stringify(ev)));
    return extra && extra.length ? out.concat(JSON.parse(JSON.stringify(extra))) : out;
  }
  /* Only required evidence interrupts the check; optional fields ride along when the form opens. */
  function needsRecord(type, fields, extra) { return recordFields(type, fields, extra).some(function (d) { return d.required; }); }
  /* Check recorded values; returns { values } or { error }. partial: saving values before the step is checked, so nothing is required yet. */
  /* The first required field that applies (notAt honored) and has no value, as a record definition, or null. */
  function missingRequired(type, fields, values, extra) { var info = {}; checkRecord(type, fields, values, false, extra, info); return info.missing || null; }
  function checkRecord(type, fields, values, partial, extra, info) {
    var out = {}, list = recordFields(type, fields, extra);
    values = values || {};
    for (var i = 0; i < list.length; i++) {
      /* Only the value's own property: a name like "constructor" must never read something inherited. */
      var d = list[i], raw = Object.prototype.hasOwnProperty.call(values, d.name) ? values[d.name] : null, v = String(raw == null ? '' : raw).trim();
      /* 2.16: a field that doesn't apply at the canonical values already checked (keys at zero results) is neither required
         nor allowed. */
      if (d.notAt && plainObj(d.notAt) && Object.keys(d.notAt).every(function (k) { return Object.prototype.hasOwnProperty.call(out, k) && out[k] === d.notAt[k]; })) { if (v) return { error: d.label + ' doesn\'t apply when there are no results.', field: d.name }; continue; }
      /* A typed value (2.0: number, yes/no, date, or a run detail with a kind) goes through PF.values; its canonical text is stored. */
      if (PF.values.isNew(d.kind) || (d.detailKind && d.detailKind !== 'text')) {
        var p = PF.values.parse(d, raw == null ? '' : raw, { max: d.cap || 300 });
        if (!p.ok) return { error: p.why, field: d.name };
        if (!p.canonical) { if (d.required && !partial) { if (info) info.missing = d; return { error: d.label + ' is needed to check this step.', field: d.name }; } continue; }
        out[d.name] = p.canonical;
        continue;
      }
      if (v.length > (d.cap || 300)) return { error: d.label + ' can be at most ' + (d.cap || 300) + ' characters.', field: d.name };
      if (!v) { if (d.required && !partial) { if (info) info.missing = d; return { error: d.label + ' is needed to check this step.', field: d.name }; } continue; }
      if (d.kind === 'url' && !/^https?:\/\/\S+$/i.test(v)) return { error: d.label + ' should be a web link (https://…).', field: d.name };
      if (d.kind === 'choice' && !hasOption(d, fields, v)) return { error: d.label + ' should be one of: ' + d.options.join(', ') + '.', field: d.name };
      out[d.name] = d.kind === 'choice' ? canonical(d, fields, v) : v;
    }
    return { values: out };
  }
  /* The definitions a map uses, frozen into its publication. */
  /* Where a type sits and its tags are for finding it, not for what a step asks: they're never frozen into a version, so
     reorganizing types never makes a process or a skill look changed. */
  function freeze(ids, custom) {
    var out = {};
    ids.forEach(function (id) { var d = BY[id] || (custom && has(custom, id) ? custom[id] : null); if (d) { out[id] = JSON.parse(JSON.stringify(d)); delete out[id].group; delete out[id].tags; } });
    return out;
  }
  var GROUPS = { confirm: 'General', communicate: 'General', meeting: 'General', decide: 'General', review: 'General', wait: 'General',
    'ui.action': 'Tools', 'jenkins.job': 'Tools', 'bitbucket.pr': 'Tools', 'jira.issue': 'Tools', 'ci.gate': 'Tools',
    'jira.sprint': 'Tools', 'jira.search': 'Tools', deploy: 'Tools', 'verify.health': 'Tools', 'github.pr': 'Tools', measure: 'General',
    'run.process': 'Automation', 'for.each': 'Automation', 'run.command': 'Automation', 'run.script': 'Automation', 'run.skill': 'Automation' };
  function groupOf(t) { return t && t.custom ? (t.group && t.group.length ? t.group : ['Team']) : [GROUPS[t && t.id] || 'General']; }
  function tagsOf(t) { return (t && t.tags) || []; }
  /* What the screens call a built-in type, where that differs from its label (2.10). Only for showing: a label is part of the
     definition frozen into a version, so it stays as it was; the old name still finds the type in search. */
  var NAMES = { confirm: 'Basic step', 'run.process': 'Run another checklist', 'for.each': 'Run a checklist for each item' };
  /* The same for a built-in type's hint and field labels (2.16.2): frozen as they were, shown in the screens' words. */
  var HINTS = { 'run.process': 'Start a linked run of another checklist; this step is done when it completes.' };
  var FIELD_NAMES = { 'run.process': { process: 'Checklist' }, 'for.each': { process: 'Checklist' } };
  function named(t) { return !!t && !t.custom && Object.prototype.hasOwnProperty.call(NAMES, t.id); }
  function nameOf(t) { return named(t) ? NAMES[t.id] : (t && t.label) || ''; }
  function builtIn(map, t) { return !!t && !t.custom && Object.prototype.hasOwnProperty.call(map, t.id); }
  function hintOf(t) { return builtIn(HINTS, t) ? HINTS[t.id] : (t && t.hint) || ''; }
  function fieldName(t, f) {
    if (builtIn(FIELD_NAMES, t) && Object.prototype.hasOwnProperty.call(FIELD_NAMES[t.id], f)) return FIELD_NAMES[t.id][f];
    var d = fieldDef(t, f);
    return d && d.label ? d.label : f;
  }
  function aliasOf(t) { return named(t) ? t.label : ''; }

  /* ---- for flightdeck type save (2.14): pure checks the command makes beyond the reader's ---- */
  /* A type file's bytes: exactly what repo.saveStepType writes (UTF-8, no byte-order mark, LF). */
  function fileText(def) { return JSON.stringify(def, null, 2) + '\n'; }
  function enveloped(def) { return !!def && typeof def === 'object' && (def.format != null || def.features != null); }
  /* An envelope nothing needs is refused, so every Flightdeck reads the type (docs/design.md section 28, rule 2): only 2.0
     evidence needs "format" and "features". '' when the definition is fine. */
  function formatWhy(def) { return enveloped(def) && !uses2(def.record) ? 'This doesn\'t use 2.0 evidence. Remove format and features so every Flightdeck reads it.' : ''; }
  /* The reader enables 2.0 kinds from the envelope's major; Flightdeck's editor also writes the typed-evidence marker. */
  function markerWhy(def) {
    var f = def && Array.isArray(def.features) ? def.features : [];
    return enveloped(def) && uses2(def.record) && f.indexOf('typed-evidence') < 0 ? 'Flightdeck\'s editor writes "features": ["typed-evidence"] here; this file works without it.' : '';
  }
  var KEEP_FIELD = { label: 1, kind: 1, required: 1, options: 1 }, KEEP_RECORD = { name: 1, label: 1, kind: 1, options: 1, long: 1, min: 1, max: 1, unit: 1 };
  /* Nested keys customType drops, so the app's editor would drop them on its next save: "fields.<name>.<key>" and
     "record.<name>.<key>". */
  function unusedKeys(def) {
    var out = [];
    if (!def || typeof def !== 'object') return out;
    if (plainObj(def.fields)) Object.keys(def.fields).forEach(function (f) { var d = def.fields[f]; if (plainObj(d)) Object.keys(d).forEach(function (k) { if (!has(KEEP_FIELD, k)) out.push('fields.' + f + '.' + k); }); });
    if (Array.isArray(def.record)) def.record.forEach(function (d, i) { if (plainObj(d)) Object.keys(d).forEach(function (k) { if (!has(KEEP_RECORD, k)) out.push('record.' + (typeof d.name === 'string' ? d.name : i + 1) + '.' + k); }); });
    return out;
  }
  /* What a change does to drafts: fields and evidence the new definition removes while a draft step of this type still names
     them, by exact name as a draft's checks compare them (Approval and approval are two names). drafts: [{ process, text }].
     Published versions froze their types, so only drafts are read. */
  /* The fields and evidence names oldDef has and newDef doesn't: { fields, evidence }. */
  function removed(oldDef, newDef) {
    var out = { fields: [], evidence: [] };
    if (!oldDef || typeof oldDef !== 'object' || !newDef || typeof newDef !== 'object') return out;
    var newFields = plainObj(newDef.fields) ? newDef.fields : {}, oldFields = plainObj(oldDef.fields) ? oldDef.fields : {};
    var names = function (d) { return (Array.isArray(d.record) ? d.record : []).map(function (r) { return r && typeof r.name === 'string' ? r.name : ''; }).filter(Boolean); };
    var newNames = names(newDef);
    out.fields = Object.keys(oldFields).filter(function (f) { return !has(newFields, f); });
    out.evidence = names(oldDef).filter(function (n) { return newNames.indexOf(n) < 0; });
    return out;
  }
  function inUse(oldDef, newDef, drafts) {
    var id = newDef && newDef.id, out = [];
    if (!oldDef || typeof oldDef !== 'object' || !id) return out;
    var gone = removed(oldDef, newDef), goneFields = gone.fields, goneEvidence = gone.evidence;
    if (!goneFields.length && !goneEvidence.length) return out;
    (drafts || []).forEach(function (dr) {
      var map;
      try { map = PF.map.parse(String(dr.text || '')); } catch (e) { return; }
      (map.phases || []).forEach(function (ph) { (ph.steps || []).forEach(function (st) {
        if (st.type !== id) return;
        var f = st.fields || {}, where = 'Draft ' + dr.process + ', step ' + st.id, fix = ' Update that step before calling the change complete.';
        var sets = goneFields.filter(function (k) { return has(f, k); });
        if (sets.length) out.push(where + ' still uses ' + sets.join(', ') + ', which this change removes.' + fix);
        var req = has(f, 'require') ? list(f.require) : [];
        var named = goneEvidence.filter(function (n) { return req.indexOf(n) >= 0; });
        if (named.length) out.push(where + ' still requires ' + named.join(', ') + ', which this change removes.' + fix);
        else if (req.indexOf('all') >= 0 && goneEvidence.length) out.push(where + ' has require: all, so it will require less once this change removes ' + goneEvidence.join(', ') + '. Check that step before calling the change complete.');
      }); });
    });
    return out;
  }

  return { ID: ID, ID_MAX: ID_MAX, VERSION: VERSION, SEARCH: SEARCH, SEARCH_VERSION: SEARCH_VERSION, LOOP: LOOP, LOOP_VERSION: LOOP_VERSION, isSearch: isSearch, uses2: uses2, LIST: LIST, COMMON: COMMON, applies: applies, EVIDENCE_KINDS: Object.freeze(Object.keys(EVIDENCE)), PINS: PINS, pinVersion: pinVersion, takesResults: takesResults, ICONS: ICONS_OK, get: get, fieldDef: fieldDef, options: options, hasOption: hasOption, canonical: canonical, checkFields: checkFields, understood: understood, editable: editable, relevant: relevant, checkCustom: checkCustom, customType: customType, recordFields: recordFields, needsRecord: needsRecord, checkRecord: checkRecord, missingRequired: missingRequired, freeze: freeze, groupOf: groupOf, tagsOf: tagsOf, nameOf: nameOf, hintOf: hintOf, fieldName: fieldName, aliasOf: aliasOf, groupText: groupText, tagText: tagText,
    fileText: fileText, formatWhy: formatWhy, markerWhy: markerWhy, unusedKeys: unusedKeys, removed: removed, inUse: inUse };
})();
