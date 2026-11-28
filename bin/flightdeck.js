#!/usr/bin/env node
/* The flightdeck command: puts the one-file app where a team uses it. No dependencies, nothing runs on install, and it
   never touches the network. Every command works on plain files: copy the app and the AI assistant contract (AGENTS.md
   and the skills) into a team folder, add or update the skills anywhere else, back up a team folder, export a run's
   evidence, or open the app. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const vm = require('vm');

const APP = path.join(__dirname, '..', 'dist', 'flightdeck.html');
const NAME = 'flightdeck.html', OLD = 'preflight.html', SKILLS = '.flightdeck/skills', AGENTS = 'AGENTS.md';
const BEGIN = '<!-- flightdeck:begin -->', END = '<!-- flightdeck:end -->';
/* --check exit codes, for scripts: nothing to do, updates to install, files that need a person (or an assistant) to merge.
   export: 0 a complete pack, 4 a partial pack (made, with what's unresolved listed), 1 no pack (any partial file removed).
   Reading for other apps (processes, process, runs, run, next, followups): 0 complete, 4 partial (data printed, every
   problem listed), 1 no data, 5 no such process, version or run. */
const EXIT = { none: 0, error: 1, updates: 2, merge: 3, partial: 4, notFound: 5 };

class Refused extends Error {}
/* A file that changed between the moment install read it and the moment it would replace it. */
class Changed extends Error {}
function fail(msg) { throw new Refused(msg); }
function versionOf(html) {
  const m = /<meta name="(?:flightdeck|preflight)-version" content="(\d+\.\d+\.\d+|dev)">/.exec(html.slice(0, 8192));
  return m ? m[1] : null;
}
function cmp(a, b) {
  const x = a.split('.').map(BigInt), y = b.split('.').map(BigInt);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}
function app() {
  if (!fs.existsSync(APP)) fail('the app file is missing from this install (' + APP + '). Reinstall the package.');
  return fs.readFileSync(APP, 'utf8');
}
function expand(arg) { return path.resolve(arg.replace(/^~(?=$|[\\/])/, require('os').homedir())); }
function folderArg(arg, example) {
  if (!arg) fail('say which team folder, for example: flightdeck ' + (example || 'install') + ' "~/OneDrive/Team/Flightdeck"');
  const dir = expand(arg);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) fail('"' + dir + '" isn\'t a folder.');
  return fs.realpathSync(dir);
}

/* The same hashing as PF.contract in the app: no byte-order mark, Unix line endings, and for AGENTS.md only the part
   between the markers (all of it in an AGENTS.md from before the markers). */
function norm(text) { return String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); }
function region(text) {
  const t = norm(text), i = t.indexOf(BEGIN), j = i < 0 ? -1 : t.indexOf(END, i);
  return i < 0 || j < 0 ? { text: t, start: 0, end: t.length, marked: false } : { text: t.slice(i, j + END.length), start: i, end: j + END.length, marked: true };
}
function managed(key, text) { return key === AGENTS ? region(text).text : norm(text); }
function hash(text) { return crypto.createHash('sha256').update(text, 'utf8').digest('hex'); }
function baselineKey(key) { return key === AGENTS ? AGENTS + '#flightdeck' : key; }

/* Walk to a path inside a folder without following a link at any level (a symlink or a Windows junction could point
   anywhere). Returns the file's lstat, or null when it isn't there. */
function inside(dir, parts) {
  let cur = dir, st = null;
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i] || parts[i] === '.' || parts[i] === '..') fail('refusing an unexpected path: ' + parts.join('/'));
    cur = path.join(cur, parts[i]);
    if (!cur.startsWith(dir + path.sep)) fail('refusing to write outside the folder: ' + parts.join('/'));
    try { st = fs.lstatSync(cur); } catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
    if (st.isSymbolicLink()) fail('refusing to write through a link: ' + cur);
    if (i < parts.length - 1 && !st.isDirectory()) fail(cur + ' isn\'t a folder.');
  }
  return st;
}
function readInside(dir, parts) {
  const st = inside(dir, parts);
  if (!st) return null;
  if (!st.isFile()) fail(path.join(dir, ...parts) + ' isn\'t a file.');
  return fs.readFileSync(path.join(dir, ...parts), 'utf8');
}
function lstatOrNull(p) { try { return fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } }
/* Every folder from dir down to dir/parts is a real folder, not a link, and is where its name says. dir itself is a real
   path (folderArg resolves it), so the folder's real path must be exactly the joined name. With create, missing folders
   are made one at a time. */
function folders(dir, parts, create) {
  let cur = dir;
  for (const p of parts) {
    if (!p || p === '.' || p === '..' || /[\\/]/.test(p)) fail('refusing to write outside the folder: ' + parts.join('/'));
    cur = path.join(cur, p);
    let st = lstatOrNull(cur);
    if (!st && create) { try { fs.mkdirSync(cur); } catch (e) { if (e.code !== 'EEXIST') throw e; } st = lstatOrNull(cur); }
    if (!st) return null;
    if (st.isSymbolicLink()) fail('refusing to write through a link: ' + cur);
    if (!st.isDirectory()) fail(cur + ' isn\'t a folder.');
  }
  if (fs.realpathSync(cur) !== cur) fail('refusing to write through a link: ' + cur);
  return cur;
}
/* Write a file inside the folder, and only there, never through a link:
   1. the text goes to a new temporary file beside the target (created exclusively, so never an existing file or a link),
      written in full, flushed to disk and read back;
   2. the folders are checked again, and the temporary file must still be the one this process made;
   3. with expect (the text install read, or null for "not there"), the target must still be exactly that;
   4. one rename puts the temporary file in place.
   A failure at any step leaves the target as it was and removes the temporary file. The only window is between steps 3
   and 4: a save landing there is replaced, which is why install keeps a checked copy of every file before it replaces it
   (keepCopy). Someone renaming folders inside your own team folder at that instant, on purpose, is out of scope. */
function safeWrite(dir, parts, text, expect) {
  const name = parts[parts.length - 1], sub = parts.slice(0, -1);
  if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) fail('refusing to write outside the folder: ' + parts.join('/'));
  const home = folders(dir, sub, true), target = path.join(home, name), data = Buffer.from(text, 'utf8');
  const was = lstatOrNull(target);
  if (was && (was.isSymbolicLink() || !was.isFile())) fail('refusing to write through a link: ' + target);
  const tmp = path.join(home, '.' + name + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp');
  let fd = null, mine = null, moved = false;
  try {
    fd = fs.openSync(tmp, 'wx');
    mine = fs.fstatSync(fd);
    for (let off = 0; off < data.length;) {
      const n = fs.writeSync(fd, data, off, data.length - off);
      if (!(n > 0)) throw new Error('the disk accepted no more bytes');
      off += n;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = null;
    folders(dir, sub, false);
    const now = lstatOrNull(tmp);
    if (!now || now.isSymbolicLink() || now.ino !== mine.ino || now.dev !== mine.dev) fail('refusing to write through a link: ' + home);
    if (!fs.readFileSync(tmp).equals(data)) throw new Error('the written file didn\'t read back the same');
    const hooks = safeWrite.hooks || {};
    if (hooks.beforeCompare) hooks.beforeCompare(target);
    if (expect !== undefined) {
      const st = lstatOrNull(target);
      if (st && (st.isSymbolicLink() || !st.isFile())) fail('refusing to write through a link: ' + target);
      if ((st ? fs.readFileSync(target, 'utf8') : null) !== expect) throw new Changed(parts.join('/'));
    }
    if (hooks.afterCompare) hooks.afterCompare(target);
    fs.renameSync(tmp, target);
    moved = true;
  } catch (e) {
    if (e instanceof Refused || e instanceof Changed) throw e;
    fail('couldn\'t write ' + target + ': ' + e.message);
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* already failing */ }
    /* Remove the temporary file only if it's still the one this process made, wherever a swapped folder now points. */
    if (!moved && mine) {
      try { const left = lstatOrNull(tmp); if (left && !left.isSymbolicLink() && left.ino === mine.ino && left.dev === mine.dev) fs.unlinkSync(tmp); }
      catch (e) { /* the original error says what went wrong */ }
    }
  }
}

/* The example folder and the baselines are built into the app, so the contract always matches this version. */
function examples(html) {
  const m = /var EXAMPLES = (\{[\s\S]*?\});\n/.exec(html);
  if (!m) fail('couldn\'t find the built-in skills in the app file.');
  return JSON.parse(m[1].replace(/<\\\//g, '</'));
}
function skillFiles(html) {
  const all = examples(html);
  return Object.keys(all).filter((p) => p.startsWith(SKILLS + '/')).map((p) => ({ path: p.slice(SKILLS.length + 1), text: all[p] }));
}
function baselines(html) {
  const m = /var BASELINES = (\{.*\});\n/.exec(html);
  if (!m) fail('couldn\'t find the built-in baselines in the app file.');
  return JSON.parse(m[1]).files || {};
}

/* What the app copy at dest is, compared with this one: missing, current, older (update), or a refusal. */
function appStatus(dir, file, html, mine, force) {
  const text = readInside(dir, [file]);
  if (text === null) return { status: 'new', text };
  if (text === html) return { status: 'current', text };
  const theirs = versionOf(text);
  if (force) return { status: 'update', text };
  if (!theirs) fail(path.join(dir, file) + ' isn\'t a Flightdeck app this version recognizes. Use --force to replace it anyway.');
  if (theirs !== 'dev' && mine !== 'dev' && cmp(theirs, mine) > 0) fail(path.join(dir, file) + ' is a newer version (' + theirs + ') than this one (' + mine + '). Update the package, or use --force to replace it anyway.');
  return { status: 'update', text };
}

/* Sort each contract file into what install does with it:
     current     same as this version's default
     update      a default some version shipped (only the built-in baselines prove that): replaced with this version's
     kept        the team changed it, and this version's default is the one it was based on: left alone
     merge       the team changed it and the default changed too: the new default goes to the updates folder
     new         not there yet: written
     missing     installed before, since deleted: written again
   The folder's record only ever makes install more careful (kept rather than merge), never lets it replace a file.
   A copy still waiting in .flightdeck/updates/<any version>/ keeps a file at merge until the copy is merged and gone.
   With --force, kept and merge files are replaced too, after a copy is saved. */
function classify(t, files, base, force) {
  const items = files.map((f) => {
    const parts = f.rel.split('/'), now = readInside(t.dir, parts), want = hash(managed(f.key, f.text));
    return { key: f.key, rel: f.rel, baseKey: f.baseKey, parts, text: f.text, now, want, have: now === null ? null : hash(managed(f.key, now)), staged: staged(t, f.rel) };
  });
  /* An old copy an older app left (PF.contract.classifyCopies, the app's own rule, from the texts as read: a byte-order mark
     kept): named, never merged, counted or removed. */
  const K = contractRules();
  items.forEach((i) => {
    const all = i.staged, said = JSON.parse(JSON.stringify(K.classifyCopies({ key: i.key, baseKey: i.baseKey, shipped: i.text, version: t.version, base, active: i.now, copies: all.map((x) => ({ version: x.version, text: x.text })) })));
    i.old = all.filter((x, n) => said[n] === 'old');
    i.staged = all.filter((x, n) => said[n] !== 'old');
  });
  const decided = decide(items.map((i) => ({ key: i.key, baseKey: i.baseKey, want: i.want, have: i.have, staged: i.staged.map((x) => ({ version: x.version, hash: hash(managed(i.key, x.text)) })) })), t.record, base, t.version, force);
  /* The content rule (PF.contract.hold, the app's own): AGENTS.md waits while a file it would cite lacks a cited section. Copied
     out of the engine's context, so it compares as plain objects here. */
  const why = JSON.parse(JSON.stringify(K.hold(decided, items.map((i) => ({ key: i.key, text: i.text, now: i.now, have: i.have, want: i.want, staged: i.staged.map((x) => K.copyPrint(i.key, x.text)) })), base)));
  return items.map((i, n) => Object.assign(i, why[n], { key: i.key }));
}
/* The decision alone, from hashes: the same as PF.contract.classify (test/assistant-files.test.js checks they agree), plus
   forced, which only --force gives. */
function decide(items, record, base, version, force) {
  const rf = (record && record.files) || {};
  return items.map((it) => {
    const out = { key: it.key, status: '' }, st = it.staged || [];
    if (it.have === null || it.have === undefined) { out.status = rf[it.key] ? 'missing' : 'new'; return out; }
    if (st.length && !force) {
      out.status = 'merge'; out.waiting = st.map((x) => x.version).join(', ');
      out.stage = it.have !== it.want && !st.some((x) => x.version === version || x.hash === it.want);
      return out;
    }
    if (it.have === it.want) out.status = 'current';
    else if ((base[it.baseKey || baselineKey(it.key)] || {})[it.have]) out.status = 'update';
    else if (force) out.status = 'forced';
    else if (rf[it.key] === it.want) out.status = 'kept';
    else out.status = 'merge';
    return out;
  });
}
/* The versions under the updates folder, and which of them hold a copy of rel still waiting to be merged. */
/* Oldest first, dev last: the order install and the app both list waiting versions in. */
function byVersion(a, b) { return a === b ? 0 : a === 'dev' ? 1 : b === 'dev' ? -1 : cmp(a, b); }
function versionsStaged(t) {
  if (t.versions) return t.versions;
  const home = folders(t.dir, t.updates, false);
  t.versions = home ? fs.readdirSync(home).filter((v) => /^(\d+\.\d+\.\d+|dev)$/.test(v) && folders(t.dir, t.updates.concat(v), false)).sort(byVersion) : [];
  return t.versions;
}
function staged(t, rel) {
  return versionsStaged(t).map((v) => ({ version: v, parts: t.updates.concat(v, rel.split('/')) })).filter((x) => { const text = readInside(t.dir, x.parts); return text !== null && (x.text = text, true); });
}
/* The text written for a contract file: AGENTS.md keeps everything outside its markers (the team's notes); a file from
   before the markers is replaced whole. */
function merged(item) {
  if (item.key !== AGENTS || item.now === null) return item.text;
  const old = region(item.now), fresh = region(item.text);
  return old.marked ? norm(item.now).slice(0, old.start) + fresh.text + norm(item.now).slice(old.end) : item.text;
}
/* A record written by a newer Flightdeck (flightdeck-installed/2 on, or a must-understand feature): never read for meaning and
   never rewritten. The same verdict as PF.contract.cleanInstalled (test/cli.test.js checks they agree). */
function installedNewer(r, mine) { return contractRules().recordNewer(r, mine); }
/* The app's own contract rules (PF.contract), from this package's app file, so a verdict the app, Folder health and this
   command all reach is one function, never a copy. */
let engineRules = null;
function contractRules() { return (engineRules = engineRules || loadEngine().PF.contract); }
/* The folder's record, checked field by field. Anyone can edit it, so a record that isn't exactly what this command writes is
   ignored (and said so), and only entries for files this version installs, with a well-formed hash, are read. */
function readRecord(t, keys) {
  t.recordText = readInside(t.dir, t.recordAt);
  const r = parseRecord(t.recordText, keys, t.version);
  if (r.newer) fail(contractRules().outcomeWords({ state: 'newer', newer: r.newer }, { home: t.home, updates: t.updates, recordAt: t.recordAt.join('/'), version: t.version }).text);
  return r;
}
/* The record's text as install reads it: the same as PF.contract.readRecord (test/assistant-files.test.js checks they agree). */
/* The record's text as install reads it: the app's own PF.contract.readRecord, so the app and this command parse it the same way
   (copied out of the engine's context, so it compares as a plain object here). */
function parseRecord(text, keys, mine) { return JSON.parse(JSON.stringify(contractRules().readRecord(text === undefined ? null : text, keys, mine))); }
function stamp(d) { const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + p(d.getMinutes()); }
function fineStamp(d) { const p = (n, w) => String(n).padStart(w || 2, '0'); return stamp(d).replace(' ', '-') + p(d.getSeconds()) + '-' + p(d.getMilliseconds(), 3); }

function mergeReadme(version, items, t) { return mergeReadmeText(version, items, t.updates, t.home, t.words); }
/* The app's own PF.contract.mergeReadme, so the README's words (held, re-staged, waiting) are one function, never a copy.
   ctx: { base, record, agents (this version's default AGENTS.md) }, for the words only. */
function mergeReadmeText(version, items, updates, home, ctx) { return contractRules().mergeReadme(version, items, updates, home, ctx); }

/* What an install would write has to be something the app can read back (PF.contract.MAX_BYTES): over the limit, nothing is
   touched. The same check and words as Settings, AI assistant files (afRoom). */
const CONTRACT_MAX = 8 * 1048576;
function roomFor(t, items) {
  const why = (name, n, then) => name + ' would be too big for Flightdeck to read back (' + (Math.ceil(n / 1048576 * 100) / 100) + ' MB, over ' + (CONTRACT_MAX / 1048576) + ' MB). Nothing was changed. ' + then;
  for (const i of items) {
    if (['current', 'kept', 'merge'].includes(i.status)) continue;
    const n = Buffer.byteLength(merged(i), 'utf8');
    if (n > CONTRACT_MAX) fail(why(i.rel, n, 'Shorten what your team added to it, then try again.'));
  }
  const rec = nextRecord(t.record, items, t.version);
  if (!rec) return;
  const size = Buffer.byteLength(JSON.stringify({ format: 'flightdeck-installed/1', version: t.version, at: new Date().toISOString(), by: 'cli', files: rec }, null, 2) + '\n', 'utf8');
  if (size > CONTRACT_MAX) fail(why(t.recordAt.join('/'), size, 'Remove the entries for files Flightdeck no longer ships, then try again.'));
}
/* Something in the way of where a file goes: the same words as PF.contract.outcomeWords. Every destination is looked at before
   anything is written, so a predictable refusal never leaves an update half done. */
function blockedWhy(rel, want) { return rel + (want === 'file' ? ' is a folder, where Flightdeck needs a file.' : ' is a file, where Flightdeck needs a folder.') + ' Nothing was changed. Move it, then try again.'; }
function clearFor(dir, parts) {
  let cur = dir;
  for (let i = 0; i < parts.length; i++) {
    cur = path.join(cur, parts[i]);
    const st = lstatOrNull(cur), rel = parts.slice(0, i + 1).join('/');
    if (!st) return;
    if (st.isSymbolicLink()) fail('refusing to write through a link: ' + cur);
    if (i === parts.length - 1 ? !st.isFile() : !st.isDirectory()) fail(blockedWhy(rel, i === parts.length - 1 ? 'file' : 'folder'));
  }
}
function destinationsClear(t, items, more) {
  const dests = (more || []).slice();
  for (const i of items) {
    if (['current', 'kept'].includes(i.status)) continue;
    if (i.status === 'merge') {
      /* A copy already waiting here: the README beside it may be rewritten, its old text kept. */
      if (i.waiting && !i.stage) { if (i.staged.some((x) => x.version === t.version)) dests.push(t.updates.concat(t.version, 'README.md'), t.updates.concat(t.version, 'replaced', 'x')); continue; }
      dests.push(t.updates.concat(t.version, i.rel.split('/')), t.updates.concat(t.version, 'README.md'), t.updates.concat(t.version, 'replaced', 'x'));
      continue;
    }
    dests.push(i.parts);
    if (i.now !== null && i.now !== merged(i)) dests.push(t.updates.concat(t.version, 'replaced', 'x'));
  }
  if (nextRecord(t.record, items, t.version)) dests.push(t.recordAt);
  dests.forEach((parts) => clearFor(t.dir, parts));
}
/* install and skills: one routine for the team folder, and for skills --to <dir>. */
function contract(t, files, opts) {
  const base = baselines(opts.html), now = new Date();
  if (!opts.check || opts.room) clearFor(t.dir, t.updates.concat(t.version, 'x'));
  inside(t.dir, t.updates.concat(t.version, 'replaced'));
  t.record = readRecord(t, files.map((f) => f.key));
  t.words = { base, record: t.record, agents: examples(opts.html)[AGENTS] };
  t.changed = [];
  const items = classify(t, files, base, opts.force);
  if (!opts.check || opts.room) { roomFor(t, items); destinationsClear(t, items, opts.more); }
  if (opts.check) return items;
  /* The merge list as it was before anything is written: the only text it may replace. */
  /* AGENTS.md from update goes last: it is written only if the files it cites have what it points to after their own writes, and
     otherwise staged, as a held one (PF.contract.holdAfter, round 11). */
  const agent = items.find((i) => i.key === AGENTS && i.status === 'update');
  const readmeAt = t.updates.concat(t.version, 'README.md'), readmeWas = agent || items.some((i) => i.status === 'merge') ? readInside(t.dir, readmeAt) : null;
  for (const i of agent ? items.filter((x) => x !== agent).concat(agent) : items) {
    if (i === agent && items.some((x) => x.changed)) {
      const nowOf = Object.create(null);
      items.forEach((x) => { if (x.changed) nowOf[x.key] = readInside(t.dir, x.parts); });
      const late = JSON.parse(JSON.stringify(contractRules().holdAfter(items, items, nowOf)));
      if (late) Object.assign(i, { status: 'merge', waiting: '', stage: true, heldFrom: 'update', held: late.held });
    }
    if (['current', 'kept'].includes(i.status) || (i.status === 'merge' && i.waiting && !i.stage)) {
      if (opts.force) i.staged.forEach((x) => fileAway(t, x));
      continue;
    }
    try {
      hook('contractWrite', t.dir, i.rel);
      if (i.status === 'merge') { safeWrite(t.dir, t.updates.concat(t.version, i.rel.split('/')), i.text, null); continue; }
      const out = merged(i);
      if (i.now !== null && i.now !== out) keepCopy(t, i.parts, i.now);
      safeWrite(t.dir, i.parts, out, i.now);
      if (opts.force) i.staged.forEach((x) => fileAway(t, x));
    } catch (e) {
      if (!(e instanceof Changed)) throw e;
      i.changed = true; t.changed.push(i.rel);
    }
  }
  const merges = items.filter((i) => i.status === 'merge' && !i.changed);
  const listed = merges.filter((i) => !i.waiting || i.stage || i.staged.some((x) => x.version === t.version));
  const next = listed.length ? mergeReadme(t.version, listed, t) : null;
  /* Who writes the README is the command's, not the folder's. A run that classifies every contract file in its folder
     (opts.restate: install, and skills --to, whose folder holds only skills) writes the README when something new is staged
     and rewrites one whose words are no longer true (they depend on the state: held, waiting, lacking). flightdeck skills into
     a team folder doesn't know AGENTS.md, so it never rewrites a README there; it writes one only when it stages something new
     and there is none, and the next install says the rest. */
  const fresh = merges.some((i) => !i.waiting || i.stage);
  if (opts.restate ? fresh || (readmeWas !== null && next !== null && next !== readmeWas) : fresh && readmeWas === null) {
    try {
      if (readmeWas !== null && readmeWas !== next) keepCopy(t, ['merge-README.md'], readmeWas);
      safeWrite(t.dir, readmeAt, next, readmeWas);
    } catch (e) {
      if (!(e instanceof Changed)) throw e;
      t.changed.push(readmeAt.join('/'));
    }
  }
  const rec = nextRecord(t.record, items, t.version);
  if (!rec) return items;
  try {
    safeWrite(t.dir, t.recordAt, JSON.stringify({ format: 'flightdeck-installed/1', version: t.version, at: now.toISOString(), by: 'cli', files: rec }, null, 2) + '\n', t.recordText);
    t.recordWritten = true;
  } catch (e) {
    if (!(e instanceof Changed)) throw e;
    t.changed.push(t.recordAt.join('/'));
  }
  return items;
}
/* The record's files after an update, or null when it would be written unchanged: the same as PF.contract.nextRecord. */
function nextRecord(record, items, version) {
  const rec = Object.assign({}, record.all || {});
  /* A held or onlyCopy AGENTS.md wasn't written, so it keeps its previous entry, as a changed file does. */
  items.forEach((i) => { if (!i.changed && !(i.key === AGENTS && (i.heldFrom || i.onlyCopy))) rec[i.key] = i.want; });
  if (!record.ignored && record.version === version && JSON.stringify(rec) === JSON.stringify(record.all)) return null;
  return rec;
}
/* Every file install replaces, the app included, is first copied to a folder of its own under
   .flightdeck/updates/<version>/replaced/, made new for this run (never one an earlier run used), and the copy is read back.
   No checked copy, no replacement. */
function keepCopy(t, parts, text) {
  if (!t.replacedAt) {
    const home = folders(t.dir, t.updates.concat(t.version, 'replaced'), true);
    for (let n = 0; !t.replacedAt; n++) {
      const name = fineStamp(new Date()) + '-' + crypto.randomBytes(3).toString('hex');
      try { fs.mkdirSync(path.join(home, name)); t.replacedAt = t.updates.concat(t.version, 'replaced', name); }
      catch (e) { if (e.code !== 'EEXIST' || n > 20) throw e; }
    }
  }
  safeWrite(t.dir, t.replacedAt.concat(parts), text, null);
  /* Nothing is replaced or removed on the strength of a copy that doesn't read back exactly. */
  if (readInside(t.dir, t.replacedAt.concat(parts)) !== text) fail('the copy of ' + parts.join('/') + ' didn\'t read back the same, so nothing was replaced. Check the disk and try again.');
}
/* A staged copy that --force made obsolete: moved beside the files it replaced (staged/<version>/...), never deleted. */
function fileAway(t, x) {
  keepCopy(t, ['staged', x.version].concat(x.parts.slice(t.updates.length + 1)), x.text);
  const p = path.join(folders(t.dir, x.parts.slice(0, -1), false), x.parts[x.parts.length - 1]), st = lstatOrNull(p);
  if (st && st.isFile() && !st.isSymbolicLink() && fs.readFileSync(p, 'utf8') === x.text) fs.unlinkSync(p);
}

const LABEL = { current: 'up to date', update: 'updated', new: 'added', missing: 'added again', kept: 'kept (your team changed it)', merge: 'needs merge', forced: 'replaced (--force)' };
const CHECK_LABEL = { update: 'update available', new: 'will be added', missing: 'will be added again', merge: 'needs merge', forced: 'will be replaced (--force)', kept: 'kept (your team changed it)' };
function report(items, check, out) {
  items.filter((i) => i.status !== 'current').forEach((i) => out.push('  ' + (i.changed ? 'changed during install' : (check ? CHECK_LABEL : LABEL)[i.status]).padEnd(28) + i.rel + (i.waiting ? ' (still waiting in updates/' + i.waiting + ')' : '')));
  items.filter((i) => i.old && i.old.length).forEach((i) => out.push('  ' + 'old copy, nothing to merge'.padEnd(28) + i.rel + ' (left in updates/' + i.old.map((x) => x.version).join(', ') + ' by an older Flightdeck; safe to delete by hand)'));
}
/* The line install prints after the list when something waits to be merged. Its first sentence says why when the content
   rule is at work (AGENTS.md held, or only its copy waiting, or files that lack what AGENTS.md points to); the rest names where
   the new defaults are: this version's folder, or, when nothing was staged there this run, the folders they wait in. When the
   first sentence already names the folder, the rest only points to its README.md; when only AGENTS.md's copy waits, the first
   sentence says it all. */
const DELETE_COPY = 'delete AGENTS.md from each version folder in `.flightdeck/updates/` (`.flightdeck/updates/<version>/AGENTS.md`, never anything under `replaced/`) only if nobody changed those copies (merge one someone did)';
const sectionWord = (xs) => (xs.length === 1 ? 'section' : 'sections');
/* The missing section names, as Folder health and the merge README give them. */
const italics = (xs) => xs.map((x) => '*' + x + '*').join(', ');
/* The first sentence, or null when the content rule isn't at work. future: install --check's words, before anything is written. */
function mergeWhy(items, mine, future) {
  const a = items.find((i) => i.key === AGENTS), merges = items.filter((i) => i.status === 'merge');
  const staged = (i) => !i.waiting || i.stage;
  const folders = (list) => list.reduce((acc, i) => acc.concat(staged(i) ? [mine] : i.waiting.split(', ')), []).filter((v, n, all) => all.indexOf(v) === n).sort(byVersion).map((v) => '.flightdeck/updates/' + v);
  const inline = (list) => folders(list).map((f) => '`' + f + '`').join(' and ');
  const waits = a && (a.heldFrom ? a.held : a.onlyCopy && a.waitsFor && a.waitsFor.length ? a.waitsFor : null), wait = future ? 'AGENTS.md will wait: ' : 'AGENTS.md waits: ';
  if (waits) return { text: waits.length === 1 ? wait + '`' + waits[0].path + '` doesn\'t have the ' + sectionWord(waits[0].lacks) + ' it points to: ' + italics(waits[0].lacks) + '.' : wait + 'these files don\'t have the sections it points to: ' + waits.map((x) => '`' + x.path + '` (' + italics(x.lacks) + ')').join(', ') + '.' };
  if (a && a.onlyCopy) return { all: merges.length === 1, text: future ? 'AGENTS.md only needs its copy deleted: your team didn\'t change AGENTS.md, so ' + DELETE_COPY + ' and run install.'
    : 'AGENTS.md\'s new default is waiting in ' + inline([a]) + '; your team didn\'t change AGENTS.md, so ' + DELETE_COPY + ' and run install again.' };
  if (merges.length && merges.every((i) => i.lacks)) {
    const at = future ? ' will wait in ' : ' is waiting in ', ats = future ? ' will wait in ' : ' are waiting in ';
    return { named: folders(merges).length, n: merges.length, text: merges.length === 1 ? '`' + merges[0].rel + '` doesn\'t have the ' + sectionWord(merges[0].lacks) + ' AGENTS.md points to: ' + italics(merges[0].lacks) + '; its new default' + at + inline(merges) + ' to be merged.'
      : 'These files don\'t have the sections AGENTS.md points to: ' + merges.map((i) => '`' + i.rel + '` (' + italics(i.lacks) + ')').join(', ') + '; their new defaults' + ats + inline(merges) + ' to be merged.' };
  }
  return null;
}
function mergeLine(items, dir, mine) {
  const merges = items.filter((i) => i.status === 'merge'), staged = (i) => !i.waiting || i.stage, why = mergeWhy(items, mine, false);
  if (why && why.all) return why.text;
  if (why && why.named) return why.text + (why.named === 1 ? ' Its README.md has' : ' Each folder\'s README.md has') + ' a prompt for your AI assistant to merge ' + (why.n === 1 ? 'it' : 'them') + '.';
  const folders = merges.reduce((acc, i) => acc.concat(staged(i) ? [mine] : i.waiting.split(', ')), []).filter((v, n, all) => all.indexOf(v) === n).sort(byVersion);
  const where = merges.some(staged) ? path.join(dir, '.flightdeck', 'updates', mine) : folders.map((v) => path.join(dir, '.flightdeck', 'updates', v)).join(' and ');
  return (why ? why.text : 'Your team changed files this version changes too.') + ' The new defaults are in ' + where + '; its README.md has a prompt for your AI assistant to merge them.';
}
/* The live AGENTS.md's pointers no merge can satisfy (PF.contract.pointers), in Folder health's words, from the files as this
   run leaves them. */
function pointerLines(items, out) {
  const written = (i) => ['update', 'new', 'missing', 'forced'].includes(i.status) && !i.changed;
  const live = items.map((i) => ({ key: i.key, text: i.text, now: written(i) ? merged(i) : i.now }));
  JSON.parse(JSON.stringify(contractRules().pointers(live))).forEach((p) => out.push(p.text));
}
/* What install says after the file list: an ignored record, and files left alone because they changed while it ran. */
function notes(t, out) {
  if (t.record && t.record.ignored) out.push('Ignored ' + t.recordAt.join('/') + ': it isn\'t a record this version of Flightdeck wrote, so it wasn\'t trusted.' + (t.recordWritten ? ' A new one was written.' : ''));
  if (t.changed && t.changed.length) out.push('Left as they are, because they changed while updating: ' + t.changed.join(', ') + '. Those weren\'t replaced; check them again.');
}
function exitFor(statuses) {
  if (statuses.includes('merge')) return EXIT.merge;
  return statuses.some((s) => ['update', 'new', 'missing', 'forced'].includes(s)) ? EXIT.updates : EXIT.none;
}

/* Whether p is the folder src or inside it, judged by what each folder above p is (device and inode), never by spelling:
   on a file system that ignores letter case, "Team" and "TEAM" are the same folder. Missing parts are skipped. */
function withinOf(src) {
  const me = fs.statSync(src);
  return (p) => {
    for (let cur = p; ; cur = path.dirname(cur)) {
      let st = null;
      try { st = fs.statSync(cur); } catch (e) { /* not there yet */ }
      if (st && st.dev === me.dev && st.ino === me.ino) return true;
      if (path.dirname(cur) === cur) return false;
    }
  };
}

/* Copy a team folder to <dest>/<name> backup <date time>/. Links are skipped, never followed, and so are temporary files. */
function backup(src, toArg) {
  const parent = expand(toArg || path.join(require('os').homedir(), 'Flightdeck backups'));
  const within = withinOf(src);
  const inside = 'the backup can\'t go inside the folder it backs up. Choose another place with --to.';
  if (within(parent)) fail(inside);
  try { fs.mkdirSync(parent, { recursive: true }); } catch (e) { fail('couldn\'t create "' + parent + '": ' + e.message); }
  const real = fs.realpathSync(parent);
  if (within(real)) fail(inside);
  let dest = path.join(real, path.basename(src) + ' backup ' + stamp(new Date()));
  for (let n = 2; ; n++) {
    try { fs.mkdirSync(dest); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    dest = path.join(real, path.basename(src) + ' backup ' + stamp(new Date()) + ' (' + n + ')');
  }
  if (within(dest)) fail(inside);
  const tally = { files: 0, bytes: 0, links: 0, tmp: 0 };
  const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;
  (function copy(from, to) {
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      const a = path.join(from, e.name), b = path.join(to, e.name), st = fs.lstatSync(a);
      if (st.isSymbolicLink()) { tally.links++; continue; }
      if (st.isDirectory()) { fs.mkdirSync(b); copy(a, b); continue; }
      if (!st.isFile()) continue;
      if (/\.tmp$/i.test(e.name)) { tally.tmp++; continue; }
      /* Opened without following a link, and checked to be the file just looked at, so a file swapped for a link meanwhile
         is skipped rather than copied from wherever it points. */
      let fd;
      try { fd = fs.openSync(a, fs.constants.O_RDONLY | NOFOLLOW); } catch (err) { if (err.code === 'ELOOP') { tally.links++; continue; } throw err; }
      try {
        const f = fs.fstatSync(fd);
        if (!f.isFile() || f.ino !== st.ino || f.dev !== st.dev) { tally.links++; continue; }
        const data = fs.readFileSync(fd);
        fs.writeFileSync(b, data, { flag: 'wx' });
        tally.files++; tally.bytes += data.length;
      } finally { fs.closeSync(fd); }
    }
  })(src, dest);
  return Object.assign(tally, { dest });
}
function size(n) { return n < 1024 ? n + ' bytes' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }

/* ---------- The engine: export and reading for other apps run the app's own rules ---------- */
/* The app's own rules, from this installed package's dist/flightdeck.html and nowhere else (never a team folder's copy):
   its core and storage blocks, run in node:vm without the screens. */
function loadEngine() {
  const html = app(), block = (id) => {
    const m = new RegExp('<script id="' + id + '">([\\s\\S]*?)</script>').exec(html);
    if (!m) fail('the app file in this install has no ' + id + ' block (' + APP + '). Reinstall the package.');
    return m[1];
  };
  const ctx = vm.createContext({ console, setTimeout, clearTimeout, Blob, TextEncoder, TextDecoder, URL, crypto: require('crypto').webcrypto, performance: { now: () => performance.now() } });
  vm.runInContext(block('pf-core'), ctx, { filename: 'flightdeck.html#pf-core' });
  vm.runInContext(block('pf-storage'), ctx, { filename: 'flightdeck.html#pf-storage' });
  return { PF: ctx.PF, version: versionOf(html) };
}
/* The team folder for the collector: list, read, stat and blob, read-only, and never through a link. Every folder on the
   way to a path is checked with lstat (a linked folder is refused), a link in a listing is reported as a link and never
   opened, and a file is opened without following a link and must be the very file lstat saw (device and inode), so one
   swapped for a link after it was listed is refused too. links collects what was skipped. opts.maxBytes (or a read's own
   { maxBytes }) caps what read() takes in: a bigger file is sized from its open handle and refused before any byte is
   read, and named in skipped. */
function readAdapter(root, opts) {
  const NOFOLLOW = fs.constants.O_NOFOLLOW || 0, links = [], skipped = [], max = (opts && opts.maxBytes) || 0;
  /* vanished: a file or folder that was there when its path was walked and gone when it was opened (a sync or another program
     moved it in between). The read gives nothing, as for a file that isn't there, and the path is named. */
  const vanished = [], gone = (rel) => { if (vanished.indexOf(rel) < 0) vanished.push(rel); };
  /* rootLost: how the team folder itself was found on a later walk, when it wasn't a real folder any more ('gone', or
     'replaced' by a link or a file), whichever read met it and whatever that read did with the error. */
  let rootLost = '';
  const rootHits = [], watch = (p, run) => new Promise((res, rej) => { try { run(res); } catch (e) { if (e && e.at === '.' && rootHits.indexOf(p || '') < 0) rootHits.push(p || ''); rej(e); } });
  /* at: the path the read stopped at (a folder on the way, or the file itself). */
  function linkErr(rel, at) { const e = new Refused('refusing to read through a link: ' + rel); e.link = true; e.at = at == null ? rel : at; if (links.indexOf(rel) < 0) links.push(rel); return e; }
  function skipErr(rel, bytes, cap, more) {
    const e = new Refused(rel + ' is ' + (more ? 'more than ' : '') + size(bytes) + ', over the ' + size(cap) + ' this command reads');
    e.skipped = true; e.size = bytes;
    if (!skipped.some((x) => x.path === rel)) skipped.push({ path: rel, size: bytes, cap, more: !!more });
    return e;
  }
  /* The whole file from an open descriptor, counting the bytes as they come: the size the handle gave is only a first
     check, so a file that grows while it's read is refused (skipped) the moment it passes the cap. */
  function readAll(fd, rel, cap) {
    const chunks = [], buf = Buffer.alloc(65536);
    let total = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, total);
      if (!n) break;
      total += n;
      if (cap && total > cap) throw skipErr(rel, cap, cap, true);
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks, total);
  }
  function partsOf(p) {
    const a = p ? String(p).split('/') : [];
    a.forEach((x) => { if (!x || x === '.' || x === '..' || /[\\\u0000]/.test(x)) fail('refusing an unexpected path: ' + p); });
    return a;
  }
  /* The real folder at these parts, or null when it isn't there, with each folder's identity (device and inode) on the way.
     miss (optional): miss.at is the folder on the way that wasn't there, as this walk found it. */
  function dirAt(a, miss) {
    let cur = root;
    /* The team folder itself first: replaced by a link, nothing is read through it. */
    const top = lstatOrNull(root);
    if (!top || top.isSymbolicLink() || !top.isDirectory()) { rootLost = rootLost || (top ? 'replaced' : 'gone'); throw linkErr('the team folder', '.'); }
    const ids = [top.dev + ':' + top.ino];
    for (let i = 0; i < a.length; i++) {
      cur = path.join(cur, a[i]);
      const st = lstatOrNull(cur);
      if (st && st.isSymbolicLink()) throw linkErr(a.slice(0, i + 1).join('/'));
      if (!st || !st.isDirectory()) { if (miss) miss.at = a.slice(0, i + 1).join('/'); return null; }
      ids.push(st.dev + ':' + st.ino);
    }
    return { cur, ids };
  }
  /* Node has no openat, so a folder swapped for a link (and maybe put back) is caught by walking again after the open:
     every folder must still be the same real folder, and the file at the path the one that was opened. */
  function sameWalk(a, ids, rel) {
    const miss = {}, again = dirAt(a, miss);
    if (again && again.ids.join('/') === ids.join('/')) return again.cur;
    /* Where it changed: the first folder on the way that isn't the one walked before (the team folder itself is '.'). */
    let i = 0;
    while (again && i < ids.length && again.ids[i] === ids[i]) i++;
    if (again && i === 0) rootLost = rootLost || 'replaced';
    throw linkErr(rel, !again ? miss.at : i === 0 ? '.' : a.slice(0, i).join('/'));
  }
  function fileAt(p) {
    const a = partsOf(p), name = a.pop(), dir = dirAt(a);
    if (!dir) return null;
    const full = path.join(dir.cur, name), st = lstatOrNull(full);
    if (!st) return null;
    if (st.isSymbolicLink()) throw linkErr(p);
    return st.isFile() ? { full, st, a, ids: dir.ids, name } : null;
  }
  function open(p) {
    const f = fileAt(p);
    if (!f) return null;
    let fd;
    try { fd = fs.openSync(f.full, fs.constants.O_RDONLY | NOFOLLOW); } catch (e) { if (e.code === 'ELOOP') throw linkErr(p); if (e.code === 'ENOENT') { gone(p); return null; } throw e; }
    try {
      const st = fs.fstatSync(fd), now = lstatOrNull(path.join(sameWalk(f.a, f.ids, p), f.name));
      if (!st.isFile() || st.ino !== f.st.ino || st.dev !== f.st.dev || !now || now.isSymbolicLink() || now.ino !== st.ino || now.dev !== st.dev) throw linkErr(p);
      return { fd, st };
    } catch (e) { fs.closeSync(fd); throw e; }
  }
  return {
    links, skipped, vanished, rootLost: () => rootLost, rootHits,
    list: (p) => watch(p, (res) => {
      const a = partsOf(p), miss = {}, dir = dirAt(a, miss);
      /* No such folder: empty, and marked missing at the folder on the way that wasn't there, so a reader that saw it listed
         can tell gone from empty. */
      if (!dir) { const none = []; none.missing = true; none.missingAt = miss.at; return res(none); }
      let entries;
      try { entries = fs.readdirSync(dir.cur, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; gone(p || '.'); const none = []; none.missing = true; none.missingAt = p || ''; return res(none); }
      sameWalk(a, dir.ids, p || '.');
      res(entries.map((e) => {
        const rel = (p ? p + '/' : '') + e.name;
        if (e.isSymbolicLink()) { if (links.indexOf(rel) < 0) links.push(rel); return { name: e.name, kind: 'link' }; }
        return e.isDirectory() ? { name: e.name, kind: 'dir' } : e.isFile() ? { name: e.name, kind: 'file' } : null;
      }).filter(Boolean));
    }),
    stat: (p) => watch(p, (res) => {
      let f = null;
      try { f = fileAt(p); } catch (e) { if (!e.link) throw e; }
      res(f ? { size: f.st.size, mtime: f.st.mtimeMs, id: f.st.dev + ':' + f.st.ino } : null);
    }),
    read: (p, ro) => watch(p, (res) => {
      const o = open(p);
      if (!o) return res(null);
      const cap = (ro && ro.maxBytes) || max;
      if (cap && o.st.size > cap) { fs.closeSync(o.fd); throw skipErr(p, o.st.size, cap); }
      /* Decoded as a browser decodes a file (TextDecoder: UTF-8, a byte-order mark dropped), so every reader sees the same text. */
      try { const data = readAll(o.fd, p, cap); res({ text: new TextDecoder('utf-8').decode(data), size: data.length, mtime: o.st.mtimeMs }); } finally { fs.closeSync(o.fd); }
    }),
    /* A file to read a piece at a time, from the descriptor opened above; close() when done. */
    blob: (p, ro) => watch(p, (res) => {
      const o = open(p);
      if (!o) return res(null);
      const cap = (ro && ro.maxBytes) || max;
      if (cap && o.st.size > cap) { fs.closeSync(o.fd); throw skipErr(p, o.st.size, cap); }
      let closed = false;
      const close = () => { if (!closed) { closed = true; fs.closeSync(o.fd); } };
      res({
        size: o.st.size,
        /* When it was last changed and which file it is, as it was opened: a reader compares them with a later stat. */
        mtime: o.st.mtimeMs,
        id: o.st.dev + ':' + o.st.ino,
        /* The whole file (screenshots are checked this way), counted against the cap as it's read; then closed. */
        arrayBuffer: () => new Promise((ok) => {
          if (closed) throw new Error(p + ' was already closed');
          try { const data = readAll(o.fd, p, cap); ok(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)); } finally { close(); }
        }),
        slice: (a, b) => ({ arrayBuffer: () => new Promise((ok) => {
          const buf = Buffer.alloc(Math.max(0, b - a));
          let got = 0;
          while (got < buf.length) { const n = fs.readSync(o.fd, buf, got, buf.length - got, a + got); if (!n) break; got += n; }
          ok(buf.buffer.slice(buf.byteOffset, buf.byteOffset + got));
        }) }),
        close
      });
    })
  };
}
/* Where packs go: the nearest folder of --out that exists, resolved, must be outside the team folder before anything is
   created; then each missing folder is made one at a time, and each must be a real folder (not a link), still outside. */
function outFolder(want, within) {
  const inTeam = 'the pack can\'t go inside the team folder. Choose another place with --out.';
  const rest = [];
  let cur = want;
  while (!lstatOrNull(cur)) { rest.unshift(path.basename(cur)); const up = path.dirname(cur); if (up === cur) break; cur = up; }
  let at;
  try { at = fs.realpathSync(cur); } catch (e) { fail('"' + cur + '" can\'t be used for the pack: ' + e.message); }
  if (!fs.statSync(at).isDirectory()) fail('"' + cur + '" isn\'t a folder.');
  if (within(at)) fail(inTeam);
  for (const part of rest) {
    if (!part || part === '.' || part === '..') fail('"' + want + '" isn\'t a plain folder path.');
    at = path.join(at, part);
    try { fs.mkdirSync(at); } catch (e) { if (e.code !== 'EEXIST') fail('couldn\'t create "' + at + '": ' + e.message); }
    const st = lstatOrNull(at);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) fail('refusing to write through a link: ' + at);
    if (within(at)) fail(inTeam);
  }
  const real = fs.realpathSync(at);
  if (within(real)) fail(inTeam);
  return real;
}
/* The pack goes to <out>/<name>.partial, created exclusively and written as it's made, then gets its final name without
   replacing anything (" (2)" and on when the name is taken). Canceled (Ctrl+C) or failed, the partial file is removed. */
async function exportPack(opt) {
  const dir = folderArg(opt.folder, 'export');
  if (!opt.run && !opt.process) fail('say which runs: --run <process>/<run id>, or --process <process> --from YYYY-MM-DD --through YYYY-MM-DD');
  if (opt.process && (!opt.from || !opt.through)) fail('give the days with --from YYYY-MM-DD and --through YYYY-MM-DD (both included)');
  const { PF, version } = loadEngine(), E = PF.evidence;
  const tz = opt.tz || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  if (!E.zoneOk(tz)) fail('"' + tz + '" isn\'t a time zone this computer knows. Use a name like Europe/London or America/New_York.');
  const out = outFolder(expand(opt.out || path.join(require('os').homedir(), 'Flightdeck evidence')), withinOf(dir));
  const scope = opt.run ? { run: opt.run } : { process: opt.process, from: opt.from, through: opt.through, tz };
  let fd = null, partial = null, canceled = false;
  const onSig = () => { canceled = true; };
  process.on('SIGINT', onSig); process.on('SIGTERM', onSig);
  const cleanup = () => {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* already failing */ } fd = null; }
    if (partial) { try { fs.unlinkSync(partial); } catch (e) { /* gone already */ } partial = null; }
  };
  try {
    const res = await PF.repo.exportEvidence(readAdapter(dir), scope, {
      tz, app: version, madeWith: 'command line', attachments: !opt.noAttachments, keepBytes: false, pool: false,
      cancelled: () => canceled,
      /* Marked for cleanup only once this process created it: a file already there is never touched. */
      begin: (name) => { const p = path.join(out, name + '.partial'); fd = fs.openSync(p, 'wx'); partial = p; },
      sink: (u8) => {
        const b = Buffer.from(u8.buffer, u8.byteOffset, u8.length);
        for (let off = 0; off < b.length;) { const n = fs.writeSync(fd, b, off, b.length - off); if (!(n > 0)) throw new Error('the disk accepted no more bytes'); off += n; }
      }
    });
    fs.fsyncSync(fd); fs.closeSync(fd); fd = null;
    let final = path.join(out, res.name);
    for (let n = 2; ; n++) {
      try { fs.linkSync(partial, final); break; } catch (e) {
        if (e.code === 'EEXIST') { final = path.join(out, res.name.replace(/(\.\w+)$/, ' (' + n + ')$1')); continue; }
        /* A disk without hard links: rename, after checking the name is free. */
        if (fs.existsSync(final)) { final = path.join(out, res.name.replace(/(\.\w+)$/, ' (' + n + ')$1')); continue; }
        fs.renameSync(partial, final); partial = null; break;
      }
    }
    if (partial) { fs.unlinkSync(partial); partial = null; }
    const col = res.col, lines = [];
    lines.push((col.status === 'partial' ? 'Made a PARTIAL evidence pack' : 'Made an evidence pack') + ' of ' + col.runs.length + ' run' + (col.runs.length === 1 ? '' : 's') + ' (' + col.files.length + ' original files, ' + size(res.bytes) + '): ' + final);
    lines.push('SHA-256 of this pack: ' + res.digest);
    lines.push('Keep it somewhere separate. Anyone checking the pack later compares it with the one you kept; the pack can\'t prove by itself that it hasn\'t changed.');
    if (col.status === 'partial') { lines.push('Partial, because:'); col.unresolved.forEach((u) => lines.push('  ' + u)); }
    if (col.exclusions.length) lines.push('Left out: ' + col.exclusions.length + ' file' + (col.exclusions.length === 1 ? '' : 's') + ', each with its reason in manifest.json.');
    lines.push(E.PRIVACY);
    lines.push('Days and times are in ' + tz + '.');
    return { out: lines.join('\n'), code: col.status === 'partial' ? EXIT.partial : 0 };
  } catch (e) {
    cleanup();
    if (e && e.cancelled) fail('export canceled. No pack was made.');
    throw e instanceof Refused ? e : new Refused(e && e.message || String(e));
  } finally {
    cleanup();
    process.removeListener('SIGINT', onSig); process.removeListener('SIGTERM', onSig);
  }
}

/* ---------- Reading for other apps: processes, process, runs, run, next, followups --json (docs/apps.md) ---------- */
const READS = ['processes', 'process', 'runs', 'run', 'next', 'followups'];
/* What one read takes in at most: a record past this is named (skipped), never read. */
const READ_MAX = 16 * 1048576;
/* Where each part of loadAll lives, for naming a part that couldn't be read. */
const PART_PATH = { people: 'people.json', drafts: 'maps/drafts/', publications: 'publications/', runs: 'runs/', legacy: 'runs/', skills: 'skills/', proposals: 'proposals/',
  'step types': 'step-types/', 'Jira workflows': 'jira/workflows.json', 'sign-offs': 'validations/', corrections: 'corrections/', 'follow-ups': 'followups/' };
const PROC_ID = /^[a-z0-9][a-z0-9-]{0,59}$/, RUN_KEY = /^([a-z0-9][a-z0-9-]{0,59})\/([a-z0-9-]{1,40})$/i;

function fileWhy(w) { return 'This file ' + String(w || 'couldn\'t be read') + '.'; }
/* A to-do, fact or scope record the proposals read couldn't use, as every reader names it: its path and its kind as read
   (newer, unreadable: an I/O error; anything else malformed). Problems already named (have: { path, kind }) aren't again. */
function unreadKind(u) { return u.kind === 'newer' || u.kind === 'unreadable' ? u.kind : 'malformed'; }
function unreadProblem(u) { return { path: 'proposals/' + u.file, kind: unreadKind(u), why: u.kind === 'newer' ? u.why : fileWhy(u.why) }; }
function unreadNew(have) { const seen = new Set((have || []).map((x) => x.path + '\n' + x.kind)); return (p) => { const k = p.path + '\n' + p.kind; if (seen.has(k)) return false; seen.add(k); return true; }; }
/* One run's verdict, shared with the app's evidence reads (PF.appjson.judgeRun, docs/apps.md): newer, damaged, conflicted,
   or not matching its version. */
const newerRun = (PF, r) => PF.appjson.newerRun(r);
const runProblems = (PF, r) => PF.appjson.runProblems(r);
const judgeRun = (PF, r, pub) => PF.appjson.judgeRun(r, pub);
/* A source run's checked read and its version, judged as runs judges them (one verdict): every problem by path and kind, from
   the read's own diagnostics (a run.json missing, malformed, with an unknown field, from a newer Flightdeck, or with a
   damaged snapshot) to a version that couldn't be read at all. [] when it can be trusted. what: how the caller names it
   ("The run this keeps from"), used: what can't be done ("nothing can be kept from it"). */
function sourceProblems(PF, one, proc, runId, what, used) { return PF.appjson.sourceProblems(one, proc, runId, what, used); }
/* What every reader of one run names about its own files, from readRunOnly: a folder without run.json, then each of its files
   that couldn't be read (run.json a reader refuses included), with the same paths, kinds and words. */
function runFileProblems(one, key) {
  const out = one.nofile ? [{ path: 'runs/' + key + '/run.json', kind: 'nofile', why: 'The run folder has no run.json.' }] : [];
  return out.concat((one.bad || []).map((b) => ({ path: b.path, kind: b.kind || 'unreadable', why: fileWhy(b.why) })));
}
/* A follow-up decision whose file says something cleanDecision doesn't keep as written (_drift, reading for other apps). */
function decisionDrift(d) {
  return d && d._drift && d._drift.length ? { path: 'followups/' + d.process + '/' + d._file, kind: 'malformed', why: 'This decision isn\'t read as written: ' + d._drift.slice(0, 20).join(', ') + '.' } : null;
}
/* A version folder that isn't in the folder, as readVersion would find it: none of its files there. */
function missingVersion(PF, r) { const v = PF.publish.verify(r.folder, { 'map.md': null, 'types.json': null, 'publication.json': null }, null, PF.run.isTest(r) ? { stage: true } : null); v.folder = r.folder; v.process = r.process; return v; }
/* What's wrong with people.json as a people list, or '' (no file is fine: names are then null). */
function peopleWhy(p) {
  if (!p || p.hash == null) return '';
  const doc = p.doc;
  if (doc == null) return 'This file isn\'t complete JSON, so no names could be read.';
  const list = Array.isArray(doc) ? doc : typeof doc === 'object' && Array.isArray(doc.people) ? doc.people : null;
  if (!list) return 'This file isn\'t a people list, so no names could be read.';
 const bad = list.filter((x) => !(x && typeof x === 'object' && typeof x.id === 'string' && typeof x.name === 'string')).length;
  const long = list.filter((x) => x && typeof x.name === 'string' && x.name.length > 60).length;
  if (!bad && long) return 'This file has ' + long + ' ' + (long === 1 ? 'name' : 'names') + ' over 60 characters; they are cut to 60, as the app shows them.';
  return bad ? 'This file has ' + bad + ' ' + (bad === 1 ? 'entry' : 'entries') + ' without a text ID and name; those names are left null.' : '';
}
/* What a whole-folder read found beyond failed reads (which the ledger already holds): parts that failed, runs and plans
   that won't parse, versions that can't be used, newer runs and conflict copies, one per file or folder. */
function folderProblems(PF, d) {
  const A = PF.appjson, out = [];
  Object.keys(d.failed || {}).forEach((part) => out.push({ path: PART_PATH[part] || part, kind: 'unreadable', why: partWhy(d.failed[part]) }));
  /* A to-do record that can't be read is named as every reader names it (unreadProblem), whichever list found it. */
  const rec = {}; (d.todosUnread || []).forEach((u) => { if (u && u.file && !rec['proposals/' + u.file]) rec['proposals/' + u.file] = unreadProblem(u); });
  (d.unreadable || []).forEach((u) => out.push(rec[u.path] || { path: u.path, kind: u.kind || 'unreadable', why: fileWhy(u.why) }));
  (d.nofile || []).forEach((n) => out.push({ path: n.path, kind: 'nofile', why: 'The run folder has no run.json.' }));
  (d.malformed || []).forEach((m) => out.push(rec[m.path] || { path: m.path, kind: m.kind || 'malformed', why: fileWhy(m.why) }));
  (d.fuUnread || []).forEach((u) => out.push({ path: 'followups/' + u.process + '/' + u._file, kind: u.kind === 'newer' ? 'newer' : 'malformed', why: u.kind === 'newer' ? u.why : 'This file couldn\'t be read, or isn\'t a follow-up decision this copy can read.' }));
  (d.corrUnread || []).forEach((u) => out.push({ path: u.dir + '/' + u.process + '/' + u._file, kind: u.kind === 'newer' ? 'newer' : 'malformed', why: u.kind === 'newer' ? u.why : 'This file couldn\'t be read, or isn\'t a decision this copy can read.' }));
  (d.processes || []).forEach((proc) => (proc.pubs || []).forEach((p) => { if (!p.ok && !p._readFailed) { const x = A.pubProblem(p); out.push({ path: 'publications/' + proc.process + '/' + p.folder + '/', kind: x.kind, why: x.why }); } }));
  (d.fuDecisions || []).forEach((x) => { const p = decisionDrift(x); if (p) out.push(p); });
  const pw = peopleWhy(d.people);
  if (pw) out.push({ path: 'people.json', kind: 'malformed', why: pw });
  /* 2.16: a parent's linked step whose child says Completed but doesn't stand as read (section 5.7.4). */
  (d.childMarks || []).forEach((m) => out.push({ path: 'runs/' + m.process + '/' + m.run + '/run.json', kind: 'child-mark', why: 'Step "' + m.step + '" was ' + m.text + '.' }));
  return out;
}
function adapterProblems(adapter) {
  return (adapter.links || []).map((p) => ({ path: p, kind: 'link', why: 'A link. Flightdeck never reads through links.' }))
    .concat((adapter.skipped || []).map((x) => ({ path: x.path, kind: 'skipped', why: 'Too large to read here (' + (x.more ? 'more than ' : '') + size(x.size) + '; the limit is ' + size(x.cap) + ').' })))
    .concat((adapter.vanished || []).map((p) => ({ path: p, kind: 'vanished', why: 'It was there a moment ago and was gone when it was read. Try again.' })));
}

/* What a whole-folder command's output depends on, as folders and files: its data, the publications that say whether a
   run or plan can be used and which version a plan starts on, and people.json for names. With --process, that process's
   part only (the plans are all read, since a plan's process is inside the file). */
function needs(req) {
  const sub = (top) => top + (req.proc ? '/' + req.proc : '');
  if (req.cmd === 'processes' || req.cmd === 'process') return [req.cmd === 'process' ? 'publications/' + req.proc : 'publications'].concat(req.stage ? ['staged/' + req.proc + '/' + req.stage] : []);
  if (req.cmd === 'runs') return [sub('runs'), 'proposals', sub('publications'), 'people.json'].concat(req.tests ? [sub('staged')] : []);
  return [sub('followups'), sub('runs'), 'people.json'].concat(req.proc ? [sub('publications'), 'proposals'] : []);
}
/* A view of the folder that holds only those paths (and the folders above them, listed to reach them). Anything else
   looks absent: it's never read, so it's never a problem and never part of the output. It sits above the ledger, so
   what it hides never reaches it. */
/* Whether a path is one of these, inside one, or a folder above one (listed to reach it). */
function covers(prefixes) { return (p) => { p = p || ''; return p === '' || prefixes.some((x) => p === x || p.startsWith(x + '/') || x.startsWith(p + '/')); }; }
/* What run and next depend on: the run's folder, its version once it's known, people.json, and that run's own follow-up
   decisions (the files named <run id>.*, not the other runs' in the same folder). */
function runCovers(proc, id, r) {
  const base = covers(['runs/' + proc + '/' + id, 'people.json'].concat(r && typeof r.folder === 'string' ? [(r.test === true ? 'staged/' : 'publications/') + r.process + '/' + r.folder] : []));
  return (p) => base(p) || p === 'followups' || p === 'followups/' + proc || p === 'followups/' + proc + '/' || String(p).startsWith('followups/' + proc + '/' + id + '.');
}
/* Living runs (4.0, docs/design.md 45): what open or disputed to-dos hold on each run (r._todos, PF.todos.markHolds), and a
   living run's to-dos as every window reads them (r._tdv), from what readPlans read. people.json unread: no one's authority
   counts. Returns every to-do record that couldn't be read (and people.json, when it couldn't be). */
/* loopIn: { runs, loops } a spread's coverage reads (its loop's scope records and every item's run); without it a spread holds
   its loop, fail closed. Only `runs` are marked. */
/* A part of the folder that couldn't be listed, in the words every reader shares (run, next, runs, todo list; a to-do record
   that can't be read is unreadProblem's). */
function partWhy(why) { return 'This part of the folder couldn\'t be read: ' + String(why || 'couldn\'t be read') + '.'; }
/* The unread records a run's requests depend on elsewhere (4.0 slice 4): a suggestion still to be decided or applied rests on
   facts of the run that has its item's loop (a story's parent); any record of that run that can't be read holds it, so it is
   the reader's problem too. V: the run's to-do view; unread: every unread record read. */
function evidenceUnread(PF, r, V, unread) {
  if (!V) return [];
  const runs = {};
  PF.todos.requestsOf(V).forEach((q) => { if (!q.support || q.status === 'applied' || q.status === 'declined') return; const it = PF.facts.itemOfTodo(r, V.byTodo[q.todo]); if (it) runs[it.run.process + '/' + it.run.id] = true; });
  if (!Object.keys(runs).length) return [];
  return (unread || []).filter((u) => u && u.file !== 'people.json' && (!u.run || runs[u.run.process + '/' + u.run.id]));
}
/* Checklist-linked to-dos (4.0 slice 5): what a done on a run's result is checked against (PF.repo.readEvidence, read through
   the ledger, so a run that can't be read is named and holds what rests on it). */
async function evidenceRead(PF, fs, got, records, also) { return PF.repo.readEvidence(fs, got, records, also); }
/* ev: { runs, loops } the run a done on evidence rests on is checked against (readDeps' runs and parents, and how each read);
   evd: what a done on a run's result is checked against (evidenceRead). */
function markTodos(PF, runs, got, people, peopleBad, loopIn, ev, evd) {
  const T = PF.todos, unread = (got.todosUnread || []).slice();
  if (peopleBad) unread.push({ file: 'people.json', why: 'people.json couldn\'t be read, so no one\'s authority over to-dos can be checked.', run: null });
  const others = loopIn ? loopIn.runs.filter((c) => runs.indexOf(c) < 0) : [];
  const now = Date.now();
  const evRuns = ev ? ev.runs : undefined, evLoops = loopIn ? loopIn.loops : ev ? ev.loops : undefined;
  T.markHolds(runs, { records: got.todos || [], unread, people, loops: evLoops, runs: evRuns, also: others, now, evidence: evd || null });
  /* A run with to-dos landed, or with to-do records naming it not landed yet (pending requests, and records that can't be
     read, are visible before it gains living), is read as every window reads it; one with none prints exactly as 3.0 did.
     deps: every checked record and every unread one, so a story's request that fulfils a spread reads its parent's records
     as in every window. Facts alone never add to-do fields: they change nothing. An ended living run's receipt:
     PF.receipts.stateOf. */
  runs.forEach((r) => {
    if (!r || r._unrunnable) return;
    const mineR = T.recordsFor(got.todos || [], r), un = unread.filter((u) => (u.run ? u.run.process === r.process && u.run.id === r.id : true));
    if (!r.living && !mineR.some((x) => x && T.notFact(x)) && !unread.some((u) => u.run && u.run.process === r.process && u.run.id === r.id)) return;
    r._tdv = T.view(r, { records: mineR, unread: un, people, deps: { records: got.todos || [], unread, evidence: evd || null }, runs: evRuns, loops: evLoops, now });
    if (r.living && r.ended) r._rcpt = PF.receipts.stateOf(r, got.todos || [], unread);
  });
  return unread;
}
/* The one dependency reader every command that reads a run's to-dos or spreads shares (run, next, spread, todo). It reads
   proposals/ file by file and, for coverage, the run's loops' item runs and their publications (explained, deep), and names
   everything it depends on that couldn't be read: unreadable, malformed, newer or missing (nofile), whatever its kind (to-do
   records of the run, of its items' runs and of the parents its requests fulfil; loop scope records; item runs; their
   publications). o: { people, coverage: true (when the run has spreads) | 'always' | false, unknown: a record that can't say
   whose it is counts whatever the run has }. Resolves { got, runs, procOf,
   problems, covers(path) }; got is null when proposals/ couldn't be listed. covers is the relevance every caller keeps: each
   problem's path and every folder the coverage read. */
async function readDeps(PF, L, r, o) {
  o = o || {};
  const T = PF.todos, repo = PF.repo, probs = [], named = {}, key = (x) => x.process + '/' + x.id;
  const put = (x) => { if (x && x.path && !named[x.path]) { named[x.path] = true; probs.push(x); } };
  const self = (x) => !!x && x.process === r.process && x.id === r.id;
  const bad = [];
  let got = null;
  /* o.plans: the caller's checked read of proposals/ ({ got, bad } or { why, bad }), taken as is rather than read again. */
  if (o.plans) { (o.plans.bad || []).forEach((b) => bad.push(b)); if (o.plans.got) got = o.plans.got; else put({ path: 'proposals/', kind: 'unreadable', why: o.plans.why || partWhy('') }); }
  else { try { got = await repo.readPlans(L.fs, bad, null, true); } catch (e) { put({ path: 'proposals/', kind: 'unreadable', why: partWhy(e && e.message || String(e)) }); } }
  const parents = {};
  ((got && got.todos) || []).forEach((x) => { if (x && self(x.run) && x.fulfills && x.fulfills.run) parents[key(x.fulfills.run)] = true; });
  /* 4.0 slice 4: the run a done on evidence rests on (its item's loop's run, a story's parent), while it is still to be
     decided or applied, is expected like a parent a request fulfils: its file, its format and its pinned version. */
  let EV = null; try { EV = got ? T.view(r, { records: T.recordsFor(got.todos || [], r), unread: [], people: o.people }) : null; } catch (e) { EV = null; }
  if (EV) T.requestsOf(EV).forEach((q) => { if (!q.support || q.status === 'applied' || q.status === 'declined') return; const it = PF.facts.itemOfTodo(r, EV.byTodo[q.todo]); if (it && !self(it.run)) parents[key(it.run)] = true; });
  /* o.suggest: the to-do a suggestion is about to be asked on (todo suggest-done, PC): its evidence run is expected too. */
  if (EV && o.suggest) { const it = PF.facts.itemOfTodo(r, EV.byTodo[o.suggest]); if (it && !self(it.run)) parents[key(it.run)] = true; }
  const parentRuns = [];
  /* Each parent a request of this run fulfils: its run file, and every record its applied work names (living.head, its chain),
     expected and named when missing. */
  for (const pk of Object.keys(parents)) {
    const ix = pk.indexOf('/'), pp = pk.slice(0, ix), pid = pk.slice(ix + 1);
    /* YC, AC: judged as the parent's own reader judges it (parentVerdict); facts and readDeps' callers take its run too. */
    const pv = await parentVerdict(PF, L, pk, (got && got.todos) || [], o.people);
    if (pv.run) parentRuns.push(pv.run);
    pv.problems.forEach(put);
  }
  const own = got ? T.recordsFor(got.todos || [], r) : [];
  let spreads = 0; try { spreads = got && r.living ? T.view(r, { records: own, unread: [], people: o.people }).spreads.length : 0; } catch (e) { spreads = 0; }
  const coverage = o.coverage === 'always' || (o.coverage !== false && spreads > 0);
  const prefixes = [];
  let map = null; try { map = PF.run.mapOf(r); } catch (e) { map = null; }
  if (coverage && map) map.phases.forEach((p) => p.steps.forEach((x) => { if (x.type !== 'for.each') return; const c = String(PF.run.fieldsOf(r, x).process || ''); if (c && prefixes.indexOf('runs/' + c) < 0) prefixes.push('runs/' + c, 'publications/' + c); }));
  let d = { runs: [] };
  if (prefixes.length) { try { d = await repo.loadAll(dependsOn(L.fs, prefixes), { readOnly: true, explain: true, deep: true }); } catch (e) { d = null; put({ path: prefixes[0], kind: 'unreadable', why: fileWhy(e && e.message || String(e)) }); } }
  const runs = d ? (d.runs || []).filter((c) => c && !self(c)) : [];
  const kids = {}; runs.forEach((c) => { kids[key(c)] = true; });
  /* proposals/: a record of this run, of an item's run (coverage), of a parent its requests fulfil, or one that can't say
     whose it is (for a run with to-dos); a scope record of this run's loops, or one that can't say whose (coverage). */
  const kindOf = {}; bad.forEach((b) => { kindOf[b.path] = b; });
  const name = (file, u) => { const pth = 'proposals/' + file, b = kindOf[pth], kd = b ? b.kind || 'malformed' : u.kind === 'newer' ? 'newer' : 'malformed'; put({ path: pth, kind: kd === 'newer' ? 'newer' : kd, why: kd === 'newer' ? (b ? b.why : u.why) : fileWhy(b ? b.why : u.why) }); };
  /* One that can't say whose it is counts for a run with to-dos, and for a command about to ask one (o.unknown). */
  const hasWork = !!o.unknown || !!r.living || own.length > 0 || Object.keys(parents).length > 0;
  /* A to-do record is named by the one formatter every reader shares (unreadProblem: run, next, runs and todo list alike, CF). */
  ((got && got.todosUnread) || []).forEach((u) => { if (u.run ? self(u.run) || !!parents[key(u.run)] || (coverage && !!kids[key(u.run)]) : hasWork || coverage) put(unreadProblem(u)); });
  if (coverage) ((got && got.scopesUnread) || []).forEach((u) => { if (!u.loop || (u.loop.process === r.process && u.loop.run === r.id)) name(u.file, u); });
  /* The coverage's folders: failed parts, unreadable or missing run files, malformed runs and publications, newer runs. */
  if (d && prefixes.length) {
    const inDeps = covers(prefixes);
    folderProblems(PF, d).filter((x) => x.path && inDeps(String(x.path).replace(/\/$/, ''))).forEach(put);
    runs.forEach((c) => { if (newerRun(PF, c)) put({ path: 'runs/' + key(c) + '/run.json', kind: 'newer', why: 'This run was made with a newer Flightdeck: ' + c._unrunnable }); });
  }
  /* Coverage's inputs, built by the one builder the app uses too (PF.spreads.inputs): what was read, and every path a read
     failed on (this reader's, and the caller's: more, its ledger and the run's own version), so a run whose file or version
     wasn't read fresh is unknown. over: fields the caller reads otherwise (the to-do records it counts unread). */
  const sunread = ((got && got.scopesUnread) || []).concat(bad.filter((b) => /^proposals\/req-/.test(String(b.path || ''))).map((b) => ({ file: String(b.path).slice(10), why: b.why, loop: null })));
  const inputs = (more, over) => Object.assign(PF.spreads.inputs({ runs: [r].concat(runs, parentRuns.filter((p) => !runs.some((c) => c.process === p.process && c.id === p.id))), records: (got && got.todos) || [], unread: (got && got.todosUnread) || [], scopes: (got && got.scopes) || [], scopesUnread: sunread, people: o.people,
    procOf: d ? procOfFrom(d) : () => null, processes: d ? d.processes || [] : null, procsRead: (p) => prefixes.indexOf('publications/' + p) >= 0, failed: probs.concat(more || []) }), over || {});
  return { got, runs, parentRuns, procOf: d ? procOfFrom(d) : () => null, problems: probs, coverage, bad, inputs, add: put,
    covers: (pth) => !!named[pth] || prefixes.some((k) => pth === k || String(pth).indexOf(k + '/') === 0) };
}
/* YC, AC: a parent a story's requests fulfil, judged as the parent's own reader judges it (its file, its format, its pinned
   version), and its applied work (living.head, its chain) read only when the parent itself can be. Every reader of a story
   asks this one, whatever it lists. Resolves { run (or null), problems }. */
async function parentVerdict(PF, L, pk, todos, people) {
  const T = PF.todos, repo = PF.repo, ix = pk.indexOf('/'), pp = pk.slice(0, ix), pid = pk.slice(ix + 1), out = [];
  let one = null; try { one = await repo.readRunOnly(dependsOn(L.fs, ['runs/' + pk, 'publications/' + pp, 'staged/' + pp]), pp, pid); } catch (e) { return { run: null, problems: [{ path: 'runs/' + pk + '/run.json', kind: 'unreadable', why: fileWhy(e && e.message || String(e)) }] }; }
  (one && one.bad || []).forEach((b) => out.push({ path: b.path, kind: b.kind || 'unreadable', why: fileWhy(b.why) }));
  const pr = one && one.run;
  if (!pr) { out.push({ path: 'runs/' + pk + '/run.json', kind: 'nofile', why: 'A request of this run rests on ' + pk + ' (a spread it fulfils, or the facts it is suggested on), which can\'t be read here.' }); return { run: null, problems: out }; }
  const pj = judgeRun(PF, pr, one.pub);
  if (one.pub && one.pub._readFailed) pj.push({ path: PF.run.pubDir(pr), kind: 'unreadable', why: 'The version ' + pk + ' runs on couldn\'t be read here: ' + String(one.pub.why || 'unknown') + '.' });
  pj.forEach((x) => out.push(x));
  if (newerRun(PF, pr) || (one.pub && !one.pub.ok) || pj.some((x) => x.kind === 'unusable')) return { run: pr, problems: out };
  let PV = null; try { PV = T.view(pr, { records: T.recordsFor(todos || [], pr), unread: [], people }); } catch (e) { PV = null; }
  if (PV) T.missingOf(PV, null).forEach((x) => out.push(x));
  return { run: pr, problems: out };
}
/* Puts a reader's dependency problems in its ledger, once each (a read the ledger saw fail is there already). */
function noteDeps(L, dep) { const had = {}; L.problems().forEach((x) => { had[x.path] = true; }); dep.problems.forEach((x) => { if (!had[x.path]) { had[x.path] = true; L.note(x.path, x.kind, x.why); } }); }
/* The one receipt verdict every reader shares (run, next, runs, todo list): PF.receipts.verdict. An ended living run whose
   receipt is missing, can't be read or says something else is a problem by the receipt's path with the same kind and why
   everywhere; it owns that path, so no reader names the file another way too. Returns { path, kind, why } or null. */
function receiptProblem(PF, r, records, unread) {
  const v = r && !r._unrunnable ? PF.receipts.verdict(r, records || [], unread || []) : null;
  return v ? v.problem : null;
}
/* The checked publication reader the screen gives a loop (procOf): a process's versions as loadAll indexed them. */
function procOfFrom(d) { return (id) => { const e = ((d && d.processes) || []).filter((p) => p.process === id)[0], i = e && e.index; return i ? { latest: i.latest, all: i.all || [], clashes: i.clashes || [], broken: i.broken || [] } : null; }; }
/* EC: the processes the loops of a process's living runs start (their {for.each} steps' process:), read from the runs' own
   files without the ledger; one that can't be read says nothing here (the main read names it). */
async function loopKidProcs(PF, fs, proc) {
  const out = new Set();
  let items = []; try { items = await fs.list('runs/' + proc); } catch (e) { items = []; }
  for (const it of items || []) {
    if (it.kind !== 'dir') continue;
    let r = null; try { const f = await fs.read('runs/' + proc + '/' + it.name + '/run.json'); r = f ? PF.run.sanitize(JSON.parse(f.text)) : null; } catch (e) { r = null; }
    if (!r || !r.living || r._unrunnable) continue;
    try { PF.map.steps(PF.run.mapOf(r)).forEach((x) => { if (x.step.type !== 'for.each') return; const k = String(PF.run.fieldsOf(r, x.step).process || ''); if (/^[a-z0-9][a-z0-9-]{0,59}$/.test(k)) out.add(k); }); } catch (e) { /* named by the main read */ }
  }
  return [...out].sort();
}
function dependsOn(fs, prefixes) {
  const ok = covers(prefixes);
  const v = {};
  if (fs.list) v.list = (p, o) => (ok(p) ? fs.list(p, o) : Promise.resolve([]));
  ['read', 'stat', 'blob'].forEach((m) => { if (fs[m]) v[m] = (p, o) => (ok(p) ? fs[m](p, o) : Promise.resolve(null)); });
  ['write', 'append', 'remove'].forEach((m) => { v[m] = (...a) => fs[m](...a); });
  return v;
}

/* One run's reports and the decisions on them (4.1, next --contract 2), read through a view that lists and reads only
   reports/<process>/<run>.* and report-decisions/<process>/<run>.*: { list, decisions }. scope(p) adds those paths to what the
   output depends on; take(problems) names each one. */
async function runReports(PF, L, proc, run, scope, take) {
  const X = PF.reports, repo = PF.repo;
  const inRun = (dir) => (p) => p === dir || p === dir + '/' + proc || (p.startsWith(dir + '/' + proc + '/') && p.slice(dir.length + proc.length + 2).startsWith(run + '.'));
  const rep = inRun(X.DIR), dec = inRun(X.DDIR), ok = (p) => p === '' || rep(p) || dec(p);
  scope((p) => rep(p) || dec(p));
  const fs = L.fs, v = {};
  v.list = (p, o) => (ok(p) ? fs.list(p, o).then((items) => (items || []).filter((i) => ok(p + '/' + i.name))) : Promise.resolve([]));
  ['read', 'stat', 'blob'].forEach((m) => { if (fs[m]) v[m] = (p, o) => (ok(p) ? fs[m](p, o) : Promise.resolve(null)); });
  const got = await repo.loadRunReports(v, proc, run);
  if (got.failed) take([{ path: X.DIR + '/' + proc + '/', kind: got.kind || 'unreadable', why: fileWhy(got.failed) }]);
  (got.badNames || []).forEach((b) => take([{ path: X.DIR + '/' + proc + '/' + (b.name || b), kind: 'malformed', why: 'This file\'s name isn\'t one a report has, so it isn\'t read as one.' }]));
  got.list.forEach((g) => {
    (g.copies || []).filter((c) => !c.ok).forEach((c) => take([{ path: X.DIR + '/' + proc + '/' + c.name, kind: c.kind || 'malformed', why: fileWhy(c.why || 'This report can\'t be read.') }]));
    if (g.differ) take([{ path: X.DIR + '/' + proc + '/' + g.copies[0].name, kind: 'malformed', why: 'Copies of this report say different things, so it can\'t be accepted.' }]);
  });
  let undecidable = false;
  const all = await repo.loadReportDecisions(v).catch((e) => { undecidable = true; take([{ path: X.DDIR + '/' + proc + '/', kind: 'unreadable', why: fileWhy(e && e.message || String(e)) }]); return []; });
  const decisions = [];
  all.forEach((d) => {
    if (d._unread) { undecidable = true; take([{ path: X.DDIR + '/' + d.process + '/' + d._file, kind: d.kind || 'unreadable', why: fileWhy(d.why || 'This decision can\'t be read.') }]); }
    else if (d.process === proc && d.run === run) decisions.push(d);
  });
  /* A decision that can't be read might be the one that declined a report, so none is listed as waiting. */
  return { list: undecidable ? [] : got.list, decisions };
}

/* eng: { PF, version } (loadEngine()). adapter: a folder with list, read, stat and blob (and links and skipped, as the
   command line's has); it's only ever read through PF.repo.readOnly, inside a problem ledger (PF.repo.ledger) that names
   every failed list or read, every listed file gone when read, and everything the loaders found malformed. req: { cmd,
   proc, key, version, folder, status, person, contract }. Resolves to { code, json }: an envelope (exit 0 or 4), whose
   problems are the ledger's within the command's scope (complete exactly when there are none), or an error object (exit 1
   or 5) carrying every problem the ledger holds. */
async function readData(eng, adapter, req) {
  const PF = eng.PF, A = PF.appjson, repo = PF.repo, F = PF.followups, app = eng.version || '';
  const L = repo.ledger(repo.readOnly(adapter, 'Reading for other apps'));
  const take = (list) => list.forEach((p) => L.note(p.path, p.kind, p.why));
  /* What the command depends on (set once the command is known): problems anywhere else, a link met while listing a
     folder above what it reads included, are never its problems. */
  let relevant = () => true;
  /* owned: a path one verdict speaks for (a receipt's), whatever else noted it. */
  const owned = {};
  const ledger = () => { take(adapterProblems(adapter)); return L.problems().filter((p) => relevant(p.path) && !owned[p.path]).concat(Object.keys(owned).sort().map((k) => owned[k])); };
  const two = +req.contract === 2;
  const err = (code, kind, why) => ({ code, json: A.failure(app, kind, why, ledger(), two ? 2 : 1) });
  const notFound = (why) => err(EXIT.notFound, 'not-found', why);
  if (req.contract != null && A.VERSIONS.indexOf(+req.contract) < 0) return err(EXIT.error, 'contract', 'This copy of Flightdeck reads contract ' + A.VERSIONS.join(', ') + ' only (' + A.VERSIONS.map(A.CONTRACT_OF).join(', ') + '). Ask for one of those, or update Flightdeck.');
  const done = (keep, data, readAt) => { const e = A.envelope(app, readAt || new Date().toISOString(), keep(ledger()), data, two ? 2 : 1); return { code: e.complete ? 0 : EXIT.partial, json: e }; };
  try {
    if (req.cmd === 'run' || req.cmd === 'next') {
      const m = RUN_KEY.exec(req.key || '');
      relevant = runCovers(m[1], m[2], null);
      const one = await repo.readRunOnly(L.fs, m[1], m[2]);
      if (!one.found) return notFound('There\'s no run ' + req.key + ' in the team folder.');
      /* Contract 1 shows what Flightdeck 1.x reads: a run/3 and a 2.0 version are named as newer. Contract 2 reads them. */
      if (!two) { one.run = A.v1Run(one.run); one.pub = A.v1Pub(one.pub); }
      const r = one.run, key = m[1] + '/' + m[2];
      take(runFileProblems(one, key));
      take(one.fuUnread.map((u) => ({ path: u.path, kind: u.kind || 'malformed', why: u.kind === 'newer' ? u.why : fileWhy(u.why) })));
      one.fuDecisions.forEach((x) => { const p = decisionDrift(x); if (p) take([p]); });
      if (one.peopleWhy) L.note('people.json', one.peopleKind || 'unreadable', fileWhy(one.peopleWhy));
      const pw = peopleWhy(one.people);
      if (pw) L.note('people.json', 'malformed', pw);
      if (r) { relevant = runCovers(m[1], m[2], r); take(judgeRun(PF, r, one.pub)); }
      const usable = !!r && !newerRun(PF, r);
      /* proposals/ is read once, checked, for the loop and the to-dos alike: { got } or { why } when it can't be read. */
      let plansRead = null;
      /* YF: the one checked read, with what it couldn't read (bad), handed to readDeps so proposals/ is read once. A listing that
         fails is named as every reader names a part of the folder it couldn't read (partWhy, CF). */
      const plansOnce = () => plansRead || (plansRead = (() => { const bad = []; return repo.readPlans(L.fs, bad, null, true).then((got) => ({ got, bad }), (e) => ({ why: partWhy(e && e.message || String(e)), bad })); })());
      /* Loops (3.0): an approval the folder no longer matches holds its gate here as in every window (PF.loop.markStale). */
      /* Spreads (4.0) read a loop's items and their runs as well, so a run with a {for.each} step reads them for both. */
      let loopIn = null;
      /* A run with to-dos (living, or with records of its own or fulfilling a parent's spread) reads every dependency
         through the one shared reader (readDeps); one with spreads reads its loops' items' runs with it. */
      let dep = null;
      if (usable && two) {
        const pre = await plansOnce(), pg = pre.got || null;
        /* A listing that failed is this command's problem whether or not the run is living yet: a request pending on it may be
           there (4.0, ND), so the run is never called complete; named as the ledger and every reader name it. */
        if (pre.why) { const was = relevant; relevant = (p) => was(p) || p === 'proposals' || p === 'proposals/'; }
        const fulfils = !!pg && (pg.todos || []).some((x) => x && x.run && x.run.process === m[1] && x.run.id === m[2] && x.fulfills);
        const ownUnread = !!pg && (pg.todosUnread || []).some((u) => u.run && u.run.process === m[1] && u.run.id === m[2]);
        /* A record that can't say whose it is may be a request pending on this run, living yet or not (4.0, RD): it is read too. */
        const unknownUnread = !!pg && (pg.todosUnread || []).some((u) => !u.run && u.file !== 'people.json');
        if (!pg || r.living || fulfils || ownUnread || unknownUnread || PF.todos.recordsFor(pg.todos || [], r).length) dep = await readDeps(PF, L, r, { people: one.people, plans: pre, unknown: true });
      }
      const looped = usable && two && Object.keys(r.steps || {}).some((id) => r.steps[id] && r.steps[id].loop);
      if (dep && dep.coverage && dep.got) loopIn = { runs: dep.runs, loops: dep.inputs(L.problems()).loops };
      else if (usable && two && (looped || (r.living && PF.run.mapOf(r).phases.some((p) => p.steps.some((x) => x.type === 'for.each'))))) {
        const mp = PF.run.mapOf(r), kids = [];
        mp.phases.forEach((p) => p.steps.forEach((x) => { if (x.type !== 'for.each') return; const pr = String(PF.run.fieldsOf(r, x).process || ''); if (pr && kids.indexOf('runs/' + pr) < 0) kids.push('runs/' + pr, 'publications/' + pr); }));
        const gp = (await plansOnce()).got || null;
        const dk = gp && kids.length ? await repo.loadAll(dependsOn(L.fs, kids), { readOnly: true, deep: true }).catch(() => null) : { runs: [] };
        if (gp && dk) loopIn = { runs: (dk.runs || []).filter((c) => c && !(c.process === r.process && c.id === r.id)), loops: { records: gp.scopes || [], unread: gp.scopesUnread || [], procOf: procOfFrom(dk) } };
      }
      if (looped) {
        if (loopIn) PF.loop.markStale([r].concat(loopIn.runs), { records: loopIn.loops.records, unread: loopIn.loops.unread, procOf: loopIn.loops.procOf });
        else { r._loopStale = Object.create(null); Object.keys(r.steps).forEach((id) => { if (r.steps[id] && r.steps[id].loop && r.steps[id].s === 'done') r._loopStale[id] = ['The loop\'s scope records couldn\'t be read.']; }); }
      }
      /* Living runs (4.0): the run's to-dos and what they hold, read here as in every window (PF.todos.markHolds), for every
         usable run, a run/2 with none landed yet among them; everything they depend on that can't be read is this command's
         problem, named by its file (readDeps). The to-do fields print only for a living run. */
      if (usable && two) {
        const gp = dep ? dep.got : (await plansOnce()).got || null;
        /* Checklist-linked to-dos (4.0 slice 5): what a done on a run's result is checked against, read through the ledger. */
        const evd = dep && gp ? await evidenceRead(PF, L.fs, gp, PF.todos.recordsFor(gp.todos || [], r)) : null;
        /* Noted as slice 5 notes them, every kind at each path (dep.add keeps one problem per path). */
        if (evd) (evd.problems || []).forEach((q) => L.note(q.path, q.kind, q.why));
        const un = gp ? markTodos(PF, [r], gp, one.people, !!(one.peopleWhy || pw), loopIn, dep ? { runs: [r].concat(dep.runs, dep.parentRuns), loops: dep.inputs(L.problems()).loops } : null, evd) : [];
        if (dep && r._todos) (r._todos.missing || []).forEach(dep.add);
        /* A suggestion still to be decided or applied rests on its item's run's facts (4.0 slice 4): any of those that can't be read is named too. */
        if (dep) evidenceUnread(PF, r, r._tdv, un).map(unreadProblem).forEach(dep.add);
        /* The evidence plans of its checklist-linked to-dos: one that can't be read is this command's problem too. */
        const mine = {};
        if (evd) PF.detours.planProblems(r, r._tdv ? r._tdv.todos : [], evd).forEach((q) => { mine[q.path] = true; L.note(q.path, q.kind, q.why); });
        /* A receipt the ended run names that is missing or says something else is this command's problem, by its path (4.0 slice 6):
           the one receipt verdict (receiptProblem), which owns that path. */
        const rp = gp ? receiptProblem(PF, r, gp.todos, un) : null;
        if (rp) { mine[rp.path] = true; owned[rp.path] = rp; }
        if (dep) { noteDeps(L, dep); const was = relevant, evp = evd ? evd.paths : []; relevant = (p) => was(p) || dep.covers(p) || !!mine[p] || evp.some((q) => p === q || String(p).indexOf(q + '/') === 0); }
      }
      /* run and next read only what they depend on (readRunOnly), so every problem met counts. */
      const keep = (list) => list, nameOf = A.names(one.people);
      /* Contract 2 lists a run/3's migration records, current and archived (history-*.jsonl): a failed read is a problem. */
      if (two && usable && r.format === PF.run.FORMAT3) {
        const h = await repo.loadHistory(L.fs, r).catch((e) => { L.note('runs/' + key + '/', 'unreadable', fileWhy(e && e.message || String(e))); return []; });
        take((h.refused || []).map((x) => ({ path: x.path, kind: x.kind === 'newer' ? 'newer' : 'malformed', why: x.why })));
        [...new Set(h.malformed || [])].forEach((p) => L.note(p, 'malformed', 'This file has lines that aren\'t archived records, so some of the run\'s history may be missing.'));
        /* An archived record is read only in its exact frozen shape (kind, av, then a migration record); any other is named. */
        const rmap = PF.run.mapOf(r), MK = ['path', 'at', 'from', 'source', 'verdict', 'result', 'resolved'];
        r._archivedMigrations = [];
        h.filter((x) => x.kind === 'migration').forEach((x) => {
          const m = {}; Object.keys(x).filter((k) => k !== 'kind' && k !== 'av').forEach((k) => { m[k] = x[k]; });
          if (Object.keys(x).slice(0, 2).join() === 'kind,av' && Object.keys(m).join() === MK.join() && PF.run.migrationOk(m, rmap, r)) r._archivedMigrations.push(m);
          else L.note(x._file || 'runs/' + key + '/', 'malformed', 'An archived migration record isn\'t one Flightdeck can read, so some of the run\'s history may be missing.');
        });
      }
      /* Module results (3.0): the linked runs of steps that accept results, read (never written) so contract 2 can say a step
         awaits its recorder's settlement. One that can't be read is just not reported as awaited. */
      const kids = {};
      if (two && usable && r.format === PF.run.FORMAT3) {
        const rmap = PF.run.mapOf(r);
        for (const sid of Object.keys(r.steps || {})) {
          const a = r.steps[sid], x = PF.map.findStep(rmap, sid);
          if (!a || !a.child || !x || !PF.run.acceptsOf(r, x.step)) continue;
          const kk = a.child.process + '/' + a.child.id;
          if (Object.prototype.hasOwnProperty.call(kids, kk)) continue;
          /* The linked run is read like the run itself: its folder and its version are what this output depends on. */
          const was = relevant, mine = covers(['runs/' + kk]);
          relevant = (p) => was(p) || mine(p);
          const c = await repo.readRunOnly(L.fs, a.child.process, a.child.id).catch((e) => { L.note('runs/' + kk + '/run.json', 'unreadable', fileWhy(e && e.message || String(e))); return null; });
          if (c && !c.found) L.note('runs/' + kk + '/run.json', 'nofile', 'The run linked to step "' + sid + '" isn\'t in the team folder (it may still be arriving, or it was deleted), so what it returned can\'t be read.');
          if (!c || !c.found) continue;
          take(c.bad.map((b) => ({ path: b.path, kind: b.kind || 'unreadable', why: fileWhy(b.why) })));
          if (c.nofile) L.note('runs/' + kk + '/run.json', 'nofile', 'The run folder has no run.json.');
          if (c.run && typeof c.run.folder === 'string') { const pub = covers([(c.run.test === true ? 'staged/' : 'publications/') + c.run.process + '/' + c.run.folder]), w2 = relevant; relevant = (p) => w2(p) || pub(p); take(judgeRun(PF, c.run, c.pub)); }
          if (c.run && !c.run._unrunnable) kids[kk] = c.run;
        }
      }
      if (req.cmd === 'run') return done(keep, usable ? (two ? (rr, it, nm) => A.run2(rr, it, nm, { kids }) : A.run)(r, F.list([r], one.fuDecisions), nameOf) : { run: null });
      /* What the run waits on (4.1): next with contract 2 reads this run's reports and the decisions on them, and nothing else
         of reports/ or report-decisions/. Each problem is named on the file it's about; a report that can't be read is never
         a guess at what it says. */
      let reports = null;
      if (req.cmd === 'next' && two && usable) reports = await runReports(PF, L, m[1], m[2], (p) => { const was = relevant; relevant = (q) => was(q) || p(q); }, take);
      return done(keep, usable ? (two ? (rr, nm, pp) => A.next2(rr, nm, pp, { kids, reports }) : A.next)(r, nameOf, req.person || null) : { run: key, person: req.person ? nameOf(req.person) : null, next: null, mine: null });
    }
    /* Each command reads only what its output depends on (needs()), so every problem the ledger holds is one that output
       depends on, and all of them are reported: there's no scope to fall behind what's read. */
    /* EC: runs --process <a parent's process> reads what each living parent's spreads depend on too, whatever the filter
       leaves out: its loops' stories' runs and their versions (found from the parents' own run files before the read). */
    const want = needs(req).concat(two && req.cmd === 'runs' && req.proc ? (await loopKidProcs(PF, repo.readOnly(adapter, 'Reading for other apps'), req.proc)).filter((p) => p !== req.proc).reduce((o, p) => o.concat(['runs/' + p, 'publications/' + p]), []) : []);
    relevant = covers(want);
    const d = await repo.loadAll(dependsOn(L.fs, want), { readOnly: true, explain: true, deep: true, contract2: two });
    if (!two) { d.processes = A.v1Processes(d.processes); d.runs = d.runs.map(A.v1Run).filter(Boolean); }
    take(folderProblems(PF, d));
    /* Every run judged as run judges it, against its own version (runs reads the versions; followups doesn't need them). */
    /* Test runs (2.1, flightdeck-read/2 only): left out of runs unless --tests asks for them (D3), and then judged against their
       stage, read here as the app reads it. */
    const stages = {};
    if (two && req.cmd === 'runs' && req.tests) {
      const want = {};
      d.runs.forEach((r) => { if (PF.run.isTest(r) && PF.publish.STAGE.test(String(r.folder)) && PROC_ID.test(r.process)) want[r.process + '/' + r.folder] = r; });
      for (const k of Object.keys(want).sort()) {
        const r = want[k];
        stages[k] = await repo.readStage(L.fs, r.process, r.folder).catch((e) => ({ ok: false, why: fileWhy(e && e.message || String(e)), folder: r.folder, process: r.process, _readFailed: true }));
      }
    }
    const pubOf = (r) => {
      if (PF.run.isTest(r)) return stages[r.process + '/' + r.folder] || null;
      const proc = d.processes.filter((x) => x.process === r.process)[0], p = proc && proc.pubs.filter((x) => x.folder === r.folder)[0]; return p || missingVersion(PF, r);
    };
    const tested = (r) => !two || !!req.tests || !PF.run.isTest(r);
    d.runs.forEach((r) => { if (req.cmd !== 'runs' || tested(r)) take(judgeRun(PF, r, req.cmd === 'runs' ? pubOf(r) : null)); });
    const nameOf = A.names(d.people), runs = d.runs.filter((r) => !newerRun(PF, r)), all = (list) => list;
    /* Living runs (4.0): what to-dos hold, as in every window. */
    if (two && req.cmd === 'runs') {
      /* Living runs (4.0): evidence judged as run and next judge it (PF.repo.readEvidence, one verdict): every run, version,
         plan and started decision a to-do record rests on, each problem named at its path. */
      /* The one read of proposals/ loadAll made (its problems are already the ledger's), never a second read. */
      /* The loops' inputs (PF.spreads.inputs), and every run read, so a done on evidence whose run isn't here is named (ID). */
      const RL = PF.spreads.inputs({ scopes: d.scopes || [], scopesUnread: d.scopesUnread || [], procOf: procOfFrom(d), processes: d.processes || [], procsRead: () => !(d.failed && 'publications' in d.failed), partsFailed: d.failed || {}, failed: folderProblems(PF, d).concat(L.problems()) }).loops;
      const gp = (d.todos || []).length ? d.proposalsRead || null : null;
      const evd = gp ? await evidenceRead(PF, L.fs, gp, d.todos || []) : { runs: d.runs || runs, plans: d.plans || [], unreadRuns: [], holds: [], problems: [], paths: [] };
      evd.problems.forEach((q) => L.note(q.path, q.kind, q.why));
      const un = markTodos(PF, runs, { todos: d.todos || [], todosUnread: d.todosUnread || [] }, d.people, !!(d.failed && 'people' in d.failed), { runs: [], loops: RL }, { runs: d.runs, loops: RL }, evd);
      /* LC: what the listed runs' to-dos rest on elsewhere (the runs their evidence names, those runs' versions and the plans
         that started them) is this command's problem too, as run and next count it: those paths join what it depends on. */
      const shown = (p) => !req.proc || p === req.proc, mine = {}, evRuns = {}, evPlans = {}, under = (p, q) => p === q || String(p).indexOf(q + '/') === 0;
      (d.todos || []).filter((x) => x && x.run && shown(x.run.process)).forEach((x) => [x.evidence, x.effect && x.effect.evidence, x.application && x.application.effect && x.application.effect.evidence].forEach((e) => {
        if (e && e.run && typeof e.run.process === 'string' && typeof e.run.id === 'string') evRuns[e.run.process + '/' + e.run.id] = e.run.process;
        if (e && typeof e.plan === 'string') evPlans[e.plan] = true;
      }));
      const ofEvidence = (p) => Object.keys(evRuns).some((k) => under(p, 'runs/' + k) || under(p, 'publications/' + evRuns[k]) || under(p, 'staged/' + evRuns[k])) || Object.keys(evPlans).some((id) => String(p).indexOf('proposals/' + id) === 0);
      evd.problems.forEach((q) => { if (ofEvidence(q.path)) mine[q.path] = true; });
      runs.forEach((r) => { if (r && r._tdv) PF.detours.planProblems(r, r._tdv.todos, evd).forEach((q) => { if (shown(r.process)) mine[q.path] = true; L.note(q.path, q.kind, q.why); }); });
      /* PC: anything the ledger notes under that evidence (a notes file that can't be read included) counts, not only ev.problems. */
      const was = relevant; relevant = (p) => was(p) || !!mine[p] || ofEvidence(p);
      /* Slice 6: proposals/ that couldn't be listed is that problem (named by the read): no receipt is judged against nothing
         read. Each run's records that couldn't be read (a copy indexed under a receipt's id included) are named by their own
         paths, as run, next and todo list name them (4.0, ME); a path a receipt's verdict speaks for stays the receipt's. */
      if (!(d.failed && 'proposals' in d.failed)) {
        const rmine = {}, inScope = runs.filter((r) => !req.proc || r.process === req.proc);
        inScope.forEach((r) => { const rp = receiptProblem(PF, r, d.todos, un); if (rp) { rmine[rp.path] = true; owned[rp.path] = rp; } });
        inScope.forEach((r) => un.filter((u) => u.run ? u.run.process === r.process && u.run.id === r.id : true).concat(evidenceUnread(PF, r, r._tdv, un)).forEach((u) => { if (u.file !== 'people.json' && !rmine['proposals/' + u.file]) { rmine['proposals/' + u.file] = true; const q = unreadProblem(u); L.note(q.path, q.kind, q.why); } }));
      }
    }
    const known = (p) => d.processes.some((x) => x.process === p) || d.runs.some((r) => r.process === p) || d.plans.some((x) => x.process === p);
    if (req.proc && !known(req.proc) && !req.stage) return notFound('There\'s no process ' + req.proc + ' in the team folder.');
    if (req.cmd === 'processes') return done(all, A.processes(d.processes), d.readAt);
    if (req.cmd === 'process') {
      const proc = d.processes.filter((x) => x.process === req.proc)[0];
      /* A staged version (2.1, --stage): its checklist as a test run would run it, read by the stage rules. */
      if (req.stage) {
        const st = await repo.readStage(L.fs, req.proc, req.stage).catch((e) => ({ ok: false, why: fileWhy(e && e.message || String(e)), _readFailed: true }));
        if (!st.ok && !st.info) return notFound('There\'s no staged version ' + req.stage + ' of ' + req.proc + ' in the team folder' + (st.why ? ' (' + st.why + ')' : '') + '.');
        if (!st.ok) take([{ path: 'staged/' + req.proc + '/' + req.stage + '/', kind: A.pubProblem(st).kind, why: st.why }]);
        st.stage = true; st.folder = req.stage;
        return done(all, A.process2(proc || { process: req.proc, pubs: [], index: { latest: null, clashes: [] } }, st), d.readAt);
      }
      if (!proc || !proc.pubs.length) return notFound('There\'s no published checklist for ' + req.proc + ' in the team folder.');
      let pub = null;
      const vOf = (p) => (p.info && typeof p.info.version === 'number' ? p.info.version : PF.publish.versionOf(p.folder));
      if (req.folder) pub = proc.pubs.filter((p) => p.folder === req.folder)[0];
      else if (req.version != null) pub = proc.pubs.filter((p) => vOf(p) === +req.version).sort((a, b) => (b.ok ? 1 : 0) - (a.ok ? 1 : 0) || (a.folder < b.folder ? -1 : 1))[0];
      else pub = proc.index.latest || proc.pubs.slice().sort((a, b) => (vOf(b) || 0) - (vOf(a) || 0))[0];
      if (!pub) return notFound('There\'s no version ' + (req.folder || req.version) + ' of ' + req.proc + ' in the team folder.');
      return done(all, (two ? A.process2 : A.process)(proc, pub), d.readAt);
    }
    if (req.cmd === 'runs') {
      const st = req.status || 'all', mine = (p) => !req.proc || p === req.proc;
      const matching = runs.filter((r) => mine(r.process) && (st === 'all' || (st === 'running' && !r.ended) || (st === 'ended' && !!r.ended)));
      const list = matching.filter(tested), leftOut = two ? matching.length - list.length : 0;
      /* YD: what each listed run's spreads depend on and couldn't be read is this list's problem too, named by its path; never
         judged against a proposals/ that couldn't be listed (that is the problem), as slice 6 judges no receipt then. */
      if (two && !(d.failed && 'proposals' in d.failed)) { const had = {}; L.problems().forEach((x) => { had[x.path] = true; }); list.forEach((r) => ((r._todos && r._todos.missing) || []).forEach((x) => { if (x && x.path && !had[x.path]) { had[x.path] = true; L.note(x.path, x.kind || 'unreadable', x.why); } })); }
      /* ZD, AC, BC: each parent a listed run's requests fulfil is expected and judged as that run's own reader judges it
         (parentVerdict: its file, its format, its pinned version and its applied work), the same one way whatever the filter
         (process, status or none), before the problems are collected; its paths count and the listed run's to-dos are held. */
      if (two) {
        const verdicts = {};
        for (const r of list) {
          const pks = {}; PF.todos.recordsFor(d.todos || [], r).forEach((x) => { if (x && x.fulfills && x.fulfills.run && typeof x.fulfills.run.process === 'string' && typeof x.fulfills.run.id === 'string') pks[x.fulfills.run.process + '/' + x.fulfills.run.id] = true; });
          for (const pk of Object.keys(pks).sort()) {
            if (!verdicts[pk]) {
              const v = verdicts[pk] = await parentVerdict(PF, L, pk, d.todos || [], d.people);
              v.problems.forEach((x) => { if (!L.problems().some((y) => y.path === x.path)) L.note(x.path, x.kind, x.why); });
              const named = covers(['runs/' + pk].concat(v.run && typeof v.run.folder === 'string' ? [PF.run.pubDir(v.run).replace(/\/$/, '')] : []).concat(v.problems.map((x) => String(x.path).replace(/\/$/, '')))), was = relevant;
              relevant = (q) => was(q) || named(q);
            }
            const bad = verdicts[pk].problems;
            if (bad.length && r._todos) r._todos.missing = (r._todos.missing || []).concat([{ path: bad[0].path, kind: 'unreadable', why: 'Its parent ' + pk + ' can\'t be read here.' }]);
          }
        }
      }
      const plans = st === 'all' || st === 'planned' ? d.plans.filter((p) => mine(p.process)) : [];
      /* Which version a plan starts on is unknown (null), not missing, when any of its process's versions couldn't be read or
         verified: only problems with the versions themselves count (a run that doesn't match its version is named at the run). */
      const probs = ledger(), unsure = (proc) => probs.some((x) => ['', 'publications', 'publications/'].indexOf(x.path) >= 0 || x.path === 'publications/' + proc || x.path.indexOf('publications/' + proc + '/') === 0);
      return done(all, two ? A.runs2(list, plans, nameOf, d.processes, unsure, leftOut, d) : A.runs(list, plans, nameOf, d.processes, unsure, d), d.readAt);
    }
    /* followups: every run's follow-ups come from its run.json, so any run that couldn't be read may hide some. */
    const items = F.list(runs.filter((r) => !req.proc || r.process === req.proc), d.fuDecisions).filter((x) => req.status !== 'open' || F.isOpen(x));
    return done(all, (two ? A.followUps2 : A.followUps)(items, nameOf), d.readAt);
  } catch (e) {
    return err(EXIT.error, 'failed', 'The team folder couldn\'t be read: ' + (e && e.message || String(e)));
  }
}

/* The command line around readData: flags, the folder, the engine, and JSON out. Usage problems before any reading exit 1. */
async function readMain(argv) {
  const VAL = ['--process', '--status', '--person', '--version', '--folder', '--contract', '--stage'], val = {};
  const usage = (why) => ({ out: JSON.stringify(failureJson(null, 'usage', why), null, 2), code: EXIT.error });
  const args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VAL.indexOf(argv[i - 1]) >= 0));
  const cmd = args[0], asJson = argv.includes('--json');
  for (const f of VAL) {
    const i = argv.indexOf(f);
    if (i < 0) continue;
    if (!argv[i + 1] || argv[i + 1].startsWith('--')) { if (asJson) return usage('say what goes after ' + f + '.'); fail('say what goes after ' + f); }
    val[f] = argv[i + 1];
  }
  if (!asJson) fail(cmd + ' prints JSON for other apps. Add --json, for example: flightdeck ' + cmd + ' <team folder> --json');
  const req = { cmd, proc: val['--process'] || null, status: val['--status'] || null, person: val['--person'] || null, version: val['--version'] || null, folder: val['--folder'] || null, contract: val['--contract'] || null, stage: val['--stage'] || null, tests: argv.includes('--tests') };
  if (cmd === 'process') { req.proc = args[2]; if (!req.proc || !PROC_ID.test(req.proc)) return usage('say which process, for example: flightdeck process <team folder> release --json'); }
  if (cmd === 'run' || cmd === 'next') { req.key = args[2]; if (!req.key || !RUN_KEY.test(req.key)) return usage('say which run as <process>/<run id>, for example: flightdeck ' + cmd + ' <team folder> release/k3m9p2q8 --json'); }
  if (req.proc && !PROC_ID.test(req.proc)) return usage('a process ID is lowercase letters, numbers and dashes.');
  if (req.version != null && !/^\d{1,6}$/.test(req.version)) return usage('--version is a version number, like 3.');
  if (req.folder != null && !/^v\d+-[a-z0-9]+$/.test(req.folder)) return usage('--folder is a version folder, like v3-k3m9p2q8.');
  if (req.contract != null && !/^\d{1,4}$/.test(req.contract)) return usage('--contract is a contract number, like 1.');
  /* Test runs and stages (2.1) are flightdeck-read/2 only: contract 1 names a test run as newer, as 1.x did. */
  if (req.tests && (cmd !== 'runs' || +req.contract !== 2)) return usage('--tests works with runs and --contract 2.');
  if (req.stage != null && (cmd !== 'process' || +req.contract !== 2)) return usage('--stage works with process and --contract 2.');
  if (req.stage != null && !/^stage-[a-z0-9]{8}$/.test(req.stage)) return usage('--stage is a staged version\'s folder, like stage-k3m9p2q8.');
  if (req.stage != null && (req.version != null || req.folder != null)) return usage('--stage shows a staged version; leave out --version and --folder.');
  const statuses = cmd === 'runs' ? ['running', 'planned', 'ended', 'all'] : cmd === 'followups' ? ['open', 'all'] : null;
  if (req.status != null && (!statuses || statuses.indexOf(req.status) < 0)) return usage(statuses ? '--status is one of: ' + statuses.join(', ') + '.' : '--status works with runs and followups.');
  let eng, dir;
  try { eng = loadEngine(); dir = folderArg(args[1], cmd); }
  catch (e) { return { out: JSON.stringify(failureJson(eng, 'failed', e.message), null, 2), code: EXIT.error }; }
  try {
    const r = await readData(eng, readAdapter(dir, { maxBytes: READ_MAX }), req);
    return { out: JSON.stringify(r.json, null, 2), code: r.code };
  } catch (e) {
    return { out: JSON.stringify(failureJson(eng, 'failed', 'The team folder couldn\'t be read: ' + (e && e.message || String(e))), null, 2), code: EXIT.error };
  }
}
function failureJson(eng, kind, why) { return eng ? eng.PF.appjson.failure(eng.version, kind, why, []) : { contract: 'flightdeck-read/1', app: versionOf(app()) || '', error: { kind, why }, problems: [] }; }

/* ---------- Asking for a run: flightdeck plan request (docs/apps.md, docs/design.md section 26) ----------
   An app asks for a run by writing a planned run to proposals/, which a person reviews and starts in the app. It never starts
   a run and never writes run.json. The file's name comes from the tool and the key (PF.requests.idFor), and any request
   already under that name (or a OneDrive copy of it) is read and compared before anything is resolved, so a retry writes
   nothing. It reads the way the --json commands read (a problem ledger over a read-only view, READ's envelope and exit codes)
   and writes one file, once, in proposals/ only. */

/* Write proposals/<name> once, never replacing anything and never through a link: the text goes to a temporary file beside it
   (created exclusively), flushed, then hard-linked to the final name, which fails if the name is taken, so the final name only
   ever holds the whole text. A disk without hard links gets the final name created exclusively instead. The result is read
   back byte for byte. Resolves to 'written', or 'exists' when the name was taken first (by another request on this computer,
   or one OneDrive delivered). hooks.beforeLink: tests only, to land another write in the gap. Exclusive creation prevents
   replacing a file here; it can't stop two computers that aren't syncing from both writing (OneDrive then keeps both). */
function writeRequest(dir, name, text, hooks) {
  if (!/^req-[a-z0-9-]{1,60}\.json$/.test(name)) fail('refusing an unexpected request name: ' + name);
  return writeOnce(dir, ['proposals'], name, text, hooks);
}
/* What is under proposals/<name> when writeOnce found it taken: read back through the folder's own read adapter, so never
   through a link (or a folder swapped for one) and never past cap bytes, before parse(value, bytes) is asked what it is. Gives
   { record } or { problem: { path, kind, why } } (a link, too big, gone, not JSON, or refused by parse: { why, kind }), the path for the problem
   ledger: the caller then says nothing is known about it (exit 4), never already. Every collision retry reads this way. */
async function takenAt(PF, dir, name, cap, parse) {
  const ra = readAdapter(dir, { maxBytes: cap }), p = 'proposals/' + name;
  let f = null;
  try { f = await ra.read(p, { maxBytes: cap }); } catch (e) {
    const q = adapterProblems(ra).filter((x) => x.path === p)[0];
    return { problem: q || { path: p, kind: 'unreadable', why: 'It couldn\'t be read back (' + (e && e.message || String(e)) + '), so whether it is this one isn\'t known.' } };
  }
  if (!f) return { problem: { path: p, kind: 'vanished', why: 'It was there when this was written and gone when it was read back. Try again.' } };
  /* Text that isn't JSON, or that its reader refuses, is a problem with the reader's own reason, never "nothing there". */
  let o, v;
  if (PF.util.jsonTooDeep(f.text)) return { problem: { path: p, kind: 'malformed', why: 'It ' + PF.util.DEEP_WHY + ', so whether it is this one isn\'t known.' } };
  try { o = JSON.parse(f.text); } catch (e) { return { problem: { path: p, kind: 'malformed', why: 'It isn\'t complete JSON (it may still be arriving), so whether it is this one isn\'t known.' } }; }
  try { v = parse(o, Buffer.byteLength(f.text, 'utf8')); } catch (e) { return { problem: { path: p, kind: 'malformed', why: 'It couldn\'t be checked (' + (e && e.message || String(e)) + '), so whether it is this one isn\'t known.' } }; }
  if (v && v.why) return { problem: { path: p, kind: v.kind === 'newer' ? 'newer' : 'malformed', why: 'It ' + v.why + ', so whether it is this one isn\'t known.' } };
  return { record: v ? v.record : null };
}
/* takenAt for a to-do or fact record: through PF.todos.cleanFile, the one reader for them, at its own size limit. */
function takenRecord(PF, dir, name) { return takenAt(PF, dir, name, PF.todos.LIMITS.bytes, (o, n) => { const v = PF.todos.cleanFile(o, name, n); return v.ok ? { record: v.record } : { why: v.why || 'isn\'t a record this copy reads', kind: v.kind }; }); }
/* The same, for any one folder of the team folder (parts): a report in reports/<process>/ too. */
function writeOnce(dir, parts, name, text, hooks) {
  const rel = parts.join('/') + '/';
  const home = folders(dir, parts, true), target = path.join(home, name), data = Buffer.from(text, 'utf8');
  const tmp = path.join(home, '.' + name + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp');
  const put = (fd) => { for (let off = 0; off < data.length;) { const n = fs.writeSync(fd, data, off, data.length - off); if (!(n > 0)) throw new Error('the disk accepted no more bytes'); off += n; } fs.fsyncSync(fd); };
  const EXCL = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0);
  let fd = null, mine = null;
  try {
    fd = fs.openSync(tmp, EXCL);
    mine = fs.fstatSync(fd);
    put(fd);
    fs.closeSync(fd); fd = null;
    folders(dir, parts, false);
    const now = lstatOrNull(tmp);
    if (!now || now.isSymbolicLink() || now.ino !== mine.ino || now.dev !== mine.dev) fail('refusing to write through a link: ' + home);
    if (hooks && hooks.beforeLink) hooks.beforeLink();
    try { fs.linkSync(tmp, target); }
    catch (e) {
      if (e.code === 'EEXIST') return 'exists';
      if (['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].indexOf(e.code) < 0) throw e;
      /* The temporary file already holds the whole text. The final name is created exclusively and filled; if that fails
         part way (a full disk), the file this process created is removed, checked to be the very file it opened. */
      let f2, made = null;
      try { f2 = fs.openSync(target, EXCL); } catch (e2) { if (e2.code === 'EEXIST' || e2.code === 'ELOOP') return 'exists'; throw e2; }
      try { made = fs.fstatSync(f2); put(f2); }
      catch (e3) {
        try { const left = lstatOrNull(target); if (made && left && !left.isSymbolicLink() && left.ino === made.ino && left.dev === made.dev) fs.unlinkSync(target); } catch (e4) { /* the error below says what happened */ }
        throw e3;
      } finally { fs.closeSync(f2); }
    }
    folders(dir, parts, false);
    const st = lstatOrNull(target);
    if (!st || st.isSymbolicLink() || !st.isFile()) fail('refusing to write through a link: ' + target);
    if (!fs.readFileSync(target).equals(data)) fail(rel + name + ' didn\'t read back the same after it was written. Check the team folder before trying again.');
    return 'written';
  } catch (e) {
    if (e instanceof Refused) throw e;
    fail('couldn\'t write ' + rel + name + ': ' + e.message);
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* already failing */ }
    /* The temporary file goes, if it's still the one this process made (the final name, once linked, keeps the bytes). */
    if (mine) { try { const left = lstatOrNull(tmp); if (left && !left.isSymbolicLink() && left.ino === mine.ino && left.dev === mine.dev) fs.unlinkSync(tmp); } catch (e) { /* the result says what happened */ } }
  }
}

/* eng: { PF, version }. adapter: the team folder (list, read, stat, blob), only ever read through PF.repo.readOnly inside a
   problem ledger, as the --json commands read it. req: { key, text (the request's JSON), dryRun, now }. write(name, text):
   writes proposals/<name> once (writeRequest), resolving 'written' or 'exists'; without it nothing is ever written. Resolves
   Nothing here ever removes a file. Resolves to { code, json }: READ's envelope (exit 0, or 4 when something it depends on couldn't be read, and then nothing is
   written) with data { request }, or an error object (exit 1: usage, invalid, key-taken, failed; exit 5: not-found). */
const PARTIAL_WHY = 'This file isn\'t complete JSON: it may still be arriving, or another request may still be writing it, so Flightdeck can\'t tell whether it\'s this request and never removes it. Nothing was written. Try again in a minute; if it stays this way, delete <file> only if no other request is still being written (docs/recovery.md, A request file is incomplete).';
async function requestData(eng, adapter, req, write) {
  const PF = eng.PF, A = PF.appjson, RQ = PF.requests, repo = PF.repo, app = eng.version || '';
  const L = repo.ledger(repo.readOnly(adapter, 'Checking a request'));
  const take = (list) => list.forEach((p) => L.note(p.path, p.kind, p.why));
  /* What the outcome depends on, which grows as it's read: this request's files in proposals/, then the process's versions
     and people.json. A problem anywhere else (another plan, another process) is never this request's problem. */
  const scope = [];
  let id = '';
  const relevant = (p) => p === '' || p === 'proposals' || p === 'proposals/' || (!!id && p.indexOf('proposals/' + id) === 0) ||
    scope.some((x) => p === x || p === x + '/' || p.indexOf(x + '/') === 0 || x.indexOf(p.replace(/\/$/, '') + '/') === 0);
  const ledger = () => { take(adapterProblems(adapter)); return L.problems().filter((p) => relevant(p.path)); };
  const err = (code, kind, why) => ({ code, json: A.failure(app, kind, why, ledger()) });
  const done = (file, status, plan, leftEmpty, runKey) => {
    /* Held always names what couldn't be read; one it can't name is a failure, never a silent success. */
    if (status === 'held' && !ledger().length) return err(EXIT.error, 'failed', 'Part of the team folder couldn\'t be read, so nothing was written. Try again.');
    const e = A.envelope(app, new Date().toISOString(), ledger(), A.request(id, file, status, plan, leftEmpty, runKey)); return { code: e.complete ? 0 : EXIT.partial, json: e }; };
  try {
    if (typeof req.key !== 'string' || !RQ.KEY.test(req.key)) return err(EXIT.error, 'usage', 'say which key with --key: lowercase letters, numbers, dots, dashes or underscores, at most 64 characters, like 2026-11.');
    if (Buffer.byteLength(String(req.text), 'utf8') > RQ.LIMITS.bytes) return err(EXIT.error, 'invalid', 'A request is at most 16 KB; this one is more.');
    let value;
    try { value = JSON.parse(String(req.text).replace(/^﻿/, '')); } catch (e) { return err(EXIT.error, 'invalid', 'The request isn\'t complete JSON: ' + e.message); }
    const c = RQ.clean(value, req.key);
    if (c.errors.length) {
      /* Every reason at once: when its process can be read, the checklist's own (details, roles, version) too. */
      let more = [];
      if (c.intent && c.intent.process) {
        const d = await repo.loadAll(dependsOn(repo.readOnly(adapter, 'Checking a request'), ['publications/' + c.intent.process]), { readOnly: true, explain: true, deep: true }).catch(() => null);
        const ck = d ? RQ.check(c.intent, d.processes.filter((x) => x.process === c.intent.process)[0]) : null;
        more = ck && ck.errors ? ck.errors : [];
      }
      return err(EXIT.error, 'invalid', c.errors.concat(more).join(' '));
    }
    const intent = c.intent, proc = intent.process;
    id = RQ.idFor(intent.producer.name, req.key);
    const file = 'proposals/' + id + '.json';

    /* 1. Any request already under this name, or a OneDrive copy of it, before anything is resolved. */
    const found = async () => {
      /* The request's own files (its name, OneDrive copies of it, and decisions on it), read with exactly the code READ
         uses (repo.readPlans), so a file READ calls malformed is malformed here too, and named. */
      const mine = (n) => RQ.isCopyName(n, id) || (n.indexOf(id + '.status-') === 0 && /\.json$/.test(n));
      const bad = [];
      let got;
      try { got = await repo.readPlans(L.fs, bad, mine); } catch (e) { return null; }
      bad.forEach((b) => L.note(b.path, b.kind || 'malformed', b.kind === 'malformed' && /complete JSON/.test(b.why) && RQ.isCopyName(b.path.slice('proposals/'.length), id) ? PARTIAL_WHY.replace('<file>', b.path) : fileWhy(b.why)));
      const copies = [], own = (p) => (p._file === id + '.json' ? 0 : 1);
      got.plans.filter((p) => RQ.isCopyName(p._file, id)).forEach((p) => {
        /* A file that looks like a copy of this name but holds another plan isn't this request, unless it has this very name. */
        if (p.id === id) copies.push(p);
        else if (own(p) === 0) L.note('proposals/' + p._file, 'malformed', 'This file has this request\'s name but holds another plan (' + String(p.id).slice(0, 120) + '). Nothing was written.');
      });
      copies.sort((a, b) => own(a) - own(b) || (a._file < b._file ? -1 : 1));
      return { copies, statuses: got.statuses.filter((x) => x.proposal === id) };
    };
    /* The roles of a plan whose person isn't active in people.json, which a retry reports again. */
    const peopleNow = async () => {
      if (scope.indexOf('people.json') < 0) scope.push('people.json');
      const d = await repo.loadAll(dependsOn(L.fs, ['people.json']), { readOnly: true, explain: true, deep: true });
      take(folderProblems(PF, d));
      return d.people;
    };
    const compare = async (there) => {
      const diffs = there.copies.map((x) => ({ name: x._file, d: RQ.differs(intent, x) })).filter((x) => x.d.length);
      if (diffs.length) return err(EXIT.error, 'key-taken', 'A request with that key is already in the folder with other details: ' + diffs.map((x) => 'proposals/' + x.name + ' (' + x.d.join(', ') + ')').join('; ') + '. Use another key for another request. Nothing was written.');
      const shown = repo.groupPlans(there.copies.map((x) => Object.assign({}, x)), there.statuses), st = shown.length === 1 ? shown[0]._status : null;
      const first = there.copies[0], left = RQ.leftEmpty(first.roles, await peopleNow());
      return done('proposals/' + first._file, 'already', first, left, st && st.status === 'accepted' && typeof st.run === 'string' ? proc + '/' + st.run : null);
    };
    const there = await found();
    /* A file under the request's name (or a copy's) that couldn't be read or isn't in the format: whether this request is
       there, and what it says, isn't known. A bad decision only leaves which run it started unknown. */
    const nameProblem = () => ledger().some((p) => p.path.indexOf('proposals/' + id) === 0 && p.path.indexOf('proposals/' + id + '.status-') !== 0);
    if (!there || nameProblem()) return done(file, 'held', null, [], null);
    if (there.copies.length) return compare(there);
    /* No request there, but something under its name or a decision on it couldn't be read or isn't in the format (or a link
       has its name): whether it's there isn't known, so nothing is written. */
    if (ledger().length) return done(file, 'held', null, [], null);

    /* 2. Nothing there: resolve what it asks for against the process's versions, check it, then write. */
    scope.push('publications/' + proc, 'people.json');
    const d = await repo.loadAll(dependsOn(L.fs, ['publications/' + proc, 'people.json']), { readOnly: true, explain: true, deep: true });
    take(folderProblems(PF, d));
    if (ledger().length) return done(file, 'held', null, [], null);
    const ck = RQ.check(intent, d.processes.filter((x) => x.process === proc)[0]);
    if (ck.notFound) return err(EXIT.notFound, 'not-found', ck.notFound);
    if (ck.errors) return err(EXIT.error, 'invalid', ck.errors.join(' '));
    const plan = RQ.build(intent, ck.pub, req.now || new Date().toISOString()), left = RQ.leftEmpty(plan.roles, d.people);
    if (req.dryRun || !write) return done(file, 'would-request', plan, left, null);
    let res;
    try { res = await write(id + '.json', RQ.text(plan)); } catch (e) { return err(EXIT.error, 'failed', e && e.message || String(e)); }
    if (res === 'written') return done(file, 'requested', plan, left, null);
    /* The name was taken between the check and the write: what's there now decides, exactly as on a retry. */
    const again = await found();
    if (!again || nameProblem() || !again.copies.length) return done(file, 'held', null, [], null);
    return compare(again);
  } catch (e) {
    return err(EXIT.error, 'failed', 'The team folder couldn\'t be read: ' + (e && e.message || String(e)));
  }
}

/* The request's bytes: from a file, or standard input with "-". At most limit bytes are taken in; more is refused (tooBig). */
function readRequestInput(arg, limit) {
  if (arg === '-') {
    return new Promise((res, rej) => {
      const chunks = [];
      let n = 0, over = false;
      process.stdin.on('data', (c) => { if (over) return; n += c.length; if (n > limit) { over = true; process.stdin.pause(); process.stdin.destroy(); return res({ tooBig: true }); } chunks.push(c); });
      process.stdin.on('end', () => { if (!over) res({ buf: Buffer.concat(chunks) }); });
      process.stdin.on('error', (e) => { if (!over) rej(e); });
    });
  }
  return new Promise((res) => {
    const fd = fs.openSync(expand(arg), 'r');
    try {
      const st = fs.fstatSync(fd);
      if (st.isFile() && st.size > limit) return res({ tooBig: true });
      const buf = Buffer.alloc(limit + 1);
      let got = 0;
      for (;;) { const k = fs.readSync(fd, buf, got, buf.length - got, null); if (!k) break; got += k; if (got > limit) return res({ tooBig: true }); }
      res({ buf: buf.subarray(0, got) });
    } finally { fs.closeSync(fd); }
  });
}
/* The words for plan request without --json. */
function requestWords(json) {
  if (json.error) return 'flightdeck: ' + json.error.why + json.problems.map((x) => '\n  ' + x.path + ': ' + x.why).join('');
  const r = json.data.request, p = r.plan, lines = [];
  const what = p ? '"' + p.title + '" (' + p.process + ' v' + p.version + ')' : '';
  if (r.status === 'requested') lines.push('Requested ' + what + ' in ' + r.file + '. A person starts it in Flightdeck; nothing starts by itself.');
  if (r.status === 'would-request') lines.push('Would request ' + what + ' in ' + r.file + '. Nothing was written (--dry-run).');
  if (r.status === 'already') lines.push('Already requested: ' + what + ' in ' + r.file + ', requested ' + p.created + '. Nothing was written.' + (r.run ? ' It was started as ' + r.run + '.' : ''));
  if (r.status === 'held') lines.push('Nothing was written, because part of what this request depends on couldn\'t be read. Try again once it can be read:');
  if (r.leftEmpty.length) lines.push('Left for the person who starts it (not active in people.json): ' + r.leftEmpty.join(', ') + '.');
  json.problems.forEach((x) => lines.push('  ' + x.path + ': ' + x.why));
  return lines.join('\n');
}
async function requestMain(argv) {
  const asJson = argv.includes('--json'), dryRun = argv.includes('--dry-run');
  const ki = argv.indexOf('--key'), key = ki >= 0 ? argv[ki + 1] : null;
  const args = argv.filter((a, i) => (!a.startsWith('--') || a === '-') && !(i > 0 && argv[i - 1] === '--key'));
  let eng = null;
  const out = (json, code) => ({ out: asJson ? JSON.stringify(json, null, 2) : requestWords(json), code });
  const usage = (why) => out(failureJson(eng, 'usage', why), EXIT.error);
  try { eng = loadEngine(); } catch (e) { return out(failureJson(null, 'failed', e.message), EXIT.error); }
  const RQ = eng.PF.requests;
  if (args[1] !== 'request') return usage('say what to do: flightdeck plan request <team folder> <request.json | -> --key <key>');
  if (!args[2] || !args[3] || args[4]) return usage('say the team folder and the request file, or - for standard input: flightdeck plan request <team folder> <request.json | -> --key <key>');
  if (ki < 0 || !key || key.startsWith('--')) return usage('say which key with --key, for example --key 2026-11. The same key always means the same request.');
  if (!RQ.KEY.test(key)) return usage('the key is lowercase letters, numbers, dots, dashes or underscores, at most 64 characters, starting with a letter or number, like 2026-11.');
  const unknown = argv.filter((a) => a.startsWith('--') && ['--json', '--dry-run', '--key'].indexOf(a) < 0);
  if (unknown.length) return usage('plan request doesn\'t take ' + unknown.join(', ') + '.');
  let dir;
  try { dir = folderArg(args[2], 'plan request'); } catch (e) { return out(failureJson(eng, 'failed', e.message), EXIT.error); }
  let input;
  try { input = await readRequestInput(args[3], RQ.LIMITS.bytes); } catch (e) { return usage('couldn\'t read the request ' + (args[3] === '-' ? 'from standard input' : args[3]) + ': ' + e.message); }
  if (input.tooBig) return out(failureJson(eng, 'invalid', 'A request is at most 16 KB; this one is more.'), EXIT.error);
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(input.buf); } catch (e) { return out(failureJson(eng, 'invalid', 'The request isn\'t UTF-8 text.'), EXIT.error); }
  const r = await requestData(eng, readAdapter(dir, { maxBytes: READ_MAX }), { key, text, dryRun }, (name, t) => writeRequest(dir, name, t));
  return out(r.json, r.code);
}

/* ---------- Reports from other apps: flightdeck report targets | check | write (docs/apps.md, contract flightdeck-read/2)
   A tool that did a step's work writes a report: a claim a person accepts or declines in Flightdeck. These commands never
   write run.json and never decide; write puts one new file in reports/<process>/, once, and reads it back. They read the
   way the --json commands read (a problem ledger over a read-only view) and print READ's envelope under flightdeck-read/2. */
function randomReportId() { const a = 'abcdefghijklmnopqrstuvwxyz0123456789', b = crypto.randomBytes(12); let o = ''; for (let i = 0; i < 12; i++) o += a[b[i] % 36]; return o; }
/* req: { cmd: 'check' | 'write' | 'targets', buf (the report's bytes), folder (false: check alone, no team folder), dryRun,
   strict, unmatchedOk, now, proc, key }. adapter: the team folder, or null for check alone. write(parts, name, text): writes
   reports/<process>/<name> once (writeOnce), resolving 'written' or 'exists'. Resolves to { code, json }. */
async function reportData(eng, adapter, req, write) {
  const PF = eng.PF, A = PF.appjson, X = PF.reports, repo = PF.repo, app = eng.version || '', C2 = A.CONTRACT2;
  const L = adapter ? repo.ledger(repo.readOnly(adapter, 'Checking a report')) : null;
  const take = (list) => list.forEach((p) => L.note(p.path, p.kind, p.why));
  let relevant = () => true;
  const ledger = () => { if (!L) return []; take(adapterProblems(adapter)); return L.problems().filter((p) => relevant(p.path)); };
  const err = (code, kind, why) => ({ code, json: A.failure(app, kind, why, ledger(), C2) });
  const done = (data) => { const e = A.envelope(app, new Date().toISOString(), ledger(), data, C2); return { code: e.complete ? 0 : EXIT.partial, json: e }; };
  try {
    if (req.cmd === 'targets') {
      const scope = ['runs' + (req.proc ? '/' + req.proc : ''), 'publications' + (req.proc ? '/' + req.proc : ''), 'people.json'];
      relevant = covers(scope);
      const d = await repo.loadAll(dependsOn(L.fs, scope), { readOnly: true, explain: true, deep: true });
      take(folderProblems(PF, d));
      const pubOf = (r) => { const proc = d.processes.filter((x) => x.process === r.process)[0], p = proc && proc.pubs.filter((x) => x.folder === r.folder)[0]; return p || missingVersion(PF, r); };
      /* A test run (2.1) is never a target: reports go to real runs. */
      const real = d.runs.filter((r) => !PF.run.isTest(r));
      real.forEach((r) => take(judgeRun(PF, r, pubOf(r))));
      let runs = real.filter((r) => !r._unrunnable && !r.ended && r.state === 'running' && (!req.proc || r.process === req.proc));
      if (req.key) {
        runs = runs.filter((r) => r.process + '/' + r.id === req.key);
        if (!runs.length) return err(EXIT.notFound, 'not-found', 'There\'s no running run ' + req.key + ' in the team folder.');
      }
      return done(A.targets(runs, A.names(d.people)));
    }
    if (req.buf.length > X.LIMITS.bytes) return err(EXIT.error, 'invalid', 'A report is at most 64 KB; this one is more.');
    const snap = X.snapshot(new Uint8Array(req.buf));
    if (snap.text === null) return err(EXIT.error, 'invalid', 'The report isn\'t UTF-8 text.');
    if (X.holdsKey(snap.text)) return err(EXIT.error, 'invalid', 'The report holds a private key. A report never needs one; nothing was written.');
    let o;
    try { o = JSON.parse(snap.text); } catch (e) { return err(EXIT.error, 'invalid', 'The report isn\'t complete JSON: ' + e.message); }
    /* id and created are filled when they're left out (check says so; write writes them). */
    let text = snap.text, filled = [];
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      if (!Object.prototype.hasOwnProperty.call(o, 'id')) { o.id = randomReportId(); filled.push('id'); }
      if (!Object.prototype.hasOwnProperty.call(o, 'created')) { o.created = req.now || new Date().toISOString(); filled.push('created'); }
      if (filled.length) text = X.text(o);
    }
    const pre = req.cmd === 'check' && filled.length ? ['No ' + filled.map((k) => '"' + k + '"').join(' or ') + ': report write fills ' + (filled.length === 1 ? 'it' : 'them') + ' in, so the file name and SHA-256 here are examples.'] : [];
    const withPre = (t) => (t ? Object.assign({}, t, { warnings: pre.concat(t.warnings) }) : { applies: null, warnings: pre });
    const rm = o && typeof o.run === 'string' ? /^([a-z0-9][a-z0-9-]{0,59})\/([a-z0-9-]{1,40})$/.exec(o.run) : null;
    const prod = o && o.producer && typeof o.producer === 'object' ? o.producer.name : null;
    const name = rm && typeof o.step === 'string' && typeof prod === 'string' && typeof o.id === 'string' ? X.fileName({ run: rm[2], step: o.step, producer: prod, id: o.id }) : null;
    const c = X.clean(text, rm ? rm[1] : null, name && X.parseName(name) ? name : null);
    if (!c.ok) return err(EXIT.error, 'invalid', (c.kind === 'newer' ? 'This report ' + c.why : 'This isn\'t a report Flightdeck can use: ' + c.errors.join('; ') + '.') + (req.cmd === 'write' ? ' Nothing was written.' : ''));
    const rep = c.report, file = X.DIR + '/' + rep.process + '/' + X.fileName({ run: rep.run, step: rep.step, producer: rep.producer.name, id: rep.id });
    /* The hash is always of the bytes written (a byte-order mark in the input isn't), so it's the one the app logs. */
    const bytes = Buffer.from(text, 'utf8'), sha = PF.sha256.hex(new Uint8Array(bytes));
    if (bytes.length > X.LIMITS.bytes) return err(EXIT.error, 'invalid', 'With id and created filled in, the report is more than 64 KB, so it couldn\'t be read. Nothing was written.');
    if (!adapter) return done(A.reportOut(file, sha, 'valid', rep, withPre(null)));

    /* Against the folder: the run, read alone (its folder, its version, people.json), as run --json reads it. */
    relevant = runCovers(rep.process, rep.run, null);
    const one = await repo.readRunOnly(L.fs, rep.process, rep.run);
    let t = null;
    if (!one.found) {
      /* Not listed isn't proof it's absent: with a problem met on the way (a link, a folder that can't be read), --unmatched-ok
         holds and nothing is written. */
      if (req.cmd === 'write' && req.unmatchedOk && ledger().length) return done(A.reportOut(file, null, 'held', rep, { applies: 'unknown', warnings: [] }));
      if (!(req.cmd === 'write' && req.unmatchedOk)) return err(EXIT.notFound, 'not-found', 'There\'s no run ' + rep.process + '/' + rep.run + ' in the team folder.' + (req.cmd === 'write' ? ' Nothing was written. If it hasn\'t synced here yet, add --unmatched-ok.' : ''));
      t = { errors: [], warnings: ['Run ' + rep.process + '/' + rep.run + ' isn\'t in the team folder yet; nobody can accept this report until it is.'], applies: 'unknown' };
    } else {
      const r = one.run;
      if (one.nofile) L.note('runs/' + rep.process + '/' + rep.run + '/run.json', 'nofile', 'The run folder has no run.json.');
      take(one.bad.map((b) => ({ path: b.path, kind: b.kind || 'unreadable', why: fileWhy(b.why) })));
      if (r) { relevant = runCovers(rep.process, rep.run, r); take(judgeRun(PF, r, one.pub)); }
      if (!r || r._unrunnable || ledger().length) {
        if (!ledger().length) L.note('runs/' + rep.process + '/' + rep.run + '/run.json', 'unreadable', 'This run can\'t be read here' + (r && r._unrunnable ? ': ' + r._unrunnable : '.'));
        return done(A.reportOut(file, null, 'held', rep, { applies: 'unknown', warnings: [] }));
      }
      t = X.target(rep, r, PF.run.mapOf(r));
      if (t.errors.length) return err(EXIT.error, 'invalid', t.errors.join(' ') + (req.cmd === 'write' ? ' Nothing was written.' : ''));
    }
    if (req.strict && t.warnings.length) return err(EXIT.error, 'invalid', 'With --strict, warnings refuse the report: ' + t.warnings.join(' ') + ' Nothing was written.');
    if (req.cmd === 'check') return done(A.reportOut(file, sha, 'valid', rep, withPre(t)));

    /* write: a report is written once. The same bytes already there are this report (a retry); anything else under its name
       is another report, and nothing is written. */
    relevant = (p) => runCovers(rep.process, rep.run, one.run)(p) || p === X.DIR || p === X.DIR + '/' + rep.process || p === file;
    const there = async () => {
      let f;
      try { f = await L.fs.blob(file, { maxBytes: X.LIMITS.bytes }); } catch (e) { L.note(file, e && e.skipped ? 'skipped' : 'unreadable', fileWhy(e && e.message)); return 'held'; }
      if (!f) return null;
      const got = Buffer.from(await f.arrayBuffer());
      return got.equals(bytes) ? 'same' : 'other';
    };
    const before = await there();
    if (before === 'held') return done(A.reportOut(file, null, 'held', rep, t));
    if (before === 'same') return done(A.reportOut(file, sha, 'already', rep, t));
    if (before === 'other') return err(EXIT.error, 'id-taken', file + ' is already in the team folder with other contents. Reports are written once: give this one another id. Nothing was written.');
    if (req.dryRun || !write) return done(A.reportOut(file, sha, 'would-write', rep, t));
    let res;
    try { res = await write([X.DIR, rep.process], file.split('/').pop(), text); } catch (e) { return err(EXIT.error, 'failed', e && e.message || String(e)); }
    if (res === 'written') return done(A.reportOut(file, sha, 'written', rep, t));
    const after = await there();
    if (after === 'same') return done(A.reportOut(file, sha, 'already', rep, t));
    if (after === 'held') return done(A.reportOut(file, null, 'held', rep, t));
    return err(EXIT.error, 'id-taken', file + ' was written by someone else first, with other contents. Give this report another id. Nothing was written.');
  } catch (e) {
    return err(EXIT.error, 'failed', 'The team folder couldn\'t be read: ' + (e && e.message || String(e)));
  }
}
/* The words for report check, write and targets without --json. */
function reportWords(json) {
  if (json.error) return 'flightdeck: ' + json.error.why + json.problems.map((x) => '\n  ' + x.path + ': ' + x.why).join('');
  const lines = [];
  if (json.data.runs) {
    if (!json.data.runs.length) lines.push('No running runs.');
    json.data.runs.forEach((r) => { lines.push(r.key + '  ' + r.title + ' (' + r.folder + ')'); r.steps.forEach((st) => lines.push('  ' + st.id + '  ' + st.text + (st.evidence.length ? '  evidence: ' + st.evidence.map((e) => e.name + (e.required ? '*' : '')).join(', ') : '') + (st.accepts ? '' : '  (' + st.why + ')'))); });
  } else {
    const r = json.data.report, say = { valid: 'Valid', written: 'Wrote', already: 'Already in the folder, nothing written:', 'would-write': 'Would write (--dry-run), nothing written:', held: 'Nothing was written, because part of what this report depends on couldn\'t be read:' };
    lines.push(say[r.status] + ' ' + r.file + (r.sha256 ? ' (sha256 ' + r.sha256 + ')' : ''));
    if (r.applies) lines.push('Applies to the run now: ' + r.applies + '.');
    r.warnings.forEach((w) => lines.push('Warning: ' + w));
  }
  json.problems.forEach((x) => lines.push('  ' + x.path + ': ' + x.why));
  return lines.join('\n');
}
async function reportMain(argv) {
  const asJson = argv.includes('--json'), VAL = ['--folder', '--process', '--run'], val = {};
  const args = argv.filter((a, i) => (!a.startsWith('--') || a === '-') && !(i > 0 && VAL.indexOf(argv[i - 1]) >= 0));
  let eng = null;
  const out = (json, code) => ({ out: asJson ? JSON.stringify(json, null, 2) : reportWords(json), code });
  const fj = (kind, why) => (eng ? eng.PF.appjson.failure(eng.version, kind, why, [], eng.PF.appjson.CONTRACT2) : { contract: 'flightdeck-read/2', app: versionOf(app()) || '', error: { kind, why }, problems: [] });
  const usage = (why) => out(fj('usage', why), EXIT.error);
  for (const f of VAL) { const i = argv.indexOf(f); if (i >= 0) { if (!argv[i + 1] || argv[i + 1].startsWith('--')) return usage('say what goes after ' + f + '.'); val[f] = argv[i + 1]; } }
  try { eng = loadEngine(); } catch (e) { return out(fj('failed', e.message), EXIT.error); }
  const sub = args[1], X = eng.PF.reports;
  const allowed = { targets: ['--json', '--process', '--run'], check: ['--json', '--folder'], write: ['--json', '--dry-run', '--strict', '--unmatched-ok'] };
  if (!allowed[sub]) return usage('say what to do: flightdeck report targets <team folder>, report check <report.json | -> [--folder <team folder>], or report write <team folder> <report.json | ->');
  const unknown = argv.filter((a) => a.startsWith('--') && allowed[sub].indexOf(a) < 0);
  if (unknown.length) return usage('report ' + sub + ' doesn\'t take ' + unknown.join(', ') + '.');
  if (sub === 'targets') {
    if (!args[2] || args[3]) return usage('say the team folder: flightdeck report targets <team folder> [--process <process>] [--run <process>/<run id>]');
    if (val['--process'] && !PROC_ID.test(val['--process'])) return usage('a process ID is lowercase letters, numbers and dashes.');
    if (val['--run'] && !/^[a-z0-9][a-z0-9-]{0,59}\/[a-z0-9-]{1,40}$/.test(val['--run'])) return usage('--run is a run key, <process>/<run id>, like release/k3m9p2q8.');
    let dir;
    try { dir = folderArg(args[2], 'report targets'); } catch (e) { return out(fj('failed', e.message), EXIT.error); }
    const r = await reportData(eng, readAdapter(dir, { maxBytes: READ_MAX }), { cmd: 'targets', proc: val['--process'] || null, key: val['--run'] || null });
    return out(r.json, r.code);
  }
  const fileArg = sub === 'check' ? args[2] : args[3], folderIn = sub === 'check' ? val['--folder'] : args[2];
  if (!fileArg || (sub === 'check' ? args[3] : !args[2] || args[4])) return usage(sub === 'check' ? 'say the report file, or - for standard input: flightdeck report check <report.json | -> [--folder <team folder>]' : 'say the team folder and the report file, or - for standard input: flightdeck report write <team folder> <report.json | ->');
  let dir = null;
  if (folderIn) { try { dir = folderArg(folderIn, 'report ' + sub); } catch (e) { return out(fj('failed', e.message), EXIT.error); } }
  let input;
  try { input = await readRequestInput(fileArg, X.LIMITS.bytes); } catch (e) { return usage('couldn\'t read the report ' + (fileArg === '-' ? 'from standard input' : fileArg) + ': ' + e.message); }
  if (input.tooBig) return out(fj('invalid', 'A report is at most 64 KB; this one is more.'), EXIT.error);
  const r = await reportData(eng, dir ? readAdapter(dir, { maxBytes: READ_MAX }) : null, { cmd: sub, buf: input.buf, dryRun: argv.includes('--dry-run'), strict: argv.includes('--strict'), unmatchedOk: argv.includes('--unmatched-ok') },
    (parts, name, t) => writeOnce(dir, parts, name, t));
  return out(r.json, r.code);
}

/* ---------- Writing drafts for AI assistants: flightdeck draft read | save | propose (contract flightdeck-draft/1) ----------
   These commands change the team folder, and only ever write maps/drafts/<process>.md (a direct save), one new
   proposed/<process>/<operation>.json and one new history/drafts/<process>/agent-<operation>.jsonl, all through folders()
   (never through a link, never outside the folder). A draft open in an editor this computer can see is never written: the
   change becomes a proposal a person applies in Flightdeck. docs/apps.md, docs/design.md section 27. */
/* ---------- Registering a skill: flightdeck skill register <team folder> --from <file | -> [--json] (contract flightdeck-skill/1)
   The only writer of skill-registrations/ (2.0): a new revision file for the exact version a skill was built from, created
   once and read back; then the skill's legacy skills/<name>.json, if any, becomes a tombstone every older copy refuses to
   match. A version that can't be matched exactly (missing, another folder with the same number, a clash, damaged) is
   refused and nothing is written. docs/apps.md. */
const SKILL_CONTRACT = 'flightdeck-skill/1';
async function skillMain(argv) {
  const asJson = argv.includes('--json'), fi = argv.indexOf('--from'), from = fi >= 0 ? argv[fi + 1] : null;
  const args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1] === '--from'));
  let eng = null;
  const out = (o, code) => {
    const json = Object.assign({ contract: SKILL_CONTRACT, app: eng ? eng.version : versionOf(app()) || '' }, o);
    return { out: asJson ? JSON.stringify(json, null, 2) : o.error ? 'flightdeck: ' + o.error.why : 'Registered ' + o.registered.name + ' ' + o.registered.version + ' (revision ' + o.registered.rev + ') at ' + o.registered.path + (o.tombstone ? '\nReplaced ' + o.tombstone + ' with a pointer to it.' : ''), code };
  };
  const refuse = (kind, why) => out({ error: { kind, why } }, EXIT.error);
  if (args[1] !== 'register') return refuse('usage', 'say what to do: flightdeck skill register <team folder> --from <registration.json | -> --json');
  if (!args[2] || args[3]) return refuse('usage', 'say the team folder: flightdeck skill register <team folder> --from <registration.json | -> --json');
  if (fi < 0 || !from || (from.startsWith('--') && from !== '-')) return refuse('usage', 'say which file with --from, or --from - for standard input.');
  const unknown = argv.filter((a) => a.startsWith('--') && ['--json', '--from'].indexOf(a) < 0);
  if (unknown.length) return refuse('usage', 'skill register doesn\'t take ' + unknown.join(', ') + '.');
  try { eng = loadEngine(); } catch (e) { return refuse('failed', e.message); }
  const PF = eng.PF;
  let dir;
  try { dir = folderArg(args[2], 'skill register'); } catch (e) { return refuse('failed', e.message); }
  let input;
  try { input = await readRequestInput(from, 65536); } catch (e) { return refuse('usage', 'couldn\'t read ' + (from === '-' ? 'standard input' : from) + ': ' + e.message); }
  if (input.tooBig) return refuse('invalid', 'A registration is at most 64 KB; this one is more.');
  let o;
  try { o = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input.buf)); } catch (e) { return refuse('invalid', 'The registration isn\'t JSON in UTF-8.'); }
  const rfs = readAdapter(dir, { maxBytes: READ_MAX }), name = o && typeof o.name === 'string' ? o.name : '';
  const proc = o && o.implements && typeof o.implements.process === 'string' ? await PF.repo.readProcess(rfs, o.implements.process) : null;
  const okName = /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(name), lfile = 'skills/' + name + '.json';
  const regs = okName ? await PF.repo.loadRegistrations(rfs) : [];
  /* The skill's legacy file, read as the app reads it: missing is absent; one that can't be read (an I/O error) is
     unreadable, never absent. */
  let legacyText = null, legacy = null;
  if (okName) {
    try { legacyText = readInside(dir, ['skills', name + '.json']); }
    catch (e) { legacy = { skill: null, errors: [lfile + ': couldn\'t be read (' + (e.code || e.message) + ')'], file: name + '.json', unreadable: true }; }
    if (legacyText != null) {
      let checked = null;
      try { checked = PF.skills.check(JSON.parse(legacyText), lfile); } catch (e) { checked = null; }
      legacy = checked ? Object.assign(checked, { file: name + '.json' }) : { skill: null, errors: [lfile + ': isn\'t valid JSON'], file: name + '.json' };
    }
  }
  /* The one verdict for the name (PF.skills.resolve), from that file and every revision filed under the name, readable or
     not: anything it can't read, or two revisions at one rev, is refused before anything is written. */
  /* What the listings couldn't show for the name holds it, as in the app (PF.skills.held): skills/ that can't be listed, or
     whose file for the name is past the files a copy reads, stands in for the file read here. */
  const listed = okName ? await PF.repo.loadLegacySkills(rfs).then(null, (e) => Object.assign([], { unlisted: 'skills/ couldn\'t be listed (' + (e && (e.code || e.message)) + ').' })) : [];
  const held = okName ? PF.skills.held(listed, regs, name) : { legacy: [], revs: [] };
  /* Every file that speaks for the name, as the app groups them (PF.skills.legacyFor, revisionsFor): its own file, and any
     that records it under another file name. The file read above is in that list, so one recording another name holds it. */
  const others = PF.skills.legacyFor(listed, name).filter((x) => (x.file || '').toLowerCase() !== (name + '.json').toLowerCase());
  const legacyIn = held.legacy.length ? held.legacy : others.concat(legacy ? [legacy] : []);
  const verdict = okName ? PF.skills.resolve(name, legacyIn, PF.skills.revisionsFor(regs, name).concat(held.revs)) : null;
  const said = verdict ? { name: verdict.name, status: verdict.status, source: verdict.source, rev: verdict.rev, kinds: verdict.kinds, blocks: verdict.blocks } : null;
  const no = (kind, why) => out({ verdict: said, error: { kind, why } }, EXIT.error);
  if (verdict && verdict.blocks) return no('invalid', 'Can\'t register ' + name + ': ' + verdict.reasons.join(' ') + ' Nothing was written.');
  const got = PF.skills.registration(o, proc, verdict && verdict.top ? { skill: verdict.top.skill } : null, { app: eng.version, now: new Date().toISOString(), by: 'flightdeck skill register', window: 'cli-' + crypto.randomBytes(4).toString('hex'), rand: crypto.randomBytes(8).toString('hex').replace(/[^a-z0-9]/g, '') });
  if (got.why) return no('invalid', got.why);
  const was = legacy;
  const text = JSON.stringify(got.rec, null, 2) + '\n';
  try { writeNew(dir, got.path.split('/'), text); } catch (e) { return no('failed', e.message); }
  /* Read it back through the same reader the app uses: what's there must be this registration, exactly. */
  const back = (await PF.repo.loadRegistrations(readAdapter(dir, { maxBytes: READ_MAX }), { name: got.rec.name })).filter((x) => x.file === got.path)[0];
  const sha = crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
  if (!back || !back.skill || back.skill.sha !== sha) return no('failed', got.path + ' didn\'t read back as written' + (back && back.errors.length ? ': ' + back.errors.join('; ') : '') + '.');
  let tomb = null;
  if (legacyText != null) {
    if (!(was.tombstone && was.id === got.rec.id)) {
      try { safeWrite(dir, ['skills', name + '.json'], JSON.stringify(PF.skills.tombstone(got.rec), null, 2) + '\n', legacyText); tomb = 'skills/' + name + '.json'; }
      catch (e) { return out({ verdict: said, registered: { path: got.path, name: got.rec.name, version: got.rec.version, id: got.rec.id, rev: got.rec.rev, implements: got.rec.implements, sha }, tombstone: null, error: { kind: 'failed', why: 'Registered at ' + got.path + ', but skills/' + name + '.json changed or couldn\'t be replaced (' + e.message + '). Run the command again to replace it with a pointer.' } }, EXIT.error); }
    }
  }
  return out({ verdict: said, registered: { path: got.path, name: got.rec.name, version: got.rec.version, id: got.rec.id, rev: got.rec.rev, implements: got.rec.implements, sha }, tombstone: tomb }, 0);
}
const DRAFT_CONTRACT = 'flightdeck-draft/1';
/* Test hooks around the final compare of a direct save (test/cli.test.js injects a write there). */
const _hooks = {};
function draftJson(eng, o) { return Object.assign({ contract: DRAFT_CONTRACT, app: eng ? eng.version : versionOf(app()) || '' }, o); }
function draftFail(eng, kind, why, code, problems) { return { out: JSON.stringify(draftJson(eng, { error: { kind, why }, problems: problems || [] }), null, 2), code: code || EXIT.error }; }
/* A text an assistant hands over: at most the draft limit in UTF-8 bytes (the app's own constant), decoded strictly. */
function inputText(PF, file, what) {
  let buf;
  try { buf = file === '-' ? fs.readFileSync(0) : fs.readFileSync(expand(file)); } catch (e) { return { why: 'couldn\'t read ' + what + ' (' + e.message + ').' }; }
  if (buf.length > PF.util.DRAFT_BYTES) return { why: what + ' is ' + buf.length + ' bytes; a draft is at most ' + PF.util.DRAFT_BYTES + ' bytes (1 MB) of UTF-8.' };
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf) }; } catch (e) { return { why: what + ' isn\'t valid UTF-8 text.' }; }
}
/* Who has the draft open, as this computer's copy of the folder shows now. A record that can't be read, or a presence/ that
   can't be listed, counts as open: the safe outcome is a proposal. */
function presenceNow(PF, dir, proc, now) {
  const PP = PF.proposals, at = path.join(dir, PP.PRESENCE), out = { open: false, openIn: [] };
  let st;
  try { st = fs.lstatSync(at); } catch (e) { if (e.code === 'ENOENT') return out; out.open = true; return out; }
  if (st.isSymbolicLink() || !st.isDirectory()) { out.open = true; return out; }
  let names;
  try { names = fs.readdirSync(at, { withFileTypes: true }); } catch (e) { out.open = true; return out; }
  names.forEach((e) => {
    if (!/\.json$/i.test(e.name)) return;
    if (!e.isFile()) { out.open = true; return; }
    let rec = null;
    try { const t = fs.readFileSync(path.join(at, e.name)); if (t.length <= 65536) rec = PP.cleanPresence(JSON.parse(t.toString('utf8')), e.name); } catch (err) { rec = null; }
    if (!rec) { out.open = true; return; }
    if (rec.drafts.indexOf(proc) < 0 || !PP.freshCli(rec, now)) return;
    out.open = true;
    out.openIn.push({ by: rec.by, device: rec.device, seenAgo: Math.max(0, now - Date.parse(rec.at)) });
  });
  return out;
}
/* Everything a draft command looks at, read-only: the draft (and other drafts that say the same process), this process's
   proposals with their records (this session's read whole), its published versions, and people.json. */
async function draftState(eng, dir, proc, session) {
  const PF = eng.PF, PP = PF.proposals, ra = readAdapter(dir, { maxBytes: READ_MAX }), L = PF.repo.ledger(ra), rfs = L.fs, sha = PP.sha;
  const dpath = 'maps/drafts/' + proc + '.md', draft = { exists: false, path: dpath, rev: null, text: null };
  try {
    const f = await rfs.read(dpath, { maxBytes: PF.util.DRAFT_BYTES });
    if (f) Object.assign(draft, { exists: true, rev: sha(f.text), text: f.text });
    /* Gone between seeing it and opening it: there, but unread (named), so nothing takes it as absent. */
    else if ((ra.vanished || []).indexOf(dpath) >= 0) { draft.exists = true; L.note(dpath, 'vanished', 'It was there a moment ago and was gone when it was read. Try again.'); }
  } catch (e) { draft.exists = true; }
  const copies = [];
  try {
    for (const i of await rfs.list('maps/drafts')) {
      if (i.kind !== 'file' || !/\.md$/i.test(i.name) || i.name === proc + '.md') continue;
      let said = '';
      try { const f = await rfs.read('maps/drafts/' + i.name, { maxBytes: PF.util.DRAFT_BYTES }); said = f ? PP.textProcess(f.text) : ''; } catch (e) { said = ''; }
      if (said === proc) copies.push(i.name);
    }
  } catch (e) { /* named in the ledger */ }
  const got = await PF.repo.loadProposed(rfs, {}, true), pr = got.procs[proc] || { all: [], bad: [], records: [] };
  pr.bad.forEach((b) => L.note(b.path, 'malformed', b.why));
  const recs = {}; pr.all.forEach((m) => { recs[m.id] = []; });
  pr.records.forEach((r) => { const m = /^(p-[a-z0-9]{1,12}-[a-z0-9]{10})\./.exec(r.name); if (m && recs[m[1]]) recs[m[1]].push(r); });
  const judged = PP.judge(pr.all, recs, { exists: draft.exists && draft.text != null, rev: draft.rev });
  const mine = [];
  for (const x of judged.filter((y) => y.meta.session === session)) {
    const full = await PF.repo.readProposal(rfs, proc, x.id);
    if (!full.ok) continue;
    const status = x.fit === 'replaced' || x.fit === 'invalid' ? x.fit : x.rec.state;
    mine.push({ id: x.id, rev: x.meta.rev, status, text: full.proposal.text, at: x.meta.at, base: full.proposal.base, pending: status === 'pending' });
  }
  const versions = [];
  try {
    for (const v of await rfs.list('publications/' + proc)) {
      if (v.kind !== 'dir' || !PF.publish.versionOf(v.name)) continue;
      const f = await rfs.read('publications/' + proc + '/' + v.name + '/map.md');
      if (f) versions.push({ folder: v.name, version: PF.publish.versionOf(v.name), rev: sha(f.text), text: f.text });
    }
  } catch (e) { /* named in the ledger */ }
  versions.sort((a, b) => b.version - a.version);
  let people = null;
  try { const f = await rfs.read('people.json'); people = f ? PF.people.clean(JSON.parse(f.text)) : null; } catch (e) { people = null; }
  return { draft, copies, mine, versions, people, judged, problems: L.problems(), presence: presenceNow(PF, dir, proc, Date.now()) };
}
/* Write a new file once: created exclusively (never over a file that's there, never through a link), flushed, read back. */
function writeNew(dir, parts, text) {
  const home = folders(dir, parts.slice(0, -1), true), target = path.join(home, parts[parts.length - 1]), data = Buffer.from(text, 'utf8');
  let fd = null;
  try {
    fd = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0));
    for (let off = 0; off < data.length;) { const n = fs.writeSync(fd, data, off, data.length - off); if (!(n > 0)) throw new Error('the disk accepted no more bytes'); off += n; }
    fs.fsyncSync(fd); fs.closeSync(fd); fd = null;
  } catch (e) {
    if (fd !== null) try { fs.closeSync(fd); } catch (err) { /* already failing */ }
    if (e instanceof Refused) throw e;
    fail('couldn\'t write ' + target + ': ' + e.message);
  }
  folders(dir, parts.slice(0, -1), false);
  if (!fs.readFileSync(target).equals(data)) fail(target + ' didn\'t read back as written');
  return parts.join('/');
}
/* Everything the Publish dialog checks a draft's text against, read now through one problem ledger over a read-only view of
   the folder, with the app's own readers: people.json, the team's step types, jira/workflows.json, every process's published
   versions (which are published, the children linked steps start, the parents that start this one), the team values a
   linked step names and the screenshots the text shows. Then PF.publish.checkContext and publishCheck, as the app's checks.
   What couldn't be read (or a newer Flightdeck wrote) is a problem, which makes the answer partial, and that part is left
   unchecked: it never becomes a blocker, a missing person or an unpublished process. Returns { verdict, problems }. */
async function draftInputs(eng, dir, text) {
  const PF = eng.PF, ra = readAdapter(dir, { maxBytes: READ_MAX }), L = PF.repo.ledger(PF.repo.readOnly(ra, 'Checking a draft')), everything = () => allProblems(PF, L, ra);
  /* A failure that stops the read at any stage (the team folder can't be listed) still names every problem met before it. */
  try { return await readInputs(eng, text, ra, L, everything); } catch (e) { if (e && typeof e === 'object') e.problems = everything(); throw e; }
}
/* The ledger's problems and the adapter's (links, files too big, files that vanished), each once. */
function allProblems(PF, L, ra) { return PF.appjson.problemUnion([L.problems(), adapterProblems(ra)]); }
async function readInputs(eng, text, ra, L, everything) {
  const shared = await readShared(eng, L, everything);
  return verdictOf(eng, text, shared, L, everything);
}
/* What a draft's checks read besides the draft, by the name repo.loadAll gives each part when it fails. */
const CHECK_INPUTS = (PF) => ({ people: PF.people.FILE, 'step types': 'step-types', 'Jira workflows': 'jira/workflows.json', publications: 'publications' });
/* The part of draftInputs every text shares, read once: the app's own loader limited to those parts, with what each part's
   reader refused noted in the ledger, and the processes as the checks take them. Draft check reads it once for all the
   drafts it checks. o.more: other parts to read too, by the same names (maps/drafts/). o.pubRoot: a problem with
   publications/ itself (a folder gone mid-read, which only a batch's ledger names) counts against the design tips' library
   too; one draft's answer stays as it always was. */
async function readShared(eng, L, everything, o) {
  const PF = eng.PF, repo = PF.repo, rfs = L.fs, failedAt = (p) => L.problems().some((x) => x.path === p || x.path.indexOf(p + '/') === 0);
  const PARTS = Object.assign(CHECK_INPUTS(PF), (o && o.more) || {}), pubRoot = !!(o && o.pubRoot);
  const d = await repo.loadAll(dependsOn(rfs, Object.values(PARTS)), { readOnly: true, explain: true, deep: true });
  const failed = d.failed || {};
  /* First every read, with what each loader refused noted in the ledger; then the adapter's own problems (links, files too
     big); then PF.publish.unknownOf decides what's unknown from that whole list, and nothing else does. */
  Object.keys(PARTS).forEach((k) => { if (k in failed && !failedAt(PARTS[k])) L.note(PARTS[k], /newer/.test(failed[k]) ? 'newer' : 'unreadable', failed[k]); });
  const people = 'people' in failed ? null : d.people;
  if (people && people.text != null && people.doc == null) L.note(PF.people.FILE, 'malformed', PF.people.FILE + ' isn\'t valid JSON.');
  const types = 'step types' in failed ? {} : d.stepTypes.types;
  if (!('step types' in failed)) {
    (d.stepTypes.refused || []).forEach((r) => L.note(r.path, 'newer', r.why));
  }
  /* What a loader left out over its limit, from its own read (PF.publish.excludedOf): each named, and unknown below. */
  PF.publish.excludedOf({ stepTypes: 'step types' in failed ? null : d.stepTypes, jira: 'Jira workflows' in failed ? null : d.jira }).forEach((x) => L.note(x.path, x.kind, x.why));
  const processes = 'publications' in failed ? [] : d.processes.map((p) => {
    /* A version that read but can't be used is named as READ names one; a failed read the ledger already has. */
    p.pubs.filter((x) => !x.ok && !x._readFailed).forEach((x) => { const k = PF.appjson.pubProblem(x); L.note('publications/' + p.process + '/' + x.folder + '/', k.kind, k.why); });
    return { id: p.process, latest: p.index.latest, all: p.index.all, clashes: p.index.clashes, broken: p.pubs.filter((x) => !x.ok) };
  });
  /* The design tips' library (PF.library.inspect) is the same for every text: what couldn't be read under publications/ is
     said in the tips and in library.complete, never read as "no other checklist has it". */
  const unread = 'publications' in failed ? [{ process: null, path: 'publications/', why: failed.publications }]
    : everything().filter((x) => /^publications\//.test(x.path) || (pubRoot && x.path === 'publications')).map((x) => ({ process: x.path.split('/')[1] || null, path: x.path, why: x.why }));
  const lib = PF.library.inspect(PF.library.entriesOf({ processes: 'publications' in failed ? [] : d.processes }), unread);
  return { d, failed, people, types, processes, failedAt, lib, teamValues: null, shots: Object.create(null) };
}
/* One text's verdict and design tips against what readShared read. Team values and each screenshot are read once, by the
   first text that needs them. */
async function verdictOf(eng, text, shared, L, everything) {
  const PF = eng.PF, repo = PF.repo, M = PF.map, rfs = L.fs, { d, people, types, processes, failedAt } = shared;
  const map = M.parse(text);
  /* Team values (2.9), read only for a text that passes one or has a Jira search (its address), as publishing reads them. */
  let teamValues;
  if (PF.publish.teamValuesUsed(map)) {
    if (!shared.teamValues) {
      shared.teamValues = await repo.readTeamValues(rfs);
      if (shared.teamValues.state !== 'ok' && shared.teamValues.state !== 'missing' && !failedAt(PF.teamValues.FILE)) L.note(PF.teamValues.FILE, shared.teamValues.state, shared.teamValues.why || PF.teamValues.FILE + ' couldn\'t be read.');
    }
    teamValues = shared.teamValues;
  }
  /* Screenshots, read to the last byte as publishing reads them: one that isn't there is a blocker. */
  const shots = M.shotSources(map), missingShots = [];
  for (const src of shots) {
    if (!(src in shared.shots)) {
      shared.shots[src] = 'read';
      try { const b = await rfs.blob(src); if (!b) shared.shots[src] = 'missing'; else await b.arrayBuffer(); } catch (e) { if (!failedAt(src)) L.note(src, 'unreadable', src + ' couldn\'t be read: ' + (e && e.message || String(e))); }
    }
    if (shared.shots[src] === 'missing') missingShots.push(src);
  }
  /* Only what the text uses counts: a problem with an input it doesn't use (a team-values.json link and no team: value)
     leaves the answer complete. */
  const used = PF.publish.usesOf(map), problems = everything().filter((x) => PF.publish.uses(used, x, shots));
  const ctx = PF.publish.checkContext({ people, types, workflows: d.jira ? d.jira.workflows : null, processes, teamValues, missingShots, unknown: PF.publish.unknownOf(problems, shots) });
  /* Design tips (3.0): advice from the text, and the searches and gates published checklists already have. */
  const lib = shared.lib, design = { tips: PF.library.lints(text, { library: lib, process: map.meta.process }), library: { complete: lib.completeness.complete, note: lib.completeness.note } };
  return { verdict: PF.publish.publishCheck(text, ctx), problems, design };
}
/* flightdeck draft check <team folder> <process> [--from <file | ->] --json (2.13): the verdict the Publish dialog gives the
   draft in maps/drafts/ (or the text given with --from), from the folder as it is now (draftInputs). Read-only; prints
   flightdeck-read/2 with SCHEMA2.draftCheck: exit 0, 4 when part of the folder couldn't be read, 5 when there's no draft,
   1 for a usage problem or a draft that can't be read. */
async function draftCheck(argv) {
  const VAL = ['--from'], args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VAL.indexOf(argv[i - 1]) >= 0));
  /* Several processes, or --all (4.2): one read, one answer. One process stays exactly as it was. */
  if (argv.includes('--all') || args.length > 4) return draftCheckBatch(argv, args);
  let eng = null;
  const C2 = 2, appOf = () => (eng ? eng.version : versionOf(app()) || '');
  const failOut = (kind, why, problems, code) => { const F = eng ? eng.PF.appjson : null, json = F ? F.failure(appOf(), kind, why, problems || [], C2) : { contract: 'flightdeck-read/2', app: appOf(), error: { kind, why }, problems: [] }; return { out: JSON.stringify(json, null, 2), code: code || EXIT.error }; };
  const usage = (why) => failOut('usage', why);
  const fi = argv.indexOf('--from'), from = fi >= 0 ? argv[fi + 1] : null;
  if (fi >= 0 && (from == null || (from.startsWith('--') && from !== '-'))) return usage('say what goes after --from.');
  const unknown = argv.filter((a) => a.startsWith('--') && ['--json', '--from'].indexOf(a) < 0);
  if (unknown.length) return usage('draft check doesn\'t take ' + unknown.join(', ') + '.');
  if (!argv.includes('--json')) return usage('flightdeck draft prints JSON. Add --json.');
  const proc = args[3];
  if (!args[2] || !proc || !PROC_ID.test(proc)) return usage('say the team folder and a process ID (lowercase letters, numbers and dashes), for example: flightdeck draft check <team folder> release --json');
  let dir;
  try { eng = loadEngine(); dir = folderArg(args[2], 'draft check'); } catch (e) { return failOut('failed', e.message); }
  const PF = eng.PF, A = PF.appjson;
  let text, said;
  if (from != null) {
    const input = inputText(PF, from, 'the text');
    if (input.why) return usage(input.why);
    if (PF.proposals.textProcess(input.text) !== proc) return usage('the text\'s process: line must say ' + proc + '.');
    text = input.text; said = { kind: 'file', ref: null };
  } else {
    const ra = readAdapter(dir, { maxBytes: READ_MAX }), L = PF.repo.ledger(PF.repo.readOnly(ra, 'Checking a draft')), dpath = 'maps/drafts/' + proc + '.md';
    let f = null;
    try { f = await L.fs.read(dpath, { maxBytes: PF.util.DRAFT_BYTES }); } catch (e) { return failOut('failed', dpath + ' couldn\'t be read, so nothing was checked. Try again.', L.problems().concat(adapterProblems(ra))); }
    /* A draft that was there a moment ago and gone when opened is unknown, never "no draft". */
    if (!f && (ra.vanished || []).indexOf(dpath) >= 0) return failOut('failed', dpath + ' was gone when it was read, so nothing was checked. Try again.', L.problems().concat(adapterProblems(ra)));
    if (!f) return failOut('not-found', 'There\'s no draft for "' + proc + '" in this folder (' + dpath + '). Pass the text to check with --from.', [], EXIT.notFound);
    text = f.text; said = { kind: 'draft', ref: dpath };
  }
  try {
    const got = await draftInputs(eng, dir, text);
    const data = { process: proc, from: { kind: said.kind, ref: said.ref, rev: PF.proposals.sha(text) }, checks: got.verdict.checks, publish: got.verdict.publish, design: got.design };
    const e = A.envelope(eng.version, new Date().toISOString(), got.problems, data, C2);
    return { out: JSON.stringify(e, null, 2), code: e.complete ? 0 : EXIT.partial };
  } catch (e) {
    return failOut('failed', e instanceof Refused ? e.message : 'The team folder couldn\'t be read: ' + (e && e.message || String(e)), e && e.problems);
  }
}
/* flightdeck draft check <team folder> <process> <process> … --json, or <team folder> --all --json (4.2): draftCheck's
   verdict for each draft, from one read of the folder, plus the route tips between checklists (PF.library.routeAdvice) and a
   summary in words. Explicit processes are checked from maps/drafts/<process>.md, in the order given; --all checks the
   draft the app shows for each process (the one named for it, else the first by name), by process ID. A draft that isn't
   there, can't be read or was gone when read gets a row with an error, never a guess. Read-only; prints flightdeck-read/2
   with SCHEMA2.draftCheckBatch: exit 0, 4 when anything couldn't be read (or a named draft isn't there), 1 for usage or
   a folder that can't be read. */
async function draftCheckBatch(argv, args) {
  let eng = null;
  const C2 = 2, appOf = () => (eng ? eng.version : versionOf(app()) || '');
  const failOut = (kind, why, problems) => { const F = eng ? eng.PF.appjson : null, json = F ? F.failure(appOf(), kind, why, problems || [], C2) : { contract: 'flightdeck-read/2', app: appOf(), error: { kind, why }, problems: [] }; return { out: JSON.stringify(json, null, 2), code: EXIT.error }; };
  const usage = (why) => failOut('usage', why);
  if (argv.includes('--from')) return usage('--from checks one draft. To check several, name their processes or say --all.');
  const unknown = argv.filter((a) => a.startsWith('--') && ['--json', '--all'].indexOf(a) < 0);
  if (unknown.length) return usage('draft check doesn\'t take ' + unknown.join(', ') + '.');
  if (!argv.includes('--json')) return usage('flightdeck draft prints JSON. Add --json.');
  const all = argv.includes('--all'), ids = args.slice(3);
  if (argv.filter((a) => a === '--all').length > 1) return usage('say --all once.');
  if (!args[2]) return usage('say the team folder, for example: flightdeck draft check <team folder> --all --json');
  if (all && ids.length) return usage('say --all, or name the processes to check, not both.');
  const bad = ids.filter((x) => !PROC_ID.test(x));
  if (bad.length) return usage('"' + bad[0].slice(0, 60) + '" isn\'t a process ID (lowercase letters, numbers and dashes).');
  const twice = ids.filter((x, i) => ids.indexOf(x) < i);
  if (twice.length) return usage(twice[0] + ' is named twice. Name each process once.');
  let dir;
  try { eng = loadEngine(); dir = folderArg(args[2], 'draft check'); } catch (e) { return failOut('failed', e.message); }
  /* ancestors: maps/ or publications/ gone mid-read is named, never taken for an empty folder. */
  const PF = eng.PF, A = PF.appjson, LIB = PF.library, DRAFTS = 'maps/drafts', ra = readAdapter(dir, { maxBytes: READ_MAX }), L = PF.repo.ledger(PF.repo.readOnly(ra, 'Checking drafts'), { ancestors: true });
  const everything = () => allProblems(PF, L, ra), own = (p) => everything().filter((x) => x.path === p && x.kind !== 'nofile');
  /* The team folder itself gone (or replaced) while it was read, whichever read met it first: nothing read is known to be
     from it, so there's no answer to give. Its problem stands for the reads it stopped. */
  const lostOut = () => {
    const how = ra.rootLost() || (everything().some((x) => x.path === '.') ? 'gone' : '');
    if (!how) return null;
    const root = { path: '.', kind: how === 'gone' ? 'vanished' : 'link', why: how === 'gone' ? 'The team folder was there, then gone while it was being read.' : 'The team folder was replaced while it was being read.' };
    return failOut('failed', 'The team folder was ' + (how === 'gone' ? 'gone' : 'replaced') + ' while it was being read, so nothing was checked. Try again.',
      A.problemUnion([[root], everything().filter((x) => x.path !== 'the team folder' && ra.rootHits.indexOf(x.path) < 0)]));
  };
  try {
    const shared = await readShared(eng, L, everything, { more: { drafts: DRAFTS }, pubRoot: true });
    if (lostOut()) return lostOut();
    const d = shared.d, drafts = (d.drafts || []).slice();
    /* A draft too big or that failed to read is named, never left out as if the process had no draft. */
    (d.unreadable || []).forEach((x) => { if (x && x.draft && !own(x.path).length) L.note(x.path, 'unreadable', x.path + ' ' + x.why + '.'); });
    /* What kept maps/drafts/ from being listed in full (it, or maps/ above it, couldn't be listed or was gone mid-read): a
       draft missing from the listing may still be there. */
    const census = everything().filter((x) => x.kind !== 'nofile' && (x.path === 'maps' || x.path === DRAFTS));
    /* A row for a draft that couldn't be had: why, from the problem that stopped it. At its own path, every problem there;
       above it (a folder on the way, or the census), that one alone: what the ledger noted at the file for it isn't another. */
    const failedRow = (id, p, q) => ({ process: id, problems: q.path === p ? own(p) : [q],
      error: { kind: 'failed', why: q.path === p ? p + (q.kind === 'vanished' ? ' was gone when it was read' : ' couldn\'t be read') + ', so it wasn\'t checked. ' + q.why : p + ' wasn\'t checked: ' + q.path + ' couldn\'t be listed in full (' + String(q.why).replace(/\.$/, '') + ').' } });
    /* Each row: { process, file, text } for a draft read (empty text included), or { process, problems, error }. */
    let rows;
    if (all) {
      rows = LIB.entriesOf({ drafts }).filter((e) => e.draft).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((e) => {
        /* The file named for the process would be the one shown: when it couldn't be read, another file never stands in. */
        const p = DRAFTS + '/' + e.id + '.md', q = e.draft.file !== e.id + '.md' ? own(p)[0] : null;
        return q ? failedRow(e.id, p, q) : { process: e.id, file: e.draft.file, text: e.draft.md };
      });
    } else {
      rows = [];
      for (const id of ids) {
        const file = id + '.md', p = DRAFTS + '/' + file, got = drafts.filter((x) => x.file === file)[0];
        if (got) { rows.push({ process: id, file, text: got.md }); continue; }
        let q = own(p)[0];
        /* The listing wasn't whole: each draft asked for is read on its own, and one still not had is never "not there". */
        if (!q && census.length) {
          let f = null, stop = null;
          try { f = await L.fs.read(p, { maxBytes: PF.util.DRAFT_BYTES }); } catch (e) { stop = e && e.at; }
          if (f) { drafts.push({ file, md: f.text }); rows.push({ process: id, file, text: f.text }); continue; }
          /* Stopped at a folder on the way: that folder's problem, not the file's. Stopped at the file itself (too big, a link,
             unreadable): the file's own. Not there: the census, which may have missed it. */
          const above = stop && stop !== p ? everything().filter((x) => x.path === stop)[0] || census.filter((x) => stop.indexOf(x.path) === 0)[0] || census[0] : null;
          q = above || own(p)[0] || census[0];
        }
        if (q) { rows.push(failedRow(id, p, q)); continue; }
        L.note(p, 'nofile', 'There\'s no draft for "' + id + '" in this folder.');
        rows.push({ process: id, problems: everything().filter((x) => x.path === p), error: { kind: 'not-found', why: 'There\'s no draft for "' + id + '" in this folder (' + p + ').' } });
      }
    }
    /* The route tips read every draft and published version, and what of them couldn't be read (routeIndex takes only
       those paths). A draft read on its own above counts: it was read just now. */
    const ix = LIB.routeIndex(LIB.entriesOf({ processes: 'publications' in shared.failed ? [] : d.processes, drafts }), everything());
    const out = [];
    let routeProblems = [];
    for (const r of rows) {
      if (r.error) { out.push({ process: r.process, verdict: null, problems: r.problems, error: r.error }); continue; }
      const path = DRAFTS + '/' + r.file, got = await verdictOf(eng, r.text, shared, L, everything), route = LIB.routeAdvice(ix, r.process, r.text, path);
      got.design.tips = got.design.tips.concat(route.tips);
      routeProblems = routeProblems.concat(route.problems);
      out.push({ process: r.process, verdict: { process: r.process, from: { kind: 'draft', ref: path, rev: PF.proposals.sha(r.text) }, checks: got.verdict.checks, publish: got.verdict.publish, design: got.design },
        problems: got.problems, routesComplete: route.complete });
    }
    /* Every row's problems, every problem with what the drafts and the route tips read (even with no row to carry it), and
       what kept a route tip out (each why kept: two versions one process folder lacks are both named). A row's own problems
       stay those of its publish verdict, or of the draft it couldn't have. */
    const problems = A.problemUnion([A.problemUnion(out.map((r) => r.problems).concat([everything().filter((x) => LIB.routeInput(x.path))])), routeProblems], true);
    /* --all: a draft that couldn't be listed or read and has no row of its own. */
    const unlisted = all && everything().some((x) => x.kind !== 'nofile' && LIB.draftInput(x.path) && !out.some((r) => r.error && x.path === DRAFTS + '/' + r.process + '.md'));
    if (lostOut()) return lostOut();
    const e = A.envelope(eng.version, new Date().toISOString(), problems, A.draftBatch(out, unlisted), C2);
    return { out: JSON.stringify(e, null, 2), code: e.complete ? 0 : EXIT.partial };
  } catch (e) {
    return lostOut() || failOut('failed', e instanceof Refused ? e.message : 'The team folder couldn\'t be read: ' + (e && e.message || String(e)), everything());
  }
}
/* flightdeck library inspect <team folder> [--process <id>] --json (3.0): every checklist, normalized (PF.library.inspect):
   the latest usable version of each process and any draft that differs from it, what links to what, the team step types
   each uses, skill coverage, and candidates that look alike across checklists, each with its reason. Read-only; prints
   flightdeck-read/2 with SCHEMA2.library. What couldn't be read is a problem (exit 4) and in completeness.unread, never
   "nothing similar". With --process, only what concerns that process: its checklists, the links to and from it, the
   overlaps it's in and the step types it uses. */
async function libraryMain(argv) {
  const VAL = ['--process'], args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VAL.indexOf(argv[i - 1]) >= 0));
  let eng = null;
  const C2 = 2, appOf = () => (eng ? eng.version : versionOf(app()) || '');
  const failOut = (kind, why, problems, code) => { const F = eng ? eng.PF.appjson : null, json = F ? F.failure(appOf(), kind, why, problems || [], C2) : { contract: 'flightdeck-read/2', app: appOf(), error: { kind, why }, problems: [] }; return { out: JSON.stringify(json, null, 2), code: code || EXIT.error }; };
  const usage = (why) => failOut('usage', why);
  const pi = argv.indexOf('--process'), proc = pi >= 0 ? argv[pi + 1] : null;
  if (pi >= 0 && (!proc || proc.startsWith('--') || !PROC_ID.test(proc))) return usage('say which process after --process (lowercase letters, numbers and dashes).');
  const unknown = argv.filter((a) => a.startsWith('--') && ['--json', '--process'].indexOf(a) < 0);
  if (unknown.length) return usage('library inspect doesn\'t take ' + unknown.join(', ') + '.');
  if (!argv.includes('--json')) return usage('flightdeck library prints JSON. Add --json.');
  if (args[1] !== 'inspect' || !args[2] || args[3]) return usage('say the team folder, for example: flightdeck library inspect <team folder> --json');
  let dir;
  try { eng = loadEngine(); dir = folderArg(args[2], 'library inspect'); } catch (e) { return failOut('failed', e.message); }
  const PF = eng.PF, A = PF.appjson, ra = readAdapter(dir, { maxBytes: READ_MAX }), L = PF.repo.ledger(PF.repo.readOnly(ra, 'Reading the library'));
  const everything = () => allProblems(PF, L, ra);
  try {
    const d = await PF.repo.loadAll(dependsOn(L.fs, ['publications', 'maps/drafts', 'step-types', 'skills', 'skill-registrations']), { readOnly: true, explain: true, deep: true, registrations: true });
    const failed = d.failed || {};
    const PARTS = { drafts: 'maps/drafts', publications: 'publications', 'step types': 'step-types', skills: 'skills' };
    Object.keys(PARTS).forEach((k) => { if (k in failed && !L.problems().some((x) => x.path === PARTS[k] || x.path.indexOf(PARTS[k] + '/') === 0)) L.note(PARTS[k], /newer/.test(failed[k]) ? 'newer' : 'unreadable', failed[k]); });
    (d.processes || []).forEach((p) => p.pubs.filter((x) => !x.ok && !x._readFailed).forEach((x) => { const k = A.pubProblem(x); L.note('publications/' + p.process + '/' + x.folder + '/', k.kind, k.why); }));
    /* A draft too big or that failed to read is named, never left out as if the process had no draft. */
    (d.unreadable || []).forEach((x) => { if (x && x.draft && !L.problems().some((y) => y.path === x.path)) L.note(x.path, 'unreadable', x.path + ' ' + x.why + '.'); });
    const entries = PF.library.entriesOf(d);
    /* Step types: a file that can't be used, one from a newer Flightdeck, and each past the 100 read, as draft check names them. */
    if (!('step types' in failed)) {
      ((d.stepTypes || {}).errors || []).forEach((x) => { const at = 'step-types/' + x.file; if (!L.problems().some((y) => y.path === at)) L.note(at, 'malformed', at + ': ' + x.errors.join('; ') + '.'); });
      ((d.stepTypes || {}).refused || []).forEach((r) => L.note(r.path, 'newer', r.why));
      PF.publish.excludedOf({ stepTypes: d.stepTypes }).forEach((x) => L.note(x.path, x.kind, x.why));
    }
    /* Versions that clash at the top leave a checklist out (PF.library.inspect says so too). */
    entries.forEach((e) => {
      const top = e.latest && e.latest.info ? +e.latest.info.version || 0 : 0, clash = (e.clashes || []).filter((n) => n >= top);
      if (clash.length) L.note('publications/' + e.id + '/', 'conflict', 'More than one version is numbered v' + clash[0] + ', so which one new runs use can\'t be told.');
    });
    /* A draft with a line it doesn't understand is read as far as it goes (PF.library.inspect) and named here. */
    entries.forEach((e) => {
      if (!e.draft || !(e.draftChanged || !e.latest)) return;
      const errs = PF.map.parse(e.draft.md).errors, at = 'maps/drafts/' + e.draft.file;
      if (errs.length && !L.problems().some((x) => x.path === at)) L.note(at, 'malformed', at + ' line ' + errs[0].line + ': ' + errs[0].msg + (errs.length > 1 ? ' (and ' + (errs.length - 1) + ' more)' : ''));
    });
    /* Skill registrations that couldn't be read: a file, or a skill with a revision that can't be (no revision is current). */
    (d.skills || []).forEach((x) => {
      if (!(x.errors || []).length || !x.file || (x.skill && !x.refused)) return;
      const at = x.refused && x.name ? 'skill-registrations/' + x.name + '/' : /^skill(s|-registrations)\//.test(x.file) ? x.file : 'skills/' + x.file;
      if (!L.problems().some((y) => y.path === at)) L.note(at, x.newer ? 'newer' : 'unreadable', x.errors[0]);
    });
    const problems = everything();
    const unread = problems.filter((x) => /^(publications|maps\/drafts|step-types|skills|skill-registrations)(\/|$)/.test(x.path))
      .map((x) => ({ process: /^publications\//.test(x.path) ? x.path.split('/')[1] || null : /^maps\/drafts\//.test(x.path) ? (entries.filter((e) => e.draft && 'maps/drafts/' + e.draft.file === x.path)[0] || {}).id || null : null, path: x.path, why: x.why }));
    if (proc && !entries.some((e) => e.id === proc) && !unread.length) return failOut('not-found', 'There\'s no checklist "' + proc + '" in the team folder, published or drafted.', problems, EXIT.notFound);
    let lib = PF.library.inspect(entries, unread, { types: (d.stepTypes || {}).types || {} });
    if (proc) {
      const linked = lib.checklists.filter((c) => c.process === proc);
      lib = { checklists: linked, usedBy: lib.usedBy.filter((e) => e.process === proc || e.by.process === proc),
        overlaps: lib.overlaps.filter((o) => o.items.some((x) => x.process === proc)),
        stepTypes: lib.stepTypes.filter((t) => t.usedBy.some((u) => u.process === proc)), completeness: lib.completeness };
    }
    const e = A.envelope(eng.version, new Date().toISOString(), problems, lib, C2);
    return { out: JSON.stringify(e, null, 2), code: e.complete ? 0 : EXIT.partial };
  } catch (e) {
    return failOut('failed', e instanceof Refused ? e.message : 'The team folder couldn\'t be read: ' + (e && e.message || String(e)), everything());
  }
}
async function draftMain(argv) {
  const VAL = ['--session', '--expect', '--from', '--base', '--label', '--by', '--note'], val = {};
  const args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VAL.indexOf(argv[i - 1]) >= 0));
  const sub = args[1], usage = (why) => draftFail(null, 'usage', why);
  if (sub === 'check') return draftCheck(argv);
  for (const f of VAL) {
    const i = argv.indexOf(f);
    if (i < 0) continue;
    if (argv[i + 1] == null || (argv[i + 1].startsWith('--') && argv[i + 1] !== '-')) return usage('say what goes after ' + f + '.');
    val[f] = argv[i + 1];
  }
  if (['read', 'save', 'propose'].indexOf(sub) < 0) return usage('say read, save, propose or check, for example: flightdeck draft read <team folder> <process> --json');
  if (!argv.includes('--json')) return usage('flightdeck draft prints JSON. Add --json.');
  const proc = args[3];
  if (!proc || !PROC_ID.test(proc)) return usage('a process ID is lowercase letters, numbers and dashes, for example: flightdeck draft ' + sub + ' <team folder> release --json');
  if (val['--session'] != null && !/^[a-z0-9][a-z0-9-]{0,59}$/.test(val['--session'])) return usage('--session is lowercase letters, numbers and dashes, like the one draft read gave.');
  let eng, dir;
  try { eng = loadEngine(); dir = folderArg(args[2], 'draft ' + sub); } catch (e) { return draftFail(eng, 'failed', e.message); }
  const PF = eng.PF, PP = PF.proposals, U = PF.util, M = PF.map, now = Date.now();
  const session = val['--session'] || 's-' + U.randomId(12);
  /* The same checks the app shows, on the folder as it is now (draftInputs), through the same functions. */
  const checksOf = async (t) => { const got = await draftInputs(eng, dir, t); return { checks: got.verdict.checks, publish: got.verdict.publish, problems: got.problems }; };
  /* Every problem once: the draft's reads, then the children's. */
  const merged = (a, b) => { const seen = {}, out = []; a.concat(b).forEach((p) => { const k = p.path + '\u0000' + p.kind; if (!seen[k]) { seen[k] = true; out.push(p); } }); return out; };
  try {
    if (sub === 'read') {
      const s = await draftState(eng, dir, proc, session);
      if (!s.draft.exists && !s.versions.length && !s.judged.length) return draftFail(eng, 'not-found', 'There\'s no draft, published version or proposal for "' + proc + '" in this folder.', EXIT.notFound, s.problems);
      const pending = s.mine.filter((m) => m.pending).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
      const latest = argv.includes('--or-latest') && !s.draft.exists ? s.versions[0] : null;
      const cf = pending ? { rev: pending.rev, kind: 'proposal', ref: pending.id, text: pending.text }
        : s.draft.exists && s.draft.text != null ? { rev: s.draft.rev, kind: 'draft', ref: s.draft.path, text: s.draft.text }
          : latest ? { rev: latest.rev, kind: 'version', ref: latest.folder, text: latest.text } : { rev: PP.sha(''), kind: 'none', ref: null, text: '' };
      /* The draft is there but couldn't be read, and nothing else continues it: its text is unknown, so nothing is checked. */
      const unread = !pending && s.draft.exists && s.draft.text == null;
      const ck = unread ? { checks: { blockers: [], suggestions: [], blockerSteps: [], suggestionSteps: [] }, problems: [] } : await checksOf(cf.text), problems = merged(s.problems, ck.problems);
      const out = draftJson(eng, { process: proc, session, draft: s.draft, openIn: s.presence.openIn, mine: s.mine.map((m) => ({ id: m.id, rev: m.rev, status: m.status, text: m.text })),
        continueFrom: cf, checks: ck.checks, copies: s.copies, readAt: new Date(now).toISOString(), complete: problems.length === 0, problems });
      return { out: JSON.stringify(out, null, 2), code: out.complete ? 0 : EXIT.partial };
    }
    /* save and propose: the input and every flag are checked before anything is read or written. */
    if (!val['--expect'] || !(val['--expect'] === 'none' || PP.SHA.test(val['--expect']))) return usage('--expect is the rev you read (a SHA-256 from draft read), or none for a new draft.');
    if (!val['--from']) return usage('say where the new text is: --from <file>, or --from - to read it from standard input.');
    if (val['--label'] != null && !/^[A-Za-z0-9-]{1,40}$/.test(val['--label'])) return usage('--label is letters, numbers and dashes, up to 40.');
    if (val['--note'] != null && val['--note'].length > 200) return usage('--note is at most 200 characters.');
    const input = inputText(PF, val['--from'], 'the new text');
    if (input.why) return usage(input.why);
    const text = input.text;
    if (PP.textProcess(text) !== proc) return usage('the new text\'s process: line must say ' + proc + '.');
    let baseText = null;
    if (val['--base'] != null) { const b = inputText(PF, val['--base'], 'the --base text'); if (b.why) return usage(b.why); baseText = b.text; }
    const s = await draftState(eng, dir, proc, session);
    if (val['--by'] != null && !(s.people || []).some((p) => p.id === val['--by'])) return usage('--by names a person in people.json, like person-avery.');
    const base = PP.baseFor({ expect: val['--expect'], draft: s.draft, mine: s.mine, versions: s.versions, baseText, afterEarlier: argv.includes('--after-earlier') });
    if (base.missing) return draftFail(eng, 'missing-base', 'The text you started from isn\'t the draft, one of this session\'s proposals or a published version any more. Pass the text you read with --base, or read the draft again.');
    const operation = PP.newId(now, U.randomId(10)), at = new Date(now).toISOString();
    const result = { process: proc, session, operation, outcome: null, why: null, link: base.link, rev: PP.sha(text), file: null, ids: PP.ids(base.text, text), checks: null, warnings: [], history: null, complete: true, problems: [] };
    const ck = await checksOf(text), problems = merged(s.problems, ck.problems);
    Object.assign(result, { checks: ck.checks, complete: problems.length === 0, problems });
    if (result.ids.removed.length) result.warnings.push('This removes step or phase IDs: ' + result.ids.removed.join(', ') + '. Runs and skills that name them will need a look.');
    let why = sub === 'propose' ? 'asked' : s.presence.open ? 'open' : null;
    const draftNow = s.draft.exists ? s.draft.text : null, expectText = base.kind === 'none' || base.kind === 'version' ? null : base.text;
    if (!why && draftNow !== expectText) why = 'changed';
    if (!why) {
      try {
        if (_hooks.beforeCompare || _hooks.afterCompare) safeWrite.hooks = _hooks;
        safeWrite(dir, ['maps', 'drafts', proc + '.md'], text, expectText);
        Object.assign(result, { outcome: 'written', file: 'maps/drafts/' + proc + '.md' });
      } catch (e) { if (!(e instanceof Changed)) throw e; why = 'changed'; }
      finally { delete safeWrite.hooks; }
      if (result.outcome === 'written') {
        try {
          const hdir = 'history/drafts/' + proc, before = expectText == null ? null : U.hash(expectText);
          let seen = null;
          if (before) { const h = await PF.repo.loadEditHistory(readAdapter(dir, { maxBytes: READ_MAX }), hdir, before); const e = h.items.filter((x) => x.entry && x.entry.to === before)[0]; seen = e ? e.entry.id : null; }
          const line = PF.timeline.histLine({ kind: 'draft-edit', id: operation, process: proc, writer: operation, seq: 1, by: val['--by'] || '', at, from: before, to: U.hash(text), seen,
            before: expectText == null ? '' : expectText, after: text, source: 'agent', units: [val['--note'] || 'Changed by your AI assistant'], items: [] });
          writeNew(dir, ['history', 'drafts', proc, 'agent-' + operation + '.jsonl'], JSON.stringify(line) + '\n');
          result.history = { written: true };
        } catch (e) { result.history = { written: false, why: e.message }; }
        /* It continued from this session's own pending proposal: that one is replaced by what was just written, so a
           decision says so (written once, named for this operation) and nothing offers it again. */
        if (base.replaces) {
          try {
            const set = await PF.repo.loadProposalSet(readAdapter(dir, { maxBytes: READ_MAX }), proc), st = PP.recState(set.records[base.replaces] || []);
            const old = s.mine.filter((m) => m.id === base.replaces)[0];
            const d = PP.decision({ proposal: base.replaces, proposalRev: old ? old.rev : null, writer: operation, decisionRev: st.nextRev, seen: st.seen, status: 'replaced', settles: st.open, result: { rev: PP.sha(text) }, by: val['--by'] || '', at });
            writeNew(dir, [PP.DIR, proc, d.name], JSON.stringify(d.rec, null, 2) + '\n');
          } catch (e) { result.warnings.push('Your earlier proposal ' + base.replaces + ' couldn\'t be marked as replaced (' + e.message + '). Decline it on the process page.'); }
        }
        return { out: JSON.stringify(draftJson(eng, result), null, 2), code: 0 };
      }
    }
    /* A proposal: write-once, holding its own base text, its SHA-256s and its link, measured before it's written. */
    const rec = PP.make({ id: operation, process: proc, session, label: val['--label'] || '', by: val['--by'] || '', at, app: eng.version || '', base: { kind: base.kind, ref: base.ref, text: base.text }, text, replaces: base.replaces, after: base.after, note: val['--note'] || '' });
    const json = JSON.stringify(rec, null, 2) + '\n';
    if (Buffer.byteLength(json) > PP.FILE_MAX) return draftFail(eng, 'too-big', 'This proposal would be ' + size(Buffer.byteLength(json)) + ' as a file, over the 4 MB a proposal can be. Nothing was written.');
    result.file = writeNew(dir, [PP.DIR, proc, operation + '.json'], json);
    Object.assign(result, { outcome: 'proposed', why });
    return { out: JSON.stringify(draftJson(eng, result), null, 2), code: 0 };
  } catch (e) {
    return draftFail(eng, 'failed', e instanceof Refused ? e.message : 'The team folder couldn\'t be changed: ' + (e && e.message || String(e)), EXIT.error, e && e.problems);
  }
}

/* ---------- flightdeck type list | read | save (2.14): step types through a checked write ----------
   type save compares the exact bytes it read (SHA-256), writes a complete temporary file beside the target, checks the
   folder allows hard links, compares again (bytes, then the path still names that file, then a final listing for copies),
   commits with one link (a new type) or one rename (a change), reads it back and records one history line. Like two
   Flightdeck windows in different browsers, two saves at the same instant can replace one another without either being
   told. It writes nothing but step-types/<id>.json, one history line and its own temporary files. */
const WRITE_CONTRACT = 'flightdeck-write/1';
const TYPE_INPUT_MAX = 262144, TYPE_READ_CAP = 1048576;
const NO_LINKS = ['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'];
const BIG = { bigint: true };
/* A test hook (FD._hooks), when one is set; its promise is awaited only where the caller awaits it. */
function hook(name, ...a) { const h = _hooks[name]; return h ? h(...a) : undefined; }
const thenable = (p) => !!p && typeof p.then === 'function';
const errText = (e) => (e && e.code ? e.code + (e.message && e.message.indexOf(e.code) < 0 ? ': ' + e.message : '') : (e && e.message) || String(e));
function lstatBig(p) { try { return fs.lstatSync(p, BIG); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } }
const sameNode = (a, b) => a.dev === b.dev && a.ino === b.ino;
const sameMeta = (a, b) => sameNode(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const relOf = (dir, full) => path.relative(dir, full).split(path.sep).join('/');
/* One bounded read through a descriptor: opened without following a link or blocking (a FIFO swapped in can't hang it),
   checked at once to be the regular file lstat saw (st), read in a loop into at most limit bytes, then stat'ed again (the
   snapshot). opts.cap refuses a bigger file before reading. Every descriptor is closed; a close error is a failure too. */
function readThrough(full, phase, limit, st, opts) {
  hook('beforeOpen', full, phase);
  let fd;
  try { fd = fs.openSync(full, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)); }
  catch (e) { return { fail: e.code === 'ENOENT' ? 'gone' : e.code === 'ELOOP' ? 'link' : 'error', why: errText(e), code: e.code || null }; }
  let res;
  try {
    const first = fs.fstatSync(fd, BIG);
    if (!first.isFile()) res = { fail: 'notfile', why: 'it isn\'t a regular file' };
    else if (!sameNode(first, st)) res = { fail: 'moved', why: 'it was replaced as it was opened' };
    else if (opts && opts.cap && first.size > BigInt(opts.cap)) res = { fail: 'oversized', size: Number(first.size) };
    else {
      const buf = Buffer.alloc(limit);
      let total = 0;
      while (total < limit) { const n = fs.readSync(fd, buf, total, limit - total, total); if (!n) break; total += n; hook('readChunk', full, phase, total); }
      res = { first, snap: fs.fstatSync(fd, BIG), bytes: buf.subarray(0, total), filled: total >= limit };
    }
  } catch (e) { res = { fail: 'error', why: errText(e), code: e.code || null }; }
  try { fs.closeSync(fd); } catch (e) { if (!res.fail) res = { fail: 'close', why: 'couldn\'t close ' + full + ' (' + errText(e) + ')' }; }
  return res;
}
/* A file read whole, up to the read cap, with the path checked again after the read: { state: 'bytes', bytes } or missing,
   link (a link or non-file at the path), unreadable, oversized or vanished, each with why. retry reads once more when the
   file was replaced in between. listed: the name was in the folder's listing, so a file gone before its first lstat
   vanished; it's missing only when nothing said it was there. unreadable carries the error's code. */
function readWhole(home, name, phase, retry, listed) {
  const full = path.join(home, name);
  for (let n = 0; n < (retry ? 2 : 1); n++) {
    let st;
    try { st = lstatBig(full); } catch (e) { return { state: 'unreadable', why: errText(e), code: e.code || null }; }
    if (!st) return n ? { state: 'vanished', why: 'it was removed while Flightdeck was reading it' } : listed ? { state: 'vanished', why: 'It was listed, then gone before it could be read. Try again.' } : { state: 'missing' };
    if (st.isSymbolicLink() || !st.isFile()) return { state: 'link', why: st.isSymbolicLink() ? 'it\'s a link; Flightdeck never reads through one' : 'it isn\'t a file', folder: st.isDirectory() };
    const r = readThrough(full, phase, TYPE_READ_CAP + 1, st, { cap: TYPE_READ_CAP });
    if (r.fail === 'gone') return { state: 'vanished', why: 'It was there a moment ago and was gone when it was read. Try again.' };
    if (r.fail === 'link') return { state: 'link', why: 'it\'s a link; Flightdeck never reads through one' };
    if (r.fail === 'oversized' || (!r.fail && r.filled)) return { state: 'oversized', bytes: r.fail ? r.size : r.bytes.length, why: 'it\'s over the ' + size(TYPE_READ_CAP) + ' Flightdeck reads' };
    if (r.fail === 'moved') continue;
    if (r.fail === 'close') return { state: 'unreadable', close: true, why: r.why, code: null };
    if (r.fail) return { state: 'unreadable', why: r.why, code: r.code || null };
    if (!sameMeta(r.first, r.snap)) continue;
    hook('afterSnapshot', full, phase);
    let now;
    try { now = lstatBig(full); } catch (e) { return { state: 'unreadable', why: errText(e), code: e.code || null }; }
    if (!now) return { state: 'vanished', why: 'it was removed while Flightdeck was reading it' };
    if (sameMeta(now, r.snap)) return { state: 'bytes', bytes: r.bytes };
  }
  return { state: 'vanished', why: 'it changed while Flightdeck was reading it, twice. Try again.' };
}
const IO_KIND = { unreadable: true, link: true, skipped: true, vanished: true };
const utf8ok = (b) => { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch (e) { return false; } };
/* A text file read through the ledger as the app reads it (UTF-8, bad bytes replaced, a byte-order mark dropped), with
   the replacement named: { text, size } or null. */
async function readText(L, p, max) {
  const b = await L.fs.blob(p, { maxBytes: max });
  if (!b) return null;
  const bytes = Buffer.from(await b.arrayBuffer());
  if (!utf8ok(bytes)) L.note(p, 'malformed', 'isn\'t valid UTF-8 text; Flightdeck reads it with the bad bytes replaced');
  return { text: new TextDecoder('utf-8').decode(bytes), size: bytes.length };
}
/* How many lines of one history file PF.repo.loadEditHistory rejects, counted as it counts them (the newest TL.HIST.READ
   lines looked at; too long, not JSON, or not an entry cleanEntry keeps). */
function historyRejects(TL, text, name) {
  const H = TL.HIST, lines = String(text).split('\n');
  let n = 0, seen = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (++seen > H.READ) continue;
    if (line.length > H.LINE || TL.bytes(line) > H.LINE) { n++; continue; }
    let ok = false;
    try { ok = !!TL.cleanEntry(JSON.parse(line), name); } catch (e) { ok = false; }
    if (!ok) n++;
  }
  return n;
}
/* The type commands' problem ledger: PF.repo.ledger over a read-only view of the team folder (PF.repo.readOnly), as the
   --json commands read. A step type's exact bytes are read through descriptors (readWhole), and what fails there is noted
   in it by path; drafts and history are read through its fs, so every listing or read that fails lands in it too.
   problems(): the ledger's and the adapter's (links, files too big, files that vanished), each once. */
function typeLedger(PF, dir, what) {
  const ra = dir ? readAdapter(dir, { maxBytes: READ_MAX }) : null, L = PF.repo.ledger(ra ? PF.repo.readOnly(ra, what) : {});
  const problems = () => {
    const out = L.problems(), seen = {};
    out.forEach((x) => { seen[x.path + '\u0000' + x.kind] = true; });
    if (ra) adapterProblems(ra).forEach((x) => { const k = x.path + '\u0000' + x.kind; if (!seen[k]) { seen[k] = true; out.push(x); } });
    return out;
  };
  return { fs: L.fs, note: L.note, problems };
}
const denied = (code) => code === 'EACCES' || code === 'EPERM';
/* Why a save is held because something couldn't be read, with the next step that fits the failure: access for a denial, a
   person for a file too big to compare, a sync only for a file that changed or vanished as it was read. */
function heldWhy(rel, got) {
  if (denied(got.code)) return 'Access to ' + rel + ' was denied. Ask the folder owner to check your access, then try again.';
  if (got.state === 'oversized') return rel + ' is over the ' + size(TYPE_READ_CAP) + ' Flightdeck reads, so it\'s too big to check here. Ask a person to look at it in Flightdeck.';
  if (got.state === 'vanished') return rel + ' changed or vanished while Flightdeck read it, which usually means it\'s syncing. Try again once it has synced.';
  if (got.state === 'link') return rel + ' isn\'t a file Flightdeck reads: ' + bare(got.why) + '.';
  return rel + ' couldn\'t be read (' + bare(got.why) + '). Check the folder, then try again.';
}
const bare = (t) => String(t || '').trim().replace(/[.!?]+$/, '');
const UNLISTED = 'Flightdeck couldn\'t list step-types/. Whether this type exists is unknown. Check folder access before trying again.';
/* step-types/ as listed now: every entry, and the regular .json files in the order the app's loader reads them. */
function typeListing(home) {
  const entries = fs.readdirSync(home, { withFileTypes: true });
  const names = entries.map((e) => e.name), files = entries.filter((e) => e.isFile() && /\.json$/i.test(e.name)).map((e) => e.name).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { entries, names, files };
}
function loadPosition(files, name) {
  const all = files.indexOf(name) >= 0 ? files : files.concat([name]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return all.indexOf(name) + 1;
}
/* What a step-type file is to the command (state: ok, malformed or newer, on its exact bytes) and to the app (usable: the
   app's lenient decoding, then checkCustom and name = ID, as repo.loadStepTypes reads it). */
function typeFile(PF, bytes, file) {
  const T = PF.types, bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const text = new TextDecoder('utf-8').decode(bytes);
  let utf8 = true;
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { utf8 = false; }
  const crlf = (text.match(/\r\n/g) || []).length, lf = (text.match(/\n/g) || []).length - crlf, cr = (text.match(/\r(?!\n)/g) || []).length;
  const lineEndings = !crlf && !lf && !cr ? 'none' : crlf && !lf && !cr ? 'crlf' : lf && !crlf && !cr ? 'lf' : 'mixed';
  const out = { bom, utf8, text, lineEndings, state: 'ok', def: null, appDef: null, errors: [], needs: null, usable: false, valid: false };
  let o, parsed = true;
  try { o = JSON.parse(text); } catch (e) { parsed = false; }
  const object = parsed && !!o && typeof o === 'object' && !Array.isArray(o);
  /* The app's view. */
  if (parsed) {
    let errs;
    try { errs = T.checkCustom(o); } catch (e) { errs = ['couldn\'t be read as a step type']; }
    if (!errs.length && file === o.id + '.json') { try { T.customType(o); out.usable = true; out.appDef = o; } catch (e) { out.usable = false; } }
  }
  /* The command's view. */
  if (!parsed) return Object.assign(out, { state: 'malformed', errors: [utf8 ? 'isn\'t valid JSON' : 'isn\'t valid UTF-8 text'] });
  if (!object) return Object.assign(out, { state: 'malformed', errors: ['must be a JSON object'] });
  if (o.format != null || o.features != null) {
    const env = PF.envelope.judge('flightdeck-step-type', o);
    if (!env.ok && env.kind === 'newer') { let e1; try { e1 = T.checkCustom(o)[0]; } catch (e) { e1 = ''; } return Object.assign(out, { state: 'newer', needs: env.needs || null, errors: [e1 || 'It needs a newer Flightdeck.'] }); }
  }
  out.def = o;
  let errs;
  try { errs = T.checkCustom(o).slice(); } catch (e) { errs = ['couldn\'t be read as a step type']; }
  if (!utf8) return Object.assign(out, { state: 'malformed', errors: ['isn\'t valid UTF-8 text'].concat(errs) });
  if (errs.length) return Object.assign(out, { state: 'malformed', errors: errs });
  if (file !== o.id + '.json') return Object.assign(out, { state: 'malformed', errors: ['the file name must be ' + o.id + '.json'] });
  out.valid = true;
  return out;
}
const STATE_KIND = { malformed: 'malformed', newer: 'newer', unreadable: 'unreadable', oversized: 'skipped', vanished: 'vanished', link: 'link' };
/* One file as type read and type list report it, its problem noted in the ledger. unknown: why step-types/ couldn't be
   listed (or reached), when it couldn't: the file is still read where it can be, but its position is unknown, and a file
   not found then is unreadable, never missing. Only absence nothing contradicts gives rev "none". */
function typeEntry(PF, L, home, file, files, phase, unknown) {
  const rel = 'step-types/' + file, listed = !unknown && files.indexOf(file) >= 0, pos = listed ? files.indexOf(file) + 1 : null;
  const got = home ? readWhole(home, file, phase, true, listed) : { state: 'missing' };
  const e = { state: got.state, rev: null, bytes: null, bom: null, lineEndings: null, utf8: null, text: null, def: null, errors: [], needs: null, position: pos, selected: pos == null ? null : pos <= PF.save.LIMIT, usable: pos == null ? null : false };
  if (got.state === 'missing' && unknown) { L.note(rel, 'unreadable', unknown); return Object.assign(e, { state: 'unreadable', errors: [unknown] }); }
  if (got.state === 'missing') return Object.assign(e, { rev: 'none', position: null, selected: null, usable: null });
  if (got.state !== 'bytes') {
    L.note(rel, STATE_KIND[got.state], got.why);
    return Object.assign(e, { bytes: got.state === 'oversized' ? got.bytes : null, errors: got.why ? [got.why] : [] });
  }
  const f = typeFile(PF, got.bytes, file);
  Object.assign(e, { state: f.state, rev: sha256(got.bytes), bytes: got.bytes.length, bom: f.bom, lineEndings: f.lineEndings, utf8: f.utf8, text: f.text, def: f.state === 'newer' ? null : f.def, errors: f.errors, needs: f.needs });
  if (pos != null) e.usable = e.selected && f.usable;
  if (f.state !== 'ok') L.note(rel, STATE_KIND[f.state], f.errors[0] || '');
  return e;
}
function typeFail(eng, kind, why) { return { out: JSON.stringify(eng.PF.appjson.failure(eng.version, kind, why, [], 2), null, 2), code: EXIT.error }; }
async function typeRead(eng, argv, args) {
  const PF = eng.PF, AJ = PF.appjson, T = PF.types, sub = args[1];
  const extra = argv.filter((a) => a.startsWith('--') && a !== '--json');
  if (extra.length) return typeFail(eng, 'usage', 'type ' + sub + ' doesn\'t take ' + extra[0] + '.');
  if (!argv.includes('--json')) return typeFail(eng, 'usage', 'flightdeck type ' + sub + ' prints JSON. Add --json.');
  const id = args[3];
  if (sub === 'read' && (!id || !T.ID.test(id) || id.length > T.ID_MAX)) return typeFail(eng, 'usage', 'a step type ID is lowercase letters, numbers, dashes and dots, like deploy.check: flightdeck type read <team folder> <id> --json');
  if (args.length > (sub === 'read' ? 4 : 3)) return typeFail(eng, 'usage', 'type ' + sub + ' takes ' + (sub === 'read' ? 'a team folder and an ID' : 'a team folder') + ', nothing else.');
  let dir;
  try { dir = folderArg(args[2], 'type ' + sub); } catch (e) { return typeFail(eng, 'failed', e.message); }
  const L = typeLedger(PF, dir, 'Reading step types'), readAt = new Date().toISOString();
  let home = null, unknown = null, listing = { names: [], files: [], entries: [] };
  try { home = folders(dir, ['step-types'], false); } catch (e) { L.note('step-types', 'link', e.message); unknown = bare(e.message) + '. Whether this type exists is unknown.'; }
  if (home) { try { listing = typeListing(home); } catch (e) { L.note('step-types', 'unreadable', 'couldn\'t be listed (' + errText(e) + ')'); unknown = UNLISTED; } }
  const done = (data) => { const env = AJ.envelope(eng.version, readAt, L.problems(), data, 2); return { out: JSON.stringify(env, null, 2), code: env.complete ? 0 : EXIT.partial }; };
  if (sub === 'read') {
    const file = id + '.json', e = typeEntry(PF, L, home, file, listing.files, 'read', unknown);
    return done({ type: Object.assign({ id, path: 'step-types/' + file }, e) });
  }
  const S = PF.save, rows = [], other = [];
  for (const file of listing.files) {
    const e = typeEntry(PF, L, home, file, listing.files, 'list', null);
    /* A listed type it's a copy of first, else the name it would be a copy of (the original may be gone). */
    const base = listing.names.filter((n) => n !== file && /\.json$/i.test(n) && S.copiesOf(n, [file]).length)[0] || S.copyBase(file);
    rows.push({ file, id: e.def && typeof e.def.id === 'string' ? e.def.id : null, state: e.state, rev: e.rev, kind: 'file', position: e.position, selected: e.selected, usable: e.usable,
      copyOf: base && /\.json$/i.test(base) && T.ID.test(base.slice(0, -5).toLowerCase()) ? base : null, errors: e.errors });
  }
  listing.entries.filter((x) => !x.isFile() && /\.json$/i.test(x.name)).sort((a, b) => (a.name < b.name ? -1 : 1)).forEach((x) => {
    const link = x.isSymbolicLink();
    L.note('step-types/' + x.name, link ? 'link' : 'unusable', link ? 'it\'s a link; Flightdeck never reads through one' : 'it isn\'t a file');
    other.push({ file: x.name, id: null, state: 'link', rev: null, kind: link ? 'link' : 'folder', position: null, selected: null, usable: null, copyOf: null, errors: [] });
  });
  return done({ types: rows.concat(other), limit: S.LIMIT, count: listing.files.length });
}
/* T: the new bytes in an exclusive temporary file beside the target, written in full, flushed, closed and read back. The
   name never ends in .json, so no loader, copy check or count sees it. */
function tempBeside(home, name, data) {
  const tmp = path.join(home, '.' + name + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp');
  let fd = null, ours = null;
  try {
    fd = fs.openSync(tmp, 'wx');
    ours = fs.fstatSync(fd, BIG);
    for (let off = 0; off < data.length;) { const n = fs.writeSync(fd, data, off, data.length - off); if (!(n > 0)) throw new Error('the disk accepted no more bytes'); off += n; }
    fs.fsyncSync(fd);
    const c = fd; fd = null;
    try { fs.closeSync(c); } catch (e) { throw new Error('couldn\'t close ' + tmp + ' (' + errText(e) + ')'); }
    const back = readThrough(tmp, 'T', data.length + 1, ours, null);
    if (back.fail) throw new Error('the temporary file couldn\'t be read back (' + back.why + ')');
    if (back.filled || !back.bytes.equals(data)) throw new Error('the temporary file didn\'t read back as written');
    return { tmp, ours };
  } catch (e) {
    if (fd !== null) try { fs.closeSync(fd); } catch (err) { /* the write already failed */ }
    const x = new Error('couldn\'t write the new file (' + errText(e) + ')');
    x.tmp = ours ? tmp : null; x.ours = ours;
    throw x;
  }
}
/* Remove a temporary file, only while it's still the one this process made. Returns the error, or null. */
function removeOurs(full, ours, atUnlink) {
  try {
    const st = lstatBig(full);
    if (!st || st.isSymbolicLink() || !sameNode(st, ours)) return null;
    if (atUnlink) hook('atUnlink', full);
    fs.unlinkSync(full);
    return null;
  } catch (e) { return errText(e); }
}
/* P: link the temporary file to a second name and remove it, before the target is touched. */
function probeLinks(tmp) {
  const probe = tmp.replace(/\.tmp$/, '.probe');
  try { fs.linkSync(tmp, probe); } catch (e) { return NO_LINKS.indexOf(e.code) >= 0 ? { refused: 'no-links', why: errText(e) } : { failed: true, why: errText(e) }; }
  try { fs.unlinkSync(probe); } catch (e) { return { failed: true, why: 'the check\'s second name couldn\'t be removed (' + errText(e) + ')', left: probe }; }
  return null;
}
/* A new file, created once (the history line): T, P, then one link that never replaces anything. */
function createOnce(dir, parts, data) {
  const res = { commit: 'no', why: null, left: [], leftWhy: [] };
  let home, t;
  try { home = folders(dir, parts.slice(0, -1), true); } catch (e) { res.why = e.message; return res; }
  const target = path.join(home, parts[parts.length - 1]);
  try { t = tempBeside(home, parts[parts.length - 1], data); } catch (e) { res.why = e.message; if (e.tmp) { const w = removeOurs(e.tmp, e.ours); if (w) { res.left.push(e.tmp); res.leftWhy.push(w); } } return res; }
  const p = probeLinks(t.tmp);
  if (p) { res.why = p.why; if (p.left) { res.left.push(p.left); res.leftWhy.push(p.why); } }
  else {
    try {
      if (lstatBig(target)) res.why = 'it\'s already there';
      else { fs.linkSync(t.tmp, target); res.commit = 'yes'; }
    } catch (e) { if (e.code === 'EEXIST') res.why = 'it\'s already there'; else { res.commit = 'unknown'; res.why = errText(e); } }
  }
  const w = removeOurs(t.tmp, t.ours);
  if (w) { res.left.push(t.tmp); res.leftWhy.push(w); }
  return res;
}
/* B: does the path still name our file, holding our bytes, unchanged while it was read? (design 1.4b) */
function observeOther(target) {
  try {
    const st = lstatBig(target);
    if (!st) return { now: null, kind: 'vanished', why: 'it was gone when Flightdeck looked at what replaced it' };
    if (st.isSymbolicLink() || !st.isFile()) return { now: null, kind: 'link', why: 'a folder or a link is there now' };
    const r = readThrough(target, 'observe', TYPE_READ_CAP + 1, st, { cap: TYPE_READ_CAP });
    if (r.fail === 'oversized' || (!r.fail && r.filled)) return { now: null, kind: 'skipped', why: 'what replaced it is over the ' + size(TYPE_READ_CAP) + ' Flightdeck reads' };
    if (r.fail === 'gone' || r.fail === 'moved') return { now: null, kind: 'vanished', why: 'what replaced it changed again as it was read' };
    if (r.fail) return { now: null, kind: r.fail === 'link' || r.fail === 'notfile' ? 'link' : 'unreadable', why: r.why };
    const fin = lstatBig(target);
    if (!sameMeta(r.first, r.snap) || !fin || !sameMeta(fin, r.snap)) return { now: null, kind: 'vanished', why: 'it changed while Flightdeck was reading it' };
    return { now: sha256(r.bytes), kind: null, why: null };
  } catch (e) { return { now: null, kind: 'unreadable', why: errText(e) }; }
}
function readBack(target, ours, data) {
  let st;
  try { st = lstatBig(target); } catch (e) { return { back: 'unreadable', now: null, kind: 'unreadable', why: errText(e) }; }
  if (!st) return { back: 'missing', now: null, why: null };
  if (st.isSymbolicLink() || !st.isFile()) return { back: 'unreadable', now: null, kind: 'link', why: 'a folder or a link is there now' };
  if (!sameNode(st, ours)) return Object.assign({ back: 'other' }, observeOther(target));
  const r = readThrough(target, 'B', data.length + 1, st, null);
  if (r.fail === 'gone') return { back: 'missing', now: null, why: null };
  if (r.fail === 'moved') return Object.assign({ back: 'other' }, observeOther(target));
  if (r.fail) return { back: 'unreadable', now: null, kind: 'unreadable', why: r.why };
  hook('afterSnapshot', target, 'B');
  let fin;
  try { fin = lstatBig(target); } catch (e) { return { back: 'unreadable', now: null, kind: 'unreadable', why: errText(e) }; }
  if (!fin) return { back: 'missing', now: null, why: null };
  if (!sameNode(fin, ours)) return Object.assign({ back: 'other' }, observeOther(target));
  const len = BigInt(data.length), stable = sameMeta(r.first, r.snap) && sameMeta(fin, r.snap);
  if (r.filled || !r.bytes.equals(data) || r.snap.size !== len || fin.size !== len) return stable ? Object.assign({ back: 'other' }, observeOther(target)) : { back: 'other', now: null, kind: 'vanished', why: 'it changed while Flightdeck was reading it back' };
  if (!stable) return { back: 'unstable', now: null, kind: 'vanished', why: 'it changed while Flightdeck was reading it back' };
  return { back: 'same', now: sha256(data), why: null };
}
/* --from's bytes, never more than limit + 1 read (design D5): standard input (-), or a regular file opened without
   blocking (a FIFO or a device is refused, never waited on or read without end). { bytes, over, size } or { usage }. */
function boundedInput(file, limit) {
  let fd = 0, own = false, size = null;
  try {
    if (file !== '-') {
      fd = fs.openSync(expand(file), fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0)); own = true;
      const st = fs.fstatSync(fd);
      if (!st.isFile()) return { usage: '--from is a file with the definition, or - for standard input; ' + file + ' isn\'t a regular file.' };
      if (st.size > limit) return { bytes: null, over: true, size: st.size };
    }
    const buf = Buffer.alloc(limit + 1);
    let total = 0, waits = 0;
    while (total < buf.length) {
      let n;
      try { n = fs.readSync(fd, buf, total, buf.length - total, own ? total : null); } catch (e) {
        if (e.code === 'EAGAIN' && !own && waits++ < 6000) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); continue; }
        if (e.code === 'EOF') break;
        throw e;
      }
      if (!n) break;
      total += n;
    }
    if (total > limit) return { bytes: null, over: true, size };
    return { bytes: buf.subarray(0, total), over: false, size: total };
  } catch (e) { return { usage: 'couldn\'t read --from (' + errText(e) + ').' }; }
  finally { if (own) try { fs.closeSync(fd); } catch (e) { /* only read */ } }
}
/* The new definition from --from: at most 256 KB of strict UTF-8 (a leading byte-order mark dropped), no key twice in one
   object, no __proto__, constructor or prototype key, one JSON object, the ID it's saved as, checkCustom, then formatWhy. */
function typeInput(PF, file, id) {
  const T = PF.types, S = PF.save;
  const bad = (why, errors) => ({ invalid: why, errors: errors || [why] });
  const got = boundedInput(file, TYPE_INPUT_MAX);
  if (got.usage) return { usage: got.usage };
  const buf = got.bytes;
  if (got.over) return bad('the definition is ' + (got.size != null ? got.size + ' bytes' : 'more than ' + TYPE_INPUT_MAX + ' bytes') + '; a step type is at most ' + TYPE_INPUT_MAX + ' bytes (256 KB) of UTF-8');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return bad('the definition isn\'t valid UTF-8 text'); }
  let def;
  try { def = JSON.parse(text); } catch (e) { return bad('the definition isn\'t valid JSON (' + e.message + ')'); }
  if (!def || typeof def !== 'object' || Array.isArray(def)) return bad('must be a JSON object');
  const dup = S.duplicateKeys(text);
  if (dup !== null) return bad('"' + dup + '" appears twice in one object; JSON keeps only the last, so say it once');
  if (def.id !== id) return { usage: 'the definition\'s "id" must be ' + id + ', the ID it\'s saved as.' };
  /* checkCustom first, so a reserved name gets the reader's own words (a shared rule); then the keys it doesn't look at. A
     value the checks can't even read (a name that's an object with no usable text, say) is invalid too, never a crash. */
  let data;
  try {
    const errs = T.checkCustom(def).slice();
    if (errs.length) return bad(errs[0], errs);
    const odd = S.oddKeys(def);
    if (odd !== null) return bad('"' + odd + '" can\'t be a key in a step type');
    const fw = T.formatWhy(def);
    if (fw) return bad(fw);
    data = Buffer.from(T.fileText(def), 'utf8');
  } catch (e) { return bad('it couldn\'t be read as a step type: a name, label or option isn\'t plain text or a list where one is expected'); }
  if (data.length > TYPE_INPUT_MAX) return bad('the saved file would be ' + data.length + ' bytes; a step type is at most ' + TYPE_INPUT_MAX + ' bytes (256 KB)');
  return { def, data };
}
/* A flightdeck-write/1 answer with nothing done yet: every field, written false. */
function writeShell(app, rel, outcome, error, words, now) {
  return { contract: WRITE_CONTRACT, app, command: 'type save', path: rel, operation: null, outcome, written: false,
    rev: { expected: null, before: null, after: null, now: null }, back: null, load: null, existing: null, appLoads: null,
    checks: { errors: [], warnings: [], omitted: { before: null, after: null } }, askedBy: null, history: null, cleanup: null, error, words, readAt: new Date(now || Date.now()).toISOString(), complete: true, problems: [] };
}
async function typeSave(eng, argv, args, val) {
  const PF = eng.PF, S = PF.save, T = PF.types, U = PF.util, TL = PF.timeline, now = Date.now();
  const id = args[3], name = id + '.json', rel = 'step-types/' + name, idOk = !!id && T.ID.test(id) && id.length <= T.ID_MAX;
  const out = writeShell(eng.version || '', idOk ? rel : null, '', null, '', now);
  const left = [], leftWhy = [];
  let dir = null, L = typeLedger(PF, null);
  /* Every answer goes through PF.save.settle and PF.save.words. */
  const finish = (f) => {
    if (dir && left.length) out.cleanup = { leftover: left.map((p) => relOf(dir, p)), why: leftWhy.join('; ') };
    const s = S.settle({ refused: f.refused || null, commit: f.commit || 'no', back: f.back || null, history: f.history || null, cleanup: out.cleanup, load: out.load });
    out.outcome = s.outcome; out.written = s.written; out.back = s.back;
    if (s.history) out.history = { path: f.historyPath, written: s.history.written, why: s.history.why };
    const why = f.refused ? f.refused.why || '' : f.why || '';
    out.words = S.words(s.outcome, { kind: s.kind, path: rel, why, copies: f.refused && f.refused.copies, needs: f.refused && f.refused.needs, load: out.load, history: s.history, cleanup: out.cleanup, back: s.back, dryRun: s.outcome === 'checked' });
    out.error = s.kind ? { kind: s.kind, why: why || out.words } : null;
    out.problems = L.problems(); out.complete = out.problems.length === 0;
    return { out: JSON.stringify(out, null, 2), code: s.exit };
  };
  const refuse = (outcome, kind, why, more) => finish({ refused: Object.assign({ outcome, kind, why }, more || {}) });
  const usage = (why) => refuse('refused', 'usage', why);
  /* Flags first: nothing is read before every one checks out. */
  const VAL = ['--expect', '--from', '--asked-by', '--note'], FLAGS = ['--json', '--dry-run'];
  for (let i = 0; i < argv.length; i++) {
    if (VAL.indexOf(argv[i]) >= 0) { i++; continue; }
    if (argv[i].startsWith('--') && FLAGS.indexOf(argv[i]) < 0) return usage('type save doesn\'t take ' + argv[i] + '.');
  }
  if (!argv.includes('--json')) return usage('flightdeck type save prints JSON. Add --json.');
  if (!idOk) return usage('a step type ID is lowercase letters, numbers, dashes and dots, like deploy.check: flightdeck type save <team folder> <id> --expect <rev|none> --from <file> --json');
  if (args.length > 4) return usage('type save takes a team folder and an ID, nothing else.');
  for (const f of VAL) if (argv.filter((a) => a === f).length > 1) return usage('say ' + f + ' once.');
  for (const f of VAL) if (argv.indexOf(f) >= 0 && val[f] == null) return usage('say what goes after ' + f + '.');
  const expect = val['--expect'];
  if (expect == null || !(expect === 'none' || /^[0-9a-f]{64}$/.test(expect))) return usage('--expect is the rev type read gave (a SHA-256), or exactly none when type read said missing.');
  out.rev.expected = expect;
  if (val['--from'] == null) return usage('say where the definition is: --from <file>, or --from - to read it from standard input.');
  const by = val['--asked-by'];
  if (by != null && (by.length < 1 || by.length > 80 || /[\u0000-\u001f\u007f]/.test(by))) return usage('--asked-by is a person ID from people.json, like person-avery: 1 to 80 characters, no control characters.');
  if (val['--note'] != null && val['--note'].length > 200) return usage('--note is at most 200 characters.');
  const input = typeInput(PF, val['--from'], id);
  if (input.usage) return usage(input.usage);
  if (input.invalid) { out.checks.errors = input.errors; return refuse('refused', 'invalid', input.invalid); }
  const def = input.def, data = input.data, dryRun = argv.includes('--dry-run');
  out.rev.after = sha256(data);
  try { dir = folderArg(args[2], 'type save'); } catch (e) { return refuse('failed', 'failed', e.message); }
  L = typeLedger(PF, dir, 'Saving a step type');
  out.operation = PF.proposals.newId(now, U.randomId(10));
  const historyPath = 'history/step-types/' + id + '/agent-' + out.operation + '.jsonl';
  try {
    /* R1: the listing, the target's exact bytes, and who asked. */
    let home;
    try { home = folders(dir, ['step-types'], false); } catch (e) { L.note('step-types', 'link', e.message); return refuse('failed', 'failed', e.message); }
    let listing = { names: [], files: [], entries: [] }, unlisted = null;
    if (home) {
      try { listing = typeListing(home); } catch (e) {
        unlisted = denied(e.code) ? heldWhy('step-types/', { code: e.code }) : 'Flightdeck couldn\'t list step-types/ (' + errText(e) + '), so whether this type exists is unknown. Check folder access before trying again.';
        L.note('step-types', 'unreadable', 'couldn\'t be listed (' + errText(e) + ')');
      }
    }
    const got = home ? readWhole(home, name, 'R1', false, !unlisted && listing.files.indexOf(name) >= 0) : { state: 'missing' };
    let seen, file = null, seenBytes = null;
    if (got.state === 'link') { L.note(rel, 'link', got.why); return refuse('failed', 'failed', rel + ' isn\'t a file Flightdeck can save over: ' + got.why + '.'); }
    /* A descriptor that won't close before the commit is a failure, never a hold (design 1.4). */
    if (got.close) { L.note(rel, 'unreadable', got.why); return refuse('failed', 'failed', got.why); }
    if (got.state === 'missing') { seen = { state: 'missing', rev: null }; out.existing = 'missing'; }
    else if (got.state === 'bytes') {
      seenBytes = got.bytes; file = typeFile(PF, got.bytes, name);
      seen = { state: 'bytes', rev: sha256(got.bytes) }; out.rev.before = seen.rev; out.existing = file.state;
      /* What's there is named whatever happens next: a malformed file this save repairs, or a newer one it refuses. */
      if (file.state !== 'ok') L.note(rel, STATE_KIND[file.state], file.errors[0] || '');
      const pos = listing.files.indexOf(name) >= 0 ? listing.files.indexOf(name) + 1 : null;
      out.appLoads = pos != null && pos <= S.LIMIT && file.usable;
    } else {
      L.note(rel, STATE_KIND[got.state], got.why);
      seen = { state: 'unreadable', rev: null, why: heldWhy(rel, got) };
    }
    const asked = { required: false, held: '', verdict: '' };
    if (by != null) {
      /* Listed at the top of the folder first, so a people.json gone as it's read is held, never taken as no people. */
      let top = null, topWhy = null;
      try { top = fs.readdirSync(dir); } catch (e) { topWhy = e; }
      const p = topWhy ? null : readWhole(dir, 'people.json', 'people', false, top.indexOf('people.json') >= 0);
      if (topWhy) {
        L.note('people.json', 'unreadable', 'the team folder couldn\'t be listed (' + errText(topWhy) + '), so whether people.json is there is unknown');
        asked.held = 'Who asked can\'t be checked. ' + (denied(topWhy.code) ? heldWhy('the team folder', { code: topWhy.code }) : 'Flightdeck couldn\'t list the team folder (' + errText(topWhy) + '). Check folder access before trying again.');
      } else if (p.close) { L.note('people.json', 'unreadable', p.why); return refuse('failed', 'failed', p.why); }
      else if (p.state === 'missing') asked.verdict = S.asked([], by, 'person');
      else if (p.state !== 'bytes') { L.note('people.json', STATE_KIND[p.state], p.why); asked.held = 'Who asked can\'t be checked. ' + heldWhy('people.json', p); }
      else {
        let doc;
        try { doc = JSON.parse(new TextDecoder('utf-8').decode(p.bytes)); } catch (e) { doc = undefined; }
        if (doc === undefined) { L.note('people.json', 'malformed', 'isn\'t valid JSON'); asked.held = 'people.json isn\'t valid JSON, so who asked can\'t be checked.'; }
        else if (!PF.people.verdict(doc).ok) { L.note('people.json', 'newer', PF.people.verdict(doc).why); asked.held = 'people.json was made with a newer Flightdeck, so who asked can\'t be checked.'; }
        else {
          /* What reading it drops or changes is named as the reading commands name it: bad bytes replaced, entries without
             a text ID and name, names cut to 60. */
          if (!utf8ok(p.bytes)) L.note('people.json', 'malformed', 'isn\'t valid UTF-8 text; Flightdeck reads it with the bad bytes replaced');
          const pw = peopleWhy({ hash: '', doc });
          if (pw) L.note('people.json', 'malformed', pw);
          const people = PF.people.clean(doc);
          asked.verdict = S.asked(people, by, 'person');
          if (!asked.verdict) { const me = people.filter((x) => x.id === by)[0]; out.askedBy = { id: by, name: me.name }; }
        }
      }
    }
    { const p = hook('afterRead', home ? path.join(home, name) : path.join(dir, 'step-types', name)); if (thenable(p)) await p; }
    /* Warnings, never refusals; the history line built before any file is made (design 1.6). */
    const W = out.checks.warnings, oldDef = file && file.state === 'ok' ? file.def : null;
    /* What the app loads now (a malformed file it still reads leniently included) is what drafts depend on; oldDef, only a
       valid file, is what history keeps. */
    const depDef = oldDef || (file && file.usable ? file.appDef : null);
    if (file && file.state === 'malformed') W.push(rel + ' is malformed (' + (file.errors[0] || 'it isn\'t a step type Flightdeck can use') + '); this save repairs it.');
    T.unusedKeys(def).forEach((k) => W.push(k + ' isn\'t part of a step type Flightdeck reads; its editor drops it on its next save.'));
    if (T.markerWhy(def)) W.push(T.markerWhy(def));
    /* Drafts are read only when the change removes a field or evidence, through the ledger: a listing or a draft that
       fails is a problem, and the warnings say the check is incomplete. */
    const gone = T.removed(depDef, def), under = (d) => L.problems().some((x) => x.path === d || x.path.indexOf(d + '/') === 0);
    if (depDef && (gone.fields.length || gone.evidence.length)) {
      const drafts = [], DD = 'maps/drafts';
      let items = [];
      try { items = await L.fs.list(DD); } catch (e) { items = []; /* named in the ledger */ }
      for (const i of items) {
        if (i.kind !== 'file' || !/\.md$/i.test(i.name)) continue;
        try { const f = await readText(L, DD + '/' + i.name, U.DRAFT_BYTES); if (f) drafts.push({ process: i.name.replace(/\.md$/i, ''), text: f.text }); } catch (e) { /* named in the ledger */ }
      }
      T.inUse(depDef, def, drafts).forEach((w) => W.push(w));
      if (L.problems().some((x) => IO_KIND[x.kind] && (x.path === DD || x.path.indexOf(DD + '/') === 0))) W.push('Couldn\'t check drafts in maps/drafts/. Check them for uses of the removed fields before calling this change complete.');
    }
    const omitted = out.checks.omitted, appText = seenBytes ? new TextDecoder('utf-8').decode(seenBytes) : null, from = appText == null ? null : U.hash(appText);
    if (file && file.state !== 'ok') omitted.before = 'invalid';
    let seenId = null;
    if (from) {
      const HD = 'history/step-types/' + id;
      /* Every file the reader reads is kept, so a line it rejects (not JSON, too long, a newer kind) is named by its file. */
      const texts = {}, hfs = Object.assign({}, L.fs, { read: (p2, o) => readText(L, p2, (o && o.maxBytes) || READ_MAX).then((f) => { if (f) texts[p2] = f.text; return f; }) });
      try {
        const h = await PF.repo.loadEditHistory(hfs, HD, from); const e = h.items.filter((x) => x.entry && x.entry.to === from)[0]; seenId = e ? e.entry.id : null;
        if (h.bad) Object.keys(texts).sort().forEach((p2) => { const n = historyRejects(TL, texts[p2], path.posix.basename(p2)); if (n) L.note(p2, 'malformed', n + ' line' + (n === 1 ? '' : 's') + ' Flightdeck couldn\'t read (not a history line, too long, or from a newer Flightdeck)'); });
        if (h.skipped) L.note(HD, 'skipped', 'over the newest ' + TL.HIST.READ + ' lines Flightdeck reads; ' + h.skipped + ' older line' + (h.skipped === 1 ? ' wasn\'t' : 's weren\'t') + ' read');
      } catch (e) { seenId = null; /* named in the ledger */ }
      if (under(HD)) W.push('Couldn\'t read ' + HD + '/, so this save\'s history line doesn\'t say which earlier save it follows.');
    }
    const lineOf = (b, a) => TL.histLine({ kind: 'type-edit', id: out.operation, type: id, writer: out.operation, seq: 1, by: by || '', at: new Date(now).toISOString(), from, to: U.hash(T.fileText(def)), seen: seenId,
      before: b, after: a, source: 'agent', units: [val['--note'] || 'Changed by your AI assistant'] });
    let line = null, lineWhy = null;
    try {
      line = lineOf(oldDef, def);
      if (line.big) { if (oldDef) omitted.before = 'cap'; omitted.after = 'cap'; }
      else {
        const c = TL.cleanEntry(JSON.parse(JSON.stringify(line)), 'agent-' + out.operation + '.jsonl');
        if (oldDef && (!c || c.before == null)) omitted.before = 'cleaned';
        if (!c || c.after == null) omitted.after = 'cleaned';
      }
    } catch (e) {
      try { line = lineOf(null, null); if (oldDef) omitted.before = 'fallback'; omitted.after = 'fallback'; } catch (e2) { line = null; lineWhy = 'its history line couldn\'t be built (' + errText(e2) + ')'; omitted.after = 'fallback'; }
    }
    S.historyWarnings(omitted).forEach((w) => W.push(w));
    /* J: one verdict. */
    const v = S.judge({ mode: S.MODE, expect, seen, listing: unlisted ? { unlisted: true, why: unlisted } : listing.names, name, existing: file ? { verdict: file.state, needs: file.needs } : null, asked: { required: false, held: asked.held, verdict: asked.verdict }, newRev: out.rev.after, dryRun });
    const loadIf = (files, from2) => { const position = loadPosition(files, name); out.load = { position, limit: S.LIMIT, selected: position <= S.LIMIT, from: from2 }; if (position > S.LIMIT) W.push(from2 === 'C' ? 'Flightdeck won\'t load it: it reads only the first ' + S.LIMIT + ' step-type files by name, and this is number ' + position + '.' : 'If saved with these files present, it would be number ' + position + ', and Flightdeck wouldn\'t load it: it reads only the first ' + S.LIMIT + ' by name.'); };
    if (!v.go && v.outcome !== 'checked') return finish({ refused: { outcome: v.outcome, kind: v.kind, why: v.why, copies: (v.copies || []).map((c) => 'step-types/' + c), needs: v.needs } });
    if (!line) return refuse('failed', 'failed', lineWhy);
    if (v.outcome === 'checked') { loadIf(listing.files, 'R1'); return finish({ refused: { outcome: 'checked', kind: null, why: '' } }); }
    /* T and P. */
    let where, t;
    /* step-types/ is made only for the save: a refusal or failure before the commit removes it again when this call made
       it and it's still empty, so nothing is left behind (a temporary file it couldn't remove keeps it, and is named). */
    const made = !lstatOrNull(path.join(dir, 'step-types'));
    try { where = folders(dir, ['step-types'], true); } catch (e) { L.note('step-types', 'link', e.message); return refuse('failed', 'failed', e.message); }
    const unmake = () => { if (!made) return; try { if (!fs.readdirSync(where).length) fs.rmdirSync(where); } catch (e) { /* not empty or gone: left as it is */ } };
    const target = path.join(where, name);
    try { t = tempBeside(where, name, data); } catch (e) { if (e.tmp) { const w = removeOurs(e.tmp, e.ours); if (w) { left.push(e.tmp); leftWhy.push(w); } } unmake(); return refuse('failed', 'failed', e.message); }
    const clean = () => { const w = removeOurs(t.tmp, t.ours); if (w) { left.push(t.tmp); leftWhy.push(w); } unmake(); };
    const stop = (outcome, kind, why, more) => { clean(); return refuse(outcome, kind, why, more); };
    /* A read in the final compare that fails: named in the ledger, then failed. */
    const cfail = (at, kind, why) => { L.note(at, kind, why); return stop('failed', 'failed', why); };
    const pr = probeLinks(t.tmp);
    if (pr) { if (pr.left) { left.push(pr.left); leftWhy.push(pr.why); } return pr.refused ? stop('refused', 'no-links', pr.why) : stop('failed', 'link-check', pr.why); }
    /* C: the final compare. */
    { const p = hook('beforeCompare', target); if (thenable(p)) await p; }
    let l1;
    try { l1 = typeListing(where); } catch (e) { return cfail('step-types', 'unreadable', 'step-types/ couldn\'t be listed (' + errText(e) + ')'); }
    let copies = S.copiesOf(name, l1.names);
    if (copies.length) return stop('refused', 'copies', '', { copies: copies.map((c) => 'step-types/' + c) });
    let snap = null;
    let st0;
    try { st0 = lstatBig(target); } catch (e) { return cfail(rel, 'unreadable', rel + ' couldn\'t be checked (' + errText(e) + ')'); }
    if (seenBytes === null) { if (st0) return stop('refused', 'changed', ''); }
    else {
      if (!st0) return stop('refused', 'changed', '');
      if (st0.isSymbolicLink() || !st0.isFile()) return cfail(rel, 'link', rel + ' is a folder or a link now; Flightdeck never saves through one.');
      const r = readThrough(target, 'C', seenBytes.length + 1, st0, null);
      if (r.fail === 'gone' || r.fail === 'moved') return stop('refused', 'changed', '');
      if (r.fail) return cfail(rel, r.fail === 'link' || r.fail === 'notfile' ? 'link' : 'unreadable', r.fail === 'close' ? r.why : rel + ' couldn\'t be compared (' + r.why + ')');
      if (r.filled || !r.bytes.equals(seenBytes) || !sameMeta(r.first, r.snap)) return stop('refused', 'changed', '');
      snap = r.snap;
      hook('afterSnapshot', target, 'C');
    }
    let l2;
    try { l2 = typeListing(where); } catch (e) { return cfail('step-types', 'unreadable', 'step-types/ couldn\'t be listed (' + errText(e) + ')'); }
    copies = S.copiesOf(name, l2.names);
    if (copies.length) return stop('refused', 'copies', '', { copies: copies.map((c) => 'step-types/' + c) });
    { const p = hook('afterFinalListing', target); if (thenable(p)) await p; }
    let fin;
    try { fin = lstatBig(target); } catch (e) { return cfail(rel, 'unreadable', rel + ' couldn\'t be checked (' + errText(e) + ')'); }
    if (seenBytes === null) { if (fin) return stop('refused', 'changed', ''); }
    else {
      if (!fin) return stop('refused', 'changed', '');
      if (fin.isSymbolicLink() || !fin.isFile()) return cfail(rel, 'link', rel + ' is a folder or a link now; Flightdeck never saves through one.');
      if (!sameMeta(fin, snap)) return stop('refused', 'changed', '');
    }
    { const p = hook('afterCompare', target); if (thenable(p)) await p; }
    /* W: the commit. Only the link or the rename returning says this command wrote. */
    let commit = 'yes', commitWhy = null;
    if (seenBytes === null) {
      try { fs.linkSync(t.tmp, target); } catch (e) { if (e.code === 'EEXIST') return stop('refused', 'changed', ''); commit = 'unknown'; commitWhy = errText(e); }
      if (commit === 'yes') try { hook('afterLink', target); } catch (e) { /* a test hook; the commit stands */ }
    } else {
      try { fs.renameSync(t.tmp, target); } catch (e) { commit = 'unknown'; commitWhy = errText(e); }
    }
    if (commit === 'yes') { try { const p = hook('afterCommit', target); if (thenable(p)) await p; } catch (e) { /* a test hook; the commit stands */ } }
    /* U: the temporary file after a link (a rename moved it; an uncertain rename may have left it). */
    if (seenBytes === null || commit === 'unknown') { const w = removeOurs(t.tmp, t.ours, commit === 'yes'); if (w) { left.push(t.tmp); leftWhy.push(w); } }
    /* B: read back, for information only when the commit is unknown. */
    const b = readBack(target, t.ours, data);
    /* What the read-back couldn't read, of this save or of what replaced it, is named; the outcome stays what it is. */
    if (b.kind) L.note(rel, b.kind, b.why || 'it couldn\'t be read back');
    out.rev.now = b.back === 'same' || b.back === 'other' ? b.now : null;
    if (commit === 'unknown') return finish({ commit: 'unknown', back: b.back, why: commitWhy });
    loadIf(l2.files, 'C');
    /* H: the history line, created once. */
    const h = createOnce(dir, historyPath.split('/'), Buffer.from(JSON.stringify(line) + '\n', 'utf8'));
    h.left.forEach((p, i) => { left.push(p); leftWhy.push(h.leftWhy[i]); });
    return finish({ commit: 'yes', back: b.back, why: b.why || '', history: { commit: h.commit, why: h.why }, historyPath });
  } catch (e) {
    return refuse('failed', 'failed', e instanceof Refused ? e.message : 'The team folder couldn\'t be changed: ' + errText(e));
  }
}
async function typeMain(argv) {
  const VAL = ['--expect', '--from', '--asked-by', '--note'], val = {};
  const args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VAL.indexOf(argv[i - 1]) >= 0));
  argv.forEach((a, i) => { if (VAL.indexOf(a) >= 0 && i + 1 < argv.length && !(argv[i + 1].startsWith('--') && argv[i + 1] !== '-')) val[a] = argv[i + 1]; });
  let eng;
  const sub = args[1];
  try { eng = loadEngine(); if (_hooks.engine) _hooks.engine(eng); } catch (e) {
    /* type save answers in its own contract even without an engine: failed, nothing changed. */
    if (sub === 'save') return { out: JSON.stringify(writeShell('', null, 'failed', { kind: 'failed', why: errText(e) }, 'Nothing was changed. Flightdeck couldn\'t load: ' + bare(errText(e)) + '.'), null, 2), code: EXIT.error };
    return { out: JSON.stringify({ contract: 'flightdeck-read/2', app: '', error: { kind: 'failed', why: e.message }, problems: [] }, null, 2), code: EXIT.error };
  }
  if (sub === 'list' || sub === 'read') return typeRead(eng, argv, args);
  if (sub === 'save') return typeSave(eng, argv, args, val);
  return typeFail(eng, 'usage', 'say list, read or save, for example: flightdeck type read <team folder> <id> --json');
}

const HELP = `flightdeck: team process checklists, in one HTML file

  flightdeck open                     open the app in this package: the first time, the welcome (start your team, join
                                      one, or look around the examples); after that, the team folder you chose, when
                                      the browser kept it and its permission (otherwise it offers Reconnect)
  flightdeck install <team folder>    copy the app into the team folder as ${NAME}, and add or update the
                                      AI assistant contract there: AGENTS.md and .flightdeck/skills
  flightdeck skills <team folder>     add or update only the skills, in <team folder>/.flightdeck/skills
  flightdeck skills --to <folder>     add or update them in any other folder (an assistant's skills folder, a repo)
  flightdeck backup <team folder>     copy the whole folder to ~/Flightdeck backups (or --to <folder>)
  flightdeck export <team folder> --run <process>/<run id>
                                      make an evidence pack of one run in ~/Flightdeck evidence (or --out <folder>)
  flightdeck export <team folder> --process <process> --from YYYY-MM-DD --through YYYY-MM-DD [--tz Area/City]
                                      make one of the runs started on those days, both included, in --tz
                                      (this computer's time zone unless you say)
  flightdeck processes <team folder> --json
                                      for other apps: every checklist and its versions, as JSON
  flightdeck process <team folder> <process> [--version N | --folder v3-... | --stage stage-...] --json
                                      one version's phases, steps, gates and evidence (the latest usable one
                                      unless you say; --stage, with --contract 2: a staged version)
  flightdeck runs <team folder> [--process <id>] [--status running|planned|ended|all] [--tests] --json
                                      runs and planned runs (--tests, with --contract 2: test runs too)
  flightdeck run <team folder> <process>/<run id> --json
                                      one run: each step's state, who and when, its evidence, gates, follow-ups
  flightdeck next <team folder> <process>/<run id> [--person <id>] --json
                                      what's waiting in a run and on whom (with --person, that person's next step)
  flightdeck followups <team folder> [--process <id>] [--status open|all] --json
                                      every follow-up and what became of it
  flightdeck plan request <team folder> <request.json | -> --key <key> [--json] [--dry-run]
                                      for other apps: ask for a run. Writes a planned run to proposals/ once, for a
                                      person to start in Flightdeck; the same key and request again writes nothing
  flightdeck report targets <team folder> [--process <process>] [--run <process>/<run id>] [--json]
                                      for other apps: running runs and the steps a report can be written for
  flightdeck report check <report.json | -> [--folder <team folder>] [--json]
                                      check a report (with --folder, against its run too); writes nothing
  flightdeck report write <team folder> <report.json | -> [--json] [--dry-run] [--strict] [--unmatched-ok]
                                      say a step's work is done: writes the report to reports/ once, for a person
                                      to accept or decline in Flightdeck. It never checks a step by itself
  flightdeck draft read <team folder> <process> [--session <id>] [--or-latest] --json
                                      for AI assistants: the draft's exact text and rev, who has it open,
                                      this session's proposals and the text to continue from
  flightdeck draft save <team folder> <process> --expect <rev|none> --from <file|-> [--base <file>]
                    [--session <id>] [--label <name>] [--by <person id>] [--note "<text>"] [--after-earlier] --json
                                      write the draft, only when nobody has it open and it's exactly what you
                                      read; otherwise write a proposal a person applies in Flightdeck
  flightdeck draft propose <same as save>
                                      always write a proposal
  flightdeck draft check <team folder> <process> [--from <file|->] --json
                                      the verdict the Publish dialog gives the draft (or the text in the file): what
                                      stops publishing and the tips, from the folder as it is now. Only reads
  flightdeck draft check <team folder> <process> <process> … --json   (or <team folder> --all --json)
                                      each draft's verdict from one read, the route tips between checklists, and a
                                      summary in words. Only reads
  flightdeck library inspect <team folder> [--process <id>] --json
                                      for AI assistants: every checklist, normalized, what links to what, the step
                                      types each uses, and what looks alike across checklists, with why. Only reads
  flightdeck loop read <team folder> <process>/<run> <loop step> --json
                                      for AI assistants: one loop of a run: its items, the exact counts, what
                                      holds its gate and the approval. Only reads
  flightdeck loop sync <team folder> <process>/<run> <loop step> --from <file|-> --tool <name>@<version> --key <key> [--dry-run] [--json]
                                      for AI assistants: ask for a change to a loop's list (also loop add --keys,
                                      with --title and --link for one item of items: item; exclude,
                                      restore, exception, withdraw, owner, choose, plan, review), or ask the recorder
                                      to start, start-all, approve, send-back or resolve. Writes one file in proposals/, once;
                                      --dry-run previews; the recorder's window applies; never writes a run
  flightdeck todo list <team folder> <process>/<run> --json
                                      for AI assistants: a run's to-dos and the requests on them, with why each waits.
                                      Only reads
  flightdeck todo add <team folder> <process>/<run> --text "..." --phase <id> --tool <name>@<version> --key <key> [--dry-run] [--json]
                                      ask for a to-do (or --step <id>, --item <loop step>/<uid>; done, wont --reason,
                                      move --to, reopen take --todo <id>). Writes one file in proposals/, once;
                                      --dry-run previews; --as names who asks, never their approval; never writes a run.
                                      todo keep --todo <id> (spread keep --spread <id>) --tool ... keeps it for next
                                      time: one suggestion its checklist's owner reviews, named by the to-do and the
                                      place (no --key; --phase or --after places item work); never changes the run
                                      add --checklist <process>@<version folder> [--accepts a,b] links it to a checklist
                                      whose run settles it; todo suggest-done --todo <id> --evidence-run <process>/<run>
                                      asks for it done on a run its plan started, named by that run (no --key); a
                                      person still decides, and applying it checks that run again
  flightdeck spread list <team folder> <process>/<run> --json
                                      for AI assistants: a run's spreads (a requirement every item of a loop must
                                      meet), each item's state, what joined since, and what holds the loop. Only reads
  flightdeck spread add <team folder> <process>/<run> --loop <step> --text "..." --before <child gate> --tool <name>@<version> --key <key> [--dry-run] [--json]
                                      ask for a spread on a loop (include --spread --item [--attempt] [--run],
                                      stop --spread --reason, take --key too). Writes one file in proposals/, once;
                                      sync --spread asks each owed item's own run, one file per item, once each;
                                      --dry-run previews; never decides, never writes a run
  flightdeck fact sync <team folder> <process>/<run> --from <file|-> --tool <name>@<version> [--dry-run] [--json]
                                      for AI assistants: file what a tool observed about a loop's items (PRs,
                                      commits, status, blockers), one record per observation, once each. The whole
                                      batch is checked first; nothing is filed when any of it is refused. Facts
                                      never change work; never writes a run
  flightdeck fact list <team folder> <process>/<run> [--loop <step>] [--item <key|uid>] --json
                                      each item's facts by source, with completeness and freshness. Only reads.
                                      todo suggest-done --todo <id> --fact <id> --tool ... asks for a to-do done on a
                                      fact's evidence, named by that evidence (no --key); a person or a delegation
                                      still decides, and applying it checks the evidence again
  flightdeck skill register <team folder> --from <file|-> [--json]
                                      for AI assistants: register a skill against the exact version it was built
                                      from (Flightdeck 2.0). The only writer of skill-registrations/
  flightdeck type list <team folder> --json
                                      for AI assistants: the team's step types, in the order Flightdeck reads them
  flightdeck type read <team folder> <id> --json
                                      one step type: its state, its exact text and rev (none when it isn't there)
  flightdeck type save <team folder> <id> --expect <rev|none> --from <file|-> [--asked-by <person id>]
                    [--note "<text>"] [--dry-run] --json
                                      add or change a step type, only when it's exactly what you read
  flightdeck path                     print where the app file is
  flightdeck version                  print this version

  --check     say what install or skills would do, and change nothing. Exit code 0: nothing to do;
              2: updates to install; 3: files your team changed that need merging; 1: an error
  --app-only  install only ${NAME}, not AGENTS.md or the skills
  --force     replace a newer app, an unrecognized file, or contract files your team changed
  --no-attachments   export: list attachments with their sizes instead of packing them

The JSON commands only read: they never change a file in the team folder. Exit code 0: complete; 4: partial (the data
is printed, and "problems" names every file or folder that couldn't be read); 1: no data; 5: no such process, version or
run. People-directory email fields are omitted. See docs/apps.md in the Flightdeck repository.

plan request never starts a run and never writes run.json; it writes one new file in proposals/, once. Exit code 0:
requested, already requested, or (--dry-run) what it would write; 4: nothing written, because something it depends on
couldn't be read; 1: refused (usage, a request that isn't valid, or the same key with other details); 5: no such process
or version.

flightdeck draft changes the team folder (contract flightdeck-draft/1). Exit code 0: written or proposed (read: complete);
4: read, partial; 1: usage, missing-base, too-big or failed; 5: read, no such process.

flightdeck type save changes the team folder (contract flightdeck-write/1): it writes step-types/<id>.json and one
history line, never anything else. It compares the exact bytes type read gave and reads its save back. Like two Flightdeck
windows in different browsers, two saves at the same instant can replace one another without either being told. Exit
code 0: done, same or checked; 4: held, partial, replaced, unverified or unsure (read the type again); 1: refused or
failed (nothing was changed).

export never changes the team folder and never writes a pack into it. It prints the pack's SHA-256: keep it somewhere
separate. Exit code 0: a complete pack; 4: a partial pack (made, with what changed or is missing listed); 1: no pack.

Every file install replaces is first copied to .flightdeck/updates/<version>/replaced/ and read back.

Files your team changed are never replaced without --force. When this version also changed them, the new
default goes to .flightdeck/updates/<version>/, with a README.md to hand to your AI assistant.`;

/* ---------- Loops: flightdeck loop read | sync | add | exclude | restore | exception | withdraw | owner | review (3.0,
   docs/apps.md, docs/design.md 44) ----------
   read prints one loop of a parent run: its items, the roll-up, blockers, reviews waiting and the approval and every change
   since. The others ask for a scope change by writing one new file in proposals/, once: a scope request (sync from an
   observation, or add, exclude, restore, exception, withdraw, owner), or for review, a decision on proposed removals made by
   a person (--as) that a tool records on their behalf. They never start a run and never write run.json; the parent's
   recorder sees the change when Flightdeck reads the folder. --dry-run previews and writes nothing. The same --tool and --key
   always mean the same request: a retry writes nothing; the key with other content is refused. */
/* ---- flightdeck spread (4.0, docs/apps.md "Spreads", docs/design.md section 45.1) ---- */
/* Spreads (4.0 slice 3, docs/design.md 45.1, docs/apps.md): a standing requirement on a loop, "every open story here". A spread
   is asked on the parent run (add, include, stop: one request each; add and bind decided by a person or a delegation that
   may add on the loop step, include and stop always by a person; applied by the
   recorder); sync asks each story's own run for it, one request per obligation, each decided by that run's people. The CLI
   asks; it never decides and never writes run.json. */
const SPREAD_SUBS = ['list', 'add', 'sync', 'include', 'stop', 'keep'];
const SPREAD_VAL = ['--tool', '--key', '--loop', '--text', '--before', '--owner', '--reason', '--spread', '--item', '--attempt', '--run', '--as'];
function spreadWords(json, sub) {
  if (json.error) return 'flightdeck: ' + json.error.why + json.problems.map((x) => '\n  ' + x.path + ': ' + x.why).join('');
  const d = json.data, lines = [];
  if (sub === 'list') {
    lines.push(d.title + ' · ' + (d.spreads.length ? d.spreads.length + (d.spreads.length === 1 ? ' spread' : ' spreads') : 'no spreads'));
    d.spreads.forEach((s) => {
      lines.push('  ' + s.row + ' · ' + s.id + (s.summary ? '\n    ' + s.summary : '') + '\n    ' + s.preview);
      s.items.forEach((i) => lines.push('    ' + (i.key || i.uid) + (i.attempt > 1 ? ' (attempt ' + i.attempt + ')' : '') + ' · ' + i.words + (i.why ? ': ' + i.why : '')));
      s.notices.forEach((n) => lines.push('    ' + n));
      s.holds.forEach((h) => lines.push('    holds: ' + h));
    });
    d.requests.forEach((q) => lines.push('  ' + q.id + ' · ' + q.op + ' · ' + q.statusWords + (q.why ? ': ' + q.why : '')));
  } else {
    lines.push(d.preview);
    /* sync: every item not asked is named with why, in previews and receipts alike. */
    (d.items || []).filter((i) => i.status === 'refused' || i.status === 'failed').forEach((i) => lines.push('  ' + (i.key || i.uid) + (i.attempt > 1 ? ' (attempt ' + i.attempt + ')' : '') + ' · ' + (i.status === 'failed' ? 'not asked (its request couldn\'t be written)' : 'not asked') + ': ' + (i.why || 'no reason given')));
  }
  json.problems.forEach((x) => lines.push('  ' + x.path + ': ' + x.why));
  return lines.join('\n');
}
async function spreadMain(argv) {
  const val = {}, args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && SPREAD_VAL.indexOf(argv[i - 1]) >= 0));
  if (args[1] === 'keep') return keepMain(argv, 'spread');
  let eng = null;
  const C2 = 2, asJson = argv.includes('--json'), dryRun = argv.includes('--dry-run'), sub = args[1], appOf = () => (eng ? eng.version : versionOf(app()) || '');
  const out = (json, code) => ({ out: asJson ? JSON.stringify(json, null, 2) : spreadWords(json, sub), code });
  const failOut = (kind, why, problems, code) => { const F = eng ? eng.PF.appjson : null; return out(F ? F.failure(appOf(), kind, why, problems || [], C2) : { contract: 'flightdeck-read/2', app: appOf(), error: { kind, why }, problems: problems || [] }, code || (kind === 'not-found' ? EXIT.notFound : EXIT.error)); };
  const usage = (why) => failOut('usage', why);
  for (const f of SPREAD_VAL) {
    const i = argv.indexOf(f);
    if (i < 0) continue;
    if (argv.indexOf(f, i + 1) >= 0) return usage('say ' + f + ' once.');
    if (argv[i + 1] == null || (argv[i + 1].startsWith('--') && f !== '--reason' && f !== '--text')) return usage('say what goes after ' + f + '.');
    val[f] = argv[i + 1];
  }
  const unknown = argv.filter((a, i) => a.startsWith('--') && ['--json', '--dry-run'].concat(SPREAD_VAL).indexOf(a) < 0 && !(i > 0 && SPREAD_VAL.indexOf(argv[i - 1]) >= 0));
  if (unknown.length) return usage('spread doesn\'t take ' + unknown.join(', ') + '.');
  if (SPREAD_SUBS.indexOf(sub) < 0) return usage('say what to do: flightdeck spread ' + SPREAD_SUBS.join(' | ') + ' <team folder> <process>/<parent run> ...');
  const m = RUN_KEY.exec(args[3] || '');
  if (!args[2] || !m || args[4]) return usage('say the team folder and the parent run, for example: flightdeck spread ' + sub + ' <team folder> release-readiness/k3m9p2q8 --json');
  const writes = sub !== 'list', allowed = { list: [], add: ['--tool', '--key', '--loop', '--text', '--before', '--owner', '--reason', '--as'], sync: ['--tool', '--spread'],
    include: ['--tool', '--key', '--spread', '--item', '--attempt', '--run', '--reason', '--as'], stop: ['--tool', '--key', '--spread', '--reason', '--as'] }[sub];
  const extra = Object.keys(val).filter((f) => allowed.indexOf(f) < 0);
  if (extra.length) return usage(sub + ' doesn\'t take ' + extra.join(', ') + '.');
  if (dryRun && !writes) return usage('list writes nothing; --dry-run goes with add, sync, include and stop.');
  let tool = null;
  if (writes) {
    const tm = /^([a-z0-9][a-z0-9-]{0,29})@([A-Za-z0-9][A-Za-z0-9._+-]{0,39})$/.exec(val['--tool'] || '');
    if (!tm) return usage('say which tool asks, with its version, for example --tool release-helper@1.4.0.');
    tool = { name: tm[1], version: tm[2] };
    if (sub !== 'sync' && (!val['--key'] || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(val['--key']))) return usage('say which key with --key: letters, numbers, dots, colons, dashes or underscores, like release-41-signoff. The same key always means the same request.');
    if (val['--as'] != null && !/^[A-Za-z0-9_.-]{1,80}$/.test(val['--as'])) return usage('--as is the ID from people.json of the person the tool asks for.');
    if (sub === 'add' && (!val['--loop'] || val['--text'] == null || !val['--before'])) return usage('say which loop with --loop <loop step>, what every item needs with --text "...", and the gate of the items\' checklist it comes before with --before <gate id>.');
    if (sub !== 'add' && !val['--spread']) return usage('say which spread with --spread <spread id> (flightdeck spread list shows them).');
    if (sub === 'include' && !val['--item']) return usage('say which item with --item <its key or uid> [--attempt <n>] (and --run <process>/<run id> to say which of its runs covers it).');
    if (val['--attempt'] != null && !/^[1-9][0-9]{0,2}$/.test(val['--attempt'])) return usage('--attempt is a whole number from 1.');
    if (val['--run'] != null && !RUN_KEY.test(val['--run'])) return usage('--run is <process>/<run id>.');
    if (sub === 'stop' && !(val['--reason'] || '').trim()) return usage('say why it stops with --reason "...". Stopping releases work, so a person decides.');
  }
  let dir;
  try { eng = loadEngine(); dir = folderArg(args[2], 'spread ' + sub); } catch (e) { return failOut('failed', e.message); }
  const PF = eng.PF, A = PF.appjson, T = PF.todos, S = PF.spreads, LP = PF.loop, R = PF.run, repo = PF.repo, proc = m[1], runId = m[2];
  const ra = readAdapter(dir, { maxBytes: READ_MAX }), L = repo.ledger(repo.readOnly(ra, 'Reading spreads'));
  let kidProcs = [];
  let ownPub = '';
  const relevant = (p) => p === '' || p === 'people.json' || /^proposals(\/|$)/.test(p) || p.indexOf('runs/' + proc + '/' + runId) === 0 || p === 'runs' || p === 'runs/' + proc || (!!ownPub && (p === 'publications' || p === 'publications/' + proc || String(p).indexOf(ownPub) === 0)) || kidProcs.some((k) => p.indexOf('runs/' + k) === 0 || p.indexOf('publications/' + k) === 0);
  const more = [];
  const problems = () => { const all = L.problems(), seen = {}; all.forEach((x) => { seen[x.path + '\u0000' + x.kind] = true; }); adapterProblems(ra).forEach((x) => { if (!seen[x.path + '\u0000' + x.kind]) all.push(x); }); return all.filter((x) => relevant(x.path)).concat(more); };
  const done = (data, code) => { const e = A.envelope(eng.version, new Date().toISOString(), problems(), data, C2); return out(e, code != null ? code : e.complete ? 0 : EXIT.partial); };
  const nothing = writes ? ' Nothing was written.' : '';
  try {
    const one = await repo.readRunOnly(L.fs, proc, runId);
    if (!one.found) return failOut('not-found', 'There\'s no run ' + proc + '/' + runId + ' in the team folder.' + nothing, problems());
    const r = one.run;
    if (!r) return failOut('failed', 'The run ' + proc + '/' + runId + ' couldn\'t be read, so its spreads can\'t be.' + nothing, problems());
    if (newerRun(PF, r)) return failOut('failed', 'The run ' + proc + '/' + runId + ' was made with a newer Flightdeck: ' + r._unrunnable + nothing, problems());
    let map; try { map = R.mapOf(r); } catch (e) { return failOut('failed', 'The run\'s checklist can\'t be read here.' + nothing, problems()); }
    if (one.peopleWhy) L.note('people.json', one.peopleKind || 'unreadable', fileWhy(one.peopleWhy));
    const pw = peopleWhy(one.people);
    if (pw) L.note('people.json', 'malformed', pw);
    /* The run's own version, judged as run and next judge it: missing, damaged, newer or unreadable is this command's problem. */
    if (typeof r.folder === 'string') ownPub = (r.test === true ? 'staged/' : 'publications/') + r.process + '/' + r.folder;
    (one.bad || []).forEach((b) => L.note(b.path, b.kind || 'unreadable', fileWhy(b.why)));
    judgeRun(PF, r, one.pub).forEach((x) => { if (!more.some((y) => y.path === x.path)) more.push(x); });
    /* Everything the spreads depend on, read once through the one shared reader (readDeps), every failure named. */
    map.phases.forEach((p) => p.steps.forEach((s) => { if (s.type === 'for.each') { const c = String(R.fieldsOf(r, s).process || ''); if (c && kidProcs.indexOf(c) < 0) kidProcs.push(c); } }));
    const dep = await readDeps(PF, L, r, { people: one.people, coverage: 'always', unknown: true });
    if (!dep.got) return failOut('failed', 'The proposals/ folder couldn\'t be read, so the spreads can\'t be.' + nothing, problems().concat(dep.problems));
    const got = dep.got, bad = dep.bad;
    dep.problems.forEach((x) => { if (!more.some((y) => y.path === x.path) && !L.problems().some((y) => y.path === x.path)) more.push(x); });
    const procOf = dep.procOf, runs = [r].concat(dep.runs);
    const unread = (got.todosUnread || []).slice();
    if (one.peopleWhy || pw) unread.push({ file: 'people.json', why: 'people.json couldn\'t be read, so no one\'s authority over to-dos can be checked.', run: null });
    const sunread = (got.scopesUnread || []).concat(bad.filter((b) => /^proposals\/req-/.test(String(b.path || ''))).map((b) => ({ file: String(b.path).slice(10), why: b.why, loop: null })));
    const records = got.todos || [], people = one.people, deps = { records, unread };
    const V = T.view(r, { records, unread, people, deps, now: Date.now() }), title = String(r.title || r.process);
    const covIn = dep.inputs(L.problems().concat(more), { unread, people, now: Date.now() });
    const cov = S.coverage(r, V, covIn);
    T.missingOf(V, cov).forEach((x) => { if (!more.some((y) => y.path === x.path) && !L.problems().some((y) => y.path === x.path)) more.push(x); });
    const shape = (C) => ({ id: C.id, complete: !!C.complete, text: C.text, loop: C.loopStep, beforeGate: C.child.beforeGate, state: C.state, row: C.row, summary: C.summary, preview: C.preview, counts: C.counts ? { owed: C.counts.owed, done: C.counts.resolved, unchanged: C.counts.exempt, arrivals: C.counts.arrivals } : null,
      items: C.items.map((i) => ({ uid: i.uid, key: i.key || null, attempt: i.attempt, state: i.state, words: i.words, why: i.why || null, owed: i.owed, resolved: i.resolved, arrival: !!i.arrival, run: i.run || null, request: i.request || null, requested: !!i.requested, todo: i.todo || null })),
      notices: C.notices, holds: C.unresolved, stop: C.stop ? { reason: C.stop.reason } : null });
    const spreadReqs = T.requestsOf(V).filter((q) => T.isSpreadOp(q.op)).map((q) => ({ id: q.id, op: q.op, spread: q.spread || null, status: q.status, statusWords: T.WORDS[q.status] || q.status, why: q.why || null, by: q.by || null, at: q.at || null }));
    /* Coverage that can't all be read is never empty coverage: list says so and exits 4, and every write holds with the reason. */
    const gapOf = (C) => C.complete ? '' : C.unresolved[0] || 'Spread "' + C.text + '": what it is owed on can\'t all be read yet.';
    const gaps = cov.spreads.map(gapOf).filter(Boolean);
    if (sub === 'list') return done({ run: { process: proc, id: runId }, title, living: !!r.living, spreads: cov.spreads.map(shape), requests: spreadReqs, held: (V.broken ? [V.broken.why] : []).concat(V.unread.map((u) => String(u.file) + ': ' + u.why), V.held.map((h) => h.record + ': ' + h.why), gaps) }, gaps.length ? EXIT.partial : undefined);
    /* Anything this depends on that couldn't be read holds the write (exit 4): reading it again could change the answer. */
    const held = (why) => done({ run: { process: proc, id: runId }, status: 'held', why, preview: why + ' Nothing was written. Check folder availability, then retry' + (sub === 'sync' ? '.' : ' with the same key.') }, EXIT.partial);
    const C = val['--spread'] ? cov.spreads.filter((x) => x.id === val['--spread'])[0] : null;
    /* A spread that isn't there as read while a dependency failed may be there once it's read: held, never refused. */
    const unsure = () => problems().length > 0 || !!V.broken || V.unread.length > 0 || V.held.length > 0;
    if (sub !== 'add' && !C && unsure()) return held('Part of the team folder this depends on couldn\'t be read, so whether the spread is on this run isn\'t known.');
    if (sub === 'sync') {
      if (!C) return failOut('invalid', 'That spread isn\'t on ' + proc + '/' + runId + ' (flightdeck spread list shows them).' + nothing, problems());
      /* Incomplete coverage says why first (its missing paths are among the problems). */
      if (!C.complete) return held(gapOf(C));
      if (problems().length) return held('Part of the team folder this depends on couldn\'t be read.');
      /* One request per obligation not yet asked, on the run that covers it, named by the obligation and that run: a retry from
         any tool is the same request. Each is written once and on its own, so an interruption leaves the others standing and
         the next sync asks only what is still missing. */
      const M = S.manifest(C), plan = [];
      M.file.forEach((f) => {
        const kid = runs.filter((c) => c.process + '/' + c.id === f.run)[0];
        let km = null; try { km = kid ? R.mapOf(kid) : null; } catch (e) { km = null; }
        const ph = km ? S.phaseOfGate(km, C.child.beforeGate) : null;
        const P = kid && ph ? T.prepare(kid, { body: { op: 'add', text: C.text, target: { phase: ph.id }, fulfills: { run: { process: proc, id: runId }, spread: C.id, uid: f.uid, attempt: f.attempt } }, by: { tool: tool.name, version: tool.version }, records, unread, people, deps, at: new Date().toISOString(), app: eng.version }) : { why: f.run + ' can\'t be read here.' };
        plan.push({ f, P });
      });
      const items = plan.map(({ f, P }) => Object.assign({ key: f.key || null, uid: f.uid, attempt: f.attempt, run: f.run, request: P.id || f.request, file: 'proposals/' + (P.name || f.request + '.json') }, P.why ? { status: 'refused', why: P.why } : { status: dryRun ? 'would-request' : 'pending', queue: T.WORDS[P.preview.status] || P.preview.status, needs: P.preview.status === 'waiting' ? 'person' : P.preview.status === 'queued' ? 'delegation' : 'none', consequence: { reopens: ((P.preview.consequence || {}).reopens || []).slice(), releases: !!(P.preview.consequence || {}).releases } }));
      /* What each addition would send back for review on its own run: named, so a person can agree first. */
      const reopening = items.filter((i) => i.consequence && i.consequence.reopens.length);
      const skipped = M.skip.map((k) => ({ key: k.key || null, uid: k.uid, attempt: k.attempt, run: k.run, state: k.state, words: k.words, why: k.why || null }));
      const N = C.noun || { one: 'item', many: 'items' }, runsOf = (n) => n === 1 ? '1 ' + N.one + '\'s run' : n + ' ' + N.many + '\' runs';
      const say = (written, already, failed) => title + ' · "' + C.text + '"' + (dryRun ? ' — preview only; no files written.' : failed ? ' — partly synced.' : ' — synced.') + '\n\n' +
        (dryRun ? 'Would ask ' + runsOf(items.filter((i) => i.status !== 'refused').length) + ' for it' + (items.some((i) => i.status === 'refused') ? '; ' + items.filter((i) => i.status === 'refused').length + ' couldn\'t be asked (below)' : '') : 'Asked ' + runsOf(written) + ' for it' + (already ? '; ' + already + ' already asked' : '') + (failed ? '; ' + failed + ' not asked (below)' : '')) +
        '. Each run\'s own people decide; its recorder applies it.' + (reopening.length ? ' ' + (dryRun ? 'Would send' : 'Sends') + ' an approval back for review on ' + reopening.length + (reopening.length === 1 ? ' run' : ' runs') + ': ' + reopening.slice(0, 20).map((i) => (i.key || i.uid) + ' (' + i.consequence.reopens.join(', ') + ')').join(', ') + (reopening.length > 20 ? ' and ' + (reopening.length - 20) + ' more' : '') + '.' : '') + (skipped.length ? ' Not asked now: ' + skipped.slice(0, 20).map((k) => (k.key || k.uid) + ' (' + k.words.toLowerCase() + ')').join(', ') + (skipped.length > 20 ? ' and ' + (skipped.length - 20) + ' more' : '') + '.' : '') + ' ' + C.preview + '.';
      /* A preview is partial exactly when the sync would be: an obligation it couldn't ask. */
      const refusedN = items.filter((i) => i.status === 'refused').length;
      /* YE: an obligation not asked is a problem named by its request's file, before the envelope is built: refused (unusable),
         a write whose outcome isn't known (unreadable), or another request under its name (conflict). */
      const unasked = (it, kind) => { if (!more.some((y) => y.path === it.file)) more.push({ path: it.file, kind, why: (it.key || it.uid) + ' on ' + it.run + ' wasn\'t asked: ' + String(it.why || 'unknown') }); };
      items.forEach((i) => { if (i.status === 'refused') unasked(i, 'unusable'); });
      if (dryRun) return done({ run: { process: proc, id: runId }, spread: C.id, status: refusedN ? 'partial' : 'would-sync', items, skipped, partial: refusedN > 0, preview: say(0, 0, 0) }, refusedN ? EXIT.partial : undefined);
      let written = 0, already = 0, failed = 0;
      for (const it of items) {
        const P = plan.filter((x) => (x.P.id || x.f.request) === it.request)[0].P;
        if (P.why) { failed++; continue; }
        let res;
        try { res = writeOnce(dir, ['proposals'], P.name, T.text(P.file)); } catch (e) { it.status = 'failed'; it.why = UNCERTAIN + ' (' + (e && e.message || String(e)) + ')'; failed++; continue; }
        if (res === 'written') { it.status = 'requested'; written++; continue; }
        const tk = await takenRecord(PF, dir, P.name), there = tk.record || null;
        if (tk.problem) { more.push(tk.problem); it.status = 'failed'; it.why = tk.problem.why; failed++; continue; }
        if (there && !T.askDiffers(there, { process: P.file.run.process, id: P.file.run.id }, { op: 'add', text: C.text, target: P.record.target, owner: undefined, fulfills: P.record.fulfills }).length) { it.status = 'already'; already++; }
        else { it.status = 'failed'; it.why = there ? 'A different request is already filed under this obligation\'s name.' : UNCERTAIN; it._conflict = !!there; failed++; }
      }
      items.forEach((i) => { if (i.status === 'failed') unasked(i, i._conflict ? 'conflict' : 'unreadable'); delete i._conflict; });
      return done({ run: { process: proc, id: runId }, spread: C.id, status: failed ? 'partial' : 'synced', items, skipped, partial: failed > 0, preview: say(written, already, failed) }, failed ? EXIT.partial : undefined);
    }
    /* add, include, stop: one request on the parent run, under the tool's key. */
    const id = T.idFor(tool.name, val['--key']), file = 'proposals/' + id + '.json';
    if (unread.some((u) => u.file === id + '.json')) return held('A request under this key is in the folder but can\'t be read yet.');
    let body = null, childMap = null;
    if (sub === 'add') {
      const x = PF.map.findStep(map, val['--loop']);
      if (!x || x.step.type !== 'for.each') return failOut('invalid', 'Step ' + val['--loop'] + ' of ' + proc + '/' + runId + ' isn\'t a loop ({for.each}).' + nothing, problems());
      const LV = LP.view(r, val['--loop'], { records: got.scopes || [], unread: sunread, runs, procOf });
      if (!LV) return failOut('invalid', 'The loop ' + val['--loop'] + ' can\'t be read here.' + nothing, problems());
      if (LV.ledger.held.length) return held('A scope record of the loop can\'t be read yet, so who would owe it isn\'t known.');
      const tgt = PF.pins.childTarget(r, x.step, procOf);
      childMap = tgt && tgt.pub ? tgt.pub.map : null;
      body = { op: 'spread-add', loopStep: val['--loop'], text: val['--text'], child: { beforeGate: val['--before'] }, scope: S.snapshot(LV) };
      if (val['--owner'] != null) body.owner = val['--owner'];
    } else {
      if (!C) return failOut('invalid', 'That spread isn\'t on ' + proc + '/' + runId + ' (flightdeck spread list shows them).' + nothing, problems());
      if (!C.complete) return held(sub === 'stop' ? 'What the spread is owed on can\'t all be read yet (a scope record of its loop is missing or unreadable), so a stop can\'t name it.' : gapOf(C));
      if (sub === 'stop') body = { op: 'spread-stop', spread: C.id, owed: C.items.filter((i) => i.owed).map((i) => ({ uid: i.uid, attempt: i.attempt })) };
      else {
        const LV = LP.view(r, C.loopStep, { records: got.scopes || [], unread: sunread, runs, procOf }), it = LV ? LV.rollup.items.filter((i) => i.key === val['--item'] || i.uid === val['--item'])[0] : null;
        const uid = it ? it.uid : val['--item'], attempt = val['--attempt'] != null ? +val['--attempt'] : it ? it.attempt || 1 : 1;
        if (val['--run'] != null) { const rm = RUN_KEY.exec(val['--run']); body = { op: 'spread-bind', spread: C.id, item: { uid, attempt }, dest: { process: rm[1], id: rm[2] } }; }
        else body = { op: 'spread-include', spread: C.id, item: { uid, attempt } };
      }
    }
    if (val['--reason'] != null) body.reason = val['--reason'];
    if (val['--as'] != null) body.requester = val['--as'];
    /* A retry under the same key is judged on what was first asked: the same ask says already, anything else is refused.
       What the app filled in then (the scope, what was owed, the attempt an omitted --attempt meant) is what was asked. */
    const prior = records.filter((x) => x.id === id)[0];
    if (prior) {
      const asked = body.item && val['--attempt'] == null && prior.item && prior.item.uid === body.item.uid ? { item: Object.assign({}, body.item, { attempt: prior.item.attempt }) } : {};
      const dA = T.askDiffers(prior, r, Object.assign({}, body, asked, sub === 'add' ? { scope: prior.scope, spread: prior.spread } : {}, sub === 'stop' ? { owed: prior.owed } : {}));
      if (dA.length) return failOut('key-taken', 'This key already names a different request (' + file + '). Changed fields: ' + dA.join(', ') + '. Read it (flightdeck spread list) before choosing a new key. Nothing was written.', problems());
      const q0 = V.requests[id];
      return done({ run: { process: proc, id: runId }, status: 'already', request: { id, file }, preview: 'Already requested (' + (q0 ? T.WORDS[q0.status] || q0.status : 'not read in order yet') + '). Nothing written.' });
    }
    if (problems().length) return held(C && !C.complete ? gapOf(C) : 'Part of the team folder this depends on couldn\'t be read.');
    const P = T.prepare(r, { body, by: { tool: tool.name, version: tool.version, key: val['--key'] }, records, unread, people, deps, childMap, loops: covIn.loops, runs, at: new Date().toISOString(), app: eng.version });
    if (P.why) return failOut('invalid', P.why + nothing, problems());
    const pv = P.preview, needs = pv.status === 'waiting' ? 'person' : pv.status === 'queued' ? 'delegation' : 'none';
    const data = (status) => ({ run: { process: proc, id: runId }, status, request: { id, file }, op: pv.op, spread: pv.spread,
      authority: { needs, why: pv.why || null, requester: body.requester || null, approvesNothing: true },
      consequence: { reopens: pv.consequence.reopens, releases: pv.consequence.releases }, recorder: pv.recorder || null, queue: T.WORDS[pv.status] || pv.status,
      scope: sub === 'add' ? { open: body.scope.open.length, unchanged: body.scope.cleared.length } : undefined,
      preview: title + (status === 'would-request' ? ' — preview only; no files written.' : ' — requested.') + '\n\n' + pv.words + (sub === 'add' ? ' Each story\'s run then decides its own addition (flightdeck spread sync asks them).' : '') + (body.requester ? ' Asked for ' + body.requester + '; that is not their approval.' : ''), appliedBy: 'the recorder' });
    if (dryRun) return done(data('would-request'));
    let res;
    try { res = writeOnce(dir, ['proposals'], P.name, T.text(P.file)); } catch (e) { return failOut('failed', UNCERTAIN + ' (' + (e && e.message || String(e)) + ')', problems()); }
    if (res !== 'written') {
      const tk = await takenRecord(PF, dir, P.name), there = tk.record || null;
      if (tk.problem) { more.push(tk.problem); return done(Object.assign(data('requested'), { status: 'held', preview: 'Something is under this request\'s name (' + file + ') that can\'t be read back, so whether it is this request isn\'t known. Check folder availability, then try again with the same key.' }), EXIT.partial); }
      if (!there) return failOut('failed', UNCERTAIN, problems());
      if (T.askDiffers(there, r, Object.assign({}, body, sub === 'add' ? { scope: there.scope, spread: there.spread } : {}, sub === 'stop' ? { owed: there.owed } : {})).length) return failOut('key-taken', 'This key already names a different request (' + file + '). Read it (flightdeck spread list) before choosing a new key. Nothing was written.', problems());
      return done(Object.assign(data('requested'), { status: 'already', preview: 'Already requested. Nothing written.' }));
    }
    return done(data('requested'));
  } catch (e) { return failOut('failed', (e && e.message || String(e)) + nothing, problems()); }
}

/* ---- flightdeck fact (4.0 slice 4, docs/apps.md "Facts", docs/design.md section 45.2) ----
   sync files what a tool observed about a loop's items, one fact record per observation (PF.facts.prepare: the one rule).
   The whole batch is checked first, in order, each seeing the ones before it; when any of it is refused nothing is filed.
   Each record is then written once, on its own, so an interruption leaves the rest standing and a retry files only what is
   missing. list says each item's facts by source with completeness and freshness. Facts never change work: nothing here
   writes run.json, decides or asks for a change. */
const FACT_SUBS = ['list', 'sync'];
const FACT_VAL = ['--tool', '--from', '--loop', '--item'];
function factWords(json, sub) {
  if (json.error) return 'flightdeck: ' + json.error.why + json.problems.map((x) => '\n  ' + x.path + ': ' + x.why).join('');
  const d = json.data, lines = [];
  if (sub === 'list') {
    lines.push(d.title + ' · ' + (d.count ? d.count + (d.count === 1 ? ' fact record' : ' fact records') : 'no facts'));
    d.items.forEach((i) => { lines.push('  ' + (i.key || i.uid) + (i.attempt > 1 ? ' (attempt ' + i.attempt + ')' : '') + ' · ' + i.loop); i.facts.forEach((f) => lines.push('    ' + f.words)); });
    d.held.forEach((h) => lines.push('  held: ' + h));
  } else {
    lines.push(d.preview);
    d.facts.forEach((f) => lines.push('  ' + (f.key || '') + ' · ' + f.status + (f.words ? ' · ' + f.words : '') + (f.why ? ': ' + f.why : '')));
  }
  json.problems.forEach((x) => lines.push('  ' + x.path + ': ' + x.why));
  return lines.join('\n');
}
async function factMain(argv) {
  const val = {}, args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && FACT_VAL.indexOf(argv[i - 1]) >= 0));
  let eng = null;
  const C2 = 2, asJson = argv.includes('--json'), dryRun = argv.includes('--dry-run'), sub = args[1], appOf = () => (eng ? eng.version : versionOf(app()) || '');
  const out = (json, code) => ({ out: asJson ? JSON.stringify(json, null, 2) : factWords(json, sub), code });
  const failOut = (kind, why, problems, code) => { const F = eng ? eng.PF.appjson : null; return out(F ? F.failure(appOf(), kind, why, problems || [], C2) : { contract: 'flightdeck-read/2', app: appOf(), error: { kind, why }, problems: problems || [] }, code || (kind === 'not-found' ? EXIT.notFound : EXIT.error)); };
  const usage = (why) => failOut('usage', why);
  for (const f of FACT_VAL) {
    const i = argv.indexOf(f);
    if (i < 0) continue;
    if (argv.indexOf(f, i + 1) >= 0) return usage('say ' + f + ' once.');
    if (argv[i + 1] == null || (argv[i + 1].startsWith('--') && argv[i + 1] !== '-')) return usage('say what goes after ' + f + '.');
    val[f] = argv[i + 1];
  }
  const unknown = argv.filter((a, i) => a.startsWith('--') && ['--json', '--dry-run'].concat(FACT_VAL).indexOf(a) < 0 && !(i > 0 && FACT_VAL.indexOf(argv[i - 1]) >= 0));
  if (unknown.length) return usage('fact doesn\'t take ' + unknown.join(', ') + '.');
  if (FACT_SUBS.indexOf(sub) < 0) return usage('say what to do: flightdeck fact ' + FACT_SUBS.join(' | ') + ' <team folder> <process>/<run> ...');
  const m = RUN_KEY.exec(args[3] || '');
  if (!args[2] || !m || args[4]) return usage('say the team folder and the run that has the loop, for example: flightdeck fact ' + sub + ' <team folder> release-readiness/k3m9p2q8 --json');
  const writes = sub === 'sync', allowed = { list: ['--loop', '--item'], sync: ['--tool', '--from'] }[sub];
  const extra = Object.keys(val).filter((f) => allowed.indexOf(f) < 0);
  if (extra.length) return usage(sub + ' doesn\'t take ' + extra.join(', ') + '.');
  if (dryRun && !writes) return usage('list writes nothing; --dry-run goes with sync.');
  let tool = null, batch = null;
  if (writes) {
    const tm = /^([a-z0-9][a-z0-9-]{0,29})@([A-Za-z0-9][A-Za-z0-9._+-]{0,39})$/.exec(val['--tool'] || '');
    if (!tm) return usage('say which tool observed it, with its version, for example --tool git-bot@1.4.0.');
    tool = { name: tm[1], version: tm[2] };
    if (!val['--from']) return usage('say where the observations are with --from <file|-> (a JSON file of {"facts": [...]}, or - for standard input).');
  }
  if (val['--loop'] != null && !/^[a-z0-9][a-z0-9-]{0,59}$/i.test(val['--loop'])) return usage('--loop is the loop step\'s id.');
  let dir;
  try { eng = loadEngine(); dir = folderArg(args[2], 'fact ' + sub); } catch (e) { return failOut('failed', e.message); }
  const PF = eng.PF, A = PF.appjson, FX = PF.facts, LP = PF.loop, R = PF.run, repo = PF.repo, proc = m[1], runId = m[2];
  if (writes) {
    /* The whole input is read and checked as a batch before the folder is: anything over a limit is refused, never cut. */
    let got0;
    try { got0 = await readRequestInput(val['--from'], READ_MAX); } catch (e) { return failOut('failed', 'The observations couldn\'t be read: ' + (e && e.message || String(e)) + ' Nothing was written.'); }
    if (got0.tooBig) return failOut('invalid', 'The observations are over ' + size(READ_MAX) + '. Nothing was cut and nothing was written; sync fewer at a time.');
    const text0 = norm(got0.buf.toString('utf8'));
    if (PF.util.jsonTooDeep(text0)) return failOut('invalid', 'The input ' + PF.util.DEEP_WHY + '. Nothing was written.');
    try { batch = JSON.parse(text0); } catch (e) { return failOut('invalid', 'The input isn\'t JSON: ' + e.message + ' Nothing was written.'); }
    if (!batch || typeof batch !== 'object' || Array.isArray(batch) || !Array.isArray(batch.facts) || Object.keys(batch).some((k) => k !== 'facts')) return failOut('invalid', 'The observations are {"facts": [ ... ]}, one object per observation. Nothing was written.');
    if (batch.facts.length > FX.LIMITS.batch) return failOut('invalid', 'One sync takes at most ' + FX.LIMITS.batch + ' facts (this has ' + batch.facts.length + '). Nothing was cut and nothing was written; sync them in parts.');
  }
  const ra = readAdapter(dir, { maxBytes: READ_MAX }), L = repo.ledger(repo.readOnly(ra, 'Reading facts'));
  let kidProcs = [], ownPub = '';
  const relevant = (p) => p === '' || p === 'people.json' || /^proposals(\/|$)/.test(p) || p.indexOf('runs/' + proc + '/' + runId) === 0 || p === 'runs' || p === 'runs/' + proc || (!!ownPub && (p === ownPub || p.indexOf(ownPub + '/') === 0 || ownPub.indexOf(p + '/') === 0)) || kidProcs.some((k) => p.indexOf('runs/' + k) === 0 || p.indexOf('publications/' + k) === 0);
  const more = [];
  const problems = () => { const all = L.problems(), seen = {}; all.forEach((x) => { seen[x.path + '\u0000' + x.kind] = true; }); adapterProblems(ra).forEach((x) => { if (!seen[x.path + '\u0000' + x.kind]) all.push(x); }); return all.filter((x) => relevant(x.path)).concat(more); };
  const done = (data, code) => { const e = A.envelope(eng.version, new Date().toISOString(), problems(), data, C2); return out(e, code != null ? code : e.complete ? 0 : EXIT.partial); };
  const nothing = writes ? ' Nothing was written.' : '';
  try {
    const one = await repo.readRunOnly(L.fs, proc, runId);
    if (!one.found) return failOut('not-found', 'There\'s no run ' + proc + '/' + runId + ' in the team folder.' + nothing, problems());
    const r = one.run;
    if (!r) return failOut('failed', 'The run ' + proc + '/' + runId + ' couldn\'t be read, so its facts can\'t be.' + nothing, problems());
    if (newerRun(PF, r)) return failOut('failed', 'The run ' + proc + '/' + runId + ' was made with a newer Flightdeck: ' + r._unrunnable + nothing, problems());
    let map; try { map = R.mapOf(r); } catch (e) { return failOut('failed', 'The run\'s checklist can\'t be read here.' + nothing, problems()); }
    /* The run's own version, judged as run and next judge it (JD): missing, damaged, newer or unreadable is this command's
       problem, so a list is incomplete and a sync is held. */
    if (typeof r.folder === 'string') ownPub = (r.test === true ? 'staged/' : 'publications/') + r.process + '/' + r.folder;
    const mine = (x) => { if (!more.some((y) => y.path === x.path)) more.push(x); };
    (one.bad || []).forEach((b) => mine({ path: b.path, kind: b.kind || 'unreadable', why: fileWhy(b.why) }));
    judgeRun(PF, r, one.pub).forEach(mine);
    /* proposals/ is read once, checked: the loops' scope records and every to-do and fact record alike. */
    const bad = [], got = await repo.readPlans(L.fs, bad, null, true);
    bad.forEach((b) => L.note(b.path, b.kind || 'malformed', fileWhy(b.why)));
    const loops = [];
    map.phases.forEach((p) => p.steps.forEach((s) => { if (s.type === 'for.each') { loops.push(s.id); const c = String(R.fieldsOf(r, s).process || ''); if (c && kidProcs.indexOf(c) < 0) kidProcs.push(c); } }));
    if (val['--loop'] != null && loops.indexOf(val['--loop']) < 0) return failOut('invalid', 'Step ' + val['--loop'] + ' of ' + proc + '/' + runId + ' isn\'t a loop ({for.each}).', problems());
    const d = kidProcs.length ? await repo.loadAll(dependsOn(L.fs, [].concat(...kidProcs.map((k) => ['runs/' + k, 'publications/' + k]))), { readOnly: true, explain: true, deep: true }) : { runs: [] };
    const procOf = procOfFrom(d), runs = [r].concat((d.runs || []).filter((c) => c && !(c.process === r.process && c.id === r.id)));
    const unread = (got.todosUnread || []).slice();
    const fresh = unreadNew(bad.map((b) => ({ path: b.path, kind: b.kind || 'malformed' })));
    unread.filter((u) => !u.run || (u.run.process === proc && u.run.id === runId)).map(unreadProblem).filter(fresh).forEach((p) => more.push(p));
    const sunread = (got.scopesUnread || []).concat(bad.filter((b) => /^proposals\/req-/.test(String(b.path || ''))).map((b) => ({ file: String(b.path).slice(10), why: b.why, loop: null })));
    const LVs = {}, viewOf = (step) => (Object.prototype.hasOwnProperty.call(LVs, step) ? LVs[step] : (LVs[step] = loops.indexOf(step) >= 0 ? LP.view(r, step, { records: got.scopes || [], unread: sunread, runs, procOf }) : null));
    const NOW = Date.now(), title = String(r.title || r.process), records = got.todos || [];
    /* The expected-dependency manifest's evidence rows (ID): a fact one of this run's facts saw, and the fact a suggestion on
       this run or one of its items' runs rests on, expected and named when missing; a list is incomplete and a sync held. */
    FX.missingOf(FX.view(r, { records, unread })).forEach(mine);
    runs.forEach((c) => { let Vc = null; try { Vc = PF.todos.view(c, { records: PF.todos.recordsFor(records, c).filter(PF.todos.notFact), unread: [], people: one.people, deps: { records, unread } }); } catch (e) { Vc = null; } (Vc ? Vc.evidenceMissing : []).forEach(mine); });
    if (sub === 'list') {
      const FV = FX.view(r, { records, unread }), items = [];
      (val['--loop'] != null ? [val['--loop']] : loops).forEach((step) => {
        const LV = viewOf(step);
        (LV ? LV.rollup.items : []).forEach((i) => {
          if (val['--item'] != null && i.key !== val['--item'] && i.uid !== val['--item']) return;
          const fs2 = FX.itemFacts(FV, step, i.uid, i.attempt || 1, NOW);
          if (!fs2.length) return;
          items.push({ loop: step, uid: i.uid, key: i.key || null, title: i.title || null, attempt: i.attempt || 1,
            facts: fs2.map((f) => { const S = f.slot ? FV.bySlot[f.slot] : null; return { domain: f.domain || null, source: f.source || null, state: f.state, words: f.words, fact: S && S.current ? S.current.id : null, records: S ? S.records.length : 0, disputed: !!(S && S.disputed) }; }) });
        });
      });
      return done({ run: { process: proc, id: runId }, title, count: FV.count, limit: FX.LIMITS.records, items, held: FV.held.map((h) => h.record + ': ' + h.why).concat(FV.unread.map((u) => String(u.file) + ': ' + u.why)) });
    }
    /* Anything this depends on that couldn't be read holds the sync (exit 4): what a record sees would be incomplete. */
    const held = (why) => done({ run: { process: proc, id: runId }, status: 'held', facts: [], partial: false, preview: why + ' Nothing was written. Check folder availability, then sync again.' }, EXIT.partial);
    if (problems().length) return held('Part of the team folder this depends on couldn\'t be read.');
    /* Checked in order, each against the ones before it in the batch, so two observations of one slot are filed in order. */
    const recs = records.slice(), plan = [], refused = [], at = new Date().toISOString(), keyAt = Object.create(null);
    for (let i = 0; i < batch.facts.length; i++) {
      const b = batch.facts[i], label = 'fact ' + (i + 1) + (b && typeof b.key === 'string' ? ' (' + String(b.key).slice(0, 120) + ')' : '');
      /* One key once per sync: a second copy's receipt would rest on a write that may not happen. */
      if (b && typeof b.key === 'string') { if (keyAt[b.key]) { refused.push({ label, why: 'This key is in this sync twice (also fact ' + keyAt[b.key] + '). Each observation has its own key; send it once.', taken: false }); continue; } keyAt[b.key] = i + 1; }
      const LV = b && typeof b.loopStep === 'string' ? viewOf(b.loopStep) : null;
      if (LV && LV.ledger.held.length) return held('A scope record of loop ' + b.loopStep + ' can\'t be read yet, so its items aren\'t known.');
      const P = FX.prepare(r, { obs: b, by: { tool: tool.name, version: tool.version }, records: recs, unread, items: LV ? LV.rollup.items : [], at, app: eng.version, now: NOW });
      if (P.held) return held(P.why);
      if (P.why) { refused.push({ label, why: P.why, taken: !!P.taken }); continue; }
      if (P.status === 'new') recs.push(Object.assign({}, P.record, { _file: P.name }));
      plan.push({ i, b, P });
    }
    if (refused.length) {
      const why = refused.slice(0, 5).map((x) => x.label + ': ' + x.why).join(' ') + (refused.length > 5 ? ' And ' + (refused.length - 5) + ' more.' : '');
      return failOut(refused.some((x) => x.taken) ? 'key-taken' : 'invalid', 'Nothing was filed: every fact in a sync is checked first. ' + why + ' Nothing was written.', problems());
    }
    const shape = (x, status, why) => ({ index: x.i + 1, key: x.b.key, id: x.P.id, file: 'proposals/' + x.P.name, status, item: { loop: x.P.record.loopStep, uid: x.P.record.uid, attempt: x.P.record.attempt }, domain: x.P.record.domain, words: x.P.words || null, why: why || null });
    const items = plan.map((x) => shape(x, x.P.status === 'already' ? 'already' : dryRun ? 'would-file' : 'pending'));
    const count = (k) => items.filter((x) => x.status === k).length;
    const say = () => title + (dryRun ? ' — preview only; no files written.' : ' — synced.') + '\n\n' + (dryRun ? 'Would file ' + count('would-file') : 'Filed ' + count('filed')) + ' of ' + items.length + (items.length === 1 ? ' fact' : ' facts') + (count('already') ? '; ' + count('already') + ' already filed' : '') + (count('failed') ? '; ' + count('failed') + ' not filed (see why)' : '') + '. Facts never change work: a to-do is resolved only by an ordinary request (flightdeck todo suggest-done).';
    if (dryRun) return done({ run: { process: proc, id: runId }, status: 'would-sync', facts: items, partial: false, preview: say() });
    let failed = 0;
    /* PD: a record of this batch not confirmed written (by id, with its label): nothing that saw it is filed after it, so no
       record ever names a predecessor that isn't there, and the identical retry files them all, in order. */
    const unconfirmed = Object.create(null);
    for (let k = 0; k < plan.length; k++) {
      const x = plan[k];
      const it = items[k];
      if (x.P.status === 'already') continue;
      const fail = (why) => { it.status = 'failed'; it.why = why; unconfirmed[x.P.id] = 'fact ' + (x.i + 1) + ' (' + x.b.key + ')'; failed++; };
      const after = (x.P.record.seen || []).filter((id) => unconfirmed[id])[0];
      if (after) { fail('Not filed: it follows ' + unconfirmed[after] + ', which wasn\'t confirmed written. Sync again to file both, in order.'); continue; }
      let res;
      try { res = writeOnce(dir, ['proposals'], x.P.name, PF.todos.text(x.P.file)); } catch (e) { fail(UNCERTAIN.replace('the request', 'the fact') + ' (' + (e && e.message || String(e)) + ')'); continue; }
      if (res === 'written') { it.status = 'filed'; continue; }
      /* Filed meanwhile under the same name: the same observation is already; any other is not this one. */
      const tk = await takenRecord(PF, dir, x.P.name), there = tk.record || null;
      if (tk.problem) { more.push(tk.problem); fail(tk.problem.why); continue; }
      const again = there ? FX.prepare(r, { obs: x.b, by: { tool: tool.name, version: tool.version }, records: records.concat([there]), unread, items: viewOf(x.b.loopStep).rollup.items, at, app: eng.version, now: NOW }) : null;
      if (again && again.status === 'already') { it.status = 'already'; continue; }
      fail(there ? 'A different record is already filed under this key.' : UNCERTAIN.replace('the request', 'the fact'));
    }
    return done({ run: { process: proc, id: runId }, status: failed ? 'partial' : 'synced', facts: items, partial: failed > 0, preview: say() }, failed ? EXIT.partial : undefined);
  } catch (e) { return failOut('failed', (e && e.message || String(e)) + nothing, problems()); }
}

/* ---- flightdeck todo (4.0, docs/apps.md "To-dos on a living run", docs/design.md section 45) ----
   list reads a run's to-dos and the requests on them; add, done, wont, move and reopen ask for one change by writing exactly
   one request in proposals/, once (PF.todos.prepare: the rules every window's buttons use). Nothing here writes run.json or
   decides: a person decides in Flightdeck (or a delegation covers it), and the recorder's window applies it. --as names who the
   tool asks for; it never stands for that person's approval. */
/* flightdeck todo keep / spread keep (4.0 slice 5, docs/design.md 45.3): a to-do or a spread kept for next time, as one keep
   record (PF.learn). Named by the run, what it keeps, where and in which words, never by a key: the same keep again is
   already, the same place in other words another alternative. It changes no work and never writes run.json; what it rests on that can't be read holds
   it (exit 4) with the path named. */
const KEEP_VAL = ['--tool', '--key', '--todo', '--spread', '--text', '--reason', '--phase', '--after'];
async function keepMain(argv, noun) {
  const val = {}, args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && KEEP_VAL.indexOf(argv[i - 1]) >= 0));
  let eng = null;
  const C2 = 2, asJson = argv.includes('--json'), dryRun = argv.includes('--dry-run'), appOf = () => (eng ? eng.version : versionOf(app()) || '');
  const out = (json, code) => ({ out: asJson ? JSON.stringify(json, null, 2) : todoWords(json, 'keep'), code });
  const failOut = (kind, why, problems, code) => { const F = eng ? eng.PF.appjson : null; return out(F ? F.failure(appOf(), kind, why, problems || [], C2) : { contract: 'flightdeck-read/2', app: appOf(), error: { kind, why }, problems: problems || [] }, code || (kind === 'not-found' ? EXIT.notFound : EXIT.error)); };
  const usage = (why) => failOut('usage', why);
  for (const f of KEEP_VAL) {
    const i = argv.indexOf(f);
    if (i < 0) continue;
    if (argv.indexOf(f, i + 1) >= 0) return usage('say ' + f + ' once.');
    if (argv[i + 1] == null || (argv[i + 1].startsWith('--') && f !== '--reason' && f !== '--text')) return usage('say what goes after ' + f + '.');
    val[f] = argv[i + 1];
  }
  const own = noun === 'todo' ? '--todo' : '--spread', unknown = argv.filter((a, i) => a.startsWith('--') && ['--json', '--dry-run'].concat(KEEP_VAL).indexOf(a) < 0 && !(i > 0 && KEEP_VAL.indexOf(argv[i - 1]) >= 0));
  if (unknown.length) return usage(noun + ' keep doesn\'t take ' + unknown.join(', ') + '.');
  if (val['--key'] != null) return usage('keep is named by the run, what it keeps and where, so it takes no --key: keeping the same thing for the same place again is already.');
  if (val[noun === 'todo' ? '--spread' : '--todo'] != null) return usage(noun + ' keep names its ' + (noun === 'todo' ? 'to-do with --todo' : 'spread with --spread') + '.');
  const m = RUN_KEY.exec(args[3] || '');
  if (!args[2] || !m || args[4]) return usage('say the team folder and the run, for example: flightdeck ' + noun + ' keep <team folder> release-readiness/k3m9p2q8 ' + own + ' <id> --tool <name>@<version> --json');
  const tm = /^([a-z0-9][a-z0-9-]{0,29})@([A-Za-z0-9][A-Za-z0-9._+-]{0,39})$/.exec(val['--tool'] || '');
  if (!tm) return usage('say which tool keeps it, with its version, for example --tool release-helper@1.4.0.');
  if (!val[own]) return usage('say which ' + (noun === 'todo' ? 'to-do with --todo <to-do id> (flightdeck todo list shows them)' : 'spread with --spread <spread id> (flightdeck spread list shows them)') + '.');
  if (val['--phase'] != null && val['--after'] != null) return usage('say where it goes with one of --phase <phase id> (at its end) or --after <step id>, not both.');
  let dir;
  try { eng = loadEngine(); dir = folderArg(args[2], noun + ' keep'); } catch (e) { return failOut('failed', e.message); }
  const PF = eng.PF, A = PF.appjson, T = PF.todos, L = PF.learn, R = PF.run, repo = PF.repo, proc = m[1], runId = m[2];
  const ra = readAdapter(dir, { maxBytes: READ_MAX }), LG = repo.ledger(repo.readOnly(ra, 'Reading what to keep'));
  let kid = '';
  const relevant = (p) => p === '' || p === 'people.json' || /^proposals(\/|$)/.test(p) || p.indexOf('runs/' + proc + '/' + runId) === 0 || p === 'runs' || p === 'runs/' + proc || (kid && (p === 'publications' || p.indexOf('publications/' + kid) === 0));
  const extra = [];
  const problems = () => { const all = LG.problems(), seen = {}; all.forEach((x) => { seen[x.path + '\u0000' + x.kind] = true; }); adapterProblems(ra).forEach((x) => { if (!seen[x.path + '\u0000' + x.kind]) all.push(x); }); return all.filter((x) => relevant(x.path)).concat(extra); };
  const done = (data, code) => { const e = A.envelope(eng.version, new Date().toISOString(), problems(), data, C2); return out(e, code != null ? code : e.complete ? 0 : EXIT.partial); };
  const run0 = { run: { process: proc, id: runId } };
  const held = (why) => done(Object.assign(run0, { status: 'held', preview: why + ' Nothing was written. Check folder availability, then try again.' }), EXIT.partial);
  const nothing = ' Nothing was written.';
  /* The source run, judged with the shared verdict (sourceProblems). */
  const sourceOf = (one) => sourceProblems(PF, one, proc, runId, 'The run this keeps from', 'nothing can be kept from it');
  try {
    const one = await repo.readRunOnly(LG.fs, proc, runId);
    if (!one.found) return failOut('not-found', 'There\'s no run ' + proc + '/' + runId + ' in the team folder.' + nothing, problems());
    const r = one.run;
    sourceOf(one).forEach((q) => extra.push(q));
    if (extra.length) return held('The run this keeps from, or its version, can\'t be trusted as it is.');
    let map; try { map = R.mapOf(r); } catch (e) { return failOut('failed', 'The run\'s checklist can\'t be read here.' + nothing, problems()); }
    if (one.peopleWhy) LG.note('people.json', one.peopleKind || 'unreadable', fileWhy(one.peopleWhy));
    const pw = peopleWhy(one.people);
    if (pw) LG.note('people.json', 'malformed', pw);
    const bad = [], got = await repo.readPlans(LG.fs, bad, null, true), unread = (got.todosUnread || []).slice();
    /* LD: a keep that can't be read holds every keep, whatever run it was kept from: the count at a place is across runs. */
    const holdsKeep = (u) => !u.run || (u.run.process === proc && u.run.id === runId) || /^req-keep-/.test(String(u.file));
    unread.filter(holdsKeep).forEach((u) => extra.push(unreadProblem(u)));
    const records = got.todos || [], people = one.people, NOW = Date.now(), title = String(r.title || r.process);
    /* Item work and spreads go to the checklist the items run: that one's publications are what this keep rests on too. */
    const V = T.view(r, { records: T.recordsFor(records, r), unread: unread.filter((u) => !u.run || (u.run.process === proc && u.run.id === runId)), people, now: NOW });
    const src = noun === 'todo' ? V.byTodo[val['--todo']] : V.bySpread[val['--spread']], loopStep = src ? (noun === 'spread' ? src.loopStep : src.target && src.target.item ? src.target.item.loopStep : '') : '';
    if (loopStep) { const x = PF.map.findStep(map, loopStep); kid = x && x.step.type === 'for.each' ? String(R.fieldsOf(r, x.step).process || '') : ''; }
    const d = kid ? await repo.loadAll(dependsOn(LG.fs, ['publications/' + kid]), { readOnly: true, explain: true, deep: true }) : { processes: [] };
    /* The items' checklist is read whole: a version that fails its check, or none there at all, holds the keep (named), never
       a guess that it needs placement. */
    if (kid) {
      const e = (d.processes || []).filter((x) => x.process === kid)[0];
      if (!e || !(e.pubs || []).length) extra.push({ path: 'publications/' + kid, kind: 'nofile', why: 'The checklist ' + kid + ' that the loop\'s items run isn\'t published in this folder.' });
      else e.pubs.filter((x) => x && !x.ok).forEach((x) => extra.push({ path: 'publications/' + kid + '/' + x.folder + '/', kind: 'malformed', why: x.folder + ' can\'t be used: ' + String(x.why || 'it doesn\'t pass its check') }));
    }
    if (problems().length) return held('Part of the team folder this keep rests on couldn\'t be read.');
    const place = val['--after'] != null ? { after: val['--after'] } : val['--phase'] != null ? { phase: val['--phase'] } : null;
    const K = L.prepare(r, { source: noun === 'todo' ? { todo: val['--todo'] } : { spread: val['--spread'] }, text: val['--text'], reason: val['--reason'], place, by: { tool: tm[1], version: tm[2] },
      records, unread, people, procOf: procOfFrom(d), at: new Date().toISOString(), app: eng.version, now: NOW });
    if (K.held) return held(K.why);
    if (K.taken) return failOut('key-taken', K.why + nothing, problems());
    if (K.why) return failOut('invalid', K.why + nothing, problems());
    const file = 'proposals/' + K.name, pv = K.preview;
    const data = (status) => Object.assign(run0, { status, keep: { id: K.id, file }, source: K.record.source, placed: pv.placed, template: pv.template, anchor: pv.anchor, where: pv.where, needs: pv.needs,
      text: K.record.change.text, reason: K.record.reason || null, changesRun: false,
      preview: status === 'already' ? 'Already kept for next time. Nothing written.\n\n' + pv.words : title + (status === 'would-keep' ? ' — preview only; no files written.' : ' — kept for next time.') + '\n\n' + pv.words });
    /* Right before the write (and before any preview or already, VG: --dry-run makes the same checked reads) the source run
       and its version are read and judged again, and the keep is made again from that read: a source broken, replaced or
       unreadable since the first read writes nothing, and a keep that would now differ is refused, never written from the
       earlier copy. */
    const ra2 = readAdapter(dir, { maxBytes: READ_MAX }), LG2 = repo.ledger(repo.readOnly(ra2, 'Reading what to keep')), now1 = await repo.readRunOnly(LG2.fs, proc, runId);
    const late = now1.found ? sourceOf(now1) : [{ path: 'runs/' + proc + '/' + runId + '/run.json', kind: 'nofile', why: 'The run this keeps from isn\'t in the team folder now.' }];
    /* The checklist the items run is read and judged again too, and the keep is made again from that read, never the first. */
    const d2 = kid ? await repo.loadAll(dependsOn(LG2.fs, ['publications/' + kid]), { readOnly: true, explain: true, deep: true }) : { processes: [] };
    if (kid) {
      const e = (d2.processes || []).filter((x) => x.process === kid)[0];
      if (!e || !(e.pubs || []).length) late.push({ path: 'publications/' + kid, kind: 'nofile', why: 'The checklist ' + kid + ' that the loop\'s items run isn\'t published in this folder now.' });
      else e.pubs.filter((x) => x && !x.ok).forEach((x) => late.push({ path: 'publications/' + kid + '/' + x.folder + '/', kind: 'malformed', why: x.folder + ' can\'t be used: ' + String(x.why || 'it doesn\'t pass its check') }));
    }
    LG2.problems().concat(adapterProblems(ra2)).filter((x) => relevant(x.path)).forEach((q) => { if (!late.some((x) => x.path === q.path && x.kind === q.kind)) late.push(q); });
    if (late.length) { late.forEach((q) => { if (!extra.some((x) => x.path === q.path && x.kind === q.kind)) extra.push(q); }); return held('The run this keeps from, its version or the checklist its items run changed or can\'t be read now.'); }
    /* CD, LA: then proposals/ is read again, last, through the one final check (PF.repo.proposalsFinal: listed, read, listed
       again), and the keep is made again from that read: the count at its place, what is filed under its name and every copy
       of it (one that differs or can't be read) are what the folder holds now. A file that arrived or went during that read
       holds it. */
    const F2 = await repo.proposalsFinal(LG2.fs, { bad: [], two: true }), got2 = F2.got, unread2 = (got2.todosUnread || []).filter(holdsKeep);
    if (F2.moved) late.push({ path: 'proposals', kind: 'still-syncing', why: 'A file in proposals/ arrived or went while it was being read, so what this keep rests on isn\'t known.' });
    LG2.problems().concat(adapterProblems(ra2)).filter((x) => relevant(x.path)).forEach((q) => { if (!late.some((x) => x.path === q.path && x.kind === q.kind)) late.push(q); });
    unread2.forEach((u) => { const q = { path: 'proposals/' + u.file, kind: u.kind === 'newer' ? 'newer' : 'malformed', why: u.kind === 'newer' ? u.why : fileWhy(u.why) }; if (!late.some((x) => x.path === q.path)) late.push(q); });
    if (late.length) { late.forEach((q) => { if (!extra.some((x) => x.path === q.path && x.kind === q.kind)) extra.push(q); }); return held('Something this keep rests on in proposals/ changed or can\'t be read now.'); }
    const K2 = L.prepare(now1.run, { source: noun === 'todo' ? { todo: val['--todo'] } : { spread: val['--spread'] }, text: val['--text'], reason: val['--reason'], place, by: { tool: tm[1], version: tm[2] },
      records: got2.todos || [], unread: unread2, people, procOf: procOfFrom(d2), at: K.record.at, app: eng.version, now: NOW });
    if (K2.held) return held(K2.why);
    if (K2.taken) return failOut('key-taken', K2.why + nothing, problems());
    if (K2.why) return failOut('invalid', K2.why + nothing, problems());
    if (K2.status === 'already' && K2.id === K.id) return done(data('already'));
    if (K2.status !== K.status || K2.id !== K.id || T.text(K2.file) !== T.text(K.file)) return failOut('failed', 'The run this keeps from changed while it was being read, so this keep isn\'t the one checked.' + nothing + ' Run it again.', problems());
    if (dryRun) return done(data('would-keep'));
    let res;
    try { res = writeOnce(dir, ['proposals'], K.name, T.text(K.file)); } catch (e) { return failOut('failed', 'Could not confirm whether the keep was saved. Try again: the same keep is never filed twice. (' + (e && e.message || String(e)) + ')', problems()); }
    if (res !== 'written') {
      /* Filed meanwhile: the same keep is already; anything else under its name is refused. */
      const tk = await takenRecord(PF, dir, K.name), there = tk.record || null;
      if (tk.problem) { extra.push(tk.problem); return held('Something is under this keep\'s name (' + file + ') that can\'t be read back, so whether it is this keep isn\'t known.'); }
      if (!there) return failOut('failed', 'Could not confirm whether the keep was saved. Try again: the same keep is never filed twice.', problems());
      const again = L.prepare(r, { source: K.record.source, text: val['--text'], reason: val['--reason'], place, by: { tool: tm[1], version: tm[2] }, records: records.concat([there]), unread, people, procOf: procOfFrom(d), at: K.record.at, app: eng.version, now: NOW });
      if (again.status !== 'already') return failOut('key-taken', (again.why || 'Something else is already filed under this keep\'s name (' + file + ').') + nothing, problems());
      return done(data('already'));
    }
    return done(data('kept'));
  } catch (e) { return failOut('failed', (e && e.message || String(e)) + nothing, problems()); }
}
const TODO_SUBS = ['list', 'add', 'done', 'wont', 'move', 'reopen', 'suggest-done', 'keep'];
const TODO_VAL = ['--tool', '--key', '--text', '--phase', '--step', '--item', '--attempt', '--todo', '--reason', '--to', '--owner', '--as', '--fact', '--checklist', '--accepts', '--evidence-run'];
function todoWords(json, sub) {
  if (json.error) return 'flightdeck: ' + json.error.why + json.problems.map((x) => '\n  ' + x.path + ': ' + x.why).join('');
  const d = json.data, lines = [];
  if (sub === 'list') {
    lines.push(d.title + ' · ' + d.summary);
    d.todos.forEach((t) => lines.push('  [' + (t.state === 'open' ? ' ' : t.state === 'done' ? 'x' : '-') + '] ' + t.text + (t.gate ? ' (before ' + t.gate + ')' : '') + ' · ' + t.id + (t.state !== 'open' ? ' · ' + t.stateWords : '') + (t.evidence ? ' · on evidence: ' + t.evidence.words : '')));
    d.requests.forEach((q) => lines.push('  ' + q.id + ' · ' + q.op + ' · ' + q.statusWords + (q.why ? ': ' + q.why : '')));
    d.held.forEach((h) => lines.push('  held: ' + h));
  } else lines.push(d.preview);
  json.problems.forEach((x) => lines.push('  ' + x.path + ': ' + x.why));
  return lines.join('\n');
}
async function todoMain(argv) {
  const val = {}, args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && TODO_VAL.indexOf(argv[i - 1]) >= 0));
  if (args[1] === 'keep') return keepMain(argv, 'todo');
  let eng = null;
  const C2 = 2, asJson = argv.includes('--json'), dryRun = argv.includes('--dry-run'), sub = args[1], appOf = () => (eng ? eng.version : versionOf(app()) || '');
  const out = (json, code) => ({ out: asJson ? JSON.stringify(json, null, 2) : todoWords(json, sub), code });
  const failOut = (kind, why, problems, code) => { const F = eng ? eng.PF.appjson : null; return out(F ? F.failure(appOf(), kind, why, problems || [], C2) : { contract: 'flightdeck-read/2', app: appOf(), error: { kind, why }, problems: problems || [] }, code || (kind === 'not-found' ? EXIT.notFound : EXIT.error)); };
  const usage = (why) => failOut('usage', why);
  for (const f of TODO_VAL) {
    const i = argv.indexOf(f);
    if (i < 0) continue;
    if (argv.indexOf(f, i + 1) >= 0) return usage('say ' + f + ' once.');
    if (argv[i + 1] == null || (argv[i + 1].startsWith('--') && f !== '--reason' && f !== '--text')) return usage('say what goes after ' + f + '.');
    val[f] = argv[i + 1];
  }
  const unknown = argv.filter((a, i) => a.startsWith('--') && ['--json', '--dry-run'].concat(TODO_VAL).indexOf(a) < 0 && !(i > 0 && TODO_VAL.indexOf(argv[i - 1]) >= 0));
  if (unknown.length) return usage('todo doesn\'t take ' + unknown.join(', ') + '.');
  if (TODO_SUBS.indexOf(sub) < 0) return usage('say what to do: flightdeck todo ' + TODO_SUBS.join(' | ') + ' <team folder> <process>/<run> ...');
  const m = RUN_KEY.exec(args[3] || '');
  if (!args[2] || !m || args[4]) return usage('say the team folder and the run, for example: flightdeck todo ' + sub + ' <team folder> release-readiness/k3m9p2q8 --json');
  const writes = sub !== 'list';
  let tool = null;
  if (writes) {
    const tm = /^([a-z0-9][a-z0-9-]{0,29})@([A-Za-z0-9][A-Za-z0-9._+-]{0,39})$/.exec(val['--tool'] || '');
    if (!tm) return usage('say which tool asks, with its version, for example --tool release-helper@1.4.0.');
    tool = { name: tm[1], version: tm[2] };
    if (sub === 'suggest-done') {
      if (val['--key'] != null) return usage('suggest-done is named by the evidence it rests on, so it takes no --key: the same evidence is always the same request.');
      if (!val['--fact'] === !val['--evidence-run']) return usage('say what it rests on with one of --fact <fact id> (flightdeck fact list shows them) or --evidence-run <process>/<run id> (a run of the to-do\'s checklist).');
      if (val['--evidence-run'] != null && !RUN_KEY.test(val['--evidence-run'])) return usage('--evidence-run is the run of its checklist as <process>/<run id>.');
    } else if (val['--fact'] != null || val['--evidence-run'] != null) return usage((val['--fact'] != null ? '--fact' : '--evidence-run') + ' goes with suggest-done.');
    else if (!val['--key'] || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(val['--key'])) return usage('say which key with --key: letters, numbers, dots, colons, dashes or underscores, like import-42. The same key always means the same request.');
    if (val['--as'] != null && !/^[A-Za-z0-9_.-]{1,80}$/.test(val['--as'])) return usage('--as is the ID from people.json of the person the tool asks for.');
    const targets = ['--phase', '--step', '--item'].filter((f) => val[f] != null);
    if (sub === 'add' && (val['--text'] == null || targets.length !== 1)) return usage('say what needs doing with --text "..." and where it goes with exactly one of --phase <phase id>, --step <step id> or --item <loop step>/<item uid> [--attempt <n>].');
    if (sub !== 'add' && (targets.length || val['--text'] != null)) return usage('--text and --phase, --step or --item go with add; ' + sub + ' names its to-do with --todo <to-do id>.');
    if (sub !== 'add' && !val['--todo']) return usage('say which to-do with --todo <to-do id> (flightdeck todo list shows them).');
    if (sub === 'add' && val['--todo'] != null) return usage('add makes a new to-do; --todo goes with done, wont, move and reopen.');
    if (val['--to'] != null && sub !== 'move') return usage('--to goes with move.');
    if (sub === 'move' && !val['--to']) return usage('say where it moved with --to <ticket like ABC-123 | https link | process/run>.');
    if (val['--owner'] != null && sub !== 'add') return usage('--owner goes with add.');
    if (val['--attempt'] != null && val['--item'] == null) return usage('--attempt goes with --item.');
    if (val['--checklist'] != null && sub !== 'add') return usage('--checklist goes with add: it names the checklist whose run settles a new to-do.');
    if (val['--accepts'] != null && val['--checklist'] == null) return usage('--accepts goes with --checklist.');
    /* Given, it restricts: an empty list or an empty entry is refused, never read as "any result". */
    if (val['--accepts'] != null && String(val['--accepts']).split(',').some((a) => !a.trim())) return usage('--accepts names one or more results, separated by commas, none of them empty: like --accepts pass or --accepts pass,cleared.');
    if (val['--checklist'] != null && !/^[a-z0-9][a-z0-9-]{0,59}@v[1-9][0-9]{0,8}-[a-z0-9]{1,40}$/.test(val['--checklist'])) return usage('say the checklist as <process>@<version folder>, like smoke-test@v3-k3m9p2q8 (flightdeck processes <team folder> --contract 2 --json lists them under versions).');
  } else if (Object.keys(val).length) return usage('list takes only the team folder, the run and --json.');
  let dir;
  try { eng = loadEngine(); dir = folderArg(args[2], 'todo ' + sub); } catch (e) { return failOut('failed', e.message); }
  const PF = eng.PF, A = PF.appjson, T = PF.todos, R = PF.run, repo = PF.repo, proc = m[1], runId = m[2];
  const ra = readAdapter(dir, { maxBytes: READ_MAX }), L = repo.ledger(repo.readOnly(ra, 'Reading to-dos'));
  const mineRun = (u) => !u || !u.run || (u.run.process === proc && u.run.id === runId);
  /* also: what a checklist-linked to-do depends on besides this run: the runs it rests on and the version it pins.
     ownPub: the run's own version; depCovers: what the shared reader read for its spreads' coverage, once known. */
  const also = [], under = (p, q) => p === q || p.indexOf(q + '/') === 0;
  let ownPub = '', depCovers = () => false;
  const relevant = (p) => p === '' || p === 'people.json' || p === 'proposals' || p === 'proposals/' || p.indexOf('runs/' + proc + '/' + runId) === 0 || p === 'runs' || p === 'runs/' + proc || also.some((q) => under(p, q) || p === q.split('/').slice(0, -1).join('/')) || (!!ownPub && (p === 'publications' || p === 'publications/' + proc || String(p).indexOf(ownPub) === 0)) || depCovers(String(p));
  const extra = [];
  const owned = {};
  const problems = () => { const all = L.problems(), seen = {}; all.forEach((x) => { seen[x.path + '\u0000' + x.kind] = true; }); adapterProblems(ra).forEach((x) => { if (!seen[x.path + '\u0000' + x.kind]) all.push(x); }); const kept = all.filter((x) => relevant(x.path)), has = {}; kept.forEach((x) => { has[x.path + '\u0000' + x.kind] = true; }); return kept.concat(extra.filter((x) => { const k = x.path + '\u0000' + x.kind; if (has[k]) return false; has[k] = true; return true; })).filter((x) => !owned[x.path]).concat(Object.keys(owned).sort().map((k) => owned[k])); };
  const done = (data, code) => { const e = A.envelope(eng.version, new Date().toISOString(), problems(), data, C2); return out(e, code != null ? code : e.complete ? 0 : EXIT.partial); };
  const nothing = writes ? ' Nothing was written.' : '';
  try {
    const one = await repo.readRunOnly(L.fs, proc, runId);
    if (!one.found) return failOut('not-found', 'There\'s no run ' + proc + '/' + runId + ' in the team folder.' + nothing, problems());
    const r = one.run;
    /* SF, UB: a checklist-linked request (add --checklist, suggest-done --evidence-run) rests on this run as runs and run judge
       it, its version included (relevant): judged first, whatever is wrong (torn, newer, an unknown field, no run.json, a
       damaged snapshot, a version that can't be read), and one they wouldn't trust holds, named, before any preview or filing.
       It is read and judged again before a preview and inside the final dependency read (sourceAgain), and must be the run
       first read. */
    const isCk = val['--checklist'] != null || val['--evidence-run'] != null;
    const ckHeld = () => done({ run: { process: proc, id: runId }, status: 'held', preview: 'The run this to-do is on, or its version, can\'t be trusted as it is now.' + nothing + ' Check folder availability, then try again.' }, EXIT.partial);
    const srcJudge = (o1) => sourceProblems(PF, o1, proc, runId, 'The run this to-do is on', 'nothing can rest on it');
    if (isCk) {
      if (r && r.folder) also.push(R.pubDir(r));
      const sp = srcJudge(one);
      if (sp.length) { sp.forEach((q) => extra.push(q)); return ckHeld(); }
    }
    /* A run folder without run.json, or a run.json no reader can read, is named as run, next and runs name it (runFileProblems),
       and reading it is partial (exit 4), as for a run a newer Flightdeck made. */
    if (!r) { const rf = runFileProblems(one, proc + '/' + runId); rf.forEach((x) => L.note(x.path, x.kind, x.why)); return failOut('failed', 'The run ' + proc + '/' + runId + ' couldn\'t be read, so its to-dos can\'t be.' + nothing, problems(), writes || !rf.length ? null : EXIT.partial); }
    /* The run verdict every reader gives (judgeRun: newer, an end or a time it can't read, records it drops), ledgered before
       anything is read from its to-dos or its receipt is judged, as run, next and runs ledger it. */
    judgeRun(PF, r, one.pub).forEach((x) => L.note(x.path, x.kind, x.why));
    if (newerRun(PF, r)) return failOut('failed', 'The run ' + proc + '/' + runId + ' was made with a newer Flightdeck: ' + r._unrunnable + nothing, problems(), writes ? null : EXIT.partial);
    /* The source read again: '' when it is the run first read and still trusted; else held (named) or changed. */
    const RUN0 = JSON.stringify(r);
    const sourceAgain = (oZ) => {
      if (!isCk) return '';
      const sp = oZ && oZ.found ? srcJudge(oZ) : [{ path: 'runs/' + proc + '/' + runId + '/run.json', kind: 'nofile', why: 'The run this to-do is on isn\'t in the team folder now.' }];
      if (sp.length) { sp.forEach((q) => { if (!extra.some((e) => e.path === q.path && e.kind === q.kind)) extra.push(q); }); return 'held'; }
      return JSON.stringify(oZ.run) === RUN0 ? '' : 'changed';
    };
    const SRC_CHANGED = 'The run this to-do is on changed while this request was being read, so it isn\'t the one checked.' + nothing + ' Run it again.';
    const recheck = async () => { const w = sourceAgain(isCk ? await repo.readRunOnly(L.fs, proc, runId) : null); return w === 'held' ? ckHeld() : w === 'changed' ? failOut('failed', SRC_CHANGED, problems()) : null; };
    let map; try { map = R.mapOf(r); } catch (e) { return failOut('failed', 'The run\'s checklist can\'t be read here.' + nothing, problems()); }
    if (one.peopleWhy) L.note('people.json', one.peopleKind || 'unreadable', fileWhy(one.peopleWhy));
    const pw = peopleWhy(one.people);
    if (pw) L.note('people.json', 'malformed', pw);
    /* What its to-dos depend on, through the one shared reader (readDeps): its own records, any that can't say whose they
       are, and the parents' records its requests fulfil; each that can't be read is this command's problem. */
    /* The run's own version, judged as run and next judge it, and (for a run with spreads) everything their coverage reads. */
    if (typeof r.folder === 'string') ownPub = (r.test === true ? 'staged/' : 'publications/') + r.process + '/' + r.folder;
    (one.bad || []).forEach((b) => { if (!extra.some((y) => y.path === b.path)) extra.push({ path: b.path, kind: b.kind || 'unreadable', why: fileWhy(b.why) }); });
    judgeRun(PF, r, one.pub).forEach((x) => { if (!extra.some((y) => y.path === x.path)) extra.push(x); });
    /* PC: a first suggestion's evidence run is expected before anything is previewed or filed, as an existing one's is. */
    const dep = await readDeps(PF, L, r, { people: one.people, unknown: true, suggest: sub === 'suggest-done' ? val['--todo'] : null });
    if (dep.coverage) depCovers = dep.covers;
    /* proposals/ that can't be read: nothing about the run's to-dos and requests is known, living or not (4.0, ND). */
    if (!dep.got) return failOut('failed', 'proposals/ couldn\'t be read, so the run\'s to-dos and requests can\'t be.' + nothing, problems().concat(dep.problems), writes ? null : EXIT.partial);
    const got = dep.got;
    dep.problems.forEach((x) => { if (!extra.some((y) => y.path === x.path) && !L.problems().some((y) => y.path === x.path && relevant(y.path))) extra.push(x); });
    const unread = (got.todosUnread || []).filter(mineRun);
    if (one.peopleWhy || pw) unread.push({ file: 'people.json', why: 'people.json couldn\'t be read, so no one\'s authority over to-dos can be checked.', run: null });
    const records = T.recordsFor(got.todos || [], r), people = one.people, NOW = Date.now();
    /* Every record and unread file read, for what a request depends on elsewhere (a story's facts are on its parent run). */
    const ER = val['--evidence-run'] ? RUN_KEY.exec(val['--evidence-run']) : null;
    const ev = await evidenceRead(PF, L.fs, got, records, ER ? [{ process: ER[1], id: ER[2] }] : []);
    ev.paths.forEach((q) => also.push(q));
    (ev.problems || []).forEach((q) => { if (!problems().some((x) => x.path === q.path && x.kind === q.kind)) extra.push(q); });
    ev.unreadRuns.forEach((k) => { if (!problems().some((x) => under(x.path, 'runs/' + k))) extra.push({ path: 'runs/' + k + '/run.json', kind: 'unreadable', why: 'This run couldn\'t be read, so what rests on it can\'t be checked.' }); });
    const deps = { records: got.todos || [], unread: (got.todosUnread || []).concat(unread.filter((u) => u.file === 'people.json')), evidence: ev };
    const V = T.view(r, { records, unread, people, deps, now: NOW, runs: [r].concat(dep.runs, dep.parentRuns), loops: dep.inputs(L.problems().concat(extra), { people }).loops }), nameOf = A.names(people), title = String(r.title || r.process);
    const cov = dep.coverage ? PF.spreads.coverage(r, V, dep.inputs(L.problems().concat(extra), { people, now: NOW })) : null;
    T.missingOf(V, cov).forEach((x) => { if (!extra.some((y) => y.path === x.path) && !L.problems().some((y) => y.path === x.path)) extra.push(x); });
    const gaps = cov ? cov.spreads.filter((C) => !C.complete).map((C) => C.unresolved[0] || 'Spread "' + C.text + '": what it is owed on can\'t all be read yet.') : [];
    const gateOf = (pl) => (pl ? T.gateTitle(map, pl.beforeGate) : '');
    /* A record another run's evidence needs that can't be read is this command's problem too, named. */
    const noteUnread = (list) => list.forEach((u) => { const p = 'proposals/' + u.file; if (u.file !== 'people.json' && !extra.some((e) => e.path === p)) extra.push(unreadProblem(u)); });
    noteUnread(evidenceUnread(PF, r, V, deps.unread));
    PF.detours.planProblems(r, V.todos, ev).forEach((q) => { also.push(q.path); if (!problems().some((x) => x.path === q.path && x.kind === q.kind)) extra.push(q); });
    const rp = receiptProblem(PF, r, got.todos, got.todosUnread || []);
    if (rp) owned[rp.path] = rp;
    const runEvidenceOf = (x) => (x && x.evidence ? { plan: x.evidence.plan, run: x.evidence.run, answer: x.evidence.answer, result: x.evidence.result, words: PF.detours.evidenceWords(x.evidence) } : null);
    const evidenceOf = (x) => { if (!x || !x.support) return null; const s = x.support; return { fact: s.fact, domain: s.domain, source: s.source, words: PF.facts.TITLE[s.domain] + ' from ' + [s.source.feed, s.source.site, s.source.account].filter(Boolean).join(' · ') + ' (' + s.fact + ')' }; };
    /* VB: inside it the source run is read first and then every other input the request rests on (deps: the version it
       pins, the evidence run and its plans), so one changed after it was first read is what the request is made again from. */
    /* LA: the one final check every request this command files asks last, after every other read it rests on (deps):
       proposals/ listed, read and listed again (PF.repo.proposalsFinal); its unread records are this command's problems,
       and a file that arrived or went during the read holds it. The caller builds its request again from what it gives. */
    const finalRead = async (deps) => {
      const F2 = await repo.proposalsFinal(L.fs, { bad: [], two: true, deps: async (fs) => { const src = isCk ? await repo.readRunOnly(fs, proc, runId) : null; const d = deps ? await deps(fs) : null; return { d, src }; } }), got2 = F2.got, unread2 = (got2.todosUnread || []).filter(mineRun);
      unread2.forEach((u) => { const p = 'proposals/' + u.file; if (!extra.some((e) => e.path === p)) extra.push({ path: p, kind: u.kind === 'newer' ? 'newer' : 'malformed', why: u.kind === 'newer' ? u.why : fileWhy(u.why) }); });
      if (F2.moved) extra.push({ path: 'proposals', kind: 'still-syncing', why: 'A file in proposals/ arrived or went while it was being read, so what this request rests on isn\'t known.' });
      if (one.peopleWhy || pw) unread2.push({ file: 'people.json', why: 'people.json couldn\'t be read, so no one\'s authority over to-dos can be checked.', run: null });
      return { got: got2, unread: unread2, records: T.recordsFor(got2.todos || [], r), deps: F2.deps.d, src: sourceAgain(F2.deps.src), sig: F2.sig };
    };
    const LATE = 'Something this request rests on in proposals/ changed or can\'t be read now.';
    if (sub === 'list') {
      const open = V.todos.filter((x) => x.state === 'open').length;
      return done({ run: { process: proc, id: runId }, title, living: !!r.living, ended: !!r.ended,
        summary: 'To-dos: ' + (V.todos.length - open) + ' of ' + V.todos.length + ' resolved' + (V.broken || V.unread.length || V.held.length ? ' · held' : ''),
        todos: V.todos.map((x) => ({ id: x.id, text: x.text, state: x.state, stateWords: T.STATE_WORDS[x.state], target: x.target || null, placement: x.placement || null, beforeGate: x.placement ? x.placement.beforeGate : null, gate: gateOf(x.placement) || null,
          owner: x.owner ? nameOf(x.owner) : null, reason: x.why || null, addedReason: x.reason || null, to: x.to || null, evidence: evidenceOf(x) || runEvidenceOf(x),
          checklist: x.checklist || null, provenance: PF.detours.provenance(r, x, ev) || null })),
        requests: T.requestsOf(V).map((q) => ({ id: q.id, kind: q.kind, op: q.op, todo: q.todo || null, status: q.status, statusWords: T.WORDS[q.status] || q.status, why: q.why || null, by: q.by || null, requester: q.requester || null, at: q.at || null, evidence: q.support ? evidenceOf(q) : q.evidence ? runEvidenceOf(q) : null })),
        held: (V.broken ? [V.broken.why] : []).concat(V.unread.map((u) => String(u.file) + ': ' + u.why), V.held.map((h) => h.record + ': ' + h.why), gaps) }, gaps.length ? EXIT.partial : undefined);
    }
    /* suggest-done (4.0 slice 4): a done on one fact's evidence, as PF.facts.supportFor checks it now. Its name comes from the
       to-do's opening and what the evidence says, so asking again (any tool, any time, a re-sync that only moved the time)
       is the same request: already, once filed, whatever became of it. */
    const suggestDone = async () => {
      const FX = PF.facts, x = V.byTodo[val['--todo']], sid0 = { run: { process: proc, id: runId } };
      /* What is already under a suggestion's name is this one only when it is this run's done on this to-do, on evidence;
         asked of what was read first and of what is found there after a create that lost a race alike. */
      const ours = (y) => !!(y && y.run && y.run.process === proc && y.run.id === runId && y.op === 'done' && y.todo === x.id && y.support);
      const held = (why) => done(Object.assign(sid0, { status: 'held', preview: why + ' Nothing was written. Check folder availability, then try again.' }), EXIT.partial);
      if (!x) return (V.broken || V.unread.length || V.held.length) ? held('The to-do can\'t be read in order yet.') : failOut('invalid', 'That to-do isn\'t in this run.' + nothing, problems());
      const it = FX.itemOfTodo(r, x), FV = it ? FX.view(it.run, deps) : null, fr = FV ? FV.byId[val['--fact']] : null;
      /* What the proposed support rests on (PC), from the same manifest as a filed one's: the run the facts are on, its pinned
         version, and every fact the named one saw. The named fact itself missing is the caller's mistake, said below. */
      if (x) PF.facts.expected(r, { support: { fact: val['--fact'] } }, x, { records: deps.records, unread: deps.unread, runs: [r].concat(dep.runs, dep.parentRuns), unreadRun: dep.inputs(L.problems().concat(extra), { people }).loops.unreadRun })
        .filter((m) => m.path !== 'proposals/' + val['--fact'] + '.json').forEach((m) => { if (!extra.some((y) => y.path === m.path) && !L.problems().some((y) => y.path === m.path)) extra.push(m); });
      /* Anything it depends on that can't be read holds it first, an earlier receipt included: whether it still stands isn't known. */
      if (FV) noteUnread(FV.unread);
      if (problems().length) return held('Part of the team folder this depends on couldn\'t be read.');
      if (fr && fr.loopStep === it.loopStep && fr.uid === it.uid && fr.attempt === it.attempt) {
        const sid = FX.suggestionId(x.id, FX.incarnationOf(x), fr.source, fr.domain, fr.content), sfile = 'proposals/' + sid + '.json';
        const taken = (got.todos || []).filter((y) => y.id === sid)[0];
        if (taken && !ours(taken)) return failOut('key-taken', 'A different record is already filed under this suggestion\'s name (' + sfile + ').' + nothing, problems());
        if (taken) {
          const q0 = T.requestsOf(V).filter((q) => q.id === sid)[0];
          return done(Object.assign(sid0, { status: 'already', request: { id: sid, file: sfile }, preview: 'Already suggested on this evidence (' + (q0 ? T.WORDS[q0.status] || q0.status : 'not read in order yet') + '). Nothing written.' }));
        }
        if ((got.todosUnread || []).some((u) => u.file === sid + '.json')) return held('A suggestion on this evidence is in the folder but can\'t be read yet.');
      }
      if (FV) noteUnread(FV.unread);
      if (problems().length) return held('Part of the team folder this depends on couldn\'t be read.');
      const S = FX.supportFor(r, x, val['--fact'], { records: deps.records, unread: deps.unread, now: NOW });
      if (S.held) return held(S.why);
      if (S.why) return failOut('invalid', S.why + nothing, problems());
      const body = { op: 'done', todo: x.id, support: S.support };
      if (val['--reason'] != null) body.reason = val['--reason'];
      if (val['--as'] != null) body.requester = val['--as'];
      const AT0 = new Date().toISOString(), P = T.prepare(r, { body, by: { tool: tool.name, version: tool.version }, records, unread, people, deps, now: NOW, at: AT0, app: eng.version });
      if (P.why) return failOut('invalid', P.why + nothing, problems());
      const pv = P.preview, needs = pv.status === 'waiting' ? 'person' : pv.status === 'queued' ? 'delegation' : 'none', file = 'proposals/' + P.name;
      const data = (status) => Object.assign(sid0, { status, request: { id: P.id, file }, op: 'done', todo: x.id,
        evidence: { fact: S.support.fact, domain: S.support.domain, source: S.support.source, words: S.words },
        authority: { needs, why: pv.why || null, requester: body.requester || null, approvesNothing: true },
        consequence: { reopens: pv.consequence.reopens, releases: pv.consequence.releases }, recorder: pv.recorder || null, queue: T.WORDS[pv.status] || pv.status,
        preview: title + (status === 'would-request' ? ' — preview only; no files written.' : ' — requested.') + '\n\n' + pv.words + ' Evidence: ' + S.words + ' Applying it checks the evidence again.' + (body.requester ? ' Asked for ' + body.requester + '; that is not their approval.' : ''), appliedBy: 'the recorder' });
      if (dryRun) return done(data('would-request'));
      /* LA: proposals/ (the facts too) read last, and the suggestion made again from that read before it is filed. */
      const Z = await finalRead();
      if (problems().length) return held(LATE);
      const depsZ = { records: Z.got.todos || [], unread: Z.got.todosUnread || [], evidence: ev };
      const SZ = FX.supportFor(r, x, val['--fact'], { records: depsZ.records, unread: depsZ.unread, now: NOW });
      if (SZ.held) return held(SZ.why);
      if (SZ.why) return failOut('invalid', SZ.why + nothing, problems());
      const PZ = T.prepare(r, { body: Object.assign({}, body, { support: SZ.support }), by: { tool: tool.name, version: tool.version }, records: Z.records, unread: Z.unread, people, deps: depsZ, now: NOW, at: AT0, app: eng.version });
      if (PZ.why) return failOut('invalid', PZ.why + nothing, problems());
      if (T.text(PZ.file) !== T.text(P.file)) return failOut('failed', 'What this suggestion rests on changed while it was being read, so it isn\'t the one checked.' + nothing + ' Run it again.', problems());
      let res;
      try { res = writeOnce(dir, ['proposals'], P.name, T.text(P.file)); } catch (e) { return failOut('failed', UNCERTAIN + ' (' + (e && e.message || String(e)) + ')', problems()); }
      if (res !== 'written') {
        /* Its name is its evidence: the same suggestion filed meanwhile is already; anything else there is refused. */
        const tk = await takenRecord(PF, dir, P.name), there = tk.record || null;
        if (tk.problem) { extra.push(tk.problem); return held('Something is under this suggestion\'s name (' + file + ') that can\'t be read back, so whether it is this suggestion isn\'t known.'); }
        if (!there) return failOut('failed', UNCERTAIN, problems());
        if (!ours(there)) return failOut('key-taken', 'A different record is already filed under this suggestion\'s name (' + file + '). Nothing was written.', problems());
        return done(Object.assign(data('requested'), { status: 'already', preview: 'Already suggested on this evidence. Nothing written.' }));
      }
      return done(data('requested'));
    };
    /* suggest-done --evidence-run (4.0 slice 5): a done on one run its evidence plan started, as PF.detours.evidenceFor
       checks it now. Named by the to-do and that evidence (PF.detours.requestId), so asking again is already. */
    const suggestOnRun = async () => {
      const DT = PF.detours, x = V.byTodo[val['--todo']], sid0 = { run: { process: proc, id: runId } };
      const ours = (y) => !!(y && y.run && y.run.process === proc && y.run.id === runId && y.op === 'done' && x && y.todo === x.id && y.evidence);
      const held = (why) => done(Object.assign(sid0, { status: 'held', preview: why + ' Nothing was written. Check folder availability, then try again.' }), EXIT.partial);
      if (!x) return (V.broken || V.unread.length || V.held.length) ? held('The to-do can\'t be read in order yet.') : failOut('invalid', 'That to-do isn\'t in this run.' + nothing, problems());
      if (problems().length) return held('Part of the team folder this depends on couldn\'t be read.');
      if (x.checklist && x.checklist.process !== ER[1]) return failOut('invalid', 'This to-do is settled by a run of ' + x.checklist.process + ', not ' + ER[1] + '.' + nothing, problems());
      const alreadyOut = (sid) => { const q0 = T.requestsOf(V).filter((q) => q.id === sid)[0]; return done(Object.assign(sid0, { status: 'already', request: { id: sid, file: 'proposals/' + sid + '.json' }, preview: 'Already asked on this run (' + (q0 ? T.WORDS[q0.status] || q0.status : x.state !== 'open' ? 'the to-do is ' + String(T.STATE_WORDS[x.state] || x.state).toLowerCase() + ' now' : 'not read in order yet') + '). Nothing written.' })); };
      /* The identical request (the same evidence, so the same name) is already, whatever became of its to-do since: it is
         recognized before the to-do's state is judged, so a retry after it was applied never reads as a new refusal. */
      if (x.state !== 'open') {
        const E0 = DT.evidenceFor(r, Object.assign({}, x, { state: 'open' }), ER[2], ev), sid1 = E0.evidence ? DT.requestId(x.id, E0.evidence) : '';
        const had = sid1 ? (got.todos || []).filter((y) => y.id === sid1)[0] : null;
        if (had && ours(had)) return alreadyOut(sid1);
      }
      const E = DT.evidenceFor(r, x, ER[2], ev);
      if (E.held) return held(E.why);
      if (E.why) return failOut('invalid', E.why + nothing, problems());
      const sid = DT.requestId(x.id, E.evidence), sfile = 'proposals/' + sid + '.json', taken = (got.todos || []).filter((y) => y.id === sid)[0];
      if (taken && !ours(taken)) return failOut('key-taken', 'A different record is already filed under this request\'s name (' + sfile + ').' + nothing, problems());
      if (taken) return alreadyOut(sid);
      if ((got.todosUnread || []).some((u) => u.file === sid + '.json')) return held('A request on this run is in the folder but can\'t be read yet.');
      const body = { op: 'done', todo: x.id, evidence: E.evidence };
      if (val['--reason'] != null) body.reason = val['--reason'];
      if (val['--as'] != null) body.requester = val['--as'];
      const AT0 = new Date().toISOString(), P = T.prepare(r, { body, by: { tool: tool.name, version: tool.version }, records, unread, people, deps, now: NOW, at: AT0, app: eng.version });
      if (P.why) return failOut('invalid', P.why + nothing, problems());
      const pv = P.preview, needs = pv.status === 'waiting' ? 'person' : pv.status === 'queued' ? 'delegation' : 'none', file = 'proposals/' + P.name;
      const data = (status) => Object.assign(sid0, { status, request: { id: P.id, file }, op: 'done', todo: x.id, evidence: runEvidenceOf(body),
        authority: { needs, why: pv.why || null, requester: body.requester || null, approvesNothing: true },
        consequence: { reopens: pv.consequence.reopens, releases: pv.consequence.releases }, recorder: pv.recorder || null, queue: T.WORDS[pv.status] || pv.status,
        preview: title + (status === 'would-request' ? ' — preview only; no files written.' : ' — requested.') + '\n\n' + pv.words + ' Evidence: ' + E.words + ' Applying it checks that run again.' + (body.requester ? ' Asked for ' + body.requester + '; that is not their approval.' : ''), appliedBy: 'the recorder' });
      /* LA: the evidence is read again (proposals/, then the runs its plans name), then proposals/ last; the plans the
         evidence was judged on must be what that last read finds, and the request is made again from it. */
      const Z = await finalRead(async (fs) => { const gA = await repo.readPlans(fs, [], null, true); const evA = await evidenceRead(PF, fs, gA, T.recordsFor(gA.todos || [], r), [{ process: ER[1], id: ER[2] }]); return { got: gA, ev: evA }; });
      if (Z.src === 'held') return ckHeld();
      if (Z.src === 'changed') return failOut('failed', SRC_CHANGED, problems());
      const evZ = Z.deps.ev;
      (evZ.problems || []).forEach((q) => { if (!problems().some((y) => y.path === q.path && y.kind === q.kind)) extra.push(q); });
      evZ.unreadRuns.forEach((k) => { if (!problems().some((y) => under(y.path, 'runs/' + k))) extra.push({ path: 'runs/' + k + '/run.json', kind: 'unreadable', why: 'This run couldn\'t be read, so what rests on it can\'t be checked.' }); });
      if (repo.proposalsSig(Z.deps.got) !== Z.sig) extra.push({ path: 'proposals', kind: 'still-syncing', why: 'proposals/ changed while the evidence was being read, so what this request rests on isn\'t known.' });
      if (problems().length) return held(LATE);
      const depsZ = { records: Z.got.todos || [], unread: Z.got.todosUnread || [], evidence: evZ };
      const xZ = T.view(r, { records: Z.records, unread: Z.unread, people, deps: depsZ, now: NOW }).byTodo[x.id];
      const EZ = xZ ? DT.evidenceFor(r, xZ, ER[2], evZ) : { why: 'That to-do isn\'t in this run now.' };
      if (EZ.held) return held(EZ.why);
      if (EZ.why) return failOut('invalid', EZ.why + nothing, problems());
      const sidZ = DT.requestId(xZ.id, EZ.evidence), takenZ = (Z.got.todos || []).filter((y) => y.id === sidZ)[0];
      if (sidZ !== sid) return failOut('failed', 'The evidence changed while it was being read, so this request isn\'t the one checked.' + nothing + ' Run it again.', problems());
      if (takenZ && !ours(takenZ)) return failOut('key-taken', 'A different record is already filed under this request\'s name (' + sfile + ').' + nothing, problems());
      if (takenZ) return alreadyOut(sid);
      const PZ = T.prepare(r, { body, by: { tool: tool.name, version: tool.version }, records: Z.records, unread: Z.unread, people, deps: depsZ, now: NOW, at: AT0, app: eng.version });
      if (PZ.why) return failOut('invalid', PZ.why + nothing, problems());
      if (T.text(PZ.file) !== T.text(P.file)) return failOut('failed', 'What this request rests on changed while it was being read, so it isn\'t the one checked.' + nothing + ' Run it again.', problems());
      /* VB: a preview makes the same final reads and judgments as a request that is filed. */
      if (dryRun) return done(data('would-request'));
      let res;
      try { res = writeOnce(dir, ['proposals'], P.name, T.text(P.file)); } catch (e) { return failOut('failed', UNCERTAIN + ' (' + (e && e.message || String(e)) + ')', problems()); }
      if (res !== 'written') {
        const tk = await takenRecord(PF, dir, P.name), there = tk.record || null;
        if (tk.problem) { extra.push(tk.problem); return held('Something is under this request\'s name (' + file + ') that can\'t be read back, so whether it is this request isn\'t known.'); }
        if (!there) return failOut('failed', UNCERTAIN, problems());
        if (!ours(there)) return failOut('key-taken', 'A different record is already filed under this request\'s name (' + file + '). Nothing was written.', problems());
        return done(Object.assign(data('requested'), { status: 'already', preview: 'Already asked on this run. Nothing written.' }));
      }
      return done(data('requested'));
    };
    if (sub === 'suggest-done') return val['--evidence-run'] ? suggestOnRun() : suggestDone();
    const id = T.idFor(tool.name, val['--key']), file = 'proposals/' + id + '.json';
    if (unread.some((u) => u.file === id + '.json')) return done({ run: { process: proc, id: runId }, status: 'held', request: { id, file }, preview: 'A request under this key is in the folder but can\'t be read yet. Nothing written. Check folder availability, then retry with the same key.' });
    const body = { op: sub };
    let pinAgain = null;
    if (sub === 'add') {
      body.text = val['--text'];
      if (val['--phase'] != null) body.target = { phase: val['--phase'] };
      else if (val['--step'] != null) body.target = { step: val['--step'] };
      else {
        const im = /^([A-Za-z0-9][A-Za-z0-9-]{0,59})\/(.{1,64})$/.exec(val['--item']), at = val['--attempt'] == null ? 1 : +val['--attempt'];
        if (!im || !/^[1-9][0-9]{0,5}$/.test(String(val['--attempt'] == null ? 1 : val['--attempt']))) return usage('--item is <loop step>/<item uid> and --attempt a whole number from 1.');
        body.target = { item: { loopStep: im[1], uid: im[2], attempt: at } };
      }
      if (val['--owner'] != null) body.owner = val['--owner'];
      /* --checklist (4.0 slice 5): the exact version whose run settles it, read whole; a version that can't be read holds. */
      if (val['--checklist'] != null) {
        const cm = /^([^@]+)@(.+)$/.exec(val['--checklist']), cp = cm[1], cf = cm[2];
        also.push('publications/' + cp + '/' + cf);
        const dd = await repo.loadAll(dependsOn(L.fs, ['publications/' + cp]), { readOnly: true, explain: true, deep: true });
        const e = (dd.processes || []).filter((y) => y.process === cp)[0], badPub = e ? (e.pubs || []).filter((y) => y && !y.ok && y.folder === cf)[0] : null;
        if (badPub) extra.push({ path: 'publications/' + cp + '/' + cf + '/', kind: 'malformed', why: cf + ' can\'t be used: ' + String(badPub.why || 'it doesn\'t pass its check') });
        if (problems().length) return done({ run: { process: proc, id: runId }, status: 'held', request: { id, file }, preview: 'The checklist it pins (' + val['--checklist'] + ') couldn\'t be read whole, so nothing was written. Check folder availability, then retry with the same key.' }, EXIT.partial);
        const accepts = val['--accepts'] != null ? String(val['--accepts']).split(',').map((a) => a.trim()).filter(Boolean) : null;
        const Q = PF.detours.pinFor(procOfFrom(dd)(cp), cp, cf, accepts);
        if (Q.why) return failOut('invalid', Q.why + nothing, problems());
        body.checklist = Q.checklist;
        pinAgain = { cp, cf, accepts };
      }
    } else body.todo = val['--todo'];
    if (val['--reason'] != null) body.reason = val['--reason'];
    if (val['--to'] != null) body.to = val['--to'];
    if (val['--as'] != null) body.requester = val['--as'];
    /* A retry under the same key is judged on what was first asked, before the run's state now: the same ask says already
       (even once applied), anything else under the key is refused, naming what changed. */
    const prior = records.filter((x) => x.id === id)[0] || (got.todos || []).filter((x) => x.id === id)[0];
    if (prior) {
      const dA = T.askDiffers(prior, r, body);
      if (dA.length) return failOut('key-taken', 'This key already names a different request (' + file + '). Changed fields: ' + dA.join(', ') + '. Read it (flightdeck todo list) before choosing a new key. Nothing was written.', problems());
      const q0 = T.requestsOf(V).filter((q) => q.id === id)[0];
      return done({ run: { process: proc, id: runId }, status: 'already', request: { id, file }, preview: 'Already requested (' + (q0 ? T.WORDS[q0.status] || q0.status : 'not read in order yet') + '). Nothing written.' });
    }
    /* After a retry is recognized, before anything is judged: a dependency that can't be read holds the ask (exit 4), never
       a refusal that reading it again could lift. */
    if (problems().length) return done({ run: { process: proc, id: runId }, status: 'held', request: { id, file }, preview: 'Part of the team folder this depends on couldn\'t be read, so nothing was written. Check folder availability, then retry with the same key.' });
    const AT0 = new Date().toISOString(), P = T.prepare(r, { body, by: { tool: tool.name, version: tool.version, key: val['--key'] }, records, unread, people, deps, now: NOW, at: AT0, app: eng.version });
    if (P.why) return failOut('invalid', P.why + ' Nothing was written.', problems());
    const pv = P.preview, needs = pv.status === 'waiting' ? 'person' : pv.status === 'queued' ? 'delegation' : 'none';
    const data = (status) => ({ run: { process: proc, id: runId }, status, request: { id, file }, op: pv.op, todo: pv.todo, placement: pv.placement, gate: pv.gate || null, checklist: body.checklist || null,
      authority: { needs, why: pv.why || null, requester: body.requester || null, approvesNothing: true },
      consequence: { reopens: pv.consequence.reopens, releases: pv.consequence.releases }, recorder: pv.recorder || null, queue: T.WORDS[pv.status] || pv.status,
      preview: title + (status === 'would-request' ? ' — preview only; no files written.' : ' — requested.') + '\n\n' + pv.words + (body.requester ? ' Asked for ' + body.requester + '; that is not their approval.' : ''), appliedBy: 'the recorder' });
    if (dryRun && !pinAgain) { const rc = await recheck(); if (rc) return rc; return done(data('would-request')); }
    /* LA: proposals/ is read last (after the run, its evidence and the version it pins), and the request is made again from
       that read: one under this key filed meanwhile, a copy of it that differs or can't be read, or a file that arrived or
       went during the read, files nothing. VB: with --checklist the version it pins is read and judged again there, after
       the source, and the pin made again from that read (a preview too). */
    const Z = await finalRead(pinAgain ? (fs) => repo.loadAll(dependsOn(fs, ['publications/' + pinAgain.cp]), { readOnly: true, explain: true, deep: true }) : null);
    if (Z.src === 'held') return ckHeld();
    if (Z.src === 'changed') return failOut('failed', SRC_CHANGED, problems());
    if (pinAgain) {
      const { cp, cf, accepts } = pinAgain, dd2 = Z.deps, e2 = (dd2.processes || []).filter((y) => y.process === cp)[0], bad2 = e2 ? (e2.pubs || []).filter((y) => y && !y.ok && y.folder === cf)[0] : null;
      if (bad2 && !extra.some((q) => q.path === 'publications/' + cp + '/' + cf + '/')) extra.push({ path: 'publications/' + cp + '/' + cf + '/', kind: 'malformed', why: cf + ' can\'t be used: ' + String(bad2.why || 'it doesn\'t pass its check') });
      const Q2 = PF.detours.pinFor(procOfFrom(dd2)(cp), cp, cf, accepts);
      if (!problems().length && Q2.why) extra.push({ path: 'publications/' + cp + '/' + cf + '/', kind: Q2.held ? 'unusable' : 'nofile', why: Q2.why });
      if (problems().length) return done({ run: { process: proc, id: runId }, status: 'held', request: { id, file }, preview: 'The checklist it pins (' + val['--checklist'] + ') changed or can\'t be read whole now, so nothing was written. Check folder availability, then retry with the same key.' }, EXIT.partial);
      if (JSON.stringify(Q2.checklist) !== JSON.stringify(body.checklist)) return failOut('failed', 'The checklist it pins changed while this request was being read, so it isn\'t the one checked.' + nothing + ' Retry with the same key.', problems());
    }
    if (problems().length) return done({ run: { process: proc, id: runId }, status: 'held', request: { id, file }, preview: LATE + ' Nothing was written. Check folder availability, then retry with the same key.' }, EXIT.partial);
    const priorZ = (Z.got.todos || []).filter((x) => x.id === id);
    if (priorZ.some((x) => T.askDiffers(x, r, body).length)) return failOut('key-taken', 'This key already names a different request (' + file + '). Read it (flightdeck todo list) before choosing a new key. Nothing was written.', problems());
    if (priorZ.length) return done({ run: { process: proc, id: runId }, status: 'already', request: { id, file }, preview: 'Already requested. Nothing written.' });
    const depsZ = { records: Z.got.todos || [], unread: (Z.got.todosUnread || []).concat(Z.unread.filter((u) => u.file === 'people.json')), evidence: ev };
    const PZ = T.prepare(r, { body, by: { tool: tool.name, version: tool.version, key: val['--key'] }, records: Z.records, unread: Z.unread, people, deps: depsZ, now: NOW, at: AT0, app: eng.version });
    if (PZ.why) return failOut('invalid', PZ.why + ' Nothing was written.', problems());
    if (T.text(PZ.file) !== T.text(P.file)) return failOut('failed', 'What this request rests on changed while it was being read, so it isn\'t the one checked. Nothing was written. Retry with the same key.', problems());
    if (dryRun) return done(data('would-request'));
    let res;
    try { res = writeOnce(dir, ['proposals'], P.name, T.text(P.file)); } catch (e) { return failOut('failed', UNCERTAIN + ' (' + (e && e.message || String(e)) + ')', problems()); }
    if (res !== 'written') {
      /* Taken meanwhile: the same ask is already; another one under this key is refused. */
      const tk = await takenRecord(PF, dir, P.name), there = tk.record || null;
      if (tk.problem) { extra.push(tk.problem); return done(Object.assign(data('requested'), { status: 'held', preview: 'Something is under this request\'s name (' + file + ') that can\'t be read back, so whether it is this request isn\'t known. Nothing more was written. Check folder availability, then retry with the same key.' }), EXIT.partial); }
      if (!there) return failOut('failed', UNCERTAIN, problems());
      if (T.askDiffers(there, r, body).length) return failOut('key-taken', 'This key already names a different request (' + file + '). Read it (flightdeck todo list) before choosing a new key. Nothing was written.', problems());
      return done(Object.assign(data('requested'), { status: 'already', preview: 'Already requested. Nothing written.' }));
    }
    return done(data('requested'));
  } catch (e) { return failOut('failed', (e && e.message || String(e)) + nothing, problems()); }
}
const LOOP_SUBS = ['read', 'sync', 'add', 'exclude', 'restore', 'exception', 'withdraw', 'owner', 'choose', 'plan', 'review', 'start', 'start-all', 'approve', 'send-back', 'resolve'];
const LOOP_VAL = ['--from', '--key', '--tool', '--keys', '--title', '--link', '--item', '--reason', '--approver', '--owner', '--as', '--accept', '--keep', '--run', '--record', '--outcome'];
const UNCERTAIN = 'Could not confirm whether the request was saved. Retry with the same key; a new key could ask twice.';
function loopWords(json, sub) {
  if (json.error) return 'flightdeck: ' + json.error.why + json.problems.map((x) => '\n  ' + x.path + ': ' + x.why).join('');
  const d = json.data, lines = [];
  if (sub === 'read') {
    lines.push(d.title + ' · ' + d.summary);
    if (d.noun) lines.push(d.items.length + ' ' + (d.items.length === 1 ? d.noun.one : d.noun.many) + ' listed' + (d.source ? ', fed by ' + d.source : ''));
    if (d.observation) lines.push('Last observed ' + d.observation.observedAt + (d.observation.complete ? '' : ' (not complete: ' + d.observation.why + ')'));
    if (d.approval) lines.push('Approved by ' + d.approval.by + ': ' + d.approval.summary);
    if (d.review.length || d.changes.length) lines.push('Approval needs review:', ...d.review.concat(d.changes).map((x) => '  ' + x));
    d.blockers.forEach((b) => lines.push('  ' + b.text));
    d.pending.forEach((p) => lines.push('  ' + p.key + ' · proposed removal'));
  } else lines.push(d.preview);
  json.problems.forEach((x) => lines.push('  ' + x.path + ': ' + x.why));
  return lines.join('\n');
}
async function loopMain(argv) {
  const val = {}, args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && LOOP_VAL.indexOf(argv[i - 1]) >= 0));
  let eng = null;
  const C2 = 2, asJson = argv.includes('--json'), dryRun = argv.includes('--dry-run'), sub = args[1], appOf = () => (eng ? eng.version : versionOf(app()) || '');
  const out = (json, code) => ({ out: asJson ? JSON.stringify(json, null, 2) : loopWords(json, sub), code });
  const failOut = (kind, why, problems, code) => { const F = eng ? eng.PF.appjson : null; return out(F ? F.failure(appOf(), kind, why, problems || [], C2) : { contract: 'flightdeck-read/2', app: appOf(), error: { kind, why }, problems: problems || [] }, code || (kind === 'not-found' ? EXIT.notFound : EXIT.error)); };
  const usage = (why) => failOut('usage', why);
  for (const f of LOOP_VAL) { const i = argv.indexOf(f); if (i >= 0) { if (argv[i + 1] == null || (argv[i + 1].startsWith('--') && f !== '--reason')) return usage('say what goes after ' + f + '.'); val[f] = argv[i + 1]; } }
  const unknown = argv.filter((a, i) => a.startsWith('--') && ['--json', '--dry-run'].concat(LOOP_VAL).indexOf(a) < 0 && !(i > 0 && LOOP_VAL.indexOf(argv[i - 1]) >= 0));
  if (unknown.length) return usage('loop doesn\'t take ' + unknown.join(', ') + '.');
  if (LOOP_SUBS.indexOf(sub) < 0) return usage('say what to do: flightdeck loop ' + LOOP_SUBS.join(' | ') + ' <team folder> <process>/<run> <loop step> ...');
  const m = RUN_KEY.exec(args[3] || ''), stepId = args[4];
  if (!args[2] || !m || !stepId || args[5] || !/^[a-z0-9][a-z0-9-]{0,59}$/i.test(stepId)) return usage('say the team folder, the parent run and its loop step, for example: flightdeck loop ' + sub + ' <team folder> release-readiness/k3m9p2q8 stories --json');
  const writes = sub !== 'read';
  let tool = null;
  if (writes) {
    const tm = /^([a-z0-9][a-z0-9-]{0,29})@([A-Za-z0-9_.+-]{1,40})$/.exec(val['--tool'] || '');
    if (!tm) return usage('say which tool asks, with its version, for example --tool release-helper@1.4.0.');
    tool = { name: tm[1], version: tm[2] };
    if (!val['--key'] || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(val['--key'])) return usage('say which key with --key: lowercase letters, numbers, dots, dashes or underscores, like import-42. The same key always means the same request.');
  }
  let dir;
  try { eng = loadEngine(); dir = folderArg(args[2], 'loop ' + sub); } catch (e) { return failOut('failed', e.message); }
  const PF = eng.PF, A = PF.appjson, LP = PF.loop, R = PF.run, repo = PF.repo, proc = m[1], runId = m[2];
  const ra = readAdapter(dir, { maxBytes: READ_MAX }), L = repo.ledger(repo.readOnly(ra, 'Reading a loop'));
  let childProc = '';
  const relevant = (p) => p === '' || /^proposals(\/|$)/.test(p) || p === 'people.json' || p.indexOf('runs/' + proc + '/' + runId) === 0 || (!!childProc && p.indexOf('runs/' + childProc) === 0) || p === 'runs' || p === 'runs/' + proc;
  const more = [];
  const problems = () => { const all = L.problems(), seen = {}; all.forEach((x) => { seen[x.path + '\u0000' + x.kind] = true; }); adapterProblems(ra).forEach((x) => { if (!seen[x.path + '\u0000' + x.kind]) all.push(x); }); return all.filter((x) => relevant(x.path)).concat(more); };
  const done = (data) => { const e = A.envelope(eng.version, new Date().toISOString(), problems(), data, C2); return out(e, e.complete ? 0 : EXIT.partial); };
  try {
    const one = await repo.readRunOnly(L.fs, proc, runId);
    if (!one.found) return failOut('not-found', 'There\'s no run ' + proc + '/' + runId + ' in the team folder.' + (writes ? ' Nothing was written.' : ''), problems());
    const r = one.run;
    if (!r) return failOut('failed', 'The run ' + proc + '/' + runId + ' couldn\'t be read, so its loop can\'t be.' + (writes ? ' Nothing was written.' : ''), problems());
    if (newerRun(PF, r)) return failOut('failed', 'The run ' + proc + '/' + runId + ' was made with a newer Flightdeck: ' + r._unrunnable + (writes ? ' Nothing was written.' : ''), problems());
    let map; try { map = R.mapOf(r); } catch (e) { return failOut('failed', 'The run\'s checklist can\'t be read here.', problems()); }
    const x = PF.map.findStep(map, stepId);
    if (!x || x.step.type !== 'for.each') return failOut('not-found', 'Step ' + stepId + ' of ' + proc + '/' + runId + ' isn\'t a loop ({for.each}).' + (writes ? ' Nothing was written.' : ''), problems());
    /* A kind of item this copy doesn't know: the run is read-only here, named by its kind; no other kind stands in. */
    if (!LP.kindOf(String(R.fieldsOf(r, x.step).items || '').trim())) return failOut('failed', (r._unrunnable || 'Step ' + stepId + ' takes a kind of item this copy of Flightdeck doesn\'t know.') + (writes ? ' Nothing was written.' : ''), problems());
    childProc = String(R.fieldsOf(r, x.step).process || '');
    const bad = [], got = await repo.readPlans(L.fs, bad, null, true);
    bad.forEach((b) => L.note(b.path, b.kind || 'malformed', fileWhy(b.why)));
    const d = childProc ? await repo.loadAll(dependsOn(L.fs, ['runs/' + childProc, 'publications/' + childProc]), { readOnly: true, explain: true, deep: true }) : { runs: [] };
    const procOf = procOfFrom(d);
    const nameOf = A.names(one.people), who = (p) => { const n = nameOf(p); return n ? n.name || n.id : ''; };
    const unread = (got.scopesUnread || []).concat(bad.filter((b) => /^proposals\/req-/.test(String(b.path || ''))).map((b) => ({ file: String(b.path).slice(10), why: b.why, loop: null })));
    const V = LP.view(r, stepId, { records: got.scopes, unread, runs: d.runs || [], procOf, who }), title = String(r.title || r.process);
    /* What this loop's rows are called (noun:, or the kind's own), and an example key of its kind, for every message here. */
    const N = V.noun, jira = V.kind === 'jira.issue', EX = jira ? ['ABC-101', 'ABC-102'] : ['staging', 'prod'];
    if (sub === 'read') {
      const R0 = V.rollup;
      return done({ loop: V.loop, title, kind: V.kind, noun: { one: N.one, many: N.many }, source: V.fields.source || null, step: { id: stepId, text: x.step.text, state: (r.steps[stepId] || {}).s || 'open' }, process: childProc, pin: V.pin, accepts: V.accepts,
        summary: R0.summary, counts: R0.counts, ok: R0.ok, blockers: R0.blockers,
        items: R0.items.map((i) => ({ uid: i.uid, key: i.key, title: i.title, link: (V.ledger.items.filter((y) => y.uid === i.uid)[0] || {}).link || null, state: i.state, status: i.status, result: i.result || null, run: i.run || null, runs: i.runs, competing: i.competing,
          recorder: i.recorder ? nameOf(i.recorder) : null, owner: i.owner ? nameOf(i.owner) : null, exception: i.exception ? { reason: i.exception.reason, approver: nameOf(i.exception.approver), onBehalf: i.exception.onBehalf } : null,
          review: i.review, mismatch: i.mismatch, attempt: i.attempt, planned: i.planned ? { inputs: i.planned.inputs, attempt: i.planned.attempt } : null,
          planConflict: i.planConflict, ownerConflict: i.ownerWhy || null, exceptionConflict: !!i.excReview })),
        pending: V.ledger.pending, held: V.ledger.held, duplicates: V.ledger.duplicates, overLimit: V.ledger.overLimit,
        observation: V.ledger.observation ? Object.assign({ record: V.ledger.observation.record }, V.ledger.observation.observation, { items: undefined, count: V.ledger.observation.observation.items.length }) : null,
        approval: V.approved ? { by: V.approved.by, at: V.approved.at, onBehalf: V.approved.onBehalf || null, summary: V.approved.summary } : null,
        changes: V.changes, review: V.review, ended: V.ended, late: V.ended ? V.changes : [], approvalStands: !(V.approved && V.changes.length), requests: LP.actionsOf(V) });
    }
    /* Anything this depends on that couldn't be read, or a scope record this one would follow that can't be: nothing is written. */
    const held = (why) => done({ loop: V.loop, status: 'held', request: null, preview: why, why });
    if (sub === 'review') return loopReview(eng, { dir, val, V, tool, dryRun, held, done, usage, failOut, problems, title });
    let value, act = null;
    /* The CLI asks; the recorder applies (docs/apps.md, Loops): a story's run, every startable one, the approval and a send-back
       are requests the recorder's window carries out with the same checks as its buttons. Nothing here writes run.json. */
    if (['start', 'start-all', 'approve', 'send-back', 'resolve'].indexOf(sub) >= 0) {
      if (!val['--as'] || !/^[A-Za-z0-9_.-]{1,80}$/.test(val['--as'])) return usage('say who asks with --as <person id from people.json>. The recorder applies it on their behalf.');
      /* A story named twice is refused before anything else, so a first try and its retry get the same answer. */
      const named = String(val['--item'] || '').split(/[\s,]+/).filter(Boolean), twice = named.filter((k, i) => named.indexOf(k) !== i);
      if (sub === 'resolve' && (!val['--record'] || ['applied', 'refused'].indexOf(val['--outcome']) < 0)) return usage('say which request with --record <request id> and what happened with --outcome applied or --outcome refused.');
      if (sub === 'start' && twice.length) return usage('--item names ' + twice.filter((k, i) => twice.indexOf(k) === i).slice(0, 5).join(', ') + ' more than once. Name each ' + N.one + ' once. Nothing was written.');
      const a = r.steps && r.steps[stepId], lines = [];
      /* A retry under the same key is judged on what was first asked, before the loop's state now: an identical one says
         already (even once carried out), anything else under the key is refused, naming what changed. */
      const idA = LP.idFor(tool.name, val['--key']), fileA = 'proposals/' + idA + '.json';
      if (unread.some((u) => u.file === idA + '.json')) return held('A request under this key is in the folder but can\'t be read yet. Nothing written. Check folder availability, then retry with the same key.');
      const priorA = LP.actionsOf({ records: got.scopes.filter((x) => x.id === idA || x.proposal === idA) })[0] || (got.scopes.some((x) => x.id === idA) ? { ops: ['(not a ' + sub + ' request)'], items: [], as: '', reason: '' } : null);
      if (priorA) {
        const kindA = priorA.ops[0] === 'start' && priorA.all ? 'start-all' : priorA.ops[0], dA = [];
        const recA = got.scopes.filter((x) => x.id === idA)[0], lpA = recA ? LP.loopOf(recA) : null;
        if (!lpA || lpA.process !== V.loop.process || lpA.run !== V.loop.run || lpA.step !== V.loop.step) dA.push('loop');
        if (kindA !== sub) dA.push('action');
        if (priorA.as !== val['--as']) dA.push('as');
        if ((priorA.reason || '') !== (val['--reason'] || '')) dA.push('reason');
        if (sub === 'resolve' && ((priorA.record || '') !== val['--record'] || (priorA.outcome || '') !== val['--outcome'])) dA.push((priorA.record || '') !== val['--record'] ? 'record' : 'outcome');
        if (sub === 'start' && JSON.stringify(priorA.items.slice().sort()) !== JSON.stringify(String(val['--item'] || '').split(/[\s,]+/).filter(Boolean).sort())) dA.push('items');
        if (dA.length) return failOut('key-taken', 'This key already names a different request (' + fileA + '). Changed fields: ' + dA.join(', ') + '. Read that request (flightdeck loop read) before choosing a new key. Nothing was written.', problems());
        return done({ loop: V.loop, status: 'already', request: { id: idA, file: fileA }, preview: 'Already requested (' + (priorA.status || 'pending') + (priorA.why ? ': ' + priorA.why : '') + '). Nothing written.', start: [], skip: [], approve: null, sendBack: null, runsStarted: 0, appliedBy: 'the recorder' });
      }
      if (V.ended) return failOut('invalid', 'This run has ended, so its loop takes no more requests. Nothing was written.', problems());
      if (sub === 'start' || sub === 'start-all') {
        const keys = sub === 'start' ? String(val['--item'] || '').split(/[\s,]+/).filter(Boolean) : null;
        if (sub === 'start' && !keys.length) return usage('say which ' + N.one + ' with --item ' + EX[0] + '.');
        const S = LP.launchable(r, V, keys, procOf);
        if (!S.start.length) return failOut('invalid', 'Nothing to start' + (S.skip.length ? ': ' + S.skip.map((k) => k.key + ' (' + k.why + ')').join(', ') : '') + '. Nothing was written.', problems());
        act = { start: S.start, skip: S.skip };
        value = { loop: V.loop, changes: S.start.map((k) => Object.assign({ op: 'start', item: { key: k.key }, as: val['--as'] }, sub === 'start-all' ? { all: true } : {})) };
        lines.push('Would ask the recorder to start ' + S.start.length + (S.start.length === 1 ? ' run: ' : ' runs: ') + S.start.map((k) => k.key).join(', ') + '.');
        if (S.skip.length) lines.push('Skipped: ' + S.skip.map((k) => k.key + ' (' + k.why + ')').join(', ') + '.');
      } else if (sub === 'resolve') {
        /* Resolved by what the request left behind (LP.resolveWhy), never by doing it again: the recorder's window checks again. */
        const tq = LP.actionsOf(V).filter((y) => y.id === val['--record'])[0];
        if (!tq || tq.status !== 'review') return failOut('invalid', (tq ? val['--record'] + ' is ' + tq.status + ', not recorded both ways' : val['--record'] + ' isn\'t a request on this loop') + '; only an outcome recorded both ways is resolved. Nothing was written.', problems());
        const rw = LP.resolveWhy(r, stepId, tq, val['--outcome'], d.runs || [], V.records);
        if (rw) return failOut('invalid', rw + ' Nothing was written.', problems());
        act = { resolve: { request: tq.id, outcome: val['--outcome'] } };
        value = { loop: V.loop, changes: [{ op: 'resolve', record: tq.id, outcome: val['--outcome'], as: val['--as'] }] };
        lines.push('Would ask the recorder to record ' + tq.id + ' as ' + val['--outcome'] + ' (it was recorded both ways).');
      } else if (sub === 'approve') {
        if (a && a.s === 'done' && a.loop && !V.changes.length) return failOut('invalid', 'This loop is already approved. Nothing was written.', problems());
        if (!V.rollup.ok) return failOut('invalid', 'It can\'t be approved yet: ' + V.rollup.summary + '. ' + V.rollup.blockers.slice(0, 5).map((b) => b.text).join(' ') + ' Nothing was written.', problems());
        act = { approve: V.rollup.summary };
        value = { loop: V.loop, changes: [{ op: 'approve', as: val['--as'] }] };
        lines.push('Would ask the recorder to approve: ' + V.rollup.summary + '.');
      } else {
        if (!(a && a.s === 'done' && a.loop)) return failOut('invalid', 'This loop isn\'t approved, so there is nothing to send back. Nothing was written.', problems());
        act = { sendBack: V.changes };
        value = { loop: V.loop, changes: [Object.assign({ op: 'send-back', as: val['--as'] }, val['--reason'] ? { reason: val['--reason'] } : {})] };
        lines.push('Would ask the recorder to send the approval back for review' + (V.changes.length ? ': ' + V.changes.join(' ') : '.'));
      }
      const may = LP.requestCheck(r, V, { ops: value.changes.map((c) => c.op), items: value.changes.filter((c) => c.item).map((c) => c.item.key), as: val['--as'], reason: val['--reason'] || '' }, one.people);
      if (may) return failOut('invalid', may + ' Nothing was written.', problems());
      lines.push('The recorder\'s window applies it with the same checks as its buttons; no run starts until then.');
      act.lines = lines;
    } else if (sub === 'sync') {
      if (!val['--from']) return usage('say where the observation is: --from observation.json (or - for standard input).');
      const input = await readRequestInput(val['--from'], LP.LIMITS.bytes).catch((e) => ({ err: e }));
      if (input.err) return usage('couldn\'t read the observation: ' + input.err.message);
      if (input.tooBig) return failOut('invalid', 'An observation is at most ' + (LP.LIMITS.bytes / 1024) + ' KB; this one is more. Nothing is cut: narrow the search. Nothing was written.');
      const otext = input.buf.toString('utf8').replace(/^﻿/, '');
      if (PF.util.jsonTooDeep(otext)) return failOut('invalid', 'The observation ' + PF.util.DEEP_WHY + '. Nothing was written.');
      let obs; try { obs = JSON.parse(otext); } catch (e) { return failOut('invalid', 'The observation isn\'t complete JSON: ' + e.message + ' Nothing was written.'); }
      /* An observation from another feed, or another scope of this one, is refused before anything is filed. */
      const fw = LP.feedWhy(obs && typeof obs === 'object' ? obs : {}, V.fields, V.ledger.observation);
      if (fw) return failOut('invalid', 'This ' + fw + '. Nothing was written.', problems());
      value = { loop: V.loop, observation: obs };
    } else {
      /* A Jira key may come as its link; any other kind's key is taken exactly as typed (case and all). */
      const items = (sub === 'add' ? String(val['--keys'] || '') : String(val['--item'] || '')).split(/[\s,]+/).filter(Boolean).map((k) => { const km = jira ? /([A-Z][A-Z0-9_]{0,29}-[1-9][0-9]{0,8})\/?$/.exec(k) : null; return km ? km[1] : k; });
      if (!items.length) return usage(sub === 'add' ? 'say which ' + N.many + ' with --keys ' + EX.join(',') + (jira ? ' (keys or links).' : '.') : 'say which ' + N.one + ' with --item ' + EX[0] + '.');
      if ((val['--title'] != null || val['--link'] != null) && (sub !== 'add' || items.length !== 1 || jira)) return usage('--title and --link go with adding one ' + (jira ? 'item of a list (items: item); a Jira story brings its own' : N.one + ' (--keys ' + EX[0] + ')') + '.');
      const find = (k) => V.ledger.items.filter((i) => i.key === k)[0];
      value = { loop: V.loop, changes: items.map((k) => {
        const it = sub === 'add' ? Object.assign({ key: k }, val['--title'] != null ? { title: val['--title'] } : {}, val['--link'] != null ? { link: val['--link'] } : {}) : (find(k) && find(k).id ? { id: find(k).id, key: k } : { key: k }), c = { op: sub, item: it };
        if (val['--reason'] != null) c.reason = val['--reason'];
        if (sub === 'exception') { c.approver = val['--approver']; if (val['--as']) c.onBehalf = true; }
        if (sub === 'owner') c.owner = val['--owner'] || '';
        if (sub === 'choose') { const ch = LP.changeOf(V, 'choose', [k], { run: val['--run'] || '' }).changes[0]; c.run = ch.run; c.attempt = ch.attempt; c.candidates = ch.candidates; }
        if (sub === 'plan') { const ch = LP.changeOf(V, 'plan', [k], { record: val['--record'] || '' }).changes[0]; c.record = ch.record; c.attempt = ch.attempt; }
        return c;
      }) };
      if (sub !== 'add') { const miss = items.filter((k) => !find(k)); if (miss.length) return failOut('invalid', miss.join(', ') + (miss.length === 1 ? ' isn\'t' : ' aren\'t') + ' in this loop. Nothing was written.', problems()); }
      if (sub === 'plan') { if (items.length !== 1 || !val['--record']) return usage('say which ' + N.one + ' with --item ' + EX[0] + ' and which of its plans to keep with --record <request id>.'); const pw = LP.planWhy(V, items[0], val['--record']); if (pw) return failOut('invalid', pw + ' Nothing was written.', problems()); }
      if (sub === 'choose') { if (items.length !== 1 || !val['--run']) return usage('say which ' + N.one + ' with --item ' + EX[0] + ' and which of its runs counts with --run <run id>.'); const cw = LP.choiceWhy(V, items[0], val['--run']); if (cw) return failOut('invalid', cw + ' Nothing was written.', problems()); }
    }
    const c = LP.cleanIntent(value, val['--key'], tool, V.kind);
    if (c.errors.length) return failOut('invalid', c.errors.join(' ') + ' Nothing was written.', problems());
    const id = LP.idFor(tool.name, val['--key']), file = 'proposals/' + id + '.json';
    const mine = got.scopes.filter((s) => s.id === id);
    if (mine.length) {
      const diffs = LP.differsRecord(c.intent, mine[0]);
      if (diffs.length) return failOut('key-taken', 'This key already names a different request (' + file + '). Changed fields: ' + diffs.join(', ') + '. Read that request (flightdeck loop read) before choosing a new key. Nothing was written.', problems());
      const P0 = LP.project(r, V, c.intent, { who });
      return done({ loop: V.loop, status: 'already', request: { id, file }, preview: 'Already requested. Nothing written. ' + V.rollup.summary + '.', summary: V.rollup.summary, added: [], proposed: [], excluded: [], restored: [], children: [], impact: P0.impact, runsStarted: 0 });
    }
    if (problems().length) return held('Part of the team folder this depends on couldn\'t be read, so nothing was written. Check folder availability, then retry with the same key.');
    if (act) {
      const pgA = LP.seenFor(V.ledger, [], c.intent.changes.filter((ch) => ch.op === 'resolve').map((ch) => ch.record));
      /* A resolution of more outcomes than one record names settles a page; it says how many are left (docs/design.md 44). */
      if (pgA.left && act.lines.indexOf(LP.pageWords(pgA.left)) < 0) act.lines.push(LP.pageWords(pgA.left));
      const fa = LP.buildRequest(c.intent, { seen: pgA.seen, children: [], now: new Date().toISOString(), app: eng.version, head: LP.headFor(r) });
      const faw = LP.fileWhy(id + '.json', fa); if (faw) return failOut('invalid', faw + ' Nothing was written.', problems());
      const dataA = (status) => ({ loop: V.loop, status, request: { id, file }, preview: title + (status === 'would-request' ? ' — preview only; no files written.' : ' — requested.') + '\n\n' + act.lines.join('\n'),
        start: act.start || [], skip: act.skip || [], approve: act.approve || null, sendBack: act.sendBack || null, resolve: act.resolve || null, runsStarted: 0, appliedBy: 'the recorder' });
      if (dryRun) return done(dataA('would-request'));
      let resA;
      try { resA = writeOnce(dir, ['proposals'], id + '.json', LP.text(fa)); } catch (e) { return failOut('failed', UNCERTAIN + ' (' + (e && e.message || String(e)) + ')', problems()); }
      if (resA !== 'written') {
        /* Taken meanwhile: read what is there; the same request is already, another one under this key is refused. */
        const tk = await takenAt(PF, dir, id + '.json', LP.LIMITS.bytes, (o) => (o && typeof o === 'object' && !Array.isArray(o) ? { record: o } : { why: 'isn\'t a scope record' })), there = tk.record || null;
        if (tk.problem) { more.push(tk.problem); return done(Object.assign(dataA('requested'), { status: 'held', preview: 'Something is under this request\'s name (' + file + ') that can\'t be read back, so whether it is this request isn\'t known. Check folder availability, then try again with the same key.' }), EXIT.partial); }
        if (!there) return failOut('failed', UNCERTAIN, problems());
        if (JSON.stringify(there.changes) !== JSON.stringify(fa.changes) || JSON.stringify(there.loop) !== JSON.stringify(fa.loop)) return failOut('key-taken', 'This key already names a different request (' + file + '). Read that request (flightdeck loop read) before choosing a new key. Nothing was written.', problems());
        return done(Object.assign(dataA('requested'), { status: 'already', preview: 'Already requested. Nothing written.' }));
      }
      return done(dataA('requested'));
    }
    if (V.ledger.held.length) return held('This loop has a scope record this computer can\'t read yet (' + V.ledger.held.map((h) => h.record).join(', ') + '). Nothing written. Check folder availability, then retry.');
    const P = LP.project(r, V, c.intent, { who });
    if (P.overLimit) return failOut('invalid', 'This would put ' + LP.count(P.overLimit.count, N) + ' in scope; the loop takes at most ' + P.overLimit.max + '. Nothing is cut and nothing was written.', problems());
    const f = LP.buildRequest(c.intent, { seen: P.seen, children: P.record.children, now: new Date().toISOString(), app: eng.version, head: LP.headFor(r) });
    const fw = LP.fileWhy(id + '.json', f); if (fw) return failOut('invalid', fw + ' Nothing was written.', problems());
    const data = (status) => ({ loop: V.loop, status, request: { id, file }, preview: LP.previewText(P, { title, dryRun: status === 'would-request', problems: problems() }),
      added: P.added, proposed: P.proposed.map((p) => ({ uid: p.uid, key: p.key, title: p.title, run: p.run || null, recorder: p.recorder ? nameOf(p.recorder) : null, open: !!p.open, answered: p.answered || 0, total: p.total || 0 })),
      excluded: P.excluded, restored: P.restored, children: P.children, impact: P.impact, observation: P.observation, runsStarted: 0, membershipVisible: false });
    if (dryRun) return done(data('would-request'));
    let res;
    try { res = writeOnce(dir, ['proposals'], id + '.json', LP.text(f)); } catch (e) { return failOut('failed', UNCERTAIN + ' (' + (e && e.message || String(e)) + ')', problems()); }
    if (res !== 'written') return failOut('failed', UNCERTAIN, problems());
    return done(data('requested'));
  } catch (e) {
    return failOut('failed', e instanceof Refused ? e.message : 'The team folder couldn\'t be read: ' + (e && e.message || String(e)) + (writes ? ' Nothing was written.' : ''), problems());
  }
}
/* loop review: a person's decision (--as) on proposed removals, --accept to remove them or --keep to keep them, one immutable
   file per request that proposed them, named from the tool and key so a retry writes nothing. */
async function loopReview(eng, o) {
  const PF = eng.PF, LP = PF.loop, V = o.V, val = o.val;
  const acc = val['--accept'], keep = val['--keep'];
  if ((acc == null) === (keep == null)) return o.usage('say --accept ' + (V.kind === 'jira.issue' ? 'ABC-103,ABC-107' : 'staging,prod') + ' to remove them, or --keep ... to keep them in scope.');
  if (!val['--as'] || !/^[A-Za-z0-9_.-]{1,80}$/.test(val['--as'])) return o.usage('say whose decision this is with --as <person id from people.json>. It is recorded as theirs, on their behalf.');
  const keys = String(acc != null ? acc : keep).split(/[\s,]+/).filter(Boolean), op = acc != null ? 'accept' : 'keep';
  const items = keys.map((k) => V.ledger.items.filter((i) => i.key === k)[0]);
  /* A retry with the same key: the decisions it already wrote answer it. The same decision again writes nothing; another one
     under this key is refused, naming what changed. */
  const revOf = (p) => PF.sha256.hex(JSON.stringify([val['--key'], p])).slice(0, 8);
  const prior = (V.records || []).filter((d) => d.type === 'decision' && d.id === d.proposal + '.status-' + o.tool.name + '-' + revOf(d.proposal));
  if (prior.length) {
    const uidOf = (k) => { const x = V.ledger.items.filter((i) => i.key === k)[0]; return x ? x.uid : k; };
    const want = keys.map(uidOf).sort(), had = [].concat(...prior.map((d) => d.items)).sort();
    const diffs = [];
    if (prior.some((d) => d.op !== op)) diffs.push('op');
    if (JSON.stringify(want) !== JSON.stringify(had)) diffs.push('items');
    if (prior.some((d) => !d.by || d.by.person !== val['--as'])) diffs.push('as');
    if (prior.some((d) => (d.reason || '') !== (val['--reason'] || ''))) diffs.push('reason');
    if (diffs.length) return o.failOut('key-taken', 'This key already names a different decision (' + prior.map((d) => 'proposals/' + d.id + '.json').join(', ') + '). Changed fields: ' + diffs.join(', ') + '. Read the loop (flightdeck loop read) before choosing a new key. Nothing was written.', o.problems());
    return o.done({ loop: V.loop, status: 'already', decisions: prior.map((d) => ({ file: 'proposals/' + d.id + '.json', items: d.items })), preview: 'Already recorded. Nothing written.', runsStarted: 0 });
  }
  const notPending = keys.filter((k, i) => !items[i] || !(items[i].state === 'proposed' || items[i].review.length));
  if (notPending.length) return o.failOut('invalid', notPending.join(', ') + (notPending.length === 1 ? ' isn\'t' : ' aren\'t') + ' waiting for a removal decision. Read the loop again. Nothing was written.', o.problems());
  if (o.problems().length) return o.held('Part of the team folder this depends on couldn\'t be read, so nothing was written. Check folder availability, then retry with the same key.');
  const by = Object.create(null);
  items.forEach((x) => { const p = x.proposal || x.proposedBy || ''; (by[p] = by[p] || []).push(x.uid); });
  if (by['']) return o.failOut('invalid', 'Some of these items were decided two ways at once by exclusions or restorations, not proposed removals. Use flightdeck loop exclude or restore to decide them. Nothing was written.', o.problems());
  const pageOf = (uids) => LP.seenFor(V.ledger, uids, [], ['verdict']), pageLeft = pageOf(items.map((x) => x.uid)).left;
  const files = Object.keys(by).sort().map((p) => LP.buildDecision({ proposal: p, loop: V.loop, op, items: by[p], seen: pageOf(by[p]).seen, reason: val['--reason'] || '', by: val['--as'], onBehalf: o.tool.name,
    writer: o.tool.name, rev: revOf(p), now: new Date().toISOString(), app: eng.version }));
  const fdw = files.map((f) => LP.fileWhy(f.name, f.file)).filter(Boolean)[0]; if (fdw) return o.failOut('invalid', fdw + ' Nothing was written.', o.problems());
  const preview = (o.dryRun ? 'Would record' : 'Recorded') + ' ' + val['--as'] + '\'s decision to ' + (op === 'accept' ? 'remove ' : 'keep ') + keys.join(', ') + (op === 'accept' ? ' from scope. Their assessment runs remain available.' : ' in scope.') + (pageLeft ? ' ' + LP.pageWords(pageLeft) : '') + (o.dryRun ? ' Nothing was written.' : '');
  const data = (status) => ({ loop: V.loop, status, decisions: files.map((f) => ({ file: 'proposals/' + f.name, items: f.file.items })), preview, runsStarted: 0 });
  if (o.dryRun) return o.done(data('would-request'));
  let all = 'written';
  for (const f of files) {
    let res;
    try { res = writeOnce(o.dir, ['proposals'], f.name, LP.text(f.file)); } catch (e) { return o.failOut('failed', UNCERTAIN, o.problems()); }
    if (res !== 'written') {
      /* The name was taken meanwhile: read what is there, and call it the same decision only if it is. */
      const tk = await takenAt(PF, o.dir, f.name, LP.LIMITS.bytes, (x) => (x && typeof x === 'object' && !Array.isArray(x) ? { record: x } : { why: 'isn\'t a scope record' })), there = tk.record || null;
      if (tk.problem) return o.failOut('failed', 'Something is under this decision\'s name (proposals/' + f.name + ') that can\'t be read back, so whether it is this decision isn\'t known (' + tk.problem.why + ')' + (all === 'written' && files.indexOf(f) > 0 ? ' Some of this decision was written before it.' : ' Nothing was written.'), o.problems().concat([tk.problem]), EXIT.partial);
      const same = there && there.op === f.file.op && there.by === f.file.by && (there.reason || '') === (f.file.reason || '') && JSON.stringify((there.items || []).slice().sort()) === JSON.stringify(f.file.items.slice().sort());
      if (!same) return o.failOut('key-taken', 'This key already names a different decision (proposals/' + f.name + '). Read the loop (flightdeck loop read) before choosing a new key.' + (all === 'written' && files.indexOf(f) > 0 ? ' Some of this decision was written before it.' : ' Nothing was written.'), o.problems());
      all = 'already';
    }
  }
  return o.done(data(all === 'written' ? 'requested' : 'already'));
}

function main(argv) {
  const out = [];
  /* Reading for other apps has flags of its own (--version takes a number there), so it's parsed apart. */
  const first = argv.filter((a) => !a.startsWith('--'))[0];
  if (READS.indexOf(first) >= 0 && !argv.includes('--help')) return readMain(argv);
  if (first === 'draft' && !argv.includes('--help')) return draftMain(argv);
  if (first === 'plan' && !argv.includes('--help')) return requestMain(argv);
  if (first === 'skill' && !argv.includes('--help')) return skillMain(argv);
  if (first === 'report' && !argv.includes('--help')) return reportMain(argv);
  if (first === 'type' && !argv.includes('--help')) return typeMain(argv);
  if (first === 'library' && !argv.includes('--help')) return libraryMain(argv);
  if (first === 'loop' && !argv.includes('--help')) return loopMain(argv);
  if (first === 'todo' && !argv.includes('--help')) return todoMain(argv);
  if (first === 'spread' && !argv.includes('--help')) return spreadMain(argv);
  if (first === 'fact' && !argv.includes('--help')) return factMain(argv);
  const ti = argv.indexOf('--to'), to = ti >= 0 ? argv[ti + 1] : null;
  if (ti >= 0 && (!to || to.startsWith('--'))) fail('say which folder after --to, for example: flightdeck skills --to ~/skills');
  /* Flags that take a value: the value is never read as a command or a folder. */
  const VALUED = ['--to', '--run', '--process', '--from', '--through', '--tz', '--out'], val = {};
  VALUED.forEach((f) => { const i = argv.indexOf(f); if (i >= 0) { if (!argv[i + 1] || argv[i + 1].startsWith('--')) fail('say what goes after ' + f); val[f] = argv[i + 1]; } });
  const args = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUED.indexOf(argv[i - 1]) >= 0));
  const force = argv.includes('--force'), check = argv.includes('--check'), appOnly = argv.includes('--app-only');
  const cmd = args[0];
  if (!cmd || cmd === 'help' || argv.includes('--help')) return { out: HELP, code: 0 };
  if (cmd === 'version' || argv.includes('--version')) return { out: versionOf(app()) || 'unknown', code: 0 };
  if (cmd === 'path') { app(); return { out: APP, code: 0 }; }
  if (cmd === 'install') {
    const dir = folderArg(args[1]), html = app(), mine = versionOf(html);
    /* Before 1.9.0 the app was preflight.html. If the folder still has it, update it too: people who open that file keep
       their browser-saved state (it's tied to the file's address), and older copies looking for it see the update. */
    const keepOld = inside(dir, [OLD]) !== null;
    const appS = appStatus(dir, NAME, html, mine, force), oldS = keepOld ? appStatus(dir, OLD, html, mine, force) : { status: 'current' };
    const appSt = appS.status, oldSt = oldS.status;
    const all = examples(html), t = { dir, updates: ['.flightdeck', 'updates'], recordAt: ['.flightdeck', 'installed.json'], version: mine, home: 'the team folder' };
    const files = appOnly ? [] : [AGENTS].concat(Object.keys(all).filter((p) => p.startsWith(SKILLS + '/'))).filter((k) => all[k] != null).map((k) => ({ key: k, rel: k, text: all[k] }));
    if (check) {
      const items = appOnly ? [] : contract(t, files, { html, force, check });
      out.push('Flightdeck ' + mine + ' in ' + dir + ':');
      if (appSt !== 'current') out.push('  ' + (appSt === 'new' ? 'will be added' : 'update available').padEnd(28) + NAME);
      if (oldSt !== 'current') out.push('  ' + 'update available'.padEnd(28) + OLD);
      report(items, true, out);
      pointerLines(items, out);
      notes(t, out);
      const code = exitFor([appSt === 'current' ? 'current' : 'update', oldSt === 'current' ? 'current' : 'update'].concat(items.map((i) => i.status)));
      if (code === EXIT.none) out.push('  Nothing to do.');
      const why = code === EXIT.merge ? mergeWhy(items, mine, true) : null;
      if (why) out.push(why.text);
      if (code === EXIT.merge) out.push('Files marked "needs merge" go to .flightdeck/updates/' + mine + '/ when you install.');
      return { out: out.join('\n'), code };
    }
    /* Everything is checked before anything is written, so a refusal (a link, say) leaves the folder as it was. */
    if (!appOnly) contract(t, files, { html, force, check: true, room: true, more: [[NAME, appS], [OLD, oldS]].filter(([file, st]) => st.status !== 'current' && (file !== OLD || keepOld)).map(([file]) => [file]) });
    t.changed = [];
    [[NAME, appS], [OLD, oldS]].forEach(([file, st]) => {
      if (st.status === 'current' || (file === OLD && !keepOld)) return;
      if (st.text !== null) keepCopy(t, [file], st.text);
      try { safeWrite(dir, [file], html, st.text); } catch (e) { if (!(e instanceof Changed)) throw e; t.changed.push(file); }
    });
    const appChanged = t.changed.slice();
    const items = appOnly ? [] : contract(t, files, { html, force, restate: true });
    t.changed = appChanged.concat(t.changed || []);
    out.push('Installed Flightdeck ' + mine + ' at ' + path.join(dir, NAME) + (keepOld ? '\nAlso updated ' + path.join(dir, OLD) + ' (the same app under its old name)' : ''));
    if (!appOnly) {
      out.push(items.every((i) => i.status === 'current') ? 'AGENTS.md and the skills are up to date.' : 'AGENTS.md and the skills:');
      report(items, false, out);
      if (items.some((i) => i.status === 'merge')) out.push(mergeLine(items, dir, mine));
      pointerLines(items, out);
    }
    if (t.replacedAt) out.push('Copies of the files it replaced are in ' + path.join(dir, ...t.replacedAt));
    notes(t, out);
    out.push('Open ' + NAME + ' in Edge or Chrome, choose Open team folder, and pick ' + dir);
    return { out: out.join('\n'), code: t.changed.length ? EXIT.error : 0 };
  }
  if (cmd === 'skills') {
    /* Without --to the skills go in <team folder>/.flightdeck/skills. With --to they go straight into that folder, which
       is created if it's missing; its record and updates sit beside the skills, in hidden names an assistant won't load. */
    const html = app(), mine = versionOf(html);
    let t;
    if (to) {
      const target = expand(to);
      if (check && !fs.existsSync(target)) {
        const n = skillFiles(html).length;
        return { out: n + ' skill files will be added to ' + target, code: EXIT.updates };
      }
      try { fs.mkdirSync(target, { recursive: true }); } catch (e) { fail('couldn\'t create "' + target + '": ' + e.message); }
      t = { dir: folderArg(target, 'skills --to'), updates: ['.flightdeck-updates'], recordAt: ['.flightdeck-installed.json'], version: mine, home: 'the skills folder' };
    } else {
      t = { dir: folderArg(args[1], 'skills'), updates: ['.flightdeck', 'updates'], recordAt: ['.flightdeck', 'installed.json'], version: mine, home: 'the team folder' };
    }
    /* Records and the updates folder name files relative to the folder they're in; the baselines always use the team folder's names. */
    const files = skillFiles(html).map((f) => ({ key: to ? f.path : SKILLS + '/' + f.path, rel: to ? f.path : SKILLS + '/' + f.path, baseKey: SKILLS + '/' + f.path, text: f.text }));
    const items = contract(t, files, { html, force, check, restate: !!to });
    const where = to ? t.dir : path.join(t.dir, ...SKILLS.split('/'));
    if (check) {
      out.push('Skills in ' + where + ':');
      report(items, true, out);
      notes(t, out);
      const code = exitFor(items.map((i) => i.status));
      if (code === EXIT.none) out.push('  Nothing to do.');
      return { out: out.join('\n'), code };
    }
    const written = items.filter((i) => ['update', 'new', 'missing', 'forced'].includes(i.status)).length;
    out.push(written + ' skill file' + (written === 1 ? '' : 's') + ' written to ' + where);
    report(items.filter((i) => i.status !== 'update' && i.status !== 'new'), false, out);
    if (t.replacedAt) out.push('Copies of the files it replaced are in ' + path.join(t.dir, ...t.replacedAt));
    if (items.some((i) => i.status === 'merge')) out.push('Some files you changed were also changed in this version. The new defaults are in ' + path.join(t.dir, ...t.updates, mine) + ', with a README.md for your AI assistant. Use --force to replace your versions instead.');
    notes(t, out);
    return { out: out.join('\n'), code: t.changed.length ? EXIT.error : 0 };
  }
  if (cmd === 'backup') {
    const dir = folderArg(args[1], 'backup'), r = backup(dir, to);
    out.push('Backed up ' + r.files + ' file' + (r.files === 1 ? '' : 's') + ' (' + size(r.bytes) + ') to ' + r.dest);
    if (r.links || r.tmp) out.push('Skipped ' + [r.links ? r.links + ' link' + (r.links === 1 ? '' : 's') : '', r.tmp ? r.tmp + ' temporary file' + (r.tmp === 1 ? '' : 's') : ''].filter(Boolean).join(' and ') + '.');
    return { out: out.join('\n'), code: 0 };
  }
  if (cmd === 'export') return exportPack({ folder: args[1], run: val['--run'], process: val['--process'], from: val['--from'], through: val['--through'], tz: val['--tz'], out: val['--out'], noAttachments: argv.includes('--no-attachments') });
  if (cmd === 'open') {
    app();
    /* The path is passed as data to a launcher, never through a shell (cmd would expand %VARIABLES% in it). */
    const [bin, ...rest] = process.platform === 'darwin' ? ['open', APP] : process.platform === 'win32' ? ['explorer.exe', APP] : ['xdg-open', APP];
    const child = spawn(bin, rest, { stdio: 'ignore', detached: true });
    child.on('error', () => { process.stderr.write('flightdeck: couldn\'t open a browser. Open this file in Edge or Chrome: ' + APP + '\n'); process.exitCode = 1; });
    child.unref();
    return { out: '', code: 0 };
  }
  fail('unknown command "' + cmd + '". Try: flightdeck help');
}

if (require.main === module) {
  const done = (r) => { if (r.out) process.stdout.write(r.out + '\n'); process.exitCode = r.code; };
  const failed = (e) => { process.stderr.write('flightdeck: ' + (e instanceof Refused ? e.message : (e && e.message) || String(e)) + '\n'); process.exitCode = EXIT.error; };
  try {
    const r = main(process.argv.slice(2));
    if (r && typeof r.then === 'function') r.then(done, failed); else done(r);
  } catch (e) { failed(e); }
}
module.exports = { _hooks, main, installedNewer, parseRecord, decide, mergeReadmeText, nextRecord, baselinesOf: baselines, versionOf, cmp, skillFiles, norm, region, managed, merged, hash, baselineKey, examples, readAdapter, loadEngine, readData, requestData, writeRequest, reportData, writeOnce, EXIT };
