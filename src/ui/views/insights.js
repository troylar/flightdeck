/* Insights on a process page (How runs go), and the Runs page's filters and drill-downs (docs/design.md section 23). The
   numbers come from PF.insights; this file only draws them. Charts are inline SVG drawn to scale with the page's tokens,
   and every chart has a text or table equivalent. */
(function () {
  'use strict';
  var K = PF.vk, V = PF.views, U = PF.util, I = PF.insights, IC = PF.icons.icon, esc = U.esc;
  var nameOf = K.nameOf;

  /* "41 min", "2 h 5 min", "3 days 4 h": typical times are approximate, so seconds would be false precision. */
  function about(ms) {
    if (ms == null) return '';
    var m = Math.round(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (m < 1) return 'under a minute';
    if (d >= 2) return d + ' days' + (h % 24 ? ' ' + (h % 24) + ' h' : '');
    return h ? h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min';
  }
  function hms(ms) { if (ms == null || ms === '') return 'time unknown'; var d = new Date(ms); return isNaN(d) ? 'time unknown' : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }); }
  function plural(n, one, many) { return I.num(n) + ' ' + (n === 1 ? one : many || one + 's'); }

  /* What PF.insights reads, from what the app has accepted: runs, which ones couldn't be read or are gone, parts that failed,
     decisions that couldn't be read, a load still under way, and the process's corrections and follow-ups. */
  function input(ctx, pid) {
    var st = ctx.state || {}, d = ctx.data || {}, status = {};
    Object.keys((st.unread || {}).runs || {}).forEach(function (k) { status[k] = 'unread'; });
    Object.keys(st.missing || {}).forEach(function (k) { status[k] = 'missing'; });
    var mine = function (list) { return (list || []).filter(function (u) { return u.process === pid; }).length; };
    return { runs: d.runs || [], runStatus: status, failedParts: d.failed || {}, decisionsUnread: { corrections: mine(d.corrUnread), followups: mine(d.fuUnread) },
      loading: st.reading || null, corrections: V.corrGroups ? V.corrGroups(ctx, pid) : [], followUps: V.fuList ? V.fuList(ctx) : [] };
  }
  /* Worked out once per redraw when the app hands a memo (ctx.insightsMemo), else every time (the views tests). */
  function insightsOf(ctx, pid, folder, includeRunning) {
    var memo = ctx.insightsMemo, k = pid + '\n' + folder + '\n' + !!includeRunning;
    if (memo && memo[k]) return memo[k];
    var res = I.forProcess(input(ctx, pid), pid, { now: ctx.now(), folder: folder, includeRunning: !!includeRunning });
    if (memo) memo[k] = res;
    return res;
  }
  function folderList(ctx, p) { return I.folders(ctx.data.runs || [], p.id, p.all || [], p.clashes || []); }
  /* The folder picked on this process page, else the latest version if it has runs, else the newest folder with runs. */
  function chosen(ctx, p, list) {
    var want = (ctx.state.insFolder || {})[p.id], find = function (f) { return list.filter(function (x) { return x.folder === f; })[0]; };
    if (want && find(want)) return want;
    var latest = p.latest && find(p.latest.info.folder);
    if (latest && latest.runs) return latest.folder;
    var used = list.filter(function (x) { return x.runs; })[0];
    return used ? used.folder : latest ? latest.folder : list.length ? list[0].folder : null;
  }
  function verLabel(f) { return 'v' + f.version + (f.clash ? ' · Clash · ' + f.folder : ''); }
  /* A count that opens the runs behind it; a zero is plain text. */
  function link(path, text, hits) {
    if (!hits) return esc(text);
    return '<button class="linkish" data-act="ins-runs" data-id="' + esc(path) + '">' + esc(text) + '</button>';
  }
  /* The one way a number says what it left out ("Not counted: 1 run, a time is later than now, by the recorder's clock"),
     from its qualifications (PF.insights q). How runs go, Compare versions and the flight plan all use it. hide: reasons
     the place already says another way ('incomplete' for a row with its own history-incomplete link). */
  /* The same, inline after a number: a word apart from it ("0 of 3 runs Not counted", not "runsNot"). */
  function after(q, hide) { var h = qualLine(q, hide, 'span'); return h ? ' ' + h : ''; }
  function qualLine(q, hide, tag) {
    var t = I.notCounted(q, hide);
    return t ? '<' + (tag || 'p') + ' class="small ins-q">' + esc(t) + '</' + (tag || 'p') + '>' : '';
  }

  /* ---------- How runs go ---------- */
  function page(ctx, p) {
    var list = folderList(ctx, p);
    /* No version: nothing to show (process.js says there are no runs yet), but Find for versions stays while it has text or
       focus, with that line after it (K.findOn, code review round 20). */
    if (!list.length) return K.findOn(ctx.state, 'ins-folder', false) ? '<section class="panel"><div class="row">' + K.select(ctx.state, 'ins-folder', [], '', { attrs: ' data-bound data-nav-safe', noun: 'version' }).box + '</div><p class="small">No runs yet. This fills in after the first run.</p></section>' : '';
    var folder = chosen(ctx, p, list), f = list.filter(function (x) { return x.folder === folder; })[0];
    var res = insightsOf(ctx, p.id, folder, false);
    return summary(ctx, p, res, list, f) + timePanel(ctx, res) + hotSpots(ctx, res) + followUps(ctx, res) + roles(ctx, res) + counted() + compare(ctx, p, list);
  }
  function summary(ctx, p, res, list, f) {
    var h = '<section class="panel ins ins-lead" aria-labelledby="ins-h"><div class="row between ins-head"><h2 id="ins-h" tabindex="-1">' + IC('chart') + 'How runs go</h2>';
    /* Every version, newest first: 50 at a time, with Find past 50 (K.select). A single version is just named, unless its Find
       has text or focus (K.findOn, code review round 20). */
    var vs = K.findOn(ctx.state, 'ins-folder', list.length > 1) ? K.select(ctx.state, 'ins-folder', list.map(function (x) { return { v: x.folder, t: verLabel(x) + ' · ' + plural(x.runs, 'run'), place: x.folder }; }), f.folder, { attrs: ' data-bound data-nav-safe', noun: 'version' }) : null;
    h += vs ? '<span class="ins-pick">' + vs.box + '<label for="ins-folder">Version</label>' + vs.select + vs.more + '</span>' : '<span class="small">' + esc(verLabel(f)) + '</span>';
    h += '</div>';
    if (f.clash) h += '<div class="notice warn"><span>Two folders are numbered v' + f.version + '. Each is counted on its own; this is <code>' + esc(f.folder) + '</code>.</span></div>';
    /* What the numbers can't count, one notice however many there are (2.11): one note as it reads, more in a fold. */
    if (res.notes.length === 1) h += '<div class="notice warn" role="status"><span>' + esc(res.notes[0]) + '</span></div>';
    else if (res.notes.length) h += '<div class="notice warn ins-notes" role="status"><div><b>' + res.notes.length + ' things these numbers can\'t count.</b><details data-disc="ins-notes"' + ((ctx.state.disc || {})['ins-notes'] ? ' open' : '') + '><summary class="small">What they are</summary>' +
      K.list(ctx.state, 'ins-notes', K.uniqKeys(res.notes, function (t) { return t; }).map(function (k, i) { return { t: res.notes[i], k: K.domKey(k) }; }), { keyOf: function (x) { return x.k; }, focusOf: function (k) { return '#ins_note_' + k; }, draw: function (shown) { return '<ul class="small">' + shown.map(function (x) { return '<li id="ins_note_' + x.k + '" tabindex="-1">' + esc(x.t) + '</li>'; }).join('') + '</ul>'; } }) + '</details></div></div>';
    var r = res.runs, outs = Object.keys(r.outcomes);
    h += usual(res) + '<ul class="ins-sum">' +
      '<li><span class="big">' + link('runs:all', I.num(r.n), r.n) + '</span><span class="small">' + (r.n === 1 ? 'run' : 'runs') + ' of v' + f.version + '</span></li>' +
      outs.map(function (o) { return '<li><span class="big">' + link('runs:o:' + o, I.num(r.outcomes[o].length), 1) + '</span><span class="small">' + esc(o.toLowerCase()) + '</span></li>'; }).join('') +
      (r.running ? '<li><span class="big">' + link('runs:running', I.num(r.running), 1) + '</span><span class="small">still going</span></li>' : '') + '</ul>';
    h += outcomeSquares(r);
    if (res.pool.n && !I.rated(res.pool.n)) h += '<p class="small">' + esc(I.FEW) + ' Under 5 runs, only counts are shown.</p>';
    /* How they're counted and what they leave out, folded (4.6). The summary says when runs are left out. */
    var out = res.excluded.length;
    h += '<details class="ins-about" data-disc="ins-about"' + ((ctx.state.disc || {})['ins-about'] ? ' open' : '') + '><summary class="small">About these numbers' + (out ? ' · ' + out + (out === 1 ? ' reason' : ' reasons') + ' a run isn\'t counted' : '') + '</summary>';
    h += '<p class="small">As of ' + esc(hms(res.now)) + '. Every number counts runs of this version only, says how many runs it\'s out of, and opens the runs behind it.' + (res.pool.note ? ' ' + esc(res.pool.note) : '') + '</p>';
    /* A run never read has no copy to show: Folder health lists its file. */
    if (res.excluded.length) h += '<ul class="small ins-ex">' + res.excluded.map(function (e) { return '<li>' + esc(e.text) + ' ' + (e.why === 'unknown' ? '<button class="linkish" data-act="health">Folder health</button>' : link('ex:' + e.why, e.keys.length === 1 ? 'Show it' : 'Show them', 1)) + '</li>'; }).join('') + '</ul>';
    if (res.history.incomplete.length) h += '<p class="small">' + esc(plural(res.history.incomplete.length, 'run')) + ' started before Flightdeck kept a full record of what went off-script, so the "ever" numbers count ' + (res.history.incomplete.length === 1 ? 'it' : 'them') + ' apart as history incomplete, never as clean.</p>';
    return h + '</details></section>';
  }
  /* A square for each run of this version, by how it went: the same squares as Runs' weeks. Past 60 they're one bar. */
  var SQUARES = 60;
  function outcomeSquares(r) {
    var done = (r.outcomes.Completed || []).length, stop = Object.keys(r.outcomes).reduce(function (n, o) { return n + (o === 'Completed' ? 0 : r.outcomes[o].length); }, 0), all = done + stop + r.running;
    if (!all) return '';
    var kinds = [['done', done], ['stop', stop], ['on', r.running]];
    var squares = '';
    if (all <= SQUARES) kinds.forEach(function (k) { for (var i = 0; i < k[1]; i++) squares += '<i class="' + k[0] + '"></i>'; });
    var pic = all <= SQUARES ? squares : kinds.map(function (k) { return k[1] ? '<i class="' + k[0] + '" style="flex:' + k[1] + '"></i>' : ''; }).join('');
    return '<div class="bx ins-bx' + (all > SQUARES ? ' run' : '') + '" aria-hidden="true">' + pic + '</div>';
  }

  /* Completed runs as dots on one line, to scale from zero to the longest, with the median marked. Each dot opens its run
     with the mouse; the dots stay out of the tab order, since the table under it is the keyboard path. At most DOTS are
     drawn, the latest to end, so a big folder doesn't put thousands of links on the page; the table has every run. */
  var DOTS = 300;
  function dotStrip(ctx, all, median) {
    var values = all.length > DOTS ? all.slice().sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; }).slice(0, DOTS) : all;
    var W = 600, R0 = 9, pad = 12, max = Math.max.apply(null, all.map(function (v) { return v.ms; }).concat([1]));
    /* Across in percent of W, so the chart takes the panel's width and the dots keep their size. W is what dots are kept apart in. */
    var x = function (ms) { return pad + (W - 2 * pad) * ms / max; }, pc = function (n) { return (100 * n / W).toFixed(2) + '%'; }, rows = [], dots = '';
    values.slice().sort(function (a, b) { return a.ms - b.ms; }).forEach(function (v) {
      var cx = x(v.ms), row = 0;
      while (row < 2 && rows[row] != null && cx - rows[row] < 2 * R0 + 1) row++;
      rows[row] = cx;
      var r = ctx.findRun ? ctx.findRun(v.key) : null, name = (r ? r.title : v.key) + ', ' + about(v.ms);
      dots += '<a href="#" class="ins-dot-a" tabindex="-1" data-act="go" data-view="run" data-run="' + esc(v.key) + '" aria-label="' + esc(name) + '"><title>' + esc(name) + '</title><circle class="ins-hit" cx="' + pc(cx) + '" cy="' + (64 - row * 20) + '" r="14"/><circle class="ins-dot" cx="' + pc(cx) + '" cy="' + (64 - row * 20) + '" r="' + R0 + '"/></a>';
    });
    var mx = x(median);
    return '<div class="ins-chart"><svg class="ins-strip" role="group" aria-label="Completed runs by active time, from 0 to ' + esc(about(max)) + '">' +
      '<line class="ins-axis" x1="' + pc(pad) + '" x2="' + pc(W - pad) + '" y1="76" y2="76"/>' +
      '<line class="ins-mid" x1="' + pc(mx) + '" x2="' + pc(mx) + '" y1="4" y2="76"><title>Median ' + esc(about(median)) + '</title></line>' + dots + '</svg>' +
      '<div class="ins-ticks small" aria-hidden="true"><span>0</span><span>' + esc(about(max)) + '</span></div>' +
      (all.length > DOTS ? '<p class="small">The latest ' + DOTS + ' of ' + I.num(all.length) + ' completed runs are drawn; the table has them all.</p>' : '') + '</div>';
  }
  /* A bar against its own denominator: a track for every run, the filled part for the runs counted. Only from 5 runs. */
  function bar(hits, n) {
    if (!I.rated(n)) return '<span class="ins-nobar"></span>';
    var w = Math.max(hits ? 1 : 0, Math.round(1000 * hits / n) / 10);
    return '<svg class="ins-bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="ins-track" width="100" height="8" rx="2"/><rect class="ins-fill" width="' + w + '" height="8" rx="2"/></svg>';
  }
  /* What a person comes for: how long it takes, and how many runs say so. */
  function usual(res) {
    var d = res.duration; if (!d.n) return '';
    return '<p class="ins-usual">Typical completed run: <b>' + esc(about(d.median)) + '</b>' + (d.q1 != null ? ' <span class="small">middle half ' + esc(about(d.q1)) + ' to ' + esc(about(d.q3)) + '</span>' : '') + '</p>' +
      '<p class="small">' + link('dur', I.num(d.n) + ' of ' + plural(d.of, 'completed run'), d.n) + '. Paused time isn\'t counted.</p>';
  }
  function timePanel(ctx, res) {
    var d = res.duration, h = '<section class="panel ins" aria-labelledby="ins-time-h"><h2 id="ins-time-h">' + IC('clock') + 'Time</h2>';
    if (!d.n) h += '<p class="small">No completed runs with times that can be read yet.</p>';
    else {
      h += dotStrip(ctx, d.values, d.median);
      var rows = function (list) { return '<div class="grid-wrap"><table class="grid"><thead><tr><th scope="col">Run</th><th scope="col">Active time</th></tr></thead><tbody>' +
        list.map(function (v) { var r = ctx.findRun ? ctx.findRun(v.key) : null; return '<tr id="ins-row-' + esc(v.key.replace(/\//g, '-')) + '"><td><button class="linkish" id="ins_go_' + esc(v.key.replace(/\//g, '-')) + '" data-act="go" data-view="run" data-run="' + esc(v.key) + '">' + esc(r ? r.title : v.key) + '</button></td><td>' + esc(about(v.ms)) + '</td></tr>'; }).join('') + '</tbody></table></div>'; };
      h += '<details data-disc="ins-dur-table"' + ((ctx.state.disc || {})['ins-dur-table'] ? ' open' : '') + '><summary class="small">The same as a table</summary>' +
        K.list(ctx.state, 'ins-dur', d.values.slice().sort(function (a, b) { return a.ms - b.ms; }), { draw: rows, keyOf: function (v) { return 'ins-row-' + v.key.replace(/\//g, '-'); }, focusOf: function (k) { return K.byId('ins_go_' + k.slice(8)); } }) + '</details>';
    }
    h += qualLine(d.q);
    if (res.phases.length) {
      /* The scale is every phase's; only the 50 drawn (2.11) are built, in checklist order. */
      var top = Math.max.apply(null, res.phases.map(function (x) { return x.median || 0; }).concat([1]));
      h += '<h3 id="ins-ph-h" tabindex="-1">Each phase</h3>' + K.list(ctx.state, 'ins-ph', res.phases, { keyOf: function (x) { return 'ins-ph-' + x.id; }, focusOf: function (k) { return K.byId('ins_ph_' + k.slice(7)); }, draw: function (shown) { return '<ul class="ins-phases">' + shown.map(function (x) {
        PF.perf.add('ins.phase');
        var w = x.median != null ? Math.max(1, Math.round(1000 * x.median / top) / 10) : 0;
        var pi = res.phases.indexOf(x);
        return '<li class="' + K.phaseBand(pi).replace('ph-band ', '') + '"><div class="ins-row"><span class="ins-lab" id="' + esc('ins_ph_' + x.id) + '" tabindex="-1">' + K.phaseNum(pi) + '<span>' + esc(x.title) + '</span></span>' +
          (x.n ? '<svg class="ins-bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="ins-track" width="100" height="8" rx="2"/><rect class="ins-fill" width="' + w + '" height="8" rx="2"/></svg>' : '<span class="ins-nobar"></span>') +
          '<span class="ins-num">' + (x.n ? '<b>' + esc(about(x.median)) + '</b>' + (x.q1 != null ? ' <span class="small">(' + esc(about(x.q1)) + ' to ' + esc(about(x.q3)) + ')</span>' : '') + ' · ' : '') + link('phase:' + x.id, I.num(x.n) + ' of ' + plural(x.of, 'run'), x.n) + '</span></div>' +
          qualLine(x.q) +
          gateLine(x) + '</li>';
      }).join('') + '</ul>'; } }) + '<p class="small">Bars are typical times, to scale with the longest phase.</p>';
    }
    return h + '</section>';
  }

  /* A gate's waived and failed counts, each with what it left out; drawn when either has runs or left out a run it should
     have counted (a failure the log can't place, say), even with no runs waived or failed. */
  function gateLine(x) {
    var kinds = [['waived', 'waived'], ['failed', 'failed at least once']].filter(function (k) { var m = x.gate[k[0]]; return m.hits || I.hasProblems(m.q); });
    if (!kinds.length) return '';
    return '<p class="small">Gate "' + esc(x.gate.title) + '": ' + kinds.map(function (k) { var m = x.gate[k[0]]; return k[1] + ' in ' + link('gate:' + x.id + ':' + k[0], I.count(m.hits, m.n), m.hits) + after(m.q); }).join(' · ') + '</p>';
  }
  var ROWS = [['offScript', 'Any off-script'], ['blocked', 'Ever blocked'], ['redone', 'Ever redone'], ['na', 'Ever N/A'], ['differently', 'Done differently'], ['skipped', 'Skipped (N/A now)'], ['corrections', 'Corrections']];
  var STATUS_WORDS = { open: 'open', applied: 'applied', declined: 'declined', withdrawn: 'withdrawn', included: 'published', tie: 'needs review', legacy: 'accepted' };
  function hotSpots(ctx, res) {
    var h = '<section class="panel ins" aria-labelledby="ins-hot-h"><h2 id="ins-hot-h" tabindex="-1">' + IC('flag') + 'Steps that go off-script</h2>';
    if (res.corrections.note) h += '<div class="notice warn" role="status"><span>' + esc(res.corrections.note) + '</span></div>';
    var list = res.steps.filter(function (s) { return s.offScript.hits || s.offScript.incomplete || s.skipped.hits || s.corrections.hits || ROWS.some(function (r) { return I.hasProblems(s[r[0]].q); }); });
    if (!list.length) return h + '<p class="small">' + (res.pool.n ? 'No step went off-script in ' + esc(plural(res.pool.n, 'run')) + '.' : 'No finished runs of this version yet.') + '</p></section>';
    if (!res.pool.n) h += '<p class="small">Nothing has finished in this version yet; corrections on runs still going are shown.</p>';
    var order = res.steps.map(function (s) { return s.id; });
    list.sort(function (a, b) { return b.offScript.hits - a.offScript.hits || b.corrections.hits - a.corrections.hits || order.indexOf(a.id) - order.indexOf(b.id); });
    h += '<p class="small">Each bar is out of its own runs, shown from 5 runs. Choose a count to see the runs behind it. These are good places to change the checklist.</p>';
    var draw = function (shown) {
      return '<ul class="ins-steps">' + shown.map(function (s) {
        /* A count of none is kept for what it left out, and sits behind the press, after the ones that happened. */
        var drawn = ROWS.filter(function (r) { var m = s[r[0]]; return m.hits || m.incomplete || (r[0] === 'offScript' ? I.notCounted(m.q, ['incomplete']) : I.hasProblems(m.q)); })
          .sort(function (a, b) { return (s[b[0]].hits ? 1 : 0) - (s[a[0]].hits ? 1 : 0); });
        var rows = drawn.map(function (r) {
          var m = s[r[0]], extra = '';
          if (r[0] === 'corrections') extra = ' <span class="small">(groups: ' + Object.keys(m.groups).map(function (k) { return m.groups[k] + ' ' + (STATUS_WORDS[k] || k); }).join(', ') + ')</span>';
          if (m.incomplete) extra += ' · ' + link('step:' + s.id + ':' + r[0] + ':incomplete', I.num(m.incomplete) + ' history incomplete', 1);
          return '<div class="ins-row"><span class="ins-lab">' + r[1] + '</span>' + bar(m.hits, m.n) + '<span class="ins-num">' + link('step:' + s.id + ':' + r[0], I.count(m.hits, m.n), m.hits) + extra + after(m.q, ['incomplete']) + '</span></div>';
        });
        var k = 'ins-step-' + s.id, more = rows.length - 1;
        return '<li class="ins-step" id="ins-' + esc(s.id) + '"><h3 id="ins_h_' + esc(s.id) + '" tabindex="-1">' + K.stepHtml(s, null) + '</h3>' + (rows[0] || '') +
          (more > 0 ? '<details data-disc="' + esc(k) + '"' + ((ctx.state.disc || {})['ins-step-' + s.id] ? ' open' : '') + '><summary class="small">' + esc(K.capJoin(drawn.slice(1).map(function (r) { return r[1]; }))) + '</summary>' + rows.slice(1).join('') + '</details>' : '') + '</li>';
      }).join('') + '</ul>';
    };
    return h + K.list(ctx.state, 'ins-hot', list, { draw: draw, keyOf: function (s) { return 'ins-' + s.id; }, focusOf: function (k) { return K.byId('ins_h_' + k.slice(4)); } }) + '</section>';
  }
  function followUps(ctx, res) {
    var f = res.followUps, o = f.open, d = f.decided;
    if (!o.n && !d.n && !o.excluded.length && !d.excluded.length && !f.note) return '';
    var h = '<section class="panel ins" aria-labelledby="ins-fu-h"><h2 id="ins-fu-h">' + IC('flag') + 'Follow-ups</h2>';
    if (f.note) h += '<div class="notice warn" role="status"><span>' + esc(f.note) + '</span></div>';
    h += o.n ? '<p class="small">Open follow-ups by how long since they were added, ' + esc(o.clock) + ':</p><ul class="ins-sum">' + o.buckets.filter(function (b) { return b.items.length; }).map(function (b) {
      return '<li><span class="big">' + link('fu:' + b.id, I.num(b.items.length), b.items.length) + '</span><span class="small">' + esc(b.label.toLowerCase()) + (b.items.length ? ', in ' + esc(plural(b.keys.length, 'run')) : '') + '</span></li>';
    }).join('') + '</ul>' : '<p class="small">No open follow-ups.</p>';
    h += qualLine(o.q);
    if (d.n) h += '<p>Typical time to a decision: <b>' + esc(about(d.median)) + '</b>' + (d.q1 != null ? ' · middle half ' + esc(about(d.q1)) + ' to ' + esc(about(d.q3)) : '') + ' · ' + link('fu:decided', plural(d.n, 'decided follow-up') + ' in ' + plural(d.keys.length, 'run'), d.n) + ', ' + esc(d.clock) + '.</p>';
    h += qualLine(d.q);
    return h + '</section>';
  }
  /* People by name, 50 at a time, and roles in checklist order, 20 columns at a time (2.11): only the drawn cells are built,
     so a draw builds at most 50 × 20. Show 20 more roles sits after the last heading and focuses the first new one. */
  var ROLE_COLS = 20;
  function roles(ctx, res) {
    var rot = res.roles, st = ctx.state, people = Object.keys(rot.grid);
    if (!rot.roles.length || !people.length) return '';
    var nc = Math.max(ROLE_COLS, Math.floor(((st.more || {})['ins-rolecols']) || ROLE_COLS));
    if (PF.vk.PAGE_OFF === 'ins-rolecols') nc = rot.roles.length;
    var cols = rot.roles.slice(0, nc), left = rot.roles.length - cols.length, add = Math.min(ROLE_COLS, left);
    var colMore = left > 0 ? '<th scope="col" class="ins-colmore"><button type="button" class="mini" data-act="more" data-id="ins-rolecols" data-page="' + ROLE_COLS + '" data-next="' + esc(rot.roles[nc]) + '" data-focus="' + esc(K.byId('ins_role_' + rot.roles[nc])) + '">Show ' + add + ' more roles</button><span class="small" role="status">' + cols.length + ' of ' + rot.roles.length + ' roles</span></th>' : '';
    var sorted = people.sort(function (a, b) { return PF.text.natural(nameOf(ctx, a), nameOf(ctx, b)) || (a < b ? -1 : a > b ? 1 : 0); });
    var rows = function (shown) {
      return '<div class="grid-wrap"><table class="grid"><thead><tr><th scope="col">Person</th>' + cols.map(function (ro) { return '<th scope="col" id="' + esc('ins_role_' + ro) + '" tabindex="-1">' + esc(ro) + '</th>'; }).join('') + colMore + '</tr></thead><tbody>' + shown.map(function (pid) {
        return '<tr><th scope="row" id="' + esc('ins_who_' + pid) + '" tabindex="-1">' + esc(nameOf(ctx, pid)) + '</th>' + cols.map(function (ro) { PF.perf.add('ins.rolecell'); var c = rot.grid[pid][ro]; return c ? '<td>' + c.count + '× · last ' + esc(U.when(c.last)) + '</td>' : '<td class="cold">never</td>'; }).join('') + (colMore ? '<td></td>' : '') + '</tr>';
      }).join('') + '</tbody></table></div>';
    };
    return '<section class="panel ins" aria-labelledby="ins-rot-h"><h2 id="ins-rot-h">Who has done each role</h2>' + K.list(st, 'ins-rot', sorted, { keyOf: function (pid) { return pid; }, focusOf: function (k) { return K.byId('ins_who_' + k); }, draw: rows }) +
      '<p class="small">In runs of this version. "Never" is a good place to rotate someone in. Starting a run suggests whoever did a role least recently.</p></section>';
  }
  function counted() {
    return '<details class="panel ins-defs" data-disc="ins-defs"><summary><h2>How these are counted</h2></summary><dl>' + I.DEFS.map(function (d) {
      return '<dt>' + esc(d.name) + '</dt><dd>' + esc(d.counts) + '.' + (d.denominator !== '—' ? ' <span class="small">Out of: ' + esc(d.denominator) + '.</span>' : '') + '</dd>';
    }).join('') + '</dl><p class="small">Each version (publication folder) is counted on its own, even when two share a number. Runs still going aren\'t in the step and phase numbers. A run that couldn\'t be read, is gone or is from a newer Flightdeck isn\'t counted anywhere, and is listed. A rate shows from 5 runs; under 5, only counts.</p></details>';
  }
  /* Versions side by side, each with its own number of runs; never added together. */
  function compare(ctx, p, list) {
    if (list.length < 2) return '';
    var open = (ctx.state.disc || {})['ins-cmp'];
    /* Drawn closed too: opening a details element doesn't redraw the page. */
    /* 20 versions at a time, newest first (2.11): each one's numbers are worked out only when it's drawn. */
    return '<details class="panel" data-disc="ins-cmp"' + (open ? ' open' : '') + '><summary><h2>Compare versions</h2></summary><p class="small">Side by side, each out of its own runs. Versions aren\'t added together.</p>' +
      K.list(ctx.state, 'ins-cmp', list, { page: 20, keyOf: function (f) { return f.folder; }, focusOf: function (k) { return K.byId('ins_cmp_' + k); }, draw: function (shown) { return '<div class="grid-wrap"><table class="grid"><thead><tr><th scope="col">Version</th><th scope="col">Runs</th><th scope="col">Completed, timed</th><th scope="col">Typical completed run</th><th scope="col">Not counted</th></tr></thead><tbody>' +
      shown.map(function (f) {
        var r = insightsOf(ctx, p.id, f.folder, false);
        return '<tr><th scope="row" id="' + esc('ins_cmp_' + f.folder) + '" tabindex="-1">' + esc(verLabel(f)) + '</th><td>' + I.num(r.runs.n) + '</td><td>' + I.num(r.duration.n) + '</td><td>' + (r.duration.n ? esc(about(r.duration.median)) : '—') + '</td><td>' + ((qualLine(r.runs.q, null, 'span') + qualLine(r.duration.q, null, 'span')) || '—') + '</td></tr>';
      }).join('') + '</tbody></table></div>'; } }) + '</details>';
  }

  /* ---------- Runs: filters and the runs behind a number ---------- */
  var OUTCOMES = [['', 'Any'], ['running', 'Still going'], ['Completed', 'Completed'], ['Stopped early', 'Stopped early'], ['Cancelled', 'Canceled']];
  function active(f) { return !!f && !f.cohort && !!(f.process || f.folder || f.outcome || f.from || f.through); }
  function filterBar(ctx) {
    var st = ctx.state, f = st.runFilter && !st.runFilter.cohort ? st.runFilter : {}, runs = ctx.data.runs || [];
    var procs = []; runs.forEach(function (r) { if (procs.indexOf(r.process) < 0) procs.push(r.process); });
    procs.sort(function (a, b) { return PF.text.natural(ctx.processTitle(a), ctx.processTitle(b)) || PF.text.natural(a, b); });
    var opt = function (v, label, cur) { return '<option value="' + esc(v) + '"' + (v === (cur || '') ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    /* Process and Version list every checklist and version runs are of: 50 at a time, with Find past 50 (K.select). */
    var rfSel = function (id, label, items, cur, noun) { var x = K.select(st, id, items, cur || '', { attrs: ' data-bound data-nav-safe', lead: opt('', 'Any', cur), noun: noun }); return '<span class="rf-f">' + x.box + '<label for="' + id + '">' + label + '</label>' + x.select + x.more + '</span>'; };
    var vers = f.process ? I.folders(runs, f.process, [], []) : [];
    var chips = [];
    if (f.process) chips.push(['process', 'Checklist: ' + ctx.processTitle(f.process)]);
    if (f.folder) { var fv = vers.filter(function (x) { return x.folder === f.folder; })[0]; chips.push(['folder', 'Version: ' + (fv ? verLabel(fv) : f.folder)]); }
    if (f.outcome) chips.push(['outcome', 'Outcome: ' + OUTCOMES.filter(function (o) { return o[0] === f.outcome; })[0][1]]);
    if (f.from) chips.push(['from', 'Started from ' + U.dayOf(f.from, ctx.now())]);
    if (f.through) chips.push(['through', 'Started through ' + U.dayOf(f.through, ctx.now())]);
    var open = active(f) || (st.disc || {}).rf;
    return '<details class="panel rf" data-disc="rf"' + (open ? ' open' : '') + '><summary><h2>Filter runs</h2></summary><div class="rf-row">' +
      rfSel('rf-process', 'Checklist', procs.map(function (pid) { return { v: pid, t: ctx.processTitle(pid), place: pid }; }), f.process, 'checklist') +
      (f.process ? rfSel('rf-folder', 'Version', vers.map(function (x) { return { v: x.folder, t: verLabel(x), place: x.folder }; }), f.folder, 'version') : '') +
      '<span class="rf-f"><label for="rf-outcome">Outcome</label><select id="rf-outcome" data-bound data-nav-safe>' + OUTCOMES.map(function (o) { return opt(o[0], o[1], f.outcome); }).join('') + '</select></span>' +
      '<span class="rf-f"><label for="rf-from">Started from</label><input type="date" id="rf-from" value="' + esc(f.from || '') + '" data-bound data-nav-safe></span>' +
      '<span class="rf-f"><label for="rf-through">through</label><input type="date" id="rf-through" value="' + esc(f.through || '') + '" data-bound data-nav-safe></span></div>' +
      (chips.length ? '<div class="rf-chips" role="group" aria-label="Filters in use">' + chips.map(function (c) { return '<button class="chipbtn" data-act="rf-clear" data-id="' + c[0] + '" aria-label="Remove filter ' + esc(c[1]) + '">' + esc(c[1]) + ' <span aria-hidden="true">×</span></button>'; }).join('') +
        '<button class="mini" data-act="rf-clear" data-id="all">Clear filters</button></div>' : '') + '<p class="small">Dates are when a run started, in this computer\'s time zone, and include both days.</p></details>';
  }
  /* The Runs page while a filter or a drill-down is in use: its own list, or '' when there's none. */
  function filtered(ctx, cards) {
    var st = ctx.state, f = st.runFilter, d = ctx.data, all = d.runs || [];
    if (f && f.cohort) {
      var by = {}; all.forEach(function (r) { by[r.process + '/' + r.id] = r; });
      var shown = f.keys.filter(function (k) { return by[k]; }).map(function (k) { return by[k]; }), gone = f.keys.length - shown.length;
      var ch = I.changed(f, all, insightsOf(ctx, f.process, f.folder, f.includeRunning));
      /* Never "vnull": the version comes from the spec, else the folder's publication or runs; a clash names the folder. */
      var proc = ctx.processes ? (ctx.processes() || []).filter(function (x) { return x.id === f.process; })[0] : null;
      var fl = I.folders(all, f.process, proc ? proc.all : [], proc ? proc.clashes : []).filter(function (x) { return x.folder === f.folder; })[0];
      var vn = f.version != null ? f.version : fl && fl.version ? fl.version : null;
      var ver = vn != null ? 'v' + vn + (fl && fl.clash ? ' (folder ' + f.folder + ')' : '') : 'folder ' + f.folder;
      var h = '<div class="notice ins-banner" role="status" id="ins-banner"><span><b>The runs behind a number in How runs go:</b> ' + esc(f.label) + ' · ' + esc(ctx.processTitle(f.process)) + ' ' + esc(ver) + ' · as of ' + esc(hms(f.asOf)) + '.</span>' +
        '<span class="row"><button class="mini" data-act="rf-clear" data-id="all">Show all runs</button></span></div>';
      if (ch) h += '<div class="notice warn" role="status"><span>' + esc(ch === 1 ? '1 of these runs changed since.' : ch + ' of these runs changed since.') + '</span><button class="btn" data-act="ins-refresh">Show current numbers</button></div>';
      h += '<section class="panel"><h2 id="rf-h" tabindex="-1">' + esc(plural(f.keys.length, 'run')) + '</h2>' + (gone ? '<p class="small">' + esc(gone === 1 ? '1 of them is no longer in the folder.' : gone + ' of them are no longer in the folder.') + '</p>' : '') +
        (shown.length ? K.paged(st, 'runs-cohort', shown, cards, K.runKey) : '<p class="small">None of these runs is in the folder now.</p>') + '</section>';
      return h;
    }
    if (!active(f)) return '';
    var list = I.filterRuns(all, f).sort(function (a, b) { return (b.created || '') < (a.created || '') ? -1 : 1; });
    return '<section class="panel"><h2 id="rf-h" tabindex="-1">Matching runs · ' + I.num(list.length) + '</h2>' + (list.length ? K.paged(st, 'runs-filtered', list, cards, K.runKey) : '<p class="small">No run matches these filters.' + (st.reading ? ' Some runs aren\'t read yet.' : '') + '</p>') + '</section>';
  }

  /* ---------- the checklist's own page (4.6): the few numbers it shows, each a way in to How runs go ---------- */
  /* From the version How runs go would open on: its usual time, each phase's, and each step's off-script runs. */
  function runNumbers(ctx, p) {
    var list = folderList(ctx, p); if (!list.length) return null;
    var folder = chosen(ctx, p, list), f = list.filter(function (x) { return x.folder === folder; })[0], res = insightsOf(ctx, p.id, folder, false);
    var out = { version: f.version, usual: res.duration.n ? res.duration.median : null, time: Object.create(null), off: Object.create(null), marks: 0, res: res };
    res.phases.forEach(function (x) { if (x.n) out.time[x.id] = x.median; });
    res.steps.forEach(function (x) { if (x.offScript.hits) { out.off[x.id] = { hits: x.offScript.hits, n: x.offScript.n }; out.marks++; } });
    return out;
  }
  /* The last few runs of every version, oldest first: a bar as tall as a completed run's active time, and a hatched stub for one
     that was stopped or is still going, which has no length to compare. Each opens its run. */
  var BARS = 6;
  function howLong(ctx, p, runs) {
    var last = runs.filter(function (r) { return !PF.run.isTest(r); }).slice(0, BARS).reverse(); if (!last.length) return '';
    var rows = last.map(function (r) { var d = I.durationOf(r, ctx.now()); return { r: r, ms: d && !d.why ? d.ms : null }; }), top = Math.max.apply(null, rows.map(function (x) { return x.ms || 0; }).concat([1]));
    return '<section class="panel how" aria-labelledby="hl-h"><h2 id="hl-h">How long do runs take?</h2><ul class="bars">' + rows.map(function (x) {
      var r = x.r, what = x.ms != null ? about(x.ms) : r.ended ? K.outcomeWord(r.ended.outcome) : 'Going';
      return '<li><button data-act="open-run" data-id="' + esc(K.runKey(r)) + '" title="' + esc(r.title) + '"><b>' + esc(what) + '</b><i class="' + (x.ms != null ? '' : 'part') + '" style="height:' + (x.ms != null ? Math.max(8, Math.round(96 * x.ms / top)) : 24) + 'px" aria-hidden="true"></i><span class="small">' + (r.ended ? esc(U.day(r.created).replace(/^[A-Za-z]+, /, '')) : 'Now') + '</span><span class="sr">, ' + esc(r.title) + '</span></button></li>';
    }).join('') + '</ul><button class="link" data-act="ptab" data-id="insights">How runs go</button></section>';
  }
  /* Who has done each role, in dots: more than five is a number. The whole table, with dates, is in How runs go. */
  var DOTS_MAX = 5, WHO = 6, PARTS = 4;
  function whoDone(ctx, p, nums) {
    var rot = nums && nums.res.roles; if (!rot || !rot.roles.length) return '';
    var people = Object.keys(rot.grid).sort(function (a, b) { return PF.text.natural(nameOf(ctx, a), nameOf(ctx, b)) || (a < b ? -1 : 1); }), cols = rot.roles.slice(0, PARTS); if (!people.length) return '';
    var more = people.length > WHO || rot.roles.length > PARTS;
    return '<section class="panel who" aria-labelledby="wh-h"><h2 id="wh-h">Who\'s done each part?</h2><div class="grid-wrap"><table><thead><tr><th scope="col"><span class="sr">Person</span></th>' + cols.map(function (ro) { var w = String(ro).replace(/-/g, ' '); return '<th scope="col">' + esc(w.length < 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)) + '</th>'; }).join('') + '</tr></thead><tbody>' + people.slice(0, WHO).map(function (id) {
      return '<tr><th scope="row"><span class="who-n">' + K.avatar(ctx, id, true, true) + '<span>' + esc(nameOf(ctx, id)) + '</span></span></th>' + cols.map(function (ro) { var c = rot.grid[id][ro]; return c ? '<td title="Last ' + esc(U.when(c.last)) + '"><span class="wd" aria-hidden="true">' + new Array(Math.min(DOTS_MAX, c.count) + 1).join('<i></i>') + (c.count > DOTS_MAX ? '<b>' + c.count + '</b>' : '') + '</span><span class="sr">' + c.count + ' times, last ' + esc(U.when(c.last)) + '</span></td>' : '<td class="small">Never</td>'; }).join('') + '</tr>';
    }).join('') + '</tbody></table></div><button class="link" data-act="ptab" data-id="insights">' + (more ? 'Everyone, with dates' : 'With dates') + '</button></section>';
  }

  V.runNumbers = runNumbers; V.howLong = howLong; V.whoDone = whoDone;
  V.insightsQual = qualLine;
  V.insightsInput = input; V.insightsOf = insightsOf; V.insightsPage = page; V.insightsFolders = folderList; V.insightsChosen = chosen;
  V.runsFilterBar = filterBar; V.runsFiltered = filtered; V.about = about;
})();
