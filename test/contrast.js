// Measures the text of a screen against what is painted behind it, from the built page's own style sheet, without a browser.
// It reads the parts of CSS the page uses (selectors, specificity, media queries, variables, color-mix) and no more: a
// selector or color it can't read is an error, so a style the test can't judge never passes unseen.
'use strict';

/* ---------- the style sheet ---------- */
function splitTop(s, sep) {
  const out = []; let depth = 0, quote = '', from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === '\'') quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (!depth && (sep === ' ' ? /\s/.test(c) : c === sep)) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out.map(x => x.trim()).filter(Boolean);
}

function readRules(css) {
  const rules = [];
  (function walk(text, media) {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i); if (open < 0) return;
      const head = text.slice(i, open).trim();
      let depth = 1, j = open + 1;
      for (let quote = ''; j < text.length && depth; j++) {
        const c = text[j];
        if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === '\'') quote = c; else if (c === '{') depth++; else if (c === '}') depth--;
      }
      const inner = text.slice(open + 1, j - 1);
      if (head.startsWith('@media')) walk(inner, media.concat(head.slice(6).trim()));
      else if (head[0] !== '@') rules.push({ media, selectors: splitTop(head, ','), decls: readDecls(inner) });
      i = j;
    }
  })(css.replace(/\/\*[\s\S]*?\*\//g, ''), []);
  return rules;
}

function readDecls(body) {
  return splitTop(body, ';').map(d => {
    const at = d.indexOf(':'); if (at < 0) return null;
    const name = d.slice(0, at).trim(), raw = d.slice(at + 1).trim(), important = /!\s*important$/.test(raw);
    return { name: name.startsWith('--') ? name : name.toLowerCase(), value: raw.replace(/\s*!\s*important$/, ''), important };
  }).filter(Boolean);
}

function mediaMatches(query, view) {
  return splitTop(query, ',').some(q => q.split(/\s+and\s+/).every(term => {
    let m;
    if (term === 'not screen') return false;
    if (term === 'screen') return true;
    if (term === 'print') return false;
    if ((m = /^\((max|min)-(width|height):\s*(\d+)px\)$/.exec(term))) { const size = m[2] === 'width' ? view.width : view.width > 800 ? 900 : 844; return m[1] === 'max' ? size <= +m[3] : size >= +m[3]; }
    if ((m = /^\(prefers-color-scheme:\s*(\w+)\)$/.exec(term))) return view.theme === m[1];
    if (/^\(hover:\s*hover\)$/.test(term)) return view.width > 800;
    if (/^\((prefers-reduced-motion:\s*reduce|forced-colors:\s*active)\)$/.test(term)) return false;
    throw new Error('contrast.js can\'t read the media query "' + term + '"');
  }));
}

/* ---------- selectors ---------- */
const NEVER = new Set(['hover', 'focus', 'focus-visible', 'focus-within', 'active', 'target', 'visited', 'link', 'indeterminate', 'placeholder-shown', 'invalid', 'valid', 'user-invalid']);

function parseSelector(sel) {
  const parts = []; let i = 0, comb = null, cur = null;
  const open = () => { if (!cur) { cur = { comb, tag: null, ids: [], classes: [], attrs: [], pseudos: [] }; comb = null; parts.push(cur); } };
  const name = () => { const m = /^(?:\\.|[-\w\u0080-￿])+/.exec(sel.slice(i)); if (!m) throw new Error('contrast.js can\'t read the selector "' + sel + '"'); i += m[0].length; return m[0].replace(/\\(.)/g, '$1'); };
  const group = () => {
    let depth = 0; const from = i + 1;
    for (; i < sel.length; i++) { if (sel[i] === '(') depth++; else if (sel[i] === ')' && !--depth) break; }
    return sel.slice(from, i++);
  };
  while (i < sel.length) {
    const c = sel[i];
    if (/[\s>+~]/.test(c)) { const m = /^\s*([>+~])?\s*/.exec(sel.slice(i)); i += m[0].length; comb = m[1] || ' '; cur = null; continue; }
    open();
    if (c === '*') i++;
    else if (c === '#') { i++; cur.ids.push(name()); }
    else if (c === '.') { i++; cur.classes.push(name()); }
    else if (c === '[') {
      const m = /^\[\s*([-\w]+)\s*(?:([~^$*|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*)?(?:\s[is])?\]/.exec(sel.slice(i));
      if (!m) throw new Error('contrast.js can\'t read the selector "' + sel + '"');
      i += m[0].length; cur.attrs.push({ name: m[1], op: m[2] || null, value: m[3] != null ? m[3] : m[4] != null ? m[4] : m[5] });
    } else if (c === ':') {
      if (sel[i + 1] === ':') return null;
      i++; const p = name().toLowerCase(), arg = sel[i] === '(' ? group() : null;
      if (p === 'before' || p === 'after') return null;
      const list = /^(is|not|where|has)$/.test(p) ? splitTop(arg, ',').map(a => parseRelative(a)) : null;
      cur.pseudos.push({ name: p, arg, list });
    } else cur.tag = name().toLowerCase();
  }
  return parts;
}
function parseRelative(a) {
  const lead = /^([>+~])\s*/.exec(a);
  return { lead: lead ? lead[1] : null, parts: parseSelector(lead ? a.slice(lead[0].length) : a) };
}

function specificity(parts) {
  const s = [0, 0, 0];
  for (const c of parts) {
    s[0] += c.ids.length; s[1] += c.classes.length + c.attrs.length; s[2] += c.tag ? 1 : 0;
    for (const p of c.pseudos) {
      if (p.name === 'where') continue;
      if (p.list) { const best = p.list.map(x => specificity(x.parts || [])).sort(cmp).pop() || [0, 0, 0]; s[0] += best[0]; s[1] += best[1]; s[2] += best[2]; }
      else s[1]++;
    }
  }
  return s;
}
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

const elements = el => el.children.filter(x => x.tag);
const before = el => { const all = el.parent ? elements(el.parent) : [el]; return all.slice(0, all.indexOf(el)); };
const descendants = el => elements(el).reduce((all, x) => all.concat(x, descendants(x)), []);

function compoundMatches(el, c) {
  if (c.tag && el.tag !== c.tag) return false;
  if (c.ids.some(id => el.attrs.id !== id)) return false;
  if (c.classes.some(k => !el.classes.has(k))) return false;
  for (const a of c.attrs) {
    const v = el.attrs[a.name]; if (v == null) return false;
    if (a.op === '=' && v !== a.value) return false;
    if (a.op === '^=' && !v.startsWith(a.value)) return false;
    if (a.op === '$=' && !v.endsWith(a.value)) return false;
    if (a.op === '*=' && !v.includes(a.value)) return false;
    if (a.op === '~=' && !v.split(/\s+/).includes(a.value)) return false;
  }
  return c.pseudos.every(p => pseudoMatches(el, p));
}
function nth(arg, n) {
  if (arg === 'odd') return n % 2 === 1;
  if (arg === 'even') return n % 2 === 0;
  const m = /^\s*(?:([+-]?\d*)n)?\s*([+-]?\s*\d+)?\s*$/.exec(arg), a = m[1] == null ? 0 : m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : +m[1], b = m[2] ? +m[2].replace(/\s/g, '') : 0;
  return a === 0 ? n === b : (n - b) / a >= 0 && (n - b) % a === 0;
}
function pseudoMatches(el, p) {
  const sibs = () => (el.parent ? elements(el.parent) : [el]), at = () => sibs().indexOf(el);
  switch (p.name) {
    case 'root': return el.tag === 'html';
    case 'is': case 'where': return p.list.some(x => matches(el, x.parts));
    case 'not': return !p.list.some(x => matches(el, x.parts));
    case 'has': return p.list.some(x => {
      if (!x.parts) return false;
      const pool = x.lead === '+' || x.lead === '~' ? sibs().slice(at() + 1).reduce((all, s) => all.concat(s, descendants(s)), []) : descendants(el);
      return pool.some(d => matches(d, x.parts, el, x.lead || ' '));
    });
    case 'disabled': return el.attrs.disabled != null;
    case 'enabled': return el.attrs.disabled == null;
    case 'checked': return el.attrs.checked != null || el.attrs.selected != null;
    case 'read-only': return el.attrs.readonly != null;
    case 'open': return el.attrs.open != null;
    case 'empty': return !el.children.some(x => x.tag || x.text);
    case 'first-child': return at() === 0;
    case 'last-child': return at() === sibs().length - 1;
    case 'only-child': return sibs().length === 1;
    case 'first-of-type': return sibs().filter(s => s.tag === el.tag)[0] === el;
    case 'last-of-type': return sibs().filter(s => s.tag === el.tag).pop() === el;
    case 'nth-child': return nth(p.arg, at() + 1);
    case 'nth-of-type': return nth(p.arg, sibs().filter(s => s.tag === el.tag).indexOf(el) + 1);
    default:
      if (NEVER.has(p.name)) return false;
      throw new Error('contrast.js can\'t read the pseudo-class ":' + p.name + '"');
  }
}
/* Right to left, as a browser matches. anchor and lead are :has()'s own element and how the selector starts from it. */
function matches(el, parts, anchor, lead) {
  if (!parts) return false;
  const from = (node, i) => {
    if (!compoundMatches(node, parts[i])) return false;
    if (i === 0) {
      if (!anchor) return true;
      if (lead === '>') return node.parent === anchor;
      if (lead === '+') return before(node).pop() === anchor;
      if (lead === '~') return before(node).includes(anchor);
      for (let up = node.parent; up; up = up.parent) if (up === anchor) return true;
      return false;
    }
    const comb = parts[i].comb;
    if (comb === '>') return !!node.parent && from(node.parent, i - 1);
    if (comb === '+') { const s = before(node).pop(); return !!s && from(s, i - 1); }
    if (comb === '~') return before(node).some(s => from(s, i - 1));
    for (let up = node.parent; up; up = up.parent) if (from(up, i - 1)) return true;
    return false;
  };
  return from(el, parts.length - 1);
}

/* ---------- the page ---------- */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };
const unescapeText = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITIES[e] != null ? ENTITIES[e] : m);
const element = (tag, attrs, parent) => ({ tag, attrs, classes: new Set(String(attrs.class || '').split(/\s+/).filter(Boolean)), children: [], parent });

function parseHtml(html, into) {
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][-\w:]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+|<)/g;
  let cur = into, m;
  while ((m = re.exec(html))) {
    if (m[5] != null) { cur.children.push({ text: unescapeText(m[5]) }); continue; }
    if (m[2] == null) continue;
    const tag = m[2].toLowerCase();
    if (m[1]) { let up = cur; while (up !== into && up.tag !== tag) up = up.parent; if (up !== into) cur = up.parent; continue; }
    const attrs = {};
    m[3].replace(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g, (x, k, a, b, c) => { attrs[k.toLowerCase()] = unescapeText(a != null ? a : b != null ? b : c != null ? c : ''); return x; });
    const el = element(tag, attrs, cur);
    cur.children.push(el);
    if (!VOID.has(tag) && !m[4]) cur = el;
  }
  return into;
}

/* The built page with a screen put where the app draws it. */
function pageWith(shell, parts) {
  const root = element('html', {}, null), body = element('body', { class: parts.bodyClass || '' }, root);
  root.children.push(body);
  const markup = shell.slice(shell.indexOf('<body'), shell.indexOf('<script', shell.indexOf('<body'))).replace(/^<body[^>]*>/, '');
  parseHtml(markup, body);
  const byId = (el, id) => el.attrs && el.attrs.id === id ? el : elements(el).reduce((hit, x) => hit || byId(x, id), null);
  for (const id of ['top', 'app', 'overlay']) {
    const host = byId(body, id);
    if (!host) throw new Error('The page has no #' + id);
    if (parts[id]) parseHtml(parts[id], host);
  }
  return root;
}

/* ---------- color ---------- */
const NAMED = { transparent: [0, 0, 0, 0], white: [255, 255, 255, 1], black: [0, 0, 0, 1] };
function color(v, current) {
  v = v.trim().toLowerCase();
  if (NAMED[v]) return NAMED[v];
  if (v === 'currentcolor') return current;
  let m;
  if ((m = /^#([0-9a-f]{3,8})$/.exec(v))) {
    const h = m[1].length < 5 ? m[1].split('').map(c => c + c).join('') : m[1];
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).concat(h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1);
  }
  if ((m = /^rgba?\(([^)]*)\)$/.exec(v))) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
  if ((m = /^color-mix\(\s*in srgb\s*,([\s\S]*)\)$/.exec(v))) {
    const [a, b] = splitTop(m[1], ',').map(x => { const p = /\s([\d.]+)%$/.exec(x); return { c: color(p ? x.slice(0, p.index) : x, current), p: p ? +p[1] / 100 : null }; });
    const pa = a.p != null ? a.p : b.p != null ? 1 - b.p : 0.5, pb = 1 - pa, alpha = a.c[3] * pa + b.c[3] * pb;
    return [0, 1, 2].map(i => alpha ? (a.c[i] * a.c[3] * pa + b.c[i] * b.c[3] * pb) / alpha : 0).concat(alpha);
  }
  return null;
}
/* The fill a background shorthand paints: its color, after any pictures laid over it. */
function fillOf(v, current) {
  for (const layer of splitTop(v, ',').reverse()) for (const token of splitTop(layer, ' ')) { const c = color(token, current); if (c) return c; }
  return NAMED.transparent;
}
const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
const luminance = c => { const l = c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

/* ---------- the cascade ---------- */
function measurer(shell) {
  const css = /<style>([\s\S]*?)<\/style>/.exec(shell)[1];
  const all = [];
  readRules(css).forEach((rule, order) => rule.selectors.forEach(sel => {
    const parts = parseSelector(sel); if (!parts) return;
    const last = parts[parts.length - 1];
    all.push({ parts, media: rule.media, decls: rule.decls, spec: specificity(parts), order, key: last.ids.length ? '#' + last.ids[0] : last.classes.length ? '.' + last.classes[0] : last.tag || '*' });
  }));

  /* view: { theme: 'light' | 'dark', width }. Returns every piece of text that is too faint on what is behind it. */
  return function measure(parts, view, each) {
    const root = pageWith(shell, parts), index = {};
    all.filter(r => r.media.every(q => mediaMatches(q, view))).forEach(r => (index[r.key] = index[r.key] || []).push(r));

    const declared = el => {
      const found = [], keys = [el.tag, '*'].concat(el.attrs.id ? ['#' + el.attrs.id] : [], [...el.classes].map(c => '.' + c));
      for (const k of keys) for (const r of index[k] || []) if (matches(el, r.parts)) found.push(r);
      found.sort((a, b) => cmp(a.spec, b.spec) || a.order - b.order);
      const out = [];
      found.forEach(r => r.decls.forEach(d => out.push(d)));
      const inline = readDecls(el.attrs.style || '');
      return out.filter(d => !d.important).concat(inline.filter(d => !d.important), out.filter(d => d.important), inline.filter(d => d.important));
    };

    const style = (el, parent) => {
      const decls = declared(el), vars = Object.create(parent.vars), s = Object.assign({}, parent, { vars, bg: null, display: '', position: '', visibility: parent.visibility, opacity: parent.opacity });
      for (const d of decls) if (d.name.startsWith('--')) vars[d.name] = d.value;
      const resolve = (v, seen) => {
        for (;;) {
          const at = v.indexOf('var('); if (at < 0) return v;
          let depth = 0, j = at + 3;
          for (; j < v.length; j++) { if (v[j] === '(') depth++; else if (v[j] === ')' && !--depth) break; }
          const inner = v.slice(at + 4, j), comma = splitTop(inner, ',')[0], name = comma.trim(), fallback = inner.slice(inner.indexOf(comma) + comma.length).replace(/^\s*,/, '');
          const set = vars[name] != null && !(seen || []).includes(name) ? resolve(vars[name], (seen || []).concat(name)) : fallback.trim();
          v = v.slice(0, at) + set + v.slice(j + 1);
        }
      };
      const value = {};
      for (const d of decls) {
        const v = d.name.startsWith('--') ? null : resolve(d.value).trim(); if (v == null || v === '') continue;
        if (d.name === 'font') { const m = /(?:^|\s)([\d.]+(?:px|em|rem))(?:\/\S+)?\s/.exec(v + ' '), w = /(?:^|\s)([1-9]00|bold)\s/.exec(v); if (m) value['font-size'] = m[1]; value['font-weight'] = w ? w[1] : '400'; }
        else if (d.name === 'background' || d.name === 'background-color') value.bg = v;
        else if (d.name === 'border-image' && /\bfill\b/.test(v)) value.fill = v;
        else value[d.name] = v;
      }
      const size = value['font-size'];
      if (size) {
        const m = /^([\d.]+)(px|em|rem|%)$/.exec(size);
        if (m) s.size = m[2] === 'px' ? +m[1] : m[2] === 'rem' ? +m[1] * 16 : m[2] === 'em' ? +m[1] * parent.size : +m[1] / 100 * parent.size;
      } else if (/^h[1-3]$/.test(el.tag)) s.size = parent.size * { h1: 2, h2: 1.5, h3: 1.17 }[el.tag];
      const weight = value['font-weight'];
      if (weight) s.weight = weight === 'bold' ? 700 : weight === 'normal' ? 400 : +weight || parent.weight;
      else if (/^(h[1-6]|b|strong|th)$/.test(el.tag)) s.weight = 700;
      const own = value.color && value.color !== 'inherit' ? color(value.color, parent.color) : null;
      if (value.color && value.color !== 'inherit' && !own) throw new Error('contrast.js can\'t read the color "' + value.color + '"');
      s.color = own || (value.color !== 'inherit' && /^(button|input|select|textarea)$/.test(el.tag) && !value.color ? NAMED.black : parent.color);
      if (value.bg) s.bg = value.bg === 'inherit' ? parent.bg : fillOf(value.bg, s.color);
      if (value.fill) { const g = /gradient\(([\s\S]*)\)/.exec(value.fill); if (g) s.bg = fillOf(splitTop(g[1], ',').filter(x => !/^(\d+deg|to\s)/.test(x))[0], s.color); }
      s.display = value.display || (el.attrs.hidden != null ? 'none' : '');
      s.position = value.position || '';
      s.visibility = value.visibility || parent.visibility;
      if (value.opacity != null) s.opacity = parent.opacity * +value.opacity;
      s.clipped = parent.clipped || (value.position === 'absolute' && value.width === '1px');
      return s;
    };

    const out = [];
    const walk = (el, parent, backdrop, inert) => {
      if (/^(svg|script|style|template|option|datalist)$/.test(el.tag)) return;
      const s = style(el, parent);
      if (s.display === 'none') return;
      const behind = s.bg && s.bg[3] ? over(s.bg, backdrop) : backdrop;
      /* A control that can't be used is exempt (WCAG 1.4.3). */
      const off = inert || el.attrs.disabled != null || el.attrs['aria-disabled'] === 'true';
      const field = /^(input|select|textarea)$/.test(el.tag) && !/^(hidden|checkbox|radio|file|range|color)$/.test(el.attrs.type || '');
      const text = field ? (el.tag === 'input' ? el.attrs.value || '' : el.tag === 'textarea' ? el.children.map(x => x.text || '').join('') : 'choice') : el.children.map(x => x.text || '').join('');
      if (text.trim() && !off && !s.clipped && s.visibility !== 'hidden' && s.opacity > 0) {
        const fg = over([s.color[0], s.color[1], s.color[2], s.color[3] * s.opacity], behind), k = ratio(fg, behind);
        /* Large text (24px, or 19px bold), and a mark with no letter or number, need 3 to 1; the rest 4.5 to 1. */
        const need = s.size >= 24 || (s.size >= 18.66 && s.weight >= 700) || !/[\p{L}\p{N}]/u.test(text) ? 3 : 4.5;
        if (each) each({ text: text.trim(), size: s.size, weight: s.weight, color: rgb(fg), behind: rgb(behind) });
        if (k < need) out.push({ text: text.trim().replace(/\s+/g, ' ').slice(0, 60), ratio: Math.round(k * 100) / 100, need, on: '<' + el.tag + (el.classes.size ? ' class="' + [...el.classes].join(' ') + '"' : '') + '>', color: rgb(fg), behind: rgb(behind) });
      }
      if (field) return;
      elements(el).forEach(x => walk(x, s, behind, off));
    };
    const start = { vars: Object.create(null), color: NAMED.black, size: 16, weight: 400, visibility: 'visible', opacity: 1, clipped: false, bg: null };
    const html = style(root, start);
    elements(root).forEach(x => walk(x, html, html.bg && html.bg[3] ? over(html.bg, NAMED.white) : NAMED.white, false));
    return out;
  };
}
const rgb = c => '#' + c.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, '0')).join('');

module.exports = { measurer, ratio, color };
