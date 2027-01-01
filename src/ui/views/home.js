/* Home (what needs me), Runs, Processes and Skills: the top-level pages. */
(function () {
  'use strict';
  var K = PF.vk, V = PF.views, U = PF.util, R = PF.run, M = PF.map, T = PF.types, I = PF.icons.icon, esc = U.esc;
  var person = K.person, nameOf = K.nameOf, avatar = K.avatar, notices = K.notices, ago = K.ago, runKey = K.runKey, freshness = K.freshness;
  /* ---------- home ---------- */
  /* Home's lists are a glance: 10 at a time, each linking to its full page (2.11). What else needs you is 5 at a time beside
     your next step (4.6), and the runs going are the first few, with a way to all of them. */
  var HOME_PAGE = 10, NEEDS_PAGE = 5, HOME_RUNS = 6;
  /* Wider than a phone: the finished runs beside what needs you, and fewer follow-ups at a time so the page stays short. */
  var DONE_SHOWN = 3, WIDE_FOLLOWUPS = 3;
  /* A Processes row shows this many skill chips (2.11). */
  var CHIPS = 5, MANY = 13;
  var SKILL_PILL = { current: ['passed', 'current'], unaffected: ['open', 'note version'], update: ['failed', 'needs update'], missing: ['failed', 'check it'], unmatched: ['failed', 'can\'t be matched'] };
  /* Every tag in use, plus any chosen (a newer read may have taken it off every checklist, and Clear must stay), by name. */
  function allTags(ctx, chosen) {
    var all = (chosen || []).slice();
    ctx.processes().forEach(function (p) { (p.tags || []).forEach(function (t) { if (all.indexOf(t) < 0) all.push(t); }); p.skills.forEach(function (x) { (x.skill.tags || []).forEach(function (t) { if (all.indexOf(t) < 0) all.push(t); }); }); });
    return all.sort(PF.text.natural);
  }
  /* Only tags some skill carries, plus any already chosen so it can be cleared. */
  function skillTags(skills, chosen) {
    var all = chosen.slice();
    skills.forEach(function (k) { (k.x.skill.tags || []).forEach(function (t) { if (all.indexOf(t) < 0) all.push(t); }); });
    return all.sort(PF.text.natural);
  }
  function hasTags(ctx) { var chosen = ctx.state.tags || []; return function (tags) { return chosen.every(function (t) { return (tags || []).indexOf(t) >= 0; }); }; }
  /* id: the heading that takes focus when the page opens (page-h unless given; Back and Forward focus it too). */
  function pageHead(eyebrow, title, sub, actions, id) {
    /* The line above names where the page belongs; a page that is its own place needs none (4.3). */
    return '<div class="runhead"><div>' + (eyebrow === title ? '' : '<div class="eyebrow">' + eyebrow + '</div>') + '<h1 id="' + (id || 'page-h') + '" tabindex="-1">' + title + '</h1>' + (sub ? '<div class="small">' + sub + '</div>' : '') + '</div>' + (actions ? '<div class="row">' + actions + '</div>' : '') + '</div>';
  }

  /* A plan's time, or null when it has none or it can't be read. */
  function whenOf(p) { var t = typeof p.when === 'string' ? Date.parse(p.when) : NaN; return isNaN(t) ? null : t; }
  /* Who asked for a plan: a person (or an assistant) planned it; another app's request names its tool, as a claim. */
  function plannedBy(ctx, p) {
    var c = PF.requests.claim(p);
    return c ? 'requested by ' + c.name + ', by its own account' : 'planned by ' + (p.by ? nameOf(ctx, p.by) : 'an AI assistant');
  }
  /* OneDrive kept more than one file of this plan: the same plan (shown once), or copies that differ (none can start). HTML. */
  function copiesLine(p) {
    var what = PF.requests.claim(p) ? 'request' : 'plan';
    if (p._copiesDiffer) return '<b>Two different copies of this ' + what + ' are in the folder.</b> Neither can be started until a person deletes one.';
    return p._copies > 1 ? 'This ' + what + ' arrived ' + (p._copies === 2 ? 'twice' : p._copies + ' times') + ' (OneDrive kept a copy). It\'s shown once.' : '';
  }
  /* Soonest first; plans without a time after them, oldest first. */
  function byWhen(plans) {
    return plans.slice().sort(function (a, b) {
      var x = whenOf(a), y = whenOf(b);
      if (x != null && y != null && x !== y) return x - y;
      if ((x == null) !== (y == null)) return x == null ? 1 : -1;
      return String(a.created || '') < String(b.created || '') ? -1 : String(a.created || '') > String(b.created || '') ? 1 : 0;
    });
  }

  /* While the first read of a folder is still under way (docs/design.md section 25): how far it's got, and, on Home, that a
     run being recorded may not be listed yet, since the runs read first are the ones already known to be running. */
  function stillReading(ctx, home) {
    var rd = ctx.state.reading; if (!rd) return '';
    var n = function (x) { return Number(x).toLocaleString('en-US'); };
    return '<div class="notice" role="status" id="reading"><span><b>Still reading runs' + (rd.total != null ? ' (' + n(rd.done) + ' of ' + n(rd.total) + ')' : '') + '.</b>' +
      (home ? ' Runs you\'re checking off may not be listed yet.' : ' Runs not read yet aren\'t listed.') + '</span></div>';
  }

  /* ---------- Home: only what needs this person, each with one obvious next step ---------- */
  function home(ctx) {
    var st = ctx.state, d = ctx.data, me = st.me, items = [];
    /* Each row is a light descriptor (2.11): what it says (text(), returning its title and line as HTML) is worked out only
       for the rows drawn, 10 at a time; whether it's there at all is decided here, for the count. */
    /* pic: what its row shows: an icon's name, or { when } for a day. run: a run's item, which can be the big step. */
    var add = function (kind, text, act, id, label, pic, run) { items.push({ kind: kind, text: text, act: act, id: id, label: label, pic: pic, run: run }); };
    /* A row's id is from what it is (its kind, action, item and label), never its place, so a row sorting in above it never
       turns the row someone is on into another (2.11). The whole row is the button's target; its words are for a screen reader
       and a mouse held on it, since the arrow and the line say the rest. */
    var todo = function (x) { PF.perf.add('home.todo'); var t = x.text(), d = 'todo-' + K.domKey(x.key); return '<li class="todo ' + x.kind + '" id="' + d + '"><div><b id="' + d + '-t" tabindex="-1">' + t[0] + '</b>' + (t[1] ? '<div class="small">' + t[1] + '</div>' : '') + '</div>' + picOf(x.pic) + '<button class="todo-go" id="' + d + '-go" data-act="' + x.act + '" data-id="' + esc(x.id) + '" title="' + esc(x.label) + '" aria-describedby="' + d + '-t"><span class="sr">' + esc(x.label) + '</span></button></li>'; };
    /* Folder problems that need a person come first, with one way to see them all. */
    var hr = ctx.health ? ctx.health(false) : null, stops = hr ? hr.issues.filter(function (i) { return i.severity === 'stop'; }) : [];
    if (stops.length) add('health', function () { return ['The team folder needs attention', esc(stops[0].title) + (stops.length > 1 ? ', and ' + (stops.length - 1) + ' more' : '') + '.']; }, 'health', '', 'Open Folder health', 'pulse');
    var repWait = me && ctx.reportsWaiting ? ctx.reportsWaiting() : {};
    if (me) d.runs.filter(function (r) { return r.state === 'running'; }).forEach(function (r) {
      var mine = r.recorder.person === me, map = R.mapOf(r), nx = mine ? null : R.myNext(r, map, me), nr = Object.prototype.hasOwnProperty.call(repWait, runKey(r)) ? repWait[runKey(r)] : 0;
      var tt = R.isTest(r) ? 'Test run · ' : '';
      if (mine) add('run', function () { return [tt + esc(r.title), 'You\'re checking off steps · ' + esc(K.headline(r, map).text)]; }, 'open-run', runKey(r), 'Open the run', K.listIcon(map, r.types), r);
      else if (nx) add('run', function () { return [tt + esc(r.title), 'You\'re up · ' + K.stepHtml(nx.step, K.refValue(r, map), false)]; }, 'open-run', runKey(r), 'Open the run', K.listIcon(map, r.types), r);
      if (mine && nr) add('run', function () { return [nr + ' report' + (nr === 1 ? '' : 's') + ' to review on ' + esc(r.title), 'A tool says it did ' + (nr === 1 ? 'a step' : 'steps') + '. Accept or decline ' + (nr === 1 ? 'it' : 'each') + ' on the step.']; }, 'open-run', runKey(r), 'Review', 'spark');
    });
    /* Living runs (4.0): to-do requests waiting for this person's decision, one row for all of them; it opens exactly that list. */
    var tdi = me && ctx.todoInbox ? ctx.todoInbox() : [];
    /* Delegations this person may end, whether or not anything waits for them: a grant can always be revoked from here. */
    var tdg = me && ctx.todoGrants ? ctx.todoGrants() : [];
    if (tdg.length) add('todo-grants', function () { return [tdg.length + ' delegation' + (tdg.length === 1 ? '' : 's') + ' you can end', 'A tool or a person may change to-dos without asking on ' + (tdg.length === 1 ? 'a run' : 'runs') + ' you decide for.']; }, 'td-grants', '', 'Delegations', 'people');
    if (tdi.length) add('todo-req', function () { var runs = []; tdi.forEach(function (x) { if (runs.indexOf(x.title) < 0) runs.push(x.title); }); return [tdi.length + ' to-do request' + (tdi.length === 1 ? ' needs' : 's need') + ' your decision', 'On ' + esc(K.capJoin(runs, null, ', ', null, function (left) { return ' and ' + left + ' more runs'; })) + '.']; }, 'td-inbox', '', 'Decide', 'plus');
    /* A plan with a time shows here from 24 hours before it; one without a time shows until someone decides on it. */
    var now = ctx.now(), clash = 'Two decisions on it disagree; check Runs before starting it.';
    byWhen(d.plans.filter(function (p) { return !p._status && !p._decidedEarlier; })).forEach(function (p) {
      var t = whenOf(p), c = PF.requests.claim(p), flag = p._conflicting ? clash : p._copiesDiffer ? copiesLine(p) : null;
      if (t == null) add('plan', function () { return [esc(p.title), flag || (c ? esc(c.name) + ' requested it, by its own account' : esc(p.by ? nameOf(ctx, p.by) : 'Your AI assistant') + ' planned it') + '. Review it before it starts.']; }, 'review-plan', p.id, 'Review the plan', c || !p.by ? 'spark' : 'clock');
      else if (t - now <= 86400000) add('plan', function () { return [esc(p.title), flag || 'Planned for ' + esc(U.dueWords(p.when, now)) + (c ? '. Requested by ' + esc(c.name) + ', by its own account.' : p.by === me ? '' : ', by ' + esc(p.by ? nameOf(ctx, p.by) : 'an AI assistant'))]; }, 'review-plan', p.id, 'Review the plan', { when: t });
    });
    (ctx.lostDrafts ? ctx.lostDrafts() : []).forEach(function (id) { add('draft', function () { return ['Unsaved edits to "' + esc(id) + '"', 'Its draft was removed from the folder. Save it again or copy it.']; }, 'open-process', id, 'Open it', 'edit'); });
    ctx.processes().forEach(function (p) {
      var owner = p.latest && p.latest.map.meta.owner, mine = K.keeps(ctx, p);
      /* A draft and skills that need attention go to whoever looks after the checklist (K.keepers); to everyone when nobody does. */
      /* The number publishing would take: one past every number used, an unusable or still-syncing folder's too (as the dialog says). */
      var nextV = PF.publish.nextVersion(p.taken || (p.all || []).map(function (x) { return x.info; }));
      if (p.draft && p.draftChanged && mine) add('draft', function () { return [esc(p.draftTitle || p.title), 'Its draft has unpublished changes. ' + (p.latest ? 'Publish it as v' + nextV + ' when it\'s ready.' : 'Not published yet.')]; }, 'home-publish', p.id, 'Publish v' + nextV + '…', 'edit');
      if (p.staleSkills && mine) add('skill', function () { return [esc(p.title), p.staleSkills + (p.staleSkills === 1 ? ' skill is' : ' skills are') + ' behind the checklist']; }, 'home-skills', p.id, 'Skills of ' + p.title, 'spark');
      var signer = p.latest && owner ? PF.skills.signer(p.latest, d.people, me, !!(d.failed || {}).people) : '';
      if (signer && !PF.skills.signoffs(d.validations, p.latest).length && !PF.skills.signUnknown(d, p.latest) && PF.skills.readiness(ctx.countedRuns ? ctx.countedRuns(p.latest.map.meta.process) : d.runs, p.latest, null).enough) add('sign', function () { return [esc(p.title) + ' v' + p.latest.info.version + ' is ready for a skill', signer === 'backup' ? 'Enough clean runs. Its owner is away, so as backup owner, you sign it off.' : 'Enough clean runs. As its owner, you sign it off.']; }, 'open-process', p.id, 'Sign it off', 'check');
    });
    K.uniqKeys(items, function (x) { return [x.kind, x.act, x.id, x.label].join('\n'); }).forEach(function (k, i) { items[i].key = k; });
    /* The headline says how things stand (4.3). Beside the big step it's there for a screen reader: the step and the count
       next to it say the same on screen (4.6). */
    var stands = !me ? 'Welcome' : items.length ? items.length + ' thing' + (items.length === 1 ? '' : 's') + ' need' + (items.length === 1 ? 's' : '') + ' you' : st.reading ? 'Still reading the team folder' : 'Nothing needs you';
    var first = firstOf(items), rest = items.filter(function (x) { return x !== first; });
    var h = V.slab(pageHead(me ? 'Hi, ' + esc(nameOf(ctx, me).split(' ')[0]) : 'Home', stands, '', '', 'page-h'), first ? 'quiet sr' : '') + notices(ctx);
    if (st.needsReconnect && ctx.navPending && ctx.navPending()) h += '<div class="notice" role="status"><span>Reconnect to open the page you linked to.</span><button class="mini" data-act="reconnect">Reconnect</button></div>';
    var examples = st.fs && st.fs.kind === 'memory' && !st.needsReconnect ? '<div class="notice"><span><b>You\'re looking at the examples</b>, a made-up team saved in this browser only.</span><button class="btn" data-act="setup-mode" data-id="welcome">Start or join a team</button></div>' : '';
    h += stillReading(ctx, true);
    if (V.setupHome) h += V.setupHome(ctx);
    /* Split: the one thing to do now lies across the line; what happened is left of it, what's ahead is right of it. */
    if (first) h += bigStep(ctx, first);
    else if (me && !st.reading) h += '<section class="big1 idle" aria-label="Your next step"><p>Start a checklist when you\'re ready.</p><div class="acts"><button class="btn go" data-act="runs-start" aria-haspopup="dialog">' + I('play') + 'Start a run</button></div></section>';
    var wide = !!(ctx.wide && ctx.wide());
    var needs = !first ? '' : rest.length ? '<section class="needs" aria-labelledby="todo-h"><h2 id="todo-h">' + rest.length.toLocaleString('en-US') + ' more need' + (rest.length === 1 ? 's' : '') + ' you</h2>' +
      K.list(st, 'home-todo', rest, { draw: function (shown) { return '<ul class="todos">' + shown.map(todo).join('') + '</ul>'; }, keyOf: function (x) { return x.key; }, focusOf: function (k) { return '#todo-' + K.domKey(k) + '-t'; }, page: NEEDS_PAGE }) + '</section>'
      : '<section class="needs none" aria-labelledby="todo-h"><h2 id="todo-h">Nothing else needs you</h2></section>';
    /* Test runs (2.1) are never counted as real runs. */
    var going = goingPanel(ctx, d.runs.filter(function (r) { return r.state === 'running' && !R.isTest(r); }), wide);
    var sides = function (behind, ahead) { return '<div class="sides"><div class="behind">' + behind + '</div><div class="ahead">' + ahead + '</div></div>'; };
    /* Wide, the runs going cross the line, then what finished is left of it and what needs you is right. A phone keeps one
       column: what finished today, what needs you, what's going. */
    if (wide) h += going + sides(finished(ctx, d.runs) + acksPanel(ctx) + myFollowUps(ctx, WIDE_FOLLOWUPS), needs);
    else h += sides(justFinished(ctx, d.runs) + acksPanel(ctx), needs + going + myFollowUps(ctx, HOME_PAGE));
    return '<div class="split-home">' + h + examples + '</div>';
  }
  /* The last run this person was on that ended in the past day, so finishing one doesn't just make it vanish. */
  var JUST_MS = 24 * 60 * 60 * 1000;
  function justFinished(ctx, runs) {
    var me = ctx.state.me, since = ctx.now() - JUST_MS, at = function (r) { return new Date(r.ended.at).getTime(); };
    if (!me) return '';
    var done = runs.filter(function (r) { return r.ended && !R.isTest(r) && at(r) >= since && R.involved(r).indexOf(me) >= 0; }).sort(function (a, b) { return at(b) - at(a); });
    return done.length ? '<section class="just" aria-labelledby="just-h"><div class="sec"><h2 id="just-h">Just finished</h2></div>' + K.runRows(ctx, done.slice(0, 1)) + '</section>' : '';
  }
  /* The last few runs that ended, whatever the day, each with when; Runs has the rest. */
  function finished(ctx, runs) {
    var at = function (r) { return new Date(r.ended.at).getTime() || 0; };
    var done = runs.filter(function (r) { return r.ended && !R.isTest(r); }).sort(function (a, b) { return at(b) - at(a); });
    if (!done.length) return ctx.state.reading ? '' : '<p class="small fin-none">No run has finished yet.</p>';
    return '<section class="just" aria-labelledby="just-h"><div class="sec"><h2 id="just-h">Finished</h2><button class="btn" data-act="nav" data-id="runs">All finished</button></div><ul class="fin">' +
      done.slice(0, DONE_SHOWN).map(function (r) {
        return '<li><button data-act="open-run" data-id="' + esc(runKey(r)) + '"><b title="' + esc(r.title) + '">' + esc(r.title) + '</b><span class="small">' + (r.ended.outcome === 'Completed' ? '' : esc(K.outcomeWord(r.ended.outcome)) + ' · ') + esc(U.day(r.ended.at)) + ', ' + U.hm(r.ended.at) + '</span></button></li>';
      }).join('') + '</ul></section>';
  }
  /* A row's picture: the day of a plan, or an icon. */
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function picOf(p) {
    if (p && p.when != null) { var d = new Date(p.when); return '<span class="cal" aria-hidden="true"><b>' + MONTHS[d.getMonth()] + '</b><span>' + d.getDate() + '</span></span>'; }
    return '<span class="ico">' + I(p || 'check') + '</span>';
  }
  /* The one thing drawn big (4.6): a problem with the folder, then a run's step you can do now, then whatever is first. */
  function firstOf(items) {
    if (!items.length || items[0].kind === 'health') return items[0] || null;
    var runs = items.filter(function (x) { return x.run; }), on = runs.filter(function (x) { return !x.run.paused; });
    var now = on.filter(function (x) { return !R.nextUp(x.run, R.mapOf(x.run), '').kind.match(/blocked|complete/); });
    return now[0] || on[0] || (items.filter(function (x) { return !x.run; })[0]) || items[0];
  }
  function bigStep(ctx, x) {
    var me = ctx.state.me, r = x.run, icon, name, h2, line = '', go = x.label, time = '', must = '';
    if (r) {
      var map = R.mapOf(r), nx = R.nextUp(r, map, me), s = nx.step, mine = r.recorder.person === me ? null : R.myNext(r, map, me);
      name = x.lead ? esc(r.title) + (R.isTest(r) ? ' <span class="badge b-test">Test run</span>' : '') : (R.isTest(r) ? 'Test run · ' : '') + esc(r.title);
      if (nx.kind === 'step' && mine) s = mine.step;
      if (x.lead && !r.recorder.session && r.recorder.person === me && !r.paused) {
        icon = 'people'; h2 = 'Pick up this run'; line = 'It\'s waiting for you to pick it up.'; go = 'Open the run';
      } else if (nx.kind === 'step' && s) {
        icon = (T.get(s.type, r.types) || {}).icon || 'check'; h2 = K.stepHtml(s, K.refValue(r, map), false); go = 'Do this step'; time = K.stepTime(r, s, ctx.now());
        if (s.must) must = '<span class="tag">Must do</span>';
        var who = s.roles.map(function (ro) { return r.roles[ro]; }).filter(function (p) { return p && p !== me; });
        line = mine ? esc(nameOf(ctx, r.recorder.person)) + ' is checking off steps.' : who.length ? esc(nameOf(ctx, who[0])) + ' does it. You check it off.' : '';
      } else if (nx.kind === 'gate') { icon = 'gate'; h2 = esc(nx.gate.title) + '?'; line = esc(nx.hl.sub); go = 'Open the gate'; }
      else if (nx.kind === 'complete') { icon = 'receipt'; h2 = esc(nx.hl.text); line = esc(nx.hl.sub); }
      else { icon = nx.kind === 'paused' ? 'pause' : 'stop'; var hl = K.headline(r, map); h2 = esc(hl.text); line = esc(hl.sub); }
    } else { var t = x.text(); icon = typeof x.pic === 'string' ? x.pic : 'clock'; name = x.kind === 'plan' ? 'Planned' : ''; h2 = t[0]; line = t[1]; }
    /* lead: the Runs page's card says that it needs you, and which checklist and how far along the run is. */
    var warn = '';
    if (x.lead) {
      var t = R.totals(r, R.mapOf(r));
      line = esc(ctx.processTitle(r.process)) + ' · ' + t.done + ' of ' + t.total + ' steps done' + (line ? '. ' + line : '');
      warn = x.warn ? '<p class="warn">' + esc(x.warn) + '</p>' : '';
    }
    return '<section class="big1 ' + x.kind + (r && r.paused ? ' still' : '') + '" aria-label="Your next step"><div class="meta"><span class="ico1">' + I(icon) + '</span><span class="of">' + (x.lead ? K.stat('need', 'Needs you') + ' <span>' + (name || '') + '</span>' : (name || '')) + '</span>' + time + must + '</div><h2 id="next-h" tabindex="-1">' + h2 + '</h2>' + (line ? '<p>' + line + '</p>' : '') + warn +
      '<div class="acts"><button class="btn go" id="next-go" data-act="' + x.act + '" data-id="' + esc(x.id) + '" aria-describedby="next-h">' + esc(go) + '</button></div></section>';
  }
  /* The runs going: yours first, then anyone's, and the paused ones last; the newest first within each. */
  var STANDS = { need: 0, stuck: 1, wait: 2, pause: 3 };
  function byStanding(ctx, runs) {
    return runs.map(function (r) { return { r: r, s: STANDS[R.standing(r, R.mapOf(r), ctx.state.me).s] || 0 }; }).sort(function (a, b) { return a.s - b.s || ((a.r.created || '') < (b.r.created || '') ? 1 : (a.r.created || '') > (b.r.created || '') ? -1 : 0); }).map(function (x) { return x.r; });
  }
  /* The Runs page's going runs under how each stands for the person reading, each group with its count (4.6). One group needs
     no heading. */
  var GROUP_WORDS = { need: 'Needs you', stuck: 'Stuck', wait: 'Waiting', pause: 'Paused' };
  function grouped(ctx, all, always, split) {
    var of = function (r) { var s = R.standing(r, R.mapOf(r), ctx.state.me).s; return GROUP_WORDS[s] ? s : 'wait'; }, counts = Object.create(null);
    all.forEach(function (r) { var s = of(r); counts[s] = (counts[s] || 0) + 1; });
    return function (shown) {
      if (Object.keys(counts).length < 2 && !always) return K.runRows(ctx, shown, split);
      var out = '', i = 0;
      while (i < shown.length) {
        var s = of(shown[i]), j = i + 1;
        while (j < shown.length && of(shown[j]) === s) j++;
        out += '<h3 class="rl-grp">' + GROUP_WORDS[s] + ' · ' + counts[s].toLocaleString('en-US') + '</h3>' + K.runRows(ctx, shown.slice(i, j), split);
        i = j;
      }
      return out;
    };
  }
  function goingPanel(ctx, runs, split) {
    if (!runs.length) return ctx.state.reading ? '' : '<p class="small going-none"><button class="linkish" data-act="nav" data-id="runs">Nothing is running. See finished runs</button></p>';
    var shown = byStanding(ctx, runs).slice(0, HOME_RUNS), n = runs.length.toLocaleString('en-US');
    return '<section class="going" aria-labelledby="go-h"><div class="sec"><h2 id="go-h">' + n + ' run' + (runs.length === 1 ? '' : 's') + ' going</h2><button class="btn" data-act="nav" data-id="runs">' + (runs.length > shown.length ? 'Show all ' + n : 'All runs') + '</button></div>' + K.runRows(ctx, shown, split) + '</section>';
  }

  /* Quiet news about this person's own corrections: published in a version, or declined by someone else. Each has View
     change and Dismiss (remembered in this browser). It never counts as something that needs them. */
  function acksPanel(ctx) {
    var me = ctx.state.me, C = PF.corrections;
    var list = ctx.acks ? ctx.acks() : me ? [].concat.apply([], ctx.processes().map(function (p) { return C.acks(V.corrGroups(ctx, p.id), me, null); })) : [];
    if (!list.length) return '';
    var stepName = function (g) { return '"' + C.targetName(g) + '"'; };
    /* Each row by its acknowledgment's key (what Dismiss remembers), never its place. */
    var rows = list.map(function (a) { return { a: a }; });
    K.uniqKeys(list, function (a) { return a.key; }).forEach(function (k, i) { rows[i].key = k; rows[i].d = 'ack-' + K.domKey(k); });
    return '<section class="plain needs-like" aria-labelledby="ack-h"><h2 id="ack-h">Your corrections</h2>' + K.list(ctx.state, 'home-acks', rows, { page: HOME_PAGE, keyOf: function (x) { return x.key; }, focusOf: function (k) { return '#ack-' + K.domKey(k) + '-t'; }, draw: function (shown) { return '<ul class="todos">' + shown.map(function (x) {
      var a = x.a;
      var gs = a.groups || [a.group], title;
      /* Plain text, escaped once where it's used. */
      if (a.kind === 'landed') title = gs.length === 1 ? 'Your correction to ' + stepName(gs[0]) + ' is published in v' + a.version + '.'
        : 'Your corrections to ' + stepName(gs[0]) + (gs.length === 2 ? ' and ' + stepName(gs[1]) : ' and ' + (gs.length - 1) + ' other steps') + ' are published in v' + a.version + '.';
      else title = nameOf(ctx, a.by) + ' declined your correction: ' + a.reason;
      var sub = ctx.processTitle(a.process) + (a.kind === 'declined' ? ' · ' + stepName(a.group) : '');
      return '<li class="todo ack ' + a.kind + '" id="' + x.d + '"><div><b id="' + x.d + '-t" tabindex="-1">' + esc(title) + '</b><div class="small">' + esc(sub) + '</div></div><span class="row"><button class="btn" data-act="ack-view" data-id="' + esc(a.key) + '" data-process="' + esc(a.process) + '" data-group="' + esc(a.group ? a.group.id : a.groups && a.groups[0] ? a.groups[0].id : '') + '">View change</button>' +
        '<button class="mini" data-act="ack-dismiss" data-id="' + esc(a.key) + '" aria-label="Dismiss: ' + esc(title) + '">Dismiss</button></span></li>';
    }).join('') + '</ul>'; } }) + '</section>';
  }

  /* Open follow-ups this person owns, however old; resolved ones drop off. Like acknowledgments, never counted in Needs you. */
  function myFollowUps(ctx, page) {
    var me = ctx.state.me, all = V.fuList(ctx), mine = PF.followups.mine(all, me), open = all.filter(PF.followups.isOpen).length;
    if (!mine.length && !(ctx.state.fuPick && ctx.state.view === 'home')) return open ? '<p class="small fu-all"><button class="linkish" data-act="nav" data-id="followups">All open follow-ups · ' + open + '</button></p>' : '';
    return '<section class="plain" aria-labelledby="fu-home-h"><div class="sec"><h2 id="fu-home-h">Your follow-ups · ' + mine.length + '</h2><button class="btn" data-act="nav" data-id="followups">All open follow-ups · ' + open + '</button></div>' +
      V.fuPaged(ctx, 'home-fu', mine, all, { page: page }) + '</section>';
  }

  /* ---------- Runs › Follow-ups: every follow-up across runs, and what became of it ---------- */
  function followUpsPage(ctx) {
    var st = ctx.state, me = st.me, all = V.fuList(ctx), F = PF.followups;
    var filter = st.fuFilter === 'all' || st.fuFilter === 'resolved' ? st.fuFilter : 'open';
    var mine = st.fuOwner === 'mine', owned = mine ? all.filter(function (x) { return !!me && x.owner === me; }) : all;
    /* Open work starts with the oldest. The other lists start with the newest. */
    var shown = filter === 'open' ? owned.filter(F.isOpen) : (filter === 'resolved' ? owned.filter(function (x) { return !F.isOpen(x); }) : owned.slice()).reverse();
    var label = filter === 'open' ? (mine ? 'Open and yours' : 'Open') : filter === 'resolved' ? (mine ? 'Resolved and yours' : 'Resolved') : mine ? 'Your follow-ups' : 'Every follow-up';
    var chips = function (label, act, options, current) {
      return '<div class="seg" role="group" aria-label="' + label + '">' + options.map(function (f) {
        return '<button type="button" data-act="' + act + '" data-id="' + f[0] + '" aria-pressed="' + (current === f[0]) + '">' + f[1] + '</button>';
      }).join('') + '</div>';
    };
    var h = V.slab(V.backRow((function (o) { return V.backc('go-back', o.hash, o.place); })(ctx.libOrigin ? ctx.libOrigin('followups') : { hash: '#/runs', place: 'Runs' })) +
      pageHead('Runs', 'Follow-ups', 'Work runs turned up that outlives them. Anyone on the team can say what became of one: done, moved to a ticket or another run, or won\'t do.', '', 'page-h')) + notices(ctx);
    /* Find a follow-up (2.11): by its text, its run, its owner and its step, over the chip's whole list; 50 at a time. */
    var q = K.findQ(st, 'fu'), hit = K.finds(q), stepOf = function (x) { if (!x.f.step) return ''; var r = ctx.findRun ? ctx.findRun(x.runKey) : null, y = r ? M.findStep(R.mapOf(r), x.f.step) : null; return y ? K.stepPlain(y.step, null) : x.f.step; };
    var found = q ? shown.filter(function (x) { return hit([x.text, x.runTitle, x.owner ? nameOf(ctx, x.owner) : '', x.f.ticket, stepOf(x)]); }) : shown;
    /* The heading counts what's listed: under a Find, how many of the chip's list it left. */
    /* What's open is next, so it sits on the blank; what was resolved happened, so it sits on the color. */
    h += '<section class="plain fu-page' + (filter === 'resolved' ? ' was' : '') + '"><div class="row between" style="margin-bottom:10px"><h2 id="fu-list-h" tabindex="-1" style="margin:0">' + label + ' · ' + (q ? found.length.toLocaleString('en-US') + ' of ' + shown.length.toLocaleString('en-US') : shown.length) + '</h2><div class="row">' +
      chips('Follow-up status', 'fu-filter', [['open', 'Open'], ['resolved', 'Resolved'], ['all', 'All statuses']], filter) +
      chips('Follow-up owner', 'fu-owner', [['everyone', 'Everyone'], ['mine', 'Yours']], mine ? 'mine' : 'everyone') + '</div></div>';
    if (!me && shown.length) h += '<p class="small">Choose your name at the top to say what became of a follow-up.</p>';
    /* With no match, the words say which chips apply too, and "No other" beside the row kept for its open form. */
    var fuRows = V.fuPaged(ctx, 'fu', found, all);
    if (K.findOn(st, 'fu', shown.length > 0)) h += K.findBox(st, 'fu', 'Find a follow-up', found.length, shown.length, (filter === 'open' ? 'open ' : filter === 'resolved' ? 'resolved ' : '') + 'follow-up' + (mine ? ' of yours' : ''), { kept: !found.length && !!fuRows });
    h += fuRows || (shown.length ? '' : '<p class="muted">' + (mine && !me ? 'Choose your name to see yours.' : 'No follow-ups match these filters.') + '</p>');
    return h + '</section>';
  }

  /* ---------- Which checklist? (2.16): Runs' Start a run asks which, then opens that checklist's start form ---------- */
  function whichDialog(ctx) {
    var st = ctx.state, pubs = ctx.processes().filter(function (p) { return !!p.latest; }), q = K.findQ(st, 'which'), hit = K.finds(q);
    var found = q ? pubs.filter(function (p) { return hit([p.title, p.id, (p.group || []).join(' / '), p.category]); }) : pubs;
    var h = '<div class="overlay" data-act="close-overlay"><div class="ev-box wc-box" role="dialog" aria-modal="true" aria-labelledby="wc-h"><div class="ev-bar"><h2 id="wc-h" tabindex="-1">Which checklist?</h2><button type="button" class="mini" data-act="close-overlay">Close</button></div>';
    if (!pubs.length) return h + '<p>No published checklists yet.</p><div class="row">' + V.backc('runs-which', '', 'Checklists') + '</div></div></div>';
    h += K.findBox(st, 'which', 'Find a checklist', found.length, pubs.length, 'checklist');
    /* Each row shows what its card shows: its picture, its steps and when it was last run (4.6). The last used come first. */
    var last = lastRuns(ctx), types = (ctx.data.stepTypes || {}).types, when = function (p) { return (last[p.id] && last[p.id].created) || p.lastRun || ''; };
    var order = found.slice().sort(function (a, b) { return when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0; });
    h += K.list(st, 'which', order, { keyOf: function (p) { return p.id; }, focusOf: function (k) { return K.byAct('runs-which', k); }, empty: '',
      draw: function (shown) { return '<ul class="wc-list">' + shown.map(function (p) {
        var map = p.latest.map, n = M.steps(map).length;
        return '<li><button type="button" class="wc-row" data-act="runs-which" data-id="' + esc(p.id) + '"><span class="ico">' + I(K.listIcon(map, types)) + '</span><span class="nm"><b>' + esc(p.title) + '</b>' + K.stepDots(map) +
          '<span class="small">' + (n > 14 ? '' : n + ' step' + (n === 1 ? '' : 's') + ' · ') + (when(p) ? 'last run ' + esc(U.day(when(p))) : 'not run yet') + '</span></span><span class="small">v' + esc(p.latest.info.version) + '</span></button></li>';
      }).join('') + '</ul>'; } });
    return h + '</div></div>';
  }
  V.whichDialog = whichDialog;
  /* ---------- Runs: everything running, planned and finished ---------- */
  function gone(st, r) { return (st.missing || {})[runKey(r)]; }
  function runs(ctx) {
    var st = ctx.state, d = ctx.data;
    var running = d.runs.filter(function (r) { return r.state === 'running' && (st.filter === 'all' || (!!st.me && (r.recorder.person === st.me || Object.keys(r.roles).some(function (k) { return r.roles[k] === st.me; })))); });
    var ended = d.runs.filter(function (r) { return r.state !== 'running'; }).sort(function (a, b) { return (b.ended && b.ended.at || '') < (a.ended && a.ended.at || '') ? -1 : 1; });
    var plans = byWhen(d.plans.filter(function (p) { return !p._status; })), now = ctx.now();
    var going = d.runs.filter(function (r) { return r.state === 'running'; }).length;
    /* Split (DESIGN.md, Where to look): what needs you leads across the line, the other runs follow as rows. With a lead
       card, its button is the page's one, so Start a run steps back. */
    var wide = !!(ctx.wide && ctx.wide()), list = byStanding(ctx, running);
    var lead = list.length && R.standing(list[0], R.mapOf(list[0]), st.me).s === 'need' ? list[0] : null, rest = lead ? list.slice(1) : list;
    /* The runs behind a number in How runs go: the way back to it, top left (2.16). */
    var h = V.slab((st.runFilter && st.runFilter.back ? V.backRow(V.backc('ins-back', null, 'How runs go')) : '') + pageHead('Runs', going === 1 ? '1 run going' : going ? going.toLocaleString('en-US') + ' runs going' : st.reading ? 'Runs' : 'Nothing is running', '', (function () { var n = V.fuList(ctx).filter(PF.followups.isOpen).length; return '<button class="mini" data-act="nav" data-id="followups">' + I('flag') + 'Follow-ups' + (n ? ' · ' + n + ' open' : '') + '</button>'; })() +
      '<button class="btn' + (lead && !(st.runFilter) ? '' : ' go') + '" data-act="runs-start" aria-haspopup="dialog">' + I('play') + 'Start a run</button>')) + notices(ctx);
    /* A run file that can't be read is listed, never left out: it may still be arriving, or need restoring. */
    h += stillReading(ctx, false);
    var bad = (d.unreadable || []).filter(function (u) { return /^runs\//.test(u.path); });
    if (bad.length) h += '<div class="notice bad" role="alert"><span><b>' + (bad.length === 1 ? 'A run file can\'t be read' : bad.length + ' run files can\'t be read') + '.</b> ' + bad.slice(0, 3).map(function (u) { return '<code>' + esc(u.path) + '</code> ' + esc(u.why); }).join('; ') + (bad.length > 3 ? '; and ' + (bad.length - 3) + ' more' : '') + '. ' + (bad.some(function (u) { return ctx.findRun(u.key); }) ? 'What was read before is still shown. ' : '') + 'It may still be arriving.</span><span class="row"><button class="mini" data-act="health">Folder health</button><button class="mini" data-act="recovery" data-id="a-file-cant-be-read">What to do</button></span></div>';
    var cards = function (list) { return K.runRows(ctx, list); };
    /* A filter or the runs behind a number in How runs go (views/insights.js) replace the lists below. */
    /* A plan just saved (2.11) is shown at the top, above the filters, whatever they or a cohort from How runs go leave out,
       until you leave Runs; it has the card's id there. */
    var cardIds = Object.create(null), jp = st.justPlanned ? d.plans.filter(function (p) { return p.id === st.justPlanned.id; })[0] : null;
    if (jp) h += '<section class="panel just-planned" aria-labelledby="jp-h"><h2 id="jp-h">Just planned</h2><ul class="rls">' + planCard(jp, '') + '</ul></section>';
    var cohort = st.runFilter && st.runFilter.cohort, only = V.runsFiltered(ctx, cards);
    /* The filters come after what's running and planned (4.4), and on top once they decide what's listed. */
    if (only) return h + (cohort ? '' : V.runsFilterBar(ctx)) + only;
    var chips = '<div class="seg" role="group" aria-label="Show runs"><button type="button" data-act="filter" data-id="all" aria-pressed="' + (st.filter === 'all') + '">Everyone</button><button type="button" data-act="filter" data-id="mine" aria-pressed="' + (st.filter !== 'all') + '">Mine</button></div>';
    /* Nothing running at all: nothing for the switch to choose between, so no section. */
    if (going) h += '<section class="rl-live' + (list.length ? '' : ' bare') + '" aria-labelledby="going-h"><div class="sec"><h2 id="going-h"><span class="sr">Going now</span></h2>' + chips + '</div>';
    if (lead) h += bigStep(ctx, { run: lead, act: 'open-run', id: runKey(lead), kind: 'run', label: 'Open the run', lead: true,
      warn: lead._conflicts && lead._conflicts.length ? 'Conflict copy found' : gone(st, lead) ? 'Its file is gone from the team folder' : '' });
    if (rest.length) h += K.paged(st, 'runs-running', rest, grouped(ctx, rest, !!lead, wide), runKey);
    else if (!lead) {
      var none = st.reading ? 'None read yet.' : st.filter === 'all' ? (going ? 'Nothing is running.' : '') : st.me ? 'Nothing you\'re checking off or assigned to. Everyone shows the rest.' : 'Choose your name to see yours. Everyone shows the rest.';
      if (none) h += '<p class="muted">' + none + '</p>';
    }
    if (going) h += '</section>';
    /* 50 at a time, soonest first (2.11). Copies of one plan that differ are each shown; only the first keeps the card's id, so
       ids stay unique, and none does while the plan is in Just planned above. */
    var nth = Object.create(null);
    var planKeyed = plans.map(function (p) { nth[p.id] = (nth[p.id] || 0) + 1; return { p: p, key: U.nthKey(p.id, nth[p.id]) }; });
    if (plans.length) h += '<section class="rl-planned" aria-labelledby="planned-h"><h2 id="planned-h">Planned · ' + plans.length.toLocaleString('en-US') + '</h2>' + K.list(st, 'runs-planned', planKeyed, { keyOf: function (x) { return x.key; }, focusOf: function (k) { return '[data-act="review-plan"][data-key="' + K.cssStr(k) + '"]'; }, draw: function (shown) { return '<ul class="rls plans">' + shown.map(function (x) { return planCard(x.p, x.key); }).join('') + '</ul>'; } }) + '</section>';
    function planCard(p, key) {
      var cid = cardIds[p.id] ? '' : ' id="card-' + esc(p.id) + '"', copies = copiesLine(p);
      cardIds[p.id] = true;
      var t = whenOf(p);
      return '<li><button class="rl plan"' + cid + ' data-act="review-plan" data-id="' + esc(p.id) + '"' + (key ? ' data-key="' + esc(key) + '"' : '') + '>' + picOf(t != null ? { when: t } : PF.requests.claim(p) || !p.by ? 'spark' : 'clock') + '<span class="nm"><b title="' + esc(p.title) + '">' + esc(p.title) + '</b><span class="small">' + esc(ctx.processTitle(p.process)) + ' · ' + esc(plannedBy(ctx, p)) + '</span>' + (t != null ? '<span class="small">' + esc(U.dueWords(p.when, now)) + '</span>' : '') + (p._conflicting ? '<span class="small" style="color:var(--stop)"><b>Two decisions on this plan disagree.</b> Someone may have started it already; check Runs before starting it again.</span>' : '') + (p._decidedEarlier && !p._conflicting ? '<span class="small">' + esc(V.earlierWords(p, d)) + '</span>' : '') + (copies ? '<span class="small"' + (p._copiesDiffer ? ' style="color:var(--stop)"' : '') + '>' + copies + '</span>' : '') + (p.note ? '<span class="small">' + esc(p.note) + '</span>' : '') + '</span></button></li>';
    }
    /* The newest 8 finished runs, and any run with a warning; the rest one click away, remembered. */
    var warned = function (r) { return (r._conflicts && r._conflicts.length) || gone(st, r); };
    var flagged = ended.filter(function (r, i) { return i >= 8 && warned(r); }), older = ended.filter(function (r, i) { return i >= 8 && !warned(r); }), allOpen = (st.disc || {})['runs-older'];
    var ended_ = function (list) { return K.runRows(ctx, list, false, true); };
    /* Nothing finished (DESIGN.md, Where to look): one line, no tools and no empty chart. */
    if (!ended.length && !d.legacy.length) {
      var nothing = st.reading ? 'None read yet.' : d.runs.length ? 'No finished runs yet.' : 'No runs yet.';
      return '<div class="split-runs">' + h + '<section class="rl-past none" aria-label="Finished runs"><p class="small">' + nothing + '</p></section></div>';
    }
    h += '<section class="rl-past" aria-labelledby="fin-h"><div class="sec"><h2 id="fin-h">Finished · ' + ended.length.toLocaleString('en-US') + '</h2></div>' +
      '<div class="rl-tools">' + V.runsFilterBar(ctx) + '<button class="mini" data-act="ev-range">' + I('doc') + 'Export evidence…</button></div><div class="rl-two"><div>' +
      (ended.length ? ended_(ended.slice(0, 8)) + (flagged.length ? K.paged(st, 'runs-flagged', flagged, ended_, runKey) : '') + (older.length ? '<details data-disc="runs-older"' + (allOpen ? ' open' : '') + '><summary class="small">Earlier finished runs (' + older.length + ')</summary>' + K.paged(st, 'runs-ended', older, ended_, runKey) + '</details>' : '') : '<p class="small">' + (st.reading ? 'None read yet.' : 'No finished runs yet.') + '</p>') +
      (d.legacy.length ? K.joined(st, 'legacy', d.legacy, function (l) { return esc(l.name || l.file) + (l.ended ? ' (' + esc(l.ended.outcome || 'ended') + ')' : ''); }, { lead: 'From Flightdeck v0.1 (read-only files in <code>runs/</code>): ', noun: 'run' }) : '') + '</div>' + weeksPanel(ctx) + '</div></section>';
    return '<div class="split-runs">' + h + '</div>';
  }

  /* Runs started in each of the last six weeks (4.6): a square for each run while they fit, a bar past that, the number on top.
     Pressing a week lists its runs, with the same rule that counted them (PF.insights.filterRuns). */
  var WEEKS = 6, WK_BOXES = 8;
  function weeksPanel(ctx) {
    var all = ctx.data.runs, now = new Date(ctx.now()), two = function (n) { return (n < 10 ? '0' : '') + n; };
    var ymd = function (d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); };
    if (!all.length) return ctx.state.reading ? '' : '<p class="small wks-none">No runs started in the last six weeks.</p>';
    var ws = [], top = 1;
    for (var i = WEEKS - 1; i >= 0; i--) {
      var a = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay() - 7 * i), b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 6);
      var l = PF.insights.filterRuns(all, { from: ymd(a), through: ymd(b) }), w = { a: a, id: ymd(a) + '/' + ymd(b), n: l.length, done: 0, stop: 0, on: 0 };
      l.forEach(function (r) { var o = PF.insights.outcomeOf(r); w[!PF.insights.isEnded(r) ? 'on' : o === 'Completed' ? 'done' : 'stop']++; }); ws.push(w); top = Math.max(top, w.n);
    }
    if (!ws.some(function (w) { return w.n; })) return '<p class="small wks-none">No runs started in the last six weeks.</p>';
    var now_ = ws[WEEKS - 1].n;
    if (ws.every(function (w, i) { return i === WEEKS - 1 || !w.n; })) return '<p class="small wks-none">' + (now_ === 1 ? '1 run' : now_.toLocaleString('en-US') + ' runs') + ' started this week, none in the five weeks before.</p>';
    var kinds = [['done', 'Done'], ['stop', 'Stopped or canceled'], ['on', 'Still going']];
    return '<section class="plain wks" aria-labelledby="wk-h"><h2 id="wk-h">Runs started each week</h2><div class="wk">' + ws.map(function (w, i) {
      var name = i === WEEKS - 1 ? 'This week' : MONTHS[w.a.getMonth()] + ' ' + w.a.getDate(), said = kinds.filter(function (k) { return w[k[0]]; }).map(function (k) { return w[k[0]] + ' ' + k[1].toLowerCase(); }).join(', ');
      var pic = kinds.map(function (k) { var n = w[k[0]]; if (!n) return ''; if (top > WK_BOXES) return '<i class="' + k[0] + '" style="height:' + Math.max(4, Math.round(n / top * 104)) + 'px"></i>'; var s = ''; for (var j = 0; j < n; j++) s += '<i class="' + k[0] + '"></i>'; return s; }).join('');
      return '<button' + (w.n ? '' : ' disabled') + ' data-act="runs-week" data-id="' + w.id + '" aria-label="' + (i === WEEKS - 1 ? name : 'Week of ' + name) + ': ' + (said || 'none') + '"><b>' + w.n.toLocaleString('en-US') + '</b><span class="bx' + (top > WK_BOXES ? ' tall' : '') + '" aria-hidden="true">' + pic + '</span><small>' + name + '</small></button>';
    }).join('') + '</div><p class="keys" aria-hidden="true">' + kinds.map(function (k) { return '<span class="bx"><i class="' + k[0] + '"></i>' + k[1] + '</span>'; }).join('') + '</p>' + (ws.some(function (w) { return !w.n; }) ? '<p class="small">A week with no runs has nothing to open.</p>' : '') + '</section>';
  }

  /* The tag filter, as a Find box's count says it applies too. */
  function tagWords(chosen) { return !chosen.length ? '' : chosen.length === 1 ? 'with the tag you chose' : 'with the tags you chose'; }
  /* ---------- Processes: the templates, in the team's hierarchy ---------- */
  /* The checklists run last lead the page (4.3, and from 4 checklists on since 4.6): the newest 3, larger, each with its last run
     drawn. One still going is opened, never started again beside itself by a press here. */
  function recent(procs) {
    if (procs.length < 4) return [];
    return procs.filter(function (p) { return p.lastRun && p.latest; }).sort(function (a, b) { return a.lastRun < b.lastRun ? 1 : a.lastRun > b.lastRun ? -1 : 0; }).slice(0, 3);
  }
  /* The newest run of each checklist, tests left out. */
  function lastRuns(ctx) {
    var last = Object.create(null);
    ctx.data.runs.forEach(function (r) { if (!PF.run.isTest(r) && (!last[r.process] || r.created > last[r.process].created)) last[r.process] = r; });
    return last;
  }
  function processesPage(ctx) {
    var st = ctx.state, procs = ctx.processes(), has = hasTags(ctx);
    var h = V.slab(pageHead('Start a checklist', 'Start a checklist', '', '<button class="mini" data-act="nav" data-id="skills">' + I('spark') + 'Skills</button><button class="mini" data-act="nav" data-id="types">Step types</button><button class="btn" data-act="new-process">' + I('plus') + 'New checklist</button>')) + notices(ctx);
    /* More than one is one notice, announced once, with a way to each in a fold 50 at a time (2.11); every editor's text is kept. */
    var lost = ctx.lostDrafts ? ctx.lostDrafts() : [];
    if (lost.length === 1) h += '<div class="notice warn" role="status"><span>You have unsaved edits to <b>' + esc(lost[0]) + '</b>, whose draft was removed from the folder.</span><button class="mini" data-act="open-process" data-id="' + esc(lost[0]) + '">Open it</button></div>';
    else if (lost.length) h += '<div class="notice warn lost-drafts"><span><b role="status">' + lost.length.toLocaleString('en-US') + ' drafts you were editing aren\'t in the folder anymore.</b> Your edits to each are kept here: open one to save it again or copy it.' +
      '<details data-disc="lost-drafts"' + ((st.disc || {})['lost-drafts'] ? ' open' : '') + '><summary class="small">Which drafts</summary>' +
      K.list(st, 'lost-drafts', lost, { keyOf: function (id) { return id; }, focusOf: function (k) { return K.byAct('open-process', k); }, draw: function (shown) { return '<ul class="small">' + shown.map(function (id) { return '<li><button class="linkish" data-act="open-process" data-id="' + esc(id) + '">' + esc(id) + '</button></li>'; }).join('') + '</ul>'; } }) +
      '</details></span></div>';
    var chosen = st.tags || [], tagged = procs.filter(function (p) { return has(p.tags); }), q = K.findQ(st, 'processes'), hit = K.finds(q);
    var found = q ? tagged.filter(function (p) { return hit([p.title, p.draftTitle || '', p.id, (p.group || []).join(' / '), p.category, (p.tags || []).join(' ')]); }) : tagged;
    /* One card a checklist (4.6): its picture, its name, its steps as dots or that it's going, and Start or Open. The card opens
       the checklist. What the row said before (its version, its last run) is in its hidden words and on its page. */
    var last = lastRuns(ctx), types = (ctx.data.stepTypes || {}).types;
    var card = function (p, lead) {
      PF.perf.add('procs.rows');
      var pub = p.latest, info = pub ? 'v' + pub.info.version : p.proposedOnly ? 'Proposed, not drafted yet' : 'Not published yet';
      var flags = [];
      if (p.draftChanged) flags.push(p.draftTitle ? 'Renamed to ' + p.draftTitle + ' in the draft' : 'Draft changes');
      if (p.clashes.length) flags.push('Version clash');
      if (p.proposed && p.proposed.list.some(function (x) { return x.fit === 'ready' || x.fit === 'older' || x.fit === 'review' || x.fit === 'already'; })) flags.push('Proposed changes');
      /* Only skills that need someone, by name, each a link to its own page; the rest are on the checklist's page. */
      var off = p.skills.filter(function (x) { return x.status.s === 'update' || x.status.s === 'missing'; }), more = off.length - CHIPS;
      var skills = off.length ? '<div class="pskills">' + off.slice(0, CHIPS).map(function (x) {
        var pill = SKILL_PILL[x.status.s] || SKILL_PILL.missing;
        return '<button class="skillchip" data-act="open-skill" data-id="' + esc(x.skill.file || x.skill.name) + '">' + I('spark') + esc(x.skill.name) + ' <span class="pill ' + pill[0] + '">' + pill[1] + '</span></button>';
      }).join('') + (more > 0 ? '<span class="small">+' + more.toLocaleString('en-US') + ' more skill' + (more === 1 ? '' : 's') + '</span>' : '') + '</div>' : '';
      var r = last[p.id], going = r && !r.ended, who = r && r.recorder && r.recorder.person, day = r ? (U.day(r.created) === U.day(new Date(ctx.now()).toISOString()) ? 'today' : U.day(r.created)) : p.lastRun ? U.day(p.lastRun) : '';
      var did = day ? (going ? 'started ' : 'last run ') + day + (who ? ' by ' + (who === st.me ? 'you' : K.nameOf(ctx, who)) : '') : '';
      /* A lead card draws its last run, and says when in words the others keep for screen readers. */
      var pic = lead && r ? K.runLine(r, PF.run.mapOf(r), 16) + (going ? K.stat('work', 'Going now') : '') + '<span class="small">' + esc(did.charAt(0).toUpperCase() + did.slice(1)) + '</span>' : going ? K.stat('work', 'Going now') : pub ? K.stepDots(pub.map) : '<span class="small">' + info + '</span>';
      return '<li class="ck' + (lead ? ' lead' : '') + '"><div class="ck-c"><span class="ico">' + I(K.listIcon(pub && pub.map, types)) + '</span><span class="nm"><button class="t" data-act="open-process" data-id="' + esc(p.id) + '" title="' + esc(info + (did ? ' · ' + did : '')) + '">' + esc(p.title) + '</button>' +
        pic + (flags.length ? '<span class="small warn">' + esc(flags.join(' · ')) + '</span>' : '') + '<span class="sr">' + (pub ? info : '') + (did && !lead ? ', ' + esc(did) : '') + '</span></span>' +
        (going ? '<button class="btn" data-act="open-run" data-id="' + esc(K.runKey(r)) + '" aria-label="Open the run of ' + esc(p.title) + '">Open</button>' : pub ? '<button class="btn" data-act="start" data-id="' + esc(p.id) + '" aria-label="Start a run of ' + esc(p.title) + '">Start</button>' : '') + '</div>' + skills + '</li>';
    };
    h += '<div class="ck-find">' + (K.findOn(st, 'processes', procs.length > 0) ? K.findBox(st, 'processes', 'Find a checklist', found.length, tagged.length, 'checklist', { by: tagWords(chosen) }) : '') + K.tagBar(allTags(ctx, chosen), chosen, st.disc, st) + '</div>';
    /* What's going now leads, then what was used last. */
    var going = function (p) { return last[p.id] && !last[p.id].ended ? 0 : 1; };
    var top = !q && !chosen.length ? recent(procs).slice().sort(function (a, b) { return going(a) - going(b); }) : [];
    if (top.length) h += '<section class="plain recent" aria-labelledby="procs-recent"><h2 id="procs-recent">Used lately</h2><ul class="cks">' + top.map(function (p) { return card(p, true); }).join('') + '</ul></section>';
    /* With a few checklists, one heading for each top group, and the ones above aren't listed twice; with many, every level is
       a fold, and the folds keep every checklist. */
    var few = procs.length < MANY, listed = few && top.length ? found.filter(function (p) { return top.indexOf(p) < 0; }) : found;
    h += '<section class="plain cklist" id="procs-all"><h2 class="sr">' + (listed.length < found.length ? 'Other checklists' : 'All checklists') + '</h2>' + (procs.length ? K.treeList(st, 'processes', listed, function (p) { var g = p.group && p.group.length ? p.group : [p.category]; return few ? g.slice(0, 1) : g; }, function (p) {
      return card(p);
    /* Scoped to this list: the lost-drafts notice above can have a button for the same checklist (2.11). */
    }, { keyOf: function (p) { return p.id; }, focusOf: function (id) { return '#procs-all ' + K.byAct('open-process', id); } }) : '<p class="small">No checklists yet. Choose <b>New checklist</b>, or ask your AI assistant: <code>/flightdeck-new-checklist</code>.</p>') + '</section>';
    return h;
  }

  /* ---------- Skills: what they are, which need attention, and which processes are ready to become one ---------- */
  /* A skill's row in one of the page's lists (pre: sk-att- or sk-all-), its button with an id of its own from the row's key, so
     Show more in one list never focuses the same skill in another, or another registration with its name (2.11). */
  function skillRow(pre) { return function (k) {
    PF.perf.add('skills.rows');
    var s = k.x.skill, pill = SKILL_PILL[k.x.status.s] || SKILL_PILL.missing;
    return '<li><button id="' + esc(pre + k.key) + '" data-act="open-skill" data-id="' + esc(s.file || s.name) + '"><span class="t">' + I('spark') + esc(s.name) + (s.version ? ' <span class="small">' + esc(s.version) + '</span>' : '') + '</span><span class="pill ' + pill[0] + '">' + pill[1] + '</span><span class="small">' + (k.p.id ? 'Automates ' + esc(k.p.title) + ' v' + esc(s.implements) + (s.steps ? ' · ' + s.steps.length + ' step' + (s.steps.length === 1 ? '' : 's') : ' · the whole checklist') : esc(k.x.status.text)) + '</span>' + K.tagChips(s.tags) + '</button></li>';
  }; }
  function skillsPage(ctx) {
    var st = ctx.state, d = ctx.data, has = hasTags(ctx), skills = [], orphans = ctx.orphanSkills ? ctx.orphanSkills() : [];
    ctx.processes().forEach(function (p) { p.skills.forEach(function (x) { skills.push({ x: x, p: p }); }); });
    orphans.forEach(function (x) { if (!x.skill.name && x.skill.file) x.skill.name = x.skill.file; skills.push({ x: x, p: { id: '', title: 'No matching checklist', group: ['Not matched'], category: 'Not matched' } }); });
    var attention = skills.filter(function (k) { return k.x.status.s === 'update' || k.x.status.s === 'missing'; });
    var ready = ctx.processes().filter(function (p) { return p.latest && !p.skills.length && PF.skills.signoffs(d.validations, p.latest).length; });
    var og = ctx.libOrigin ? ctx.libOrigin('skills') : { hash: '#/processes', place: 'Checklists', view: '' };
    var h = V.slab(V.backRow(V.backc('go-back', og.hash, og.place)) + pageHead('Skills', 'Skills', 'AI automations built from your checklists.')) + notices(ctx);
    if (d.skillsSkipped) h += '<div class="notice warn" role="status"><span><b>' + d.skillsSkipped + ' more skill registration' + (d.skillsSkipped === 1 ? ' wasn\'t' : 's weren\'t') + ' read.</b> Flightdeck reads the first 500 in <code>skills/</code>, by name.</span><button class="mini" data-act="health">Folder health</button></div>';
    /* The how-to is the page's job when there are no skills yet; after that it's a closed reference. */
    h += '<details class="panel"' + (skills.length ? '' : ' open') + '><summary><h2 style="display:inline">How a checklist becomes a skill</h2></summary><ol class="howto">' +
      '<li><b>Prove it.</b><span>Run a published version until it has 3 clean runs.</span></li>' +
      '<li><b>Sign it off.</b><span>The checklist\'s owner confirms the version is ready.</span></li>' +
      '<li><b>Brief your AI assistant.</b><span>Copy the brief from the checklist\'s page; your AI assistant builds the skill.</span></li>' +
      '<li><b>Register it.</b><span>Your AI assistant adds <code>skills/&lt;name&gt;.json</code>: where it lives, what it implements.</span></li>' +
      '<li><b>Stay in step.</b><span>When the checklist changes, the skill shows here as needing an update, with a brief.</span></li></ol></details>';
    /* Each skill's key is its file, made unique (two registrations can share a name); Show more focuses its row's button. */
    var seen = Object.create(null);
    skills.forEach(function (k) { var b = k.x.skill.file || k.x.skill.name; seen[b] = (seen[b] || 0) + 1; k.key = U.nthKey(b, seen[b]); });
    var skillKey = function (k) { return k.key; }, focusIn = function (pre) { return function (key) { return K.byId(pre + key); }; };
    if (attention.length) h += '<section class="panel skills-need" aria-labelledby="att-h"><h2 id="att-h">Needs an update · ' + attention.length + '</h2><p class="small">Their checklist changed. Open one to copy the update brief.</p>' +
      K.list(st, 'sk-att', attention, { draw: function (shown) { return '<ul class="plist">' + shown.map(skillRow('sk-att-')).join('') + '</ul>'; }, keyOf: skillKey, focusOf: focusIn('sk-att-') }) + '</section>';
    /* A signed-off version that no skill implements yet: the one action is to brief the AI assistant. The row whose brief is
       open stays drawn. */
    if (ready.length) h += '<section class="panel" aria-labelledby="rdy-h"><h2 id="rdy-h">Ready to become a skill · ' + ready.length + '</h2>' + K.list(st, 'sk-ready', ready, { draw: function (shown) { return '<ul class="rlist">' + shown.map(function (p) {
      return '<li><div class="row"><button class="link t" data-act="open-process" data-id="' + esc(p.id) + '">' + esc(p.title) + ' v' + p.latest.info.version + '</button><button class="btn go" data-act="copy-brief" data-id="create:' + esc(p.id) + '">' + I('copy') + 'Copy brief</button></div>' + V.briefBox(st, 'create:' + p.id) + '</li>';
    }).join('') + '</ul>'; }, keyOf: function (p) { return p.id; }, focusOf: function (id) { return K.byAct('open-process', id); }, keep: st.brief && /^create:/.test(st.brief.key) ? [st.brief.key.slice(7)] : [], keptLabel: 'Its brief is open' }) + '</section>';
    var chosen = st.tags || [], tagged = skills.filter(function (k) { return has(k.x.skill.tags); }), q = K.findQ(st, 'skills'), hit = K.finds(q);
    var found = q ? tagged.filter(function (k) { return hit([k.x.skill.name, k.p.title, k.p.id, (k.x.skill.tags || []).join(' ')]); }) : tagged;
    h += '<section class="panel" aria-labelledby="all-h"><h2 id="all-h">All skills · ' + skills.length + '</h2>' + (K.findOn(st, 'skills', skills.length > 0) ? K.findBox(st, 'skills', 'Find a skill', found.length, tagged.length, 'skill', { by: tagWords(chosen) }) : '') + K.tagBar(skillTags(skills, chosen), chosen, st.disc, st) + (skills.length ? K.treeList(st, 'skills', found, function (k) { return k.x.skill.group.length ? k.x.skill.group : (k.p.group && k.p.group.length ? k.p.group : [k.p.category || 'Other']); }, skillRow('sk-all-'), { keyOf: skillKey, focusOf: focusIn('sk-all-') })
      : '<p class="small">No skills yet. Follow the steps above: once a checklist version is signed off, its page has the brief your AI assistant needs.</p>') + '</section>';
    return h;
  }

  V.planWhen = whenOf; V.plannedBy = plannedBy; V.planCopies = copiesLine; V.home = home; V.weeksPanel = weeksPanel; V.runs = runs; V.followUpsPage = followUpsPage; V.processesPage = processesPage; V.skillsPage = skillsPage; V.pageHead = pageHead;
})();
