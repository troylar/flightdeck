/* The run screen, a page of its own (4.3, docs/design.md section 47): a slim header, then two parts. First the step to do now,
   large, with Done under it (or the gate, when a gate is next); beside it the checklist, one line each, with finished and
   later phases folded. What's needed now and then is one press away: Something else and More for this step on the step,
   the menu on Recording as, and More in the header. On a phone or in a short window they stack and the page scrolls. */
(function () {
  'use strict';
  var K = PF.vk, V = PF.views, U = PF.util, R = PF.run, M = PF.map, T = PF.types, A = PF.attach, I = PF.icons.icon, esc = U.esc;
  var nameOf = K.nameOf, avatar = K.avatar, runKey = K.runKey, freshness = K.freshness;
  var ATT_HELP = 'Images, PDF, text, logs and .zip, up to 10 MB each.';
  var BLOCK_REASONS = ['Failed', 'Waiting on someone', 'Not sure it passed'];
  var STATE_WORD = { open: 'not checked', done: 'done', na: 'not applicable', blocked: 'blocked', recheck: 'needs a re-check' };
  var GATE_WORD = { passed: 'Passed', waived: 'Waived', failed: 'Failed', review: 'Needs review', ready: 'Ready', open: 'Waiting on steps', locked: 'Locked', skipped: 'Not needed' };
  /* The error points at its own field when core named one; otherwise at every field in the form. */
  function errFor(st, stepId, inputId) { var e = st.fieldErr; return e && e.id === stepId && (!e.field || e.field === inputId) ? 'ferr-' + stepId : ''; }
  function ferr(st, id) { return st.fieldErr && st.fieldErr.id === id ? '<p class="ferr" id="ferr-' + esc(id) + '" role="alert">' + esc(st.fieldErr.msg) + '</p>' : ''; }
  /* Evidence and Fill in boxes are kept as the step's draft when you leave (data-draft-kept), so leaving never asks first. */
  /* g: the box's guide entry (PF.guide) for a built-in type: its question is the label, its example the placeholder, and its
     why follows any hint the box already has. Ids, names and labels in what's saved don't change. */
  function fieldInput(id, d, value, enter, stepId, note, errId, g) {
    /* A hint (from a Jira workflow, for example) says what the value should be or where it comes from. */
    var typed = PF.values.isNew(d.kind) || (d.detailKind && d.detailKind !== 'text'), kind = typed ? PF.values.kindOf(d) : d.kind;
    /* A date box shows no placeholder in most browsers, so its example goes in the why. */
    var hint = [d.hint, g && g.eg && kind === 'date' ? 'For example, ' + g.eg + '.' : '', g && g.why].filter(Boolean).join(' '), hintId = hint ? 'hint-' + id : '', described = [errId, hintId].filter(Boolean).join(' ');
    var q = g ? g.q : d.label, ph = g && g.eg ? ' placeholder="For example ' + esc(g.eg) + '"' : d.kind === 'url' ? ' placeholder="https://"' : '';
    /* The hint follows the box, so it reads as this box's, not the next one's. */
    var lab = '<label class="small" for="' + esc(id) + '">' + esc(q) + esc(note || '') + '</label>', after = hint ? '<span class="small hint" id="' + esc(hintId) + '">' + (g && g.need ? '<b class="need">Needed.</b> ' : '') + esc(hint) + '</span>' : '',
      bad = (errId ? ' aria-invalid="true"' : '') + (described ? ' aria-describedby="' + esc(described) + '"' : '');
    /* A typed value (2.0) gets its kind's box; everything else keeps the boxes it always had. */
    if (typed) return '<span class="rf" data-draft-kept>' + K.typedField(id, q + (note || ''), d, value, bad.trim() + (kind === 'number' || kind === 'text' ? ph : '') + (d.kind === 'yes-no' || d.kind === 'choice' ? '' : ' data-enter="' + esc(enter) + '" data-id="' + esc(stepId) + '"'), 'small') + after + '</span>';
    if (d.kind === 'choice') return '<span class="rf" data-draft-kept>' + lab + '<select id="' + esc(id) + '"' + bad + '><option value="">Choose…</option>' + (d.options || []).map(function (o) { return '<option' + (String(o).toLowerCase() === String(value || '').trim().toLowerCase() ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select>' + after + '</span>';
    if (d.kind === 'message' || d.kind === 'code' || d.long) return '<span class="rf" data-draft-kept>' + lab + '<textarea id="' + esc(id) + '"' + bad + ph + ' maxlength="300" rows="' + (d.long ? 3 : 2) + '">' + esc(value) + '</textarea>' + after + '</span>';
    return '<span class="rf" data-draft-kept>' + lab + '<input id="' + esc(id) + '"' + bad + ' maxlength="' + (d.cap || 300) + '" value="' + esc(value) + '" data-enter="' + esc(enter) + '" data-id="' + esc(stepId) + '"' + (d.kind === 'url' ? ' type="url"' : '') + ph + '>' + after + '</span>';
  }
  /* The guide speaks for built-in types only; a team type's boxes keep their own labels. */
  function guided(t) { return !!t && !t.custom && !!PF.guide && !!T.get(t.id); }
  function gField(t, f, fields) { return guided(t) ? PF.guide.field(t, f, fields) : null; }
  /* What a box asks of the person at the step: whether Done waits for it, then what the guide adds beyond that (4.4). */
  function gRecord(t, d, fields) {
    var g = guided(t) ? PF.guide.record(t, d, fields) : { q: d.label, eg: '', why: '' }, G = PF.guide, why = g.why;
    [G.SAVED, G.TAILS.needed, G.TAILS.maybe].forEach(function (x) { why = why.replace(x, ''); });
    return { q: g.q, eg: g.eg, need: !!d.required, why: ((d.required ? 'It goes on the receipt. ' : 'Add it if you have it. ') + why).replace(/ +/g, ' ').trim() };
  }
  var PROOF = { link: 'a link', note: 'a note', number: 'a number', 'yes-no': 'a yes or no', date: 'a date' };
  /* Step text inside a button: the same escaped Markdown, without links (a link can't sit inside a button). */
  function inlineText(t) { return U.mdInline(t).replace(/<a\b[^>]*>|<\/a>/g, ''); }
  /* The map the view reads: the run's own, or (Practice) the draft's admitted map, projected for Run from here. */
  function mapOf(ctx, r) { return ctx.mapOf ? ctx.mapOf(r) : R.mapOf(r); }
  /* Practice (2.3, docs/design.md section 34): the same screen over a stand-in, with what a run records left out. */
  function prOf(ctx) { return ctx.practice || null; }
  /* Whose drafts the boxes on screen belong to: the open run's, or the practice's. */
  function draftKeyOf(ctx) { return ctx.practice ? ctx.practice.key : ctx.state.runKey; }
  function typedOf(d) { return PF.values.isNew(d.kind) || (d.detailKind && d.detailKind !== 'text'); }
  function V0(def) { return PF.values.kindOf(def) === 'choice' && (def.options || []).length <= 5; }
  function stateOf(r, s) { var a = r.steps[s.id]; return a && a.s !== 'open' ? a.s : 'open'; }
  /* The step the inspector shows: the selected one, or the one a form is open on. */
  /* The gate the main part shows (its phase's index), or -1: the one the person went to, else the one that's next, and only
     while no step is selected. */
  function gateAt(ctx, r, map, nx) {
    var id = selOf(ctx), want = ctx.state.gateAt, at = -1;
    if (id && M.findStep(map, id)) return -1;
    if (want) map.phases.forEach(function (p, pi) { if (p.gate.id === want && R.gateStatus(r, map, pi) !== 'skipped') at = pi; });
    return at >= 0 ? at : nx.kind === 'gate' ? nx.phaseIndex : -1;
  }
  /* Something else: the answers besides Done, in a menu beside it. */
  function elseMenu(ctx, items) {
    return items ? '<details class="rw-menu rw-else" data-disc="rw-else"' + ((ctx.state.disc || {})['rw-else'] ? ' open' : '') + '><summary class="btn">Something else</summary><div class="rw-menu-list">' + items + '</div></details>' : '';
  }
  function selOf(ctx) { var s = ctx.state; return s.sel || (s.pick && /^(record|fields|block|deadline|differently)$/.test(s.pick.kind) ? s.pick.id : null); }
  /* R14-8: in a completed run, a search reopened when read is answered again with Done, by whoever recorded or ended the run. */
  function rereader(ctx, r) { var me = ctx.state && ctx.state.me; return !!me && !!r.ended && !r._unrunnable && (r.recorder.person === me || r.ended.by === me); }
  function canWork(ctx, r, map, x) { return (ctx.recording(r) && !r.paused && R.phaseOpen(r, map, x.phaseIndex)) || (R.rereadable(r, x.step.id) && rereader(ctx, r)); }
  V.rereader = rereader;
  /* Whether the selected step shows its evidence boxes, so Done collects what was typed there. The app asks the same. */
  function recordShown(ctx, r, map, id) {
    var x = M.findStep(map, id), a = r.steps[id], st = ctx.state;
    if (!x || !canWork(ctx, r, map, x) || x.step.type === 'run.process') return false;
    if (a && (a.s === 'done' || a.s === 'na' || a.s === 'blocked')) return false;
    if (st.pick && st.pick.id === id && st.pick.kind === 'fields') return false;
    return R.evidenceFor(r, x.step, null, map).list.length > 0;
  }
  var SCHED_WORD = { done: 'done', 'done late': 'done late', late: 'late', 'started?': 'time passed', soon: 'soon', upcoming: '' };
  function schedBadge(it) {
    var label = (it.kind === 'at' ? 'At ' : 'Due ') + U.hm(new Date(it.ms).toISOString()), word = SCHED_WORD[it.status];
    return '<span class="badge b-time s-' + esc(it.status.replace(/\W+/g, '-')) + '">' + esc(label + (word ? ' · ' + word : '')) + '</span>';
  }
  /* Elapsed time on a started step (paused time doesn't count, and a paused run's timer stands still) and a deadline copied from a tool. */
  function timerOf(ctx, r, s, a, now, words) {
    var h = '', st = a ? a.s : 'open';
    if (words && a && a.started && st !== 'done' && st !== 'na') {
      var ex = U.duration(s.fields.expect), run = R.activeMs(r, a.started.at, now), wall = now - new Date(a.started.at).getTime(), by = a.started.by && a.started.by !== ctx.state.me ? ' by ' + esc(nameOf(ctx, a.started.by)) : '';
      if (ex && !r.paused) h += '<span class="time' + (run > ex ? ' over' : '') + '" title="Started ' + esc(U.when(a.started.at)) + by + '"><i aria-hidden="true"><i style="width:' + Math.min(100, Math.round(100 * run / ex)) + '%"></i></i><span data-since="' + esc(a.started.at) + '" data-offset="' + (wall - run) + '" data-of="1" data-usual="1" data-expect="' + ex + '">' + esc(U.ofWords(run, ex, true)) + '</span></span>';
      else h += '<span class="badge b-time" title="' + esc(U.when(a.started.at)) + '">' + (r.paused ? U.agoWords(wall) + ' · paused' : '<span data-since="' + esc(a.started.at) + '" data-offset="' + (wall - run) + '" data-words="1"' + (ex ? ' data-expect="' + ex + '"' : '') + '>' + U.agoWords(wall) + '</span>') + by + '</span>';
    } else
    if (a && a.started && st !== 'done' && st !== 'na') {
      var exp = U.duration(s.fields.expect), active = R.activeMs(r, a.started.at, now), offset = (now - new Date(a.started.at).getTime()) - active;
      h += r.paused ? '<span class="timer">' + U.clock(active) + ' · paused</span>' : '<span class="timer" data-since="' + esc(a.started.at) + '" data-offset="' + offset + '"' + (exp ? ' data-expect="' + exp + '"' : '') + '>' + U.clock(active) + '</span>';
    }
    if (a && a.deadline && st !== 'done' && st !== 'na') h += '<span class="timer due" data-until="' + esc(a.deadline.at) + '">' + U.clock(new Date(a.deadline.at) - now) + '</span>';
    return h;
  }

  /* ---------- the checklist: compact rows; the working detail is in the inspector ---------- */
  function stepRow(ctx, r, map, x, rec, open, nx) {
    open = open && !r.paused;
    var s = x.step, a = r.steps[s.id] || null, t = T.get(s.type, r.types) || { label: s.type, icon: 'check', fields: {} }, st = ctx.state, now = ctx.now();
    var aState = stateOf(r, s), sel = selOf(ctx) === s.id, isNext = !!(nx && nx.step && nx.step.id === s.id), P = prOf(ctx), pm = P ? P.steps[s.id] || {} : null;
    var who = K.capJoin(s.roles, function (ro) { return r.roles[ro] ? nameOf(ctx, r.roles[ro]) : '@' + ro; }, ', ', 'rw-step-roles');
    var meta = '';
    /* Target details, such as an environment or a job, stay on the row only where two steps in the phase read the same. */
    var twin = x.phase.steps.some(function (y) { return y !== s && y.text === s.text; }), eff = R.fieldsOf(r, s), shown = 0;
    if (twin) Object.keys(eff).forEach(function (f) {
      var def = T.fieldDef(t, f), v = def && eff[f] ? R.fill(eff[f], r.details, map.meta.context) : ''; if (!v || shown >= 2 || v.length > 32 || (def.kind !== 'text' && def.kind !== 'choice') || /^(expect|deadline|require|at|due|after|evidence|sets|carry)$/.test(f)) return;
      shown++; meta += '<span class="s-field">' + esc(T.fieldName(t, f)) + ' ' + esc(v) + '</span>';
    });
    /* One person is their circle; more, or a role nobody has, is in words. */
    var one = s.roles.length === 1 && !P ? r.roles[s.roles[0]] : '';
    if (who && aState === 'open') meta += one ? '<span class="s-who face">' + avatar(ctx, one, true) + '<span class="sr">' + esc(who) + '</span></span>' : sel ? '' : '<span class="s-who">' + esc(who) + '</span>';
    var badges = (s.planned ? '<span class="badge b-plan">Automation planned</span>' : '') +
      (aState === 'recheck' ? (P ? '<span class="badge b-warn">Try it again</span>' : '<span class="badge b-warn">Re-check: ' + esc(a.reason) + '</span>') : '') +
      (aState === 'blocked' ? '<span class="badge b-stop">Blocked · ' + esc(a.reason) + '</span>' : '') +
      (aState === 'na' ? '<span class="badge b-ref">N/A</span>' : '') +
      (a && a.differently ? '<span class="badge b-diff" title="' + esc(a.differently.note) + '">Done differently</span>' : '') +
      (sel ? '' : (x.sched ? schedBadge(x.sched) : '') + timerOf(ctx, r, s, a, now)); // the step on show has its clock beside it
    /* Conditions (2.1): a step whose condition waits for a detail says why, as a bound step does. */
    var heldWhy = s.when || x.phase.when ? R.held(r, map, s) : '';
    if (heldWhy) badges += '<span class="badge b-warn">Waiting · ' + esc(heldWhy) + '</span>';
    if (!P && a && a.reopened) badges += '<span class="badge b-warn" title="' + esc(reopenNotice(r, a)) + '">' + (a.reopened === 'stuck' ? 'Reopened when read: start a new run' : 'Reopened when read') + '</span>';
    /* Practice says what a run never needs to: assumed, checked without its evidence, simulated. */
    if (P) badges += pm.status === 'assumed' ? '<span class="badge b-ref">Assumed for practice</span>' : pm.skipped ? '<span class="badge b-ref">Checked without evidence</span>' : pm.simulated === 'linked' && pm.status !== 'done' ? '<span class="badge b-ref">Simulated</span>' : '';
    var notes = (r._notes || []).filter(function (n) { return n.step === s.id && n.kind !== 'correction' && n.kind !== 'fix' && n.kind !== 'map'; }).length, dr = ctx.stepDraft && ctx.stepDraft(s.id);
    var nc = (r._notes || []).filter(function (n) { return n.step === s.id && (n.kind === 'correction' || n.kind === 'fix' || n.kind === 'map'); }).length;
    if (nc) badges += '<span class="badge b-corr">' + (nc === 1 ? 'Correction proposed' : nc + ' corrections') + '</span>';
    if (changedHere(ctx, r)[s.id]) badges += '<span class="badge b-changed">Changed in v' + esc(r.version) + '</span>';
    if (dr && (dr.open || String(dr.note || '').trim() || Object.keys(dr.record).length || Object.keys(dr.fields).length)) badges += '<span class="s-draft">Draft</span><span class="sr"> (typed, not saved yet)</span>';
    if (V.reportBadge && !P) badges += V.reportBadge(ctx, r, map, s.id);
    if (notes) badges += '<span class="s-notes">' + I('note') + notes + '<span class="sr"> note' + (notes === 1 ? '' : 's') + '</span></span>';
    var stamp = P ? (pm.status === 'assumed' || !P.canEdit(s.id) ? '' : '<button class="mini s-edit" data-act="pr-edit" data-id="' + esc(s.id) + '" aria-label="Edit step: ' + esc(K.stepPlain(s, K.refValue(r, map))) + '">' + I('edit') + 'Edit step</button>')
      : a && (a.s === 'done' || a.s === 'na') ? '<span class="stamp">' + avatar(ctx, a.by) + ' ' + U.hm(a.at) + '</span>' : '';
    var flash = st.flash && st.flash.ids && st.flash.ids.indexOf(s.id) >= 0;
    var canCheck = ((rec && open) || (!P && R.rereadable(r, s.id) && rereader(ctx, r))) && (t.id !== 'run.process' && t.id !== 'for.each' || !!P) && !heldWhy && !(P && (P.paused || pm.status === 'assumed'));
    /* The card shows the step to do now, so its row isn't shown a second time. */
    return '<li class="step' + (sel ? ' sel' : '') + (isNext ? ' next' : '') + (flash ? ' flash' : '') + '" data-a="' + esc(aState) + '" id="step-' + esc(s.id) + '"' + (sel && isNext && !P ? ' hidden' : '') + '>' +
      '<button class="check" role="checkbox" aria-checked="' + (aState === 'done') + '" aria-label="' + esc(K.stepPlain(s, K.refValue(r, map))) + ', ' + esc(P && aState === 'recheck' ? 'try it again' : P && pm.status === 'assumed' ? 'assumed for practice' : STATE_WORD[aState] || aState) + (s.must ? ', must do' : '') + '" data-act="toggle" data-id="' + esc(s.id) + '"' + (canCheck ? '' : ' disabled') + (t.id === 'run.process' && !P ? ' title="Checked when its linked run completes"' : '') + '>' + I('check') + '</button>' +
      '<button class="s-pick" data-act="select" data-id="' + esc(s.id) + '" title="' + esc(K.stepPlain(s, K.refValue(r, map))) + '" aria-pressed="' + sel + '" aria-controls="rw-ins">' + '<span class="s-text">' + K.stepHtml(s, K.refValue(r, map), false) + '</span>' + (meta ? '<span class="s-meta">' + meta + '</span>' : '') + (badges ? '<span class="badges">' + badges + '</span>' : '') + (isNext ? '<span class="s-next">Now</span>' : '') + '</button>' +
      stamp + '</li>';
  }

  /* A step that starts another process: the linked child run, or the button that starts it. What starting it passes on is
     worked out the same way the start does. */
  function passesOn(ctx, r, s, pub) {
    var problem = R.childProblem(r, s, pub.map.meta.context);
    if (problem) return problem;
    /* 2.8: a pass: step says where each value comes from and what the child asks when it starts. */
    if (PF.links.has(s)) {
      var rows = PF.links.rows(R.effStep(r, s), Object.keys(r.details), pub.map).rows, dv = R.childDetails(r, s, pub.map), setBy = M.setBy(pub.map);
      /* A team value (2.9) is named with what the folder has now; it's read again when the run starts. */
      var team = function (x) { var l = PF.teamValues.lookup(ctx.data.teamValues, x.team); return x.name + (l.value != null ? ' ' + l.value : l.missing ? ' (not set; asked when it starts)' : ' (can\'t be read)') + ' (team value ' + x.team + ')'; };
      var gave = rows.filter(function (x) { return x.source !== 'ask'; }).map(function (x) { if (x.source === 'team') return team(x); var v = Object.prototype.hasOwnProperty.call(dv, x.name) ? dv[x.name] : ''; return x.name + (v ? ' ' + v : ' (empty)') + (x.source === 'value' ? ' (fixed)' : x.from !== x.name ? ' (from ' + x.from + ')' : ''); });
      var asks = rows.filter(function (x) { return x.source === 'ask' && !Object.prototype.hasOwnProperty.call(setBy, x.name); }).map(function (x) { return x.name; });
      return (gave.length ? 'Passes on ' + K.capJoin(gave) : 'Passes on no details') + (asks.length ? '; asks for ' + K.capJoin(asks) + ' when it starts' : '');
    }
    var d = R.childDetails(r, s, pub.map.meta.context), keys = Object.keys(d);
    return keys.length ? 'Passes on ' + K.capJoin(keys, function (k) { return k + (d[k] ? ' ' + d[k] : ' (empty)'); }) : 'Passes on no details';
  }
  /* What a {run.skill} step's skill is behind on, for this run (PF.skills.runWarning), or ''. Nothing once the step is
     answered: what was registered then is on the record. Reports ask it again in Accept (reports.js). */
  function skillBehind(ctx, r, s) {
    if (s.type !== 'run.skill' || R.answered(r, s)) return '';
    var proc = ctx.procOf ? ctx.procOf(r.process) : null, procs = (ctx.data.stages || {}).procs;
    var sp = proc && procs && R.isTest(r) && Object.prototype.hasOwnProperty.call(procs, r.process) ? procs[r.process] : null;
    return PF.skills.runWarning(PF.skills.named(ctx.data.skills, R.fieldsOf(r, s).skill, r.process), sp ? Object.assign({}, proc, { stages: sp.stages }) : proc, r.folder, s.id);
  }
  V.skillBehind = skillBehind;
  /* A step that runs a skill: what was registered when it was checked (run/3), and a warning, never a block, when the team
     folder registers another version than skillVersion: expects, or the skill was built for a different wording of the step. */
  function skillBox(ctx, r, s, a) {
    var name = R.fieldsOf(r, s).skill, reg = (ctx.data.skills || []).filter(function (x) { return x.skill && x.skill.name === name && !x.unmatched; })[0], behind = skillBehind(ctx, r, s);
    var warn = R.skillWarning(r, s, reg ? reg.skill : null), seen = a && a.skill ? PF.skills.observedWords(a.skill) : '';
    return (seen ? '<p class="small">' + esc(seen) + '.</p>' : '') + (warn ? '<div class="notice warn" role="status"><span>' + esc(warn) + '</span></div>' : '') + (behind ? '<div class="notice warn" role="status"><span>' + esc(behind) + '</span></div>' : '');
  }
  function childBox(ctx, r, s, a, canStart) {
    var proc = R.fieldsOf(r, s).process, child = a && a.child, key = child && child.process + '/' + child.id, cr = child && ctx.findRun(key);
    /* The version the child starts on: a run/3's pin, and only its pin; for a run/2, the latest, never a 2.0 version (it
       offers a 2.0 run instead). */
    var procOf = ctx.procOf || function (id) { var p = ctx.latestPub(id); return p ? { latest: p, all: [p], clashes: [], broken: [] } : null; };
    var target = PF.pins.childTarget(r, s, procOf), two = r.format === R.FORMAT3;
    var ownOf = function (o, k) { return o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null; };
    var pinned = two && r.pins ? ownOf(r.pins.children, s.id) : null, fromPayload = pinned && r.payload && r.payload.pins ? ownOf(r.payload.pins.children, s.id) : null;
    var pinWords = pinned ? '<span class="small">' + esc(PF.pins.words(pinned, target.pub ? target.pub.map.meta.title : null, !!fromPayload)) + '</span>' : '';
    var cont = a && a.s === 'blocked' && !two && /^Continued in run (\S+)$/.exec(a.reason || '');
    if (cont) return '<div class="childbox">' + I('nest') + '<span>' + esc(a.reason) + ', made with Flightdeck 2.0.</span>' + (ctx.findRun(cont[1]) ? '<button class="mini" data-act="open-run" data-id="' + esc(cont[1]) + '">Open run</button>' : '') + '</div>';
    var offer = function (why) { return '<div class="childbox">' + I('nest') + '<span>' + esc(why) + '</span>' + (canStart || (a && a.s === 'blocked') ? '<button class="btn" data-act="continue-two" data-id="' + esc(s.id) + '">Start it as a Flightdeck 2.0 run</button>' : '') + '</div>'; };
    /* A child run that names this step as its parent but isn't the linked one (its link didn't land): offer to link it,
       unless the linked child is still current. */
    var orphan = (ctx.data.runs || []).filter(function (x) { return x.parent && x.parent.process === r.process && x.parent.id === r.id && x.parent.step === s.id && !(child && child.process === x.process && child.id === x.id) && !(x.ended && (R.childVerdict(r, s, { child: { process: x.process, id: x.id, inputs: x.parent.inputs || {} } }, x, procOf, { noTeam: true }) || {}).s !== 'done') && R.childCurrent(r, s, { child: { process: x.process, inputs: x.parent.inputs || {} } }); })
      .filter(function (x) { return !R.childHeld(r, s.id, x, procOf); })
      .sort(function (p1, p2) { return p1.created < p2.created ? 1 : -1; })[0];
    if (orphan && canStart && !(child && R.childCurrent(r, s, a) && !child.failed)) return '<div class="childbox">' + I('nest') + '<span>"' + esc(orphan.title) + '" was started for this step but isn\'t linked.</span><button class="btn" data-act="link-child" data-id="' + esc(s.id) + '" data-child="' + esc(orphan.process + '/' + orphan.id) + '">Link it</button></div>';
    if (child) {
      /* The same verdict that refuses settlement (R.childHeld): a child it names can't stand for the step, current or not. */
      var off = cr ? R.childHeld(r, s.id, cr, procOf) : '';
      var state = cr ? (cr.ended ? R.outcomeText(cr, K.outcomeWord) : K.headline(cr, R.mapOf(cr)).text) : 'not visible in this folder yet', fresh = R.childCurrent(r, s, a) && !child.failed && !off, tu = R.teamUnrecorded(r, s, a);
      /* Module results (3.0): a run that completed with a result this step doesn't accept holds it; a new run can replace it. */
      var heldBy = fresh ? R.resultHeld(r, s, a) : '';
      /* An ended run is never settled again: the read-only verdict says when the run it counted changed since. */
      var chg = cr && r.ended ? R.resultChanged(r, s, a, cr) : '';
      if (chg) return '<div class="childbox">' + I('nest') + '<span>Child run: <b>' + esc(cr.title) + '</b> · ' + esc(state) + '. <b>' + esc(chg) + '</b></span><button class="mini" data-act="open-run" data-id="' + esc(key) + '">Open run</button></div>';
      if (!two && off) return offer(PF.pins.legacyWhy(target.pub || { map: { meta: { title: cr.title } }, info: { process: cr.process, version: cr.version } }, r));
      var again = (!fresh || heldBy) && canStart && target.pub && !target.legacy ? '<button class="btn" data-act="start-child" data-id="' + esc(s.id) + '">Start a new ' + esc(target.pub.map.meta.title) + ' run</button>' : !fresh && canStart && target.legacy ? '<span class="small">' + esc(target.why) + '</span><button class="btn" data-act="continue-two" data-id="' + esc(s.id) + '">Start it as a Flightdeck 2.0 run</button>' : '';
      return '<div class="childbox">' + I('nest') + '<span>Child run: <b>' + esc(cr ? cr.title : child.process) + '</b> · ' + esc(state) + (heldBy ? '. ' + esc(heldBy) + ', so this step is held until a run returns one it accepts.' : fresh ? (tu ? '. ' + esc(tu) : '') : off ? '. ' + esc(off) : child.failed ? '. It didn\'t complete as started, so it doesn\'t count for this step.' : '. The details it was started for have changed, so it no longer counts for this step.') + '</span>' + (cr ? '<button class="mini" data-act="open-run" data-id="' + esc(key) + '">Open run</button>' : '') + again + '</div>';
    }
    var pub = target.pub;
    if (a && (a.s === 'done' || a.s === 'na')) return '';
    if (target.legacy) return offer(target.why);
    if (!canStart) return '<div class="childbox">' + I('nest') + '<span>Starts a <b>' + esc(proc || '?') + '</b> run when this step is reached.</span>' + pinWords + '</div>';
    if (target.why) return '<div class="childbox">' + I('nest') + '<span class="small">' + esc(target.why) + '</span></div>';
    return '<div class="childbox">' + I('nest') + '<button class="btn go" data-act="start-child" data-id="' + esc(s.id) + '">Start the ' + esc(pub.map.meta.title) + ' run</button><span class="small">' + esc(passesOn(ctx, r, s, pub)) + '. This step is checked when it completes' + (R.acceptsOf(r, s) ? ' with ' + esc(K.capJoin(R.acceptsOf(r, s), null, ' or ', null, function (n) { return ' or ' + n.toLocaleString('en-US') + ' more'; })) : '') + '.</span>' + pinWords + '</div>';
  }

  /* A loop (3.0): its stories and their runs, the exact counts, what holds it, and its approval. Every change to the list is
     a scope record in proposals/ (the same ones flightdeck loop writes); a story's run is started here, by a person. */
  var LOOP_STATUS = { cleared: 'Cleared', exception: 'Approved without a run', competing: 'More than one run', 'not-started': 'Not started', running: 'In progress',
    stopped: 'Run ended early', unread: 'Result can\'t be read', result: 'Not accepted', removed: 'Removed' };
  function loopBox(ctx, r, s, a, can) {
    var byId = ctx.peopleById || Object.create(null), who = function (id) { var x = id && Object.prototype.hasOwnProperty.call(byId, id) ? byId[id] : null; return x ? x.name : id || ''; };
    var V = PF.loop.view(r, s.id, { records: (ctx.data && ctx.data.scopes) || [], unread: (ctx.data && ctx.data.scopesUnread) || [], runs: (ctx.data && ctx.data.runs) || [], procOf: ctx.procOf, who: who });
    if (!V) return '';
    var RU = V.rollup, sid = esc(s.id), work = can && !V.ended && !r.paused, h = '<div class="loopbox childbox" style="display:block">';
    /* What its rows are called (noun:, or the kind's own), said the same way on every part of the box (PF.loop.count). */
    var N = V.noun, jira = V.kind === 'jira.issue', One = N.one.charAt(0).toUpperCase() + N.one.slice(1), an = /^[aeiou]/i.test(N.one) ? 'an ' : 'a ';
    var src = jira ? 'the Jira search' : 'the feed ' + (V.fields.source || '');
    h += '<p>' + I('nest') + ' <b>' + esc(RU.summary) + '</b></p>';
    if (V.approved && V.changes.length) h += '<div class="notice warn"><span><b>' + (V.ended ? 'Changed after this run ended' : 'Changed since this was approved') + ':</b> ' + V.changes.slice(0, 50).map(esc).join(' ') + (V.changes.length > 50 ? ' And ' + (V.changes.length - 50) + ' more.' : '') + '</span>' +
      (work && a && a.s === 'done' ? '<button class="btn" data-act="loop-unsettle" data-id="' + sid + '">Send the approval back for review</button>' : '') + '</div>';
    if (work && a && a.s === 'done' && a.loop && !V.changes.length) h += '<div class="row"><button class="btn" data-act="loop-unsettle" data-id="' + sid + '">Send the approval back for review</button> <span class="small">Say why in the Why box below.</span></div>';
    if (a && a.s === 'recheck' && V.review.length) h += '<div class="notice warn"><span><b>Approval needs review:</b> ' + V.review.slice(0, 50).map(esc).join(' ') + (V.review.length > 50 ? ' And ' + (V.review.length - 50) + ' more.' : '') + '</span></div>';
    var last = ctx.loopLast ? ctx.loopLast(r, s.id, V) : null;
    if (V.ledger.held.length) h += '<div class="notice warn"><span><b>Held:</b> a scope record of this loop can\'t be read yet, so nothing here can be approved until it can.' +
      (last ? ' Last readable view, from ' + esc(String(last.at).slice(0, 16).replace('T', ' ')) + ': <b>' + esc(last.summary) + '</b>. ' + last.items.slice(0, 50).map(function (i) { return esc((i.key || i.uid) + ' ' + (LOOP_STATUS[i.status] || i.status)); }).join(' · ') + (last.items.length > 50 ? ' · and ' + (last.items.length - 50) + ' more' : '') : '') + '</span></div>';
    /* Spreads (4.0 slice 3): one row each, what it covers, what joined since, and a chip per story that owes it. Adding,
       including and stopping one go through flightdeck spread and the skills; here they are shown as they are. */
    var SPC = ctx.spreadCoverage ? ctx.spreadCoverage(r) : null;
    ((SPC && SPC.spreads) || []).filter(function (C) { return C.loopStep === s.id; }).forEach(function (C) {
      var owed = C.items.filter(function (i) { return i.owed; });
      h += '<div class="sp-row"><p><b>' + esc(C.row) + '</b>' + (C.summary ? ' <span class="small">' + esc(C.summary) + '</span>' : '') + '</p><p class="small">' + esc(C.preview) + (C.stop ? '. Stopped: ' + esc(C.stop.reason || '') + '; ' + (C.stop.reason ? 'the ' : 'The ') + esc(PF.loop.count(owed.length, N)) + ' it was owed on stay owed' : '') + '.' + keepLine(ctx, r, 'spread', C.id) + '</p>';
      if (C.notices.length) h += '<div class="notice" role="status"><span>' + C.notices.slice(0, 10).map(esc).join(' ') + (C.notices.length > 10 ? ' And ' + (C.notices.length - 10) + ' more.' : '') + '</span></div>';
      if (owed.length) h += '<ul class="sp-chips small">' + owed.slice(0, 50).map(function (i) { return '<li class="sp-chip sp-' + esc(i.state) + '"' + (i.why ? ' title="' + esc(i.why) + '"' : '') + '>' + esc((i.key || i.uid) + (i.attempt > 1 ? ' (attempt ' + i.attempt + ')' : '')) + ' · ' + esc(i.words) + '</li>'; }).join('') + '</ul>' + (owed.length > 50 ? '<p class="small">and ' + (owed.length - 50) + ' more (flightdeck spread list shows all).</p>' : '');
      h += '</div>';
    });
    if (RU.blockers.length) h += '<ul class="small">' + RU.blockers.slice(0, 12).map(function (b) { return '<li>' + esc(b.text) + '</li>'; }).join('') + (RU.blockers.length > 12 ? '<li>and ' + (RU.blockers.length - 12) + ' more</li>' : '') + '</ul>';
    var mem = ctx.loopMem ? ctx.loopMem() : { all: {}, open: {}, preview: {}, reqs: {}, keepRow: null };
    var me = ctx.state && ctx.state.me, all = !!mem.all[s.id], open = !!mem.open[s.id];
    var keepRow = mem.keepRow, kept = keepRow && keepRow.run === r.process + '/' + r.id && keepRow.step === s.id ? keepRow.key : null;
    var rows = open ? RU.items.filter(function (i) { return (i.required && i.status !== 'cleared' && i.status !== 'exception') || (kept && i.key === kept); }) : RU.items, PAGE = 50;
    if (RU.items.length > 10) h += '<div class="row"><button class="mini" data-act="loop-open" data-id="' + sid + '" aria-pressed="' + open + '">' + (open ? 'Show every ' + esc(N.one) : 'Show only ' + esc(N.many) + ' still open') + '</button></div>';
    if (RU.items.length) {
      h += '<table class="loop-items"><thead><tr><th>' + esc(One) + '</th><th>Status</th><th>Result</th><th>Owner</th><th></th></tr></thead><tbody>';
      /* Which rows may start, by the one rule every start uses (PF.loop.launchable): a competing story is chosen first. */
      var startOk = Object.create(null); PF.loop.launchable(r, V, RU.items.map(function (i) { return i.key; }), ctx.procOf).start.forEach(function (k) { startOk[k.key] = k; });
      /* What is known about each item (4.0 slice 4: facts), by source, with completeness and freshness. A domain no tool has
         checked says so, never "none"; facts are shown, never acted on here (flightdeck fact sync files them). */
      var FV = ctx.factView ? ctx.factView(r) : null, fNow = ctx.factNow ? ctx.factNow() : Date.now();
      /* Contrary lines first, then any not to be trusted as they stand, then the rest, then what wasn't checked. Every
         contrary line shows at once, however many; past 12 of the rest, the count left out and Show all, so every line is
         reachable and a contrary one is never the part cut. */
      var fMem = (ctx.loopMem ? ctx.loopMem() : {}).facts || Object.create(null), FACT_PAGE = 12;
      var rank = function (f) { return f.contrary || f.state === 'held' || f.state === 'disputed' ? 0 : f.state === 'failed' || f.state === 'future' || f.state === 'stale' ? 1 : f.state === 'unknown' ? 3 : 2; };
      var factLines = function (i) {
        var L = FV && FV.count ? PF.facts.itemFacts(FV, s.id, i.uid, i.attempt || 1, fNow) : [];
        if (!L.length) return '';
        L = L.map(function (f, n) { return { f: f, n: n }; }).sort(function (a, b) { return rank(a.f) - rank(b.f) || a.n - b.n; }).map(function (x) { return x.f; });
        var nC = L.filter(function (f) { return rank(f) === 0; }).length;
        var all = !!fMem[s.id + '\n' + i.uid], cut = all ? L.length : nC + Math.min(L.length - nC, FACT_PAGE);
        return '<ul class="fact-lines small">' + L.slice(0, cut).map(function (f) { return '<li class="fact-' + esc(f.state) + (f.contrary ? ' fact-contrary' : '') + '">' + esc(f.words) + '</li>'; }).join('') + '</ul>' +
          (cut < L.length ? '<p class="small">' + (L.length - cut) + ' more <button class="mini" data-act="fact-more" data-id="' + sid + '" data-item="' + esc(i.uid) + '">Show all ' + L.length + ' facts</button></p>' : '');
      };
      rows.slice(0, all ? rows.length : PAGE).forEach(function (i) {
        var x = V.ledger.items.filter(function (y) { return y.uid === i.uid; })[0] || {}, k = esc(i.key || i.uid), acts = '';
        var data = ' data-id="' + sid + '" data-item="' + k + '"';
        if (i.run) acts += '<button class="mini" data-act="open-run" data-id="' + esc(V.fields.process + '/' + i.run) + '" data-loop="' + sid + '" data-item="' + k + '">Open run</button>';
        var mine = !!me && x.owner === me && !V.ended && !r.paused;
        var go = startOk[i.key];
        if ((work || mine) && go) acts += '<button class="mini' + (mine ? ' go' : '') + '" data-act="loop-start"' + data + '>' + (go.again ? 'Start a new attempt' : mine ? 'Start mine' : 'Start its run') + '</button>';
        if (work && i.required && me && x.owner !== me) acts += '<button class="mini" data-act="loop-owner"' + data + '>Make me the owner</button>';
        /* Every competing run is offered, up to the 50 a choice can record; past that it says so. */
        /* Two plans for one attempt made at once: choose which one stands (loop plan in the CLI). */
        if (work && i.planConflict) { var pp = 'loop-plan-' + PF.loop.rowId(s.id, i.key || i.uid).slice(9); acts += '<label class="small">Plan to keep <select id="' + esc(pp) + '">' + i.planConflict.options.map(function (o) { return '<option value="' + esc(o.record) + '">' + esc(o.record + ': ' + Object.keys(o.inputs).slice(0, 5).map(function (n) { return n + '=' + o.inputs[n]; }).join(', ')) + '</option>'; }).join('') + '</select></label><button class="mini" data-act="loop-plan"' + data + ' data-pick="' + esc(pp) + '">Keep this plan</button>'; }
        if (work && i.competing) { var pick = 'loop-pick-' + PF.loop.rowId(s.id, i.key || i.uid).slice(9); acts += '<label class="small">Run to count <select id="' + esc(pick) + '">' + i.candidates.slice(0, 50).map(function (cid) { return '<option value="' + esc(cid) + '">' + esc(cid) + '</option>'; }).join('') + '</select></label>' + (i.candidates.length > 50 ? '<span class="small">' + (i.candidates.length - 50) + ' more runs not listed (a choice compares at most 50).</span>' : '') + '<button class="mini" data-act="loop-choose"' + data + ' data-pick="' + esc(pick) + '">Count this run</button>'; }
        if (work && i.required) acts += '<button class="mini" data-act="loop-assign"' + data + '>Assign</button>';
        if (work && x.owner) acts += '<button class="mini" data-act="loop-unassign"' + data + '>Unassign</button>';
        if (work && i.state === 'proposed') acts += '<button class="mini" data-act="loop-accept"' + data + '>Remove</button><button class="mini" data-act="loop-keep"' + data + '>Keep</button>';
        else if (work && i.required) acts += '<button class="mini" data-act="loop-exclude"' + data + '>Remove</button>';
        if (work && i.state === 'removed') acts += '<button class="mini" data-act="loop-restore"' + data + '>Restore</button>';
        if (work && i.required && !i.exception && i.status !== 'cleared') acts += '<button class="mini" data-act="loop-exception"' + data + '>Approve without a run</button>';
        if (work && (i.exception || i.excReview)) acts += '<button class="mini" data-act="loop-withdraw"' + data + '>Withdraw approval</button>';
        h += '<tr id="' + esc(PF.loop.rowId(s.id, i.key || i.uid)) + '" tabindex="-1"><td><b>' + k + '</b> ' + (x.link && PF.loop.httpLink(x.link) ? '<a href="' + esc(x.link) + '" target="_blank" rel="noopener noreferrer">' + esc(i.title || x.link) + '</a>' : esc(i.title || '')) + (i.state === 'proposed' ? ' <span class="small">(removal proposed)</span>' : '') + '</td><td>' + esc(LOOP_STATUS[i.status] || i.status) +
          (i.exception ? ' <span class="small">' + esc(i.exception.reason || '') + ' · ' + esc(who(i.exception.approver)) + (i.exception.onBehalf ? ', recorded on their behalf' : '') + '</span>' : '') +
          (i.mismatch ? ' <span class="small">' + (i.state === 'removed' ? 'Removed here, but ' + esc(src) + (jira ? ' still finds it' : ' still lists it') : 'Kept here, but ' + esc(src) + (jira ? ' no longer finds it' : ' no longer lists it')) + '</span>' : '') +
          (x.removed && x.removed.by && x.removed.by.tool ? ' <span class="small">Removed by ' + esc(x.removed.by.tool) + '</span>' : '') + factLines(i) + '</td><td>' + esc(i.result || '') + '</td><td>' + esc(i.owner ? who(i.owner) : i.ownerWhy ? 'Unassigned: ' + i.ownerWhy : i.recorder ? who(i.recorder) : '') + '</td><td>' + acts + '</td></tr>';
      });
      h += '</tbody></table>';
      if (!all && rows.length > PAGE) h += '<button class="mini" data-act="loop-more" data-id="' + sid + '">Show all ' + esc(PF.loop.count(rows.length, N)) + '</button>';
    } else h += '<p class="small">No ' + esc(N.many) + ' in scope yet.</p>';
    /* Requests to the recorder, the latest 10: waiting, applied or refused, with why. */
    /* Every request still to settle (waiting, held, recorded both ways) is always listed, whatever came after it; of those
       applied or refused, the latest 10, and Show them for the rest. */
    var pend = PF.loop.actionsOf(V), unsettled = function (q) { return q.status === 'pending' || q.status === 'held' || q.status === 'review'; };
    var settled = pend.filter(function (q) { return !unsettled(q); }), cut = mem.reqs && mem.reqs[s.id] ? 0 : Math.max(0, settled.length - 10), hidden = settled.slice(0, cut);
    var shown = pend.filter(function (q) { return hidden.indexOf(q) < 0; });
    if (pend.length) h += '<ul class="small">' + (cut ? '<li>' + cut + ' earlier requests applied or refused <button class="mini" data-act="loop-requests-more" data-id="' + sid + '">Show them</button></li>' : '') + shown.map(function (q) { return '<li>' + esc(who(q.as)) + ' asked to ' + esc(q.ops[0] === 'start' ? (q.all ? 'start all: ' : 'start ') + q.items.slice(0, 20).join(', ') : q.ops[0]) + ' · ' + (q.status === 'pending' ? 'waiting for the person checking off steps' : esc(q.status === 'review' ? 'recorded both applied and refused' : q.status) + (q.why ? ': ' + esc(q.why) : '')) +
      /* Resolved by what it left behind (PF.loop.resolveWhy), never by doing it again; loop resolve in the CLI asks the same. */
      (q.status === 'review' && work && ctx.recording && ctx.recording(r) ? ' <button class="mini" data-act="loop-resolve" data-id="' + sid + '" data-request="' + esc(q.id) + '" data-outcome="applied">Resolve: it was applied</button><button class="mini" data-act="loop-resolve" data-id="' + sid + '" data-request="' + esc(q.id) + '" data-outcome="refused">Resolve: it was refused</button>' : '') + '</li>'; }).join('') + '</ul>';
    if (work) {
      var S = PF.loop.launchable(r, V, null, ctx.procOf);
      if (mem.preview[s.id]) h += '<div class="notice"><span><b>Start ' + S.start.length + (S.start.length === 1 ? ' run' : ' runs') + ':</b> ' + (S.start.length ? S.start.slice(0, 50).map(function (k) { return esc(k.key); }).join(', ') : 'none') +
        (S.skip.length ? '. Skipped: ' + S.skip.slice(0, 50).map(function (k) { return esc(k.key) + ' (' + esc(k.why) + ')'; }).join(', ') : '') + '</span>' +
        (S.start.length ? '<button class="btn go" data-act="loop-start-all-confirm" data-id="' + sid + '">Start ' + S.start.length + '</button>' : '') + '<button class="btn" data-act="loop-start-all-cancel" data-id="' + sid + '">Cancel</button></div>';
      else if (S.start.length) h += '<button class="btn" data-act="loop-start-all" data-id="' + sid + '">Start all, with me checking them off…</button>';
    }
    if (work) h += '<div class="row"><label class="small" for="loop-add-' + sid + '">Add ' + esc(N.many) + '</label> <input id="loop-add-' + sid + '" placeholder="' + (jira ? 'ABC-101, ABC-102' : 'staging, prod') + '"> <button class="btn" data-act="loop-add" data-id="' + sid + '">Add</button></div>' +
      /* One item added by hand may bring a title and a link (items: item); a Jira story brings its own. */
      (jira ? '' : '<div class="row"><label class="small" for="loop-add-title-' + sid + '">Title (adding one)</label> <input id="loop-add-title-' + sid + '" maxlength="200"> <label class="small" for="loop-add-link-' + sid + '">Link (http or https)</label> <input id="loop-add-link-' + sid + '" maxlength="2048"></div>') +
      '<div class="row"><label class="small" for="loop-why-' + sid + '">Why (for removing or approving without a run)</label> <input id="loop-why-' + sid + '"></div>' +
      '<div class="row"><label class="small" for="loop-who-' + sid + '">Owner to assign (Assign on ' + an + esc(N.one) + ')</label> <select id="loop-who-' + sid + '">' + (ctx.peopleSorted ? ctx.peopleSorted() : []).filter(function (p) { return p && p.id && !p.inactive; }).map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name || p.id) + '</option>'; }).join('') + '</select></div>';
    if (work && a && a.s !== 'done' && RU.ok) h += '<button class="btn go" data-act="loop-approve" data-id="' + sid + '">Approve: ' + esc(RU.summary) + '</button>';
    return h + '</div>';
  }

  /* A phase's note and screenshots (2.0) at the top of the phase, folded with its steps once it's done. Thumbnails load
     when they scroll into view, as a step's do. */
  function shotsHtml(ctx, act, id, list) {
    return list.length ? '<div class="thumbs shots">' + list.map(function (sh, k) { return '<figure class="shot"><button class="thumb" data-act="' + act + '" data-id="' + esc(id) + '" data-i="' + k + '" aria-label="Expand: ' + esc(sh.caption) + '" title="' + esc(sh.caption) + '">' + ctx.img(sh.src, sh.caption) + '</button><figcaption class="small">' + esc(sh.caption) + '</figcaption></figure>'; }).join('') + '</div>' : '';
  }
  function phaseNote(ctx, p) {
    var shots = p.shots || [];
    if (!p.note && !shots.length) return '';
    return '<div class="ph-note">' + (p.note ? '<div class="note">' + U.mdBlock(p.note) + '</div>' + (ctx.practice ? '' : noteCorr(ctx, 'phase', p.id, p.note)) : '') + shotsHtml(ctx, 'zoom-phase', p.id, shots) + '</div>';
  }
  /* Suggest a change to a phase's note or a gate's (2.0): a correction the team decides on, like a step's. */
  function noteCorr(ctx, kind, id, note) {
    var s = ctx.state, r = ctx.run && ctx.run(); if (!s.me || !r) return '';
    /* Each phase's and gate's composer is its own draft, kept for this folder and run until Save or Cancel. */
    var f = (s.noteCorrs || {})[ctx.fsKey + '\n' + runKey(r) + '|nc:' + kind + ':' + id] || null, act = ' data-kind="' + kind + '" data-id="' + esc(id) + '"';
    if (!f) return '<div class="row"><button class="mini" data-act="nc-open"' + act + '>' + I('edit') + 'Suggest a change to this note</button></div>';
    var sfx = '-' + kind + '-' + id, eid = 'ferr-nc' + sfx, err = s.fieldErr && s.fieldErr.id === 'nc' + sfx ? s.fieldErr : null, bad = function (k) { return err && err.field === k ? ' aria-invalid="true" aria-describedby="' + esc(eid) + '"' : ''; };
    var fe = function (k) { return err && err.field === k ? '<p class="ferr" id="' + esc(eid) + '" role="alert">' + esc(err.msg) + '</p>' : ''; };
    /* While it saves, what's typed is what's being saved: nothing typed then could be lost when the composer closes. */
    var ro = f.sending ? ' readonly aria-readonly="true"' : '';
    return '<div class="corr-form nc-form" role="group" aria-label="Suggest a change to the ' + kind + '\'s note" data-draft-kept>' +
      '<label class="small" for="nc-to' + esc(sfx) + '">What the note should say</label><textarea id="nc-to' + esc(sfx) + '" rows="3" maxlength="2000"' + ro + bad('to') + '>' + esc(f.to) + '</textarea>' + fe('to') +
      '<label class="small" for="nc-why' + esc(sfx) + '">Why (optional)</label><textarea id="nc-why' + esc(sfx) + '" rows="2" maxlength="2000"' + ro + bad('why') + '>' + esc(f.why || '') + '</textarea>' + fe('why') +
      '<p class="small">The team decides on it like any correction. Copies older than Flightdeck 2.0 show it as a described problem.</p>' +
      '<div class="row"><button class="btn" data-act="nc-save"' + act + (f.sending ? ' disabled' : '') + '>Save correction</button><button class="mini" data-act="nc-cancel"' + act + '>Cancel</button></div></div>';
  }

  /* The approval a gate recorded, as one sentence: who, when, and the exact details it was for. */
  function gateReceipt(ctx, rec2, st) {
    if (!rec2 || !rec2.by) return '';
    return esc(GATE_WORD[st] || st) + (st === 'review' ? ' (was ' + esc((rec2.s === 'review' ? rec2.was : rec2.s) || 'passed') + ')' : '') + ' by ' + esc(nameOf(ctx, rec2.by)) + ' at ' + U.hm(rec2.at) +
      (rec2.approved && Object.keys(rec2.approved).length ? ' for ' + esc(K.capJoin(Object.keys(rec2.approved), function (k) { return k + ' ' + (rec2.approved[k] || '(not set)'); }, ' · ', 'gate-approved')) : '') + (rec2.reason ? ': ' + esc(rec2.reason) : '');
  }
  function gateBlock(ctx, r, map, pi, rec, sched) {
    var g = map.phases[pi].gate, st = R.gateStatus(r, map, pi), rec2 = r.gates[g.id], s = ctx.state, P = prOf(ctx), owner = !P && g.owner && r.roles[g.owner], info = R.phaseInfo(r, map, pi);
    var approves = g.approves ? R.fill(g.approves, r.details, map.meta.context) : '';
    var h = '<div class="gate" data-scope="gate:' + esc(g.id) + '" data-s="' + st + '" id="gate-' + esc(g.id) + '"><div class="stack"><h2 class="rw-ins-h gate-title" id="ins-h" tabindex="-1">' + (g.implicit ? esc(g.title) + (R.solo(r) ? '' : ' together') : 'Gate: ' + esc(g.title)) + '</h2>' +
      (st === 'passed' && s.justPassed === g.id ? '<span class="called-stamp">Passed</span>' : '<span class="pill ' + st + '">' + GATE_WORD[st] + '</span>');
    if (approves) h += '<div class="q">Approves ' + U.mdInline(approves) + '</div>';
    /* A detail the approval names that's still blank is said, with a box to set it. It never holds the gate. */
    var blank = !P && rec && r.state === 'running' && !r.paused && st !== 'passed' && st !== 'waived' && st !== 'skipped' && g.approves ?
      R.unsetDetails(r, map, { binds: (g.approves.match(/\^[\w-]+/g) || []).map(function (x) { return x.slice(1); }).filter(function (x, i, all) { return all.indexOf(x) === i; }) }) : [];
    if (blank.length) h += '<div class="notice warn rw-missing"><span id="rw-gate-missing">' + esc(K.capJoin(blank)) + (blank.length === 1 ? ' is' : ' are') + ' not set, so this approval would not name ' + (blank.length === 1 ? 'it' : 'them') + '.</span>' +
      blank.map(function (field) { return setBox(r, map, field, false); }).join('') + '</div>';
    if (owner) h += '<div class="small">Owner: ' + esc(nameOf(ctx, owner)) + '</div>';
    if (sched) h += '<div class="badges">' + schedBadge(sched) + '</div>';
    if (P) h += V.prGateNote(P, g.id, pi) + (P.canEdit(g.id) ? '<div class="row"><button class="mini" data-act="pr-edit" data-id="' + esc(g.id) + '">' + I('edit') + 'Edit gate</button></div>' : '');
    else if (rec2 && rec2.by && (st === 'passed' || st === 'waived' || st === 'failed' || st === 'review')) h += '<div class="small g-rec">' + gateReceipt(ctx, rec2, st) + '</div>';
    /* The gate's note, for every version (every copy since 1.10 publishes it), and its screenshots (2.0), above Pass the gate. */
    if (g.note) h += '<div class="note g-note">' + U.mdBlock(g.note) + '</div>' + (g.implicit || P ? '' : noteCorr(ctx, 'gate', g.id, g.note));
    h += shotsHtml(ctx, 'zoom-gate', g.id, g.shots || []);
    h += '</div><div class="row">';
    if (rec && r.state === 'running' && !r.paused && !(P && P.paused)) {
      if (s.pick && s.pick.id === g.id && s.pick.kind === 'pass') h += '<span class="q"><b>' + (approves ? 'Approve ' + U.mdInline(approves) + '?' : 'Pass "' + esc(g.title) + '"?') + '</b></span><button class="btn go" data-act="pass" data-id="' + pi + '">Yes, pass it</button><button class="mini" data-act="unpick">Cancel</button>';
      else if (s.pick && s.pick.id === g.id && (s.pick.kind === 'waive' || s.pick.kind === 'fail')) h += '<label class="sr" for="pick-input">' + (s.pick.kind === 'waive' ? 'Why waive it?' : 'What failed?') + '</label><input id="pick-input" class="rw-in" placeholder="' + (s.pick.kind === 'waive' ? 'Why waive it?' : 'What failed?') + '" maxlength="200" data-enter="' + s.pick.kind + '" data-id="' + pi + '"' + (P ? ' value="' + esc(P.waiveText(g.id)) + '"' + (P.gateErr && P.gateErr.pi === pi ? ' aria-invalid="true" aria-describedby="pr-why-e-' + pi + '"' : '') : '') + '><button class="btn ' + (s.pick.kind === 'fail' ? 'stop' : '') + '" data-act="' + s.pick.kind + '" data-id="' + pi + '">' + (s.pick.kind === 'waive' ? 'Waive' : 'Fail') + '</button><button class="mini" data-act="unpick">Cancel</button>';
      else {
        /* A solo run's plain "confirm" between phases is one click; a named gate always asks for a deliberate second click. */
        if (R.canPass(r, map, pi) && g.implicit && R.solo(r) && st !== 'review') h += '<button class="btn go" data-act="pass" data-id="' + pi + '">Confirm and continue</button>';
        else if (R.canPass(r, map, pi)) h += '<button class="btn go" data-act="pick" data-kind="pass" data-id="' + esc(g.id) + '">' + (st === 'review' ? 'Review and pass again' : 'Pass the gate') + '</button>';
        else if (st === 'open' || (st === 'review' && (info.left || info.blocked.length))) {
          /* Why it can't pass yet, said next to the button. */
          var why = (info.left ? info.left + ' unanswered step' + (info.left === 1 ? '' : 's') : '') + (info.blocked.length ? (info.left ? ', ' : '') + info.blocked.length + ' blocked' : '');
          /* Living runs (4.0): an open or disputed to-do, or a to-do record that can't be read, says so here. */
          var held = P ? null : R.phaseHeld(r, map, pi);
          if (held) why += (why ? '; ' : '') + held[0] + (held.length > 1 ? ' (and ' + (held.length - 1) + ' more)' : '');
          h += '<button class="btn" disabled aria-describedby="gwhy-' + esc(g.id) + '">' + (g.implicit ? 'Confirm' : 'Pass the gate') + '</button><span class="small" id="gwhy-' + esc(g.id) + '">' + esc(why) + '</span>';
        }
        var other = '';
        if (R.canWaive(r, map, pi) && st !== 'ready') other += '<button class="mini" data-act="pick" data-kind="waive" data-id="' + esc(g.id) + '">Waive it, with a reason</button>';
        if (!P && st !== 'locked' && st !== 'failed' && st !== 'passed' && st !== 'waived' && st !== 'skipped') other += '<button class="mini" data-act="pick" data-kind="fail" data-id="' + esc(g.id) + '">It failed</button>';
        h += elseMenu(ctx, other);
        if (st === 'passed' || st === 'waived' || st === 'failed' || st === 'review') h += '<button class="mini" data-act="reopen" data-id="' + pi + '">' + (P ? 'Reopen this phase' : 'Reopen') + '</button>';
      }
    }
    return h + '</div></div>';
  }
  /* A gate in the checklist: one line that says how it stands and opens it in the main part. */
  function gateLine(ctx, r, map, pi, sched, here, next) {
    var g = map.phases[pi].gate, st = R.gateStatus(r, map, pi), rec2 = r.gates[g.id], owner = !prOf(ctx) && g.owner && r.roles[g.owner];
    var side = st === 'open' && owner ? nameOf(ctx, owner) + ' decides' : rec2 && rec2.by && !prOf(ctx) && /^(passed|waived|failed)$/.test(st) ? GATE_WORD[st] + ' by ' + nameOf(ctx, rec2.by) + ' at ' + U.hm(rec2.at) : GATE_WORD[st];
    return '<button type="button" class="rw-gl g-' + st + (next ? ' next' : '') + '" id="gl-' + esc(g.id) + '" data-act="goto" data-id="gate-' + esc(g.id) + '" aria-pressed="' + !!here + '" title="' + esc(g.title) + '"><span class="rw-dia" aria-hidden="true"></span><span class="n">' + (g.implicit ? '' : 'Gate: ') + esc(g.title) + '</span>' + (sched ? '<span class="badges">' + schedBadge(sched) + '</span>' : '') + '<span class="e">' + esc(side) + '</span></button>';
  }

  /* ---------- who records, what's saved ---------- */
  /* For a window that isn't recording: who is, and how to pick up or take over. */
  function ownership(ctx, r) {
    var s = ctx.state, me = s.me, rp = r.recorder.person;
    var risk = 'If the other window has changes OneDrive hasn\'t delivered yet, they\'ll show up as a conflict copy to review.';
    if (!r.recorder.session && R.waitingForHandoff(r)) return { text: '<b>' + esc(nameOf(ctx, r.recorder.handoff.from)) + ' handed this run to ' + (rp === me ? 'you' : esc(nameOf(ctx, rp))) + '.</b> Their last change hasn\'t reached this computer yet, so it can\'t be picked up here until OneDrive syncs it.', ctl: '' };
    if (rp === me && !r.recorder.session) return { text: '<b>This run is waiting for you.</b> Pick it up to check off steps here.', ctl: '<button class="btn go" data-act="pickup">Pick up this run</button>' };
    /* One sentence, and what taking it here does, and risks, on request (4.6). */
    if (rp === me) return { text: '<b>You\'re checking off steps in another window.</b> <details class="rw-elsewhere" data-disc="rw-elsewhere"' + ((s.disc || {})['rw-elsewhere'] ? ' open' : '') + '><summary>Check off here instead?</summary> This window is following. Choose Check off steps here to use this one; the other becomes view-only. ' + risk + '</details>', ctl: '<button class="btn go" data-act="takeover">Check off steps here</button>' };
    /* Someone else's run (4.4): said in the step's own card, with the two ways on, whether or not that person has it open. */
    return { text: '', ctl: '', box: otherBox(ctx, r) };
  }
  /* A first name when nobody else on the team shares it, else the whole name. */
  function shortName(ctx, id) {
    var full = String(nameOf(ctx, id)), first = full.split(' ')[0];
    return first && !(ctx.data.people || []).some(function (p) { return p.id !== id && String(p.name || '').split(' ')[0] === first; }) ? first : full;
  }
  function otherBox(ctx, r) {
    var s = ctx.state, rp = r.recorder.person, name = shortName(ctx, rp);
    if (!s.me || !rp) return '';
    var ask = s.pick && s.pick.kind === 'takeover';
    return '<section class="rw-other" aria-label="Who is checking off steps"><p>' + (r.recorder.session ? '<b>' + esc(nameOf(ctx, rp)) + ' is the one checking off steps on this run.</b>' : 'Waiting for <b>' + esc(nameOf(ctx, rp)) + '</b> to pick up this run.') + '</p>' +
      (ask ? '<p>Take over only if ' + esc(name) + ' can\'t continue. If ' + esc(name) + ' has changes OneDrive hasn\'t delivered yet, they\'ll show up as a conflict copy to review.</p><div class="row"><button type="button" class="btn stop" data-act="takeover">Yes, take over</button><button type="button" class="btn" data-act="unpick">Cancel</button></div>'
        : '<p>You can read along and add notes. Take over only if ' + esc(name) + ' can\'t continue.</p><div class="row"><button type="button" class="btn" data-act="pick" data-kind="takeover" data-id="recorder">Take over from ' + esc(name) + '</button><button type="button" class="btn" data-act="me" data-id="other" aria-haspopup="dialog">I\'m not ' + esc(shortName(ctx, s.me)) + '</button></div>') + '</section>';
  }
  /* Who records (4.3): while this window records and all is well, only who you are and its menu (Pause, Hand off), under the
     run's name. Otherwise a row under the header says what's going on: nobody chosen, paused, someone else records, a save
     that failed, other versions. A filled control here would be a second primary: Receipt, Pick up this run, Check off steps here and
     Resume are runPrimary's. Returns { menu, row }. */
  function strip(ctx, r) {
    var s = ctx.state, rec = ctx.recording(r), solo = R.solo(r), kind = 'follow', text = '', ctl = '', menu = '';
    if (r._unrunnable) { kind = 'ro'; text = '<b>Read-only in this copy.</b> ' + esc(r._unrunnable) + ' This copy shows the parts it understands, and can\'t check off its steps or save over it.' + (r.ended ? ' <b>Ended: ' + esc(K.outcomeWord(r.ended.outcome)) + '</b>' + (r.ended.byName || r.ended.by ? ' by ' + esc(r.ended.byName || nameOf(ctx, r.ended.by)) : '') + '.' : ''); }
    else if (r.ended) { kind = 'ended'; text = '<b>Ended: ' + esc(R.outcomeText(r, K.outcomeWord)) + '</b>' + (r.ended.byName || r.ended.by ? ' by ' + esc(r.ended.byName || nameOf(ctx, r.ended.by)) : '') + (r.ended.at ? ' at ' + U.hm(r.ended.at) : '') + '.';
      /* Module results (3.0): an ended run is never settled again; it says when a run one of its steps counted changed since. */
      var kids = Object.keys(r.steps || {}).map(function (k) { var c = r.steps[k] && r.steps[k].child; return c ? ctx.findRun(c.process + '/' + c.id) : null; }).filter(Boolean);
      var moved = kids.length ? R.resultMarks([r].concat(kids)) : [];
      if (moved.length) text += ' <b>' + esc(R.RESULT_CHANGED) + '</b> (' + esc(K.capJoin(moved, function (m) { return '"' + m.step + '"'; })) + '); this run stays as it ended.';
    }
    else if (!s.me) {
      kind = 'who'; text = '<b>Which one is you?</b> Choose your name to check off steps or add notes. It goes on everything you do here.';
      var people = PF.people.sorted(ctx).filter(function (p) { return !p.inactive; });
      var nmMe = PF.people.labeler(people);
      ctl = people.length ? '<label class="sr" for="me-run">You are</label><select id="me-run"><option value="">Choose…</option>' + people.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(nmMe(p)) + '</option>'; }).join('') + '</select>' : '<label class="sr" for="me-run">Your name</label><input id="me-run" class="rw-in" placeholder="Your name" maxlength="40">';
    } else if (r.paused) {
      kind = 'paused';
      text = I('pause') + ' <b>Paused</b> by ' + esc(nameOf(ctx, r.paused.by)) + ' at ' + U.hm(r.paused.at) + ': ' + esc(r.paused.reason) + '. Steps, gates and timers wait until it\'s resumed; deadlines from other tools keep counting.';
      if (!rec) { var o = ownership(ctx, r); text += ' ' + o.text; ctl = o.ctl; }
    } else if (rec) {
      kind = 'rec';
      var pause = s.pick && s.pick.kind === 'pause' ? '<span class="row rw-ask" data-scope="pause"><label class="sr" for="pick-input">Why pause?</label><input id="pick-input" class="rw-in" placeholder="Why pause? (what are we waiting for)" maxlength="120" data-enter="pause" data-id="run"><button class="mini" data-act="pause">Pause</button><button class="mini" data-act="unpick">Cancel</button></span>'
        : '<button class="mini" data-act="pick" data-kind="pause" data-id="run">' + I('pause') + 'Pause</button>';
      var people2 = PF.people.sorted(ctx).filter(function (p) { return !p.inactive && p.id !== s.me; });
      var nmTo = PF.people.labeler(people2);
      var hand = s.pick && s.pick.kind === 'handoff' ? '<span class="row rw-ask"><label class="sr" for="handoff-to">Hand this run to</label><select id="handoff-to">' + people2.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(nmTo(p)) + '</option>'; }).join('') + '</select><button class="mini" data-act="handoff">Hand off</button><button class="mini" data-act="unpick">Cancel</button></span>'
        : '<button class="mini" data-act="pick" data-kind="handoff" data-id="recorder">' + I('swap') + (solo ? 'Hand to someone' : 'Hand off') + '</button>';
      if (/^(pause|handoff)$/.test((s.pick || {}).kind)) ctl = s.pick.kind === 'pause' ? pause : hand;
      else menu = '<details class="rw-menu rw-as" data-disc="rw-as"' + ((s.disc || {})['rw-as'] ? ' open' : '') + '><summary><span class="as-w">You\'re checking off steps as </span><span class="as-n">You: </span><b>' + esc(nameOf(ctx, s.me)) + '</b></summary><div class="rw-menu-list">' + pause + hand + '</div></details>';
    } else { var w = ownership(ctx, r); text = w.text; ctl = w.ctl; kind = /data-act="pickup"/.test(w.ctl) ? 'ready' : 'follow'; }
    /* The filled ownership controls (Pick up this run, Check off steps here) are the primary slot's, not the tool row's. */
    if (/class="btn go"/.test(ctl)) ctl = '';
    var me = s.me ? '<span class="me-id">' + (rec ? 'You\'re checking off steps as' : 'You:') + ' <b>' + esc(nameOf(ctx, s.me)) + '</b></span>' + (rec || r.ended || r._unrunnable ? '' : '<button type="button" class="linkish" data-act="me" data-id="strip" aria-haspopup="dialog">Change</button>') : '';
    /* The save side: Saving…, a failed save with its way out, or when this window saved and checked the folder. */
    var save;
    if (s.unsaved[r.id]) save = '<span class="rw-unsaved"><b>Your last change isn\'t saved.</b></span><button class="mini" data-act="retry-save">Try again</button><button class="mini" data-act="discard-unsaved">Discard my change</button>';
    else save = ((s.pendingSaves || {})[r.id] ? '<span class="rw-saving">Saving…</span>' : '') + '<span id="fresh" data-k="strip">' + freshness(ctx, r, true) + '</span>';
    var copies = (r._conflicts || []).length + (ctx.localCopy(r) ? 1 : 0);
    if (copies) save += '<button class="mini rw-copies" data-act="goto" data-id="rec-t">' + copies + ' other version' + (copies === 1 ? '' : 's') + ' · Compare copies</button>';
    var who = me + (text ? '<span class="rw-say">' + text + '</span>' : '') + (ctl ? '<span class="row rw-ctl">' + ctl + '</span>' : '');
    /* Recording and saved: nothing to say but who. */
    if (kind === 'rec' && !ctl && !s.unsaved[r.id] && !copies) return { menu: menu + ((s.pendingSaves || {})[r.id] ? '<span class="rw-saving">Saving…</span>' : ''), row: '', fresh: false };
    return { menu: '', row: V.toolRow(['<div class="rw-who">' + who + '</div>'], '<div class="rw-save">' + save + '</div>', { cls: 'rw-strip', k: kind, label: 'You and what\'s saved' }), fresh: !s.unsaved[r.id] };
  }
  /* The run's primary slot (2.16, docs/design.md section 34, amendment A). Exclusions first (E1 read-only in this copy, ended
     or not; E2 nobody chosen on an open run), then the first row that applies: A1 ended, Receipt; A2 the recorder and the run
     complete, paused or not, Finish the run (Resume beside it when paused); A3 the recorder, paused and not complete, Resume;
     A4 the recorder otherwise, nothing (End this run is in More, 4.3); A5 Pick up recording or Record here as ownership()
     offers them; A6 nothing. Complete is R.allGatesOk, never the headline, which says paused first. { primary, also }. */
  function runPrimary(ctx, r, map, inCard) {
    var s = ctx.state, rec = ctx.recording(r), none = { primary: '', also: '' };
    var fin = function () { return '<button type="button" class="btn rw-finish go" data-act="finish">Finish the run</button>'; };
    var resume = function (go) { return '<button type="button" class="btn' + (go ? ' go' : '') + '" data-act="resume">Resume</button>'; };
    if (r._unrunnable) return none;
    if (r.ended) return { primary: '<button type="button" class="btn go" data-act="receipt">' + I('receipt') + 'Receipt</button>', also: '' };
    if (!s.me) return none;
    /* The step card already offers Finish when nothing is chosen: once on a screen is enough. */
    if (rec && R.allGatesOk(r, map)) return { primary: inCard ? '' : fin(), also: r.paused ? resume(false) : '' };
    if (rec && r.paused) return { primary: resume(true), also: '' };
    if (rec) return none;
    var o = ownership(ctx, r), m = /<button class="btn go" data-act="(pickup|takeover)">[^<]*<\/button>/.exec(o.ctl);
    return m ? { primary: m[0], also: '' } : none;
  }
  V.runPrimary = runPrimary;
  /* After a step is brought into view in the run list: the first card that Next up cuts (top above its bottom edge, under, and
     bottom below it) is shown whole at the scroll-padding edge, or else tucked away under Next up, whichever keeps the step
     (at) in view; otherwise nothing moves. Returns how far to scroll the list. v: { under, edge, bottom }; cards and at are
     viewport rects. */
  function clearEdge(v, cards, at) {
    var c = (cards || []).filter(function (x) { return x.top < v.under && x.bottom > v.under; })[0];
    if (!c || !at) return 0;
    var up = c.top - v.edge, down = c.bottom - v.under;
    if (at.bottom - up <= v.bottom) return up;
    if (at.top - down >= v.edge) return down;
    return 0;
  }
  V.clearEdge = clearEdge;
  /* Conflict copies and copies kept in this browser, side by side with what's current, with a way to keep or delete each. */
  function recovery(ctx, r, rec) {
    var s = ctx.state, copies = r._conflicts || [], local = ctx.localCopy(r);
    if (!copies.length && !local) return '';
    var h = '<section class="notice bad recovery" aria-labelledby="rec-t"><div class="stack" style="gap:8px;width:100%"><h3 id="rec-t" tabindex="-1" style="margin:0">' + (copies.length + (local ? 1 : 0)) + ' other version' + (copies.length + (local ? 1 : 0) === 1 ? '' : 's') + ' of this run</h3>' +
      '<span class="small">Two computers saved at once, or a save couldn\'t be written. Compare, keep the right one, and delete the rest. Nothing is merged automatically. <button type="button" class="linkish" data-act="recovery" data-id="a-run-has-conflict-copies">What to do</button></span>';
    /* 20 at a time, in name order (2.11); the copy being compared or confirmed for deletion stays drawn. */
    var cmp = s.copyView && s.copyView.key === runKey(r) ? s.copyView.name : null, del = s.pick && s.pick.kind === 'delete-copy' ? s.pick.id : null;
    h += K.list(s, 'copies', copies, { page: 20, keyOf: function (n) { return n; }, keep: [cmp, del], keptLabel: 'The copy you\'re working on', focusOf: function (k) { return K.byId('copy-' + k); }, draw: function (shown) { var o = ''; shown.forEach(function (name) { o += copyRow(name); }); return o; } });
    function copyRow(name) {
      var open = s.copyView && s.copyView.name === name && s.copyView.key === runKey(r), h = '';
      h += '<div class="copyrow"><code id="copy-' + esc(name) + '" tabindex="-1">' + esc(name) + '</code><span class="row"><button class="mini" data-act="compare-copy" data-id="' + esc(name) + '">' + (open ? 'Compared' : 'Compare') + '</button>' +
        (rec ? '<button class="mini" data-act="use-copy" data-id="' + esc(name) + '">Keep this one</button>' : '') +
        (s.pick && s.pick.kind === 'delete-copy' && s.pick.id === name ? '<button class="btn stop" data-act="delete-copy" data-id="' + esc(name) + '">Yes, delete it</button><button class="mini" data-act="unpick">Cancel</button>' : '<button class="mini" data-act="delete-copy" data-id="' + esc(name) + '">Delete</button>') + '</span></div>';
      if (open) h += s.copyView.lines ? '<ul class="small difflist">' + s.copyView.lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' : '<p class="small">That copy can\'t be read.</p>';
      return h;
    }
    if (local) h += '<div class="copyrow"><span>A copy kept in this browser (' + esc(U.when(local.savedAt || local.created)) + ')</span><span class="row">' + (rec ? '<button class="mini" data-act="restore-local">Restore it</button>' : '') + '<button class="mini" data-act="discard-local">Discard</button></span></div>';
    if (!rec && copies.length) h += '<span class="small">' + (r.ended ? 'Only whoever checked off its steps or ended it can keep a copy' : 'Only the person checking off steps can keep a copy') + '; anyone can compare.</span>';
    return h + '</div></section>';
  }

  /* A run detail's kind on a run/3 (typed-details), or null for text. */
  function detailDef(r, map, f) { return r.format === R.FORMAT3 ? R.typedDef(r, map, 'details.' + f) : null; }
  /* Values converted from older text when the run started (2.0 typed details): only on a run that has any, folded, with
     archived ones from the run's history once they're loaded. */
  function migrationsList(ctx, r, map) {
    var arch = (ctx.state.archive[runKey(r)] || []).filter(function (y) { return y.kind === 'migration'; }), list = arch.concat(Array.isArray(r.migrations) ? r.migrations : []);
    if (!list.length) return '';
    var SRC = { plan: 'the plan', 'switch': 'the plan', carry: 'the parent run', request: 'the request', report: 'a report' };
    return '<details class="small"><summary>Converted values (' + list.length + ')</summary><ul>' + list.map(function (m) {
      var def = R.typedDef(r, map, String(m.path)), name = String(m.path).replace(/^details\./, '').replace(/^steps\.([^.]+)\.values\./, '$1 ');
      var to = m.resolved ? 'filled in as ' + K.valueText(def, m.resolved.value) + ' by ' + nameOf(ctx, m.resolved.by) : m.result != null ? 'became ' + K.valueText(def, m.result) : R.isOpenMigration(m) ? 'waiting for someone to fill it in' : '';
      return '<li><b>' + esc(name) + '</b>: "' + esc(String(m.from)) + '" from ' + esc(SRC[m.source] || String(m.source)) + (to ? ', ' + esc(to) : '') + '</li>';
    }).join('') + '</ul></details>';
  }
  /* Details: every run detail and role, editable by the recorder as before, and where this run sits. A typed value that isn't
     right, or one still waiting since the run started, says so beside it. */
  V.detailImpact = function (r, map, info) {
    var values = M.valuesOf(r);
    var words = function (howMany, one, many, names) {
      return howMany ? '<p>' + howMany + ' ' + (howMany === 1 ? one : many) + '.</p><p>' +
        names.slice(0, 6).map(esc).join(' · ') + (howMany > 6 ? ' · and ' + (howMany - 6) + ' more' : '') + '</p>' : '';
    };
    var steps = info.steps.map(function (id) { return M.shownText(M.findStep(map, id).step, values); });
    var gates = map.phases.filter(function (ph) { return info.gates.indexOf(ph.gate.id) >= 0; }).map(function (ph) { return ph.gate.implicit ? 'Confirm ' + ph.title : ph.gate.title; });
    return words(steps.length, 'step will need a re-check', 'steps will need a re-check', steps) +
      words(gates.length, 'gate will need review', 'gates will need review', gates) ||
      '<p>No checked steps or gates will need another check.</p>';
  };
  /* A blank detail, filled in where it's missed (4.6): the box and its own button, in the step or the gate that needs it. */
  function setBox(r, map, field, go) {
    var def = detailDef(r, map, field), attrs = 'data-enter="set-from-step" data-id="' + esc(field) + '"';
    var box = def ? K.typedField('setd-' + field, field, def, '', def.kind === 'yes-no' ? '' : attrs, 'small') :
      '<label class="small" for="setd-' + esc(field) + '">' + esc(field) + '<input id="setd-' + esc(field) + '" maxlength="120" ' + attrs + '></label>';
    return '<span class="rw-setd" data-scope="setd:' + esc(field) + '">' + box + '<button type="button" class="btn' + (go ? ' go' : '') + '" data-act="set-from-step" data-id="' + esc(field) + '">Set ' + esc(field) + '</button></span>';
  }
  function details(ctx, r, map, rec, fresh) {
    var s = ctx.state, waiting = R.openMigrations(r);
    var det = map.meta.context.map(function (f) {
      var def = detailDef(r, map, f), bad = r._invalid && Object.prototype.hasOwnProperty.call(r._invalid, 'details.' + f) ? r._invalid['details.' + f].why : '';
      var wait = waiting.filter(function (m) { return m.path === 'details.' + f; })[0], note = bad || (wait ? PF.values.ask(def, wait.from) : '');
      /* A bound result (3.0) has one source, its decision or its linked run: read-only here, with where it comes from. */
      var src = R.boundSource(map, f);
      if (src) return '<span class="chip' + (r.details[f] ? '' : ' empty') + '"><span class="k">' + esc(f) + '</span>' + (r.details[f] ? '<span class="v">' + esc(def ? K.valueText(def, r.details[f]) : r.details[f]) + '</span>' : '') + '<span class="small">' + esc(src.from === 'decision' ? 'Set by "' + src.step.text + '"' : 'From the run "' + src.step.text + '"') + '</span></span>';
      if (s.edit === 'detail:' + f && rec) {
        var field = def ? K.typedField('edit-input', f, def, r.details[f], def.kind === 'yes-no' || V0(def) ? '' : 'data-enter="save-edit"', 'small') :
          '<label class="small" for="edit-input">' + esc(f) + '</label><input id="edit-input" maxlength="120" value="' + esc(r.details[f]) + '" data-enter="save-edit">';
        return '<div class="rw-detail-edit" data-scope="edit:detail:' + esc(f) + '"><div class="inline-edit">' + field + '<button class="mini" data-act="save-edit">Save</button><button class="mini" data-act="unedit">Cancel</button>' +
          (note ? '<span class="small">' + esc(note) + '</span>' : '') + '</div><div class="small" id="edit-impact" aria-live="polite"></div></div>';
      }
      if (def) return '<button class="chip' + (r.details[f] ? '' : ' empty') + (note ? ' warn' : '') + '" data-act="edit" data-id="detail:' + esc(f) + '"' + (rec ? '' : ' disabled') + '><span class="k">' + (r.details[f] ? '' : 'Set ') + esc(f) + '</span>' + (r.details[f] ? '<span class="v">' + esc(K.valueText(def, r.details[f])) + '</span>' : '') + (note ? '<span class="small">' + esc(note) + '</span>' : '') + '</button>';
      return '<button class="chip' + (r.details[f] ? '' : ' empty') + '" data-act="edit" data-id="detail:' + esc(f) + '"' + (rec ? '' : ' disabled') + '><span class="k">' + (r.details[f] ? '' : 'Set ') + esc(f) + '</span>' + (r.details[f] ? '<span class="v">' + esc(r.details[f]) + '</span>' : '') + '</button>';
    }).join('');
    var nmRole = PF.people.labeler(ctx.data.people);
    /* 20 roles at a time with Find past 20 (2.11); the one being edited is always drawn. */
    var rolePaged = K.roleRows(s, 'det-roles', map.meta.roles, { keep: map.meta.roles.filter(function (ro) { return s.edit === 'role:' + ro; }), keptLabel: 'You\'re editing this one', focusOf: function (k) { return rec ? K.byAct('edit', 'role:' + k) : K.byId('det-role-' + k); }, row: function (ro) {
      if (s.edit === 'role:' + ro && rec) return '<span class="inline-edit" data-scope="edit:role:' + esc(ro) + '"><label class="small" for="edit-input">' + esc(ro) + '</label><select id="edit-input"><option value="">Nobody</option>' + PF.people.sorted(ctx).filter(function (p) { return !p.inactive; }).map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === r.roles[ro] ? ' selected' : '') + '>' + esc(nmRole(p)) + '</option>'; }).join('') + '</select><button class="mini" data-act="save-edit">Save</button><button class="mini" data-act="unedit">Cancel</button></span>';
      var chip = '<button class="chip' + (r.roles[ro] ? '' : ' empty') + '" data-act="edit" data-id="role:' + esc(ro) + '"' + (rec ? '' : ' disabled') + '><span class="k">' + esc(ro) + '</span>' + (r.roles[ro] ? avatar(ctx, r.roles[ro]) + esc(nameOf(ctx, r.roles[ro])) : 'assign') + '</button>';
      /* A viewer's chip is disabled, so Show more's focus goes to a wrapper that can take it. */
      return rec ? chip : '<span class="chip-at" id="det-role-' + esc(ro) + '" tabindex="-1">' + chip + '</span>';
    } }), roles = rolePaged.rows;
    /* Solo runs keep collaboration out of the way: roles appear only if someone asks for them, or while Find a role has text or
       focus, so a newer read leaving the run to one person never takes the box away (K.findOn, code review round 20). */
    var alone = R.solo(r), roleRow = map.meta.roles.length ? (alone && !s.showRoles && !K.findOn(s, 'det-roles', false) ? (rec ? '<button class="mini" data-act="show-roles">' + I('people') + 'Add people</button>' : '') : roles) : '';
    var h = '<section class="rw-details" id="rw-details" aria-labelledby="rw-det-h"><div class="row between"><h2 id="rw-det-h" class="rw-h2" tabindex="-1">Details</h2><button type="button" class="mini" data-act="run-details">Hide</button></div>' +
      '<p class="small">' + esc(map.meta.title) + ' · ' + esc(K.verWord(r)) + ' · started ' + esc(U.when(r.created)) + ' · ' + esc(nameOf(ctx, r.recorder.person)) + ' checks off its steps · revision ' + (r.rev || 0) + '</p>' + (fresh ? '' : '<p class="small" id="fresh" data-k="strip">' + freshness(ctx, r, true) + '</p>') +
      (det ? '<div class="chips" role="group" aria-label="Run details">' + det + '</div>' : '') + (roleRow ? (roleRow === roles ? rolePaged.box : '') + '<div class="chips" role="group" aria-label="Roles">' + roleRow + '</div>' : '') +
      (rec ? '<p class="small">Changing a detail sends steps that used it back for a re-check, and gates that approved it need review.</p>' : '') + migrationsList(ctx, r, map);
    if (r.parent) { var pk = r.parent.process + '/' + r.parent.id, pr = ctx.findRun(pk); h += '<p class="small">' + I('nest') + ' Part of <b>' + esc(pr ? pr.title : r.parent.process) + '</b>. When this run ends, that run\'s step is checked (or blocked, if this one stops). ' + (pr ? '<button class="linkish" data-act="open-run" data-id="' + esc(pk) + '"' + (r.parent.item ? ' data-parent-loop="' + esc(r.parent.step) + '" data-item="' + esc(r.parent.item.key) + '"' : '') + '>Open it</button>' : '') + '</p>'; }
    return h + '</section>';
  }

  /* Duplicate a run into a plan: offered once its process has a published version to plan on, and never for a run this
     copy can only partly read (its details and roles may be missing what a newer copy wrote). */
  function planAgain(ctx, r, cls) {
    if (!ctx.state.me || r._unrunnable || !ctx.processes().some(function (p) { return p.id === r.process && p.latest; })) return '';
    return '<button class="' + (cls || 'btn') + '" data-act="plan-from-run" data-id="' + esc(runKey(r)) + '">Plan another like this</button>';
  }
  V.planAgain = planAgain;

  /* ---------- Next up: where the run stands, never where this window is looking ---------- */
  /* Next up's line: a step (its text with run details in place) or words. */
  function mainHtml(r, map, main) { return main && typeof main === 'object' ? K.stepHtml(main, K.refValue(r, map), false) : inlineText(main || ''); }
  /* What's next, in the main part: in place of a step when none is selected and no gate is next (big), or one line above the
     step someone is looking at that isn't the next one. */
  function nextBar(ctx, r, map, nx, rec, big) {
    var s = ctx.state, hl = nx.hl, hint = '', main = '', btn = '';
    if (nx.kind === 'ended') { hint = 'This run has ended'; main = K.hlText(r, hl); }
    else if (nx.kind === 'paused') { hint = 'Paused'; main = r.paused.reason; btn = rec ? '<button class="btn go" data-act="resume">Resume</button>' : ''; }
    else if (nx.kind === 'blocked') { hint = 'Stopped · blocked (' + (r.steps[nx.step.id] || {}).reason + ')'; main = nx.step; btn = '<button class="btn" data-act="goto" data-id="step-' + esc(nx.step.id) + '">Show blocked step</button>'; }
    else if (nx.kind === 'gate') {
      var g = nx.gate, name = g.implicit ? 'Confirm ' + map.phases[nx.phaseIndex].title : g.title;
      hint = nx.status === 'failed' ? 'Gate failed' : nx.status === 'review' ? 'Gate needs review · something it approved changed' : 'Every step in ' + map.phases[nx.phaseIndex].title + ' is answered';
      main = nx.status === 'ready' ? (g.implicit ? name : 'Gate: ' + g.title) : hl.text;
      btn = '<button class="btn' + (nx.status === 'ready' ? ' go' : '') + '" data-act="goto" data-id="gate-' + esc(g.id) + '">Review "' + esc(name) + '"</button>';
    } else if (nx.kind === 'complete') { hint = 'Every gate passed'; main = ctx.practice ? 'You got through it' : 'Finish the run'; btn = rec && !ctx.practice ? '<button class="btn go" data-act="finish">Finish the run</button>' : ''; }
    else if (nx.step) {
      hint = esc(map.phases[nx.phaseIndex].title);
      if (nx.track) {
        var who = K.capJoin(nx.track.roles.filter(function (ro) { return r.roles[ro]; }), function (ro) { return nameOf(ctx, r.roles[ro]); }, ', ', 'rw-next-roles');
        hint += ' · ' + esc(nx.track.title) + (who ? ' (' + esc(who) + ')' : '');
      }
      main = nx.step;
      btn = '<button class="btn" data-act="goto" data-id="step-' + esc(nx.step.id) + '">' + (selOf(ctx) ? 'Back to it' : 'Go to step') + '</button>';
      if (ctx.practice && ctx.practice.canEdit(nx.step.id)) btn += '<button class="mini" data-act="pr-edit" data-id="' + esc(nx.step.id) + '">' + I('edit') + 'Edit step</button>';
      var others = (nx.tracks || []).filter(function (t) { return t.step && (!nx.track || t.track.id !== nx.track.id); });
      var tail = K.capJoin(others, function (t) { return esc(t.track.title) + ': ' + t.left + ' left'; }, ' · ', 'rw-next-lanes');
      return '<div class="rw-next" data-k="step" role="region" aria-label="Next up"><div class="rw-next-t"><div class="small">Next up · ' + hint + '</div><b>' + mainHtml(r, map, main) + '</b>' + (tail ? '<div class="small">Also open: ' + tail + '</div>' : '') + '</div>' + btn + '</div>';
    }
    if (big && !main) { hint = 'What\'s next'; main = hl.text; }
    /* The card's button already says Finish the run; the line above it is for the person who got there. */
    if (big && nx.kind === 'complete' && rec && !ctx.practice) main = 'Nice work.';
    if (big) return '<div class="rw-next big" data-k="' + esc(nx.kind) + '"><h2 class="rw-ins-h" id="ins-h" tabindex="-1">' + esc(hint) + '</h2><p>' + mainHtml(r, map, main) + '</p>' + (nx.kind === 'ended' ? '<p class="small">Choose a step in the checklist to see what was recorded.</p>' : '') + (btn ? '<div class="row">' + btn + '</div>' : '') + '</div>';
    return '<div class="rw-next" data-k="' + esc(nx.kind) + (nx.status ? ' ' + esc(nx.status) : '') + '" role="region" aria-label="Next up"><div class="rw-next-t"><div class="small">' + esc(hint) + '</div><b>' + mainHtml(r, map, main) + '</b></div>' + btn + '</div>';
  }

  /* ---------- the inspector: everything about the selected step ---------- */
  /* ---------- corrections (docs/design.md section 19) ---------- */
  var C = PF.corrections, CPILL = { open: 'open', applied: 'ready', declined: 'locked', withdrawn: 'locked', legacy: 'passed' };
  /* Files waiting to go with a note or a correction: name, size and Remove. */
  function pendingList(ctx, files, errKey) {
    var st = ctx.state, err = st.attErr && st.attErr.key === errKey ? '<p class="ferr" role="alert" id="atterr-' + esc(errKey) + '">' + esc(st.attErr.msg) + '</p>' : '';
    if (!files.length) return err;
    return err + '<ul class="att-list pending" aria-label="Waiting to attach">' + files.map(function (p) {
      return '<li class="att">' + I(p.kind === 'image' ? 'camera' : 'doc') + '<span class="att-n">' + esc(p.name) + '</span><span class="small">' + esc(A.size(p.size)) + '</span><button class="mini" data-act="att-remove" data-id="' + esc(p.id) + '" aria-label="Remove ' + esc(p.name) + '">Remove</button></li>';
    }).join('') + '</ul>';
  }
  /* Before and After, word by word, with the same thing said in plain text for screen readers. */
  function redline(from, to) {
    var parts = C.diffWords(from, to);
    return '<span class="redline"><span aria-hidden="true">' + parts.map(function (p) { return p.t === 'same' ? esc(p.s) : p.t === 'del' ? '<del>' + esc(p.s) + '</del>' : '<ins>' + esc(p.s) + '</ins>'; }).join('') + '</span><span class="sr">Before: ' + esc(from) + '. After: ' + esc(to) + '.</span></span>';
  }
  /* Where a correction stands: its group's status, or One-off for a "done differently" answer with no correction. */
  function corrPill(g, c) {
    if (c && c.oneOff) return '<span class="pill waived">One-off</span>';
    var st = g ? g.status : 'open';
    return '<span class="pill ' + (g && g.tie ? 'review' : g && g.landed ? 'passed' : CPILL[st] || 'open') + '">' + esc(g ? C.label(g) : C.STATUS.open) + '</span>' + (g && st === 'declined' && g.decision && g.decision.reason ? '<span class="small corr-why-no">' + esc(g.decision.reason) + '</span>' : '');
  }
  /* The groups of a process by correction ID, from the app (memoized) or worked out here. */
  function corrIndex(ctx, pid) { return C.statusById(corrGroups(ctx, pid)); }
  /* The groups of a process by each member's run and note, its whole content: twins in two groups each show their own and offer
     their own Withdraw. A receipt keeps corrIndex, so its text stays as it was. */
  function corrByNote(ctx, pid) {
    var o = Object.create(null);
    corrGroups(ctx, pid).forEach(function (g) { g.members.forEach(function (m) { if (m.note) o[m.run + '\n' + PF.search.noteAnchor(m.note)] = g; }); });
    return o;
  }
  /* A correction row's group in corrByNote. A one-off answer has no note and no group. */
  function corrOf(idx, r, c) { return c.note ? idx[r.id + '\n' + PF.search.noteAnchor(c.note)] : undefined; }
  /* Every group on a process, with where it stands and which published version has it: from the app (memoized) or worked out here. */
  function corrGroups(ctx, pid) {
    if (ctx.corrections) return ctx.corrections(pid);
    return C.forProcess(ctx.data.runs, pid, ctx.data.corrDecisions, ctx.processes().filter(function (x) { return x.id === pid; })[0]);
  }
  /* One correction as the run's record shows it: Checklist said, Suggested (a redline for new wording), Why, What happened,
     who and when, where it stands, and its files. */
  function corrRow(ctx, c, g, opts) {
    opts = opts || {};
    var ch = c.change, lab = c.oneOff ? 'Just this run' : C.OP_LABEL[ch ? ch.op : 'describe'];
    var h = '<li class="corr" id="' + esc(opts.domId || 'corr-' + c.id) + '" tabindex="-1"><div class="row corr-top"><span class="badge b-plan">' + esc(lab) + '</span>' + corrPill(g, c) + '<span class="small">' + esc(nameOf(ctx, c.by)) + ' · ' + esc(opts.day ? U.when(c.at) : U.hm(c.at)) + '</span></div>';
    if (opts.step && c.stepText) h += '<div class="corr-step">' + inlineText(c.stepText) + '</div>';
    var dl = '';
    if (ch && ch.op !== 'describe' && c.from) dl += '<dt>Checklist said</dt><dd>' + esc(c.from) + '</dd>';
    if (ch && ch.op === 'wording') dl += '<dt>Suggested</dt><dd>' + redline(c.from, ch.to) + '</dd>';
    else if (c.proposed) dl += '<dt>Suggested</dt><dd>' + esc(c.proposed) + '</dd>';
    if (c.why) dl += '<dt>' + (ch && ch.op === 'describe' ? 'Problem' : 'Why') + '</dt><dd>' + esc(c.why) + '</dd>';
    if (c.happened) dl += '<dt>What happened</dt><dd>' + esc(c.happened) + '</dd>';
    h += dl ? '<dl class="corr-dl">' + dl + '</dl>' : '';
    h += attachments(ctx, c.id, c.files, c.fileInfo, 'corr', opts.run, c.note);
    if (g && g.again) h += '<div class="small">Suggested again after it was ' + esc(g.again.status) + (g.again.reason ? ': ' + esc(g.again.reason) : '') + '</div>';
    if (opts.withdraw && g && g.status === 'open' && !g.tie && C.canWithdraw(g, ctx.state.me)) h += '<div class="row"><button class="mini" data-act="corr-withdraw" data-id="' + esc(g.id) + '" data-process="' + esc(g.process) + '">Withdraw</button></div>';
    if (opts.followUp) h += opts.followUp;
    return h + '</li>';
  }
  /* Corrections first published in exactly this run's version, by the step they're about there. Only that version's runs
     show "Changed in vN": a later version has the step as it is, with nothing new to explain. */
  /* A step's corrections as a list's items (2.11): keyed by ID, and by its occurrence when two share one ("id#2"). */
  /* A step's corrections as list items, each keyed by its note's identity (its id, and where it stands among the run's notes
     sharing that id: noteAt), so two corrections sharing an id are two rows with their own ids on the page. */
  /* A one-off row (a Done differently answer with no correction) is keyed, and has its row id, by its step under ONE_OFF:
     a note's key is its id as U.nthKey writes it, which starts with '#' only as '#' and digits (an empty id's later note),
     so no note, whatever its id (diff-s0 too), can share a one-off's key or row id (code review round 15). */
  var ONE_OFF = '#off-';
  function corrItems(rows) {
    var seen = Object.create(null);
    return rows.map(function (c) {
      if (c.oneOff) return { c: c, k: ONE_OFF + c.step, dom: oneOffDom(c.step) };
      var n = c.noteAt || (seen[c.id] = (seen[c.id] || 0) + 1); return { c: c, k: PF.search.noteKey(c.id, n), dom: corrDomId(c.id, n) };
    });
  }
  function oneOffDom(step) { return 'corr-' + ONE_OFF + step; }
  /* The selector of a correction list's row from its key: a one-off's by its step, a note's by its id and place. */
  function corrFocus(k) { k = String(k); if (k.indexOf(ONE_OFF) === 0) return K.byId('corr-' + k); var x = U.nthOf(k); return K.byId(corrDomId(x.s, x.n)); }
  /* Earlier or archived answers as list items, each keyed by the whole answer (who, when, what), never its place: a newer
     answer arriving on top doesn't turn the row someone is on into another. */
  function answerRows(list) {
    var ks = K.uniqKeys(list, function (y) { return JSON.stringify(y); });
    return list.map(function (y, i) { return { y: y, k: ks[i] }; });
  }
  /* Unreadable note lines, each keyed by its file and line. */
  function badRows(nl) { var ks = K.uniqKeys(nl, function (x) { return x.file + '\n' + x.line; }); return nl.map(function (x, i) { return { x: x, k: ks[i] }; }); }
  /* A list key, "" included: a note's id can be "" and its key with it (code review round 16). */
  function isKey(k) { return typeof k === 'string'; }
  /* The key of the one-off row (a Done differently answer with no correction) that has focus, by its answer (app.js
     noteHold): these lists hold their focused rows themselves (hold: false), notes by their anchor, one-offs by this. */
  function oneOffHeld(st, r, items) {
    var h = st.noteHeld; if (!h || !h.oneOff || h.run !== runKey(r)) return null;
    for (var i = 0; i < items.length; i++) { var c = items[i].c; if (c.oneOff && c.step === h.step && c.by === h.oneOff.by && c.at === h.oneOff.at && c.happened === h.oneOff.note) return items[i].k; }
    return null;
  }
  /* A group's members' keys (2.11): each member by its run, its id and its note's whole content (PF.search.noteAnchor, as
     noteFind and noteHold tell twins apart), never its place in the group or among notes sharing its id. Members identical
     in every field are told apart by rank only while there are as many of them: when their number changes, each gets a new
     key, so focus on one goes to its list's heading rather than onto another (noteFind chooses none then too). */
  function memberKeys(g) {
    var sigs = g.members.map(function (m) { return m.run + '\n' + m.id + '\n' + (m.note ? PF.search.noteAnchor(m.note) : m.noteAt || 1); }), n = Object.create(null);
    sigs.forEach(function (s) { n[s] = (n[s] || 0) + 1; });
    return K.uniqKeys(sigs.map(function (s) { return n[s] > 1 ? s + '\n' + n[s] : s; }), function (s) { return s; });
  }
  /* A correction row's id: corr-<id>, and corr-<id>#<n> for a later note sharing that id (U.nthKey: never a literal id's). */
  function corrDomId(id, n) { return 'corr-' + U.nthKey(id, n); }
  /* A thread note's row id: tn-, its step's id with each - and \ escaped by a \, then -, then the note's key. The step's id
     ends at the first - not escaped, so step s0-a's note b and step s0's note a-b never share a row id (code review round 18). */
  function noteDomId(step, key) { return 'tn-' + String(step).replace(/[\\-]/g, '\\$&') + '-' + key; }
  function changedHere(ctx, r) { return r && r.process && r.folder ? C.changedIn(corrGroups(ctx, r.process), r.folder) : {}; }
  /* "Changed in vN" with "Why is this here?": what it said before and after, why, the runs that suggested it, who applied it. */
  /* The members of every change on this step, 20 at a time counted across them (2.11): a change is drawn once one of its
     members is, each member with its whole reason and the run it came from, built only when drawn. */
  function provList(ctx, r, map, st, gs) {
    var items = [], byK = Object.create(null);
    /* Each member by its change and its own note (run, id, place among its twins), never its place in the list. */
    gs.forEach(function (g, gi) { var ks = memberKeys(g); g.members.forEach(function (m, i) { var x = { g: g, gi: gi, m: m, i: i, k: K.domKey(g.id + '\n' + ks[i]) }; items.push(x); byK[x.k] = x; }); });
    return K.list(ctx.state, 'prov-' + st.id, items, { page: 20, keyOf: function (x) { return x.k; }, groupOf: function (x) { return x.g.id; },
      /* A member gone from this draw (its row still on the page as drawn) is found by either of its ids, so focus on it can go
         to the list's heading. */
      focusOf: function (k) { var x = byK[k], why = K.byId('pm-' + st.id + '-' + k), run = K.byId('pm-' + st.id + '-' + k + '-run'); return x ? (x.m.why ? why : run) : why + ', ' + run; },
      draw: function (shown) {
        var out = '', run = [];
        shown.forEach(function (x, i) { run.push(x); if (i === shown.length - 1 || shown[i + 1].gi !== x.gi) { out += provenance(ctx, r, map, st, x.g, run); run = []; } });
        return out;
      } });
  }
  /* A keep a tool filed is the tool's, whatever it is called, never a person's. */
  function whoOf(ctx, m) { return m.byKind === 'tool' ? m.by + ' (a tool)' : nameOf(ctx, m.by); }
  function provenance(ctx, r, map, st, g, shown) {
    var c = g.first, d = g.decision, ch = g.change, disc = 'prov:' + g.id, open = !!(ctx.state.disc && ctx.state.disc[disc]);
    var pm = function (x) { PF.perf.add('prov.member'); return 'pm-' + st.id + '-' + x.k; };
    shown.forEach(function (x) { x.id = pm(x); });
    var dl = '';
    if (ch.op === 'wording' && g.from) dl += '<dt>Before → after</dt><dd>' + redline(g.from, st.text) + '</dd>';
    else {
      if (g.from && ch.op !== 'add') dl += '<dt>Before</dt><dd>' + esc(g.from) + '</dd>';
      var prop = C.proposal(c, map); if (prop) dl += '<dt>' + (ch.op === 'describe' || ch.op === 'screenshot' ? 'Change' : 'After') + '</dt><dd>' + esc(ch.op === 'add' ? 'Added' + (g.from ? ' after "' + g.from + '"' : '') + ': ' + st.text : prop) + '</dd>';
    }
    shown.forEach(function (x) { var m = x.m; if (m.why) dl += '<dt id="' + esc(x.id) + '" tabindex="-1">' + (ch.op === 'describe' ? 'Problem' : 'Why') + ' · ' + esc(whoOf(ctx, m)) + '</dt><dd>' + esc(m.why) + '</dd>'; });
    var runs = '<p class="small prov-runs">Suggested in ' + g.runs + ' run' + (g.runs === 1 ? '' : 's') + ': ' + shown.map(function (x) {
      var m = x.m;
      return '<button class="linkish" id="' + esc(x.id) + '-run" data-act="open-run" data-id="' + esc(m.keep && m.runKey ? m.runKey : m.process + '/' + m.run) + '">' + esc(m.runTitle) + '</button> (' + esc(whoOf(ctx, m)) + ', ' + (m.test ? 'test run, staged v' : 'v') + esc(m.version) + ')';
    }).join(', ') + (shown.length < g.members.length ? ', and ' + (g.members.length - shown.length).toLocaleString('en-US') + ' more' : '') + '</p>';
    var who = d && d.by ? '<p class="small">' + (d.status === 'included' ? esc(nameOf(ctx, d.by)) + ' said v' + esc(d.version) + ' has it' : 'Applied by ' + esc(nameOf(ctx, d.by))) + (d.at ? ' ' + esc(U.day(d.at)) : '') + '.</p>' : '';
    return '<div class="prov"><span class="badge b-changed">Changed in v' + esc(g.landed.version) + '</span><details class="prov-why" data-disc="' + esc(disc) + '"' + (open ? ' open' : '') + '><summary class="small">Why is this here?</summary>' +
      (dl ? '<dl class="corr-dl">' + dl + '</dl>' : '') + runs + who + '</details></div>';
  }
  V.fuList = fuList; V.fuRow = fuRow; V.fuPill = fuPill; V.fuPaged = fuPaged;
  V.redline = redline; V.corrRow = corrRow; V.corrDomId = corrDomId; V.noteDomId = noteDomId; V.oneOffDom = oneOffDom; V.ONE_OFF = ONE_OFF; V.corrFocus = corrFocus; V.memberKeys = memberKeys; V.oneOffHeld = oneOffHeld; V.corrItems = corrItems; V.corrPill = corrPill; V.corrIndex = corrIndex; V.corrByNote = corrByNote; V.corrOf = corrOf; V.corrGroups = corrGroups;
  /* The composer: Correct this step (a proposal; it doesn't answer the step) or Done differently (answers it; what happened
     first, then whether the checklist should change). The published step stays shown above it, never replaced. */
  function composer(ctx, r, map, x, f) {
    var st = ctx.state, s = x.step, err = st.fieldErr && st.fieldErr.id === 'corr' ? st.fieldErr : null;
    var fe = function (id) { return err && err.field === id ? '<p class="ferr" id="ferr-corr" role="alert">' + esc(err.msg) + '</p>' : ''; };
    var bad = function (id) { return err && err.field === id ? ' aria-invalid="true" aria-describedby="ferr-corr"' : ''; };
    var answer = f.mode === 'differently', fix = !answer || f.scope === 'fix', files = ctx.attachments(runKey(r), 'corr:' + s.id);
    /* Each box names the form it was drawn from, so the app reads a box into its own form only (PD). */
    var dbd = ' data-bound data-corr-id="' + esc(String(f._id || '')) + '"';
    var shown = { 'corr-happened': answer, 'corr-to': fix && f.op === 'wording', 'corr-text': fix && f.op === 'add', 'corr-move': fix && f.op === 'move', 'corr-roles': fix && f.op === 'roles', 'corr-why': fix };
    var h = '<div class="compose corrform" data-scope="corr:' + esc(s.id) + '" data-drop="corr" role="group" aria-labelledby="corr-h"><h4 class="corr-h" id="corr-h">' + (answer ? 'Done differently' : 'Correct this step') + '</h4>' +
      (err && !shown[err.field] ? '<p class="ferr" id="ferr-corr" role="alert">' + esc(err.msg) + '</p>' : '') +
      '<p class="small corr-says"><b>Checklist says</b> (v' + esc(r.version) + '): ' + K.stepHtml(s, K.refValue(r, map)) + '</p>';
    if (answer) {
      h += '<label class="small" for="corr-happened"><b>What happened</b> (required)</label><textarea id="corr-happened" rows="2" maxlength="500"' + dbd + bad('corr-happened') + '>' + esc(f.happened) + '</textarea>' + fe('corr-happened');
      h += '<span class="small" id="corr-scope-l">Should the checklist change?</span><div class="seg" role="group" aria-labelledby="corr-scope-l">' + [['just', 'Just this run'], ['fix', 'Fix the checklist too']].map(function (o) { return '<button type="button" data-act="corr-scope" data-id="' + o[0] + '" aria-pressed="' + (f.scope === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>';
    }
    var same = false;
    if (fix) {
      var others = C.OTHER.filter(function (o) { return o[0] !== f.op && (o[0] !== 'screenshot' || s.shots.length); });
      if (f.op !== 'wording') others.unshift(['wording', 'Edit the wording']);
      h += '<div class="corr-op"><span class="small"><b>' + esc(f.op === 'wording' ? 'Suggested wording' : (C.OTHER.filter(function (o) { return o[0] === f.op; })[0] || ['', ''])[1]) + '</b></span>' +
        '<span class="corr-menu"><button type="button" class="mini" data-act="corr-menu" aria-expanded="' + !!f.menu + '" aria-controls="corr-menu">Change something else</button>' +
        (f.menu ? '<span class="corr-menu-list" id="corr-menu" role="group" aria-label="Change something else">' + others.map(function (o) { return '<button type="button" class="mini" data-act="corr-op" data-id="' + o[0] + '">' + esc(o[1]) + '</button>'; }).join('') + '</span>' : '') + '</span></div>';
      if (f.op === 'wording') {
        same = String(f.to).replace(/\s+/g, ' ').trim() === s.text.replace(/\s+/g, ' ').trim();
        h += '<label class="sr" for="corr-to">Suggested wording</label><textarea id="corr-to" rows="3" maxlength="2000"' + dbd + (same ? ' aria-describedby="corr-same"' : bad('corr-to')) + '>' + esc(f.to) + '</textarea>' + fe('corr-to') +
          (same ? '<p class="small corr-same" id="corr-same">No wording changed.</p>' : '<div class="corr-prev"><span class="small"><b>Before / After</b></span>' + redline(s.text, String(f.to).replace(/\s+/g, ' ').trim()) + '</div>');
      } else if (f.op === 'add') {
        h += '<label class="sr" for="corr-text">The missing step</label><textarea id="corr-text" rows="2" maxlength="2000" placeholder="What the missing step says"' + dbd + bad('corr-text') + '>' + esc(f.text) + '</textarea>' + fe('corr-text') +
          '<fieldset class="corr-where"><legend class="small">Where it goes</legend>' + [['after', 'After this step'], ['end', 'At the end of ' + x.phase.title]].map(function (w) { return '<label class="check-label small"><input type="radio" name="corr-where" id="corr-where-' + w[0] + '" data-bound' + (f.where === w[0] ? ' checked' : '') + '> ' + esc(w[1]) + '</label>'; }).join('') + '</fieldset>';
      } else if (f.op === 'move') {
        /* Every place in checklist order, the 50 nearest this step first, with Find past 50 (K.select). Places whose step reads the
           same are told apart by where they are. */
        var places = [], near = 0, rv = K.refValue(r, map);
        map.phases.forEach(function (p, pi) {
          places.push({ v: 'start:' + p.id, t: 'At the start of ' + p.title, place: 'Phase ' + (pi + 1), g: p.title });
          p.steps.forEach(function (y, si) {
            if (y.id === s.id) { near = places.length; return; }
            places.push({ v: 'after:' + y.id, t: 'After "' + K.stepPlain(y, rv).slice(0, 80) + '"', place: 'Phase ' + (pi + 1) + ', step ' + (si + 1), g: p.title });
          });
        });
        var mv = K.select(st, 'corr-move', places, f.moveTo || '', { attrs: dbd + bad('corr-move'), lead: '<option value="">Choose…</option>', around: near, noun: 'place', group: function (it) { return it.g; } });
        h += mv.box + '<label class="small" for="corr-move">Move it to</label>' + mv.select + mv.more + fe('corr-move');
      } else if (f.op === 'roles') {
        /* 20 roles at a time in checklist order, with Find past 20 (2.11); a role ticked is always drawn, so it's never lost. */
        var roles = map.meta.roles || [], rq = K.findQ(st, 'corr-roles'), rhit = K.finds(rq);
        var rmatch = roles.filter(function (ro) { return rhit([ro, r.roles[ro] ? nameOf(ctx, r.roles[ro]) : '']); }), rout = rq ? roles.filter(function (ro) { return !rhit([ro, r.roles[ro] ? nameOf(ctx, r.roles[ro]) : '']); }) : null;
        var rbox = function (ro) { return '<label class="check-label small"><input type="checkbox" id="corr-role-' + esc(ro) + '" data-bound' + (f.roles.indexOf(ro) >= 0 ? ' checked' : '') + '> @' + esc(ro) + (r.roles[ro] ? ' (' + esc(nameOf(ctx, r.roles[ro])) + ')' : '') + '</label>'; };
        var rlist = roles.length ? K.list(st, 'corr-roles', rmatch, { page: 20, keyOf: function (ro) { return ro; }, focusOf: function (k) { return K.byId('corr-role-' + k); }, outside: rout, soft: f.roles.filter(function (ro) { return roles.indexOf(ro) >= 0; }), keptLabel: 'Ticked', draw: function (shown) { return shown.map(rbox).join(''); } }) : '';
        h += roles.length ? '<fieldset class="corr-roles" id="corr-roles" tabindex="-1"' + bad('corr-roles') + '><legend class="small">Who should do it</legend>' +
          (K.findOn(st, 'corr-roles', roles.length > 20) ? K.findBox(st, 'corr-roles', 'Find a role', rmatch.length, roles.length, 'role', { kept: !rmatch.length && K.drewAny('corr-roles') }) : '') +
          rlist + '</fieldset>' + fe('corr-roles')
          : '<p class="small">This checklist has no roles. Use Describe another problem to say who should do it.</p>';
      } else if (f.op === 'screenshot') {
        var shot = s.shots.filter(function (sh) { return sh.src === f.shot; })[0] || s.shots[0];
        h += '<p class="small">Replacing <b>' + esc(shot ? shot.caption : '') + '</b>. Attach the right one, or say what\'s wrong with it.</p>';
      } else if (f.op === 'remove') h += '<p class="small corr-warn"><b>Remove this step from future versions?</b> Runs already started keep it.</p>';
      var whyLabel = f.op === 'describe' ? 'What\'s wrong' : f.op === 'remove' ? 'Why remove it? (required)' : 'Why? (optional)';
      h += '<label class="small" for="corr-why">' + whyLabel + '</label><textarea id="corr-why" rows="2" maxlength="2000"' + dbd + bad('corr-why') + '>' + esc(f.why) + '</textarea>' + fe('corr-why');
      h += '<div class="row"><label class="btn" for="corr-file">' + I('clip') + (f.op === 'screenshot' ? 'Attach the right one' : 'Attach') + '</label><input type="file" id="corr-file" accept="' + esc(A.ACCEPT) + '" multiple class="sr"><span class="small">or drop or paste files here</span></div>' + pendingList(ctx, files, 'corr:' + s.id);
    }
    var conseq = answer ? (fix ? 'Marks this step done differently and proposes a checklist correction.' : 'Marks this step done differently.') : 'Saves a proposal for the checklist. It doesn\'t answer the step.';
    var off = f.sending || (fix && same);
    return h + '<p class="small corr-conseq" id="corr-conseq">' + conseq + '</p><div class="row"><button class="btn ' + (answer ? 'go' : 'primary') + '" data-act="' + (answer ? 'corr-done' : 'corr-save') + '" data-id="' + esc(s.id) + '"' + (off ? ' aria-disabled="true"' : '') + ' aria-describedby="corr-conseq' + (fix && same ? ' corr-same' : '') + '">' + (f.sending ? 'Saving…' : answer ? 'Mark done differently' : 'Save correction') + '</button><button class="mini" data-act="corr-cancel">Cancel</button></div></div>';
  }
  /* A step's checklist fields as the run sees them: commands and messages with Copy, links with Open, the rest as labels. */
  /* A Jira search step (2.16, design section 7): what it finds, the filled-in query with Copy, the rule, Open in Jira or why
     there's no link, the result line, and Refresh search when a generation is damaged. Flightdeck never calls Jira. */
  function searchBlock(ctx, r, map, s) {
    var JS = PF.jsearch, f = s.fields, st = ctx.state, ss = R.searchState(r, map, s), rule = JS.parseResults(f.results), a = r.steps[s.id], h = '';
    if (f.what) h += '<p>' + esc(f.what) + '</p>';
    var text = ss.ok ? (ss.filter ? 'filter = ' + ss.filter : ss.jql) : '';
    if (text) { var on = st.copied === text; h += '<div class="cmd"><code>' + esc(text) + '</code><button class="mini" data-act="copy" data-text="' + esc(text) + '" aria-label="Copy the query">' + I(on ? 'check' : 'copy') + (on ? 'Copied' : 'Copy') + '</button></div>'; }
    var chips = '<span class="fchip"><b>Should find:</b> ' + esc(JS.ruleLabel(rule.ok ? rule : null) || String(f.results || '')) + '</span>';
    if (ss.ok && ss.link && U.safeUrl(ss.link)) chips += '<a class="fchip" href="' + esc(U.safeUrl(ss.link)) + '" target="_blank" rel="noopener noreferrer"><b>Open in Jira</b></a>';
    else if (ss.ok) chips += '<span class="fchip"><span class="small">' + esc(ss.linkWhy || (ss.siteEntry && ss.siteEntry.invalid ? 'No link: the Jira address ' + ss.siteEntry.invalid : 'No link: the run has no Jira address (Folder settings › Team values › ' + (ss.site || 'jira-base-url') + ' when it started). Copy the query.')) + '</span></span>';
    h += '<div class="fields">' + chips + '</div>';
    if (!ss.ok) h += '<p class="small rw-why-off">' + esc(ss.why) + '</p>';
    var v = a && a.values;
    if (v && v.count != null && v.count !== '') {
      var meets = JS.meets(rule, +v.count), when = v.ranAt ? ' · searched ' + U.full(v.ranAt) : '';
      h += '<p class="search-res ' + (meets ? 'good' : 'bad') + '" role="status">Found ' + esc(v.count) + (v.keys ? ' · ' + esc(v.keys) : '') + esc(when) + (a.at ? ' · checked ' + esc(U.hm(a.at)) : '') + '</p>';
    }
    if (a && a.reopened) h += '<div class="note warn" role="status"><span class="badge b-warn">Reopened when read</span> ' + esc(reopenNotice(r, a)) + '</div>';
    var dm = R.genDamaged ? R.genDamaged(r, map, s) : null;
    if (dm && (dm.details.length || dm.rec) && r.state === 'running' && ctx.recording && ctx.recording(r)) h += '<div class="row"><button class="mini" data-act="refresh-search" data-id="' + esc(s.id) + '">Refresh search</button></div>';
    return '<div class="search-box">' + h + '</div>';
  }
  /* What a reopened search says: PF.run.reopenNotice, the same words Folder health uses. */
  function reopenNotice(r, a) { return R.reopenNotice(r, a); }
  V.reopenNotice = reopenNotice;
  /* NAME=value NAME=value, two to six of them and nothing else, as pairs; null for anything that isn't exactly that. */
  function pairsOf(v) {
    var ws = String(v || '').trim().split(/\s+/), out = ws.map(function (w) { var m = /^([A-Za-z_][\w.-]{0,30})=([^\s"'`$\\=&|;<>]{1,60})$/.exec(w); return m ? [m[1], m[2]] : null; });
    return ws.length >= 2 && ws.length <= 6 && out.every(Boolean) ? out : null;
  }
  function fieldsBlock(ctx, r, map, s, t, sched) {
    if (R.isSearchStep(s)) return searchBlock(ctx, r, map, s);
    var st = ctx.state, eff = R.fieldsOf(r, s), own = (r.fields || {})[s.id] || {}, chips = '', code = '';
    Object.keys(eff).forEach(function (f) {
      if (f === 'expect' || f === 'deadline' || f === 'require' || !eff[f] || (sched && (f === 'at' || f === 'due' || f === 'after'))) return;
      var def = T.fieldDef(t, f) || { label: f, kind: 'text' }, lab = T.fieldName(t, f), val = R.fill(eff[f], r.details, map.meta.context), mark = own[f] != null ? ' filled" title="Filled in during this run' : '';
      var copy = function () { var on = st.copied === val; return '<button class="mini" data-act="copy" data-text="' + esc(val) + '" aria-label="Copy ' + esc(lab) + '">' + I(on ? 'check' : 'copy') + (on ? 'Copied' : 'Copy') + '</button>'; };
      if (f === 'evidence') { chips += '<span class="fchip"><b>Evidence:</b> ' + esc(PROOF[String(val).toLowerCase()] || 'a note') + '</span>'; return; }
      if (def.kind === 'message') { code += '<div class="cmd msg' + mark + '"><span>' + esc(val) + '</span>' + copy() + '</div>'; return; }
      if (def.kind === 'list') { chips += '<span class="fchip' + mark + '"><b>' + esc(lab) + ':</b> ' + esc(val.split(',').map(function (x) { return x.trim(); }).filter(Boolean).join(' / ')) + '</span>'; return; }
      /* Values typed into another tool one at a time (4.6): each with its own Copy, and one for all of them. */
      var pairs = def.kind === 'code' && f !== 'command' ? pairsOf(val) : null;
      if (pairs) code += '<div class="vals' + (own[f] != null ? ' filled' : '') + '" role="group" aria-label="' + esc(lab) + '">' + pairs.map(function (q) { return '<button type="button" class="val" data-act="copy" data-text="' + esc(q[1]) + '" aria-label="Copy ' + esc(q[0] + ' ' + q[1]) + '"><small>' + esc(q[0]) + '</small><b>' + esc(q[1]) + '</b>' + I(st.copied === q[1] ? 'check' : 'copy') + '</button>'; }).join('') +
        '<button type="button" class="mini" data-act="copy" data-text="' + esc(val) + '" title="' + esc(val) + '" aria-label="Copy ' + esc(lab) + ': ' + esc(val) + '">' + I(st.copied === val ? 'check' : 'copy') + (st.copied === val ? 'Copied' : 'Copy all') + '</button></div>';
      else if (def.kind === 'code') code += '<div class="cmd' + mark + '"><code>' + esc(val) + '</code>' + copy() + '</div>';
      else if (def.kind === 'url') {
        /* A link field (2.16): each run detail encoded for its part of the address; otherwise no link, with the reason. */
        var lk = PF.urls.fillLink(eff[f], r.details, map.meta.context);
        if (lk.ok && U.safeUrl(lk.href)) chips += '<a class="fchip' + mark + '" href="' + esc(U.safeUrl(lk.href)) + '" target="_blank" rel="noopener noreferrer"><b>' + esc(lab) + '</b> open</a>';
        else chips += '<span class="fchip' + mark + '"><b>' + esc(lab) + ':</b> ' + esc(lk.plain || lk.code ? PF.urls.marked(eff[f]) : val) + (lk.code === 'static' ? '' : ' <span class="small">' + esc(lk.why) + '</span>') + '</span>';
      }
      else chips += '<span class="fchip' + mark + '"><b>' + esc(lab) + ':</b> ' + esc(val) + '</span>';
    });
    return (chips ? '<div class="fields">' + chips + '</div>' : '') + code;
  }
  /* Attachments on a note or suggestion: images as thumbnails that open the viewer; text files open as plain text; other
     files save a copy. Never shown as a page. */
  function attachments(ctx, owner, files, info, from, r, note) {
    /* Each button carries its run and exactly which note it's on (PF.search.noteKeep): notes can share an id, and the page's
       attNote finds this one with PF.search.noteFind. */
    var kept = files && files.length && r && note ? PF.search.noteKeep(runKey(r), r._notes || [], note) : null, keep = kept ? ' data-note="' + esc(JSON.stringify(kept)) + '"' : '';
    var imgs = 0, h = '';
    (files || []).forEach(function (f) {
      var k = A.kindOf(f), name = A.nameOf(f, info && info[f]), sz = info && info[f] && info[f].size != null ? A.size(info[f].size) : '';
      if (k === 'image') { h += '<button class="thumb" data-act="' + (from === 'corr' ? 'zoom-corr' : 'zoom-note') + '" data-id="' + esc(owner) + '" data-i="' + imgs + '" aria-label="Open ' + esc(name) + '" title="' + esc(name) + '"' + keep + '>' + ctx.img(f, name) + '</button>'; imgs++; return; }
      h += '<button class="att"' + keep + ' data-act="' + (k === 'text' ? 'att-open' : 'att-save') + '" data-id="' + esc(owner) + '" data-from="' + esc(from) + '" data-path="' + esc(f) + '" aria-label="' + (k === 'text' ? 'Open ' : 'Save a copy of ') + esc(name) + (sz ? ', ' + esc(sz) : '') + '">' + I('doc') + '<span class="att-n">' + esc(name) + '</span>' + (sz ? '<span class="small">' + esc(sz) + '</span>' : '') + '<span class="att-do">' + (k === 'text' ? 'Open' : 'Save') + '</span></button>';
    });
    return h ? '<div class="thumbs atts">' + h + '</div>' : '';
  }
  V.attachments = attachments;

  var NOW = '<b class="rw-nowmark"><span class="rw-dot" aria-hidden="true"></span>Now</b>';
  function inspector(ctx, r, map, rec, nx, gpi, schedBy) {
    var s = ctx.state, id = selOf(ctx), x = id && M.findStep(map, id), other0 = rec || prOf(ctx) || r.ended || r._unrunnable ? '' : ownership(ctx, r).box || '';
    /* The step just checked, with the way back from a slip. */
    var jd = s.justDone && s.justDone.key === runKey(r) ? M.findStep(map, s.justDone.id) : null, ja = jd && r.steps[jd.step.id];
    var said = jd && ja && ja.s === 'done' && jd.step.id !== id && rec && !r.paused && R.phaseOpen(r, map, jd.phaseIndex) && jd.step.type !== 'run.process' && jd.step.type !== 'for.each' ? '<p class="rw-said"><span>Checked: ' + K.stepHtml(jd.step, K.refValue(r, map), false) + '</span><button type="button" class="linkish" data-act="toggle" data-id="' + esc(jd.step.id) + '" data-undo="1">Undo</button></p>' : '';
    if (gpi >= 0) {
      var gp = map.phases[gpi], gnext = nx.kind === 'gate' && nx.phaseIndex === gpi;
      return '<section class="fpe-pane rw-ins" id="rw-ins" aria-label="Current step">' + said + (gnext || !nx.step ? '' : nextBar(ctx, r, map, nx, rec)) + '<div class="rw-card' + (rec && !r.paused && !(prOf(ctx) && prOf(ctx).paused) && gnext && R.canPass(r, map, gpi) ? ' gold' : '') + '"><div class="rw-ins-top"><span class="ico1">' + I('gate') + '</span><div class="rw-where">' + (gnext ? NOW : '') + '<span>' + (gp.gate.implicit ? 'The end of ' : 'Gate at the end of ') + esc(gp.title) + '</span></div></div><div class="rw-ins-body">' + gateBlock(ctx, r, map, gpi, rec, schedBy['gate:' + gp.gate.id]) + other0 + '</div></div></section>';
    }
    if (!x) return '<section class="fpe-pane rw-ins" id="rw-ins" aria-label="Current step"><div class="rw-card' + (rec && !prOf(ctx) && nx.kind === 'complete' ? ' gold' : '') + '"><div class="rw-ins-body">' + nextBar(ctx, r, map, nx, rec, true) + other0 + '</div></div></section>';
    var st = x.step, t = T.get(st.type, r.types) || { id: st.type, label: st.type, icon: 'check', hint: '', fields: {} }, a = r.steps[st.id] || null, aState = stateOf(r, st), now = ctx.now(), P = prOf(ctx), pm = P ? P.steps[st.id] || {} : null;
    var work = canWork(ctx, r, map, x), all = M.steps(map), i = all.map(function (y) { return y.step.id; }).indexOf(st.id), prev = all[i - 1], next = all[i + 1];
    var ph = map.phases[x.phaseIndex], inPhase = ph.steps.map(function (y) { return y.id; }).indexOf(st.id) + 1, track = st.track ? (ph.tracks || []).filter(function (tr) { return tr.id === st.track; })[0] : null;
    var sched = P ? null : (R.schedule(r, map, now).filter(function (it) { return it.what === 'step' && it.id === st.id; }) || [])[0];
    var who = K.capJoin(st.roles, function (ro) { return !P && r.roles[ro] ? avatar(ctx, r.roles[ro]) + esc(nameOf(ctx, r.roles[ro])) : '@' + esc(ro); }, ', ', 'rw-ins-roles');
    var cf = s.corrForm && s.corrForm.key === runKey(r) && s.corrForm.step === st.id ? s.corrForm : null, corrOpen = !!cf;
    var h = '<section class="fpe-pane rw-ins" id="rw-ins" data-scope="ref:' + esc(st.id) + '" aria-label="Current step">', isNow = !!(nx.step && nx.step.id === st.id);
    h += said;
    if (!isNow && nx.kind !== 'ended' && nx.kind !== 'paused' && nx.kind !== 'complete' && (nx.step || nx.kind === 'gate')) h += nextBar(ctx, r, map, nx, rec);
    /* Where the step is shares the top row with Previous and Next, so the step's own sections start higher (2.16.1). */
    /* When it's due, and how long it has run. */
    var ran = P ? '' : timerOf(ctx, r, st, a, now, true), bar = /^<span class="time"/.test(ran);
    var todo = isNow && work && !r.paused && !(P && P.paused) && (aState === 'open' || aState === 'recheck');
    h += '<div class="rw-card' + (todo ? ' gold' : '') + '"><div class="rw-ins-top"><span class="ico1">' + I(aState === 'done' ? 'check' : t.icon) + '</span>' +
      '<nav class="rw-where" aria-label="Where it is">' + (isNow ? NOW : '') + '<ol class="ob-crumbs"><li>' + esc(ph.title) + '</li>' + (track ? '<li>' + esc(track.title) + '</li>' : '') + '<li>Step ' + inPhase + ' of ' + ph.steps.length + '</li></ol></nav>' +
      (P && P.canEdit(st.id) ? '<button class="mini rw-ins-edit" data-act="pr-edit" data-id="' + esc(st.id) + '">' + I('edit') + 'Edit step</button>' : '') +
      '<nav class="row rw-steps" aria-label="Other steps">' +
      (prev ? '<button class="mini rw-arr" data-act="select" data-id="' + esc(prev.step.id) + '" data-nav="1" aria-label="Previous step" title="Previous step">' + I('back') + '</button>' : '') + (next ? '<button class="mini rw-arr fwd" data-act="select" data-id="' + esc(next.step.id) + '" data-nav="1" aria-label="Next step" title="Next step">' + I('back') + '</button>' : '') + '</nav>' +
      '<button class="linkish rw-skip" data-act="to-row" data-id="' + esc(st.id) + '">Back to the step list</button></div>';
    h += '<div class="rw-ins-body">';
    h += '<h2 id="ins-h" class="rw-ins-h" tabindex="-1">' + K.stepHtml(st, K.refValue(r, map)) + '</h2>';
    if (bar) h += '<div class="rw-usual">' + ran + '</div>';
    else if (todo && !P && !st.fields.expect) h += '<p class="rw-usual none">No usual time to compare.</p>';
    var metaRow = (who ? '<span class="small">' + who + '</span>' : '') + (st.must && aState !== 'done' ? '<span class="badge b-must">Must do</span>' : '') + (aState === 'open' && !(P && pm.status === 'assumed') ? '' :
      '<span class="badge rw-st s-' + esc(aState) + '">' + esc(P && pm.status === 'assumed' ? 'Assumed for practice' : aState === 'open' ? 'Not checked' : aState === 'done' ? 'Done' : aState === 'na' ? (P ? 'Not needed' : 'N/A') : aState === 'blocked' ? 'Blocked' : P ? 'Try it again' : 'Re-check') + '</span>') +
      (a && (a.s === 'done' || a.s === 'na') && !P ? '<span class="small">' + esc(nameOf(ctx, a.by)) + ' · ' + U.hm(a.at) + '</span>' : '');
    var timing = P ? '' : (bar ? '' : ran) + (sched ? schedBadge(sched) : '') +
      (a && a.deadline && aState !== 'done' && aState !== 'na' ? '<span class="small">deadline ' + U.hm(a.deadline.at) + ', copied from the tool</span>' : '');
    if (metaRow || timing) h += '<div class="rw-ins-meta">' + metaRow + timing + '</div>';
    var chg = changedHere(ctx, r)[st.id];
    if (chg) h += '<div class="rw-prov">' + provList(ctx, r, map, st, chg) + '</div>';
    if (P) h += V.prStepNote(P, st.id);
    else if (aState === 'blocked' || aState === 'recheck') h += '<div class="notice ' + (aState === 'blocked' ? 'bad' : 'warn') + ' rw-why"><span><b>' + (aState === 'blocked' ? 'Blocked' : 'Needs a re-check') + ':</b> ' + esc(a.reason) + (a.by ? ' · ' + esc(nameOf(ctx, a.by)) + ' ' + U.hm(a.at) : '') + '</span></div>';

    var missing = rec && work && !P && !s.pick && (aState === 'open' || aState === 'recheck') && !R.answerable(r, map, st.id, 'done') ? R.unsetDetails(r, map, st) : [];
    if (missing.length) h += '<div class="notice warn rw-missing"><span id="rw-missing-details">' + (missing.length === 1 ? 'Run detail ' : 'Run details ') + esc(missing.join(', ')) +
      (missing.length === 1 ? ' is' : ' are') + ' still blank. If you check this step now, it will need another check after you fill in ' + (missing.length === 1 ? 'that detail' : 'those details') + '.</span>' +
      missing.map(function (field, i) { return setBox(r, map, field, !i); }).join('') + '</div>';

    /* A report nobody has decided on comes first (4.5): deciding it can check the step, so the boxes for doing it by hand
       come after. Once decided, or on a step already answered, reports go back below. */
    var reps = V.reportSection && !P ? V.reportSection(ctx, r, map, st.id) : '', repsFirst = !!reps && V.reportWaits(ctx, r, map, st);
    if (repsFirst) h += reps;

    /* What to do */
    /* The plain type's generic hint says nothing the step doesn't; What to do shows only when it has something (2.3.1). */
    var how = (st.note ? '<div class="note">' + U.mdBlock(st.note) + '</div>' : '');
    var shots = st.shots.map(function (sh, k) { return '<figure class="shot"><button class="thumb" data-act="zoom" data-id="' + esc(st.id) + '" data-i="' + k + '" aria-label="Expand: ' + esc(sh.caption) + '" title="' + esc(sh.caption) + '">' + ctx.img(sh.src, sh.caption) + '</button><figcaption class="small">' + esc(sh.caption) + '</figcaption>' +
      (s.me && !corrOpen && !P ? '<button class="linkish" data-act="corr-open" data-mode="correct" data-op="screenshot" data-id="' + esc(st.id) + '" data-shot="' + esc(sh.src) + '">' + (st.shots.length === 1 ? 'Replace this screenshot' : 'Replace screenshot ' + (k + 1)) + '</button>' : '') + '</figure>'; }).join('');
    how += fieldsBlock(ctx, r, map, st, t, sched) + (shots ? '<div class="thumbs shots">' + shots + '</div>' : '');
    if (P && (t.id === 'run.process' || t.id === 'run.skill')) how += '<p class="small">Simulated: practice doesn\'t ' + (t.id === 'run.process' ? 'start other runs' : 'run skills') + '. Mark it done for practice.</p>';
    else if (t.id === 'run.process') how += childBox(ctx, r, st, a, rec && work && !(a && (a.s === 'done' || a.s === 'na')));
    else if (t.id === 'run.skill') how += skillBox(ctx, r, st, a);
    else if (t.id === 'for.each' && !P) how += loopBox(ctx, r, st, a, rec && work);
    var timeActs = '';
    if (rec && work && !P && (!a || a.s === 'open' || a.s === 'recheck')) {
      if (!(a && a.started)) timeActs += '<button class="mini" data-act="start-step" data-id="' + esc(st.id) + '">' + I('clock') + 'Start</button>';
      if (st.fields.deadline && !(a && a.deadline)) timeActs += '<button class="mini" data-act="pick" data-kind="deadline" data-id="' + esc(st.id) + '">Set deadline</button>';
    }
    if (s.pick && s.pick.id === st.id && s.pick.kind === 'deadline') timeActs = '<div class="pick" data-scope="deadline:' + esc(st.id) + '"><label for="pick-input">Deadline from the tool (for example 21:30):</label> <input id="pick-input" class="rw-in" placeholder="21:30" maxlength="8" data-enter="deadline" data-id="' + esc(st.id) + '" style="min-width:90px"><button class="mini" data-act="deadline" data-id="' + esc(st.id) + '">Set</button><button class="mini" data-act="unpick">Cancel</button></div>';
    if (s.pick && s.pick.id === st.id && s.pick.kind === 'deadline') { how += timeActs; timeActs = ''; }
    if (how) h += '<section class="rw-box" aria-labelledby="ins-do"><h3 class="sr" id="ins-do">What to do</h3>' + how + '</section>';
    /* More for this step: what's needed now and then. The facts and the timing here; history, corrections and notes below. */
    var facts = [t.id === 'confirm' ? '' : esc(T.nameOf(t)) + (T.hintOf(t) ? ': ' + esc(T.hintOf(t)) : ''), st.fields.expect ? 'Usually takes ' + esc(st.fields.expect) + '.' : '', bar ? 'Started ' + esc(U.when(a.started.at)) + (a.started.by ? ' by ' + esc(nameOf(ctx, a.started.by)) : '') + '.' : '', st.must ? 'This step must be done. It can\'t be marked N/A.' : ''].filter(Boolean);
    var more = (facts.length ? '<ul class="rw-facts small">' + facts.map(function (y) { return '<li>' + y + '</li>'; }).join('') + '</ul>' : '');

    /* Record the result: evidence to type before Done, what was recorded, and Fill in for values known later. */
    var recFields = R.evidenceFor(r, st, R.fieldsOf(r, st), map).list, editable = T.editable(t), showRec = recordShown(ctx, r, map, st.id);
    var dr = (ctx.stepDraft && ctx.stepDraft(st.id)) || { record: {}, fields: {}, note: '' };
    var valueOf = function (d) { return evidenceDefault(ctx, r, st, d); };
    var recBody = '';
    if (s.pick && s.pick.id === st.id && s.pick.kind === 'fields') {
      /* Choices made in this form but not saved yet (an action) decide which other fields and evidence it shows. Evidence
         starts from the step's draft (typed before Fill in opened), so saving the form never drops that typing. */
      /* One source for what's shown and which fields are drawn: the step's draft (typed or chosen), over Fill in's latest
         choices for this folder and run, over what the run says. */
      var fd = s.fieldsDraft && s.fieldsDraft.id === st.id && s.fieldsDraft.key === draftKeyOf(ctx) && s.fieldsDraft.fs === ctx.fsKey ? s.fieldsDraft.values : {}, draft = Object.assign({}, fd);
      Object.keys(dr.fields || {}).forEach(function (k) { if (/^fld-/.test(k)) draft[k.slice(4)] = dr.fields[k]; });
      var eff = R.fieldsOf(r, st), own = (r.fields || {})[st.id] || {}, eff2 = Object.assign({}, eff, draft), recFields2 = P ? [] : R.evidenceFor(r, st, eff2, map).list.filter(function (d) { return !d.system; });
      /* A Jira issue type or status the team's workflows don't have says why beside its box, as soon as it's chosen. */
      var jf = V.jiraFill && !P ? V.jiraFill(r, st, eff2) : null, jid = 'jwhy-' + st.id;
      recBody = '<div class="pick record" data-scope="fields:' + esc(st.id) + '">' + (P ? '' : staleNote(r, st)) + '<span class="small">Fill in or correct this step\'s values for ' + (P ? 'practice' : 'this run') + '. Leave anything you don\'t know yet.</span>' + ferr(s, st.id) +
        T.relevant(t, eff2).concat(jf && T.relevant(t, eff2).indexOf(jf.field) < 0 && T.editable(t).indexOf(jf.field) >= 0 ? [jf.field] : []).filter(function (f) { return !(f === 'carry' && PF.links.has(st)); }).map(function (f) { var d = T.fieldDef(t, f), mine = jf && jf.field === f; return fieldInput('fld-' + f, d, dr.fields['fld-' + f] != null ? dr.fields['fld-' + f] : eff2[f] || '', 'save-fields', st.id, st.fields[f] && own[f] != null ? ' (checklist says: ' + st.fields[f] + ')' : '', mine ? jid : errFor(s, st.id, 'fld-' + f), gField(t, f, eff2)) + (mine ? '<p class="ferr" id="' + esc(jid) + '">' + esc(jf.why) + '</p>' : ''); }).join('') +
        (recFields2.length ? '<span class="small" style="margin-top:4px">Evidence</span>' + recFields2.map(function (d) { return fieldInput('rec-' + d.name, d, dr.fields['rec-' + d.name] != null ? dr.fields['rec-' + d.name] : dr.record['rec-' + d.name] != null ? dr.record['rec-' + d.name] : valueOf(d), 'save-fields', st.id, d.required ? ' (required to check it)' : '', errFor(s, st.id, 'rec-' + d.name), gRecord(t, d, eff2)); }).join('') : '') +
        '<span class="row"><button class="btn" data-act="save-fields" data-id="' + esc(st.id) + '">Save</button><button class="mini" data-act="unpick">Cancel</button></span></div>';
    } else if (showRec) {
      var search = R.isSearchStep(st) && !P;
      recBody = '<div class="pick record" data-scope="record:' + esc(st.id) + '">' + (search ? staleNote(r, st) : '') + ferr(s, st.id) + recFields.filter(function (d) { return !d.system; }).map(function (d) {
        return fieldInput('rec-' + d.name, d, dr.record['rec-' + d.name] != null ? dr.record['rec-' + d.name] : valueOf(d), 'record', st.id, '', errFor(s, st.id, 'rec-' + d.name), gRecord(t, d, R.fieldsOf(r, st)));
      }).join('') + (search && rec && r.state === 'running' ? '<div class="row"><button class="mini" data-act="search-block" data-id="' + esc(st.id) + '">Block with these</button><span class="small">When the results break the rule: blocks the step with them.</span></div>' : '') + '</div>';
    } else if (a && a.values) {
      var vals = '';
      recFields.forEach(function (d) { var v = a.values[d.name]; if (!v) return; if (d.system) { vals += '<span class="fchip rec"><b>' + esc(d.label) + ':</b> ' + esc(String(v).replace(/^sha256:/, '').slice(0, 8)) + '</span>'; return; } vals += d.kind === 'url' && U.safeUrl(v) ? '<a class="fchip rec" href="' + esc(U.safeUrl(v)) + '" target="_blank" rel="noopener noreferrer"><b>' + esc(d.label) + '</b> open</a>' : '<span class="fchip rec"><b>' + esc(d.label) + ':</b> ' + esc(typedOf(d) ? K.valueText(d, v) : v) + (r._invalid && r._invalid['steps.' + st.id + '.values.' + d.name] ? ' <span class="small">' + esc(r._invalid['steps.' + st.id + '.values.' + d.name].why) + '</span>' : '') + '</span>'; });
      if (vals) recBody = '<div class="fields">' + vals + '</div>';
    }
    var finishing = !P && s.answering && s.answering.key === runKey(r) && s.answering.step === st.id;
    var fillIn = rec && r.state === 'running' && !r.paused && !(P && (P.paused || pm.status === 'assumed')) && R.fillOffered(r, map, st, t, !!P) && !(s.pick && s.pick.id === st.id && s.pick.kind === 'fields') ? (finishing
      ? '<span class="row"><button class="mini" data-act="pick" data-kind="fields" data-id="' + esc(st.id) + '" disabled aria-describedby="fillwhy-' + esc(st.id) + '">' + I('edit') + 'Fill in</button><span class="small" id="fillwhy-' + esc(st.id) + '">Finishing the answer…</span></span>'
      : '<button class="mini" data-act="pick" data-kind="fields" data-id="' + esc(st.id) + '">' + I('edit') + 'Fill in</button>') : '';
    if (recBody) h += '<section class="rw-box" aria-labelledby="ins-rec"><h3 class="rw-h3" id="ins-rec">' + (showRec && !(s.pick && s.pick.id === st.id && s.pick.kind === 'fields') ? (recFields.some(function (d) { return d.required; }) ? 'Before you press Done' : 'If you have it') : s.pick && s.pick.id === st.id && s.pick.kind === 'fields' ? 'Fill in' : 'Added to this step') + '</h3>' + recBody + '</section>';
    timeActs += fillIn;
    if (timeActs) more += '<div class="row">' + timeActs + '</div>';
    if (!repsFirst) h += reps;

    /* The actions: Done is the one primary action, kept in reach while long instructions scroll. */
    var acts = '', pick = '', other = '';
    var moreFor = function (html, n, force) { var k = 'rw-more:' + st.id; return '<details class="rw-more" data-disc="' + esc(k) + '"' + (force || (s.disc || {})['rw-more:' + st.id] ? ' open' : '') + '><summary>More for this step' + (n ? '<span class="small"> · ' + n + '</span>' : '') + '</summary><div class="rw-more-in">' + html + '</div></details>'; };
    if (P) {
      /* Practice: Done (or Done without it, when evidence is asked for), Not needed, Uncheck; and Run from here. */
      var pfill = s.pick && s.pick.id === st.id && s.pick.kind === 'fields', live = work && !P.paused && pm.status !== 'assumed';
      if (live && (!a || a.s === 'open' || a.s === 'recheck')) {
        if (pfill) acts += '<button class="btn go" disabled aria-describedby="donewhy-' + esc(st.id) + '">' + I('check') + 'Done</button><span class="small rw-why-off" id="donewhy-' + esc(st.id) + '">Save or cancel Fill in first.</span>';
        else acts += '<button class="btn go" data-act="' + (showRec ? 'record' : 'toggle') + '" data-id="' + esc(st.id) + '">' + I('check') + (pm.simulated === 'linked' ? 'Mark done for practice' : 'Done') + '</button>';
        /* Whenever the step asks for something (required evidence, or a Jira transition the workflow refuses). */
        if (!pfill && pm.ask) acts += '<button class="btn" data-act="pr-ev-skip" data-id="' + esc(st.id) + '">Done without it</button>';
        if (!st.must) other += '<button class="mini" data-act="na" data-id="' + esc(st.id) + '">Not needed</button>';
      } else if (live && a.s === 'na') acts += '<button class="btn" data-act="clear" data-id="' + esc(st.id) + '">Undo Not needed</button>';
      else if (live && a.s === 'done') acts += '<button class="mini" data-act="toggle" data-id="' + esc(st.id) + '">Uncheck</button>';
      var from = P.from && P.from.id === st.id;
      if (!from && pm.status !== 'hidden' && !P.paused) other += '<button class="mini" data-act="pr-from" data-id="' + esc(st.id) + '">Run from here</button>';
      acts += elseMenu(ctx, other);
      if (acts) h += '<div class="rw-act" role="group" aria-label="Answer this step for practice"><div class="row">' + acts + '</div></div>';
      if (more) h += moreFor(more, '', false);
      return h + '</div></div></section>';
    }
    var reread = !rec && work && R.rereadable(r, st.id);
    if ((rec || reread) && work) {
      if (!a || a.s === 'open' || a.s === 'recheck') {
        var filling = s.pick && s.pick.id === st.id && s.pick.kind === 'fields';
        if (t.id !== 'run.process' && t.id !== 'for.each' && filling) acts += '<button class="btn go" disabled aria-describedby="donewhy-' + esc(st.id) + '">' + I('check') + 'Done</button><span class="small rw-why-off" id="donewhy-' + esc(st.id) + '">Save or cancel Fill in first.</span>';
        /* While the Done differently form is open, its button is the answer: a second solid Done beside it is a wrong press. */
        else if (t.id !== 'run.process' && t.id !== 'for.each' && !(cf && cf.mode === 'differently')) {
          var check = missing.length ? 'Check without ' + (missing.length === 1 ? missing[0] : 'those details') : 'Done';
          /* With a detail blank, setting it is the main way on; checking without it is the quieter one. */
          acts += '<button class="btn' + (missing.length ? '' : ' go') + '" data-act="' + (showRec ? 'record' : 'toggle') + '" data-id="' + esc(st.id) + '"' +
            (missing.length ? ' aria-describedby="rw-missing-details"' : '') + '>' + I('check') + esc(check) + '</button>';
        }
        if (t.id !== 'run.process' && t.id !== 'for.each' && !filling && !reread) other += '<button class="mini" data-act="corr-open" data-mode="differently" data-id="' + esc(st.id) + '"' + (cf && cf.mode === 'differently' ? ' aria-expanded="true"' : '') + '>Done differently</button>';
        if (!reread) other += '<button class="mini" data-act="pick" data-kind="block" data-id="' + esc(st.id) + '">Blocked, I can\'t do it yet</button>';
        if (!st.must && !reread) other += '<button class="mini" data-act="na" data-id="' + esc(st.id) + '">N/A, not needed this time</button>';
        acts += elseMenu(ctx, other);
      } else if (a.s === 'blocked') acts += '<button class="btn" data-act="clear" data-id="' + esc(st.id) + '">Unblock</button>';
      else if (a.s === 'na') acts += '<button class="btn" data-act="clear" data-id="' + esc(st.id) + '">Undo N/A</button>';
      else if (a.s === 'done' && t.id !== 'run.process' && t.id !== 'for.each') acts += '<button class="mini" data-act="toggle" data-id="' + esc(st.id) + '">Uncheck</button>';
      if (s.pick && s.pick.id === st.id && s.pick.kind === 'block') pick = '<div class="pick" data-scope="block:' + esc(st.id) + '">What\'s wrong? ' + BLOCK_REASONS.map(function (y) { return '<button class="chipbtn" data-act="block" data-id="' + esc(st.id) + '" data-reason="' + esc(y) + '">' + esc(y) + '</button>'; }).join('') + '<label class="sr" for="pick-input">Why it\'s blocked</label><input id="pick-input" class="rw-in" placeholder="or type a reason, then Enter" maxlength="120" data-enter="block" data-id="' + esc(st.id) + '"><button class="mini" data-act="unpick">Cancel</button></div>';
    }
    if (acts || pick) h += '<div class="rw-act" role="group" aria-label="Answer this step">' + (acts ? '<div class="row">' + acts + '</div>' : '') + pick + '</div>';

    /* Done differently: what happened, said with the answer (or after it), and the correction that went with it if any. */
    if (cf && cf.mode === 'differently') h += composer(ctx, r, map, x, cf);
    else if (rec && !r.paused && R.phaseOpen(r, map, x.phaseIndex) && a && a.s === 'done' && !a.differently && t.id !== 'run.process' && t.id !== 'for.each') h += '<button class="mini" style="align-self:flex-start" data-act="corr-open" data-mode="differently" data-id="' + esc(st.id) + '">Did it differently? Say how</button>';
    var rows = C.forRun(r, map, { at: true }).filter(function (c) { return c.step === st.id; }), idx = rows.length ? corrByNote(ctx, r.process) : {};
    if (a && a.differently) {
      var linked = rows.filter(function (c) { return c.answer && !c.oneOff; })[0];
      h += '<div class="notice rw-diff" style="margin:0"><span><span class="badge b-diff">Done differently</span> · ' + esc(nameOf(ctx, a.differently.by)) + (a.differently.at ? ' · ' + U.hm(a.differently.at) : '') + '<span class="rw-diff-t">' + esc(a.differently.note) + '</span></span><span class="row">' +
        (linked ? '<button class="mini" data-act="goto-corr" data-id="corr-' + esc(PF.search.noteKey(linked.id, linked.noteAt || 1)) + '">View correction</button>' : '') + (rec && !r.paused && a.s === 'done' && R.phaseOpen(r, map, x.phaseIndex) ? '<button class="mini" data-act="toggle" data-id="' + esc(st.id) + '">Change answer</button>' : '') + '</span></div>';
    }
    /* Earlier answers: who, when, values and reasons; older ones from the run's history files on request. */
    /* Each 20 at a time (2.11), in its own order: Earlier answers newest first, Archived answers oldest first. */
    var rk = runKey(r) + ':' + st.id;
    if (a && a.history && a.history.length) more += '<details data-disc="ans:' + esc(st.id) + '"' + ((s.disc || {})['ans:' + st.id] ? ' open' : '') + '><summary class="small" style="cursor:pointer">Earlier answers (' + a.history.length + ')</summary>' + K.list(s, 'ans:' + rk, answerRows(a.history.slice().reverse()), { page: 20, keyOf: function (x) { return x.k; }, focusOf: function (k) { return K.byId('ans-' + st.id + '-' + K.domKey(k)); },
      draw: function (shown) { return '<ul class="tnotes" style="margin-top:8px">' + shown.map(function (x) { var y = x.y;
      return '<li id="' + esc('ans-' + st.id + '-' + K.domKey(x.k)) + '" tabindex="-1">' + avatar(ctx, y.by) + '<div><div class="meta">' + esc(nameOf(ctx, y.by)) + ' · ' + esc(U.when(y.at)) + '</div><div>' + esc({ done: 'Done', na: 'N/A', blocked: 'Blocked', recheck: 'Needed a re-check' }[y.s] || y.s) + (y.reason ? ': ' + esc(y.reason) : '') + (y.values ? ' · ' + esc(Object.keys(y.values).map(function (k) { return k + ' ' + y.values[k]; }).join(', ')) : '') + (y.differently ? ' · done differently: ' + esc(y.differently.note) : '') + '</div></div></li>';
    }).join('') + '</ul>'; } }) + '</details>';
    var arch = s.archive[runKey(r)];
    if (arch) { var mine = arch.filter(function (y) { return y.kind === 'answer' && y.step === st.id; }); if (mine.length) more += '<details open><summary class="small">Archived answers (' + mine.length + ')</summary>' + K.list(s, 'arch:' + rk, answerRows(mine), { page: 20, keyOf: function (x) { return x.k; }, focusOf: function (k) { return K.byId('arch-' + st.id + '-' + K.domKey(k)); },
        draw: function (shown) { return '<ul class="tnotes">' + shown.map(function (x) { var y = x.y; return '<li id="' + esc('arch-' + st.id + '-' + K.domKey(x.k)) + '" tabindex="-1">' + avatar(ctx, y.by) + '<div><div class="meta">' + esc(nameOf(ctx, y.by)) + ' · ' + esc(U.when(y.at)) + '</div><div>' + esc(y.s) + (y.reason ? ': ' + esc(y.reason) : '') + '</div></div></li>'; }).join('') + '</ul>'; } }) + '</details>';
      /* Archived records this copy refused (a newer Flightdeck's) are counted, never hidden. */
      var nr = (arch.refused || []).length; if (nr) more += '<p class="small">' + nr + ' archived record' + (nr === 1 ? ' needs' : 's need') + ' a newer Flightdeck. This copy leaves ' + (nr === 1 ? 'it' : 'them') + ' alone.</p>'; }
    else if (a && a.history && a.history.length >= 10) more += '<button class="mini" style="align-self:flex-start" data-act="load-history">Show older answers</button>';

    /* The note a search or a save showed you (2.11), found again by its whole content after a newer read: an ordinary note
       is kept in the thread below, a correction, fix or map note in Corrections. */
    var ns = s.noteShown && s.noteShown.run === runKey(r) && s.noteShown.step === st.id ? s.noteShown : null, nsAny = ns ? PF.search.noteFind(r._notes || [], ns) : null;
    var nsCorrKind = !!nsAny && (nsAny.n.kind === 'correction' || nsAny.n.kind === 'fix' || nsAny.n.kind === 'map');
    var nsHit = nsAny && !nsCorrKind && nsAny.n.step === st.id ? nsAny : null, nsCorr = nsAny && nsCorrKind ? nsAny : null;
    var nhAny = s.noteHeld && s.noteHeld.run === runKey(r) && s.noteHeld.step === st.id ? PF.search.noteFind(r._notes || [], s.noteHeld) : null;
    var nhCorr = nhAny && (nhAny.n.kind === 'correction' || nhAny.n.kind === 'fix' || nhAny.n.kind === 'map'), nh = nhAny && !nhCorr ? nhAny : null;
    var ci = rows.length ? corrItems(rows) : [];
    /* Notes, with attachments; anyone who has said who they are can add one. */
    /* Corrections to this step from this run, then Correct this step (anyone who has said who they are, whatever the run's state). */
    more += '<section class="rw-box rw-corr" aria-labelledby="ins-corr"><div class="row between"><h3 class="rw-h3" id="ins-corr">Corrections' + (rows.length ? ' · ' + rows.length : '') + '</h3>' +
      (s.me && !(cf && cf.mode === 'correct') ? '<button class="mini" data-act="corr-open" data-mode="correct" data-id="' + esc(st.id) + '" title="If the checklist was wrong or unclear here, correct it. The team reviews corrections on the checklist&#39;s page.">' + I('edit') + 'Correct this step</button>' : '') + '</div>' +
      (rows.length ? K.list(s, 'rcorr:' + rk, ci, { page: 20, hold: false, keep: [nsCorr ? nsCorr.key : null, nhCorr ? nhAny.key : null, oneOffHeld(s, r, ci)].filter(isKey), keptLabel: nsCorr ? 'Shown because you opened it' : 'You\'re on this one', keyOf: function (x) { return x.k; }, focusOf: corrFocus,
        draw: function (shown) { return '<ul class="corrlist">' + shown.map(function (x) { return corrRow(ctx, x.c, corrOf(idx, r, x.c), { withdraw: true, domId: x.dom, run: r }); }).join('') + '</ul>'; } }) : '') +
      (cf && cf.mode === 'correct' ? composer(ctx, r, map, x, cf) : '') + '</section>';
    /* The newest 20 notes, with Show earlier above them (2.11). A note is its id and where it stands among the notes sharing
       that id (PF.search.noteAt), so notes that share an id are told apart. The note a search or a save showed you is drawn
       wherever it sorts, under From earlier, found again by its whole content after a newer read; gone, the line says so. */
    var ats = PF.search.noteAts(r._notes || []), notes = [];
    (r._notes || []).forEach(function (n, i) { if (n.step === st.id && n.kind !== 'correction' && n.kind !== 'fix' && n.kind !== 'map') notes.push({ n: n, key: PF.search.noteKey(n.id, ats[i]) }); });
    var fl = s.flash && s.flash.note && s.flash.note.run === runKey(r) ? PF.search.noteFind(r._notes || [], s.flash.note) : null, flashKey = fl ? fl.key : null, tn = function (key) { return noteDomId(st.id, key); };
    var noteLi = function (x) {
      var n = x.n, made = (r.followUps || []).some(function (f) { return f.from === n.id; });
      PF.perf.add('note.row');
      return '<li id="' + esc(tn(x.key)) + '" tabindex="-1"' + (flashKey === x.key ? ' class="flash"' : '') + '>' + avatar(ctx, n.by) + '<div><div class="meta">' + esc(nameOf(ctx, n.by)) + ' · ' + U.hm(n.at) + '</div><div>' + U.mdInline(n.text) + '</div>' +
        attachments(ctx, n.id, n.files, n.fileInfo, 'note', r, n) +
        (rec && r.state === 'running' && n.text ? (made ? '<span class="small">Follow-up added</span>' : '<button class="linkish" data-act="add-followup" data-text="' + esc(n.text.slice(0, 300)) + '" data-step="' + esc(st.id) + '" data-from="' + esc(n.id) + '">Make it a follow-up</button>') : '') + '</div></li>';
    };
    more += '<section class="rw-box rw-notes" aria-labelledby="ins-notes"><h3 class="rw-h3" id="ins-notes">' + (R.solo(r) ? 'Notes' : 'Team notes') + (notes.length ? ' · ' + notes.length : '') + '</h3>' +
      (ns && !nsAny && ns.anchor != null ? '<p class="small tn-gone" role="status">That note isn\'t in this run anymore.</p>' : '') +
      (notes.length ? K.list(s, 'notes:' + rk, notes, { page: 20, tail: true, hold: false, keyOf: function (x) { return x.key; }, focusOf: function (k) { return K.byId(tn(k)); }, keep: [nsHit ? nsHit.key : null, nh && nh.n.step === st.id ? nh.key : null].filter(isKey), keptLabel: 'From earlier',
        gap: function (n) { return n.toLocaleString('en-US') + (n === 1 ? ' note' : ' notes') + ' between'; },
        draw: function (shown) { return '<ul class="tnotes">' + shown.map(noteLi).join('') + '</ul>'; } }) : '');
    if (s.me) {
      var pend = ctx.attachments(runKey(r), st.id), ack = s.noteAck && s.noteAck.key === runKey(r) && s.noteAck.step === st.id;
      more += '<div class="compose" data-drop="note" data-id="' + esc(st.id) + '">' + ferr(s, 'note:' + st.id) + '<label class="small" for="note-text">Add a note</label><textarea id="note-text" data-draft-kept maxlength="2000" rows="3"' + (s.fieldErr && s.fieldErr.id === 'note:' + st.id ? ' aria-invalid="true" aria-describedby="ferr-note:' + esc(st.id) + '"' : '') + ' placeholder="' + (R.solo(r) ? 'What you noticed' : 'What the team should know') + '. Drop, paste or attach files.">' + esc(dr.note || '') + '</textarea>' +
        pendingList(ctx, pend, 'note:' + st.id) +
        '<div class="row"><button class="btn primary" data-act="add-note" data-id="' + esc(st.id) + '">Add note' + (pend.length ? ' with ' + pend.length + ' file' + (pend.length === 1 ? '' : 's') : '') + '</button><label class="btn" for="note-file">' + I('clip') + 'Attach</label><input type="file" id="note-file" accept="' + esc(A.ACCEPT) + '" multiple class="sr" aria-describedby="att-help">' +
        (ack ? '<span class="small rw-ack" role="status">' + I('check') + 'Note added to this step.</span>' : '') + '</div>' +
        (pend.length ? '<p class="small" id="att-help">' + ATT_HELP + '</p>' : '<span class="sr" id="att-help">' + ATT_HELP + '</span>') + '</div>';
    }
    more += '</section>';
    /* It opens by itself on what someone was brought to, or left unfinished, in it. */
    var kept = (cf && cf.mode === 'correct') || !!ns || !!nhAny || (flashKey && notes.some(function (y) { return y.key === flashKey; })) || !!String(dr.note || '').trim() || (s.fieldErr && s.fieldErr.id === 'note:' + st.id) || (s.me && ctx.attachments(runKey(r), st.id).length) || (s.noteAck && s.noteAck.key === runKey(r) && s.noteAck.step === st.id);
    var have = [notes.length ? notes.length + ' note' + (notes.length === 1 ? '' : 's') : '', rows.length ? rows.length + ' correction' + (rows.length === 1 ? '' : 's') : '', a && a.history && a.history.length ? a.history.length + ' earlier answer' + (a.history.length === 1 ? '' : 's') : ''].filter(Boolean).join(' · ');
    return h + other0 + moreFor(more, have, kept) + '</div></div></section>';
  }

  /* ---------- the checklist ---------- */
  /* Day timeline, follow-ups and reports, in the header's More. */
  function utilities(ctx, r, schedN, lateN) {
    var s = ctx.state, fus = (r.followUps || []).length, h = '';
    if (schedN) h += '<button type="button" class="mini" data-act="timeline" aria-expanded="' + !!s.timeline + '">' + I('timeline') + 'Day timeline <span class="val">' + schedN + (lateN ? ', ' + lateN + ' late' : '') + '</span></button>';
    h += '<button type="button" class="mini" data-act="run-fu" aria-expanded="' + !!s.fuOpen + '">' + I('flag') + 'Follow-ups <span class="val">' + fus + '</span></button>';
    return h;
  }
  /* The day at a glance: every step and gate with a clock time or an "after start" due time, in order. */
  function timeline(ctx, r, map, items) {
    if (!ctx.state.timeline || !items.length) return '';
    return '<section class="rw-panel" id="rw-timeline" aria-label="Day timeline" tabindex="-1"><div class="row between"><h2 class="rw-h2">Day timeline</h2><button type="button" class="mini" data-act="timeline">Hide</button></div><ol class="timeline">' + items.map(function (it) {
      return '<li data-s="' + esc(it.status.replace(/\W+/g, '-')) + '"><span class="tl-time">' + U.hm(new Date(it.ms).toISOString()) + '</span><button class="link" data-act="goto" data-id="' + (it.what === 'gate' ? 'gate-' : 'step-') + esc(it.id) + '">' + esc(it.title) + '</button><span class="small">' + esc(it.phase) + ' · ' + esc((it.kind === 'at' ? 'starts' : 'due') + (SCHED_WORD[it.status] ? ' · ' + SCHED_WORD[it.status] : '')) + '</span></li>';
    }).join('') + '</ol></section>';
  }
  function followUps(ctx, r, rec) {
    if (!ctx.state.fuOpen) return '';
    var xs = PF.followups.forRun(fuList(ctx), r);
    return '<section class="rw-panel" id="rw-fu" aria-label="Follow-ups" tabindex="-1"><div class="row between"><h2 class="rw-h2">Follow-ups</h2><button type="button" class="mini" data-act="run-fu">Hide</button></div>' + (xs.length ? '<ul class="fulist">' + xs.map(function (x) { return fuRow(ctx, x, { remove: rec }); }).join('') + '</ul>' : '<p class="small">None yet. ' + (rec ? 'Make one from a note on a step, or when you finish the run.' : 'The person checking off steps adds them.') + '</p>') + '</section>';
  }
  /* ---------- What became of follow-ups (PF.followups) ---------- */
  var FU_PILL = { open: 'open', done: 'passed', ticket: 'waived', moved: 'waived', wont: 'locked' };
  var FU_FORM = { done: 'Done', ticket: 'Moved to a ticket', moved: 'Moved to another run', wont: 'Won\'t do' };
  /* Every follow-up with where it stands: from the app (worked out once per redraw) or here. */
  function fuList(ctx) { return ctx.followUps ? ctx.followUps() : PF.followups.list(ctx.data.runs, ctx.data.fuDecisions || []); }
  function fuPill(x) { return '<span class="pill ' + (x.tie ? 'review' : FU_PILL[x.status] || 'open') + '">' + esc(x.label) + '</span>'; }
  /* What became of it, with who and when; links stay http(s), runs and plans open in the app. */
  function fuDecided(ctx, x) {
    var d = x.decision;
    if (x.tie) return '<div class="small fu-dec">Two people decided at once. Decide again.</div>';
    if (!d) return '';
    var link = d.link ? '<a href="' + esc(U.safeUrl(d.link)) + '" target="_blank" rel="noopener noreferrer">' + esc(d.link) + '</a>' : '', what;
    if (d.status === 'open') what = 'Reopened';
    else if (d.status === 'done') what = 'Done' + (d.note ? ': ' + esc(d.note) : '') + (link ? ' · ' + link : '');
    else if (d.status === 'ticket') what = 'Moved to ' + (d.ticket ? '<span class="cat">' + esc(d.ticket) + '</span>' : link);
    else if (d.status === 'moved') {
      var to = '';
      if (d.to && d.to.run) { var tr = ctx.findRun ? ctx.findRun(d.to.run) : null; to = tr ? '<button class="linkish" data-act="open-run" data-id="' + esc(d.to.run) + '">' + esc(tr.title) + '</button>' : esc(d.to.run); }
      else if (d.to && d.to.plan) { var pl = (ctx.data.plans || []).filter(function (q) { return q.id === d.to.plan; })[0]; to = pl ? '<button class="linkish" data-act="review-plan" data-id="' + esc(pl.id) + '">' + esc(pl.title) + '</button> (planned)' : 'a planned run'; }
      what = 'Moved to ' + (to || link) + (to && link ? ' · ' + link : '');
    } else what = 'Won\'t do: ' + esc(d.reason);
    return '<div class="small fu-dec">' + what + ' · ' + esc(nameOf(ctx, d.by)) + ' · ' + esc(U.day(d.at)) + '</div>';
  }
  /* One follow-up: what it is, where it stands, and what anyone on the team can say became of it. opts: run (link to its run),
     age (how long it's been open), remove (the recorder's Remove). */
  function fuRow(ctx, x, opts) {
    opts = opts || {};
    var st = ctx.state, f = x.f, me = st.me, pick = st.fuPick && st.fuPick.key === x.key ? st.fuPick : null, days = PF.followups.ageDays(x, ctx.now());
    var meta = [];
    /* A name and an age stay whole when the line wraps. */
    if (x.owner) meta.push('<span class="fu-bit">' + esc(nameOf(ctx, x.owner)) + '</span>');
    if (opts.run) meta.push((x.test ? 'Test run · ' : '') + '<button class="linkish" data-act="open-run" data-id="' + esc(x.runKey) + '">' + esc(x.runTitle) + '</button>');
    if (opts.age && x.status === 'open') meta.push('<span class="fu-bit">' + (days === 0 ? 'added today' : 'open ' + days + ' day' + (days === 1 ? '' : 's')) + '</span>');
    var h = '<li class="fu' + (opts.removed ? ' fu-gone' : '') + '" id="fu-' + esc(x.key.replace(/\//g, '--')) + '"><div class="fu-main"><span class="fu-text" id="' + esc(fuTextId(x.key)) + '" tabindex="-1">' + esc(f.text) + (f.ticket ? ' <span class="cat">' + esc(f.ticket) + '</span>' : '') + '</span>' + (opts.removed ? '' : fuPill(x)) +
      (meta.length ? '<span class="small fu-meta">' + meta.join(' · ') + '</span>' : '') + '</div>' + (opts.removed ? '' : fuDecided(ctx, x));
    /* A row kept for its open form (2.11) says when it no longer matches: someone decided it, or it left the folder. */
    if (opts.removed) h += '<p class="small fu-kept" role="note"><b>Removed elsewhere.</b> This follow-up isn\'t in the folder anymore, so what you typed can\'t be saved. Copy it if you need it.</p>';
    else if (pick && x.status !== 'open' && x.decision) h += '<p class="small fu-kept" role="note"><b>No longer open:</b> ' + esc(PF.followups.LABEL[x.status].toLowerCase()) + ' by ' + esc(nameOf(ctx, x.decision.by)) + '</p>';
    var acts = '';
    if (opts.removed) { if (pick && opts.actions !== false) h += fuForm(ctx, x, pick.status, true); return h + '</li>'; }
    if (opts.actions !== false && me && x.decidable) {
      if (x.status === 'open') {
        var say = function (k) {
          var on = !!pick && pick.status === k;
          return '<button class="mini" data-act="fu-pick" data-id="' + esc(x.key) + '" data-status="' + k + '" aria-expanded="' + on + '"' + (on ? ' aria-controls="' + PF.followups.formId(x.key) + '-form"' : '') + '>' + FU_FORM[k] + '</button>';
        };
        /* Done is what usually became of it (4.6). The other three are one press further, and stay open while one is filled in. */
        var other = 'fu-else:' + x.key, shown = (st.disc || {})['fu-else:' + x.key] || (!!pick && pick.status !== 'done');
        acts = say('done') + '<details class="fin-else" data-disc="' + esc(other) + '"' + (shown ? ' open' : '') + '><summary>Something else</summary><div class="row">' + say('ticket') + say('moved') + say('wont') + '</div></details>';
      }
      if (x.status !== 'open' || x.tie) acts += '<button class="mini" data-act="fu-reopen" data-id="' + esc(x.key) + '"' + (st.fuSaving && st.fuSaving[x.key] ? ' disabled' : '') + '>Reopen</button>';
    }
    if (opts.remove) acts += '<button class="mini" data-act="remove-followup" data-id="' + esc(f.id) + '" aria-label="Remove follow-up: ' + esc(f.text) + '">Remove</button>';
    if (acts) h += '<div class="row fu-acts" role="group" aria-label="' + esc('What became of it: ' + f.text) + '">' + acts + '</div>';
    if (pick && opts.actions !== false) h += fuForm(ctx, x, pick.status);
    return h + '</li>';
  }
  /* The form for one decision. Its element IDs belong to this follow-up (PF.followups.formId), so a box typed in for one
     follow-up is never carried into another's form. Labels above boxes, errors next to their box. */
  function fuForm(ctx, x, status, removed) {
    var st = ctx.state, saving = !!(st.fuSaving && st.fuSaving[x.key]), base = PF.followups.formId(x.key);
    var box = function (part, label, attrs, hint) {
      var id = base + '-' + part, bad = st.fieldErr && st.fieldErr.id === id, desc = [hint ? id + '-hint' : '', bad ? 'ferr-' + id : ''].filter(Boolean).join(' ');
      return '<label class="field" for="' + id + '">' + label + '<input id="' + id + '" ' + attrs + (bad ? ' aria-invalid="true"' : '') + (desc ? ' aria-describedby="' + desc + '"' : '') + ' data-enter="fu-save" data-id="' + esc(x.key) + '"></label>' + (hint ? '<span class="small" id="' + id + '-hint">' + hint + '</span>' : '') + ferr(st, id);
    };
    var h = '<div class="fu-form" id="' + base + '-form" role="group" aria-labelledby="' + base + '-h"><p class="fu-form-h" id="' + base + '-h"><b>' + FU_FORM[status] + '</b><span class="sr">: ' + esc(x.text) + '</span></p>';
    if (status === 'done') h += box('link', 'Link (optional)', 'type="url" maxlength="500" placeholder="https://"', 'Where the work is: a merged pull request, a page, a message.') + box('note', 'Note (optional)', 'maxlength="300"');
    else if (status === 'ticket') h += box('ticket', 'Ticket key or link', 'maxlength="500" placeholder="ABC-123" autocomplete="off"');
    else if (status === 'moved') {
      var toId = base + '-to', bad = st.fieldErr && st.fieldErr.id === toId, pick = st.fuPick && st.fuPick.key === x.key ? st.fuPick : {}, to = pick.to || null;
      var dest = movedTo(ctx, x), chosen = to ? dest.filter(function (it) { return it.v === to.v; })[0] : null, gone = to && !chosen ? destGone(ctx, to) : null;
      /* A run whose file left the folder is still listed (its last copy stays on screen), but chosen, it's said to be gone. */
      if (chosen && (st.missing || {})[to.v]) { gone = destGone(ctx, to, true); dest = dest.filter(function (it) { return it !== chosen; }); }
      /* The chosen destination is drawn whatever Find shows, and, once a newer read has ended, started or removed it, as it
         was, marked; Save sends it as chosen (2.10 checks only that it's a run or plan reference). The saved default stays
         None, so a choice not saved yet is still unsaved work (the page puts it back after each draw). */
      var ms = K.select(st, toId, dest, '', { attrs: bad ? ' aria-invalid="true" aria-describedby="ferr-' + toId + '"' : (gone ? ' aria-describedby="' + toId + '-gone"' : ''), keep: to ? [to.v] : [], cur: to ? to.v : '', noun: 'run or plan', group: function (it) { return it.g; },
        lead: '<option value="">None: I\'ll paste a link</option>' + (gone ? '<option value="' + esc(to.v) + '">' + esc(to.t + ' (' + gone.mark + ')') + '</option>' : '') });
      h += ms.box + '<label class="field" for="' + toId + '">The run or plan it moved to' + ms.select + '</label>' + ms.more + (gone ? '<p class="small fu-gone-to" id="' + toId + '-gone" role="note">' + esc(gone.line) + '</p>' : '') + ferr(st, toId) +
        box('link', 'Or a link (optional)', 'type="url" maxlength="500" placeholder="https://"');
    } else if (status === 'wont') h += box('reason', 'Why won\'t it be done?', 'maxlength="300"', 'Everyone who opens the run sees this.');
    /* A follow-up removed by a newer read can't be decided: what was typed can be copied, and the form closed. */
    if (removed) return h + '<div class="row"><button class="btn" data-act="fu-copy" data-id="' + esc(x.key) + '">Copy my text</button><button class="mini" data-act="fu-cancel" data-id="' + esc(x.key) + '">Cancel</button></div></div>';
    return h + '<div class="row"><button class="btn primary" data-act="fu-save" data-id="' + esc(x.key) + '"' + (saving ? ' disabled' : '') + '>' + (saving ? 'Saving…' : 'Save') + '</button><button class="mini" data-act="fu-cancel" data-id="' + esc(x.key) + '">Cancel</button></div></div>';
  }
  /* Where a follow-up can move to (2.11): running runs and undecided plans, as K.select items. In this order, so the first 50
     are the likeliest: running runs of the same checklist, then other running runs, newest first, then plans, soonest
     first. Find matches a run or plan by its title, key and checklist. */
  function movedTo(ctx, x) {
    var runs = (ctx.data.runs || []).filter(function (r) { return r.state === 'running' && !(r.process === x.process && r.id === x.run); }), plans = (ctx.data.plans || []).filter(function (p) { return !p._status && !p._decidedEarlier && /^[\w-]{1,100}$/.test(p.id || ''); });
    var at = function (r) { return String(r.created || ''); }, when = function (p) { var t = typeof p.when === 'string' ? Date.parse(p.when) : NaN; return isNaN(t) ? Infinity : t; };
    runs = runs.slice().sort(function (a, b) { return (a.process === x.process ? 0 : 1) - (b.process === x.process ? 0 : 1) || (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0); });
    plans = plans.slice().sort(function (a, b) { return when(a) - when(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
    return runs.map(function (r) { var t = ctx.processTitle(r.process); return { v: r.process + '/' + r.id, t: r.title, place: t + ' · started ' + U.day(r.created), words: r.process + '/' + r.id + ' ' + t, g: 'Running' }; })
      .concat(plans.map(function (p) { var t = ctx.processTitle(p.process); return { v: 'plan:' + p.id, t: p.title, place: t + (p.when ? ' · ' + U.day(p.when) : ''), words: p.id + ' ' + t, g: 'Planned' }; }));
  }
  /* A chosen destination a newer read took away: how it's marked, and the line under it. */
  function destGone(ctx, to, missing) {
    var plan = /^plan:(.+)$/.exec(to.v);
    if (plan) {
      var pl = (ctx.data.plans || []).filter(function (p) { return p.id === plan[1]; })[0];
      var w = pl && pl._status && pl._status.status === 'declined' ? 'declined' : 'started';
      return pl ? { mark: w, line: w === 'declined' ? 'That plan was declined. Choose where it moved to, or keep it.' : 'That plan has started. Choose where it moved to, or keep it.' } : { mark: 'no longer in the folder', line: 'That plan is no longer in the folder. Saving still records that the work moved there; choose another to change it.' };
    }
    var r = !missing && ctx.findRun ? ctx.findRun(to.v) : null;
    return r ? { mark: 'ended', line: 'That run has ended. Choose where it moved to, or keep it.' } : { mark: 'no longer in the folder', line: 'That run is no longer in the folder. Saving still records that the work moved there; choose another to change it.' };
  }
  /* A follow-up's text, which Show more and focus go to: fu-t- and its key as it is (process/run/id). The key's slashes keep it
     apart from every row's id (fu- and the key with each / as --, which has none) and from every other follow-up's (code
     review round 18). */
  function fuTextId(key) { return 'fu-t-' + key; }
  /* A list of follow-ups a page at a time (2.11): K.list over the rows shown, keeping the one whose form is open wherever it
     is, even when the chip or Find leaves it out (drawn after the list, marked), and from its snapshot when a newer read
     removed it. id: the list's paging id; page: its size. */
  function fuPaged(ctx, id, items, all, o) {
    var st = ctx.state, pick = st.fuPick, key = pick && pick.key, opts = { run: true, age: true };
    var just = st.justShown && st.justShown.lists && st.justShown.lists[id];
    var outside = just && just !== key && !items.some(function (x) { return x.key === just; }) ? all.filter(function (x) { return x.key === just; }) : [];
    var row = function (x) { return fuRow(ctx, x, opts); };
    var h = K.list(st, id, items, { draw: function (shown) { return '<ul class="fulist">' + shown.map(row).join('') + '</ul>'; }, keyOf: function (x) { return x.key; },
      focusOf: function (k) { return K.byId(fuTextId(k)); }, page: o && o.page, outside: outside, keep: key ? [key] : [], empty: '' });
    if (!key || items.some(function (x) { return x.key === key; })) return h;
    var x = all.filter(function (y) { return y.key === key; })[0];
    if (!x && !pick.snap) return h;
    return h + '<p class="small kept-h">You\'re editing this one</p><ul class="fulist">' + (x ? row(x) : fuRow(ctx, pick.snap, { run: true, removed: true })) + '</ul>';
  }
  /* Steps outside any track first, then the phase's tracks side by side: parallel work, all finished before the gate. */
  /* A line that stands for several: how many, and Show. key: what it opens in state.unfold. */
  function foldLine(key, mark, words) {
    return '<button type="button" class="rw-line rw-fold" data-act="unfold" data-id="' + esc(key) + '" aria-expanded="false"><span class="rw-mark ' + mark + '" aria-hidden="true">' + (mark === 'd' ? '✓' : '') + '</span><span class="n">' + esc(words) + '</span><span class="e">Show</span></button>';
  }
  /* The rows of a long list (4.3): in the current phase the answered steps at its start fold to one line past 3, and what
     comes after the next 8 folds too. A fold never hides the selected step, or one that needs something. */
  /* past: given for the current phase without tracks; its answered prefix goes there, the side for what happened. */
  function rowsHtml(ctx, r, list, row, fold, key, past) {
    var s = ctx.state, sel = selOf(ctx), a = 0, z = list.length, flash = (s.flash && s.flash.ids) || [];
    var quiet = function (st) { return st.id !== sel && flash.indexOf(st.id) < 0; };
    if (fold) {
      while (a < list.length && quiet(list[a]) && /^(done|na)$/.test(stateOf(r, list[a]))) a++;
      if (past && a) {
        past.push(a > 3 && !s.unfold['done:' + key] ? foldLine('done:' + key, 'd', a + ' done') : '<ul class="steps">' + list.slice(0, a).map(row).join('') + '</ul>');
        list = list.slice(a); z = list.length; a = 0;
      }
      if (a <= 3 || s.unfold['done:' + key]) a = 0;
      if (z - a > 10 && !s.unfold['rest:' + key]) { while (z > a + 8 && quiet(list[z - 1]) && stateOf(r, list[z - 1]) === 'open') z--; if (list.length - z < 3) z = list.length; }
    }
    return (a ? foldLine('done:' + key, 'd', a + ' done') : '') + '<ul class="steps">' + list.slice(a, z).map(row).join('') + '</ul>' + (z < list.length ? foldLine('rest:' + key, '', (list.length - z) + ' more steps') : '');
  }
  function stepsHtml(ctx, r, p, row, map, pi, fold, past) {
    /* Conditions (2.1): steps that aren't needed in this run fold to one quiet line at the end of the phase. */
    var nn = map ? (R.phaseInfo(r, map, pi).notNeeded || []) : [], needed = function (st) { return nn.indexOf(st) < 0; };
    var loose = p.steps.filter(function (st) { return !st.track && needed(st); }), h = loose.length ? rowsHtml(ctx, r, loose, row, fold, p.id, p.tracks && p.tracks.length ? null : past) : '';
    var folded = nn.length ? '<details class="folded not-needed"><summary class="small">' + nn.length + ' step' + (nn.length === 1 ? '' : 's') + ' not needed</summary><ul class="small">' + nn.map(function (st) { return '<li>' + K.stepHtml(st, K.refValue(r, map), false) + ' · ' + esc(R.applies(r, map, pi, st).why.replace(/\^/g, '')) + '</li>'; }).join('') + '</ul></details>' : '';
    if (!p.tracks || !p.tracks.length) return h + folded;
    return h + '<div class="tracks">' + p.tracks.map(function (t) {
      var steps = p.steps.filter(function (st) { return st.track === t.id && needed(st); }), done = steps.filter(function (st) { return R.answered(r, st); }).length;
      var who = K.capJoin(t.roles, function (ro) { return r.roles[ro] ? avatar(ctx, r.roles[ro]) + esc(nameOf(ctx, r.roles[ro])) : esc(ro); }, ', ', 'rw-lane-roles');
      return '<section class="track" aria-labelledby="tr-' + esc(t.id) + '"><div class="track-head"><h3 id="tr-' + esc(t.id) + '">' + esc(t.title) + '</h3><span class="small">' + (who ? who + ' · ' : '') + done + '/' + steps.length + '</span></div>' + rowsHtml(ctx, r, steps, row, fold, p.id + ':' + t.id) + '</section>';
    }).join('') + '<p class="small tracks-note">Finish every track before the gate.</p></div>' + folded;
  }
  /* "5 done · 1 N/A" for a folded phase. */
  function tally(r, p, info) {
    var c = { done: 0, na: 0, other: 0 }, nn = (info && info.notNeeded) || [];
    p.steps.forEach(function (s) { if (nn.indexOf(s) >= 0) return; var a = r.steps[s.id]; if (a && a.s === 'done') c.done++; else if (a && a.s === 'na') c.na++; else c.other++; });
    return [c.done ? c.done + ' done' : '', c.na ? c.na + ' N/A' : '', c.other ? c.other + ' not answered' : '', nn.length ? nn.length + ' not needed' : ''].filter(Boolean).join(' · ');
  }

  /* ---------- Living runs (4.0 slice 2): the run screen's easy actions on to-dos ----------
     A faithful view of the to-dos as every window reads them (PF.todos.view), and one easy action each: add one line under
     the current phase, check one off, say why it won't be done, move or defer it, reopen it. Each writes one request; what
     it says back is the request's status (Queued for the recorder, Waiting for approval), never Done: a row shows Done only
     once the recorder's window applied it. Complex changes (an item's or a step's to-do, delegation) go through the CLI. */
  var TD_STATE = { open: 'Open', done: 'Done', wont: 'Won\'t do', moved: 'Moved' };
  var TD_REQ = { waiting: 'Waiting for approval', queued: 'Waiting for the person checking off steps', held: 'Held', disputed: 'Disputed', declined: 'Declined' };
  function tdView(ctx, r) { return ctx.todoView ? ctx.todoView(r) : null; }
  /* Whether this window may ask anything of the run's to-dos: a person, on a run that hasn't ended and can be changed here. */
  function tdCan(ctx, r) { return !prOf(ctx) && !!(ctx.state && ctx.state.me) && !r.ended && !r._unrunnable && !r.practice; }
  function tdDest(to) { return !to ? '' : to.ticket ? to.ticket : to.run ? to.run : to.link ? to.link : ''; }
  /* The requests not yet landed, by the to-do they change (an addition by its own id), newest last. */
  /* Unsent to-do typing's key and what is kept under it (app.js tdDrafts); a host without them keeps none. */
  function tdKeyOf(ctx, run, at, op) { return ctx.tdDraftKey ? ctx.tdDraftKey(run, at, op) : ''; }
  function tdDraftOf(ctx, key) { return key && ctx.tdDraft ? ctx.tdDraft(key) : null; }
  function tdPending(TV) {
    var out = Object.create(null);
    PF.todos.requestsOf(TV).forEach(function (q) { if (q.landed || q.status === 'applied' || q.status === 'declined') return; (out[q.todo] = out[q.todo] || []).push(q); });
    return out;
  }
  function tdPhaseOf(map, t) { var P = t ? PF.todos.placeOf(map, t) : { why: 'x' }; return P.why ? '' : P.phaseId; }
  /* Keep for next time (4.0 slice 5): where a to-do or a spread stands as kept for its checklist, opening that correction, or
     the one button that keeps it. Placing it elsewhere and rewording go through flightdeck todo keep and the skills. */
  function keepLine(ctx, r, kind, id) {
    var K = ctx.keepFor ? ctx.keepFor(r, kind === 'spread' ? { spread: id } : { todo: id }) : null;
    if (K) return ' <span class="small td-keep">' + (K.group ? '<button type="button" class="linkish" data-act="keep-open" data-id="' + esc(K.group.id) + '" data-process="' + esc(K.process) + '">' + esc(K.words) + '</button>' : esc(K.words)) + '</span>';
    return ctx.keepCan && ctx.keepCan(r) ? ' <button type="button" class="mini" data-act="keep" data-kind="' + kind + '" data-id="' + esc(id) + '">Keep for next time</button>' : '';
  }
  /* Checklist-linked to-dos (4.0 slice 5): what settles it, each run its plan started (Accept where the result is one it
     accepts; more than one started, each its own, chosen by the person), and Run this checklist. Said once it is checked off:
     the run it rests on, and whether that run changed since. */
  function detourLine(ctx, r, x, can, busy) {
    var d = x.checklist && ctx.detourOf ? ctx.detourOf(r, x) : null;
    if (!d) return '';
    var c = d.checklist, id = esc(x.id), h = '<div class="small td-detour">Settled by a run of <b>' + esc(d.title) + '</b> v' + esc(String(c.version)) + (c.accepts ? ' that returns ' + esc(c.accepts.join(' or ')) : '') + '.';
    if (x.state === 'done' && x.evidence) h += ' <span class="td-ack">Checked off on ' + esc(PF.detours.evidenceWords(x.evidence)) + '.</span>';
    if (d.provenance) h += ' <span class="warn" role="note">' + esc(d.provenance) + '</span>';
    if (x.state === 'open') {
      if (!d.usable) h += ' <span role="note">' + esc(d.why) + '</span>';
      if (d.startsWhy) h += ' <span role="note">' + esc(d.startsWhy) + '</span>';
      d.starts.forEach(function (st) {
        h += ' <span class="row td-run"><button type="button" class="linkish" data-act="open-run" data-id="' + esc(st.key) + '">' + esc(st.title) + '</button>';
        if (st.accept && can && !busy) h += ' <button type="button" class="mini" data-act="td-evidence" data-id="' + id + '" data-run="' + esc(st.id) + '">Accept: ' + esc(st.words) + '</button>';
        else if (!st.accept) h += ' <span>' + esc(st.why) + '</span>';
        h += '</span>';
      });
      if (d.usable && can && !busy) h += ' <button type="button" class="mini" data-act="td-detour" data-id="' + id + '">' + (d.starts.length ? 'Open its plan' : 'Run this checklist') + '</button>';
    }
    return h + '</div>';
  }
  function tdRow(ctx, r, map, x, pend, can) {
    var s = ctx.state, id = esc(x.id), open = x.state === 'open', mine = (pend[x.id] || []).filter(function (q) { return q.op !== 'add'; }), busy = mine.length > 0;
    var where = x.target && x.target.item ? ' <span class="small">· ' + esc(x.target.item.loopStep) + ' item</span>' : x.target && x.target.step ? ' <span class="small">· step ' + esc(x.target.step) + '</span>' : '';
    var h = '<li class="td-row" data-s="' + esc(x.state) + '" id="td-' + id + '">';
    if (can && open && !busy) h += '<button type="button" class="td-check" data-act="td-done" data-id="' + id + '" role="checkbox" aria-checked="false" aria-label="Done: ' + esc(x.text) + '"></button>';
    else h += '<span class="td-check" role="img" aria-label="' + esc(TD_STATE[x.state]) + '" data-s="' + esc(x.state) + '">' + (x.state === 'done' ? '✓' : x.state === 'open' ? '' : '–') + '</span>';
    h += '<span class="td-text">' + esc(x.text) + '</span>' + where;
    if (x.owner) h += ' <span class="small">· ' + esc(nameOf(ctx, x.owner)) + '</span>';
    if (!open) h += ' <span class="pill ' + (x.state === 'done' ? 'passed' : 'waived') + '">' + esc(TD_STATE[x.state]) + '</span>' + (x.state === 'moved' && tdDest(x.to) ? ' <span class="small">to ' + esc(tdDest(x.to)) + '</span>' : '') + (x.why ? ' <span class="small">· ' + esc(x.why) + '</span>' : '');
    if (x.disputed) h += ' <span class="pill review">Decided two ways at once</span>';
    /* Done on a fact's evidence (4.0 slice 4): said quietly, once it is applied, never before. */
    if (x.state === 'done' && x.support) h += ' <span class="small td-ack">Checked off on its evidence: ' + esc(PF.facts.supportWords(x.support)) + '.</span>';
    mine.forEach(function (q) { h += ' <span class="pill review" title="' + esc(q.why || '') + '">' + esc((q.op === 'done' ? 'Done' : q.op === 'wont' ? 'Won\'t do' : q.op === 'move' ? 'Move' : 'Reopen') + ': ' + (TD_REQ[q.status] || q.status)) + '</span>' + (q.why ? ' <span class="small">' + esc(q.why) + '</span>' : '') +
      (q.support ? ' <span class="small td-evidence">On evidence: ' + esc(ctx.evidenceWords ? ctx.evidenceWords(r, x, q.support) : PF.facts.supportWords(q.support) + '.') + '</span>' : '') +
      (q.evidence ? ' <span class="small td-evidence">On ' + esc(PF.detours.evidenceWords(q.evidence)) + '.</span>' : ''); });
    if (can && !busy) {
      if (open) h += ' <span class="row td-acts"><button type="button" class="mini" data-act="td-pick" data-kind="wont" data-id="' + id + '">Won\'t do…</button><button type="button" class="mini" data-act="td-pick" data-kind="move" data-id="' + id + '">Move or defer…</button></span>';
      else h += ' <span class="row td-acts"><button type="button" class="mini" data-act="td-reopen" data-id="' + id + '">Reopen</button></span>';
    }
    h += keepLine(ctx, r, 'todo', x.id);
    h += detourLine(ctx, r, x, can, busy);
    var pk = s.tdPick, rk = r.process + '/' + r.id, shown = '';
    if (can && !busy && open && pk && pk.id === x.id && pk.fs === ctx.fsKey && pk.run === rk) {
      var wont = pk.kind === 'wont', dk = tdKeyOf(ctx, rk, x.id, pk.kind);
      shown = pk.kind;
      /* Its own scope (folder, run, to-do, action): what was typed in one form is never carried into another. */
      h += '<div class="td-form" data-scope="td:' + esc(K.domKey(pk.fs + '|' + pk.run + '|' + x.id + '|' + pk.kind)) + '" role="group" aria-label="' + (wont ? 'Won\'t do' : 'Move or defer') + '">' +
        (wont ? '' : '<label class="small" for="td-to">Where it goes: a ticket like ABC-123, a link, or another run as process/run</label><input id="td-to" class="rw-in" maxlength="2048" data-enter="td-save" data-id="' + id + '" data-draft="' + esc(dk) + '" autocomplete="off">') +
        '<label class="small" for="td-why">' + (wont ? 'Why it won\'t be done' : 'Why (optional)') + '</label><input id="td-why" class="rw-in" maxlength="300" data-enter="td-save" data-id="' + id + '" data-draft="' + esc(dk) + '" autocomplete="off">' +
        '<span class="row"><button type="button" class="btn" data-act="td-save" data-id="' + id + '">' + (wont ? 'Ask: won\'t do' : 'Ask: move it') + '</button><button type="button" class="mini" data-act="td-unpick">Cancel</button></span>' +
        '<p class="small">Releasing work always needs a person\'s approval; the window of the person checking off steps applies it.</p></div>';
    }
    /* A Won't do or Move typed and not asked, its form hidden now (a pending request, the to-do resolved, another form open):
       shown here until it is asked or discarded; it is back in the form when that opens again. */
    ['wont', 'move'].forEach(function (op) {
      var kd = tdKeyOf(ctx, rk, x.id, op), kept = op !== shown && tdDraftOf(ctx, kd);
      if (!kept) return;
      var again = can && !busy && open ? '<button type="button" class="mini" data-act="td-pick" data-kind="' + op + '" data-id="' + id + '">Open it</button>' : '';
      h += '<div class="small td-kept" role="note">Not asked yet' + (busy ? ' (a request on this to-do waits first)' : '') + ': ' + (op === 'wont' ? 'Won\'t do' : 'Move') +
        (op === 'move' && kept.to.trim() ? ' to <q>' + esc(kept.to) + '</q>' : '') + (kept.why.trim() ? ' · <q>' + esc(kept.why) + '</q>' : '') + ' ' + again +
        '<button type="button" class="mini" id="tdk-' + K.domKey(kd) + '" data-act="td-kept-drop" data-key="' + esc(kd) + '">Discard</button></div>';
    });
    return h + '</li>';
  }
  /* A phase's to-dos, its pending additions, and (under the current phase) the box that adds one before its gate. */
  function todoBlock(ctx, r, map, pi, cur, folded) {
    var TV = tdView(ctx, r), p = map.phases[pi], can = tdCan(ctx, r);
    var mine = TV ? TV.todos.filter(function (x) { return tdPhaseOf(map, x.target) === p.id; }) : [];
    var pend = TV ? tdPending(TV) : Object.create(null), adds = [];
    Object.keys(pend).forEach(function (k) { pend[k].forEach(function (q) { if (q.op === 'add' && tdPhaseOf(map, q.target) === p.id) adds.push(q); }); });
    var box = can && pi === cur && !r.paused, rk = r.process + '/' + r.id, ak = tdKeyOf(ctx, rk, p.id, 'add');
    /* Add text typed and not added, its box hidden now (paused, the phase passed): shown under its phase until discarded. */
    var keptAdd = !box && tdDraftOf(ctx, ak);
    if (!mine.length && !adds.length && !box && !keptAdd) return '';
    /* A folded phase shows its to-dos only while one still needs something. */
    if (folded && !adds.length && !box && !keptAdd && !mine.some(function (x) { return x.state === 'open' || (pend[x.id] || []).length; })) return '';
    var h = '<div class="todos" data-scope="todos:' + esc(p.id) + '" aria-label="To-dos in ' + esc(p.title) + '">';
    if (mine.length || adds.length) {
      h += '<ul class="td-list">' + mine.map(function (x) { return tdRow(ctx, r, map, x, pend, can); }).join('');
      h += adds.map(function (q) { return '<li class="td-row" data-s="pending"><span class="td-check" aria-hidden="true"></span><span class="td-text">' + esc(q.text) + '</span> <span class="pill review">' + esc(TD_REQ[q.status] || q.status) + '</span>' + (q.why ? ' <span class="small">' + esc(q.why) + '</span>' : '') + '</li>'; }).join('') + '</ul>';
    }
    if (keptAdd) h += '<div class="small td-kept" role="note">Not added yet: <q>' + esc(keptAdd.text) + '</q> <button type="button" class="mini" id="tdk-' + K.domKey(ak) + '" data-act="td-kept-drop" data-key="' + esc(ak) + '">Discard</button></div>';
    if (box) {
      var gt = PF.todos.gateTitle(map, p.gate.id);
      var dk = 'td-add:' + p.id, typed = tdDraftOf(ctx, ak);
      h += '<details class="td-fold" data-disc="' + esc(dk) + '"' + (typed || (ctx.state.disc || {})['td-add:' + p.id] ? ' open' : '') + '><summary>Add something to do</summary><div class="td-add row"><label class="sr" for="td-add">Add something to do</label><input id="td-add" class="rw-in" placeholder="Add something to do…" maxlength="200" data-enter="td-add" data-id="' + esc(p.id) + '" data-draft="' + esc(ak) + '" autocomplete="off">' +
        '<button type="button" class="mini" data-act="td-add" data-id="' + esc(p.id) + '">Add</button><span class="small">Before ' + esc(gt) + '</span></div></details>';
    }
    return h + '</div>';
  }
  /* Progress, each denominator on its own: this checklist's steps, a loop's items, the run's to-dos; never blended. */
  function counts(ctx, r, map) {
    var t = R.totals(r, map), out = ['This checklist: ' + t.done + ' of ' + t.total];
    var loops = M.steps(map).filter(function (x) { return x.step.type === 'for.each'; });
    if (loops.length && !prOf(ctx)) {
      var n = 0, d = 0;
      loops.forEach(function (x) {
        var LV = null; try { LV = PF.loop.view(r, x.step.id, { records: (ctx.data && ctx.data.scopes) || [], unread: (ctx.data && ctx.data.scopesUnread) || [], runs: (ctx.data && ctx.data.runs) || [], procOf: ctx.procOf }); } catch (e) { LV = null; }
        if (!LV) return;
        LV.rollup.items.forEach(function (i) { n++; if (i.status === 'cleared' || i.status === 'exception') d++; });
      });
      if (n) out.push('Items: ' + d + ' of ' + n);
    }
    var TV = prOf(ctx) ? null : tdView(ctx, r);
    if (TV && TV.todos.length) out.push('To-dos: ' + TV.todos.filter(function (x) { return x.state !== 'open'; }).length + ' of ' + TV.todos.length);
    /* An ended living run's progress is what its receipt froze; the counts now (anything that arrived after the end
       included) are said apart, never mixed into it. */
    var pv = !prOf(ctx) && r.living && ctx.planVsNow ? ctx.planVsNow(r) : null, now = '';
    /* A running living run counts by the shared comparison rules too (PF.receipts.compare), as its receipt will. */
    if (pv && !pv.ended && pv.lines && pv.lines.length) out = pv.lines.slice();
    if (pv && pv.ended && pv.lines && pv.lines.length) {
      /* The counts now by the shared comparison rules (PF.receipts.compare), as the frozen lines were made. */
      if (pv.now && pv.now.lines) out = pv.now.lines.concat(pv.now.unread && pv.now.unread.length ? ['The loop ' + pv.now.unread[0] + ' can\'t be read here, so its items aren\'t counted'] : []);
      now = '<p class="small rw-now">' + esc('Counted now, after the end: ' + out.join(' · ')) + '</p>'; out = pv.lines;
    }
    /* The header already says this checklist's own count. */
    if (out.length === 1 && !now && !r.living) return '';
    return '<ul class="rw-counts small" aria-label="Progress">' + out.map(function (o) { return '<li>' + esc(o) + '</li>'; }).join('') + '</ul>' + now + (prOf(ctx) ? '' : planVsNow(ctx, r));
  }
  /* Plan versus now (4.0 slice 6): for a living run, what was asked and what landed, each with its own denominator (chips:
     additions, resolutions, coverage, changes). Running, it is worked out now; ended, it is the receipt's frozen words, and
     what arrived since is shown apart, never changing them. A receipt that can't be confirmed says so by its path. */
  function planVsNow(ctx, r) {
    var v = r && r.living && ctx.planVsNow ? ctx.planVsNow(r) : null;
    if (!v) return '';
    var h = '<div class="pvn" aria-label="Plan versus now">';
    if (v.ended && v.state && v.state.state !== 'confirmed') h += '<p class="small pvn-why">' + esc(v.state.state === 'none' ? 'It ended without a receipt record, so what it ended with is only what the run says.' : v.state.why + (v.state.path ? ' (' + v.state.path + ')' : '')) + '</p>';
    if (v.chips.length) h += '<ul class="pvn-chips small">' + v.chips.map(function (c) { return '<li class="chip pvn-' + esc(c.id) + '">' + esc(c.words) + '</li>'; }).join('') + '</ul>';
    if (v.ended && v.state && v.state.state === 'confirmed') h += '<p class="small">As the receipt froze it when the run ended.</p>';
    if (v.unread && v.unread.length) h += '<p class="small">' + esc('The loop ' + v.unread[0] + ' can\'t be read here, so its items aren\'t counted.') + '</p>';
    if (v.since && v.since.lines && v.since.lines.length) h += '<div class="pvn-since"><h4><span>After it ended</span></h4><ul class="small">' + v.since.lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul></div>';
    return h + '</div>';
  }
  V.planVsNow = planVsNow;

  /* The run's steps by length (Split): what happened left of the line, what's to go right of it, one scale for both.
     A done step is as long as it took, only if Start was pressed; a step to go, as long as the checklist expects.
     Where a time was never kept, or none is expected, the segment is a short dotted mark, never a made-up length. */
  var UNKNOWN_PX = 10, DENSE = 60, MARKS = 150, THIN = 30;
  function stripData(ctx, r, map, nx, now) {
    var past = [], ahead = [], cur = null, unknownAhead = 0, knownAhead = 0;
    map.phases.forEach(function (p, pi) {
      if (R.gateStatus(r, map, pi) === 'skipped') return;
      var nn = R.phaseInfo(r, map, pi).notNeeded || [];
      p.steps.forEach(function (st) {
        if (nn.indexOf(st) >= 0) return;
        var a = r.steps[st.id] || null, ex = U.duration(st.fields.expect) || 0;
        if (R.answered(r, st)) {
          var took = a && a.started && a.s === 'done' ? R.activeMs(r, a.started.at, Date.parse(a.at)) : 0;
          past.push({ ms: took > 0 ? took : 0, at: Date.parse(a && a.at) || 0, kind: 'done' });
        } else if (!cur && nx.step && nx.step.id === st.id && !r.ended) {
          /* Whole minutes, like the words beside it, so two draws a moment apart draw the same strip. */
          var on = a && a.started ? Math.floor(R.activeMs(r, a.started.at, now) / 60000) * 60000 : 0;
          cur = { on: Math.max(0, on), left: ex ? Math.max(0, ex - on) : 0, ex: ex, started: !!(a && a.started) };
        } else { ahead.push({ ms: ex, kind: 'todo' }); if (ex) knownAhead += ex; else unknownAhead++; }
      });
    });
    (r.pauses || []).forEach(function (q) {
      var ms = Date.parse(q.to) - Date.parse(q.from);
      if (ms > 0) past.push({ ms: ms, at: Date.parse(q.to), kind: 'paused', n: 0 });
    });
    past.sort(function (a, b) { return a.at - b.at; });
    return { past: past, cur: cur, ahead: ahead, knownAhead: knownAhead, unknownAhead: unknownAhead };
  }
  /* How many steps a mark stands for: one, unless it was merged; a pause is none. */
  function stepsIn(x) { return x.n == null ? 1 : x.n; }
  /* Past MARKS steps, each stretch of neighbors is one mark per kind and one for the steps with no time, so the page stays
     light whatever the run's size. */
  function grouped(list, size) {
    var out = [];
    for (var i = 0; i < list.length; i += size) {
      var by = Object.create(null);
      list.slice(i, i + size).forEach(function (x) {
        var k = x.ms ? x.kind : 'unk';
        if (!by[k]) out.push(by[k] = { ms: 0, kind: x.kind, n: 0 });
        by[k].ms += x.ms;
        by[k].n += stepsIn(x);
      });
    }
    return out;
  }
  /* In a long run, neighbors with no time share one mark, so the strip still fits. */
  function merged(list) {
    if (list.length <= DENSE) return list;
    if (list.length > MARKS) list = grouped(list, Math.ceil(list.length / (MARKS / 3)));
    var out = [];
    list.forEach(function (x) {
      var last = out[out.length - 1];
      if (!x.ms && last && !last.ms) last.n += stepsIn(x);
      else out.push({ ms: x.ms, kind: x.kind, n: stepsIn(x) });
    });
    return out;
  }
  function segment(x) {
    if (!x.ms) return '<i class="sk-unk" data-n="' + stepsIn(x) + '" style="flex-basis:' + Math.min(80, UNKNOWN_PX * (stepsIn(x) || 1)) + 'px"></i>';
    return '<i class="sk-' + x.kind + '" data-n="' + stepsIn(x) + '" style="flex-grow:' + Math.round(x.ms / 1000) + '"></i>';
  }
  function sum(list) { return list.reduce(function (n, x) { return n + x.ms; }, 0); }
  function steps(n) { return n + ' step' + (n === 1 ? '' : 's'); }
  function lasting(ms) { var m = Math.max(1, Math.round(ms / 60000)), h = Math.floor(m / 60); return h ? h + ' hr' + (m % 60 ? ' ' + m % 60 + ' min' : '') : m + ' min'; }
  /* Why this run's own file can't be trusted just now: it's gone, or the last read of it failed. */
  function lostFile(s, r) { return (s.missing || {})[runKey(r)]; }
  function unreadFile(s, r) { return ((s.unread || {}).runs || {})[runKey(r)]; }
  /* What the strip shows that moves with the clock: the time tag and the bars. */
  function stripClock(ctx, r, map, nx) {
    var s = ctx.state, now = +ctx.now(), d = stripData(ctx, r, map, nx, now), t = R.totals(r, map), c = d.cur;
    var off = !!(s.folderErr || lostFile(s, r) || unreadFile(s, r) || Object.keys(ctx.data.failed || {}).length);
    var at = U.hm(off ? s.runReadAt || ctx.data.readAt : new Date(now).toISOString());
    var left = sum(d.past) + (c ? c.on : 0), right = d.knownAhead + (c ? c.left : 0), scale = Math.max(left, right, 1);
    /* The shorter side is padded to the longer one's length, so a minute is as wide on both. */
    var pad = function (n) { return scale - n > 999 ? '<b style="flex-grow:' + Math.round((scale - n) / 1000) + '"></b>' : ''; };
    var before = merged(d.past), after_ = merged(d.ahead);
    var mine = !c ? '' : c.on ? '<i class="sk-on" data-n="1" style="flex-grow:' + Math.round(c.on / 1000) + '"></i>' : '';
    var rest = !c ? '' : c.left ? '<i class="sk-rest" data-n="' + (c.on ? 0 : 1) + '" style="flex-grow:' + Math.round(c.left / 1000) + '"></i>' : c.ex ? '' : '<i class="sk-unk sk-rest" data-n="' + (c.on ? 0 : 1) + '" style="flex-basis:' + UNKNOWN_PX * 3 + 'px"></i>';
    return { now: now, d: d, t: t, c: c, off: off, at: (off ? 'As of ' : '') + at, dense: Math.max(before.length, after_.length) > THIN,
      bars: '<span class="l">' + pad(left) + before.map(segment).join('') + mine + '</span><span class="r">' + rest + after_.map(segment).join('') + pad(right) + '</span>' };
  }
  V.stripNow = function (ctx) {
    var r = ctx.run(); if (!r) return null;
    var map = mapOf(ctx, r);
    return stripClock(ctx, r, map, R.nextUp(r, map, ctx.state.me, K.shownOpt(r, map)));
  };
  function runStrip(ctx, r, map, nx, pastButton) {
    var x = stripClock(ctx, r, map, nx), d = x.d, t = x.t, c = x.c;
    var after = d.ahead.length ? 'Then ' + (d.unknownAhead ? d.knownAhead ? 'at least ' + lasting(d.knownAhead) + '. ' : '' : 'about ' + lasting(d.knownAhead) + '.') +
      (d.unknownAhead ? steps(d.unknownAhead) + ' with no usual time.' : '') : '';
    var label = t.done + ' of ' + t.total + ' steps done, ' + (t.total - t.done) + ' to go.';
    return '<div class="rw-strip2' + (x.off ? ' off' : '') + (x.dense ? ' dense' : '') + '">' +
      /* Practice records no time, so it shows no time and no line: nothing there is happening now. */
      (prOf(ctx) ? '' : '<p class="rw-now"><em id="rw-clock">' + esc(x.at) + '</em></p>') +
      '<div class="rw-tk" role="img" aria-label="' + esc(label) + '" id="rw-tk" data-min="' + Math.floor(x.now / 60000) + '">' + x.bars + '</div>' +
      '<div class="rw-sides"><div class="l"><h2>' + t.done + ' of ' + t.total + ' done</h2>' + (pastButton || '') + '</div><div class="r"><h2>' + (t.total - t.done) + ' to go</h2>' + (after && c ? '<p class="small">' + esc(after) + '</p>' : '') + '</div></div></div>';
  }
  /* The step to do now, then the checklist: the same for a run and Practice. */
  function panes(ctx, r, map, rec, nx, schedBy) {
    var s = ctx.state, P = prOf(ctx), gpi = gateAt(ctx, r, map, nx), sel = selOf(ctx);
    var row = function (p, pi, open) { return function (st) { return stepRow(ctx, r, map, { phase: p, phaseIndex: pi, step: st, sched: schedBy['step:' + st.id] }, rec, open, nx); }; };
    var cur = -1;
    map.phases.forEach(function (p, pi) { if (cur < 0 && !R.gateOk(R.gateStatus(r, map, pi))) cur = pi; });
    /* Where Add something to do sits: the current phase, else (every gate passed) the last phase that is needed. */
    var at = cur;
    if (at < 0) map.phases.forEach(function (p, pi) { if (R.gateStatus(r, map, pi) !== 'skipped') at = pi; });
    /* The current phase's answered steps, drawn with the finished phases: what happened is on one side of the line. */
    var curPast = [];
    /* One phase. Finished phases, and phases that can't start yet, are one line that opens, so the current one gets the room. */
    var phase = function (p, pi) {
      var gst = R.gateStatus(r, map, pi), info = R.phaseInfo(r, map, pi), done = R.gateOk(gst), locked = gst === 'locked', id = esc(p.id), can = done || locked, folded = can && !s.unfold[p.id];
      var head = function (state) { return '<section class="phase" id="phase-' + id + '" data-s="' + state + '"' + (pi === cur ? ' data-cur="true"' : '') + (folded ? ' data-folded="true"' : '') + ' aria-labelledby="ph-' + id + '">'; };
      /* Conditions (2.1): a phase that isn't needed is its name and why; no steps, no gate. */
      if (gst === 'skipped') return head('done') + '<div class="rw-line">' + K.phaseNum(pi) + '<span class="rw-mark" aria-hidden="true">–</span><h2 class="n" id="ph-' + id + '" tabindex="-1">' + esc(p.title) + '</h2><span class="e">Not needed · ' + esc(R.applies(r, map, pi).why.replace(/\^/g, '')) + '</span></div></section>';
      var one = R.solo(r), hint = folded ? '' : p.mode === 'READ-DO' ? (one ? 'Read each step, then do it.' : 'Read each step aloud, then do it.') : p.mode === 'DO-CONFIRM' ? (one ? 'Do the work, then stop and confirm each step.' : 'Do the work, then stop and confirm each step together.') : '';
      var h = head(done ? 'done' : locked ? 'locked' : 'open');
      if (can) h += '<h2 class="rw-ph-h" id="ph-' + id + '" tabindex="-1"><button type="button" class="rw-line ' + K.phaseBand(pi) + '" data-act="' + (folded ? 'unfold' : 'fold') + '" data-id="' + id + '" aria-expanded="' + !folded + '" title="' + esc(p.title) + '">' + K.phaseNum(pi) + '<span class="n">' + esc(p.title) + '</span><span class="rw-mark' + (done ? ' d' : '') + '" aria-hidden="true">' + (done ? '✓' : '') + '</span>' + (folded && locked && schedBy['gate:' + p.gate.id] ? '<span class="badges">' + schedBadge(schedBy['gate:' + p.gate.id]) + '</span>' : '') + '<span class="e">' + (locked ? info.total + ' step' + (info.total === 1 ? '' : 's') : tally(r, p, info) + ' · ' + GATE_WORD[gst].toLowerCase()) + '</span></button></h2>' + (locked && !folded ? '<p class="small rw-hint">A preview: these open after the gate above.</p>' : '');
      else h += '<div class="placard ' + K.phaseBand(pi) + '">' + K.phaseNum(pi) + '<h2 class="p-title" id="ph-' + id + '" tabindex="-1">' + esc(p.title) + '</h2><span class="p-count">' + info.done + ' of ' + info.total + '</span></div>';
      if (hint) h += '<p class="small rw-hint">' + hint + '</p>';
      if (!folded) h += phaseNote(ctx, p) + stepsHtml(ctx, r, p, row(p, pi, R.phaseOpen(r, map, pi)), map, pi, pi === cur, pi === cur ? curPast : null);
      if (!P) h += todoBlock(ctx, r, map, pi, at, folded);
      if (!folded) h += gateLine(ctx, r, map, pi, schedBy['gate:' + p.gate.id], gpi === pi, nx.kind === 'gate' && nx.phaseIndex === pi);
      return h + '</section>';
    };
    /* With more than 3 finished phases in front, or more than 4 to come, they're one line together (4.3). One someone opened,
       or that holds the selected step, keeps them all listed. */
    var plain = function (p) { return !s.unfold[p.id] && !p.steps.some(function (st) { return st.id === sel; }); };
    var end = cur < 0 ? map.phases.length : cur, front = map.phases.slice(0, end), rest = map.phases.slice(end + 1), deck = '', behind = '';
    if (front.length > 3 && !s.unfold['phases:done'] && front.every(plain) && !(gpi >= 0 && gpi < end)) behind += foldLine('phases:done', 'd', front.length + ' phases done');
    else behind += front.map(function (p, i) { return phase(p, i); }).join('');
    if (cur >= 0) deck += phase(map.phases[cur], cur);
    if (curPast.length) behind += '<h3 class="rw-past-h">' + esc(map.phases[cur].title) + '</h3>' + curPast.join('');
    var foldRest = rest.length > 4 && !s.unfold['phases:rest'] && rest.every(plain);
    deck += (foldRest ? rest.slice(0, 1) : rest).map(function (p, i) { return phase(p, end + 1 + i); }).join('');
    if (foldRest) deck += foldLine('phases:rest', '', (rest.length - 1) + ' more phases');
    /* Wider than a phone, what's done is one short row under its count, so the step to do starts near the top. It opens by
       itself for a selected step or gate, or a phase someone opened, in there. */
    var wide = !P && !!(ctx.wide && ctx.wide()) && !!behind, shut = false, pastButton = '';
    if (wide) {
      var held = (sel && behind.indexOf('id="step-' + esc(sel) + '"') >= 0) || (gpi >= 0 && gpi < end) || !!s.unfold['phases:done'] || (cur >= 0 && !!s.unfold['done:' + map.phases[cur].id]) || front.some(function (p) { return !!s.unfold[p.id]; });
      var shown = !!s.unfold['phases:past'];
      shut = !held && !shown;
      if (!held) pastButton = '<button type="button" class="linkish rw-pastfold" data-act="' + (shut ? 'unfold' : 'fold') + '" data-id="phases:past" aria-expanded="' + !shut + '" aria-label="' + (shut ? 'Show' : 'Hide') + ' the done steps">' + (shut ? 'Show' : 'Hide') + '</button>';
    }
    return '<div class="fpe-panes rw-panes" id="rw-scroll">' + runStrip(ctx, r, map, nx, pastButton) +
      '<section class="rw-past" aria-label="Done"' + (shut ? ' hidden' : '') + '>' + behind + '</section>' + inspector(ctx, r, map, rec, nx, gpi, schedBy) +
      '<section class="fpe-pane rw-list" id="rw-list" aria-label="Checklist">' + (sel ? '<button class="linkish rw-skip" data-act="to-ins">Skip to the selected step</button>' : '') +
      (P ? '' : (V.reportButton ? V.reportButton(ctx, r, 'list') : '') + timeline(ctx, r, map, R.schedule(r, map, ctx.now())) + followUps(ctx, r, rec) + (V.reportPanel ? V.reportPanel(ctx, r, map) : '') + counts(ctx, r, map)) +
      '<div class="deck">' + deck + '</div>' + (P ? '' : linkedPanel(ctx, r, map)) + '</section></div>';
  }
  /* Linked runs (4.1): a run with two or more linked steps lists them in one place, each with the run it started, how that
     run stands and its result (R.linkedRuns). Read-only: starting, linking and settling stay on each step. */
  function linkedPanel(ctx, r, map) {
    var rows = R.linkedRuns(r, map, ctx.findRun);
    if (rows.length < 2) return '';
    var byId = Object.create(null); M.steps(map).forEach(function (x) { byId[x.step.id] = x; });
    var said = { done: 'Counted', open: 'Not counted yet. It\'s counted when the person checking off steps opens this run.' };
    return '<section class="rw-panel rw-linked" id="rw-linked" aria-labelledby="rw-linked-h"><h2 class="rw-h2" id="rw-linked-h">Linked runs</h2><ul class="rl-list">' + rows.map(function (x) {
      var at = byId[x.step], st = at.step, cr = x.run, how;
      if (x.state === 'not-needed') how = 'Not needed: ' + esc(x.why);
      else if (x.state === 'na') how = 'Marked N/A';
      else if (x.state === 'not-started') how = 'Not started';
      else if (x.state === 'not-visible') how = 'Linked to a run that isn\'t in this folder yet';
      else if (x.state === 'running') how = '<b>' + esc(cr.title) + '</b> · ' + esc(K.headline(cr, R.mapOf(cr)).text);
      else how = '<b>' + esc(cr.title) + '</b> · ' + esc(R.outcomeText(cr, K.outcomeWord)) + ' · ' + (x.counted === 'held' ? 'Held: ' + esc(x.reason) : esc(said[x.counted] || ''));
      return '<li class="rl-row" data-s="' + esc(x.state) + '"><span class="rl-step"><button class="linkish" data-act="goto" data-id="step-' + esc(st.id) + '">' + esc(K.stepPlain(st, K.refValue(r, map))) + '</button><span class="small"> · ' + esc(at.phase.title) + '</span></span>' +
        '<span class="rl-how">' + how + '</span>' + (cr ? '<button type="button" class="mini" data-act="open-run" data-id="' + esc(x.key) + '" aria-label="Open ' + esc(cr.title) + '">Open</button>' : '') + '</li>';
    }).join('') + '</ul></section>';
  }
  /* Practice (2.3): this screen over the draft as it's in the editor. The header and notices are Practice's own
     (views/practice.js); the checklist, gates, Next up and the selected step are the run's, with what a run records left out. */
  function practiceRun(ctx, r, map, P, t, nx, schedBy, pct) {
    var h = '<div class="fpe rw pr-run" id="rw">' + V.practiceHead(ctx, P, t, pct);
    h += '<div class="fpe-alerts rw-alerts">' + V.practiceAlerts(ctx, P) + '</div>';
    return h + panes(ctx, r, map, true, nx, schedBy) + '</div>';
  }
  function run(ctx) {
    var r = ctx.run(), s = ctx.state;
    if (!r) return K.notices(ctx) + '<div class="panel">That run wasn\'t found. <button class="mini" data-act="home">Back to Home</button></div>';
    var map = mapOf(ctx, r), rec = ctx.recording(r), t = R.totals(r, map), P = prOf(ctx), nx = R.nextUp(r, map, s.me, K.shownOpt(r, map)), hl = nx.hl, now = Date.now();
    var items = P ? [] : R.schedule(r, map, now), schedBy = {}, late = items.filter(function (it) { return it.status === 'late' || it.status === 'started?'; }).length;
    items.forEach(function (it) { schedBy[it.what + ':' + it.id] = it; });
    var pct = t.total ? Math.round(t.done / t.total * 100) : 0, alone = R.solo(r);
    if (P) return practiceRun(ctx, r, map, P, t, nx, schedBy, pct);
    /* The header: who it is, how far, and the tools. Three groups that never trade places. The way back names the screen that
       opened the run (2.16); a link it already goes to is plain text here. */
    var og = ctx.runOrigin ? ctx.runOrigin(r) : { hash: '#/runs', place: 'Runs', view: '', loc: { view: 'runs' } };
    var pkey = r.parent ? r.parent.process + '/' + r.parent.id : '', ptitle = r.parent ? (ctx.findRun(pkey) || {}).title || r.parent.process : '';
    var toParent = !!pkey && og.loc.view === 'run' && og.loc.process + '/' + og.loc.run === pkey;
    var toList = og.loc.view === 'process' && og.loc.process === r.process && og.loc.tab == null;
    var sub = [{ kind: (toList || !(ctx.procOf ? ctx.procOf(r.process) : ctx.latestPub && ctx.latestPub(r.process))) ? 'd' : 'act', html: (toList || !(ctx.procOf ? ctx.procOf(r.process) : ctx.latestPub && ctx.latestPub(r.process)) ? esc(map.meta.title) : '<button class="linkish" data-act="open-process" data-id="' + esc(r.process) + '">' + esc(map.meta.title) + '</button>') },
      r.parent ? { kind: toParent ? 'd' : 'act', html: 'part of ' + (toParent ? esc(ptitle) : '<button class="linkish" data-act="open-run" data-id="' + esc(pkey) + '">' + esc(ptitle) + '</button>') } : null];
    var chosen = selOf(ctx), inCard = nx.kind === 'complete' && gateAt(ctx, r, map, nx) < 0 && !(chosen && M.findStep(map, chosen));
    var slot = runPrimary(ctx, r, map, inCard), key = esc(r.process + '/' + r.id);
    /* More (4.4): what people open during a run first; copies and exports, then the app's own, each under a fold. */
    var early = rec && !r.ended && !r._unrunnable && !R.allGatesOk(r, map), st = strip(ctx, r);
    var more = (alone ? '' : '<button type="button" class="mini" data-act="mission">' + I('screen') + 'Screen share <span class="val">M</span></button>') +
      '<button type="button" class="mini" data-act="run-details" aria-expanded="' + !!s.runDetails + '">Details <span class="val">' + esc(K.verWord(r)) + '</span></button>' + utilities(ctx, r, items.length, late) +
      (tdCan(ctx, r) && ctx.todoMay && ctx.todoMay(r) ? '<button type="button" class="mini" data-act="td-delegate">Delegate to-dos…</button>' : '') +
      (early ? '<button type="button" class="mini" data-act="finish">End this run…</button>' : '') +
      V.moreFold(ctx, 'copy', 'Export and copy', 'Receipt, evidence, plan another', (r.ended || slot.primary.indexOf('data-act="receipt"') >= 0 ? '' : '<button type="button" class="mini" data-act="receipt">' + I('receipt') + 'Receipt</button>') +
        '<button type="button" class="mini" data-act="ev-open" data-id="' + key + '">Export evidence…</button><button type="button" class="mini" data-act="copy-run-key" data-id="' + key + '">Copy run key</button>' + planAgain(ctx, r, 'mini')) +
      V.moreFold(ctx, 'app', 'App', 'Search, appearance, folder', V.appItems(ctx, { health: true }));
    /* Yellow means now or needs you: not on a paused run, or one someone else checks off. */
    var h = '<div class="fpe rw' + (r.paused || !rec ? ' still' : '') + '" id="rw">' + V.workHead({ hid: 'run-h', h1attrs: ' tabindex="-1"', cls: 'rw-head', h1: esc(r.title), h1tail: K.testTag(r), back: V.backc('go-back', og.hash, og.place, og.view),
      status: sub, under: st.menu, prog: V.progress(t.done, t.total), acts: slot.also + slot.primary, more: V.moreMenu(ctx, more) });
    h += st.row;
    /* A run started for a to-do (4.0 slice 5): the way back to it. */
    var dtb = ctx.detourBack ? ctx.detourBack(r) : null;
    if (dtb) h += '<p class="small td-from">' + I('nest') + ' Started for ' + (dtb.todo ? 'the to-do "' + esc(dtb.text) + '"' : 'a to-do') + ' on <b>' + esc(dtb.title) + '</b>. <button class="linkish" data-act="td-back" data-id="' + esc(dtb.from) + '"' + (dtb.todo ? ' data-todo="' + esc(dtb.todo) + '"' : '') + '>Back to the to-do</button></p>';
    /* Messages, a failed save, folder trouble, conflicts and Details stay in view, right under the strip. */
    var al = '';
    if (s.msg && !s.msg.quiet) al += '<div class="notice ' + (s.msg.kind || '') + '"' + (s.msg.fuMove ? '' : ' role="status"') + '><span>' + esc(s.msg.text) + '</span><span class="row">' + (s.msg.act ? '<button class="btn" data-act="' + esc(s.msg.act) + '"' + (s.msg.id ? ' data-id="' + esc(s.msg.id) + '"' : '') + '>' + esc(s.msg.label) + '</button>' : '') + K.followUpReopen(ctx) + '<button class="mini" data-act="dismiss">Dismiss</button></span></div>';
    if (s.unsaved[r.id]) al += '<div class="notice bad" role="alert"><span><b>Your last change isn\'t saved.</b> ' + esc(s.saveErr[r.id] || '') + ' It\'s on this screen but not in the team folder' + (r.ended ? ', so the run hasn\'t really ended yet' : '') + '. Try again, or discard it, from the bar above.</span></div>';
    /* Part of the folder, or this run's own file, couldn't be read on the last check: what's shown is the last version read. */
    if (lostFile(s, r)) al += '<div class="notice bad rw-gone" role="alert"><span><b>This run\'s file is gone from the team folder.</b> Someone may have deleted or moved it. You\'re seeing the version this window read; nothing is saved, so a deletion is never undone by accident.</span><span class="row">' + (ctx.canRecover(r) ? '<button class="btn" data-act="restore-missing">Restore it here</button>' : '') + '<button class="mini" data-act="recovery" data-id="a-runs-file-is-gone">What to do</button></span></div>';
    var ownWhy = unreadFile(s, r), parts = Object.keys(ctx.data.failed || {});
    if (!s.folderErr && (ownWhy || parts.length)) al += '<div class="notice bad rw-partial" role="alert"><span>' + (ownWhy ? '<b>This run\'s file couldn\'t be read on the last check</b> (' + esc(ownWhy) + '). You\'re seeing the version read before, and nothing is saved over the file until it reads again.' : '<b>Part of the team folder couldn\'t be read</b> (' + esc(parts.join(', ')) + '). You\'re seeing what was read before' + (parts.indexOf('runs') >= 0 ? ', and changes to runs wait until they read again' : '') + '.') + '</span><span class="row"><button class="btn" data-act="refresh">Try again</button><button class="mini" data-act="recovery" data-id="' + (ownWhy ? 'a-file-cant-be-read' : 'onedrive-isnt-syncing') + '">What to do</button></span></div>';
    if (s.folderErr) al += '<div class="notice bad" role="alert"><span><b>Can\'t read the team folder.</b> ' + esc(s.folderErr) + ' You\'re seeing what was last read at ' + U.hm(ctx.data.readAt) + '. Check that OneDrive is running and the folder is available offline.</span><button class="btn" data-act="refresh">Try again</button></div>';
    /* A Done differently whose correction was saved but whose answer couldn't be: said here until someone acts. */
    var part = (s.partial || {})[runKey(r)], pa = part && r.steps[part.step];
    if (part && !(pa && pa.s === 'done' && pa.differently)) { var px = M.findStep(map, part.step); al += '<div class="notice warn" role="status"><span><b>Correction saved; the step wasn\'t marked done.</b> ' + (px ? K.stepHtml(px.step, K.refValue(r, map)) : esc(part.step)) + '</span><span class="row">' + (rec && px ? '<button class="btn" data-act="corr-open" data-mode="differently" data-id="' + esc(part.step) + '">Mark it now</button>' : '') + '<button class="mini" data-act="partial-dismiss" data-id="' + esc(runKey(r)) + '">Dismiss</button></span></div>'; }
    /* A note line that isn't complete JSON (2.1.1): named, never guessed at; the rest of the notes show. */
    /* More than one is one notice, announced once, with the lines in a fold 50 at a time (2.11). */
    var nl = r._noteLines || [];
    if (nl.length === 1) al += '<div class="notice warn" role="status"><span>' + esc(PF.health.noteLineText(nl[0])) + '</span></div>';
    else if (nl.length) {
      var nd = 'badnotes:' + runKey(r), nOpen = !!(s.disc || {})[nd];
      al += '<div class="notice warn rw-badnotes"><span><b role="status">' + nl.length.toLocaleString('en-US') + ' note lines can\'t be read.</b> They may still be arriving; if they stay, the notes on those lines are lost and the rest are shown.' +
        '<details data-disc="' + esc(nd) + '"' + (nOpen ? ' open' : '') + '><summary class="small">Which lines</summary>' +
        K.list(s, 'badnotes', badRows(nl), { keyOf: function (y) { return y.k; }, focusOf: function (k) { return K.byId('badnote-' + K.domKey(k)); }, draw: function (shown) { return '<ul class="small">' + shown.map(function (y) { return '<li id="badnote-' + K.domKey(y.k) + '" tabindex="-1"><code>' + esc(y.x.file) + '</code>, line ' + esc(y.x.line) + '</li>'; }).join('') + '</ul>'; } }) +
        '</details></span></div>';
    }
    /* Living runs (4.0): to-do requests on this run waiting for this person's decision. */
    var tdi = ctx.todoInbox ? ctx.todoInbox().filter(function (x) { return x.run.process === r.process && x.run.id === r.id; }) : [];
    if (tdi.length) al += '<div class="notice" role="status"><span>' + tdi.length + ' to-do request' + (tdi.length === 1 ? ' on this run needs' : 's on this run need') + ' your decision.</span><button class="btn" data-act="td-inbox" data-id="' + esc(runKey(r)) + '">Decide</button></div>';
    /* Its active delegations, whether or not anything waits: a grant can always be ended from the run it covers. */
    var tdg = ctx.todoGrants ? ctx.todoGrants().filter(function (g) { return g.run.process === r.process && g.run.id === r.id; }) : [];
    if (tdg.length) al += '<div class="notice" role="status"><span>' + tdg.length + ' delegation' + (tdg.length === 1 ? ' is' : 's are') + ' active on this run.</span><button class="mini" data-act="td-grants" data-id="' + esc(runKey(r)) + '">Delegations</button></div>';
    al += recovery(ctx, r, ctx.canRecover(r));
    if (K.connBanner) al += K.connBanner(ctx);
    /* A typed detail that isn't right, or still waiting since the run started, is said here; Details says what to do. */
    var wait = s.runDetails ? [] : R.openMigrations(r).map(function (m) { return m.path; }), odd = s.runDetails ? [] : map.meta.context.filter(function (f) { return (r._invalid && Object.prototype.hasOwnProperty.call(r._invalid, 'details.' + f)) || wait.indexOf('details.' + f) >= 0; });
    if (odd.length) al += '<div class="notice warn rw-odd"><span><b>' + (odd.length === 1 ? 'A run detail needs filling in:</b> ' : odd.length + ' run details need filling in:</b> ') + K.capJoin(odd, esc, ', ', 'rw-odd') + '</span><button type="button" class="mini" data-act="run-details" aria-expanded="false">Open Details</button></div>';
    if (s.runDetails) al += details(ctx, r, map, rec, st.fresh);
    h += '<div class="fpe-alerts rw-alerts">' + al + '</div>';
    return h + panes(ctx, r, map, rec, nx, schedBy) + '</div>';
  }

  /* What an evidence box shows before anything is typed: the saved value, else one a Jira workflow fills in from the run. */
  function evidenceDefault(ctx, r, s, d) {
    var a = r.steps[s.id], saved = a && a.values && a.values[d.name];
    /* A search's saved results belong to the search they were recorded for (round 4): results for an earlier one are
       previous results, never offered again, so nothing reads them as evidence for the search as it is now. */
    if (savedStale(r, s)) return '';
    if (saved) return saved;
    return d.source ? PF.jira.resolve(d.source, r.details, function (ro) { return r.roles[ro] ? nameOf(ctx, r.roles[ro]) : ''; }) : '';
  }
  /* A search step's saved results when they're for an earlier search than the run's now (practice has no identity). */
  function savedStale(r, s) {
    var a = r && !r.practice && r.steps[s.id];
    if (!a || !a.values || !R.isSearchStep(s)) return null;
    var cur; try { cur = R.searchId(r, R.mapOf(r), s); } catch (e) { cur = null; }
    return a.values.searchId && a.values.searchId === cur ? null : a.values;
  }
  /* Saved results for an earlier search, shown as previous results with the section 5.3 notice. */
  function staleNote(r, s) {
    var v = savedStale(r, s); if (!v) return '';
    var what = v.count != null && v.count !== '' ? String(v.count) + ' found' + (v.keys ? ' (' + String(v.keys).slice(0, 120) + ')' : '') : 'results';
    return '<p class="small rw-why" role="status">Previous results: ' + esc(what) + '. Your saved results were for an earlier search. Search again.</p>';
  }
  V.evidenceDefault = evidenceDefault; V.savedStale = savedStale;
  V.run = run; V.recordShown = recordShown; V.runSel = selOf; K.ferr = ferr; K.fieldInput = fieldInput;
})();
