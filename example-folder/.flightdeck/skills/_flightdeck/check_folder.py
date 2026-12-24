#!/usr/bin/env python3
"""Check a Flightdeck team folder the way the Flightdeck app does, without changing anything.

    python3 <skills folder>/_flightdeck/check_folder.py [team-folder]   (default: the current folder; python or py on Windows)

Prints JSON:
  folder:          the team folder it read.
  publications:    every version folder per process, with status "complete", "syncing", "damaged" or "unusable" and why,
                   which complete version is current, and any version-number clashes. "unusable" means the app can't
                   run it: written by a newer Flightdeck, or edited by hand with syntax or step types it doesn't know.
  plans:           each planned run with status "pending", "decided" (accepted/declined) or "ambiguous", and why.
  conflicts:       runs that have competing copies next to run.json.
  refused:         files in proposals/ the app refuses (a newer format, or not in its format), each with why.
  unreadablePlans: files in proposals/ that aren't complete JSON; "unnamed" when the name doesn't say which plan.
  receipts:        runs with many leftover save receipts (only when there are any).
  teamFiles:       problems in step-types/ and jira/workflows.json.
  skills:          every skill name in skills/ and skill-registrations/, as the app matches it: status "current",
                   "unmatched" or "absent", source "registration" or "legacy", and why.

It never reads staged/ (versions only test runs use) and never changes a file.

    python3 <skills folder>/_flightdeck/check_folder.py [team-folder] --draft <file>   (3.0)

checks one draft offline, for an assistant without the flightdeck command, and prints JSON: blockers (the Publish dialog's,
in its words, for the checks that ran), tips (its design tips that need no other checklist), ran and notRun (which checks
did and didn't run), complete (always false) and a note. A clean result is not "ready to publish": flightdeck draft check,
or the draft's page in Flightdeck, has the whole verdict.

It uses the same fingerprints as the app (FNV-1a over the text's UTF-16 code units, and over the raw bytes for
screenshots), so "complete" here means the app will accept the version too.
"""
import hashlib
import json
import math
import os
import re
import stat
import sys
import time

# The whole run port (run_verdict.py, beside this file) imports this module by name: under python -I this folder isn't on the
# path, and run as a script this module is __main__, so both are made so here (loaded by a path alone, it imports its own).
# The checker writes nothing in the team folder: no bytecode cache beside the files it loads either.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
if __name__ in sys.modules:
    sys.modules.setdefault("check_folder", sys.modules[__name__])


REQ_ID = re.compile(r"^req-([a-z0-9][a-z0-9-]{0,29})-[0-9a-f]{24}\Z")
REQ_BY = re.compile(r"^([a-z0-9][a-z0-9-]{0,29}) [A-Za-z0-9_.+-]{1,40} \(a tool\)\Z")


def request_tool(plan):
    """The tool a request says wrote it (its id and by agree), or None: the app's PF.requests.claim."""
    m = REQ_ID.match(plan.get("id")) if isinstance(plan.get("id"), str) else None
    b = REQ_BY.match(plan.get("by")) if m and isinstance(plan.get("by"), str) else None
    return b.group(1) if b and b.group(1) == m.group(1) else None


def same_plan(a, b):
    """Two copies of one plan say the same thing: PF.requests.same in the app."""
    x = {k: v for k, v in a.items() if k != "created"}
    y = {k: v for k, v in b.items() if k != "created"}
    ta, tb = request_tool(a), request_tool(b)
    if ta and ta == tb:
        x.pop("by", None)
        y.pop("by", None)
    return json.dumps(x, sort_keys=True) == json.dumps(y, sort_keys=True)


def fnv(units):
    h = 0x811C9DC5
    for u in units:
        h ^= u
        h = (h * 0x01000193) & 0xFFFFFFFF
    return "%08x" % h


def text_hash(text):
    data = text.encode("utf-16-le", "surrogatepass")
    return fnv(int.from_bytes(data[i:i + 2], "little") for i in range(0, len(data), 2))


def _no_constant(name):
    """JSON.parse refuses NaN, Infinity and -Infinity; so does this."""
    raise ValueError("not JSON: " + name)


def _f(v):
    """A number as a double, the way JavaScript holds it: too big is infinite, never an error."""
    try:
        return float(v)
    except OverflowError:
        return float("inf") if v > 0 else float("-inf")


def _jsint(digits):
    """A string of digits as JavaScript's +digits reads it: a double (huge is infinite), never Python's unbounded int."""
    f = float(digits)
    return int(f) if math.isfinite(f) and f.is_integer() and abs(f) < 2 ** 53 else f


def js_number(x):
    """A number written the way JavaScript's JSON.stringify writes it (ECMAScript Number::toString)."""
    from decimal import Decimal
    if x != x or x in (float("inf"), float("-inf")):
        return "null"
    if x == 0:
        return "0"
    sign = "-" if x < 0 else ""
    d = Decimal(repr(abs(x))).normalize()
    _, digits, exp = d.as_tuple()
    ds = "".join(str(n) for n in digits)
    k, n = len(ds), exp + len(ds)
    if k <= n <= 21:
        out = ds + "0" * (n - k)
    elif 0 < n <= 21:
        out = ds[:n] + "." + ds[n:]
    elif -6 < n <= 0:
        out = "0." + "0" * (-n) + ds
    else:
        e = n - 1
        out = ds[0] + ("." + ds[1:] if k > 1 else "") + "e" + ("+" if e >= 0 else "-") + str(abs(e))
    return sign + out


def json_safe(x):
    """x as JSON.stringify would write it: a number that isn't finite (1e309 in a file) becomes null."""
    if isinstance(x, float) and not math.isfinite(x):
        return None
    if isinstance(x, dict):
        return {k: json_safe(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [json_safe(v) for v in x]
    return x


def js_string(s):
    """A string written the way JSON.stringify writes it, including a lone surrogate as an escape like \\ud800."""
    out = json.dumps(s, ensure_ascii=False)
    return "".join("\\u%04x" % ord(c) if 0xD800 <= ord(c) <= 0xDFFF else c for c in out)


# PF.util.JSON_DEPTH: no file Flightdeck writes nests past 12; a file nested past 64 isn't read (strings skipped).
JSON_DEPTH = 64
DEEP_WHY = "is nested more than " + str(JSON_DEPTH) + " levels deep, deeper than any Flightdeck file, so it isn't read"


def json_too_deep(text):
    """PF.util.jsonTooDeep: whether JSON text nests past JSON_DEPTH, strings skipped."""
    d, in_str, esc = 0, False, False
    for c in text:
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
            continue
        if c == '"':
            in_str = True
        elif c in "[{":
            d += 1
            if d > JSON_DEPTH:
                return True
        elif c in "]}":
            d -= 1
    return False


def js_index(k):
    """k as a JavaScript array index (an int), or None: canonical decimal below 4294967295. The length is checked before
    int(), so a key of thousands of digits stays an ordinary key and never reaches Python's digit limit."""
    if not isinstance(k, str) or len(k) > 10 or not re.fullmatch(r"0|[1-9][0-9]*", k):
        return None
    i = int(k)
    return i if i < 4294967295 else None


def js_keys(obj):
    """Object keys in JavaScript's order: array-index keys ascending first, then the rest as written."""
    idx = sorted((k for k in obj if js_index(k) is not None), key=js_index)
    held = set(idx)
    return idx + [k for k in obj if k not in held]


def js_json(v):
    """JSON exactly as the app's JSON.stringify writes it, for matching plan fingerprints."""
    if isinstance(v, bool):
        return "true" if v else "false"
    if v is None:
        return "null"
    if isinstance(v, (int, float)):
        return js_number(_f(v))
    if isinstance(v, str):
        return js_string(v)
    if isinstance(v, list):
        return "[" + ",".join(js_json(x) for x in v) + "]"
    return "{" + ",".join(js_string(k) + ":" + js_json(v[k]) for k in js_keys(v)) + "}"


# What the app knows about step types, for the same "can this copy run it" check as Flightdeck's PF.publish.unrunnable.
# Only what that check reads: field kinds and choices, and the names of the evidence each type records.
# test/checker.test.js fails if these differ from src/core/types.js.
PUBLICATION_FORMAT = "preflight-publication/1"
TYPES_VERSION = 2
NEWER = "This version uses checklist features this copy of Flightdeck doesn't understand. Update Flightdeck to run it."
PINS = {"run.process": {"version": {"kind": "pin"}, "pass": {"kind": "pass"}, "accepts": {"kind": "accepts"}},
        "for.each": {"version": {"kind": "pin"}, "pass": {"kind": "pass"}, "accepts": {"kind": "accepts"}}, "run.skill": {"skillVersion": {"kind": "pin"}}}
COMMON = {"link": {"kind": "url"}, "expect": {"kind": "duration"}, "deadline": {"kind": "deadline"}, "evidence": {"kind": "choice", "options": ["link", "note", "number", "yes-no", "date"]},
          "require": {"kind": "require"}, "at": {"kind": "time"}, "due": {"kind": "time"}, "after": {"kind": "duration"}, "sets": {"kind": "sets"}}
BUILTIN = {
    "confirm": {"fields": {"where": {"kind": "text"}, "looks": {"kind": "text"}}, "record": []},
    "communicate": {"fields": {"channel": {"kind": "text"}, "audience": {"kind": "text"}, "message": {"kind": "message"}}, "record": [{"name": "sent"}]},
    "meeting": {"fields": {"attendees": {"kind": "text"}, "agenda": {"kind": "url"}, "join": {"kind": "url"}, "outcome": {"kind": "text"}}, "record": [{"name": "outcome"}]},
    "decide": {"fields": {"options": {"kind": "list"}, "decider": {"kind": "text"}, "criteria": {"kind": "text"}}, "record": [{"name": "decision"}, {"name": "why"}]},
    "review": {"fields": {"document": {"kind": "url"}, "focus": {"kind": "text"}}, "record": [{"name": "verdict"}, {"name": "comments"}]},
    "wait": {"fields": {"for": {"kind": "text"}, "contact": {"kind": "text"}}, "record": [{"name": "arrived"}]},
    "ui.action": {"fields": {"system": {"kind": "text"}, "page": {"kind": "url"}}, "record": [{"name": "reference"}]},
    "jenkins.job": {"fields": {"job": {"kind": "text"}, "page": {"kind": "url"}, "parameters": {"kind": "code"}, "stage": {"kind": "text"}}, "record": [{"name": "build"}, {"name": "buildLink"}]},
    "bitbucket.pr": {"fields": {"action": {"kind": "choice", "options": ["open", "review", "merge"]}, "repo": {"kind": "text"}, "from": {"kind": "text"}, "to": {"kind": "text"}},
                     "record": [{"name": "pr"}, {"name": "mergeCommit"}]},
    "jira.issue": {"fields": {"action": {"kind": "choice", "options": ["create", "update", "transition", "assign", "link"]}, "issue": {"kind": "text"}, "project": {"kind": "text"},
                              "issueType": {"kind": "text"}, "status": {"kind": "text"}, "assignee": {"kind": "text"}, "linkTo": {"kind": "text"}, "set": {"kind": "text"}},
                   "record": [{"name": "key"}]},
    "run.process": {"fields": {"process": {"kind": "text"}, "carry": {"kind": "text"}}, "record": []},
    "run.command": {"fields": {"command": {"kind": "code"}, "where": {"kind": "text"}, "expected": {"kind": "text"}}, "record": [{"name": "result"}]},
    "run.script": {"fields": {"script": {"kind": "code"}, "args": {"kind": "code"}, "where": {"kind": "text"}, "expected": {"kind": "text"}}, "record": [{"name": "result"}]},
    "run.skill": {"fields": {"skill": {"kind": "text"}, "inputs": {"kind": "text"}, "expected": {"kind": "text"}}, "record": [{"name": "output"}]},
    "ci.gate": {"fields": {"pipeline": {"kind": "text"}, "page": {"kind": "url"}}, "record": [{"name": "run"}, {"name": "runLink"}]},
    "jira.sprint": {"fields": {"action": {"kind": "choice", "options": ["start", "close", "move-incomplete", "set-goal"]}, "board": {"kind": "text"}, "sprint": {"kind": "text"}, "goal": {"kind": "text"}},
                    "record": [{"name": "sprintLink"}, {"name": "name"}, {"name": "dates"}, {"name": "carriedOver"}, {"name": "moved"}]},
    "deploy": {"fields": {"environment": {"kind": "text"}, "artifact": {"kind": "text"}, "version": {"kind": "text"}, "tool": {"kind": "url"}, "rollback": {"kind": "text"}},
               "record": [{"name": "deployed"}, {"name": "deployLink"}, {"name": "finished"}]},
    "verify.health": {"fields": {"dashboard": {"kind": "url"}, "metric": {"kind": "text"}, "threshold": {"kind": "text"}, "watch": {"kind": "text"}},
                      "record": [{"name": "result"}, {"name": "observed"}, {"name": "snapshot"}]},
    "github.pr": {"fields": {"action": {"kind": "choice", "options": ["open", "review", "approve", "merge"]}, "repo": {"kind": "text"}, "pull": {"kind": "url"}, "from": {"kind": "text"}, "to": {"kind": "text"}},
                  "record": [{"name": "pr"}, {"name": "checks"}, {"name": "mergeCommit"}]},
    "measure": {"fields": {"metric": {"kind": "text"}, "unit": {"kind": "text"}, "where": {"kind": "text"}}, "record": [{"name": "value"}, {"name": "unit"}]},
    # 2.16: the Jira search step, frozen as type version 4.
    "jira.search": {"fields": {"query": {"kind": "jql"}, "filter": {"kind": "jira-filter"}, "results": {"kind": "results"}, "site": {"kind": "team-ref"}, "what": {"kind": "text"}},
                    "record": [{"name": "searchId"}, {"name": "count"}, {"name": "keys"}, {"name": "resultsLink"}, {"name": "ranAt"}]},
    # 3.0: a loop, frozen as type version 5 (PF.types; items: is PF.loop.KINDS).
    "for.each": {"fields": {"process": {"kind": "text"}, "from": {"kind": "text"}, "items": {"kind": "choice", "options": ["jira.issue", "item"]}, "max": {"kind": "text"},
                            "source": {"kind": "text"}, "noun": {"kind": "text"}}, "record": []},
}
LOOP_MAX_ITEMS = 500
# 3.0 (slice 3b): the kinds of item a loop takes (PF.loop.KINDS), a feed's stable id (source:) and a noun's two parts.
LOOP_KINDS = ["jira.issue", "item"]
LOOP_FEED = re.compile(r"^[a-z0-9][a-z0-9_.-]{0,59}\Z")
LOOP_NOUN = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9 '-]{0,38}[A-Za-z0-9'])?\Z")


def loop_noun_ok(v):
    """Whether noun: is one / many in full (PF.loop.nounOf): empty is the kind's default."""
    if js_trim(str(v)) == "":
        return True
    parts = [js_trim(x) for x in str(v).split("/")]
    return len(parts) == 2 and all(LOOP_NOUN.match(x) for x in parts)

# The checklist parser's rules (src/core/map.js), as far as the check needs them: its errors, and each step's text, type and fields.
# JavaScript's \w is ASCII, so W spells it out.
W = r"[A-Za-z0-9_]"
# JavaScript's \s: its white space and line terminators. Python's \s also takes \x1c-\x1f and \x85 and leaves out U+FEFF.
_JS_SPACE_CLASS = "\t\n\x0b\x0c\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


def jsre(p):
    r"""A pattern as JavaScript reads it: \s and \S spelled out as JavaScript's. Used with re.A, so \d, \w and re.I are ASCII
    too (JavaScript's i flag never matches U+017F to s or U+212A to k, and its \d is 0 to 9)."""
    out, cls, i = [], False, 0
    while i < len(p):
        c = p[i]
        if c == "\\" and i + 1 < len(p):
            e = p[i + 1]
            if e == "s":
                out.append(_JS_SPACE_CLASS if cls else "[" + _JS_SPACE_CLASS + "]")
            elif e == "S" and not cls:
                out.append("[^" + _JS_SPACE_CLASS + "]")
            else:
                out.append(p[i:i + 2])
            i += 2
            continue
        cls = True if c == "[" else False if c == "]" else cls
        out.append(c)
        i += 1
    return "".join(out)


ID_RE = re.compile(jsre(r"\s*\{#([a-z0-9][a-z0-9-]*)\}\s*$"), re.I | re.A)


def js_str(v):
    if v is None:
        return ""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        f = _f(v)
        if not math.isfinite(f):
            # String(1e309) is "Infinity"; js_number writes JSON's null.
            return "NaN" if f != f else "Infinity" if f > 0 else "-Infinity"
        return js_number(f)
    if isinstance(v, list):
        return ",".join(js_str(x) for x in v)
    if isinstance(v, dict):
        return "[object Object]"
    return str(v)


def take_id(s):
    m = ID_RE.search(s)
    return (m.group(1).lower(), s[:m.start()]) if m else ("", s)


EXCERPT_MAX = 40


def excerpt(text, n=EXCERPT_MAX):
    """A step's text cut at a word, never mid-word, with … when cut; counted in code points, as PF.util.excerpt."""
    t = text or ""
    if len(t) <= n:
        return t
    head = t[:n]
    sp = head.rfind(" ")
    # A word longer than half the room is cut where the room ends.
    if t[n] != " " and sp >= n // 2:
        head = head[:sp]
    return re.sub(r"[ .,;:!?-]+$", "", head) + "\u2026"


def step_label(s, word="Step"):
    """A step named in a message: its text excerpt and its ID, which tells apart two steps that start alike (PF.util.stepLabel)."""
    return '%s "%s"%s' % (word, excerpt(s.get("text")), " {#%s}" % s["id"] if s.get("id") else "")


def step_name(s):
    """A step as the checks' words name it, which other apps read: its first 40 characters, as every copy since 1.x (PF.util.stepName)."""
    return 'Step "%s"' % (s.get("text") or "")[:40]


def tokens(s, ch):
    out = []
    rest = re.sub(jsre(r"\s*\%s(%s+)" % (ch, r"[A-Za-z0-9_-]")), lambda m: out.append(m.group(1)) or "", s, flags=re.A)
    return out, rest.strip(JS_WS)


def shot_sources(parsed):
    """Every screenshot a checklist shows, once each: steps', phases' and gates' (PF.map.shotSources in the app)."""
    out = []
    for x in parsed["steps"] + parsed["phases"] + [p["gate"] for p in parsed["phases"] if p.get("gate")]:
        for src in x.get("shots") or []:
            if src not in out:
                out.append(src)
    return out


# JavaScript's String.prototype.trim: its white space and line terminators, never Python's wider str.strip().
JS_WS = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
# Unicode White_Space, which typed values trim (PF.values.trim).
VALUE_WS = "\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000"


def js_trim(s):
    return s.strip(JS_WS)


def js_len(s):
    """A string's length as JavaScript counts it (UTF-16 code units)."""
    return len(s.encode("utf-16-le", "surrogatepass")) // 2


# Typed run details (2.0, PF.map's details()): name:kind after the name, choice options between parentheses.
DETAIL_KINDS = {"number", "yes-no", "date", "link"}


def detail_types(entries):
    """(names, typed, errors) for context: entries, as the app's PF.map.parse reads them."""
    names, typed, errors = [], {}, []
    for e in entries:
        at = e.find(":")
        if at < 0:
            names.append(e)
            continue
        name, spec = js_trim(e[:at]), js_trim(e[at + 1:])
        what = "Run detail \"%s\"" % name[:60]
        names.append(name)
        if spec == "text":
            errors.append("%s is text already; write just %s." % (what, name[:60]))
            continue
        if spec in DETAIL_KINDS:
            typed[name] = {"kind": spec}
            continue
        pm = re.fullmatch(r"pattern\(([\s\S]*)\)", spec, re.A)
        if pm:
            pc = compile_pattern(pm.group(1))
            if not pc["ok"]:
                errors.append("%s: its pattern can't be read: %s" % (what, pc["why"]))
                continue
            typed[name] = {"kind": "pattern", "pattern": pm.group(1)}
            continue
        c = re.fullmatch(r"choice\((.*)\)", spec)
        if not c or "\n" in spec:
            errors.append("%s: \"%s\" isn't a kind. Use number, yes-no, date, link, choice(a|b) or pattern(...)." % (what, spec[:60]))
            continue
        opts, bad = c.group(1).split("|"), ""
        for o in opts:
            if bad:
                break
            if not o:
                bad = what + ": an option is empty."
            elif re.search(r"[,|():]", o):
                bad = "%s: the option \"%s\" has \"%s\", which an option can't hold." % (what, o[:40], re.search(r"[,|():]", o).group(0))
            elif o != js_trim(o):
                bad = "%s: the option \"%s\" starts or ends with a space; remove it." % (what, o[:40])
            elif js_len(o) > 40:
                bad = "%s: the option \"%s…\" is longer than 40 characters; an option can be at most 40 characters." % (what, o[:40])
        if not bad and len(opts) < 2:
            bad = what + ": a choice needs at least two options, like choice(dev|prod)."
        if not bad and len(opts) > 20:
            bad = what + ": a choice can have at most 20 options."
        if not bad:
            seen = {}
            for o in opts:
                k = o.lower()
                if k in seen:
                    bad = "%s: %s and %s differ only in capitals; keep one." % (what, seen[k], o)
                    break
                seen[k] = o
        if bad:
            errors.append(bad)
            continue
        typed[name] = {"kind": "choice", "options": opts}
    # A name listed twice when either entry has a kind is an error; bare duplicates stay allowed.
    count, kinded = {}, set()
    for e in entries:
        n = e if ":" not in e else js_trim(e[:e.find(":")])
        count[n] = count.get(n, 0) + 1
        if ":" in e:
            kinded.add(n)
    for n in count:
        if count[n] > 1 and n in kinded:
            errors.append("Run detail \"%s\" is listed twice; list it once." % n[:60])
            typed.pop(n, None)
    return names, typed, errors


# Conditions (2.1, PF.conditions in the app): "only when ^detail is value" on a phase or a step. Same tests, same words.
COND_MAX = 4
COND_WORDS = {"set": "is set", "notset": "is not set", "is": "is", "isnot": "is not", "oneof": "is one of", "atleast": "is at least", "atmost": "is at most"}
COND_ALLOWED = {"is": {"number", "yes-no", "date", "choice"}, "isnot": {"number", "yes-no", "date", "choice"}, "oneof": {"choice"}, "atleast": {"number", "date"}, "atmost": {"number", "date"}}
KIND_LABELS = {"text": "text", "number": "number", "yes-no": "yes/no", "choice": "choice", "date": "date", "url": "link"}


def _to_number(t):
    m = re.fullmatch(r"([+-]?)([0-9]+)(?:\.([0-9]+))?", t)
    if not m:
        return None
    whole, frac = re.sub(r"^0+(?=[0-9])", "", m.group(2)), (m.group(3) or "").rstrip("0")
    out = whole + ("." + frac if frac else "")
    return "0" if out == "0" else ("-" if m.group(1) == "-" else "") + out


def _is_date(s):
    m = re.fullmatch(r"([0-9]{4})-([0-9]{2})-([0-9]{2})", s)
    if not m:
        return False
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    leap = (y % 4 == 0 and y % 100 != 0) or y % 400 == 0
    days = [31, 29 if leap else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    return y >= 1 and 1 <= mo <= 12 and 1 <= d <= days[mo - 1]


def _value(kind, options, raw):
    """PF.values.parse for a run detail: its canonical text, "" when empty, or None when it isn't one."""
    t = raw.strip(VALUE_WS)
    if not t:
        return ""
    if kind == "number":
        n = None if any(c in VALUE_WS for c in t) else _to_number(t)
        return n if n is not None and js_len(n) <= 30 else None
    if kind == "yes-no":
        return t.lower() if t.lower() in ("yes", "no") else None
    if kind == "date":
        return t if _is_date(t) else None
    if kind == "choice":
        hits = [o for o in options if o.lower() == t.lower()]
        return hits[0] if len(hits) == 1 else None
    return t


# JavaScript's \s and . (Python's differ: \s takes \x1c-\x1f and \x85 but not \ufeff; . takes \r, \u2028 and \u2029).
JS_S = "[" + re.escape(JS_WS) + "]"
JS_DOT = "[^\n\r\u2028\u2029]"


def _after(word, rest):
    """The text after a leading word and JavaScript white space (as /^word\\s+(.+)$/i reads it), or None."""
    m = re.match("^" + word + JS_S + "+(" + JS_DOT + "+)$", rest, re.I | re.A)
    return m.group(1) if m else None


def parse_condition(text, context, typed):
    """(test, why) for one "only when" line's text, as PF.conditions.parse reads it."""
    t = js_trim(text)
    m = re.match("^\\^((?:%s|-){1,60})%s+is%s+(%s+)$" % (W, JS_S, JS_S, JS_DOT), t)
    if not m:
        return None, "Write a condition as \"only when ^detail is value\" (or is set, is not set, is one of a|b, is at least, is at most)."
    name, rest = m.group(1), js_trim(m.group(2))
    if name not in context:
        return None, "Only when uses ^%s, which isn't listed in context." % name
    low, raw = rest.lower(), []
    if low == "set":
        op = "set"
    elif low == "not set":
        op = "notset"
    elif _after("one of", rest) is not None:
        op, raw = "oneof", [js_trim(x) for x in _after("one of", rest).split("|")]
    elif _after("at least", rest) is not None:
        op, raw = "atleast", [js_trim(_after("at least", rest))]
    elif _after("at most", rest) is not None:
        op, raw = "atmost", [js_trim(_after("at most", rest))]
    elif _after("not", rest) is not None:
        op, raw = "isnot", [js_trim(_after("not", rest))]
    else:
        op, raw = "is", [rest]
    d = typed.get(name) or {"kind": "text"}
    kind = "url" if d["kind"] == "link" else d["kind"]
    options = d.get("options") or []
    if op in COND_ALLOWED and kind not in COND_ALLOWED[op]:
        if kind == "choice":
            tests = "is, is not, is one of, is set or is not set"
        elif kind in COND_ALLOWED["atleast"]:
            tests = "is, is not, is at least, is at most, is set or is not set"
        elif kind in COND_ALLOWED["is"]:
            tests = "is, is not, is set or is not set"
        else:
            tests = "is set or is not set"
        return None, "^%s is %s, so it can only be tested with %s." % (name, "text" if kind == "text" else "a " + KIND_LABELS[kind], tests)
    if op == "oneof" and not 2 <= len(raw) <= 20:
        return None, "Is one of needs 2 to 20 values, separated by |."
    values = []
    for r in raw:
        if not r:
            return None, "A value after \"%s\" is empty." % COND_WORDS[op]
        v = _value(kind, options, r)
        if not v:
            return None, "\"%s\" isn't %s." % (r[:40], "one of ^%s's choices (%s)" % (name, ", ".join(options)) if kind == "choice" else "a " + KIND_LABELS[kind])
        if v in values:
            return None, "\"%s\" is listed twice." % v
        values.append(v)
    return {"name": name, "op": op, "values": values}, ""


def parse_map(md):
    lines = md.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    errors, steps, phases = [], [], []
    i, phase, step, gate, track, questions = 0, None, None, None, None, False
    context, ctx_line, roles, runs, result, proc = "", -1, "", "", None, ""

    def err(n, msg):
        errors.append({"line": n + 1, "msg": msg})

    if lines[0] and lines[0].strip(JS_WS) == "---":
        i = 1
        while i < len(lines) and lines[i].strip(JS_WS) != "---":
            kv = re.match(jsre(r"^((?:%s|-)+):\s*(.*)$" % W), lines[i], re.A)
            if not kv and lines[i].strip(JS_WS):
                err(i, "Front matter line isn't \"key: value\".")
            elif kv and kv.group(1) == "context":
                context, ctx_line = js_trim(kv.group(2)), i
            elif kv and kv.group(1) == "roles":
                roles = kv.group(2)
            elif kv and kv.group(1) == "runs":
                runs = kv.group(2).strip(JS_WS)
            elif kv and kv.group(1) == "result":
                result = kv.group(2).strip(JS_WS)
            elif kv and kv.group(1) == "process":
                proc = kv.group(2).strip(JS_WS)
            i += 1
        i += 1
    names, typed, ctx_errors = detail_types(context_entries(context))
    for m in ctx_errors:
        err(ctx_line if ctx_line >= 0 else 0, m)
    while i < len(lines):
        line = lines[i]
        if not line.strip(JS_WS):
            i += 1
            continue
        m = re.match(jsre(r"^###\s+Track:\s*(.+?)\s*$"), line, re.I | re.A)
        if m:
            step = None
            if not phase or gate:
                err(i, "A track must be inside a phase, before its gate.")
            else:
                th_id, th_rest = take_id(m.group(1))
                track = {"id": th_id, "roles": tokens(th_rest, "@")[0]}
                phase.setdefault("tracks", []).append(track)
            i += 1
            continue
        m = re.match(jsre(r"^##\s+(.+?)\s*$"), line, re.A)
        if m:
            step, gate, track = None, None, None
            head_id, head = take_id(m.group(1))
            if re.match(r"^questions(?![A-Za-z0-9_])", head, re.I | re.A):
                questions, phase = True, None
            else:
                g = re.match(jsre(r"^Gate:\s*(.+)$"), head, re.I | re.A)
                if g:
                    if not phase:
                        err(i, "A gate must come after a phase.")
                    elif phase["gate"]:
                        err(i, "Phase \"%s\" already has a gate." % phase["title"])
                    else:
                        owner = None
                        for part in re.split(jsre(r"\s+·\s+"), g.group(1), flags=re.A)[1:]:
                            om = re.match(jsre(r"^owner\s+@((?:%s|-)+)$" % W), part.strip(JS_WS), re.I | re.A)
                            if not om:
                                err(i, "Gate option not understood: \"%s\"." % part)
                            else:
                                owner = om.group(1)
                        gate = {"id": head_id, "kind": "gate", "note": "", "shots": [], "owner": owner}
                        phase["gate"] = gate
                else:
                    pm = re.match(jsre(r"^(.*?)\s+·\s+(READ-DO|DO-CONFIRM)$"), head, re.A)
                    phase = {"id": head_id, "title": (pm.group(1) if pm else head).strip(JS_WS), "gate": None, "note": "", "shots": [], "noted": False}
                    phases.append(phase)
            i += 1
            continue
        if questions:
            i += 1
            continue
        m = re.match(jsre(r"^- \[( |!|~)\]\s+(.+)$"), line, re.A)
        if m:
            if not phase or gate:
                err(i, "A step must be inside a phase, before its gate.")
            else:
                body = take_id(m.group(2))[1]
                typ, t2 = "", body
                tm = re.match(jsre(r"^\{([a-zA-Z](?:%s|[.-])*)\}\s+(.*)$" % W), t2, re.A)
                if tm:
                    typ, t2 = tm.group(1), tm.group(2)
                step_roles, rest = tokens(t2, "@")
                rest = tokens(rest, "^")[1]
                step = {"id": take_id(m.group(2))[0], "type": typ, "text": rest, "fields": {}, "shots": [], "phase": len(phases) - 1,
                        "roles": step_roles or (list(track["roles"]) if track else [])}
                steps.append(step)
            i += 1
            continue
        m = re.match("^" + JS_S + "{2,}only when\\b" + JS_S + "*(" + JS_DOT + "*)$", line, re.I | re.A)
        if m:
            target = step or (phase if phase is not None and not gate and not track else None)
            if not target:
                err(i, "A gate can't have \"only when\"; put it on the phase or its steps." if gate else "A track can't have \"only when\"; put it on its steps or on the phase." if track else "\"only when\" must come right under a phase heading or a step.")
            else:
                test, why = parse_condition(m.group(1), names, typed)
                if why:
                    err(i, why)
                elif len(target.get("when", [])) >= COND_MAX:
                    err(i, "A %s can have at most %d \"only when\" lines." % ("step" if target is step else "phase", COND_MAX))
                else:
                    test["line"] = i + 1
                    target.setdefault("when", []).append(test)
            i += 1
            continue
        # Notes and screenshots belong to the step or gate above, or to the phase right under its heading (2.0).
        owner = step or gate or (phase if phase is not None and not track else None)
        m = re.match(jsre(r"^\s{2,}>\s?(.*)$"), line, re.A)
        if m:
            if not owner:
                err(i, "A note must follow a phase heading, a step or a gate.")
            elif owner is not step:
                owner["note"] += ("\n" if owner["note"] else "") + m.group(1)
                if owner is phase and not gate:
                    phase["noted"] = True
            i += 1
            continue
        m = owner and re.match(jsre(r"^\s{2,}!\[(.*?)\]\(([^)\s]+)\)\s*$"), line, re.A)
        if m:
            if not re.match(r"^images/(%s|[./-])+$" % W, m.group(2)) or ".." in m.group(2):
                err(i, "Screenshots must be under images/: \"%s\"." % m.group(2))
            else:
                owner["shots"].append(m.group(2))
            i += 1
            continue
        m = re.match(jsre(r"^\s{2,}((?:%s|-)+):\s*(.*)$" % W), line, re.A)
        if m:
            name = m.group(1)
            if gate and name in ("approves", "at", "due", "after"):
                i += 1
                continue
            if step:
                # JavaScript ignores a field named __proto__: it sets the object's prototype instead of a key.
                if name != "__proto__":
                    step["fields"][name] = m.group(2).strip(JS_WS)
                i += 1
                continue
        err(i, "Not understood, so it was skipped: \"%s\"" % line.strip(JS_WS)[:60])
        i += 1
    # Forward only: a condition may test a detail a step sets only when that step is in an earlier phase.
    for pi, p in enumerate(phases):
        later = {f for s in steps if s["phase"] >= pi for f in set_names(s["fields"].get("sets", ""))}
        for t in [p] + [s for s in steps if s["phase"] == pi]:
            for w in t.get("when", []):
                if w["name"] in later:
                    err(w["line"] - 1, "^%s is set in this phase or a later one (sets:), so it can't decide whether this applies. Only a step in an earlier phase can set it." % w["name"])
    errors.sort(key=lambda e: e["line"])
    return {"errors": errors, "steps": steps, "questions": questions, "phases": phases, "context": names, "detailTypes": typed, "roles": js_list(roles), "runs": runs, "result": result, "process": proc}


NEW_KINDS = {"number", "yes-no", "date"}
NUMBER_KEYS = ("min", "max", "unit")


def is_number(s):
    """PF.values.isNumber: an exact decimal in canonical form, at most 30 characters."""
    return isinstance(s, str) and len(s) <= 30 and s != "-0" and re.fullmatch(r"-?(0|[1-9][0-9]*)(\.[0-9]*[1-9])?", s) is not None


def compare_numbers(a, b):
    """PF.values.compare on two canonical decimals: exact, digit by digit."""
    na, nb = a.startswith("-"), b.startswith("-")
    if na != nb:
        return -1 if na else 1
    pa, pb = (a[1:] if na else a).split("."), (b[1:] if nb else b).split(".")
    if len(pa[0]) != len(pb[0]):
        c = -1 if len(pa[0]) < len(pb[0]) else 1
    elif pa[0] != pb[0]:
        c = -1 if pa[0] < pb[0] else 1
    else:
        fa, fb = pa[1] if len(pa) > 1 else "", pb[1] if len(pb) > 1 else ""
        n = max(len(fa), len(fb))
        fa, fb = fa.ljust(n, "0"), fb.ljust(n, "0")
        c = 0 if fa == fb else -1 if fa < fb else 1
    return -c if na else c


def number_def_ok(d):
    """No problems with a number definition's min, max and unit (PF.values.numberDefProblems)."""
    for k in ("min", "max"):
        if d.get(k) is not None and not is_number(d[k]):
            return False
    if is_number(d.get("min")) and is_number(d.get("max")) and compare_numbers(d["min"], d["max"]) > 0:
        return False
    u = d.get("unit")
    return u is None or (isinstance(u, str) and u.strip(VALUE_WS) != "" and js_len(u) <= 20)


def uses2(record):
    """PF.types.uses2: evidence definitions using a kind or key only 2.0 knows."""
    return isinstance(record, list) and any(isinstance(d, dict) and (d.get("kind") in NEW_KINDS or any(k in d for k in NUMBER_KEYS)) for d in record)


def features(parsed, types):
    """PF.publish.features: the 2.0 features a version's checklist and frozen step types use, in the frozen order."""
    has = set()
    if parsed["detailTypes"]:
        has.add("typed-details")
    if any(d.get("kind") == "pattern" for d in parsed["detailTypes"].values()):
        has.add("detail-patterns")
    for s in parsed["steps"]:
        if js_trim(js_str(s["fields"].get("evidence", ""))).lower() in NEW_KINDS:
            has.add("typed-evidence")
        if s["type"] in ("run.process", "for.each") and "version" in s["fields"]:
            has.add("pinned-children")
        if s["type"] == "for.each":
            has.add("loops")
        if s["type"] == "run.skill" and "skillVersion" in s["fields"]:
            has.add("pinned-skills")
        if s["type"] == "jira.search":
            has.add("jira-search")
        if s["type"] == "run.process" and "pass" in s["fields"]:
            has.add("passed-details")
            if pass_teams(s["fields"]["pass"]):
                has.add("team-values")
        if any(b["from"] for b in sets_of(s["fields"].get("sets", ""))) or (s["type"] == "run.process" and "accepts" in s["fields"]):
            has.add("module-results")
    if parsed.get("result"):
        has.add("module-results")
    for p in parsed["phases"]:
        if p["note"] or p.get("noted"):
            has.add("phase-notes")
        if p["shots"]:
            has.add("phase-shots")
        if p["gate"] and p["gate"]["shots"]:
            has.add("gate-shots")
        if p.get("when"):
            has.add("conditions")
    if any(s.get("when") for s in parsed["steps"]):
        has.add("conditions")
    for t in {s["type"] for s in parsed["steps"] if s["type"]}:
        d = types.get(t) if isinstance(types, dict) else None
        v = d.get("version") if isinstance(d, dict) else None
        four = isinstance(v, (int, float)) and not isinstance(v, bool) and v == 4
        if isinstance(d, dict) and not four and ((isinstance(v, (int, float)) and not isinstance(v, bool) and v == 3) or uses2(d.get("record"))):
            has.add("typed-evidence")
    return [f for f in FROZEN if f in has]


def js_list(s):
    return [x.strip(JS_WS) for x in js_str(s).split(",") if x.strip(JS_WS)]


def sets_of(v):
    """A sets: line's entries (PF.map.setsOf): "tag" sets ^tag from its own box; "disposition=decision" binds the detail to the
    step's decision and "story_result=result" to a linked run's result (module results, 3.0)."""
    out = []
    for e in js_list(v):
        i = e.find("=")
        out.append({"name": e, "from": ""} if i < 0 else {"name": e[:i].strip(JS_WS), "from": e[i + 1:].strip(JS_WS)})
    return out


def set_names(v):
    return [e["name"] for e in sets_of(v)]


def bound_from(s, name):
    e = [b for b in sets_of(s["fields"].get("sets", "")) if b["name"] == name]
    return e[0]["from"] if e else ""


def result_blockers(parsed):
    """The checks of a checklist's own result and its bindings (PF.map.check's bindChecks and resultChecks), in its words."""
    out, result, ctx, typed = [], parsed.get("result"), parsed["context"], parsed["detailTypes"]
    for s in parsed["steps"]:
        label = step_name(s)
        for e in sets_of(s["fields"].get("sets", "")):
            if not e["from"]:
                continue
            if e["from"] == "decision":
                if s["type"] != "decide":
                    out.append(label + " sets ^%s=decision, but only a {decide} step has a decision." % e["name"])
                elif e["name"] != result:
                    out.append(label + " binds ^%s to its decision, but only the checklist's result is set that way. " % e["name"] + ("Its result is ^%s." % result if result else "Add \"result: %s\" to the front matter." % e["name"]))
            elif e["from"] == "result":
                if s["type"] != "run.process":
                    out.append(label + " sets ^%s=result, but only a {run.process} step has a linked run's result." % e["name"])
                elif not js_list(s["fields"].get("accepts", "")):
                    out.append(label + " imports a result into ^%s but says nothing it accepts. Add accepts: with the results that let this step count as done." % e["name"])
            else:
                out.append(label + ": \"sets: %s=%s\" isn't a binding Flightdeck knows. Use =decision on a {decide} step or =result on a {run.process} step." % (e["name"], e["from"][:40]))
        if "accepts" in s["fields"] and s["type"] == "run.process":
            acc = js_list(s["fields"]["accepts"])
            if not acc:
                out.append(label + ": accepts: names no result.")
            for i, v in enumerate(acc):
                if acc.index(v) < i:
                    out.append(label + " accepts \"%s\" twice." % v[:40])
    if result is None or result == "":
        return out
    if result not in ctx:
        return out + ["\"result\" names ^%s, which isn't listed in context." % result[:60]]
    d = typed.get(result)
    if not d or d.get("kind") != "choice":
        return out + ["The result ^%s must be a choice, like %s:choice(cleared|needs-work)." % (result, result)]
    for s in parsed["steps"]:
        if result in set_names(s["fields"].get("sets", "")) and bound_from(s, result) != "decision":
            out.append(step_name(s) + " sets the result ^%s itself; only its decision sets it (sets: %s=decision on one {decide} step)." % (result, result))
    by = [s for s in parsed["steps"] if bound_from(s, result) == "decision"]
    if not by:
        return out + ["Nothing sets the result ^%s. Add \"sets: %s=decision\" to the {decide} step that records it." % (result, result)]
    if len(by) > 1:
        return out + ["The result ^%s is set by %d steps (%s); exactly one decision sets it." % (result, len(by), ", ".join(s["id"] for s in by))]
    st = by[0]
    if st["type"] == "decide" and "|".join(js_list(st["fields"].get("options", ""))) != "|".join(d["options"]):
        out.append(step_name(st) + ": its options must be the result's choices, in the same order: options: " + ", ".join(d["options"]))
    return out


def loop_blockers(parsed):
    """The checks of a {for.each} step that need no other checklist (PF.map.check's loopChecks), in its words."""
    out, ctx, ids = [], parsed["context"], {s["id"]: s for s in parsed["steps"] if s.get("id")}
    for s in parsed["steps"]:
        if s["type"] != "for.each":
            continue
        label, f = step_name(s), s["fields"]
        acc = js_list(f.get("accepts", ""))
        if f.get("process") and f["process"] == parsed.get("process"):
            out.append(label + " can't start a run of its own process.")
        kind = js_trim(str(f.get("items", "")))
        known = kind in LOOP_KINDS
        if kind and not known:
            out.append(label + " takes items of kind \"%s\", which this copy of Flightdeck doesn't know. Use %s." % (kind[:40], " or ".join(LOOP_KINDS)))
        if known and kind != "jira.issue" and f.get("from"):
            out.append(label + ": from: is for Jira stories (items: jira.issue). A list of items is kept by hand, or fed by one tool named with source:.")
        if known and kind == "jira.issue" and "source" in f:
            out.append(label + ": source: is for items: item. A Jira loop takes its stories from a {jira.search} step with from:.")
        if "source" in f and not LOOP_FEED.match(js_trim(str(f["source"]))):
            out.append(label + ": \"source\" is the feed's stable id: lowercase letters, digits, dots, hyphens or underscores, like deploy-targets.")
        if "noun" in f and not loop_noun_ok(f["noun"]):
            out.append(label + ": \"noun\" is what one and many are called, like noun: environment / environments (letters, digits, spaces, hyphens, at most 40 each).")
        if f.get("from") and (not known or kind == "jira.issue"):
            fid = re.sub(r"^#", "", js_trim(f["from"]))
            fx = ids.get(fid)
            if fx is None:
                out.append(label + ": from: names #%s, which isn't a step of this checklist. Name its {jira.search} step, or leave from: out for a list kept by hand." % fid[:60])
            elif fx["type"] != "jira.search":
                out.append(label + ": from: names #%s, which isn't a {jira.search} step. Name a search step, or leave from: out for a list kept by hand." % fid)
        if "max" in f:
            t = js_trim(f["max"])
            if not re.match(r"^[1-9]\d{0,2}\Z", t, re.A) or int(t) > LOOP_MAX_ITEMS:
                out.append(label + ": \"max\" should be a whole number from 1 to %d." % LOOP_MAX_ITEMS)
        if f.get("carry"):
            out.append(label + ": a loop passes details with pass:, not carry:.")
        if any(e["from"] == "result" for e in sets_of(f.get("sets", ""))):
            out.append(label + " imports a result into a run detail, but a loop's results stay per item. Remove the =result binding.")
        if not acc:
            out.append(label + " says nothing it accepts. Add accepts: with the results that clear an item, like accepts: cleared.")
        for i, v in enumerate(acc):
            if acc.index(v) < i:
                out.append(label + " accepts \"%s\" twice." % v[:40])
        for e in pass_entries(f.get("pass", "")):
            if e.startswith("^") and e[1:] not in ctx:
                out.append(label + " passes ^%s, which isn't listed in context." % e[1:])
    return out


def pass_entries(text):
    """The sources of a pass: line's well-formed entries, in order (^name for a run detail)."""
    out = []
    for seg in js_str(text).split(","):
        t = js_trim(seg)
        eq = t.find("=")
        if eq > 0:
            m = PASS_DETAIL.match(js_trim(t[eq + 1:]))
            if m and m.group(1) not in JS_PROTO:
                out.append("^" + m.group(1))
    return out


def js_duration(s):
    m = re.match(jsre(r"^\s*(?:([0-9]+)h)?\s*(?:([0-9]+)m)?\s*(?:([0-9]+)s)?\s*$"), js_str(s), re.I | re.A)
    return bool(m and (m.group(1) or m.group(2) or m.group(3)))


def js_concat(o, key):
    """A property as JavaScript's string concatenation writes it, missing ones as "undefined"."""
    if not isinstance(o, dict) or key not in o:
        return "undefined"
    return "null" if o[key] is None else js_str(o[key])


PASS_NAME = re.compile(r"^[A-Za-z0-9_-]{1,60}$")
PASS_DETAIL = re.compile(r"^\^([A-Za-z0-9_-]+)$")
TEAM_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}\Z")
JS_PROTO = {"__proto__", "constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf",
            "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"}


def pass_errors(text, items=False):
    """The errors of the app's PF.links.parse: a pass: line on a linked step (2.8)."""
    return parse_pass(text, items)[0]


def pass_teams(text):
    """PF.links.teams: the team values (2.9) a pass: line's good entries name, once each, in order."""
    return parse_pass(text)[1]


def parse_pass(text, items=False):
    """PF.links.parse as (errors, team value names). items: a {for.each} step's item:key and item:title (3.0)."""
    raw = js_str(text)
    teams = []
    if not js_trim(raw):
        return [], teams
    parts = raw.split(",")
    if len(parts) > 40:
        return ["pass: can list at most 40 details."], teams
    errors, seen = [], set()
    for seg in parts:
        t = js_trim(seg)
        eq = t.find("=")
        if not t:
            errors.append("pass: has an empty entry (two commas in a row, or one at the end).")
            continue
        name = js_trim(t[:eq]) if eq >= 0 else ""
        right = js_trim(t[eq + 1:]) if eq >= 0 else ""
        if eq < 0 or not name:
            errors.append("\"%s\" needs a name, =, and where its value comes from, like environment=^env." % t)
            continue
        if name in JS_PROTO:
            errors.append("\"%s\" is a name Flightdeck keeps for itself." % name)
            continue
        if not PASS_NAME.match(name):
            errors.append("\"%s\" isn't a run detail name (letters, digits, - and _)." % name)
            continue
        if name in seen:
            errors.append("pass: names \"%s\" twice." % name)
            continue
        seen.add(name)
        if not right:
            errors.append("\"%s=\" says where its value comes from after the =: ^a detail, ? to ask, or a fixed value." % name)
            continue
        if right == "?":
            continue
        m = PASS_DETAIL.match(right)
        if m:
            if m.group(1) in JS_PROTO:
                errors.append("\"^%s\" is a name Flightdeck keeps for itself." % m.group(1))
            continue
        if right == "^":
            errors.append("\"%s=^\" names no run detail: \"^\" isn't a run detail." % name)
            continue
        if right[:5].lower() == "team:":
            tv = js_trim(right[5:])
            if right[:5] != "team:":
                errors.append("\"%s=%s\": write team: in lowercase." % (name, right))
            elif not tv:
                errors.append("\"%s=team:\" names no team value." % name)
            elif not TEAM_NAME.match(tv):
                errors.append("\"%s\" isn't a team value name (lowercase letters, digits and -, at most 40)." % tv)
            elif tv not in teams:
                teams.append(tv)
            continue
        if items and right[:5].lower() == "item:":
            iw = js_trim(right[5:])
            if right[:5] != "item:" or iw not in ("key", "title"):
                errors.append("\"%s=%s\": an item gives item:key or item:title." % (name, right))
            continue
        if "^" in right:
            errors.append("\"%s=%s\": a fixed value can't hold ^. Use ^name alone to pass a run detail." % (name, right))
            continue
        if re.search(r"[\x00-\x1f\x7f]", right):
            errors.append("\"%s=\u2026\" has a control character." % name)
            continue
        if len(right.encode("utf-16-le")) // 2 > 120:
            errors.append("\"%s=\u2026\": a fixed value can be at most 120 characters." % name)
    return errors, teams


def field_errors(type_def, fields, context=None):
    """The errors (not tips) of the app's PF.types.checkFields. Raises ValueError where that function would throw."""
    own = type_def.get("fields") if isinstance(type_def, dict) else None
    if isinstance(own, dict) and any(v is None for v in own.values()):
        raise ValueError("a field definition is null")
    errors = []
    tid = js_concat(type_def, "id")
    for f in js_keys(fields):
        d = own.get(f) if isinstance(own, dict) and f in own else None
        if not isinstance(d, (dict, list)):
            d = COMMON.get(f)
        # The 2.0 pins (PF.types.pinDef): version: on a built-in {run.process}, skillVersion: on a built-in {run.skill}.
        if d is None and isinstance(type_def, dict) and not type_def.get("custom"):
            d = PINS.get(type_def.get("id") if isinstance(type_def.get("id"), str) else "", {}).get(f)
        if not isinstance(d, dict):
            if d is None:
                errors.append("has a field \"%s\" that {%s} doesn't use." % (f, tid))
            continue
        v, kind = fields[f], d.get("kind")
        if kind == "choice":
            opts = js_list(fields.get(d["optionsFrom"])) if d.get("optionsFrom") else (d.get("options") or [])
            opts = opts if isinstance(opts, list) else []
            if not any(js_str(o).lower() == v.strip(JS_WS).lower() for o in opts):
                errors.append("\"%s\" should be one of: %s." % (f, ", ".join(js_str(o) for o in opts)))
        if kind == "time" and not re.match(r"^([01]?[0-9]|2[0-3]):[0-5][0-9]$", v.strip(JS_WS)):
            errors.append("\"%s\" should be a time like 15:00." % f)
        if kind == "duration" and f == "after" and not js_duration(v):
            errors.append("\"after\" should be a duration like 2h or 30m.")
        if kind == "pin" and f == "version" and not re.match(r"^[1-9]\d{0,5}$", v.strip(JS_WS), re.A):
            errors.append("\"version\" should be a version number, like 4.")
        if kind == "pin" and f == "skillVersion" and not re.match(r"^[\w.+-]{1,40}$", v.strip(JS_WS), re.A):
            errors.append("\"skillVersion\" should be the skill's version, like 1.2.0.")
        if kind == "pass":
            errors.extend(pass_errors(v, tid == "for.each" and not (isinstance(type_def, dict) and type_def.get("custom"))))
        if kind == "list" and len(js_list(v)) < 2:
            errors.append("\"%s\" needs at least two choices, separated by commas." % f)
        if kind == "require":
            record = (type_def.get("record") if isinstance(type_def, dict) else None) or []
            if not isinstance(record, list) or any(r is None for r in record):
                raise ValueError("record isn't a list of evidence")
            names = [js_str(r.get("name")) if isinstance(r, dict) else "" for r in record]
            for n in js_list(v):
                if n != "all" and n not in names:
                    errors.append("\"require\" names \"%s\", which {%s} doesn't record. It records: %s." % (n, tid, ", ".join(names) or "nothing (use \"evidence:\" instead)"))
    # 2.16: a built-in Jira search's own fields (PF.jsearch.checkFields), in the same order and words.
    if isinstance(type_def, dict) and type_def.get("id") == "jira.search" and not type_def.get("custom"):
        errors.extend(search_errors(fields, context or []))
    return errors


# 2.16: Jira searches (PF.jsearch): the lexer, where each run detail may sit, the rule, and the step's own fields.
QUERY_MAX, WHAT_MAX = 2000, 200
SCALAR_OPS = ["=", "!=", "<", ">", "<=", ">="]
_JWS = "\t\n\x0b\x0c\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
_JS_SPACE = re.compile("[" + _JWS + "]")
_WORD_END = re.compile("[" + _JWS + "\"'()=,~<>!]")
_PH_WORD = re.compile(r"^\^([A-Za-z0-9_-]+)$")
_PH_ANY = re.compile(r"\^([A-Za-z0-9_-]+)")


def jql_lex(q):
    out, i = [], 0
    while i < len(q):
        c = q[i]
        if _JS_SPACE.match(c):
            i += 1
            continue
        if c in "\"'":
            j, v = i + 1, ""
            while j < len(q) and q[j] != c:
                if q[j] == "\\":
                    if j + 1 >= len(q):
                        return None, "a quoted string ends in a lone backslash"
                    v += q[j + 1]
                    j += 2
                else:
                    v += q[j]
                    j += 1
            if j >= len(q):
                return None, "a %s quote is never closed" % ("double" if c == '"' else "single")
            out.append({"t": "str", "v": v})
            i = j + 1
            continue
        two = q[i:i + 2]
        if two in ("!=", "!~", "<=", ">="):
            out.append({"t": "op", "v": two})
            i += 2
            continue
        if c in "=~<>":
            out.append({"t": "op", "v": c})
            i += 1
            continue
        if c in "(),":
            out.append({"t": {"(": "lp", ")": "rp", ",": "comma"}[c], "v": None})
            i += 1
            continue
        if c == "!":
            return None, '"!" is only part of != or !~'
        k = i
        while k < len(q) and not _WORD_END.match(q[k]):
            k += 1
        w = q[i:k]
        m = _PH_WORD.match(w)
        out.append({"t": "ph", "v": m.group(1)} if m else {"t": "word", "v": w})
        i = k
    return out, ""


def jql_placeholders(q, context):
    toks, why = jql_lex(q)
    if toks is None:
        return ['"query": %s.' % why], []
    errors, uses, stack = [], [], []
    kw = lambda t: t["v"].upper() if t and t["t"] == "word" else None
    at = lambda k: toks[k] if 0 <= k < len(toks) else None
    for k, tk in enumerate(toks):
        if tk["t"] == "lp":
            p = at(k - 1)
            kind = "group"
            if p and p["t"] == "word" and kw(p) not in ("IN", "AND", "OR", "NOT"):
                kind = "function"
            elif p and p["t"] == "word" and kw(p) == "IN":
                kind = "list"
            stack.append(kind)
            continue
        if tk["t"] == "rp":
            if stack:
                stack.pop()
            continue
        if tk["t"] == "str":
            for m in _PH_ANY.finditer(tk["v"]):
                if m.group(1) in context:
                    errors.append('"query" has ^%s inside quotes. Write it on its own after =, !=, <, >, <=, >= or inside IN (...): Flightdeck quotes it for you.' % m.group(1))
            continue
        if tk["t"] == "word" and re.search(r"\^[A-Za-z0-9_-]", tk["v"]):
            for m in _PH_ANY.finditer(tk["v"]):
                errors.append(('"query" has ^%s joined to other text ("%s"); a run detail stands alone.' % (m.group(1), tk["v"])) if m.group(1) in context else '"query" has ^%s, which isn\'t a run detail.' % m.group(1))
            continue
        if tk["t"] != "ph":
            continue
        if tk["v"] not in context:
            errors.append('"query" has ^%s, which isn\'t a run detail of this checklist.' % tk["v"])
            continue
        top = stack[-1] if stack else "top"
        p1, p2, n = at(k - 1), at(k - 2), at(k + 1)
        ok, why = False, ""
        if "function" in stack:
            why = "is inside a function's arguments"
        elif p1 and p1["t"] == "op" and p1["v"] in ("~", "!~"):
            why = "is a text search (~ or !~), which reads its own syntax inside the string"
        elif p1 and p1["t"] == "op" and p1["v"] in SCALAR_OPS:
            ok = True
        elif p1 and p1["t"] == "word" and (kw(p1) == "IS" or (kw(p1) == "NOT" and p2 and p2["t"] == "word" and kw(p2) == "IS")):
            why = "follows IS or IS NOT, which take only EMPTY or NULL (write IS EMPTY as fixed text)"
        elif top == "list" and p1 and p1["t"] in ("lp", "comma"):
            ok = True
        else:
            why = "isn't where a value goes (after =, !=, <, >, <=, >=, or inside IN (...))"
        if ok:
            end_ok = not n or n["t"] == "rp" or (n["t"] == "comma" and top == "list") or (n["t"] == "word" and kw(n) in ("AND", "OR", "ORDER"))
            if not end_ok:
                ok, why = False, 'is followed by "%s", where the value should end' % (n["v"] or n["t"])
        if ok:
            if tk["v"] not in uses:
                uses.append(tk["v"])
        else:
            errors.append('"query" has ^%s that %s.' % (tk["v"], why))
    return errors, uses


def parse_results(text):
    t = re.sub(r"[" + _JWS + "]+", " ", js_trim("any" if text is None else str(text)).lower())
    if t == "none":
        return {"op": "eq", "n": 0, "text": "none"}, ""
    if t == "any":
        return {"op": "any", "n": None, "text": "any"}, ""
    m = re.match(r"^(exactly|at least|at most) (0|[1-9][0-9]{0,5})$", t)
    if not m:
        return None, '"results" should be none, any, exactly N, at least N or at most N (N a whole number up to 999999).'
    op, n = {"exactly": "eq", "at least": "ge", "at most": "le"}[m.group(1)], int(m.group(2))
    if op == "eq" and n == 0:
        return {"op": "eq", "n": 0, "text": "none"}, ""
    if op == "ge" and n == 0:
        return {"op": "any", "n": None, "text": "any"}, ""
    return {"op": op, "n": n, "text": "%s %d" % (m.group(1), n)}, ""


def search_errors(f, context):
    """PF.jsearch.checkFields's errors, without team values (the app's version reader doesn't pass them either)."""
    f = f if isinstance(f, dict) else {}
    get = lambda k: js_str(f.get(k)) if f.get(k) is not None else None
    errors, uses = [], []
    has_q = get("query") is not None and js_trim(get("query")) != ""
    has_f = get("filter") is not None and js_trim(get("filter")) != ""
    if has_q and has_f:
        errors.append('give "query:" or "filter:", not both.')
    if not has_q and not has_f:
        errors.append('needs "query:" (JQL) or "filter:" (a saved filter\'s number). It can\'t be filled in during a run.')
    if has_q:
        q = get("query")
        if len(q) > QUERY_MAX:
            errors.append('"query" is %d characters; the most is %d. Save it as a Jira filter and use "filter:".' % (len(q), QUERY_MAX))
        bt = bad_text(q)
        if bt:
            errors.append('"query" has %s.' % bt)
        pe, uses = jql_placeholders(q, context)
        errors.extend(pe)
    if has_f and not re.match(r"^[1-9][0-9]{0,9}$", js_trim(get("filter"))):
        errors.append('"filter" should be a saved filter\'s number, like 12345.')
    site = js_trim(get("site")) if get("site") is not None else "team:jira-base-url"
    if not re.match(r"^team:[a-z0-9][a-z0-9-]{0,39}$", site):
        errors.append('"site" should be team:<name>, a team value holding the Jira address (Folder settings > Team values).')
    loop = [n for n in js_list(get("sets") or "") if n in uses]
    if loop:
        errors.append("sets %s, which its own query uses. A search can't change the detail it searches with; set it in an earlier step." % ", ".join("^" + n for n in loop))
    rule, why = parse_results(get("results"))
    if rule is None:
        errors.append(why)
    req = [x for x in re.split(jsre(r"[,\s]+"), (get("require") or "").lower(), flags=re.A) if x]
    if rule is not None and "keys" in req and rule["n"] == 0 and rule["op"] in ("eq", "le"):
        errors.append("requires keys, but results: %s passes only with no results, and no results have no issue keys. Take keys out of require: (require: all already leaves them out when there are none)." % rule["text"])
    if get("what") is not None and js_len(get("what")) > WHAT_MAX:
        errors.append('"what" can be at most %d characters.' % WHAT_MAX)
    return errors


# 2.16: run details that must match a pattern (Appendix A), the same grammar and linear matcher as PF.values, in code points.
PAT_MAX, ATOMS_MAX, REP_MAX, DETAIL_MAX = 200, 40, 100, 120
PAT_ESC = "\\.-()[]{}+*?^$/|,:"
PAT_HINT = "inside pattern(...), write ( ) and , as \\( \\) \\, everywhere, even inside [...]."
_CONTROL = re.compile("[\u0000-\u001f\u007f-\u009f\u2028\u2029]")
_BIDI = re.compile("[\u200e\u200f\u202a-\u202e\u2066-\u2069]")
_LONE = re.compile("[\ud800-\udfff]")


def bad_text(v):
    """PF.values.badText: the one forbidden set (controls, U+2028/9, direction characters, lone surrogates)."""
    v = str(v)
    if _CONTROL.search(v):
        return "a line break or control character"
    if _BIDI.search(v):
        return "a direction character"
    if _LONE.search(v):
        return "broken Unicode (a lone surrogate)"
    return ""


def context_entries(line):
    """PF.map.contextEntries: commas split entries, except inside pattern(...), where escapes are skipped."""
    s, out, buf, in_pat, i = str(line or ""), [], "", False, 0
    while i < len(s):
        c = s[i]
        if not in_pat and re.search(jsre(r":\s*pattern\($"), buf + c, re.A):
            in_pat, buf = True, buf + c
        elif in_pat and c == "\\":
            buf += c + (s[i + 1] if i + 1 < len(s) else "")
            i += 1
        elif in_pat and c == ")":
            in_pat, buf = False, buf + c
        elif not in_pat and c == ",":
            if js_trim(buf):
                out.append(js_trim(buf))
            buf = ""
        else:
            buf += c
        i += 1
    if js_trim(buf):
        out.append(js_trim(buf))
    return out


def compile_pattern(src):
    if not isinstance(src, str) or not src or len(src) > PAT_MAX:
        return {"ok": False, "why": "a pattern is 1 to %d characters." % PAT_MAX}
    if bad_text(src):
        return {"ok": False, "why": "the pattern has %s." % bad_text(src)}
    s = list(src)
    if s and s[0] == "^":
        s = s[1:]
    if s and s[-1] == "$":
        n, j = 0, len(s) - 2
        while j >= 0 and s[j] == "\\":
            n, j = n + 1, j - 1
        if n % 2 == 0:
            s = s[:-1]
    atoms, i = [], 0

    def endpoint(j):
        c = s[j]
        if c != "\\":
            return {"v": c, "j": j + 1}
        n = s[j + 1] if j + 1 < len(s) else None
        if n == "d":
            return {"v": "\\d", "j": j + 2}
        if n is not None and n in PAT_ESC:
            return {"v": n, "j": j + 2}
        return {"why": "\"\\%s\" isn't an escape the pattern knows (\\d, or \\ before one of %s)." % (n or "", PAT_ESC)}
    while i < len(s):
        c = s[i]
        if c == "\\":
            e = endpoint(i)
            if "why" in e:
                return {"ok": False, "why": e["why"]}
            st = {"ranges": [(48, 57)], "chars": []} if e["v"] == "\\d" else {"ranges": [], "chars": [ord(e["v"])]}
            i = e["j"]
        elif c == "[":
            j, chars, ranges = i + 1, [], []
            if j < len(s) and s[j] == "^":
                return {"ok": False, "why": "a negated class [^...] isn't supported; list what is allowed."}
            while j < len(s) and s[j] != "]":
                if s[j] in "(),":
                    return {"ok": False, "why": "\"%s\" inside [...] needs a \\ before it: %s" % (s[j], PAT_HINT)}
                a = endpoint(j)
                if "why" in a:
                    return {"ok": False, "why": a["why"]}
                j = a["j"]
                if a["v"] == "\\d":
                    ranges.append((48, 57))
                    continue
                if j < len(s) and s[j] == "-" and j + 1 < len(s) and s[j + 1] != "]":
                    if s[j + 1] in "(),":
                        return {"ok": False, "why": "\"%s\" inside [...] needs a \\ before it: %s" % (s[j + 1], PAT_HINT)}
                    b = endpoint(j + 1)
                    if "why" in b or b["v"] == "\\d":
                        return {"ok": False, "why": "a range ends in \\d or a bad escape."}
                    if ord(b["v"]) < ord(a["v"]):
                        return {"ok": False, "why": "the range %s-%s is backwards." % (a["v"], b["v"])}
                    ranges.append((ord(a["v"]), ord(b["v"])))
                    j = b["j"]
                else:
                    chars.append(ord(a["v"]))
            if j >= len(s):
                return {"ok": False, "why": "a [ is never closed."}
            if not ranges and not chars:
                return {"ok": False, "why": "an empty class [] matches nothing; list what is allowed."}
            st, i = {"ranges": ranges, "chars": chars}, j + 1
        elif c in "()|":
            return {"ok": False, "why": "\"%s\" (groups and alternatives) isn't supported; write one sequence. For the character itself, %s" % (c, PAT_HINT)}
        elif c == ",":
            return {"ok": False, "why": "\",\" needs a \\ before it: " + PAT_HINT}
        elif c == ".":
            return {"ok": False, "why": "\".\" (any character) isn't supported; say which characters are allowed, like [a-z0-9]."}
        elif c in "?*+{":
            return {"ok": False, "why": "\"%s\" has nothing before it to repeat." % c}
        elif c in "]}^$":
            return {"ok": False, "why": "\"%s\" needs a \\ before it." % c}
        else:
            st, i = {"ranges": [], "chars": [ord(c)]}, i + 1
        lo, hi, q = 1, 1, s[i] if i < len(s) else None
        if q == "?":
            lo, i = 0, i + 1
        elif q == "*":
            lo, hi, i = 0, None, i + 1
        elif q == "+":
            hi, i = None, i + 1
        elif q == "{":
            m = re.match(r"\{(\d{1,3})(,(\d{0,3}))?\}", "".join(s[i:i + 9]), re.A)
            if not m:
                return {"ok": False, "why": "a repeat is {n}, {n,} or {n,m}."}
            lo = int(m.group(1))
            hi = (None if m.group(3) == "" else int(m.group(3))) if m.group(2) else lo
            if lo > REP_MAX or (hi is not None and (hi > REP_MAX or hi < lo)):
                return {"ok": False, "why": "a repeat goes up to %d, with n no more than m." % REP_MAX}
            i += len(m.group(0))
        if i < len(s) and s[i] in "?*+{":
            return {"ok": False, "why": "two repeats in a row aren't supported."}
        atoms.append({"set": st, "min": lo, "max": hi})
        if len(atoms) > ATOMS_MAX:
            return {"ok": False, "why": "a pattern has at most %d parts." % ATOMS_MAX}
    return {"ok": True, "atoms": atoms}


def match_pattern(p, value):
    """PF.values.matchPattern: (ok, steps), a simulation linear in the value's length."""
    if not p.get("ok") or bad_text(value) or len(value) > DETAIL_MAX:
        return False, 0
    A, steps = p["atoms"], 0

    def inset(st, cp):
        return cp in st["chars"] or any(a <= cp <= b for a, b in st["ranges"])

    def close(lst):
        seen, out, stack = set(), [], list(lst)
        while stack:
            x = stack.pop()
            if x in seen:
                continue
            seen.add(x)
            out.append(x)
            if x[0] < len(A) and x[1] >= A[x[0]]["min"]:
                stack.append((x[0] + 1, 0))
        return out
    cur = close([(0, 0)])
    for ch in value:
        cp, nxt, had = ord(ch), [], set()
        for a, n in cur:
            steps += 1
            if a >= len(A):
                continue
            at = A[a]
            if (at["max"] is None or n < at["max"]) and inset(at["set"], cp):
                m2 = min(n + 1, at["min"]) if at["max"] is None else n + 1
                if (a, m2) not in had:
                    had.add((a, m2))
                    nxt.append((a, m2))
        cur = close(nxt)
        if not cur:
            return False, steps
    return any(x[0] == len(A) for x in cur), steps


# 2.16: run details in link fields (Appendix B). Python classifies the text as written: step 0 has already refused every
# character the URL parser strips or trims. An xn-- host can't be verified here, so it's "unverified", never ok.
LINK_FORBIDDEN = re.compile("[\u0000-\u0020\u007f-\u009f\u00a0\u00ad\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff\ud800-\udfff]")
_LABEL = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\Z")
_QUERY_NAME = re.compile(r"^(jql|jqlquery|cql|query|q|filter|search)\Z", re.I | re.A)


def authority_problem(auth):
    """The one authority grammar (PF.urls.authorityProblem), plus ipaddress for a bracketed IPv6 literal."""
    if not auth:
        return "has no host."
    if "@" in auth:
        return "has a user name or password before the host. Remove it."
    host, port = auth, None
    if auth[0] == "[":
        e = auth.find("]")
        if e < 0:
            return "has an IPv6 address with no closing \"]\"."
        host, rest = auth[:e + 1], auth[e + 1:]
        if rest:
            if rest[0] != ":":
                return "has something after the IPv6 address other than a port."
            port = rest[1:]
        if not re.match(r"^\[[0-9A-Fa-f:.]+\]\Z", host):
            return "has an IPv6 address with characters it can't hold."
        import ipaddress
        try:
            ipaddress.IPv6Address(host[1:-1])
        except ValueError:
            return "has an IPv6 address with characters it can't hold."
    else:
        c = auth.rfind(":")
        if c >= 0:
            host, port = auth[:c], auth[c + 1:]
        h = host[:-1] if host.endswith(".") else host
        labels = h.split(".")
        if not h or len(h) > 253 or any(not _LABEL.match(l) for l in labels):
            return "has a host that isn't letters, digits, dots and inner hyphens (write an international name in its xn-- form)."
        last = labels[-1]
        if re.match(r"^\d+\Z", last, re.A) or re.match(r"^0x", last, re.I | re.A):
            if not (len(labels) == 4 and all(re.match(r"^(0|[1-9]\d{0,2})\Z", l, re.A) and int(l) <= 255 for l in labels)):
                return "has a host that looks like an IPv4 address but isn't a plain one (like 10.0.0.1)."
    if port is not None and not (re.match(r"^\d{1,5}\Z", port, re.A) and 1 <= int(port) <= 65535):
        return "has a port that isn't a number from 1 to 65535."
    return ""


def classify_link(template, context):
    """PF.urls.classify on the text as written: static, whole, ok, hint, unverified, or a refusal (forbidden, address,
    malformed, name), with why or hint."""
    t = str(template or "")
    if LINK_FORBIDDEN.search(t):
        return {"code": "forbidden"}
    names = [n for n in re.findall(r"\^([A-Za-z0-9_-]+)", t) if n in context]
    if not names:
        return {"code": "static"}
    if re.match(r"^\^([A-Za-z0-9_-]+)\Z", t):
        return {"code": "whole"}
    mm = re.match(r"^(mailto:[^?#]*)(\?[^#]*)?\Z", t, re.I | re.A)
    hm = re.match(r"^(https?://[^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?\Z", t, re.I | re.S | re.A)
    if not mm and not hm:
        return {"code": "malformed"}
    head = mm.group(1) if mm else hm.group(1)
    if any(n in context for n in re.findall(r"\^([A-Za-z0-9_-]+)", head)):
        return {"code": "address"}
    auth = re.sub(r"^https?://", "", hm.group(1), flags=re.I | re.A) if hm else ""
    if hm:
        ap = authority_problem(auth)
        if ap:
            return {"code": "malformed", "why": ap}
    q = (mm.group(2) if mm else hm.group(3)) or ""
    slot = lambda x: any(n in context for n in re.findall(r"\^([A-Za-z0-9_-]+)", x))
    hint = ""
    for part in [x for x in re.split(r"[&;]", q[1:] if q.startswith("?") else q) if x]:
        if not slot(part):
            continue
        at = part.find("=")
        if at < 0 or slot(part[:at]):
            return {"code": "name"}
        if not hint and _QUERY_NAME.match(part[:at]):
            hint = part[:at]
    if hm and any(l.lower().startswith("xn--") for l in auth.split(":")[0].split(".")):
        return {"code": "unverified", "hint": hint}
    return {"code": "hint" if hint else "ok", "hint": hint}


TYPE_KEYS = {"id", "label", "icon", "hint", "fields", "record", "version", "custom", "group", "tags"}
FIELD_KEYS = {"label", "kind", "required", "requiredWhen", "requiredUnless", "options"}
RECORD_KEYS = {"name", "label", "kind", "long", "optionsFrom", "options", "when", "min", "max", "unit", "system", "notAt"}
KNOWN_KINDS = {"text", "url", "code", "message", "list", "choice", "duration", "deadline", "require", "time", "sets", "jql", "jira-filter", "results", "team-ref"}
SEARCH_KINDS = {"jql", "jira-filter", "results", "team-ref"}
RECORD_KINDS = {"text", "url", "choice", "number", "yes-no", "date"}


def inherited(n):
    """A name every JavaScript object already has, or one that isn't text: the app's own reads would see what's inherited."""
    return n in JS_PROTO if isinstance(n, str) else n is not None


def not_at_ok(r):
    """The app's notAtOk: absent, or a non-empty object of text values under names no JavaScript object already has."""
    if "notAt" not in r:
        return True
    n = r["notAt"]
    return isinstance(n, dict) and len(n) > 0 and all(not inherited(k) and isinstance(v, str) for k, v in n.items())


def cond_ok(c):
    return not isinstance(c, dict) or not any(inherited(k) for k in c)


def understood(d):
    """The app's PF.types.understood: a frozen step type uses only the type version, properties and kinds this copy knows."""
    if not isinstance(d, dict) or not set(d) <= TYPE_KEYS:
        return False
    v = d.get("version")
    # Version 3 (2.0): typed evidence, whose kinds and keys are read only there. Version 4 (2.16): the Jira search's kinds and keys.
    if v is not None and (isinstance(v, bool) or not isinstance(v, (int, float)) or (v > TYPES_VERSION and v not in (3, 4, 5))):
        return False
    four = isinstance(v, (int, float)) and not isinstance(v, bool) and v == 4
    fields = d.get("fields")
    if fields is not None and (not isinstance(fields, dict) or not all(
            not inherited(n) and isinstance(f, dict) and set(f) <= FIELD_KEYS and isinstance(f.get("kind"), str) and f.get("kind") in KNOWN_KINDS
            and cond_ok(f.get("requiredWhen")) and cond_ok(f.get("requiredUnless")) for n, f in fields.items())):
        return False
    record = d.get("record")
    if record is not None and (not isinstance(record, list) or not all(
            isinstance(r, dict) and set(r) <= RECORD_KEYS and isinstance(r.get("kind"), str) and r.get("kind") in RECORD_KINDS
            and not inherited(r.get("name")) and not inherited(r.get("optionsFrom")) and cond_ok(r.get("when")) and not_at_ok(r)
            and (not any(k in r for k in NUMBER_KEYS) or (r.get("kind") == "number" and number_def_ok(r))) for r in record)):
        return False
    if uses2(record) and not (isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 3):
        return False
    if not four and ((isinstance(fields, dict) and any(isinstance(f, dict) and f.get("kind") in SEARCH_KINDS for f in fields.values()))
                     or (isinstance(record, list) and any(isinstance(r, dict) and ("system" in r or "notAt" in r) for r in record))):
        return False
    if isinstance(record, list) and any(isinstance(r, dict) and "system" in r and r.get("system") is not True for r in record):
        return False
    return True


def unrunnable(md, types):
    """Why this copy of Flightdeck can't run a published checklist, or "" if it can. Same order and words as the app."""
    parsed = parse_map(md)
    if parsed["errors"]:
        e = parsed["errors"][0]
        return "%s Line %d: %s" % (NEWER, e["line"], e["msg"])
    if parsed["questions"]:
        return "It has a \"Questions\" section, so steps after it would be skipped. Publish it again without one."
    taken = parsed["roles"] + parsed["context"]
    for p in parsed["phases"]:
        taken += [p["id"]] + ([p["gate"]["id"]] if p["gate"] else [])
    taken = [n for n in taken + [s["id"] for s in parsed["steps"]] if n in JS_PROTO]
    if taken:
        return "It uses the name \"%s\" for a step, phase, gate, role or run detail, and Flightdeck keeps that name for itself. Publish the checklist again with another one." % taken[0]
    for s in parsed["steps"]:
        label = step_name(s)
        if not s["type"]:
            return label + " has no step type, so it can't be run. Publish the checklist again."
        d = types.get(s["type"])
        frozen = isinstance(d, (dict, list))
        if not frozen:
            d = dict(BUILTIN[s["type"]], id=s["type"]) if s["type"] in BUILTIN else None
        if d is None:
            return label + " uses the step type {%s}, which this copy of Flightdeck doesn't have and this version doesn't include. Update Flightdeck, or publish the checklist again." % s["type"]
        # Built-in types are this copy's own; only a type frozen into the version can hold something it doesn't know.
        if frozen and not understood(d):
            return "%s %s has a step type this copy can't read." % (NEWER, label)
        try:
            bad = field_errors(d, s["fields"], parsed["context"])
        except ValueError:
            return "%s %s has a step type this copy can't read." % (NEWER, label)
        if bad:
            return "%s %s %s" % (NEWER, label, bad[0])
    return ""


def read_bytes(path):
    try:
        with open(path, "rb") as f:
            return f.read()
    except OSError:
        return b""


# A file name in proposals/ that says which plan it's for by its shape alone (PF.plans.namesPlan): a plan's ID (plan-...) or a
# request's (req-<tool>-<24 hex>), then its extension, .status-..., or a copy's " (1)" or "-COMPUTER".
PLAN_NAMED = re.compile(r"^(plan-[a-z0-9-]{1,100}|req-[a-z0-9][a-z0-9-]{0,29}-[0-9a-f]{24})(\.| \(|-[A-Z])")


def read_text(path):
    try:
        with open(path, "rb") as f:
            return f.read().decode("utf-8-sig")
    except (OSError, UnicodeDecodeError):
        return None


def read_app_text(path):
    """A file's text as the app reads it (TextDecoder: UTF-8, each invalid sequence one U+FFFD, a leading byte-order mark
    dropped), or None when it can't be read."""
    try:
        with open(path, "rb") as f:
            raw = f.read()
    except OSError:
        return None
    text = raw.decode("utf-8", "replace")
    return text[1:] if raw.startswith(b"\xef\xbb\xbf") else text


# The format envelope (Flightdeck's PF.envelope, docs/design.md section 28), for the families this checker reads. A file in a
# newer major, or with a must-understand feature this copy doesn't know, is refused and named with the version it needs.
# test/checker.test.js fails if this disagrees with src/core/envelope.js.
FAMILIES = {
    "preflight-publication": {"majors": {1: [], 2: ["phase-notes", "phase-shots", "gate-shots", "pinned-children", "pinned-skills", "typed-details", "typed-evidence", "conditions", "passed-details", "team-values", "jira-search", "detail-patterns", "module-results", "loops", "staged"]}, "future": {2: "2.0"}, "unmarked": False},
    "flightdeck-step-type": {"majors": {1: [], 2: ["typed-evidence"]}, "future": {2: "2.0"}, "unmarked": True},
    "flightdeck-plan": {"majors": {1: [], 2: [], 3: ["loops"], 4: ["living-runs", "loops"]}, "future": {}, "unmarked": False, "kinds": ["plan"]},
    "flightdeck-plan-status": {"majors": {1: [], 2: [], 3: ["loops"], 4: ["living-runs"]}, "future": {}, "unmarked": False, "kinds": ["status"]},
    "flightdeck-skill": {"majors": {1: [], 2: []}, "future": {2: "2.0"}, "unmarked": True},
    "flightdeck-team-values": {"majors": {1: []}, "future": {1: "2.9"}, "unmarked": False},
    # A decision on corrections: its major in "dv" when it has one, else 0 (PF.envelope's legacy field and legacyMajor).
    "flightdeck-correction-decision": {"majors": {0: [], 1: [], 2: []}, "future": {}, "unmarked": False, "kinds": ["correction-decision"], "field": "dv", "legacy_major": 0},
}
# Every family's name, so a file of another known family is malformed here, never "newer".
FAMILY_NAMES = ["flightdeck-checklist", "preflight-publication", "preflight-run", "flightdeck-run-archive", "flightdeck-step-type", "flightdeck-types", "flightdeck-plan",
                "flightdeck-plan-status", "flightdeck-validation", "flightdeck-followup-decision", "flightdeck-correction-decision", "flightdeck-fix-decision", "flightdeck-proposal",
                "flightdeck-presence", "flightdeck-connection", "flightdeck-people", "flightdeck-team-values", "flightdeck-skill", "flightdeck-editor-history", "flightdeck-installed", "flightdeck-stage-decision",
                "flightdeck-extension", "flightdeck-report", "flightdeck-report-decision"]
FROZEN = ["typed-details", "typed-evidence", "phase-notes", "phase-shots", "gate-shots", "pinned-children", "pinned-skills", "staged", "test-run", "extensions", "conditions", "passed-details", "team-values",
          "jira-search", "detail-patterns", "module-results", "loops", "living-runs"]
# The first release that reads a feature, where it isn't 2.0 (PF.envelope.SINCE).
SINCE = {"conditions": "2.1", "staged": "2.1", "test-run": "2.1", "passed-details": "2.8", "team-values": "2.9", "jira-search": "2.16", "detail-patterns": "2.16", "module-results": "3.0", "loops": "3.0", "living-runs": "4.0"}


def _minimum(features):
    """PF.envelope.minimum: the release that first reads every listed feature, or ""."""
    vs = [SINCE.get(f, "2.0") for f in (features or []) if f in FROZEN]
    return max(vs, key=lambda v: [int(x) for x in v.split(".")]) if vs else ""


def _semver(v):
    m = re.match(r"^(\d{1,4})\.(\d{1,4})\.(\d{1,4})\Z", v, re.A) if isinstance(v, str) else None
    return [int(x) for x in m.groups()] if m else None


def _needs(fam, major, features, o):
    a = _semver(o.get("app") if isinstance(o, dict) else None)
    least = _minimum(features)
    if a and a[0] >= 2:
        return least if least and [int(x) for x in least.split(".")] > [a[0], a[1]] else "%d.%d" % (a[0], a[1])
    if fam and major is not None and major in fam["future"]:
        return fam["future"][major]
    return least


def _txt(v):
    """PF.envelope.txt, cut to 60 UTF-16 units as slice(0, 60) cuts it: a string as is, anything else as JSON."""
    return js_slice(v if isinstance(v, str) else js_json(v), 60)


def judge(family, o):
    """{"ok": True, "major": n} or {"ok": False, "kind": "newer" | "malformed", "needs": "2.0" | "", "why"} (a malformed one's
    reason in the app's words)."""
    def bad(why):
        return {"ok": False, "kind": "malformed", "needs": "", "why": why}
    fam = FAMILIES.get(family)
    if fam is None:
        return bad("isn't a kind of file Flightdeck knows (" + _txt(family) + ")")
    if not isinstance(o, dict):
        return bad("isn't a JSON object")
    major = None
    if o.get("format") is not None:
        m = re.match(r"^([a-z][a-z0-9-]{1,59})/([1-9]\d{0,3})\Z", o["format"], re.A) if isinstance(o["format"], str) else None
        if not m:
            return bad("has a format this copy can't read (\"" + _txt(o["format"]) + "\")")
        if m.group(1) != family:
            if m.group(1) in FAMILY_NAMES:
                return bad("is a " + m.group(1) + " file, not a " + family + " file")
            return {"ok": False, "kind": "newer", "needs": _needs(None, None, None, o)}
        major = int(m.group(2))
    elif fam.get("kinds"):
        if o.get("kind") not in fam["kinds"]:
            return bad("isn't a " + family + " file")
        major = 1
        fld = fam.get("field")
        if fld and o.get(fld) is not None:
            v = o[fld]
            if not _num(v) or not math.isfinite(v) or v < 0 or math.floor(v) != v or v > 9999:
                return bad("has a \"" + fld + "\" that isn't a version number")
            major = int(v)
        elif fld:
            major = fam["legacy_major"]
    elif fam["unmarked"]:
        major = 1
    else:
        return bad("has no format")
    features = []
    if o.get("features") is not None:
        f = o["features"]
        if not isinstance(f, list) or len(f) > 32 or not all(isinstance(x, str) and re.match(r"^[a-z][a-z0-9-]{1,39}\Z", x, re.A) for x in f):
            return bad("has a \"features\" list this copy can't read")
        features = list(f)
    if major not in fam["majors"]:
        return {"ok": False, "kind": "newer", "needs": _needs(fam, major, features, o)}
    unknown = [x for x in features if x not in fam["majors"][major]]
    if unknown:
        return {"ok": False, "kind": "newer", "needs": _needs(fam, None, unknown, o)}
    return {"ok": True, "major": major}


PLAN2, STATUS2 = "flightdeck-plan/2", "flightdeck-plan-status/2"


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _text_or(v):
    return v is None or isinstance(v, str)


def pin_why(p, hashes):
    """What's wrong with an exact version folder (a plan/2's pin, or a switch's to), or "" (PF.plans pinWhy)."""
    keys = ("folder", "version", "mapHash", "typesHash") if hashes else ("folder", "version")
    if not isinstance(p, dict) or any(k not in keys for k in p):
        return "names a version that isn't a version folder"
    m = re.fullmatch(r"v([0-9]+)-[a-z0-9]+", p["folder"]) if isinstance(p.get("folder"), str) else None
    if not m or not _num(p.get("version")) or float(m.group(1)) != p["version"]:
        return "names a version that isn't a version folder"
    if hashes and not all(isinstance(p.get(k), str) and re.fullmatch(r"[0-9a-f]{8}", p[k]) for k in ("mapHash", "typesHash")):
        return "names a version without its fingerprints"
    return ""


def plan_why(p):
    """What's wrong with a plan in today's format, or "" (PF.plans.planWhy). The app refuses a plan/2 that isn't in it."""
    if not isinstance(p.get("id"), str) or not isinstance(p.get("process"), str):
        return "is a plan without a text id and process"
    if p.get("format") == PLAN2:
        if p.get("version") is not None or p.get("kind") is not None:
            return "is a plan that names a version two ways"
        pw = pin_why(p.get("pin"), True)
        if pw:
            return "is a plan that " + pw
    bad = next((k for k in ("title", "when", "by", "created", "note") if not _text_or(p.get(k))), None)
    if bad:
        return "is a plan whose " + bad + " isn't text"
    v = p.get("version")
    # As JavaScript reads it: 1e400 is Infinity, a whole number there.
    if not (v is None or (isinstance(v, str) and re.fullmatch(r"[1-9][0-9]{0,5}", v)) or (_num(v) and v >= 1 and (v == float("inf") or v == int(v)))):
        return "is a plan whose version isn't a version number"

    def plain(o, ok):
        return o is None or (isinstance(o, dict) and all(ok(x) for x in o.values()))
    if not plain(p.get("details"), lambda x: isinstance(x, str) or (_num(x) and math.isfinite(x))):
        return "is a plan whose details aren't text"
    if not plain(p.get("roles"), lambda x: isinstance(x, str)):
        return "is a plan whose roles aren't people IDs"
    return ""


def status_why(x):
    """What's wrong with a plan decision (PF.plans.statusWhy), or "": the app refuses such a decision, so it decides nothing."""
    if not isinstance(x.get("proposal"), str):
        return "is a plan decision without a plan"
    two = x.get("format") == STATUS2
    if x.get("status") not in ("accepted", "declined") and not (two and x.get("status") == "retargeted"):
        return "is a plan decision that isn't accepted or declined"
    if two and x.get("kind") is not None:
        return "is a plan decision that names its format two ways"
    if x.get("status") == "retargeted":
        tw = pin_why(x.get("to"), False)
        if tw:
            return "is a plan decision that " + tw
    elif x.get("to") is not None:
        return "is a plan decision that names a version without switching to it"
    bad = next((k for k in ("proposalHash", "run", "by", "at") if not _text_or(x.get(k))), None)
    return "is a plan decision whose " + bad + " isn't text" if bad else ""


def held_why(pid, torn, refused):
    """The app's words for a plan held by a decision it can't read (PF.views.planHeldWhy), or "". Matched by file name, as the
    app matches them: <plan id>.status-…, whatever a refused file says it is (a refused plan file isn't named so and holds
    nothing); a newer Flightdeck's file is named first, then one not in its format."""
    mine = lambda n: n.startswith(pid + ".status-")
    h = [(n, k, needs) for n, k, needs in refused if mine(n)]
    x = next((u for u in h if u[1] == "newer"), None) or next((u for u in h if u[1] == "malformed"), None) or next(((n, "unreadable", "") for n in torn if mine(n)), None)
    if not x:
        return ""
    path, held = "proposals/" + x[0], " Until then this plan can't be started, declined or switched here."
    if x[1] == "newer":
        return "A decision on this plan (" + path + ") was made with a newer Flightdeck, so it isn't known here whether it was started. " + ("Needs Flightdeck " + x[2] + "." if x[2] else "Needs a newer Flightdeck.") + " Update Flightdeck to see it." + held
    if x[1] == "malformed":
        return "A decision on this plan (" + path + ") isn't one this copy can read, so it isn't known whether it was started. Fix or delete that file." + held
    return "A decision on this plan (" + path + ") can't be read, so it isn't known whether someone already started it. It may still be arriving; if it stays this way, restore it from a backup or delete it." + held


# ---------- Living runs (4.0): to-do records in proposals/, read as the app reads them (PF.todos.cleanFile) ----------
# Any record in a to-do format (flightdeck-plan/4, flightdeck-plan-status/4), or any record naming the living-runs feature,
# goes to this reader. One it refuses is named in "refused", exactly as the app refuses it: test/checker-todos.test.js runs
# the same records through both and fails when they disagree.
TODO_FORMAT, TODO_STATUS, TODO_FEATURE = "flightdeck-plan/4", "flightdeck-plan-status/4", "living-runs"
TODO_LIMITS = {"text": 200, "reason": 300, "link": 2048, "bytes": 262144, "seen": 50, "targets": 50, "grantAdds": 500, "items": 500}
TODO_OPS, TODO_DOPS = ["add", "done", "wont", "move", "reopen"], ["accept", "decline"]
# Spreads (4.0 slice 3, PF.todos): a standing requirement on a loop, asked, decided and applied like a to-do.
TODO_SOPS = ["spread-add", "spread-include", "spread-bind", "spread-stop"]
TODO_ALL_OPS = TODO_OPS + TODO_SOPS
T_SFIELDS = ["spread", "loopStep", "child", "scope", "item", "dest", "owed", "cut"]
T_SP = re.compile(r"^sp-[0-9a-f]{24}\Z")
TODO_PKINDS, TODO_SKINDS = ["proposal", "compound", "grant", "revoke"], ["decision", "application"]
T_PROC = re.compile(r"^[a-z0-9][a-z0-9-]{0,59}\Z")
T_RUN = re.compile(r"^[a-z0-9-]{1,40}\Z", re.I | re.A)
T_STEP = re.compile(r"^[a-z0-9][a-z0-9-]{0,59}\Z", re.I | re.A)
T_PERSON = re.compile(r"^[A-Za-z0-9_.-]{1,80}\Z")
T_TOOL = re.compile(r"^[a-z0-9][a-z0-9-]{0,29}\Z")
T_VERSION = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}\Z")
T_KEY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}\Z")
T_REQ = re.compile(r"^req-[a-z0-9][a-z0-9-]{0,29}-[0-9a-f]{24}\Z")
T_TD = re.compile(r"^td-[0-9a-f]{24}\Z")
T_FP = re.compile(r"^[0-9a-f]{16}\Z")
T_DNAME = re.compile(r"^(req-[a-z0-9][a-z0-9-]{0,29}-[0-9a-f]{24})\.status-([a-z0-9][a-z0-9-]{0,39})-([0-9a-f]{8})\.json\Z")
T_DCOPY = re.compile(r"^(req-[a-z0-9][a-z0-9-]{0,29}-[0-9a-f]{24})\.status-([a-z0-9][a-z0-9-]{0,39})-([0-9a-f]{8})( \([0-9]{1,3}\)|-[A-Za-z0-9-]{1,63})?\.json\Z")
T_UID = re.compile(r"^[a-z][a-z0-9.-]{0,19}:(key:)?[A-Za-z0-9_-]{1,40}\Z")
T_TICKET = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,19}-[1-9][0-9]{0,8}\Z")
T_ISO = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,3})?)?(?:Z|[+-][0-9]{2}:[0-9]{2})\Z")
T_CONTROL = re.compile("[\u0000-\u001f\u007f  ]")
T_RUNKEY = re.compile(r"^[a-z0-9][a-z0-9-]{0,59}/[a-z0-9-]{1,40}\Z", re.I | re.A)
T_COMMON = ["format", "features", "app", "kind", "id", "run", "seen", "producer", "key", "by", "at"]
T_BODY = ["op", "todo", "target", "placement", "text", "owner", "reason", "origin", "to", "requester", "spread", "loopStep", "child", "scope", "item", "dest", "owed", "cut", "fulfills", "support", "checklist", "evidence"]
# Facts (4.0 slice 4, PF.facts): what a tool observed about a loop item, one record per item, source and domain.
F_DOMAINS = {"prs": ("state", ["open", "draft", "merged", "closed"], 100), "commits": (None, None, 100),
             "status": ("category", ["todo", "doing", "done"], 1), "blockers": ("state", ["open", "resolved"], 100)}
F_NAMES = ["prs", "commits", "status", "blockers"]
F_LIMITS = {"entries": 100, "errors": 20, "error": 300, "ageMin": 1, "ageMax": 604800, "reported": 1000000000, "text": 200}
F_SRC = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:@-]{0,59}\Z")
F_ENTRY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:#/-]{0,119}\Z")
F_MOMENT = re.compile(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.[0-9]{1,3})?)?(?:Z|[+-]([0-9]{2}):([0-9]{2}))\Z")
F_FIELDS = ["loopStep", "uid", "attempt", "source", "domain", "observedAt", "maxAgeSeconds", "complete", "reported", "fetched", "errors", "entries"]
F_COMMON = ["format", "features", "app", "kind", "id", "run", "seen", "producer", "key", "at"]
T_EFIELDS = {"add": ["op", "todo", "text", "target", "placement", "owner", "reason", "origin", "fulfills", "checklist"], "done": ["op", "todo", "reason", "support", "evidence"],
             "spread-add": ["op", "spread", "loopStep", "text", "child", "scope", "owner", "reason"], "spread-include": ["op", "spread", "item", "reason"],
             "spread-bind": ["op", "spread", "item", "dest", "reason"], "spread-stop": ["op", "spread", "reason", "owed", "cut"],
             "reopen": ["op", "todo", "reason"], "wont": ["op", "todo", "reason"], "move": ["op", "todo", "to", "reason"]}


class _TodoBad(Exception):
    pass


def _tstr(v):
    return isinstance(v, str)


def _tnum(v):
    """A JSON number a double holds: never infinite (1e999 reads as infinity) or NaN, so int() after it never raises."""
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _twhole(v, lo, hi):
    """A whole number from lo to hi, as JavaScript's typeof, % 1 and range checks read it."""
    return _tnum(v) and float(v).is_integer() and lo <= v <= hi


def _tsha(v):
    import hashlib
    def canon(x):
        if isinstance(x, list):
            return [canon(y) for y in x]
        if isinstance(x, dict):
            return {k: canon(x[k]) for k in sorted(x, key=lambda s: s.encode("utf-16-be", "surrogatepass"))}
        return x
    def ser(x):
        # JSON.stringify of canon(): keys as canon ordered them (no index-key reordering: canon builds a map with no
        # prototype whose keys come back in insertion order, apart from array-index keys, which JS puts first).
        if isinstance(x, dict):
            return "{" + ",".join(js_string(k) + ":" + ser(x[k]) for k in js_keys(x)) + "}"
        if isinstance(x, list):
            return "[" + ",".join(ser(y) for y in x) + "]"
        return js_json(x)
    return hashlib.sha256(ser(canon(v)).encode("utf-8")).hexdigest()[:16]


def todo_http_link(v):
    """PF.loop.httpLink: its pattern, then what new URL() does with the ASCII host it lets through (_url_host_ok). A host
    with an xn-- label gives SCOPE_IDN, as a scope record's link does (3.0.1): this check doesn't judge it."""
    if not _tstr(v) or js_len(v) > 2048 or T_CONTROL.search(v) or re.search(r"[\s\ufeff]", v):
        return False
    m = re.match(r"^https?://([A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)(?::([0-9]{1,5}))?(?:[/?#][\x21-\x7e]*)?\Z", v)
    if not m or re.search(r"[<>\"'`\\]", v):
        return False
    if m.group(2) is not None and not (1 <= int(m.group(2)) <= 65535):
        return False
    if re.match(r"^[0-9.]+\Z", m.group(1)) and not re.match(r"^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])\Z", m.group(1)):
        return False
    return _url_host_ok(m.group(1))


def _ipv4_number(p):
    """The URL Standard's IPv4 number parser: 0x hex, a leading 0 octal, else decimal; None on failure."""
    if re.match(r"^0[xX]", p):
        t, digits, base = p[2:], r"[0-9A-Fa-f]", 16
    elif len(p) > 1 and p[0] == "0":
        t, digits, base = p[1:], r"[0-7]", 8
    else:
        t, digits, base = p, r"[0-9]", 10
    if t == "":
        return 0
    return int(t, base) if re.fullmatch(digits + "+", t) else None


def _url_host_ok(host):
    """What new URL() does with an ASCII host the pattern let through: one ending in a number (all digits, or one the IPv4
    number parser reads) must be a whole IPv4 address, or the URL is refused, as the app's link check is."""
    parts = host.split(".")
    last = parts[-1]
    if not (last != "" and (re.fullmatch(r"[0-9]+", last) or _ipv4_number(last) is not None)):
        return SCOPE_IDN if any(x[:4].lower() == "xn--" for x in parts) else True
    if len(parts) > 4 or any(x == "" for x in parts):
        return False
    nums = [_ipv4_number(x) for x in parts]
    if any(n is None for n in nums) or any(n > 255 for n in nums[:-1]):
        return False
    return nums[-1] < 256 ** (5 - len(nums))


def _tcopy_mark(m):
    return m is None or m == "" or bool(re.match(r"^ \([0-9]{1,3}\)\Z", m)) or (bool(re.match(r"^-[A-Za-z0-9-]{1,63}\Z", m)) and bool(re.search("[A-Z]", m)))


def todo_status_file(name):
    m = T_DCOPY.match(name) if _tstr(name) and js_len(name) <= 240 else None
    return m.group(1) + ".status-" + m.group(2) + "-" + m.group(3) + ".json" if m and _tcopy_mark(m.group(4)) else ""


def name_keys(name):
    """PF.todos.nameKeys: the ids a proposals/ file may stand for by its name alone: its stem, and the stem without each
    suffix that is a synced copy's mark."""
    st = re.sub(r"\.json\Z", "", str(name or ""), flags=re.I)
    out = [st]
    for i in range(1, len(st)):
        if js_len(st[:i]) >= 240:
            break
        if st[i] in " -" and _tcopy_mark(st[i:]):
            out.append(st[:i])
    return out


OTHER_COPY = "holds another record than the one its name stands for, so which is meant isn't known. Keep one of them"


def json_name(name):
    """The loader's file selection (/\\.json$/i): a name ending .json in any ASCII case."""
    return isinstance(name, str) and re.search(r"\.[jJ][sS][oO][nN]\Z", name) is not None


def todo_request_file(name, rid):
    return _tstr(name) and js_len(name) <= 240 and name.startswith(rid) and json_name(name) and _tcopy_mark(name[len(rid):-5] or None)


def todo_claims(o):
    # A fact by its kind, whatever its envelope says (JC), as PF.todos.claims takes it.
    return isinstance(o, dict) and (o.get("format") in (TODO_FORMAT, TODO_STATUS) or (isinstance(o.get("features"), list) and TODO_FEATURE in o["features"]) or o.get("kind") == "fact")


def _todo_id(tool, key):
    import hashlib
    return "req-" + tool + "-" + hashlib.sha256(js_json(["todo", tool, key]).encode("utf-8")).hexdigest()[:24]


def _thash(v, n):
    import hashlib
    return hashlib.sha256(js_json(v).encode("utf-8")).hexdigest()[:n]


def _spread_id(request):
    return "sp-" + _thash(["sp", request], 24)


def _obligation_id(spread, uid, attempt):
    return "ob-" + _thash(["ob", spread, uid, attempt], 24)


def _spread_child_id(spread, uid, attempt, run):
    return "req-spread-" + _thash(["spread", spread, uid, attempt, run["process"], run["id"]], 24)


def todo_effect_of(p):
    """PF.todos.effectOf: what a checked request asks for, as its application must carry it (shared with check_pack.py)."""
    if p["op"] in TODO_SOPS:
        e = {"op": p["op"], "spread": p.get("spread")}
        if p["op"] == "spread-add":
            e["loopStep"], e["text"], e["child"], e["scope"] = p.get("loopStep"), p.get("text"), p.get("child"), p.get("scope")
            if p.get("owner"):
                e["owner"] = p["owner"]
        if p.get("item"):
            e["item"] = p["item"]
        if p.get("dest"):
            e["dest"] = p["dest"]
        if p["op"] == "spread-stop":
            e["owed"] = p.get("owed")
            e["cut"] = p.get("cut")
        if p.get("reason"):
            e["reason"] = p["reason"]
        return e
    e = {"op": p["op"], "todo": p.get("todo")}
    if p["op"] == "add":
        e["text"] = p.get("text")
        e["target"] = p.get("target")
        e["placement"] = p.get("placement")
        for k in ("owner", "reason", "origin", "fulfills", "checklist"):
            if p.get(k):
                e[k] = p[k]
    if p["op"] == "wont" or (p["op"] in ("reopen", "done", "move") and p.get("reason")):
        e["reason"] = p.get("reason")
    if p["op"] == "move":
        e["to"] = p.get("to")
    if p["op"] == "done" and p.get("support"):
        e["support"] = p["support"]
    if p["op"] == "done" and p.get("evidence"):
        e["evidence"] = p["evidence"]
    return e


def _todo_td(proposal):
    import hashlib
    return "td-" + hashlib.sha256(js_json(["td", proposal]).encode("utf-8")).hexdigest()[:24]


def _fact_id(tool, key):
    return "req-" + tool + "-" + _thash(["fact", tool, key], 24)


def _suggest_hash(todo, inc, source, domain, content):
    def orv(v):
        return v if (v is not None and v is not False and v != "" and not (_tnum(v) and v == 0)) else ""
    src = [source.get("feed"), orv(source.get("site")), orv(source.get("account"))]
    return _thash(["suggest", todo, inc, src, domain, content], 24)


D_PLAN = re.compile(r"^plan-ev-[0-9a-f]{24}\Z")
D_LIMITS = {"accepts": 20, "accept": 60, "answer": 80, "result": 60}


def detour_clean_checklist(v, err):
    """PF.detours.cleanChecklist: an addition's pinned checklist, refused whole, never cut."""
    if not isinstance(v, dict):
        err("checklist")
        return None
    errs = []
    for k in js_keys(v):
        if k not in ("process", "folder", "version", "mapHash", "typesHash", "accepts"):
            errs.append("checklist has " + k + ".")
    if not _tstr(v.get("process")) or not T_PROC.match(v["process"]):
        errs.append("checklist process")
    m = K_FOLDER.match(v["folder"]) if _tstr(v.get("folder")) else None
    if not m:
        errs.append("checklist folder")
    elif not _tnum(v.get("version")) or v["version"] != int(m.group(1)):
        errs.append("checklist version")
    if not _tstr(v.get("mapHash")) or not K_H8.match(v["mapHash"]) or not _tstr(v.get("typesHash")) or not K_H8.match(v["typesHash"]):
        errs.append("checklist fingerprints")
    acc = v.get("accepts")
    if acc is not None:
        if not isinstance(acc, list) or not acc or len(acc) > D_LIMITS["accepts"]:
            errs.append("checklist accepts")
        elif not all(_tstr(a) and js_trim(a) == a and 1 <= js_len(a) <= D_LIMITS["accept"] and not K_CONTROL.search(a) for a in acc):
            errs.append("checklist accepts text")
        elif len(set(acc)) != len(acc):
            errs.append("checklist accepts twice")
    for w in errs:
        err(w)
    if errs:
        return None
    out = {"process": v["process"], "folder": v["folder"], "version": v["version"], "mapHash": v["mapHash"], "typesHash": v["typesHash"]}
    if acc is not None:
        out["accepts"] = list(acc)
    return out


def detour_clean_evidence(v, err):
    """PF.detours.cleanEvidence: a done's evidence plan, run, answer identity and result."""
    if not isinstance(v, dict):
        err("evidence")
        return None
    errs = []
    for k in js_keys(v):
        if k not in ("plan", "run", "answer", "result"):
            errs.append("evidence has " + k + ".")
    if not _tstr(v.get("plan")) or not D_PLAN.match(v["plan"]):
        errs.append("evidence plan")
    r = v.get("run")
    if not isinstance(r, dict) or len(r) != 2 or not _tstr(r.get("process")) or not T_PROC.match(r["process"]) or not _tstr(r.get("id")) or not T_RUN.match(r["id"]):
        errs.append("evidence run")
    a = v.get("answer")
    if not _tstr(a) or not js_trim(a) or js_len(a) > D_LIMITS["answer"] or K_CONTROL.search(a):
        errs.append("evidence answer")
    res = v.get("result")
    if not _tstr(res) or js_len(res) > D_LIMITS["result"] or K_CONTROL.search(res):
        errs.append("evidence result")
    for w in errs:
        err(w)
    if errs:
        return None
    return {"plan": v["plan"], "run": {"process": r["process"], "id": r["id"]}, "answer": a, "result": res}


def _evidence_hash(todo, ev):
    """PF.detours.requestId/requestKey: a done named by its to-do and the run it rests on."""
    return _thash(["evidence-done", todo, ev["plan"], ev["run"]["process"], ev["run"]["id"], ev["answer"], ev["result"]], 24)


def fact_moment_ok(v):
    """PF.facts momentOk: the date-time format with every part in range."""
    m = F_MOMENT.match(v) if _tstr(v) else None
    if not m:
        return False
    rng = [(2, 1, 12), (3, 1, 31), (4, 0, 23), (5, 0, 59), (6, 0, 59), (7, 0, 23), (8, 0, 59)]
    return all(m.group(i) is None or lo <= int(m.group(i)) <= hi for i, lo, hi in rng)


def fact_clean_source(v, err, what):
    if not isinstance(v, dict):
        err(what)
        return None
    n = [0]

    def e(w):
        n[0] += 1
        err(w)
    for k in js_keys(v):
        if k not in ("feed", "site", "account"):
            e(what + " has " + k)
    out = {}
    if not _tstr(v.get("feed")) or not F_SRC.match(v["feed"]):
        e(what + " feed")
    else:
        out["feed"] = v["feed"]
    for k in ("site", "account"):
        if v.get(k) is None:
            continue
        if not _tstr(v[k]) or not F_SRC.match(v[k]):
            e(what + " " + k)
        else:
            out[k] = v[k]
    return None if n[0] else out


def fact_clean_support(v, err):
    """PF.facts.cleanSupport."""
    if not isinstance(v, dict):
        err("support")
        return None
    errs = []
    for k in js_keys(v):
        if k not in ("fact", "content", "incarnation", "source", "domain"):
            errs.append("support has " + k)
    if not _tstr(v.get("fact")) or not T_REQ.match(v["fact"]):
        errs.append("support fact")
    if not _tstr(v.get("content")) or not T_FP.match(v["content"]):
        errs.append("support content")
    inc = v.get("incarnation")
    if not _tstr(inc) or not (T_REQ.match(inc) or T_DNAME.match(inc + ".json")):
        errs.append("support incarnation")
    src = fact_clean_source(v.get("source"), errs.append, "support source")
    if not _tstr(v.get("domain")) or v["domain"] not in F_NAMES:
        errs.append("support domain")
    for w in errs:
        err(w)
    if errs:
        return None
    return {"fact": v["fact"], "content": v["content"], "incarnation": inc, "source": src, "domain": v["domain"]}


def fact_content_of(f):
    """PF.facts.contentOf: what an observation says, apart from when and by whom, from its checked entries."""
    es = sorted(f.get("entries") or [], key=lambda e: str(e.get("id")).encode("utf-16-be", "surrogatepass"))
    return _tsha(["fact", f.get("domain"), bool(f.get("complete")), f.get("reported"), len(f.get("errors") or []) > 0, es])


def fact_why(o, name, unchecked=None, record=None):
    """PF.facts.cleanFile: '' when the app reads this fact, else why it refuses it. record: a list the record it returns is
    appended to when it reads it (its envelope left out, its source and entries without a field written as null, by from
    its producer and its content derived)."""
    if not _tstr(o.get("id")) or not T_REQ.match(o["id"]):
        return "is a fact without a request id"
    if _tstr(name) and not todo_request_file(name, o["id"]):
        return "is a fact whose name isn't its id"
    errors = []
    err = errors.append
    for k in js_keys(o):
        if k not in F_COMMON + F_FIELDS:
            err("It has " + k)
    run = o.get("run")
    if not isinstance(run, dict) or len(run) != 2 or not _tstr(run.get("process")) or not T_PROC.match(run["process"]) or not _tstr(run.get("id")) or not T_RUN.match(run["id"]):
        err("run")
    sn = o.get("seen")
    if not isinstance(sn, list) or len(sn) > 50 or not all(_tstr(x) and T_REQ.match(x) for x in sn):
        err("seen")
    elif len(set(sn)) != len(sn):
        err("seen twice")
    pr = o.get("producer")
    if not isinstance(pr, dict) or len(pr) != 2 or not _tstr(pr.get("name")) or not T_TOOL.match(pr["name"]) or not _tstr(pr.get("version")) or not T_VERSION.match(pr["version"]):
        err("producer")
    elif not _tstr(o.get("key")) or not T_KEY.match(o["key"]):
        err("key")
    elif o["id"] != _fact_id(pr["name"], o["key"]):
        err("Its id isn't the one its tool and key give")
    if not _tstr(o.get("at")) or not T_ISO.match(o["at"]):
        err("at")
    # The observation (PF.facts.cleanObservation).
    n0 = len(errors)
    if not _tstr(o.get("loopStep")) or not T_STEP.match(o["loopStep"]):
        err("loopStep")
    if not _tstr(o.get("uid")) or not T_UID.match(o["uid"]):
        err("uid")
    if not _twhole(o.get("attempt"), 1, 999):
        err("attempt")
    fsrc = fact_clean_source(o.get("source"), err, "source")
    dom = o.get("domain")
    if not _tstr(dom) or dom not in F_NAMES:
        err("domain")
        return "is a fact that isn't in its format: " + errors[0]
    if not fact_moment_ok(o.get("observedAt")):
        err("observedAt")
    if not _twhole(o.get("maxAgeSeconds"), F_LIMITS["ageMin"], F_LIMITS["ageMax"]):
        err("maxAgeSeconds")
    if not isinstance(o.get("complete"), bool):
        err("complete")
    if not ("reported" in o and (o["reported"] is None or _twhole(o["reported"], 0, F_LIMITS["reported"]))):
        err("reported")
    field, values, mx = F_DOMAINS[dom]
    ents = o.get("entries")
    cents = []
    if not isinstance(ents, list) or len(ents) > mx:
        err("entries")
    else:
        have = set()
        for i, e in enumerate(ents):
            what = "entries " + str(i + 1)
            if not isinstance(e, dict):
                err(what)
                break
            k0 = len(errors)
            for k in js_keys(e):
                if k not in ["id", "text", "link"] + ([field] if field else []):
                    err(what + " has " + k)
            if not _tstr(e.get("id")) or not F_ENTRY.match(e["id"]):
                err(what + " id")
            t = e.get("text")
            if not _tstr(t) or not js_trim(t) or js_len(t) > F_LIMITS["text"] or T_CONTROL.search(t):
                err(what + " text")
            if field and (not _tstr(e.get(field)) or e[field] not in values):
                err(what + " " + field)
            if e.get("link") is not None:
                ok = todo_http_link(e["link"])
                if ok == SCOPE_IDN:
                    if unchecked is not None:
                        unchecked.append('"entries" "link"')
                elif not ok:
                    err(what + " link")
            if len(errors) > k0:
                break
            if e["id"] in have:
                err("entries twice")
                break
            have.add(e["id"])
            ce = {"id": e["id"], "text": t}
            if field:
                ce[field] = e[field]
            if e.get("link") is not None:
                ce["link"] = e["link"]
            cents.append(ce)
    fe = o.get("fetched")
    if not _twhole(fe, 0, F_LIMITS["entries"]) or (isinstance(ents, list) and fe != len(ents)):
        err("fetched")
    ers = o.get("errors")
    if not isinstance(ers, list) or len(ers) > F_LIMITS["errors"]:
        err("errors")
    else:
        for x in ers:
            if not _tstr(x) or not js_trim(x) or js_len(x) > F_LIMITS["error"] or T_CONTROL.search(x):
                err("errors entry")
    if len(errors) == n0 and o["complete"] and (o["reported"] != o["fetched"] or ers):
        err("complete is true only when reported equals fetched and there are no errors")
    if errors:
        return "is a fact that isn't in its format: " + errors[0]
    if record is not None:
        r = {"id": o["id"], "kind": "fact", "run": {"process": run["process"], "id": run["id"]}, "seen": list(sn), "by": {"tool": pr["name"], "version": pr["version"]},
             "at": o["at"], "loopStep": o["loopStep"], "uid": o["uid"], "attempt": o["attempt"], "source": fsrc, "domain": dom, "observedAt": o["observedAt"],
             "maxAgeSeconds": o["maxAgeSeconds"], "complete": o["complete"], "reported": o["reported"], "entries": cents, "fetched": fe, "errors": list(ers)}
        r["content"] = fact_content_of(r)
        record.append(r)
    return ""


# Keeps (4.0 slice 5, PF.learn): a to-do or a spread kept for next time, a correction request on its checklist's publication.
K_LIMITS = {"text": 2000, "reason": 300, "needs": 300}
K_KEYS = ["format", "features", "app", "kind", "id", "run", "by", "producer", "key", "at", "source", "template", "anchor", "base", "change", "needs", "reason"]
K_H8 = re.compile(r"^[0-9a-f]{8}\Z")
K_FOLDER = re.compile(r"^v([1-9][0-9]{0,8})-[a-z0-9]{1,40}\Z")
K_CONTROL = re.compile("[\u0000-\u001f\u007f\u2028\u2029]")
K_WS = re.compile("[" + re.escape(JS_WS) + "]+")
K_ROLE = re.compile("(^|[" + re.escape(JS_WS) + "])[@^][A-Za-z0-9_-]")


def _kq(k):
    """'"k"' as the app quotes a field it doesn't know: its first 70 UTF-16 units."""
    u = k.encode("utf-16-le", "surrogatepass")[:140]
    return '"' + u.decode("utf-16-le", "surrogatepass") + '"'


def _konly(o, keys, what, err):
    for k in js_keys(o):
        if k not in keys:
            err(what + " has " + _kq(k) + ".")


def _kline(v, mx, what, err):
    if not _tstr(v) or not js_trim(v):
        err(what + " is text.")
        return None
    if js_len(v) > mx:
        err(what + " is " + str(js_len(v)) + " characters; the most is " + str(mx) + ".")
        return None
    if K_CONTROL.search(v):
        err(what + " has a line break or another control character.")
        return None
    return v


def keep_step_why(t):
    """PF.learn.stepTextWhy."""
    n = js_trim(K_WS.sub(" ", t))
    if not n:
        return "Say what the missing step is."
    if js_len(n) > K_LIMITS["text"]:
        return "A step is at most " + str(K_LIMITS["text"]) + " characters (this is " + str(js_len(n)) + "). Nothing was cut."
    if "{#" in t or K_ROLE.search(t):
        return "Leave out @roles, ^details and {#ids}: a checklist line would read them as its own. Say it in plain words with --text."
    return ""


def _khash(run, source, template, anchor, text):
    sk = "todo:" + source["todo"] if "todo" in source else "spread:" + source["spread"]
    ak = anchor["phase"] + "/" + (anchor.get("after") or "") if anchor else ""
    return _thash(["keep", run["process"], run["id"], sk, template["process"] if template else "", ak, js_trim(K_WS.sub(" ", text))], 24)


def keep_why(o, name, record=None):
    """PF.learn.cleanFile: '' when the app reads this keep, else why it refuses it. record: a list the record it returns is
    appended to when it reads it (its envelope left out, by as a person or a tool, what isn't there null or '')."""
    if not _tstr(o.get("id")) or not T_REQ.match(o["id"]):
        return "is a keep without a request id"
    if _tstr(name) and not todo_request_file(name, o["id"]):
        return "is a keep whose name isn't its id"
    errors = []
    err = errors.append
    _konly(o, K_KEYS, "It", err)
    run = o.get("run")
    rrun = None
    if not isinstance(run, dict) or len(run) != 2 or not _tstr(run.get("process")) or not T_PROC.match(run["process"]) or not _tstr(run.get("id")) or not T_RUN.match(run["id"]):
        err('"run" is {"process": <checklist>, "id": <run id>}.')
    else:
        rrun = run
    tool = False
    if o.get("producer") is not None:
        pr = o["producer"]
        if not isinstance(pr, dict) or len(pr) != 2 or not _tstr(pr.get("name")) or not T_TOOL.match(pr["name"]) or not _tstr(pr.get("version")) or not T_VERSION.match(pr["version"]):
            err('"producer" is {"name": <tool>, "version": <its version>}.')
        else:
            tool = True
        if o.get("by") is not None:
            err("A tool's keep has no \"by\".")
    elif not _tstr(o.get("by")) or not T_PERSON.match(o["by"]):
        err('"by" is the ID from people.json of the person who kept it.')
    elif o.get("key") is not None:
        err("Only a tool's keep has a \"key\".")
    if not _tstr(o.get("at")) or not T_ISO.match(o["at"]):
        err('"at" is a date and time.')
    src = o.get("source")
    source = None
    if isinstance(src, dict) and len(src) == 1 and _tstr(src.get("todo")) and T_TD.match(src["todo"]):
        source = src
    elif isinstance(src, dict) and len(src) == 1 and _tstr(src.get("spread")) and T_SP.match(src["spread"]):
        source = src
    else:
        err('"source" is {"todo": <to-do id>} or {"spread": <spread id>}.')
    tpl = None
    if o.get("template") is not None:
        v = o["template"]
        if not isinstance(v, dict):
            err('"template" is {"process", "folder", "version", "mapHash", "typesHash"}.')
        else:
            n0 = len(errors)
            _konly(v, ["process", "folder", "version", "mapHash", "typesHash"], '"template"', err)
            if not _tstr(v.get("process")) or not T_PROC.match(v["process"]):
                err('"template" "process" is a checklist id.')
            m = K_FOLDER.match(v["folder"]) if _tstr(v.get("folder")) else None
            if not m:
                err('"template" "folder" is a version folder, like v3-k3m9p2q8.')
            elif not _tnum(v.get("version")) or v["version"] != int(m.group(1)):
                err("\"template\" \"version\" is its folder's version number.")
            if not _tstr(v.get("mapHash")) or not K_H8.match(v["mapHash"]) or not _tstr(v.get("typesHash")) or not K_H8.match(v["typesHash"]):
                err("\"template\" names its version's two fingerprints (\"mapHash\", \"typesHash\").")
            if len(errors) == n0:
                tpl = v
    anc = None
    a = o.get("anchor")
    if a is not None:
        if not isinstance(a, dict):
            err('"anchor" is {"phase": <phase id>, "after": <step id>?}.')
        else:
            n0 = len(errors)
            _konly(a, ["phase", "after"], '"anchor"', err)
            if not _tstr(a.get("phase")) or not T_STEP.match(a["phase"]):
                err('"anchor" "phase" is a phase id.')
            if a.get("after") is not None and (not _tstr(a["after"]) or not T_STEP.match(a["after"])):
                err('"anchor" "after" is a step id.')
            if len(errors) == n0:
                anc = a
    ch = o.get("change")
    if not isinstance(ch, dict):
        err('"change" is {"op": "add", "text", "where"}.')
    else:
        _konly(ch, ["op", "text", "where"], '"change"', err)
        if ch.get("op") != "add":
            err('"change" "op" is add: a keep suggests a missing step.')
        t = _kline(ch.get("text"), K_LIMITS["text"], '"change" "text"', err)
        if t and keep_step_why(t):
            w = keep_step_why(t)
            err('"change" "text" ' + w[0].lower() + w[1:])
        wh = ch.get("where")
        if wh != "after" and wh != "end":
            err('"change" "where" is after or end.')
        elif a is not None and (wh == "after") != (isinstance(a, dict) and a.get("after") is not None):
            err('"change" "where" is after exactly when "anchor" names a step.')
        elif a is None and wh != "end":
            err('"change" "where" is end while it needs placement.')
    if a is not None:
        if o.get("template") is None:
            err('A placed keep names its checklist ("template").')
        if not _tstr(o.get("base")) or not K_H8.match(o["base"]):
            err("\"base\" is the signature of its place as the run's version had it.")
        if o.get("needs") is not None:
            err('A placed keep has no "needs".')
    else:
        if o.get("base") is not None:
            err('Only a placed keep has a "base".')
        _kline(o.get("needs"), K_LIMITS["needs"], '"needs" (why it needs placement)', err)
    if o.get("reason") is not None:
        _kline(o["reason"], K_LIMITS["reason"], '"reason"', err)
    if not errors and o["id"] != "req-keep-" + _khash(rrun, source, tpl, anc, ch["text"]):
        err("Its id isn't the one its run, source, place and wording give.")
    if not errors and tool and o.get("key") != "kp-" + _khash(rrun, source, tpl, anc, ch["text"]):
        err("Its key isn't the one its run, source, place and wording give.")
    if errors:
        return "is a keep that isn't in its format: " + errors[0]
    if record is not None:
        by = {"tool": o["producer"]["name"], "version": o["producer"]["version"]} if tool else {"person": o["by"]}
        r = {"id": o["id"], "kind": "keep", "run": {"process": rrun["process"], "id": rrun["id"]}, "by": by, "at": o["at"], "source": dict(source),
             "template": {k: tpl[k] for k in ("process", "folder", "version", "mapHash", "typesHash")} if tpl else None, "anchor": None, "base": "",
             "change": {"op": "add", "text": ch["text"], "where": ch["where"]}, "needs": "", "reason": ""}
        if anc:
            r["anchor"] = {"phase": anc["phase"]}
            if anc.get("after") is not None:
                r["anchor"]["after"] = anc["after"]
            r["base"] = o["base"]
        else:
            r["needs"] = o["needs"]
        if o.get("reason") is not None:
            r["reason"] = o["reason"]
        record.append(r)
    return ""


R_KEYS = ["format", "features", "app", "kind", "id", "run", "seen", "by", "at", "outcome", "head", "counts", "coverage", "evidence", "keeps"]
R_COUNTS = ["steps", "answered", "items", "cleared", "abandoned", "todos", "resolved", "done", "wont", "moved", "ticket", "toRun", "link",
            "asked", "added", "queued", "waiting", "held", "disputed", "declined", "applied", "pending", "refused", "owed", "covered"]
R_LIMITS = {"refs": 500, "spreads": 50, "count": 1000000, "answer": 80, "result": 60, "seen": 50}
R_OUTCOMES = ["Completed", "Stopped early", "Cancelled"]
R_STATUS = re.compile(r"^req-[a-z0-9][a-z0-9-]{0,29}-[0-9a-f]{24}\.status-[a-z0-9][a-z0-9-]{0,39}-[0-9a-f]{8}\Z")
R_FP = re.compile(r"^[0-9a-f]{16}\Z")
R_PLAN = re.compile(r"^plan-ev-[0-9a-f]{24}\Z")


def _rrec(x):
    return _tstr(x) and (T_REQ.match(x) is not None or R_STATUS.match(x) is not None)


def _rcount(v):
    return _twhole(v, 0, R_LIMITS["count"])


def _rrun(r):
    return isinstance(r, dict) and len(r) == 2 and _tstr(r.get("process")) and T_PROC.match(r["process"]) is not None and _tstr(r.get("id")) and T_RUN.match(r["id"]) is not None


def _rdups(xs):
    return any(xs.index(x) != i for i, x in enumerate(xs))


def _revidence(v, i, err, errors):
    w = '"evidence" ' + str(i + 1)
    if not isinstance(v, dict):
        err(w + ' is {"todo", "fact", "content"} or {"todo", "plan", "run", "answer", "result"}.')
        return None
    n0 = len(errors)
    if "fact" in v:
        _konly(v, ["todo", "fact", "content"], w, err)
        if not _tstr(v.get("todo")) or not T_TD.match(v["todo"]):
            err(w + ' "todo" is a to-do id.')
        if not _tstr(v.get("fact")) or not T_REQ.match(v["fact"]):
            err(w + ' "fact" is a fact\'s id.')
        if not _tstr(v.get("content")) or not R_FP.match(v["content"]):
            err(w + ' "content" is the fact\'s content fingerprint.')
        return None if len(errors) > n0 else {"todo": v["todo"], "fact": v["fact"], "content": v["content"]}
    _konly(v, ["todo", "plan", "run", "answer", "result"], w, err)
    if not _tstr(v.get("todo")) or not T_TD.match(v["todo"]):
        err(w + ' "todo" is a to-do id.')
    if not _tstr(v.get("plan")) or not R_PLAN.match(v["plan"]):
        err(w + ' "plan" is the to-do\'s evidence plan (plan-ev-...).')
    if not _rrun(v.get("run")):
        err(w + ' "run" is {"process", "id"}.')
    a = v.get("answer")
    if not _tstr(a) or not js_trim(a) or js_len(a) > R_LIMITS["answer"] or T_CONTROL.search(a):
        err(w + ' "answer" is the run\'s answer, as Flightdeck records it.')
    rs = v.get("result")
    if not _tstr(rs) or js_len(rs) > R_LIMITS["result"] or T_CONTROL.search(rs):
        err(w + ' "result" is the run\'s result, at most ' + str(R_LIMITS["result"]) + " characters.")
    if len(errors) > n0:
        return None
    return {"todo": v["todo"], "plan": v["plan"], "run": {"process": v["run"]["process"], "id": v["run"]["id"]}, "answer": a, "result": rs}


def receipt_why(o, name):
    """PF.receipts.cleanFile: '' when the app reads this receipt, else why it refuses it (the same first reason)."""
    if not _tstr(o.get("id")) or not T_REQ.match(o["id"]):
        return "is a receipt without a request id"
    if _tstr(name) and not todo_request_file(name, o["id"]):
        return "is a receipt whose name isn't its id"
    errors = []
    err = errors.append
    _konly(o, R_KEYS, "It", err)
    rec = {}
    run = o.get("run")
    if not _rrun(run):
        err('"run" is {"process": <checklist>, "id": <run id>}.')
    else:
        rec["run"] = run
    seen = o.get("seen")
    if not isinstance(seen, list) or len(seen) > R_LIMITS["seen"] or not all(_rrec(x) for x in seen):
        err('"seen" is a list of at most ' + str(R_LIMITS["seen"]) + " to-do record ids.")
    elif _rdups(seen):
        err('"seen" names a record twice.')
    else:
        rec["seen"] = list(seen)
    if not _tstr(o.get("by")) or not T_PERSON.match(o["by"]):
        err('"by" is the ID from people.json of the person who ended the run.')
    if not _tstr(o.get("at")) or not T_ISO.match(o["at"]):
        err('"at" is a date and time.')
    if not _tstr(o.get("outcome")) or o["outcome"] not in R_OUTCOMES:
        err('"outcome" is Completed, Stopped early or Cancelled.')
    else:
        rec["outcome"] = o["outcome"]
    h = o.get("head")
    if not _tstr(h) or not (h == "" or T_REQ.match(h) or R_STATUS.match(h)):
        err('"head" is the run\'s last application.')
    else:
        rec["head"] = h
    c = o.get("counts")
    if not isinstance(c, dict):
        err('"counts" is {' + ", ".join('"' + k + '"' for k in R_COUNTS) + "}.")
    else:
        n0 = len(errors)
        _konly(c, R_COUNTS, '"counts"', err)
        for k in R_COUNTS:
            if not _rcount(c.get(k)):
                err('"counts" "' + k + '" is a whole number from 0 to ' + str(R_LIMITS["count"]) + ".")
        if len(errors) == n0:
            rec["counts"] = {k: c[k] for k in R_COUNTS}
    cov = o.get("coverage")
    if not isinstance(cov, list) or len(cov) > R_LIMITS["spreads"]:
        err('"coverage" is a list of at most ' + str(R_LIMITS["spreads"]) + " spreads.")
    else:
        cv = []
        for i, x in enumerate(cov):
            w = '"coverage" ' + str(i + 1)
            if not isinstance(x, dict):
                err(w + ' is {"spread", "owed", "resolved"}.')
                continue
            n1 = len(errors)
            _konly(x, ["spread", "owed", "resolved"], w, err)
            if not _tstr(x.get("spread")) or not T_SP.match(x["spread"]):
                err(w + ' "spread" is a spread id.')
            elif any(y["spread"] == x["spread"] for y in cv):
                err(w + " names " + x["spread"] + " again.")
            if not _rcount(x.get("owed")) or not _rcount(x.get("resolved")):
                err(w + ' "owed" and "resolved" are whole numbers.')
            if len(errors) == n1:
                cv.append({"spread": x["spread"], "owed": x["owed"], "resolved": x["resolved"]})
        rec["coverage"] = cv
    ev = o.get("evidence")
    if not isinstance(ev, list) or len(ev) > R_LIMITS["refs"]:
        err('"evidence" is a list of at most ' + str(R_LIMITS["refs"]) + " to-dos' evidence.")
    else:
        out = []
        for i, x in enumerate(ev):
            e = _revidence(x, i, err, errors)
            if e:
                if any(y["todo"] == e["todo"] for y in out):
                    err('"evidence" ' + str(i + 1) + " names " + e["todo"] + " again.")
                else:
                    out.append(e)
        rec["evidence"] = out
    ks = o.get("keeps")
    if not isinstance(ks, list) or len(ks) > R_LIMITS["refs"] or not all(_tstr(x) and T_REQ.match(x) for x in ks):
        err('"keeps" is a list of at most ' + str(R_LIMITS["refs"]) + " keep ids.")
    elif _rdups(ks):
        err('"keeps" names a keep twice.')
    else:
        rec["keeps"] = list(ks)
    if not errors:
        body = {"head": rec["head"], "outcome": rec["outcome"], "seen": rec["seen"], "counts": rec["counts"], "coverage": rec["coverage"], "evidence": rec["evidence"], "keeps": rec["keeps"]}
        if o["id"] != "req-receipt-" + _thash(["receipt", rec["run"]["process"], rec["run"]["id"], o["by"], _tsha(body)], 24):
            err("Its id isn't the one its run, who ended it and what it says give.")
    return "is a receipt that isn't in its format: " + errors[0] if errors else ""


def todo_why(o, name, nbytes=None, unchecked=None, body=None, record=None):
    """'' when the app reads this to-do record, else why it refuses it (PF.todos.cleanFile's reason). A link on an
    international domain name isn't judged (todo_http_link gives SCOPE_IDN): its place is added to unchecked, never a reason.
    body, a list: a request or compound the app reads gets its checked body appended (what todo_effect_of reads), with the
    fields readers derive from its id filled in. record, a list: a proposal, compound, grant, revoke, decision or application
    the app reads gets the record PF.todos.cleanFile returns appended (derived fields filled in, a field written as null left
    out, the envelope dropped), the form copies are compared in."""
    if nbytes is not None and nbytes > TODO_LIMITS["bytes"]:
        return "is " + str(nbytes) + " bytes; a to-do record is at most " + str(TODO_LIMITS["bytes"])
    st = isinstance(o, dict) and o.get("format") == TODO_STATUS
    fam = "flightdeck-plan-status" if isinstance(o, dict) and _tstr(o.get("format")) and o["format"].startswith("flightdeck-plan-status/") else "flightdeck-plan"
    v = judge(fam, o)
    if not v["ok"]:
        if v["kind"] == "newer":
            return "is a to-do record made with a newer Flightdeck. " + ("Needs Flightdeck " + v["needs"] + "." if v["needs"] else "Needs a newer Flightdeck.")
        return v["why"]
    if v["major"] != 4 or TODO_FEATURE not in (o.get("features") or []):
        return "isn't a to-do record (it doesn't name the living-runs feature)"
    errors = []

    def err(w):
        errors.append(w)

    def only(d, keys, what):
        for k in js_keys(d):
            if k not in keys:
                err(what + " has " + k + ".")

    def line(val, mx, what, opt=False):
        if val is None and opt:
            return ""
        if not _tstr(val) or not js_trim(val):
            err(what + " is text.")
            return None
        if js_len(val) > mx:
            err(what + " is too long.")
            return None
        if T_CONTROL.search(val):
            err(what + " has a control character.")
            return None
        return val

    def clean_target(t, where):
        if not isinstance(t, dict) or len(t) != 1:
            err(where + " is one target.")
            return None
        if "phase" in t:
            if not _tstr(t["phase"]) or not T_STEP.match(t["phase"]):
                err(where + ": phase")
                return None
            return {"phase": t["phase"]}
        if "step" in t:
            if not _tstr(t["step"]) or not T_STEP.match(t["step"]):
                err(where + ": step")
                return None
            return {"step": t["step"]}
        if "item" in t:
            it = t["item"]
            if (not isinstance(it, dict) or len(it) != 3 or not _tstr(it.get("loopStep")) or not T_STEP.match(it["loopStep"]) or not _tstr(it.get("uid")) or not T_UID.match(it["uid"])
                    or not _twhole(it.get("attempt"), 1, 999)):
                err(where + ": item")
                return None
            return {"item": {"loopStep": it["loopStep"], "uid": it["uid"], "attempt": it["attempt"]}}
        err(where + " is one target.")
        return None

    def clean_placement(p):
        if not isinstance(p, dict):
            err("placement")
            return None
        only(p, ["beforeGate", "governingLoop"], "placement")
        if not _tstr(p.get("beforeGate")) or not T_STEP.match(p["beforeGate"]):
            err("placement beforeGate")
            return None
        out = {"beforeGate": p["beforeGate"]}
        if p.get("governingLoop") is not None:
            if not _tstr(p["governingLoop"]) or not T_STEP.match(p["governingLoop"]):
                err("placement governingLoop")
                return None
            out["governingLoop"] = p["governingLoop"]
        return out

    def clean_to(to):
        if not isinstance(to, dict) or len(to) != 1:
            err("to")
            return None
        if "ticket" in to:
            if not _tstr(to["ticket"]) or not T_TICKET.match(to["ticket"]):
                err("to ticket")
                return None
            return {"ticket": to["ticket"]}
        if "link" in to:
            ok = todo_http_link(to["link"])
            if ok == SCOPE_IDN:
                if unchecked is not None:
                    unchecked.append('"to" "link"')
            elif not ok:
                err("to link")
                return None
            return {"link": to["link"]}
        if "run" in to:
            if not _tstr(to["run"]) or not T_RUNKEY.match(to["run"]):
                err("to run")
                return None
            return {"run": to["run"]}
        err("to")
        return None

    def self_move(run, to):
        if run and to and _tstr(to.get("run")) and to["run"].lower() == (run["process"] + "/" + run["id"]).lower():
            err("to names this run itself")

    def clean_origin(og):
        if not isinstance(og, dict):
            err("origin")
            return None
        only(og, ["step", "link"], "origin")
        out = {}
        if og.get("step") is not None:
            if not _tstr(og["step"]) or not T_STEP.match(og["step"]):
                err("origin step")
            else:
                out["step"] = og["step"]
        if og.get("link") is not None:
            ok = todo_http_link(og["link"])
            if ok == SCOPE_IDN and unchecked is not None:
                unchecked.append('"origin" "link"')
            if not ok:
                err("origin link")
            else:
                out["link"] = og["link"]
        if not out:
            err("origin names nothing")
            return None
        return out

    def clean_run(val):
        if not isinstance(val, dict) or len(val) != 2 or not _tstr(val.get("process")) or not T_PROC.match(val["process"]) or not _tstr(val.get("id")) or not T_RUN.match(val["id"]):
            err("run")
            return None
        return {"process": val["process"], "id": val["id"]}

    def clean_seen(val):
        if not isinstance(val, list) or len(val) > TODO_LIMITS["seen"] or not all(_tstr(x) and (T_REQ.match(x) or T_DNAME.match(x + ".json")) for x in val):
            err("seen")
            return None
        if len(set(val)) != len(val):
            err("seen twice")
            return None
        return list(val)

    def clean_pair(v, what):
        if not isinstance(v, dict) or len(v) != 2 or not _tstr(v.get("uid")) or not T_UID.match(v["uid"]) or not _twhole(v.get("attempt"), 1, 999):
            err(what)
            return None
        return {"uid": v["uid"], "attempt": v["attempt"]}

    def clean_pairs(v, mx, what):
        if not isinstance(v, list) or len(v) > mx:
            err(what)
            return None
        out, have = [], set()
        for i, x in enumerate(v):
            p = clean_pair(x, what + " " + str(i + 1))
            if not p:
                return None
            k = (p["uid"], float(p["attempt"]))
            if k in have:
                err(what + " twice")
                return None
            have.add(k)
            out.append(p)
        return out

    def clean_scope(v):
        if not isinstance(v, dict):
            err("scope")
            return None
        n0 = len(errors)
        only(v, ["open", "cleared", "fingerprint", "seen"], "scope")
        op_, cl = clean_pairs(v.get("open"), TODO_LIMITS["items"], "scope open"), clean_pairs(v.get("cleared"), TODO_LIMITS["items"], "scope cleared")
        if not _tstr(v.get("fingerprint")) or not T_FP.match(v["fingerprint"]):
            err("scope fingerprint")
        sn = v.get("seen")
        if not isinstance(sn, list) or len(sn) > TODO_LIMITS["items"] or not all(_tstr(x) and (T_REQ.match(x) or T_DNAME.match(x + ".json")) for x in sn):
            err("scope seen")
        if len(errors) > n0 or op_ is None or cl is None:
            return None
        if len(op_) + len(cl) > TODO_LIMITS["items"]:
            err("scope over the limit")
            return None
        cs = set((p["uid"], float(p["attempt"])) for p in cl)
        if any((p["uid"], float(p["attempt"])) in cs for p in op_):
            err("scope both open and cleared")
            return None
        return {"open": op_, "cleared": cl, "fingerprint": v["fingerprint"], "seen": list(sn)}

    def clean_child(v):
        if not isinstance(v, dict) or len(v) != 1 or not _tstr(v.get("beforeGate")) or not T_STEP.match(v["beforeGate"]):
            err("child")
            return None
        return {"beforeGate": v["beforeGate"]}

    def clean_dest(v):
        if not isinstance(v, dict) or len(v) != 2 or not _tstr(v.get("process")) or not T_PROC.match(v["process"]) or not _tstr(v.get("id")) or not T_RUN.match(v["id"]):
            err("dest")
            return None
        return {"process": v["process"], "id": v["id"]}

    def clean_fulfills(v):
        if not isinstance(v, dict) or len(v) != 4:
            err("fulfills")
            return None
        n0 = len(errors)
        rn = clean_run(v.get("run"))
        pr = clean_pair({"uid": v.get("uid"), "attempt": v.get("attempt")}, "fulfills")
        if not _tstr(v.get("spread")) or not T_SP.match(v["spread"]):
            err("fulfills spread")
        if len(errors) > n0:
            return None
        return {"run": rn, "spread": v["spread"], "uid": pr["uid"], "attempt": pr["attempt"]}

    def clean_owner(v, what):
        if not _tstr(v) or not T_PERSON.match(v):
            err(what)
            return None
        return v

    def clean_spread_body(oo, rid):
        b = {"op": oo["op"]}
        for k in ("todo", "target", "placement", "origin", "to", "fulfills", "support", "checklist", "evidence"):
            if oo.get(k) is not None:
                err("A spread request has no " + k)
        if oo["op"] == "spread-add":
            sid = _spread_id(rid)
            if oo.get("spread") is not None and oo["spread"] != sid:
                err("spread of a spread-add")
            b["spread"] = sid
            if not _tstr(oo.get("loopStep")) or not T_STEP.match(oo["loopStep"]):
                err("loopStep")
            else:
                b["loopStep"] = oo["loopStep"]
            b["text"] = line(oo.get("text"), TODO_LIMITS["text"], "text")
            b["child"] = clean_child(oo.get("child"))
            b["scope"] = clean_scope(oo.get("scope"))
            if oo.get("owner") is not None:
                ow = clean_owner(oo["owner"], "owner")
                if ow:
                    b["owner"] = ow
            for k in ("item", "dest", "owed", "cut"):
                if oo.get(k) is not None:
                    err("A spread-add has no " + k)
        else:
            if not _tstr(oo.get("spread")) or not T_SP.match(oo["spread"]):
                err("spread")
            else:
                b["spread"] = oo["spread"]
            for k in ("loopStep", "text", "child", "scope", "owner"):
                if oo.get(k) is not None:
                    err("Only a spread-add has " + k)
            if oo["op"] in ("spread-include", "spread-bind"):
                b["item"] = clean_pair(oo.get("item"), "item")
            elif oo.get("item") is not None:
                err("A stop has no item")
            if oo["op"] == "spread-bind":
                b["dest"] = clean_dest(oo.get("dest"))
            elif oo.get("dest") is not None:
                err("Only a binding has dest")
            if oo["op"] == "spread-stop":
                b["owed"] = clean_pairs(oo.get("owed"), TODO_LIMITS["items"], "owed")
                b["cut"] = clean_stop_cut(oo.get("cut"), "cut")
            else:
                if oo.get("owed") is not None:
                    err("Only a stop has owed")
                if oo.get("cut") is not None:
                    err("Only a stop has cut")
        if oo["op"] == "spread-stop":
            b["reason"] = line(oo.get("reason"), TODO_LIMITS["reason"], "reason")
        elif oo.get("reason") is not None:
            rr = line(oo["reason"], TODO_LIMITS["reason"], "reason")
            if rr:
                b["reason"] = rr
        if oo.get("requester") is not None and (not _tstr(oo["requester"]) or not T_PERSON.match(oo["requester"])):
            err("requester")
        return b

    # A stop's scope cut (round 7, PF.todos cleanStopCut): the loop's scope heads it saw, at most 500 record ids.
    def clean_stop_cut(v, what):
        if not isinstance(v, list) or len(v) > TODO_LIMITS["items"] or not all(_tstr(x) and (T_REQ.match(x) or T_DNAME.match(x + ".json")) for x in v):
            err(what)
            return None
        return sorted(v)

    def clean_effect(e):
        if not isinstance(e, dict):
            err("effect")
            return None
        if not _tstr(e.get("op")) or e["op"] not in TODO_ALL_OPS:
            err("effect op")
            return None
        n0 = len(errors)
        only(e, T_EFIELDS[e["op"]], "effect")
        if len(errors) > n0:
            return None
        out = {"op": e["op"]}
        if e["op"] in TODO_SOPS:
            if not _tstr(e.get("spread")) or not T_SP.match(e["spread"]):
                err("effect spread")
                return None
            out["spread"] = e["spread"]
            if e["op"] == "spread-add":
                if not _tstr(e.get("loopStep")) or not T_STEP.match(e["loopStep"]):
                    err("effect loopStep")
                else:
                    out["loopStep"] = e["loopStep"]
                out["text"] = line(e.get("text"), TODO_LIMITS["text"], "effect text")
                out["child"] = clean_child(e.get("child"))
                out["scope"] = clean_scope(e.get("scope"))
                if e.get("owner") is not None:
                    ow = clean_owner(e["owner"], "effect owner")
                    if ow:
                        out["owner"] = ow
            if e["op"] in ("spread-include", "spread-bind"):
                out["item"] = clean_pair(e.get("item"), "effect item")
            if e["op"] == "spread-bind":
                out["dest"] = clean_dest(e.get("dest"))
            if e["op"] == "spread-stop":
                out["owed"] = clean_pairs(e.get("owed"), TODO_LIMITS["items"], "effect owed")
                out["cut"] = clean_stop_cut(e.get("cut"), "effect cut")
                out["reason"] = line(e.get("reason"), TODO_LIMITS["reason"], "effect reason")
            elif e.get("reason") is not None:
                sr = line(e["reason"], TODO_LIMITS["reason"], "effect reason")
                if sr:
                    out["reason"] = sr
            return out
        if not _tstr(e.get("todo")) or not T_TD.match(e["todo"]):
            err("effect todo")
            return None
        out["todo"] = e["todo"]
        if e["op"] == "add":
            out["text"] = line(e.get("text"), TODO_LIMITS["text"], "effect text")
            out["target"] = clean_target(e.get("target"), "effect target")
            out["placement"] = clean_placement(e.get("placement"))
            if e.get("owner") is not None:
                if not _tstr(e["owner"]) or not T_PERSON.match(e["owner"]):
                    err("effect owner")
                else:
                    out["owner"] = e["owner"]
            if e.get("origin") is not None:
                out["origin"] = clean_origin(e["origin"])
            if e.get("fulfills") is not None:
                out["fulfills"] = clean_fulfills(e["fulfills"])
            if e.get("checklist") is not None:
                out["checklist"] = detour_clean_checklist(e["checklist"], err)
        if e.get("reason") is not None:
            rr = line(e["reason"], TODO_LIMITS["reason"], "effect reason")
            if rr:
                out["reason"] = rr
        if e["op"] == "wont" and not out.get("reason"):
            err("effect of a won't-do says why")
        if e["op"] == "move":
            out["to"] = clean_to(e.get("to"))
        if e.get("support") is not None:
            out["support"] = fact_clean_support(e["support"], err)
        if e.get("evidence") is not None:
            if e.get("support") is not None:
                err("effect of a done rests on support or on evidence, never both")
            else:
                out["evidence"] = detour_clean_evidence(e["evidence"], err)
        return out

    def clean_authority(a):
        if isinstance(a, dict) and len(a) == 1:
            k = list(a)[0]
            if k == "decision" and _tstr(a[k]) and T_DNAME.match(a[k] + ".json"):
                return a
            if k in ("grant", "compound") and _tstr(a[k]) and T_REQ.match(a[k]):
                return a
        err("authority")
        return None

    def prev_ok(p):
        return _tstr(p) and (p == "" or T_REQ.match(p) or T_DNAME.match(p + ".json"))

    if st:
        sname = todo_status_file(name)
        m = T_DNAME.match(sname) if sname else None
        if not m or m.group(1) != o.get("proposal"):
            return "is a to-do decision or application whose name doesn't say its request"
        if o.get("kind") not in TODO_SKINDS:
            return "is a to-do status that isn't a decision or an application"
        only(o, [k for k in T_COMMON + ["proposal", "op", "consequence", "reason", "authority", "previous", "effect", "fingerprint"] if k not in ("id", "producer", "key")], "It")
        run = clean_run(o.get("run"))
        seen = clean_seen(o.get("seen"))
        if not _tstr(o.get("by")) or not T_PERSON.match(o["by"]):
            err("by")
        if not _tstr(o.get("at")) or not T_ISO.match(o["at"]):
            err("at")
        srec = {"id": sname[:-5], "kind": o["kind"], "proposal": o.get("proposal"), "run": run, "seen": seen, "by": {"person": o.get("by")}, "at": o.get("at")}
        if o["kind"] == "decision":
            if o.get("op") not in TODO_DOPS:
                err("op")
            if not _tstr(o.get("consequence")) or not T_FP.match(o["consequence"]):
                err("consequence")
            srec.update(op=o.get("op"), consequence=o.get("consequence"))
            if o.get("reason") is not None:
                dr = line(o["reason"], TODO_LIMITS["reason"], "reason")
                if dr:
                    srec["reason"] = dr
            for k in ("authority", "previous", "effect", "fingerprint"):
                if o.get(k) is not None:
                    err("A decision has no " + k)
        else:
            srec["authority"] = clean_authority(o.get("authority"))
            if not prev_ok(o.get("previous")):
                err("previous")
            eff = clean_effect(o.get("effect"))
            if eff:
                self_move(run, eff.get("to"))
            srec.update(previous=o.get("previous"), effect=eff, fingerprint=o.get("fingerprint"))
            fpv = o.get("fingerprint")
            if not _tstr(fpv) or not T_FP.match(fpv):
                err("fingerprint")
            elif eff and not errors and fpv != _tsha(eff):
                err("fingerprint doesn't match its effect")
            for k in ("op", "consequence", "reason"):
                if o.get(k) is not None:
                    err("An application has no " + k)
        if errors:
            return "is a to-do " + o["kind"] + " that isn't in its format: " + errors[0]
        if record is not None:
            record.append(srec)
        return ""
    kind = o.get("kind")
    if kind == "fact":
        return fact_why(o, name, unchecked, record)
    if kind == "keep":
        return keep_why(o, name, record)
    if kind == "receipt":
        return receipt_why(o, name)
    if kind not in TODO_PKINDS:
        return "is a to-do record that isn't a proposal, a compound, a grant, a revoke, a fact, a keep or a receipt"
    if not _tstr(o.get("id")) or not T_REQ.match(o["id"]):
        return "is a to-do record without a request id"
    if _tstr(name) and not todo_request_file(name, o["id"]):
        return "is a to-do record whose name isn't its id"
    run = clean_run(o.get("run"))
    seen = clean_seen(o.get("seen"))
    by = None
    if o.get("producer") is not None:
        pr = o["producer"]
        if not isinstance(pr, dict) or len(pr) != 2 or not _tstr(pr.get("name")) or not T_TOOL.match(pr["name"]) or not _tstr(pr.get("version")) or not T_VERSION.match(pr["version"]):
            err("producer")
        elif not _tstr(o.get("key")) or not T_KEY.match(o["key"]):
            err("key")
        else:
            by = {"tool": pr["name"]}
            by_rec = {"tool": pr["name"], "version": pr["version"]}
    else:
        if o.get("key") is not None:
            err("Only a tool's request has a key")
        if not _tstr(o.get("by")) or not T_PERSON.match(o["by"]):
            err("by")
        else:
            by = {"person": o["by"]}
    if not _tstr(o.get("at")) or not T_ISO.match(o["at"]):
        err("at")
    ful = o.get("fulfills") if isinstance(o.get("fulfills"), dict) and _tstr(o["fulfills"].get("spread")) and _tstr(o["fulfills"].get("uid")) and run else None
    if ful:
        # Compared as given, as the app does: a malformed attempt is named where "fulfills" is checked, never as an id mismatch.
        if o["id"] != _spread_child_id(ful["spread"], ful["uid"], ful.get("attempt"), run):
            err("Its id isn't the one its spread, item, attempt and run give")
        if by and by.get("tool") and o.get("key") != _obligation_id(ful["spread"], ful["uid"], ful.get("attempt")):
            err("Its key isn't its obligation's")
        fr = ful.get("run")
        if isinstance(fr, dict) and fr.get("process") == run["process"] and fr.get("id") == run["id"]:
            err("fulfills names this run itself")
    elif isinstance(o.get("support"), dict) and o.get("op") == "done":
        sp = o["support"]
        ok = _tstr(o.get("todo")) and _tstr(sp.get("incarnation")) and isinstance(sp.get("source"), dict) and _tstr(sp.get("domain")) and _tstr(sp.get("content"))
        if not by or not by.get("tool") or kind != "proposal":
            err("A suggestion with support is a tool's request")
        elif not ok or o["id"] != "req-suggest-" + _suggest_hash(o["todo"], sp["incarnation"], sp["source"], sp["domain"], sp["content"]):
            err("Its id isn't the one its to-do and support give")
        elif o.get("key") != "sg-" + _suggest_hash(o["todo"], sp["incarnation"], sp["source"], sp["domain"], sp["content"]):
            err("Its key isn't its suggestion's")
    elif isinstance(o.get("evidence"), dict) and o.get("op") == "done" and o.get("support") is None:
        ev = o["evidence"]
        er = ev.get("run")
        ok = _tstr(o.get("todo")) and _tstr(ev.get("plan")) and isinstance(er, dict) and _tstr(er.get("process")) and _tstr(er.get("id")) and _tstr(ev.get("answer")) and _tstr(ev.get("result"))
        if not ok or o["id"] != "req-evidence-" + _evidence_hash(o["todo"], ev):
            err("Its id isn't the one its to-do and evidence give")
        elif by and by.get("tool") and o.get("key") != "ev-" + _evidence_hash(o["todo"], ev):
            err("Its key isn't its evidence's")
    elif by and by.get("tool") and o["id"] != _todo_id(by["tool"], o.get("key")):
        err("Its id isn't the one its tool and key give")
    if kind in ("proposal", "compound"):
        only(o, T_COMMON + T_BODY + (["decision", "application"] if kind == "compound" else []), "It")
        b = None
        op = o.get("op")
        if not _tstr(op) or op not in TODO_ALL_OPS:
            err("op")
        elif op in TODO_SOPS:
            b = clean_spread_body(o, o["id"])
        else:
            for k in T_SFIELDS:
                if o.get(k) is not None:
                    err("Only a spread request has " + k)
            if op != "add" and o.get("fulfills") is not None:
                err("Only an addition has fulfills")
            b = {"op": op}
            if op == "add":
                if o.get("fulfills") is not None:
                    b["fulfills"] = clean_fulfills(o["fulfills"])
                if o.get("todo") is not None and o["todo"] != _todo_td(o["id"]):
                    err("todo of an addition")
                b["todo"] = _todo_td(o["id"])
                b["target"] = clean_target(o.get("target"), "target")
                b["placement"] = clean_placement(o.get("placement"))
                b["text"] = line(o.get("text"), TODO_LIMITS["text"], "text")
                if o.get("origin") is not None:
                    b["origin"] = clean_origin(o["origin"])
                if o.get("to") is not None:
                    err("An addition has no to")
            else:
                if not _tstr(o.get("todo")) or not T_TD.match(o["todo"]):
                    err("todo")
                else:
                    b["todo"] = o["todo"]
                for k in ("target", "placement", "text", "origin", "owner"):
                    if o.get(k) is not None:
                        err("Only an addition has " + k)
                if op == "move":
                    b["to"] = clean_to(o.get("to"))
                elif o.get("to") is not None:
                    err("Only a move has to")
            # PF.todos.cleanBody's order: support before owner, reason and requester, so the first refusal is the app's.
            if o.get("support") is not None:
                if op != "done":
                    err("Only a done request has support")
                else:
                    b["support"] = fact_clean_support(o["support"], err)
            # Checklist-linked to-dos (PF.todos.cleanBody, 4.0 slice 5): checklist on an addition, evidence on a done.
            if o.get("checklist") is not None:
                if op != "add":
                    err("Only an addition has checklist")
                else:
                    b["checklist"] = detour_clean_checklist(o["checklist"], err)
            if o.get("evidence") is not None:
                if op != "done":
                    err("Only a done request has evidence")
                elif o.get("support") is not None:
                    err("A done rests on support or on evidence, never both")
                else:
                    b["evidence"] = detour_clean_evidence(o["evidence"], err)
            if op == "add" and o.get("owner") is not None:
                if not _tstr(o["owner"]) or not T_PERSON.match(o["owner"]):
                    err("owner")
                else:
                    b["owner"] = o["owner"]
            if op == "wont":
                b["reason"] = line(o.get("reason"), TODO_LIMITS["reason"], "reason")
            elif o.get("reason") is not None:
                rr = line(o["reason"], TODO_LIMITS["reason"], "reason")
                if rr:
                    b["reason"] = rr
            if o.get("requester") is not None and (not _tstr(o["requester"]) or not T_PERSON.match(o["requester"])):
                err("requester")
            self_move(run, b.get("to"))
        if kind == "compound":
            if not by or not by.get("person"):
                err("A compound is one person's gesture")
            d, a = o.get("decision"), o.get("application")
            if not isinstance(d, dict) or d.get("op") != "accept" or d.get("by") != o.get("by") or not _tstr(d.get("consequence")) or not T_FP.match(d["consequence"]):
                err("decision")
            else:
                only(d, ["op", "by", "consequence", "reason"], "decision")
                if d.get("reason") is not None:
                    line(d["reason"], TODO_LIMITS["reason"], "decision reason")
            if not isinstance(a, dict):
                err("application")
            else:
                only(a, ["previous", "effect", "fingerprint"], "application")
                eff = clean_effect(a.get("effect"))
                if eff:
                    self_move(run, eff.get("to"))
                if not prev_ok(a.get("previous")):
                    err("application previous")
                n_ok = not errors
                if not _tstr(a.get("fingerprint")) or not T_FP.match(a["fingerprint"]) or (eff and n_ok and a["fingerprint"] != _tsha(eff)):
                    err("application fingerprint")
                if b and eff and not errors and _tsha({k: v for k, v in todo_effect_of(b).items() if v is not None}) != _tsha(eff):
                    err("application effect isn't what the compound asks for")
    elif kind == "grant":
        only(o, T_COMMON + ["subject", "ops", "targets", "limits"], "It")
        if not by or not by.get("person"):
            err("A grant is issued by a person")
        s = o.get("subject")
        if not (isinstance(s, dict) and len(s) == 1 and ((_tstr(s.get("tool")) and T_TOOL.match(s["tool"])) or (_tstr(s.get("person")) and T_PERSON.match(s["person"])))):
            err("subject")
        ops = o.get("ops")
        if not isinstance(ops, list) or not ops or len(ops) > 3 or not all(_tstr(x) and x in ("add", "done", "reopen") and ops.index(x) == i for i, x in enumerate(ops)):
            err("ops")
        tg = o.get("targets")
        if not isinstance(tg, list) or not tg or len(tg) > TODO_LIMITS["targets"]:
            err("targets")
        else:
            keys = []
            for i, t in enumerate(tg):
                c = clean_target(t, "targets " + str(i + 1))
                if c:
                    k = js_json(c)
                    if k in keys:
                        err("targets twice")
                    keys.append(k)
        lim = o.get("limits")
        if not isinstance(lim, dict) or any(k != "adds" for k in lim) or not _twhole(lim.get("adds"), 0, TODO_LIMITS["grantAdds"]):
            err("limits")
    else:
        only(o, T_COMMON + ["grant", "reason"], "It")
        if not by or not by.get("person"):
            err("A revoke is a person's")
        if not _tstr(o.get("grant")) or not T_REQ.match(o["grant"]):
            err("grant")
        if o.get("reason") is not None:
            line(o["reason"], TODO_LIMITS["reason"], "reason")
    if errors:
        return "is a to-do " + kind + " that isn't in its format: " + errors[0]
    if body is not None and kind in ("proposal", "compound") and b:
        body.append(b)
    if record is not None:
        r = {"id": o["id"], "kind": kind, "run": run, "seen": seen, "by": by_rec if by.get("tool") else by, "at": o["at"]}
        if kind in ("proposal", "compound"):
            r.update({k: v for k, v in b.items() if v is not None})
            if o.get("requester") is not None:
                r["requester"] = o["requester"]
        if kind == "compound":
            d, a = o["decision"], o["application"]
            r["decision"] = {"op": "accept", "by": d["by"], "consequence": d["consequence"]}
            if d.get("reason") is not None:
                r["decision"]["reason"] = d["reason"]
            r["application"] = {"previous": a["previous"], "effect": clean_effect(a["effect"]), "fingerprint": a["fingerprint"]}
        elif kind == "grant":
            s = o["subject"]
            r.update(subject={"tool": s["tool"]} if "tool" in s else {"person": s["person"]}, ops=list(o["ops"]),
                     targets=[clean_target(x, "targets") for x in o["targets"]], limits={"adds": o["limits"]["adds"]})
        elif kind == "revoke":
            r["grant"] = o["grant"]
            if o.get("reason") is not None:
                r["reason"] = o["reason"]
        record.append(r)
    return ""


# A loop's scope records (3.0, PF.loop): requests (flightdeck-plan/3) and decisions on them (flightdeck-plan-status/3). The
# folder reader dispatches them before the plan reader (repo.readPlans), so one is never a plan or a plan decision.
SCOPE_REQUEST, SCOPE_DECISION = "flightdeck-plan/3", "flightdeck-plan-status/3"
# A living run's scope request (4.0, round 7): flightdeck-plan/4 with loops and living-runs, naming the parent's to-do head it
# saw (head: an application id, or "" before the first).
SCOPE_REQUEST4, SCOPE_HEAD = "flightdeck-plan/4", re.compile(r"\A[A-Za-z0-9][A-Za-z0-9._-]{0,159}\Z")
_SCOPE_FMT = re.compile(r"\Aflightdeck-plan(-status)?/([0-9]{1,6})\Z")


def scope_claims(o):
    """PF.loop.claims: this copy's scope formats, or a later plan or plan-status format naming the loops feature (refused by
    the scope reader, never read as a plan or a to-do record)."""
    if not isinstance(o, dict) or not isinstance(o.get("format"), str):
        return False
    if o["format"] in (SCOPE_REQUEST, SCOPE_DECISION):
        return True
    m = _SCOPE_FMT.match(o["format"])
    return bool(m) and int(m.group(2)) > 3 and isinstance(o.get("features"), list) and "loops" in o["features"]
SCOPE_REQ = re.compile(r"^req-[a-z0-9][a-z0-9-]{0,29}-[0-9a-f]{24}\Z", re.A)
SCOPE_DNAME = re.compile(r"^(req-[a-z0-9][a-z0-9-]{0,29}-[0-9a-f]{24})\.status-([a-z0-9][a-z0-9-]{0,39})-([0-9a-f]{8})\.json\Z", re.A)
SCOPE_PERSON = re.compile(r"^[A-Za-z0-9_.-]{1,80}\Z", re.A)
SCOPE_NOTE = ("Scope records are a loop's list, written by Flightdeck and flightdeck loop. This lists them and checks their format "
              "and names; it doesn't check what they ask or work out a loop's items. For a loop's items, counts, approval and "
              "anything held, run flightdeck loop read.")


def scope_loop(l):
    """PF.loop's cleanLoop: {"process", "run", "step"} and nothing else, each as String() reads it, or None."""
    if not isinstance(l, dict) or len(l) != 3:
        return None
    p, r, st = (js_String(l.get(k, _scope_MISSING)) for k in ("process", "run", "step"))
    ok = (re.match(r"^[a-z0-9][a-z0-9-]{0,59}\Z", p, re.A) and re.match(r"^[a-z0-9-]{1,40}\Z", r, re.I | re.A)
          and re.match(r"^[a-z0-9][a-z0-9-]{0,59}\Z", st, re.I | re.A))
    return {"process": l.get("process"), "run": l.get("run"), "step": l.get("step")} if ok else None

# 3.0.1: a scope request's body as PF.loop.cleanRequest reads it (its observation, changes and planned children), so the first
# refusal reason is the app's. What they ask (a loop's items) is still worked out only by flightdeck loop read.
SCOPE_LIMITS = {"title": 200, "reason": 300, "query": 500, "generation": 80, "errors": 20, "error": 200, "changes": 500, "inputs": 40, "input": 240, "seen": 50, "candidates": 50}
SCOPE_CONTROL = re.compile("[\u0000-\u001f\u007f\u2028\u2029]")
# JavaScript's \s: JS_WS and the line terminators.
SCOPE_JS_SPACE = set(JS_WS + "\n\r\u2028\u2029")
SCOPE_ISO = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(?:Z|[+-](\d{2}):(\d{2}))\Z", re.A)
SCOPE_FEED = re.compile(r"^[a-z0-9][a-z0-9_.-]{0,59}\Z", re.A)
SCOPE_KINDS = {"jira.issue": {"id": re.compile(r"^[0-9]{1,18}\Z", re.A), "key": re.compile(r"^[A-Z][A-Z0-9_]{0,29}-[1-9][0-9]{0,8}\Z", re.A)},
               "item": {"id": None, "key": re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,39}\Z", re.A)}}
SCOPE_OPS = ["add", "exclude", "restore", "owner", "exception", "withdraw", "choose", "plan", "start", "approve", "send-back", "resolve"]
SCOPE_ACTIONS = ["start", "approve", "send-back", "resolve"]
SCOPE_CHANGE_KEYS = ["op", "item", "reason", "owner", "approver", "onBehalf", "as", "all", "run", "attempt", "candidates", "record", "outcome"]
JS_OBJECT_NAMES = {"constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
                   "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString", "prototype"}
_scope_MISSING = object()


def js_slice(s, n):
    """String(s).slice(0, n), counted in UTF-16 code units."""
    b = s.encode("utf-16-le", "surrogatepass")[:2 * n]
    return b.decode("utf-16-le", "surrogatepass")


def js_String(v):
    """JavaScript's String(v) for a value read from JSON (undefined when the key is missing)."""
    if v is _scope_MISSING:
        return "undefined"
    if v is None:
        return "null"
    if isinstance(v, dict):
        return "[object Object]"
    if isinstance(v, list):
        return ",".join("" if x is None else js_String(x) for x in v)
    return js_str(v)


def _scope_sq(k):
    return '"' + js_slice(str(k), 70) + '"'


def _scope_whole(v):
    return _num(v) and math.isfinite(v) and math.floor(v) == v and 0 <= v <= 1e6


def _scope_reserved(k):
    return k in JS_OBJECT_NAMES


def _scope_sline(v, mx, what, errors, opt=False):
    """loop.js line(): text of at most mx, without control characters ('' when optional and left out, None when refused)."""
    if v is None and opt:
        return ""
    if not isinstance(v, str) or (not opt and not js_trim(v)):
        errors.append(what + " is text.")
        return None
    if js_len(v) > mx:
        errors.append(what + " is " + str(js_len(v)) + " characters; the most is " + str(mx) + ".")
        return None
    if SCOPE_CONTROL.search(v):
        errors.append(what + " has a line break or another control character.")
        return None
    return v


def _scope_iso_ok(v):
    """ISO and Date.parse as V8 reads them: month 1-12, day 1-31, 24:00 only on the hour, offsets under 24:00."""
    m = SCOPE_ISO.match(v) if isinstance(v, str) else None
    if not m:
        return False
    mo, dd, hh, mi = int(m.group(2)), int(m.group(3)), int(m.group(4)), int(m.group(5))
    ss, ms = int(m.group(6) or 0), int(m.group(7) or 0)
    if not (1 <= mo <= 12 and 1 <= dd <= 31 and mi <= 59 and ss <= 59 and (hh < 24 or (hh == 24 and mi == 0 and ss == 0 and ms == 0))):
        return False
    return m.group(8) is None or (int(m.group(8)) <= 23 and int(m.group(9)) <= 59)


def _scope_ipv4_part(t):
    """The URL parser's IPv4 number: 0x hex (empty is 0), a leading 0 octal, else decimal; None when it isn't one."""
    if t[:2] in ("0x", "0X"):
        return 0 if t[2:] == "" else int(t[2:], 16) if re.match(r"^[0-9A-Fa-f]+\Z", t[2:], re.A) else None
    if len(t) > 1 and t[0] == "0":
        return int(t, 8) if re.match(r"^[0-7]+\Z", t, re.A) else None
    return int(t) if re.match(r"^[0-9]+\Z", t, re.A) else None


class _ScopeUnchecked(str):
    """A link this check doesn't judge, kept apart from the errors: never a reason to read or refuse a record."""


SCOPE_IDN = "idn"


def _scope_http_link(v):
    """loop.js httpLink: absolute http(s), a host, no spaces or control characters, and a host the URL parser takes. A host
    with an xn-- label gives SCOPE_IDN: whether the URL parser takes an international domain name rests on Unicode's IDNA
    tables (UTS #46), which this check doesn't have, so it doesn't judge one."""
    if not isinstance(v, str) or js_len(v) > 2048 or SCOPE_CONTROL.search(v) or any(c in SCOPE_JS_SPACE for c in v):
        return False
    m = re.match(r"^https?://([A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)(?::([0-9]{1,5}))?(?:[/?#][\x21-\x7e]*)?\Z", v, re.A)
    if not m or re.search(r"[<>\"'`\\]", v):
        return False
    if m.group(2) is not None and not (1 <= int(m.group(2)) <= 65535):
        return False
    host = m.group(1)
    if re.match(r"^[0-9.]+\Z", host, re.A):
        return bool(re.match(r"^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])\Z", host, re.A))
    # The URL parser reads a host that ends in a number (a last label of digits, or 0x and hex) as an IPv4 address, and
    # refuses one that isn't (https://foo.09/: 09 isn't octal).
    parts = host.split(".")
    last = parts[-1]
    if not (re.match(r"^[0-9]+\Z", last, re.A) or (last[:2] in ("0x", "0X") and re.match(r"^[0-9A-Fa-f]*\Z", last[2:], re.A))):
        return SCOPE_IDN if any(l[:4].lower() == "xn--" for l in parts) else True
    nums = [_scope_ipv4_part(t) for t in parts]
    if len(parts) > 4 or any(n is None for n in nums) or any(n > 255 for n in nums[:-1]) or nums[-1] >= 256 ** (5 - len(parts)):
        return False
    return True


def _scope_item(it, errors, where, kind):
    K = SCOPE_KINDS.get(kind)
    if not K["id"]:
        if not isinstance(it, dict):
            errors.append(where + ' is {"key": "staging", "title": "...", "link": "https://..."}.')
            return None
        out = {"key": "", "title": ""}
        for k in js_keys(it):
            if k not in ("key", "title", "link"):
                errors.append(where + " has " + _scope_sq(k) + "; an item has key, title and link.")
        if not isinstance(it.get("key"), str) or not K["key"].match(it["key"]):
            errors.append(where + ': "key" is 1 to 40 letters, digits, hyphens or underscores, starting with a letter or digit, like staging.')
        elif _scope_reserved(it["key"]):
            errors.append(where + ': "key" ' + _scope_sq(it["key"]) + " is a name Flightdeck keeps for itself; use another.")
        else:
            out["key"] = it["key"]
        _scope_sline(it.get("title"), SCOPE_LIMITS["title"], where + ' "title"', errors, True)
        if it.get("link") is not None and it.get("link") != "":
            ok = _scope_http_link(it["link"])
            if ok == SCOPE_IDN:
                errors.append(_ScopeUnchecked(where + ' "link"'))
            elif not ok:
                errors.append(where + ': "link" is an http or https address of at most 2,048 characters, like https://example.com/.')
        return out
    if not isinstance(it, dict):
        errors.append(where + ' is {"id": "10042", "key": "ABC-101", "title": "..."}.')
        return None
    out = {"id": "", "key": ""}
    for k in js_keys(it):
        if k not in ("id", "key", "title", "status", "assignee"):
            errors.append(where + " has " + _scope_sq(k) + "; an item has id, key, title, status and assignee.")
    if it.get("id") is not None and it.get("id") != "":
        if not isinstance(it["id"], str) or not K["id"].match(it["id"]):
            errors.append(where + ': "id" is the issue\'s id, digits only, like "10042".')
        else:
            out["id"] = it["id"]
    if not isinstance(it.get("key"), str) or not K["key"].match(it["key"]):
        errors.append(where + ': "key" is an issue key, like ABC-101.')
    else:
        out["key"] = it["key"]
    _scope_sline(it.get("title"), SCOPE_LIMITS["title"], where + ' "title"', errors, True)
    for k in ("status", "assignee"):
        _scope_sline(it.get(k), 80, where + " " + _scope_sq(k), errors, True)
    return out


def _scope_observation(o, errors, kind):
    K = SCOPE_KINDS[kind]
    keys = ["source", "generation", "query", "observedAt", "items", "reported", "fetched", "complete", "errors"]
    if not isinstance(o, dict):
        errors.append("The observation is a JSON object with source, generation, query, observedAt, items, reported, fetched, complete and errors.")
        return
    for k in js_keys(o):
        if k not in keys:
            errors.append("The observation has " + _scope_sq(k) + ", which an observation doesn't have. It has: " + ", ".join(keys) + ".")
    src = o.get("source")
    if not K["id"]:
        if not isinstance(src, dict) or not isinstance(src.get("feed"), str) or not SCOPE_FEED.match(src["feed"]) or any(k not in ("feed", "site", "account") for k in src):
            errors.append('"source" is {"feed": "<the loop\'s source: id>", "site": "...", "account": "..."} (site and account when the feed has them).')
        else:
            for k in ("site", "account"):
                if src.get(k) is not None:
                    _scope_sline(src[k], 200, '"source" ' + k, errors)
    elif not isinstance(src, dict) or src.get("system") != "jira" or any(k not in ("system", "site") for k in src):
        errors.append('"source" is {"system": "jira", "site": "<its address>"}.')
    elif src.get("site") is not None:
        _scope_sline(src["site"], 200, '"source" site', errors)
    _scope_sline(o.get("generation"), SCOPE_LIMITS["generation"], '"generation"', errors)
    _scope_sline(o.get("query"), SCOPE_LIMITS["query"], '"query"', errors, not K["id"])
    if not _scope_iso_ok(o.get("observedAt")):
        errors.append('"observedAt" is a date and time with its zone, like 2026-11-07T09:42:00Z.')
    if not _scope_whole(o.get("reported")):
        errors.append(_scope_sq("reported") + " is a whole number.")
    if not _scope_whole(o.get("fetched")):
        errors.append(_scope_sq("fetched") + " is a whole number.")
    if not isinstance(o.get("complete"), bool):
        errors.append('"complete" is true or false: whether every page of the search was read.')
    errs = o.get("errors")
    if not isinstance(errs, list) or len(errs) > SCOPE_LIMITS["errors"]:
        errors.append('"errors" is a list of at most ' + str(SCOPE_LIMITS["errors"]) + " messages ([] when none).")
    else:
        for i, e in enumerate(errs):
            _scope_sline(e, SCOPE_LIMITS["error"], '"errors" ' + str(i + 1), errors)
    items = o.get("items")
    if not isinstance(items, list):
        errors.append('"items" is a list of the items found.')
    elif len(items) > 500:
        errors.append("An observation holds at most 500 items; this one has " + str(len(items)) + ". Nothing is cut: narrow the search or raise max: within the limit.")
    else:
        seen_keys, seen_ids = set(), set()
        for i, it in enumerate(items):
            c = _scope_item(it, errors, "Item " + str(i + 1), kind)
            if c is None:
                continue
            if K["id"] and not c["id"]:
                errors.append("Item " + str(i + 1) + ": an observation gives each issue's \"id\".")
            if c["key"] in seen_keys or (c.get("id") and c["id"] in seen_ids):
                errors.append("Item " + str(i + 1) + " (" + c["key"] + ") is listed twice.")
                continue
            seen_keys.add(c["key"])
            if c.get("id"):
                seen_ids.add(c["id"])


def _scope_changes(lst, errors, kind):
    if lst is None:
        return
    if not isinstance(lst, list) or len(lst) > SCOPE_LIMITS["changes"]:
        errors.append('"changes" is a list of at most ' + str(SCOPE_LIMITS["changes"]) + " changes.")
        return
    added = set()
    for i, ch in enumerate(lst):
        where = "Change " + str(i + 1)
        op = ch.get("op") if isinstance(ch, dict) else None
        if not isinstance(op, str) or op not in SCOPE_OPS:
            errors.append(where + " is {\"op\": " + " | ".join(_scope_sq(x) for x in SCOPE_OPS) + ", \"item\": {...}}.")
            continue
        for k in js_keys(ch):
            if (k not in SCOPE_CHANGE_KEYS or (k == "all" and not (op == "start" and ch.get("all") is True)) or (k in ("run", "candidates") and op != "choose")
                    or (k == "attempt" and op not in ("choose", "plan")) or (k == "record" and op not in ("plan", "resolve")) or (k == "outcome" and op != "resolve")):
                errors.append(where + " has " + _scope_sq(k) + ".")
        if op in SCOPE_ACTIONS:
            if op == "start":
                if _scope_item(ch.get("item"), errors, where + " item", kind) is None:
                    continue
            elif ch.get("item") is not None:
                errors.append(where + ": " + _scope_sq(op) + " names no item.")
            if op == "resolve":
                if not isinstance(ch.get("record"), str) or not SCOPE_REQ.match(ch["record"]):
                    errors.append(where + ': "record" is the id of the request whose outcome was recorded two ways.')
                if ch.get("outcome") not in ("applied", "refused") or not isinstance(ch.get("outcome"), str):
                    errors.append(where + ': "outcome" is "applied" or "refused": what happened.')
            if not isinstance(ch.get("as"), str) or not SCOPE_PERSON.match(ch["as"]):
                errors.append(where + ': "as" is the ID from people.json of the person who asks.')
            if ch.get("reason") is not None:
                _scope_sline(ch["reason"], SCOPE_LIMITS["reason"], where + ' "reason"', errors, True)
            continue
        it = _scope_item(ch.get("item"), errors, where + " item", kind)
        if it is None:
            continue
        if op == "add" and it["key"]:
            if it["key"] in added:
                errors.append(where + " adds " + it["key"] + " again; each item is added once.")
                continue
            added.add(it["key"])
        if op in ("exclude", "exception"):
            _scope_sline(ch.get("reason"), SCOPE_LIMITS["reason"], where + ' "reason"', errors)
        elif ch.get("reason") is not None:
            _scope_sline(ch["reason"], SCOPE_LIMITS["reason"], where + ' "reason"', errors, True)
        if op == "plan":
            if not _scope_whole(ch.get("attempt")) or ch["attempt"] < 1 or ch["attempt"] > 999:
                errors.append(where + ': "attempt" is the attempt the plans are for.')
            if not isinstance(ch.get("record"), str) or not SCOPE_REQ.match(ch["record"]):
                errors.append(where + ': "record" is the id of the plan chosen.')
        if op == "choose":
            if not isinstance(ch.get("run"), str) or not re.match(r"^[a-z0-9-]{1,40}\Z", ch["run"], re.I | re.A):
                errors.append(where + ': "run" is the id of the story\'s run that counts.')
            if not _scope_whole(ch.get("attempt")) or ch["attempt"] < 1 or ch["attempt"] > 999:
                errors.append(where + ': "attempt" is the attempt the runs were started for.')
            cands = ch.get("candidates")
            if not isinstance(cands, list) or not 2 <= len(cands) <= SCOPE_LIMITS["candidates"] or not all(isinstance(v, str) and re.match(r"^[a-z0-9-]{1,40}\Z", v, re.I | re.A) for v in cands):
                errors.append(where + ': "candidates" are the ids of the competing runs it chose among (2 to ' + str(SCOPE_LIMITS["candidates"]) + ").")
        if op == "owner" and ch.get("owner") != "" and (not isinstance(ch.get("owner"), str) or not SCOPE_PERSON.match(ch["owner"])):
            errors.append(where + ': "owner" is a person\'s ID from people.json, or "" for none.')
        if op == "exception":
            if not isinstance(ch.get("approver"), str) or not SCOPE_PERSON.match(ch["approver"]):
                errors.append(where + ': "approver" is the person\'s ID from people.json who approved it.')
            if ch.get("onBehalf") is not None and not isinstance(ch.get("onBehalf"), bool):
                errors.append(where + ': "onBehalf" is true or false.')


def _scope_children(kids, errors, kind):
    if not isinstance(kids, list):
        errors.append("its children isn't a list")
        return
    for i, k in enumerate(kids):
        it = _scope_item(k.get("item"), errors, "child " + str(i + 1), kind) if isinstance(k, dict) else None
        ins = k.get("inputs") if isinstance(k, dict) else None
        if (it is None or not _scope_whole(k.get("attempt")) or k["attempt"] < 1 or not isinstance(ins, dict) or len(ins) > SCOPE_LIMITS["inputs"]
                or any(_scope_reserved(n) or not isinstance(ins[n], str) or js_len(ins[n]) > SCOPE_LIMITS["input"] for n in ins)
                or (k.get("owner", _scope_MISSING) != "" and not SCOPE_PERSON.match(js_String(k.get("owner", _scope_MISSING))))):
            errors.append("child " + str(i + 1) + " isn't a planned child")

def scope_verdict(o, name):
    """scope_why, and the first link it didn't judge (an international domain name), as the note an assistant reads."""
    unchecked = []
    kind, needs, why = scope_why(o, name, unchecked)
    return kind, needs, why, (unchecked[0] + ": an international domain name; Flightdeck decides whether it reads") if unchecked else ""


def scope_why(o, name, unchecked=None):
    """Why a scope record can't be read (PF.loop.cleanFile), or "": its envelope, id, name and loop, and a request's
    observation, changes and planned children (3.0.1), in the app's words and order. What they ask isn't worked out here
    (see SCOPE_NOTE)."""
    dec = isinstance(o.get("format"), str) and o["format"].startswith("flightdeck-plan-status/")
    what, fam = ("decision", "flightdeck-plan-status") if dec else ("request", "flightdeck-plan")
    v = judge(fam, o)
    if not v["ok"]:
        return v["kind"], v.get("needs") or "", ("is a scope " + what + " made with a newer Flightdeck. " + ("Needs Flightdeck " + v["needs"] + "." if v["needs"] else "Needs a newer Flightdeck.")) if v["kind"] == "newer" else v["why"]
    if (v["major"] != 3 and not (v["major"] == 4 and not dec)) or "loops" not in (o.get("features") or []):
        return "malformed", "", "isn't a scope " + what + " (it doesn't name the loops feature)"
    if v["major"] == 4 and "living-runs" not in (o.get("features") or []):
        return "malformed", "", "isn't a 4.0 scope request (it doesn't name the living-runs feature)"
    seen = o.get("seen")
    seen_ok = isinstance(seen, list) and len(seen) <= 50
    if dec:
        m = SCOPE_DNAME.match(name)
        if not m or m.group(1) != o.get("proposal"):
            return "malformed", "", "is a scope decision whose name doesn't say its request"
        bad_loop = scope_loop(o.get("loop")) is None
        if o.get("op") not in ("accept", "keep", "applied", "refused"):
            return "malformed", "", "is a scope decision that isn't accept, keep, applied or refused"
        items = o.get("items")
        if not isinstance(items, list) or (not items and o.get("op") in ("accept", "keep")) or len(items) > 500 or not all(isinstance(x, str) and js_len(x) <= 80 for x in items):
            return "malformed", "", "is a scope decision without its items"
        if not seen_ok or not all(isinstance(x, str) for x in seen):
            return "malformed", "", "is a scope decision without what it saw (its seen is at most 50 records)"
        if not isinstance(o.get("by"), str) or not SCOPE_PERSON.match(o["by"]):
            return "malformed", "", "is a scope decision without who made it"
        if bad_loop:
            return "malformed", "", "is a scope decision that isn't in its format: \"loop\" is {\"process\": \"<checklist>\", \"run\": \"<run id>\", \"step\": \"<the loop step's id>\"}."
        if o.get("resolver") is not None and not (isinstance(o["resolver"], str) and SCOPE_REQ.match(o["resolver"])):
            return "malformed", "", "is a scope decision that isn't in its format: its resolver isn't a request id"
        return "", "", ""
    if not isinstance(o.get("id"), str) or not SCOPE_REQ.match(o["id"]):
        return "malformed", "", "is a scope request without a request id"
    if not name.startswith(o["id"]):
        return "malformed", "", "is a scope request whose name isn't its id"
    if o.get("format") == SCOPE_REQUEST4 and (not isinstance(o.get("head"), str) or (o["head"] != "" and not SCOPE_HEAD.match(o["head"]))):
        return "malformed", "", "is a 4.0 scope request without the parent head it saw (head is an application id, or \"\" before the first)"
    if o.get("kind") is not None and o.get("kind") not in ("jira.issue", "item"):
        return "malformed", "", "is a scope request for items of kind " + js_string(js_slice(js_String(o["kind"]), 40)) + ", which this copy of Flightdeck doesn't know"
    kind = "jira.issue" if o.get("kind") is None else o["kind"]
    errors = []
    if scope_loop(o.get("loop")) is None:
        errors.append("\"loop\" is {\"process\": \"<checklist>\", \"run\": \"<run id>\", \"step\": \"<the loop step's id>\"}.")
    if o.get("observation") is not None:
        _scope_observation(o["observation"], errors, kind)
    _scope_changes(o.get("changes"), errors, kind)
    if not seen_ok or not all(isinstance(x, str) and (SCOPE_REQ.match(x) or SCOPE_DNAME.match(x + ".json")) for x in seen):
        errors.append("its seen isn't a list of scope records")
    _scope_children(o.get("children"), errors, kind)
    if unchecked is not None:
        unchecked.extend(e for e in errors if isinstance(e, _ScopeUnchecked))
    errors = [e for e in errors if not isinstance(e, _ScopeUnchecked)]
    if errors:
        return "malformed", "", "is a scope request that isn't in its format: " + errors[0]
    return "", "", ""


def plan_family(o):
    """Which of the two a file in proposals/ is (PF.plans.familyOf): its format's family, else its kind."""
    f = o.get("format")
    m = re.match(r"^([a-z][a-z0-9-]{1,59})/([1-9]\d{0,3})\Z", f, re.A) if isinstance(f, str) else None
    if m and m.group(1) in ("flightdeck-plan", "flightdeck-plan-status"):
        return m.group(1)
    if o.get("kind") == "status":
        return "flightdeck-plan-status"
    if o.get("kind") == "plan":
        return "flightdeck-plan"
    return ""


def newer_why(info, needs):
    """The app's words for a version a newer Flightdeck wrote (PF.publish.newerOf)."""
    if not needs:
        return NEWER
    v = info.get("version")
    label = "v" + js_number(js_num(v)) if js_num(v) is not None else "This version"
    return label + " needs Flightdeck " + needs + ". This copy shows it but won't run it. Open the team folder's own flightdeck.html."


PUBLICATION_FORMAT2 = "preflight-publication/2"
HEX64 = re.compile(r"^[0-9a-f]{64}\Z")


def sha(data):
    return hashlib.sha256(data).hexdigest()


HASH8 = re.compile(r"^[0-9a-f]{8}\Z")
PIN_STEP = re.compile(r"^[a-z0-9][a-z0-9-]{0,59}\Z", re.I | re.A)


def child_pin_ok(p):
    """PF.pins.childOk: { process, version, folder, mapHash, typesHash }, the folder numbered as the version."""
    if not isinstance(p, dict) or set(p) - {"process", "version", "folder", "mapHash", "typesHash"}:
        return False
    v, f = p.get("version"), p.get("folder")
    m = re.match(r"^v(\d+)-[a-z0-9]+\Z", f, re.A) if isinstance(f, str) else None
    return (isinstance(p.get("process"), str) and bool(re.match(r"^[a-z0-9][a-z0-9-]{0,59}\Z", p["process"])) and _whole(v)
            and 1 <= js_num(v) <= 9007199254740991 and bool(m) and float(m.group(1)) == js_num(v) and isinstance(p.get("mapHash"), str) and bool(HASH8.match(p["mapHash"]))
            and isinstance(p.get("typesHash"), str) and bool(HASH8.match(p["typesHash"])))


def skill_pin_ok(p):
    if not isinstance(p, dict) or set(p) - {"name", "version"}:
        return False
    n, v = p.get("name"), p.get("version")
    return isinstance(n, str) and 1 <= len(n) <= 80 and n.strip(JS_WS) == n and not re.search(r"[\x00-\x1f]", n) and isinstance(v, str) and bool(re.match(jsre(r"^\S{1,40}\Z"), v, re.A))


def pins_ok(pins):
    """PF.pins.shapeOk: { children: { <step>: pin }, skills: { <step>: { name, version } } }."""
    if not isinstance(pins, dict) or set(pins) - {"children", "skills"}:
        return False
    c, k = pins.get("children", {}), pins.get("skills", {})
    if not isinstance(c, dict) or not isinstance(k, dict):
        return False
    return all(PIN_STEP.match(s) and child_pin_ok(p) for s, p in c.items()) and all(PIN_STEP.match(s) and skill_pin_ok(p) for s, p in k.items())


def pins_problem(info, parsed):
    """PF.publish's pinsProblem: a /2 version's pins must be exactly what its version: and skillVersion: lines say."""
    pins = info["payload"]["pins"]
    want, have = {"children": {}, "skills": {}}, {"children": {}, "skills": {}}
    for st in parsed["steps"]:
        f = st["fields"]
        if st["type"] in ("run.process", "for.each") and "version" in f:
            want["children"][st["id"]] = {"process": f.get("process"), "version": _jsint(f["version"].strip(JS_WS)) if re.match(r"^\d+$", f["version"].strip(JS_WS), re.A) else f["version"]}
        if st["type"] == "run.skill" and "skillVersion" in f:
            want["skills"][st["id"]] = {"name": (f.get("skill") or "").strip(JS_WS), "version": f["skillVersion"].strip(JS_WS)}
    for k, p in pins.get("children", {}).items():
        have["children"][k] = {"process": p.get("process"), "version": p.get("version")}
    for k, p in pins.get("skills", {}).items():
        have["skills"][k] = p
    return "" if have == want else "Its pins don't match its checklist. Edited by hand."


def payload_ok(info):
    """Whether a /2 version's payload is one this copy checks (PF.publish: no extensions yet)."""
    p = info.get("payload")
    if not isinstance(p, dict) or set(p.keys()) - {"map", "types", "images", "extensions", "pins"}:
        return False
    if not all(isinstance(p.get(k), dict) for k in ("images", "extensions", "pins")):
        return False
    if not all(isinstance(p.get(k), str) and HEX64.match(p[k]) for k in ("map", "types")):
        return False
    if not all(isinstance(v, str) and HEX64.match(v) for v in p["images"].values()) or p["extensions"]:
        return False
    return pins_ok(p["pins"])


def payload_needs(info):
    a = _semver(info.get("app"))
    return "%d.%d" % (a[0], a[1]) if a and a[0] >= 2 else "2.0"


def check_publication(folder, name, read=read_text, rbytes=None):
    """rbytes: a file's bytes by path, or None when it isn't there: given, nothing is read from disk (a pack's version is
    checked from its packed bytes in memory, so the pack checker never writes a file)."""
    rb = rbytes or read_bytes
    files = {n: read(os.path.join(folder, n)) for n in ("map.md", "types.json", "publication.json")}
    if files["publication.json"] is None:
        return "syncing", "publication.json hasn't arrived", None
    try:
        info = json.loads(files["publication.json"], parse_int=_jsint, parse_constant=_no_constant)
    except ValueError:
        return "damaged", "publication.json is unreadable", None
    if not isinstance(info, dict):
        return "damaged", "publication.json isn't a publication record", None
    two = info.get("format") == PUBLICATION_FORMAT2
    if info.get("format") != PUBLICATION_FORMAT or info.get("features") is not None:
        v = judge("preflight-publication", info)
        if not v["ok"]:
            return "unusable", newer_why(info, v["needs"]), info
        if two and not payload_ok(info):
            return "unusable", newer_why(info, payload_needs(info)), info
    if files["map.md"] is None or files["types.json"] is None:
        return "syncing", "some files haven't arrived", info
    if text_hash(files["map.md"]) != info.get("mapHash") or text_hash(files["types.json"]) != info.get("typesHash"):
        return "damaged", "files don't match their publication record (still syncing, or edited by hand)", info
    if two:
        p = info["payload"]
        if sorted((info.get("images") or {}).keys()) != sorted(p["images"].keys()):
            return "unusable", "Its screenshots don't match its payload. Edited by hand.", info
        # The payload is over the exact bytes on disk, before any byte-order mark is dropped.
        if sha(rb(os.path.join(folder, "map.md"))) != p["map"] or sha(rb(os.path.join(folder, "types.json"))) != p["types"]:
            return "damaged", "files don't match their publication record (still syncing, or edited by hand)", info
    # A staged version (2.1) lives under staged/ and only test runs use it: never a version here (PF.publish.verify).
    if isinstance(info.get("features"), list) and "staged" in info["features"]:
        return "unusable", "It's a staged version, which only test runs use. Edited by hand: a stage belongs under staged/.", info
    m = re.match(r"^v(\d+)-[a-z0-9]+\Z", name, re.A)
    if info.get("folder") != name or not m or int(m.group(1)) != info.get("version"):
        return "damaged", "folder name doesn't match the publication record", info
    try:
        types = json.loads(files["types.json"], parse_int=_jsint, parse_constant=_no_constant)
    except ValueError:
        return "damaged", "types.json is unreadable", info
    if not isinstance(types, dict):
        return "damaged", "types.json doesn't hold step types", info
    try:
        why = unrunnable(files["map.md"], types)
    except (TypeError, AttributeError, KeyError, ValueError):
        # A hand-written types.json can hold anything; the app reports a type it can't read rather than failing.
        why = NEWER + " A step type in it can't be read."
    if why:
        return "unusable", why, info
    # What a version uses must be what its record lists: a /1 version holds no 2.0 feature (PF.publish.verify).
    listed2 = info.get("features") if two and isinstance(info.get("features"), list) else []
    unlisted2 = [f for f in features(parse_map(files["map.md"]), types) if f not in listed2]
    if unlisted2:
        return "unusable", "It uses %s, which its publication record doesn't list. Edited by hand." % ", ".join(unlisted2), info
    if two:
        bad = pins_problem(info, parse_map(files["map.md"]))
        if bad:
            return "unusable", bad, info
    listed = info.get("images") if isinstance(info.get("images"), dict) else {}
    unlisted = [src for src in shot_sources(parse_map(files["map.md"])) if src not in listed]
    if unlisted:
        return "unusable", "A screenshot it shows isn't in its publication record (%s). Edited by hand." % unlisted[0], info
    for src, want in (info.get("images") or {}).items():
        path = os.path.join(folder, *src.split("/"))
        if rbytes is not None:
            data = rbytes(path)
            if data is None:
                return "syncing", "screenshot %s hasn't arrived" % src, info
        else:
            if not os.path.isfile(path):
                return "syncing", "screenshot %s hasn't arrived" % src, info
            with open(path, "rb") as f:
                data = f.read()
        if fnv(data) != want or (two and sha(data) != info["payload"]["images"].get(src)):
            return "damaged", "screenshot %s doesn't match its record" % src, info
    return "complete", "", info


# Skills: the one verdict for a skill name (PF.skills.resolve), ported. test/skills-parity.test.js runs a generated matrix of
# legacy files and revisions through the app, flightdeck skill register and this checker, and fails on any difference.
REG_PATH = re.compile(r"^skill-registrations/([^/]+)/(sk-[a-z0-9]{8})\.([1-9]\d{0,5})\.([A-Za-z0-9_-]{1,40})\.json\Z", re.A)
STEP_ID = re.compile(r"^[A-Za-z0-9_-]{1,60}\Z")
SKILL_BLOCKS = ["legacy-unreadable", "legacy-refused", "name-mismatch", "revision-refused", "revisions-unlisted", "review"]
MAX_SKILLS = 500


def _str(v, n):
    return v.strip(JS_WS)[:n] if isinstance(v, str) else ""


def js_num(v):
    """A JSON number as JavaScript holds it (a finite double), or None: not a number, a bool, NaN, or out of range."""
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    try:
        f = float(v)
    except OverflowError:
        return None
    return f if math.isfinite(f) else None


def _whole(v):
    f = js_num(v)
    return f is not None and f.is_integer()


def _newer_text(v):
    return "made with a newer Flightdeck. " + ("Needs Flightdeck " + v["needs"] + "." if v["needs"] else "Needs a newer Flightdeck.")


def check_registration(rel, o, digest):
    """PF.skills.checkV2: {"name", "id", "rev", "sha"} or {"why"}."""
    if not isinstance(o, dict):
        return {"why": "must be a JSON object"}
    v = judge("flightdeck-skill", o)
    if not v["ok"]:
        return {"why": _newer_text(v) if v["kind"] == "newer" else "isn't a skill registration this copy reads"}
    if v["major"] != 2:
        return {"why": "isn't a Flightdeck 2.0 registration (format flightdeck-skill/2). Register skills with flightdeck skill register."}
    m, name, imp, errors, mismatch = REG_PATH.match(rel), _str(o.get("name"), 80), o.get("implements"), [], False
    if not m:
        errors.append("its file name isn't skill-registrations/<name>/<id>.<rev>.<window>.json")
    else:
        if m.group(1) != name:
            errors.append("it's in the folder for " + m.group(1))
            mismatch = True
        if m.group(2) != o.get("id") or not _whole(o.get("rev")) or int(m.group(3)) != o.get("rev"):
            errors.append("its file name doesn't say its id and revision")
            mismatch = mismatch or m.group(2) != o.get("id")
    if not name:
        errors.append('needs a "name"')
    if not isinstance(o.get("id"), str) or not re.match(r"^sk-[a-z0-9]{8}\Z", o["id"]):
        errors.append('"id" must be sk- and 8 letters or numbers')
    rev, seen = o.get("rev"), o.get("seen")
    if not _whole(rev) or rev < 1 or rev > 999999:
        errors.append('"rev" must be a revision number from 1')
    if not (seen is None or (_whole(seen) and seen >= 1 and _whole(rev) and seen < rev)):
        errors.append('"seen" must be the revision it replaced, or null')
    pin = None
    if isinstance(imp, dict) and not set(imp) - {"process", "folder", "mapHash", "typesHash"} and isinstance(imp.get("folder"), str):
        n = re.match(r"^v(\d+)-", imp["folder"], re.A)
        pin = dict(imp, version=_jsint(n.group(1))) if n else None
    if not pin or not child_pin_ok(pin):
        errors.append('"implements" must name the exact version: { process, folder, mapHash, typesHash }')
    st = o.get("steps")
    if st is not None:
        ok = isinstance(st, list) and all(isinstance(x, str) for x in st)
        steps = [x.strip(JS_WS) for x in st if isinstance(x, str) and x.strip(JS_WS)] if isinstance(st, list) else []
        if not ok or not steps or len(steps) != len(st) or len(steps) > 200 or not all(STEP_ID.match(x) for x in steps):
            errors.append('"steps" must be a list of step IDs, or left out for the whole process')
    if errors:
        out = {"why": "; ".join(errors)}
        if mismatch:
            out["mismatch"] = True
            if name:
                out["named"] = name
        return out
    return {"name": name, "id": o["id"], "rev": int(rev), "sha": digest}


def check_legacy(o, file):
    """PF.skills.check, as far as matching goes: {"tombstone"}, {"ok", "name"} or {"why"}."""
    if not isinstance(o, dict):
        return {"why": "must be a JSON object"}
    v = judge("flightdeck-skill", o)
    if not v["ok"]:
        return {"why": _newer_text(v) if v["kind"] == "newer" else "isn't a skill file this copy reads"}
    if v["major"] == 2:
        return {"why": "A Flightdeck 2.0 registration belongs in skill-registrations/. Register it with flightdeck skill register."}
    if o.get("implements") == "moved":
        return {"tombstone": True, "name": _str(o.get("name"), 80)}
    name, errors = _str(o.get("name"), 80), []
    if not name:
        errors.append('needs a "name"')
    if not re.match(r"^([a-z0-9][a-z0-9-]*)@v?(\d+)\Z", _str(o.get("implements"), 80), re.I | re.A):
        errors.append('"implements" must be <process>@<version>, like release@4')
    st = o.get("steps")
    if st is not None:
        lst = [x for x in st if isinstance(x, str)] if isinstance(st, list) else st.split(",") if isinstance(st, str) else []
        steps = [x.strip(JS_WS) for x in lst if x.strip(JS_WS)]
        if (not isinstance(st, (list, str))) or (isinstance(st, list) and len(lst) != len(st)) or not steps or not all(STEP_ID.match(x) for x in steps):
            errors.append('"steps" must be a list of step IDs, or left out for the whole process')
        if len(steps) > 200:
            errors.append('"steps" lists more than 200 steps')
    if errors:
        return {"why": "; ".join(errors), "name": name or file[:-5]}
    return {"ok": True, "name": name or file[:-5]}


def _legacy_file(x):
    """The name a legacy file's file name says (skills/<name>.json), or "" for a stand-in."""
    if x.get("unlisted"):
        return ""
    f = x.get("file") or ""
    f = f[len("skills/"):] if f.startswith("skills/") else f
    return f[:-5] if f.lower().endswith(".json") else f


def _legacy_recorded(x):
    """The name a readable legacy file or pointer records, or ""."""
    return (x.get("name") or "") if (x.get("tombstone") or x.get("ok")) else ""


def resolve_skill(name, legacy, revs):
    """PF.skills.resolve: the one verdict for a skill name."""
    kinds, reasons = [], []

    def add(k, why):
        if k not in kinds:
            kinds.append(k)
        reasons.append(why)
    valid = [r for r in revs if "why" not in r]
    unl = [r for r in revs if "why" in r and r.get("unlisted")]
    mis = [r for r in revs if "why" in r and not r.get("unlisted") and r.get("mismatch")]
    bad = [r for r in revs if "why" in r and not r.get("unlisted") and not r.get("mismatch")]
    misnamed = [x for x in legacy if _legacy_recorded(x) and _legacy_file(x) and _legacy_recorded(x) != _legacy_file(x) and _legacy_recorded(x) != name]
    for x in misnamed:
        add("name-mismatch", "skills/" + _legacy_file(x) + ".json records the skill " + _legacy_recorded(x) + ", not " + _legacy_file(x) + ".")
    if mis:
        add("name-mismatch", "A revision filed for " + name + " doesn't say the name or id its file says: " + "; ".join(r["file"] + ": " + r["why"] for r in mis) + ".")
    tombs = [x for x in legacy if x.get("tombstone") and x not in misnamed]
    lok = [x for x in legacy if x.get("ok") and x not in misnamed]
    for x in legacy:
        if not x.get("tombstone") and not x.get("ok"):
            add("legacy-unreadable" if x.get("unreadable") else "legacy-refused", x["file"] + ": " + x["why"])
    if unl:
        add("revisions-unlisted", "Not every revision of " + name + " could be listed: " + "; ".join(r["why"] for r in unl) + " Until they all list, no revision of it, and no legacy file, is current.")
    if bad:
        add("revision-refused", "A revision of " + name + " can't be read here: " + "; ".join(r["file"] + ": " + r["why"] for r in bad) + ". Resolve it first; until then no revision is current.")
    top = None
    if valid:
        hi = max(r["rev"] for r in valid)
        at = sorted((r for r in valid if r["rev"] == hi), key=lambda r: r["file"])
        top = at[0]
        if len({r["sha"] for r in at}) > 1:
            add("review", "Needs review: two registrations of " + name + " at revision " + str(hi) + ".")
    if valid and lok:
        add("two", "Two registrations for " + name + "; keep one.")
    if not valid and tombs:
        add("arriving", name + " moved to skill-registrations/" + name + "/, and its registration is still arriving. Can't be matched yet.")
    status = "absent" if not legacy and not revs else "unmatched" if kinds else "current"
    source = None if status != "current" else "registration" if top else "legacy"
    return {"name": name, "status": status, "source": source, "rev": top["rev"] if source == "registration" else None,
            "kinds": kinds, "blocks": any(k in SKILL_BLOCKS for k in kinds), "why": " ".join(reasons), "file": top["file"] if top else None}


def _read_json(path):
    """(object, None), or (None, why) for a file that can't be read or isn't JSON; unreadable says which."""
    try:
        with open(path, "rb") as f:
            data = f.read()
    except OSError:
        return None, "couldn't be read", True, b""
    try:
        return json.loads(data.decode("utf-8"), parse_int=_jsint, parse_constant=_no_constant), None, False, data
    except (UnicodeDecodeError, ValueError):
        return None, "isn't valid JSON", False, data


def _list(path):
    """(names, None), ([], None) for a folder that isn't there, or ([], why) for one that can't be listed: never empty."""
    # os.path.lexists says False for a folder it couldn't stat too (EIO, EACCES); only "no such file" is absent.
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return [], None
    except OSError as e:
        return [], "couldn't be read (" + (e.strerror or str(e)) + ")."
    if stat.S_ISLNK(st.st_mode):
        return [], "is a link, which Flightdeck doesn't follow."
    try:
        return sorted(os.listdir(path)), None
    except OSError as e:
        return [], "couldn't be listed (" + (e.strerror or str(e)) + ")."


def _kind(path):
    """("link" | "dir" | "file" | "other" | "missing", None), or (None, why) when it can't be told: never taken for missing."""
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return "missing", None
    except OSError as e:
        return None, "couldn't be read (" + (e.strerror or str(e)) + ")."
    if stat.S_ISLNK(st.st_mode):
        return "link", None
    return ("dir" if stat.S_ISDIR(st.st_mode) else "file" if stat.S_ISREG(st.st_mode) else "other"), None


def skill_registrations(root):
    """Every skill name in skills/ and skill-registrations/, through resolve_skill, as the app matches them. What a listing
    can't show (a folder that can't be listed, a link, files past the first 500) holds the names it would name (PF.skills.held)."""
    legacy, revs, names = {}, {}, []

    def slot(n):
        if n not in names:
            names.append(n)
    sdir = os.path.join(root, "skills")
    found, legacy_unlisted = _list(sdir)
    if legacy_unlisted:
        legacy_unlisted = "skills/ " + legacy_unlisted
    kinds = {f: _kind(os.path.join(sdir, f)) for f in found if f.lower().endswith(".json")}
    # A file that can't be told from a folder is read as one that couldn't be read, never left out.
    files = [f for f in found if f in kinds and (kinds[f][1] or kinds[f][0] == "file" or (kinds[f][0] == "link" and os.path.isfile(os.path.join(sdir, f))))]
    dropped = files[MAX_SKILLS:]
    for f in files[:MAX_SKILLS]:
        o, why, unreadable, _ = (None, kinds[f][1], True, b"") if kinds[f][1] else _read_json(os.path.join(sdir, f))
        x = {"why": why, "unreadable": unreadable} if why else check_legacy(o, f)
        x["file"] = "skills/" + f
        # A file speaks for the name it records and the one its file name says (PF.skills.legacyFor).
        for n in dict.fromkeys([x.get("name") or f[:-5], f[:-5]]):
            legacy.setdefault(n, []).append(x)
            slot(n)
    rdir = os.path.join(root, "skill-registrations")
    marks, paths = {}, []

    def mark(n, why):
        marks.setdefault(n, []).append({"why": why, "unlisted": True, "file": "skill-registrations/" + n + "/"})
    found, regs_unlisted = _list(rdir)
    if regs_unlisted:
        regs_unlisted = "skill-registrations/ " + regs_unlisted
    for name in found:
        ndir = os.path.join(rdir, name)
        kind, why = _kind(ndir)
        if why:
            mark(name, "skill-registrations/" + name + " " + why)
            continue
        if kind == "link":
            mark(name, "skill-registrations/" + name + " is a link, which Flightdeck doesn't follow.")
            continue
        if kind != "dir":
            continue
        inside, why = _list(ndir)
        if why:
            mark(name, "skill-registrations/" + name + "/ " + why)
        for f in inside:
            if not f.lower().endswith(".json"):
                continue
            kind, why = _kind(os.path.join(ndir, f))
            if why:
                mark(name, "skill-registrations/" + name + "/" + f + " " + why)
            elif kind == "link":
                mark(name, "skill-registrations/" + name + "/" + f + " is a link, which Flightdeck doesn't follow.")
            elif kind == "file":
                paths.append("skill-registrations/" + name + "/" + f)
    paths.sort()
    for rel in paths[MAX_SKILLS:]:
        n = rel.split("/")[1]
        if not any(m["why"].endswith("a copy reads.") for m in marks.get(n, [])):
            mark(n, "skill-registrations/" + n + "/ has files past the %d registrations a copy reads." % MAX_SKILLS)
    for rel in paths[:MAX_SKILLS]:
        name = rel.split("/")[1]
        o, why, _, data = _read_json(os.path.join(root, *rel.split("/")))
        got = {"why": why} if why else check_registration(rel, o, sha(data))
        got["file"] = rel
        for n in dict.fromkeys(x for x in [got.get("name") or name, name, got.get("named")] if x):
            revs.setdefault(n, []).append(got)
            slot(n)
    for n, ms in marks.items():
        revs.setdefault(n, []).extend(ms)
        slot(n)
    for f in dropped:
        slot(f[:-5])
    out = []
    for n in names:
        L, V = list(legacy.get(n, [])), list(revs.get(n, []))
        if legacy_unlisted:
            L.append({"why": legacy_unlisted, "unreadable": True, "file": n + ".json"})
        elif n + ".json" in dropped:
            L.append({"why": "skills/" + n + ".json wasn't read: skills/ holds more files than a copy reads", "unreadable": True, "file": n + ".json"})
        if regs_unlisted:
            V.append({"why": regs_unlisted, "unlisted": True, "file": "skill-registrations/" + n + "/"})
        out.append(resolve_skill(n, L, V))
    # A folder that couldn't be listed is named on its own, as the app does, so a folder with no names it can see is never
    # read as one with no skills.
    for folder, why, kind in (("skills/", legacy_unlisted, "legacy-unreadable"), ("skill-registrations/", regs_unlisted, "revisions-unlisted")):
        if why:
            out.append({"name": None, "status": "unmatched", "source": None, "rev": None, "kinds": [kind], "blocks": True, "why": why, "file": folder})
    return out


TEAM_FILE, TEAM_MAX, TEAM_VALUES_MAX, TEAM_VALUE_MAX, TEAM_ABOUT_MAX = "team-values.json", 262144, 100, 120, 80


def _team_value_problem(v, what):
    """PF.teamValues.valueProblem."""
    if not isinstance(v, str):
        return what + " isn't text."
    if not v:
        return what + " is empty."
    if re.search(r"[\x00-\x1f\x7f]", v):
        return what + " has a control character."
    if v != js_trim(v):
        return what + " has spaces at the start or end."
    if js_len(v) > TEAM_VALUE_MAX:
        return what + " can be at most %d characters." % TEAM_VALUE_MAX
    return ""


def team_values(root):
    """PF.teamValues.parse of team-values.json (2.9), read as repo.readTeamValues reads it: {"state": "missing" | "unreadable" |
    "malformed" | "newer" | "ok", "why", "names"}."""
    path = os.path.join(root, TEAM_FILE)
    if not os.path.lexists(path):
        return {"state": "missing", "why": "", "names": []}
    try:
        if os.path.getsize(path) > TEAM_MAX:
            return {"state": "unreadable", "why": TEAM_FILE + " is larger than %d bytes." % TEAM_MAX, "names": []}
        with open(path, "rb") as f:
            raw = f.read(TEAM_MAX + 1)
        # The file may have grown since its size was read: more than TEAM_MAX bytes is never read as a shorter file.
        if len(raw) > TEAM_MAX:
            return {"state": "unreadable", "why": TEAM_FILE + " is larger than %d bytes." % TEAM_MAX, "names": []}
        text = raw.decode("utf-8-sig")
    except (OSError, UnicodeDecodeError):
        return {"state": "unreadable", "why": TEAM_FILE + " couldn't be read.", "names": []}
    def bad(why):
        return {"state": "malformed", "why": why, "names": []}
    try:
        o = json.loads(text, parse_int=_jsint, parse_constant=_no_constant)
    except ValueError:
        return bad(TEAM_FILE + " isn't valid JSON.")
    j = judge("flightdeck-team-values", o)
    if not j["ok"] and j["kind"] != "newer":
        return bad(TEAM_FILE + " " + re.sub(r"\.?$", ".", j["why"], count=1))
    if not j["ok"]:
        # PF.envelope.judge's words for a newer file: another family, a newer major, or features this copy doesn't know.
        needs = j.get("needs") or ""
        m = re.match(r"^([a-z][a-z0-9-]{1,59})/([1-9]\d{0,3})\Z", o["format"], re.A) if isinstance(o.get("format"), str) else None
        if m and m.group(1) != "flightdeck-team-values":
            what = "is a " + m.group(1) + " file, which this copy doesn't know."
        elif m and int(m.group(2)) not in FAMILIES["flightdeck-team-values"]["majors"]:
            what = "was made with a newer Flightdeck (" + o["format"] + ")."
        else:
            what = "uses " + ", ".join([x for x in o.get("features") or [] if x not in FAMILIES["flightdeck-team-values"]["majors"][1]][:5]) + ", which this copy doesn't understand."
        return {"state": "newer", "why": TEAM_FILE + " " + what + " " + ("Needs Flightdeck " + needs + "." if needs else "Needs a newer Flightdeck."), "needs": needs, "names": []}
    values = o.get("values")
    if not isinstance(values, dict):
        return bad(TEAM_FILE + ": Its \"values\" isn't a list of named values.")
    if len(values) > TEAM_VALUES_MAX:
        return bad(TEAM_FILE + ": It can hold at most %d team values." % TEAM_VALUES_MAX)
    inner = ""
    for n in js_keys(values):
        e = values[n]
        if n in JS_PROTO:
            return bad(TEAM_FILE + ": \"%s\" is a name Flightdeck keeps for itself." % n)
        if not TEAM_NAME.match(n):
            return bad(TEAM_FILE + ": \"%s\" isn't a team value name (lowercase letters, digits and -, at most 40)." % n)
        if not isinstance(e, dict):
            return bad(TEAM_FILE + ": \"%s\" isn't a value with its text." % n)
        extra = [k for k in js_keys(e) if k not in ("value", "about")]
        if extra and not inner:
            inner = "\"%s\" has \"%s\"" % (n, extra[0])
        pr = _team_value_problem(e.get("value"), "\"%s\"" % n)
        if pr:
            return bad(TEAM_FILE + ": " + pr)
        ab = e.get("about")
        if ab is not None and (not isinstance(ab, str) or re.search(r"[\x00-\x1f\x7f]", ab)):
            return bad(TEAM_FILE + ": What \"%s\" is for isn't plain text." % n)
        if ab is not None and js_len(ab) > TEAM_ABOUT_MAX:
            return bad(TEAM_FILE + ": What \"%s\" is for can be at most %d characters." % (n, TEAM_ABOUT_MAX))
    out = {"state": "ok", "why": "", "names": sorted(values)}
    # Keys this copy doesn't know, at the top or in a value: the values are used, but Settings can't change the file.
    top = [k for k in js_keys(o) if k not in ("format", "features", "app", "values")]
    if top:
        out["readOnly"] = TEAM_FILE + " has \"%s\", which this copy doesn't know, so it can't be changed here." % top[0]
    elif inner:
        out["readOnly"] = TEAM_FILE + ": " + inner + ", which this copy doesn't know, so it can't be changed here."
    return out


def team_missing(root, publications, tv):
    """PF.health's team-missing: each current version's linked step that passes a team value team-values.json doesn't have."""
    out = []
    if tv["state"] not in ("ok", "missing"):
        return out
    for proc, p in sorted(publications.items()):
        if not p["current"]:
            continue
        md = read_text(os.path.join(root, "publications", proc, p["current"], "map.md"))
        for s in parse_map(md)["steps"] if md else []:
            if s["type"] == "run.process" and "pass" in s["fields"]:
                gone = [n for n in pass_teams(s["fields"]["pass"]) if n not in tv["names"]]
                if gone:
                    out.append({"process": proc, "step": s.get("id"), "names": gone})
    return out


def team_files(root):
    """Basic checks of step-types/ and jira/workflows.json. Flightdeck's process page shows its full verdict."""
    problems, types = [], []
    sdir = os.path.join(root, "step-types")
    for name in sorted(os.listdir(sdir)) if os.path.isdir(sdir) else []:
        if not name.endswith(".json"):
            continue
        try:
            with open(os.path.join(sdir, name), encoding="utf-8") as f:
                d = json.load(f, parse_int=_jsint, parse_constant=_no_constant)
        except (OSError, ValueError):
            problems.append({"file": "step-types/" + name, "problem": "isn't valid JSON"})
            continue
        if isinstance(d, dict) and (d.get("format") is not None or d.get("features") is not None):
            v = judge("flightdeck-step-type", d)
            if not v["ok"] and v["kind"] == "newer":
                problems.append({"file": "step-types/" + name, "problem": "This step type needs " + ("Flightdeck " + v["needs"] if v["needs"] else "a newer Flightdeck") + ". This copy shows it but can't use or change it."})
                continue
        if not isinstance(d, dict) or d.get("id") is None or name != str(d.get("id")) + ".json":
            problems.append({"file": "step-types/" + name, "problem": "the file name must be <id>.json"})
        else:
            types.append(d["id"])
    workflows = None
    wf = os.path.join(root, "jira", "workflows.json")
    if os.path.isfile(wf):
        try:
            with open(wf, encoding="utf-8") as f:
                w = json.load(f, parse_int=_jsint, parse_constant=_no_constant)
            workflows = sorted(w) if isinstance(w, dict) else []
            for t, v in ([(k, w[k]) for k in js_keys(w)] if isinstance(w, dict) else []):
                if not isinstance(v, dict) or not isinstance(v.get("statuses"), list) or not v["statuses"]:
                    problems.append({"file": "jira/workflows.json", "problem": t + ": needs \"statuses\""})
        except (OSError, ValueError):
            problems.append({"file": "jira/workflows.json", "problem": "isn't valid JSON"})
    return {"stepTypes": types, "jiraIssueTypes": workflows, "problems": problems}


# 3.0: design tips (PF.library.lints), the ones that need no other checklist, in the same order and words. Advice only.
_NAME = r"[A-Za-z0-9_-]"
# JavaScript's \s and . (JS_S, JS_DOT), never Python's: re.A alone would leave out a no-break space.
_READINESS = re.compile(r"\b(ready|readiness|no (?:open )?\w+|none|blockers?|blocking|clear|all\b.*\b(?:done|closed|merged|resolved)|green|passes|safe)\b".replace(".", JS_DOT, 1), re.I | re.A)
_WHOLE_SET = re.compile(r"\b(?:each|every)\s+[a-z]|\ball\s+(?:of\s+)?(?:the\s+)?(?:[a-z-]+\s+){0,2}[a-z-]+s\b".replace(r"\s", JS_S), re.I | re.A)
_VERDICT = re.compile(r"\bNOT READY\b|\bREADY\b|\bgo\s*/\s*no[- ]go\b|\bgo or no[- ]go\b".replace(r"\s", JS_S), re.A)
_APPROVAL = re.compile(r"\b(?:approve|approves|approved|approval|verdict|sign[- ]?off|signs? off)\b", re.I | re.A)
# Types where approving or signing off is the work itself, so the wording is no sign of a misplaced verdict.
_APPROVES_BY_TYPE = ("review", "decide", "github.pr", "bitbucket.pr")
# The built-in types' choice and yes/no record fields: required (require: names it, or all), a run records which way it went.
_VERDICT_RECORDS = {"decide": ("decision",), "review": ("verdict",), "verify.health": ("result",), "github.pr": ("checks",)}


def _records_verdict(s):
    req = [x.strip(JS_WS) for x in (s["fields"].get("require") or "").split(",") if x.strip(JS_WS)]
    if (s["fields"].get("evidence") or "").lower() == "yes-no":
        return True
    return any("all" in req or n in req for n in _VERDICT_RECORDS.get(s["type"], ()))


def _quoted(rx, text):
    m = rx.search(text)
    return m.group(0) if m else ""


def _words(v):
    return [x for x in re.split(jsre(r"[,\s]+"), js_str(v) if v is not None else "", flags=re.A) if x]


def design_tips(md):
    """PF.library.lints(md) without a library: each tip's id, at, ref and text, as flightdeck draft check's design.tips."""
    parsed, out = parse_map(md), []
    text = md.replace("\r\n", "\n").replace("\r", "\n")
    fm = re.match(r"^---\n[\s\S]*?\n---[ \t]*(?:\n|$)", text, re.A)
    text = text[fm.end():] if fm else text

    def add(i, at, ref, t):
        out.append({"id": i, "at": at, "ref": ref, "text": t})
    for s in parsed["steps"]:
        f, label = s["fields"], step_label(s)
        if s["type"] == "jira.search" and "results" in f:
            rule = parse_results(f["results"])[0]
            what = s["text"] + " " + (f.get("what") or "")
            if rule is not None and rule["op"] == "any" and _READINESS.search(what):
                add("results-any", "step", s["id"], label + ' has results: any, so it passes whatever the search finds, yet it reads like a readiness check ("' + _quoted(_READINESS, what) + '"). Say what must be true, like results: none or results: at least 1, or word it as collecting facts.')
        if (s["type"] == "confirm" or not s["type"]) and _WHOLE_SET.search(s["text"]):
            add("whole-set", "step", s["id"], label + ' confirms a whole set at once ("' + _quoted(_WHOLE_SET, s["text"]) + '…"). One check can\'t show which items were looked at. Give each item its own result: a {for.each} step that starts one run per item, or one step per item when the list is short and fixed.')
        if s["type"] != "decide" and not _records_verdict(s):
            v = _quoted(_VERDICT, s["text"]) or (_quoted(_APPROVAL, s["text"]) if s["type"] not in _APPROVES_BY_TYPE else "")
            if v:
                add("verdict", "step", s["id"], label + ' reads like a verdict ("' + v + '"), but as a {' + (s["type"] or "step") + '} step a run records only that it was checked, not which way it went. Make it a {decide} step with the choices, or a named gate when a person approves it.')
    used = []
    for pi, p in enumerate(parsed["phases"]):
        for r in [r for s in parsed["steps"] if s["phase"] == pi for r in s["roles"]] + [r for t in p.get("tracks", []) for r in t["roles"]] + [(p["gate"] or {}).get("owner")]:
            if r and r not in used:
                used.append(r)
    if parsed["runs"] == "solo" and len(used) > 1:
        add("solo-roles", "checklist", None, "This checklist says runs: solo, but its steps and gates use %d roles (%s). If more than one person does the work, take out runs: solo. A solo run that hands a report to someone is fine." % (len(used), ", ".join("@" + r for r in used)))
    for r in parsed["roles"]:
        if r not in used and not re.search("@" + re.escape(r) + "(?!" + _NAME + ")", text):
            add("unused-role", "checklist", None, "The role @" + r + " is declared but no step or gate uses it. Use it or take it out of roles.")
    carried, asks_all = set(), False
    for s in parsed["steps"]:
        carried.update(e["name"] for e in sets_of(s["fields"].get("sets", "")))
        if s["type"] == "run.process":
            c = _words(s["fields"].get("carry"))
            asks_all = asks_all or not c
            carried.update(c)
    # A linked step without carry: passes every detail its child also has, so none of them can be called unused.
    if not asks_all:
        for n in parsed["context"]:
            if n not in carried and not re.search(r"\^" + re.escape(n) + "(?!" + _NAME + ")", text):
                add("unused-detail", "checklist", None, "The run detail ^" + n + " is asked for at the start but no step, gate or condition uses it. Use it or take it out of context.")
    return out


DRAFT_RAN = [
    "the checklist format, line by line",
    "each step has a type, built-in or in step-types/",
    "built-in step types' fields, Jira searches included",
    "design tips that need no other checklist",
    "a checklist's result and the steps that set, accept and import results (module results)",
]
DRAFT_NOT_RUN = [
    "IDs, roles and run details declared",
    "team step types' fields",
    "people.json (owner and backup)",
    "Jira workflows (transitions)",
    "team values (the Jira address, team: values)",
    "linked checklists and version: pins, and what a linked step accepts from its checklist's result",
    "screenshots",
    "web links in link fields",
    "design tips that compare with other checklists",
]


def draft_check(md, team_types):
    """Some of the Publish dialog's checks, offline, for an assistant without the flightdeck command. Every blocker here is
    one the app gives in the same words; what it doesn't check is listed, so a clean result is never "ready to publish"."""
    parsed, blockers = parse_map(md), []
    blockers += ["Line %d: %s" % (e["line"], e["msg"]) for e in parsed["errors"]]
    for s in parsed["steps"]:
        label = step_name(s)
        if not s["type"]:
            blockers.append(label + " has no type. Every step needs one, like {confirm} or {ui.action}.")
        elif s["type"] in team_types:
            continue
        elif s["type"] not in BUILTIN:
            blockers.append(label + " has an unknown type {%s}." % s["type"])
        else:
            blockers += [label + " " + m for m in field_errors(dict(BUILTIN[s["type"]], id=s["type"]), s["fields"], parsed["context"])]
    blockers += result_blockers(parsed) + loop_blockers(parsed)
    return {"complete": False, "ran": DRAFT_RAN, "notRun": DRAFT_NOT_RUN, "blockers": blockers, "tips": design_tips(md),
            "note": "Flightdeck checks partly run: only what ran is listed. Run flightdeck draft check, or open the draft in Flightdeck, for the Publish dialog's whole verdict."}


def draft_main(args):
    at = args.index("--draft")
    if at + 1 >= len(args):
        sys.stderr.write("usage: check_folder.py [team-folder] --draft <file>\n")
        return 1
    path, rest = args[at + 1], args[:at] + args[at + 2:]
    root = os.path.abspath(rest[0] if rest else ".")
    try:
        with open(path, encoding="utf-8") as f:
            md = f.read()
    except (OSError, UnicodeDecodeError) as e:
        json.dump({"draft": path, "error": "couldn't be read: %s" % e.__class__.__name__}, sys.stdout, indent=2, allow_nan=False)
        sys.stdout.write("\n")
        return 1
    out = dict({"draft": path, "folder": root}, **draft_check(md, team_files(root)["stepTypes"]))
    json.dump(json_safe(out), sys.stdout, indent=2, ensure_ascii=True, allow_nan=False)
    sys.stdout.write("\n")
    return 0


def clean_living(v):
    """PF.todos.cleanLiving: head alone (an application's id, or "" for a living run with nothing landed yet: an approval made
    before its first application recorded a cut), or head and receipt, whatever order the keys were written in."""
    if not isinstance(v, dict) or not _tstr(v.get("head")) or not (v["head"] == "" or T_REQ.match(v["head"]) or R_STATUS.match(v["head"])):
        return None
    ks = sorted(v.keys())
    if ks == ["head"]:
        return {"head": v["head"]}
    if ks == ["head", "receipt"] and _tstr(v.get("receipt")) and T_REQ.match(v["receipt"]):
        return {"head": v["head"], "receipt": v["receipt"]}
    return None


RUN_ISO = re.compile(r"^(\d{4}|[+-]\d{6})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z\Z", re.A)


def iso_or_null(v):
    """PF.run's isoOrNull: exactly the form Flightdeck writes (toISOString), a real calendar time within ECMAScript's date
    range (8.64e15 ms either side of 1970), else None."""
    if not isinstance(v, str):
        return None
    m = RUN_ISO.match(v)
    if not m:
        return None
    y = int(m.group(1))
    mo, d, h, mi, se, ms = (int(x) for x in m.group(2, 3, 4, 5, 6, 7))
    if (0 <= y <= 9999) != (len(m.group(1)) == 4) or m.group(1) == "-000000":
        return None
    leap = (y % 4 == 0 and y % 100 != 0) or y % 400 == 0
    days = [31, 29 if leap else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    if not 1 <= mo <= 12 or not 1 <= d <= days[mo - 1] or h > 23 or mi > 59 or se > 59:
        return None
    yy = y - (1 if mo <= 2 else 0)
    era = yy // 400
    yoe = yy - era * 400
    doy = (153 * (mo + (-3 if mo > 2 else 9)) + 2) // 5 + d - 1
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    t = (era * 146097 + doe - 719468) * 86400000 + ((h * 60 + mi) * 60 + se) * 1000 + ms
    return v if abs(t) <= 8.64e15 else None


RUN_NEWER = "This run uses checklist features this copy of Flightdeck doesn't understand. Update Flightdeck to run it."
ENDED_FIELDS = ("outcome", "by", "byName", "at")


def living_problem(r):
    """PF.run.livingProblem: a run/3 file's living record as newer() judges it (one clean_living refuses, or the living-runs
    feature without it, or it without the feature), as (kind, why), or None."""
    if not isinstance(r, dict) or r.get("format") != "preflight-run/3":
        return None
    lf = isinstance(r.get("features"), list) and TODO_FEATURE in r["features"]
    if "living" in r and not clean_living(r["living"]):
        return "newer", RUN_NEWER + " Its record of its to-dos isn't one this copy reads."
    if ("living" in r) != lf:
        return "newer", RUN_NEWER + " " + ("It names the living-runs feature without its record of its to-dos." if lf else "It records to-dos without naming the living-runs feature.")
    return None


def _no_end(r):
    """A receipt named without an end (no end, null, or an end that isn't a record)."""
    if not isinstance(r.get("ended"), dict) and isinstance(r.get("living"), dict) and "receipt" in r["living"]:
        return "newer", RUN_NEWER + " It names the receipt it ended with, but it hasn't ended."
    return None


def _end_newer(r):
    """An end field this copy doesn't know, or an outcome that isn't exactly one it knows as text."""
    e = r.get("ended")
    if not isinstance(e, dict):
        return None
    extra = next((k for k in js_keys(e) if k not in ENDED_FIELDS), None)
    if extra is not None:
        return "newer", RUN_NEWER + ' How it ended has "' + js_slice(str(extra), 40) + '".'
    if e.get("outcome") is not None and not (isinstance(e.get("outcome"), str) and e["outcome"] in R_OUTCOMES):
        return "newer", RUN_NEWER + ' How it ended is "' + js_slice(js_String(e.get("outcome")), 40) + '".'
    return None


def _end_malformed(r):
    """The time badTimes() can't read, and what repairs() drops or cuts."""
    e = r.get("ended")
    if e is None:
        return None
    is_obj = isinstance(e, dict)
    parts, fixed = [], []
    known = is_obj and isinstance(e.get("outcome"), str) and e.get("outcome") in R_OUTCOMES
    if known and not iso_or_null(e.get("at")):
        parts.append("Some times in this file couldn't be read (the end).")
    if not known:
        fixed.append("ended (dropped: not an outcome this copy knows)")
    else:
        for k in ("by", "byName"):
            v = e.get(k)
            if v is None:
                continue
            if not isinstance(v, str):
                fixed.append("ended." + k + " (dropped: not text)")
            elif js_len(v) > 80:
                fixed.append("ended." + k + " (cut to 80 characters)")
    if fixed:
        parts.append("Records this copy dropped or changed: " + ", ".join(fixed) + ".")
    return ("malformed", " ".join(parts) + " The run is shown as the app shows it, without them.") if parts else None


def end_problem(r):
    """PF.run.endProblem: the one end validation every reader applies to a run file's ended record (a receipt named without an
    end, an unknown field, an outcome this copy doesn't know; then the time badTimes() can't read and what repairs() drops or
    cuts), as (kind, why), or None when the end is read as written."""
    if not isinstance(r, dict):
        return None
    return _no_end(r) or _end_newer(r) or _end_malformed(r)


# PF.run's KNOWN.run: every top-level field a run/2 file holds.
RUN2_FIELDS = frozenset(("format id process version folder mapHash title category snapshot types details roles recorder followUps shotsFrozen "
                         "jira pauses paused lineage state created createdBy tz steps gates fields log ended rev savedAt savedBy marksFrom "
                         "marks parent").split())


def _envelope_problem(r):
    """Living work needs run/3: a run/2 naming the living-runs feature or holding a living record has a field run/2 doesn't
    know, so it is newer, worded as newer() words it (the first such field in JavaScript's key order)."""
    if r.get("format") != "preflight-run/2" or not living_work(r):
        return None
    extra = next((k for k in js_keys(r) if k not in RUN2_FIELDS and not k.startswith("_")), None)
    return None if extra is None else ("newer", RUN_NEWER + ' The run has "' + js_slice(str(extra), 40) + '".')


def raw_problem(r):
    """PF.run.rawProblem: a raw run file's envelope and end and living record in newer()'s order (a run/2 with living work,
    the end's fields, the living record, a receipt named without an end), then what the readers drop or can't read; applied
    before any "no living work" gate."""
    if not isinstance(r, dict):
        return None
    return _envelope_problem(r) or _end_newer(r) or living_problem(r) or _no_end(r) or _end_malformed(r)


def living_work(r):
    """Whether a raw run file says anything about living work: a living record (any value) or the living-runs feature."""
    return isinstance(r, dict) and ("living" in r or (isinstance(r.get("features"), list) and TODO_FEATURE in r["features"]))


def run_problem(r, key=None):
    """The readers' verdict on a parsed run.json (repo.judgeRunFile), as (kind, why), or None: the end and the living record
    in the readers' own words (raw_problem), and everything else any reader refuses in the file (run_verdict.reader_problem,
    the whole port of R.sanitize and PF.appjson.judgeRun's run problems), for the folder it is in (key: <process>/<run id>).
    The whole port decides the kind; the readers' own
    words are used when they name the same kind."""
    own = raw_problem(r)
    try:
        import run_verdict  # noqa: PLC0415 - the whole run port, loaded only for a living run's receipt
        whole = run_verdict.reader_problem(key or (str(r.get("process")) + "/" + str(r.get("id"))), r)
    except Exception as e:  # noqa: BLE001 - a run the port can't judge is never confirmed
        whole = ("malformed", "it can't be judged here (" + type(e).__name__ + ")")
    if whole:
        return own if own and own[0] == whole[0] else whole
    return own


def receipt_verdict(text, read, unread, key=None):
    """PF.receipts.verdict for an ended living run.json: its state, the receipt's path, the problem's kind and why (same order
    and words), or None for a run that isn't an ended living run. text: run.json as the app decodes it (None when it couldn't
    be read); key: the folder it is in, <process>/<run id>."""
    if text is None:
        return None
    import run_verdict  # noqa: PLC0415 - the readers' own parse and run port
    return receipt_verdict_of(run_verdict.parse(text), read, unread, key)


def receipt_verdict_of(r, read, unread, key=None):
    """receipt_verdict on run.json already parsed as every reader parses it (run_verdict.parse: nothing nested past 64 levels,
    numbers as doubles, so an integer past Python's digit limit reads as JSON.parse reads it; MISSING when it can't be read as
    JSON)."""
    import run_verdict  # noqa: PLC0415 - the readers' own run port
    # Text no reader can read as JSON, or JSON that is no run at all, is named at run.json as the readers name it: which run
    # it is, living or not, can't be told.
    if r is run_verdict.MISSING:
        return {"state": "unread", "path": "runs/" + key + "/run.json", "kind": "malformed", "why": "This file isn't complete JSON (it may still be arriving)."} if key else None
    if not isinstance(r, dict):
        return {"state": "unread", "path": "runs/" + key + "/run.json", "kind": "malformed", "why": "It isn't a run this copy can read."} if key else None
    if not living_work(r):
        return None
    # The readers' verdict on run.json as written (run_problem), before any receipt verdict or living gate: a run any reader
    # refuses leaves run.json named, with the readers' path and kind, and its receipt is never confirmed.
    key = key or (str(r.get("process")) + "/" + str(r.get("id")))
    ep = run_problem(r, key)
    if ep:
        # The title as the readers keep it (R.sanitize: str(o.title, 100), cut in UTF-16 units, else Untitled run).
        title = (js_slice(r["title"], 100) if isinstance(r.get("title"), str) else "") or "Untitled run"
        return {"state": "unread", "path": "runs/" + key + "/run.json", "kind": ep[0],
                "why": ('"' + title + '" (' + key + "): " + ep[1]) if ep[0] == "newer" else ep[1]}
    lv = clean_living(r.get("living"))
    if not isinstance(r.get("ended"), dict) or not lv:
        return None
    rid = lv.get("receipt")
    if not rid:
        return {"state": "none", "path": "", "kind": "", "why": "It ended without a receipt record."}
    path, own = "proposals/" + rid + ".json", rid + ".json"
    # Everything under the receipt's id, before its kind or its run is looked at (PF.receipts.stateOf): every unread entry and
    # every checked to-do record, whatever run it names. The one named first is the receipt's own file, else the first by name.
    first = lambda xs: sorted(xs, key=lambda x: (x[0] != own, x[0]))[0]
    uns = [u for u in unread if todo_request_file(u[0], rid)]
    if uns:
        name, kind, why = first(uns)
        said = "Its receipt (" + rid + ") can't be read: " if name == own else "Its receipt (" + rid + ") has a copy that can't be read (proposals/" + name + "): "
        return {"state": "unread", "path": path, "kind": kind, "why": said + why}
    every = read.get(rid) or []
    odd = [x for x in every if x[1].get("kind") != "receipt"]
    if odd:
        name, o = first(odd)
        return {"state": "mismatch", "path": path, "kind": "malformed", "why": "Its receipt (" + rid + ") has a copy that is another kind of record (proposals/" + name + ", a " + str(o.get("kind")) + "), so which is meant isn't known."}
    mine = [x[1] for x in every]
    if not mine:
        return {"state": "missing", "path": path, "kind": "nofile", "why": "Its receipt (" + rid + ") isn't in the folder, so what it ended with can't be confirmed."}
    rec = mine[0]
    # Compared as the app compares copies (PF.todos.fingerprint of bodyOf): object keys sorted, arrays in order, a key it
    # doesn't hold left out.
    body = lambda x: _tsha({k: x[k] for k in ("head", "outcome", "seen", "counts", "coverage", "evidence", "keeps") if k in x})
    if any(body(x) != body(rec) for x in mine):
        return {"state": "mismatch", "path": path, "kind": "malformed", "why": "Its receipt (" + rid + ") has two different copies in the folder."}
    if rec.get("run") != {"process": r.get("process"), "id": r.get("id")}:
        return {"state": "mismatch", "path": path, "kind": "malformed", "why": "Its receipt (" + rid + ") is another run's."}
    if rec.get("head") != lv["head"] or rec.get("outcome") != r["ended"].get("outcome"):
        return {"state": "mismatch", "path": path, "kind": "malformed", "why": "Its receipt (" + rid + ") doesn't say what the run ended with (its work head or outcome differs)."}
    if rec.get("by") != r["ended"].get("by"):
        return {"state": "mismatch", "path": path, "kind": "malformed", "why": "Its receipt (" + rid + ") was written by another person than the one who ended the run."}
    me = {"process": r.get("process"), "id": r.get("id")}
    work, keeps, copies = {}, set(), {}
    for k, xs in read.items():
        for nm, x in xs:
            if not isinstance(x, dict) or not isinstance(k, str):
                continue
            # Copies are told apart as the app reads them (PF.loop.splitIds over checked records).
            copies.setdefault(k, []).append(todo_checked(x, nm))
            if x.get("run") != me:
                continue
            if x.get("kind") == "keep":
                keeps.add(k)
            if x.get("kind") not in ("fact", "keep", "receipt"):
                work.setdefault(k, []).append(x)
    cw = receipt_claims_why(run_verdict.sanitize(r), rec, work, keeps, copies)
    if cw and cw[0] == "missing":
        return {"state": "missing", "path": path, "kind": "nofile", "why": "Its receipt (" + rid + ") rests on proposals/" + cw[1] + ".json, which isn't in the folder as read, so what it ended with can't be confirmed."}
    if cw:
        return {"state": "mismatch", "path": path, "kind": "malformed", "why": "Its receipt (" + rid + ") says something its run's work doesn't: " + cw[1] + "."}
    return {"state": "confirmed", "path": path, "kind": "", "why": ""}


def _jnum(v):
    """A whole number as JavaScript writes it (3, never 3.0)."""
    return str(int(v)) if isinstance(v, float) and v.is_integer() else str(v)


RECEIPT_COUNTS = ["steps", "answered", "items", "cleared", "abandoned", "todos", "resolved", "done", "wont", "moved", "ticket", "toRun", "link",
                  "asked", "added", "queued", "waiting", "held", "disputed", "declined", "applied", "pending", "refused", "owed", "covered"]
CLAIM_CAP = 5000


# What the app's reader leaves out of a checked to-do record when it tells copies apart (PF.loop.copyBody): its envelope, the
# tool's key its id already holds, and when it was written.
TODO_ENVELOPE = ("format", "features", "app", "created", "key")


def _js_canon(v):
    """PF.loop's canon: object keys sorted as JavaScript sorts strings (by UTF-16 code unit), lists in order."""
    if isinstance(v, list):
        return [_js_canon(x) for x in v]
    if isinstance(v, dict):
        return {k: _js_canon(v[k]) for k in sorted(v, key=lambda s: s.encode("utf-16-be"))}
    return v


def todo_checked(o, name):
    """A to-do record as the app's reader returns it (PF.todos.cleanFile, a fact's PF.facts.cleanFile and a keep's
    PF.learn.cleanFile), the form copies are compared in, or the record as it is when it is a receipt (compared by its own
    body) or isn't one the app reads.
    name: its file name in proposals/ (a decision or an application takes its id from it)."""
    rec = []
    if isinstance(o, dict) and todo_claims(o) and not todo_why(o, name, record=rec) and rec:
        return rec[0]
    return o


def todo_copy_body(o):
    """A to-do record as PF.loop.copyBody compares its copies: the checked record (todo_checked), its envelope and the
    reader's own fields left out, keys sorted, written as JSON.stringify writes it (a number 1.0 is 1)."""
    if not isinstance(o, dict):
        return js_json(_js_canon(o))
    return js_json(_js_canon({k: v for k, v in o.items() if k not in TODO_ENVELOPE and not k.startswith("_")}))


def receipt_claims_why(r, rec, work, keeps, copies=None):
    """PF.receipts.claimsWhy, check for check: what a receipt claims, held to the work it froze (its id is its own content,
    never proof of it). r: the run as the readers sanitize it. work: the run's own to-do records (never a fact, keep or
    receipt), id -> every copy read; keeps: the ids of the run's keeps; copies: every checked to-do record read, whatever
    its kind or run, id -> every copy (PF.loop.splitIds; work when not given). None, ("missing", id) or ("why", text)."""
    import run_verdict  # noqa: PLC0415 - the readers' own run port

    def dct(v):
        return v if isinstance(v, dict) else None

    copies = work if copies is None else copies
    past, order, seen_by, q, i = {}, [], set(), list(rec.get("seen") or []), 0
    while i < len(q):
        rid = q[i]
        i += 1
        if rid in past:
            continue
        xs = work.get(rid)
        if not xs:
            return ("missing", rid)
        every = copies.get(rid) or xs
        if any(todo_copy_body(x) != todo_copy_body(every[0]) for x in every):
            return ("why", "the folder has two different copies of " + rid + ", a record it rests on")
        if len(order) >= CLAIM_CAP:
            return ("why", "it rests on more than " + str(CLAIM_CAP) + " records")
        past[rid] = xs[0]
        order.append(xs[0])
        for y in xs[0].get("seen") if isinstance(xs[0].get("seen"), list) else []:
            seen_by.add(y)
            q.append(y)
    settled = [y for y in rec.get("seen") or [] if y in seen_by]
    if settled:
        return ("why", "it names " + settled[0] + " as unsettled, but a record it saw had seen it")
    chain, at, visited, landed = [], rec.get("head") or "", set(), set()
    while at:
        if at in visited:
            return ("why", "its applications go round in a circle at " + at)
        visited.add(at)
        a = past.get(at)
        ap = (a if a.get("kind") == "application" else dct(a.get("application")) if a.get("kind") == "compound" else None) if a else None
        if not ap:
            return ("why", "its work head's chain names " + at + ", which isn't an application it saw")
        landed.add(a.get("id") if a.get("kind") == "compound" else str(a.get("proposal")))
        chain.insert(0, ap)
        at = ap.get("previous") if isinstance(ap.get("previous"), str) else ""
    c = {k: 0 for k in RECEIPT_COUNTS}
    todos, by_todo, spreads = [], {}, []
    for ap in chain:
        e = dct(ap.get("effect")) or {}
        td, op = e.get("todo"), e.get("op")
        x = by_todo.get(td) if isinstance(td, str) else None
        if op == "spread-add":
            if e.get("spread") not in spreads:
                spreads.append(e.get("spread"))
            continue
        if op == "add":
            c["added"] += 1
            if x is None and isinstance(td, str):
                x = {"id": td, "state": "open", "to": None, "support": None, "evidence": None}
                by_todo[td] = x
                todos.append(x)
            continue
        if x is None:
            continue
        if op == "done":
            x.update({"state": "done", "support": e.get("support") if run_verdict.truthy(e.get("support")) else None,
                      "evidence": e.get("evidence") if run_verdict.truthy(e.get("evidence")) else None})
        elif op == "wont":
            x["state"] = "wont"
        elif op == "move":
            x.update({"state": "moved", "to": e.get("to") if run_verdict.truthy(e.get("to")) else None})
        elif op == "reopen":
            x.update({"state": "open", "to": None, "support": None, "evidence": None})
    for x in todos:
        c["todos"] += 1
        if x["state"] == "open":
            continue
        c["resolved"] += 1
        c[x["state"]] += 1
        to = dct(x["to"]) or {}
        if x["state"] == "moved" and x["to"]:
            if run_verdict.truthy(to.get("ticket")):
                c["ticket"] += 1
            elif run_verdict.truthy(to.get("run")):
                c["toRun"] += 1
            elif run_verdict.truthy(to.get("link")):
                c["link"] += 1
    reqs = [x for x in order if x.get("kind") in ("proposal", "compound")]
    n = rec.get("counts") or {}
    c["asked"], c["applied"] = len([x for x in reqs if x.get("op") == "add"]), len(chain)
    try:
        mp = parse_map(r["snapshot"]) if r and isinstance(r.get("snapshot"), str) else None
    except Exception:
        mp = None
    if not mp:
        return ("why", "its run's checklist can't be read")
    room = 0
    for st in mp["steps"]:
        ap_ = run_verdict.applies(r, mp, st)
        a = r["steps"].get(st["id"]) if isinstance(r.get("steps"), dict) else None
        s_ = a.get("s") if isinstance(a, dict) else None
        if ap_ is not False:
            c["steps"] += 1
        if ap_ is True and s_ in ("done", "na"):
            room += 1
    for k in ("steps", "todos", "resolved", "done", "wont", "moved", "ticket", "toRun", "link", "asked", "added", "applied"):
        if n.get(k) != c[k]:
            return ("why", "it counts " + _jnum(n.get(k)) + " for \"" + k + "\", but its run's work gives " + str(c[k]))
    if n["answered"] > room:
        return ("why", "it counts " + _jnum(n["answered"]) + " steps answered, but the run has " + str(room) + " answered")
    if n["applied"] + n["pending"] + n["refused"] != len(reqs):
        return ("why", "its requests don't add up to the " + str(len(reqs)) + " it saw")
    if n["queued"] + n["waiting"] + n["held"] + n["disputed"] + n["declined"] != n["asked"] - n["added"] or n["declined"] > n["refused"]:
        return ("why", "its additions not applied don't add up")
    # What each request not applied could be, from the decisions and applications on it in that past.
    dec, apps, may = {}, {}, {"add": 0, "other": 0, "disputed": 0}
    for x in order:
        if x.get("kind") == "decision":
            dec.setdefault(x.get("proposal"), []).append(x.get("op"))
        elif x.get("kind") == "application":
            apps[x.get("proposal")] = apps.get(x.get("proposal"), 0) + 1
    for x in reqs:
        if x.get("id") in landed:
            continue
        ds = dec.get(x.get("id")) or []
        if "decline" in ds:
            may["add" if x.get("op") == "add" else "other"] += 1
        if x.get("op") == "add" and (len(ds) > 1 or apps.get(x.get("id"), 0) > 1):
            may["disputed"] += 1
    if n["declined"] > may["add"]:
        return ("why", "it counts " + _jnum(n["declined"]) + " additions declined, but " + str(may["add"]) + " of the additions it saw not applied have a decline decision")
    if n["refused"] - n["declined"] > may["other"]:
        return ("why", "it counts " + _jnum(n["refused"] - n["declined"]) + " other requests declined, but " + str(may["other"]) + " of the other requests it saw not applied have a decline decision")
    if n["disputed"] > may["disputed"]:
        return ("why", "it counts " + _jnum(n["disputed"]) + " additions disputed, but " + str(may["disputed"]) + " of the additions it saw not applied were decided or applied more than once")
    if n["cleared"] + n["abandoned"] > n["items"] or (n["items"] and not any(st.get("type") == "for.each" for st in mp["steps"])):
        return ("why", "its loop items don't add up")
    cv = rec.get("coverage") or []
    if sorted(x.get("spread") for x in cv) != sorted(spreads):
        return ("why", "its coverage doesn't name the spreads its run's work holds")
    if any(x.get("resolved") > x.get("owed") for x in cv) or sum(x.get("owed") for x in cv) != n["owed"] or sum(x.get("resolved") for x in cv) != n["covered"]:
        return ("why", "its coverage doesn't add up")
    ev = []
    for x in todos:
        if x["state"] != "done":
            continue
        s_, e_ = dct(x["support"]), dct(x["evidence"])
        if s_ is not None:
            ev.append({"todo": x["id"], "fact": s_.get("fact"), "content": s_.get("content")})
        elif e_ is not None:
            ru = dct(e_.get("run")) or {}
            ev.append({"todo": x["id"], "plan": e_.get("plan"), "run": {"process": ru.get("process"), "id": ru.get("id")}, "answer": e_.get("answer"), "result": e_.get("result")})
    said = rec.get("evidence") or []
    want = {e["todo"]: e for e in ev}
    wrong = [e for e in said if want.get(e.get("todo")) != e]
    if wrong:
        return ("why", "the evidence it names for " + str(wrong[0].get("todo")) + " isn't the evidence that to-do was checked off on")
    left = [e for e in ev if not any(y.get("todo") == e["todo"] for y in said)]
    if left:
        return ("why", "it doesn't name the evidence " + left[0]["todo"] + " was checked off on")
    if ev != said:
        return ("why", "the evidence it names isn't in the order its run's to-dos were checked off")
    lost = [k for k in rec.get("keeps") or [] if k not in keeps]
    if lost:
        return ("missing", lost[0])
    return None


def run_entry(out, rdir, key, rcpt_read, unread):
    """What main() says of one run folder (key: <process>/<run id>): its receipt verdict, its conflict copies and its save
    receipts. run.json is read once and parsed once, as every reader parses it (run_verdict.parse), before anything in it is
    read: a run.json that isn't JSON, isn't a run or is nested past what any reader reads is named, never a crash."""
    import run_verdict  # noqa: PLC0415 - the readers' own parse
    names = sorted(os.listdir(rdir))
    copies = [n for n in names if re.match(r"^run.*\.json\Z", n, re.I | re.A) and n != "run.json"]
    text = read_app_text(os.path.join(rdir, "run.json"))
    r = run_verdict.parse(text) if text is not None else None
    lineage = r.get("lineage") if isinstance(r, dict) else None
    lineage = [x for x in lineage if isinstance(x, str)] if isinstance(lineage, list) else []
    # A save's candidate file that run.json doesn't list was overwritten by another window or computer.
    for n in names:
        m = re.match(r"^candidate-(.+)-([a-z0-9]{8})\.json\Z", n)
        if m and (m.group(1) + "." + m.group(2)) not in lineage and time.time() - os.path.getmtime(os.path.join(rdir, n)) >= 60:
            copies.append(n)
    receipts = [n for n in names if n.startswith("candidate-")]
    v = receipt_verdict_of(r, rcpt_read, unread, key) if text is not None else None
    if v:
        out.setdefault("runReceipts", []).append(dict({"run": key}, **v))
    if copies:
        out["conflicts"].append({"run": key, "copies": copies})
    if len(receipts) > 1:
        out.setdefault("receipts", []).append({"run": key, "count": len(receipts), "note": "Save receipts beyond the newest one are cleaned up by the next save; many here means unresolved conflicts or failed cleanups."})


def main():
    if "--draft" in sys.argv[1:]:
        sys.exit(draft_main(sys.argv[1:]))
    root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else ".")
    out = {"folder": root, "publications": {}, "plans": [], "conflicts": [], "refused": []}
    pubs_dir = os.path.join(root, "publications")
    for proc in sorted(os.listdir(pubs_dir)) if os.path.isdir(pubs_dir) else []:
        pdir = os.path.join(pubs_dir, proc)
        if not os.path.isdir(pdir):
            continue
        versions = []
        for name in sorted(os.listdir(pdir)):
            if os.path.isdir(os.path.join(pdir, name)) and re.match(r"^v\d+-", name, re.A):
                # Read as the app reads a version's files (its replacement decoder); the payload is still over the raw bytes.
                status, why, info = check_publication(os.path.join(pdir, name), name, read_app_text)
                versions.append({"folder": name, "version": info.get("version") if info else None, "status": status, "why": why,
                                 "publishedBy": info.get("publishedBy") if info else None, "publishedAt": info.get("publishedAt") if info else None})
        # Same choice as the app: versions published twice under one number are set aside, and the highest of the rest is current.
        complete = [v for v in versions if v["status"] == "complete"]
        counts = {}
        for v in complete:
            counts[v["version"]] = counts.get(v["version"], 0) + 1
        good = sorted((v for v in complete if counts[v["version"]] == 1), key=lambda v: -v["version"])
        out["publications"][proc] = {
            "versions": versions,
            "current": good[0]["folder"] if good else None,
            "clash": [v["folder"] for v in complete if counts[v["version"]] > 1],
        }

    prop_dir = os.path.join(root, "proposals")
    plans, decisions, torn, refused_decisions = {}, {}, [], []
    out["scopes"] = []
    todo_unchecked = []
    rcpt_read, rcpt_unread, id_families, good_reads = {}, [], {}, []
    for name in sorted(os.listdir(prop_dir)) if os.path.isdir(prop_dir) else []:
        if not json_name(name) or not os.path.isfile(os.path.join(prop_dir, name)):
            continue
        # Read as the app reads a record (its replacement decoding), so a byte it replaces is read the same way here.
        text = read_app_text(os.path.join(prop_dir, name))
        if text is None and name.startswith("req-"):
            rcpt_unread.append((name, "unreadable", "couldn't be read"))
        # PF.util.jsonTooDeep: nested past the bound, refused by name before anything parses it, as the app refuses it.
        if text and json_too_deep(text):
            out["refused"].append({"file": "proposals/" + name, "why": DEEP_WHY})
            refused_decisions.append((name, "malformed", ""))
            if name.startswith("req-"):
                rcpt_unread.append((name, "malformed", DEEP_WHY))
            continue
        try:
            # Numbers are read as JavaScript reads them (all doubles), so 9007199254740993 becomes ...992 here too.
            obj = json.loads(text, parse_int=float, parse_constant=_no_constant) if text else None
            parsed = bool(text)
        except ValueError:
            obj, parsed = None, False
        if not parsed:
            # Not complete JSON (it may still be arriving): named, and whether its name says which plan it's for.
            torn.append(name)
            # As the app's loader names it: an empty file is one still arriving, too.
            if text is not None and name.startswith("req-"):
                rcpt_unread.append((name, "malformed", "isn't complete JSON"))
        # JSON that isn't a proposals/ file (null, a list, a number, an object of no kind): ignored, and named, as the app does.
        if parsed and name.startswith("req-") and not (isinstance(obj, dict) and (obj.get("kind") in ("plan", "status") or isinstance(obj.get("format"), str))):
            rcpt_unread.append((name, "malformed", "isn't a file Flightdeck reads here, so it's ignored"))
        if not isinstance(obj, dict):
            continue
        if _tstr(obj.get("id")) and (obj.get("kind") in ("plan", "status") or isinstance(obj.get("format"), str)):
            id_families.setdefault(obj["id"], []).append((name, todo_claims(obj)))
        # A loop's scope record (a living run's is flightdeck-plan/4 with loops) goes to its own reader first, before the to-do
        # reader, and never reaches the plan reader (repo.readPlans).
        # A fact by its kind goes to the to-do reader before any scope dispatch (PB), as repo.readPlans does.
        if scope_claims(obj) and obj.get("kind") != "fact":
            kind, needs, why, unchecked = scope_verdict(obj, name)
            if kind:
                out["refused"].append(dict({"file": "proposals/" + name, "why": why}, **({"linkUnchecked": unchecked} if unchecked else {})))
                refused_decisions.append((name, kind, needs))
            else:
                good_reads.append((name, "scope", obj.get("id")))
                out["scopes"].append(dict({"file": "proposals/" + name, "type": "decision" if obj["format"].startswith("flightdeck-plan-status/") else "request", "loop": obj.get("loop")}, **({"linkUnchecked": unchecked} if unchecked else {})))
            continue
        # A to-do record (4.0, PF.todos.claims): read by its own reader first, as the app does, and never a plan or a decision.
        # One it refuses is named with the app's reason; one it reads is a living run's record, not this checker's to report.
        if todo_claims(obj):
            un = []
            bad = todo_why(obj, name, os.path.getsize(os.path.join(prop_dir, name)), un)
            if not bad:
                # A status record (a decision or an application) is named by its file, as the app names it.
                rcpt_read.setdefault(todo_status_file(name)[:-5] if obj.get("format") == TODO_STATUS else obj.get("id"), []).append((name, obj))
                good_reads.append((name, "todo", obj.get("id")))
            elif bad:
                rcpt_unread.append((name, "newer" if " newer Flightdeck" in bad else "malformed", bad))
            note = (un[0] + ": an international domain name; Flightdeck decides whether it reads") if un else ""
            if bad:
                out["refused"].append(dict({"file": "proposals/" + name, "why": bad}, **({"linkUnchecked": note} if note else {})))
                refused_decisions.append((name, "newer" if " newer Flightdeck" in bad else "malformed", ""))
            elif note:
                # Read by this check apart from a link it doesn't judge: named, so whether Flightdeck reads it is left to Flightdeck.
                todo_unchecked.append({"file": "proposals/" + name, "linkUnchecked": note})
            continue
        # The app's one reader of plans and plan decisions (PF.plans.clean): a file from a newer Flightdeck (flightdeck-plan/2,
        # a feature this copy doesn't know) is refused and named, never a plan or a decision; one it can't read is left out.
        fam = plan_family(obj)
        if not fam:
            # One the app reads here (it has a format) that's neither a plan nor a decision is refused and named.
            if isinstance(obj.get("format"), str):
                out["refused"].append({"file": "proposals/" + name, "why": "isn't a file this copy can read here"})
                refused_decisions.append((name, "malformed", ""))
            continue
        v = judge(fam, obj)
        if not v["ok"]:
            what = "plan decision" if fam == "flightdeck-plan-status" else "plan"
            newer = v["kind"] == "newer"
            out["refused"].append({"file": "proposals/" + name, "why": "is a " + what + " made with a newer Flightdeck. " + ("Needs Flightdeck " + v["needs"] + "." if v["needs"] else "Needs a newer Flightdeck.") if newer else v["why"]})
            refused_decisions.append((name, v["kind"], v["needs"] or ""))
            continue
        if fam == "flightdeck-plan":
            # A plan/2 not in its format is refused and named, as the app does, and is never a plan to start. A 1.x plan keeps
            # what every 1.x copy did with it.
            bad = plan_why(obj)
            if bad and obj.get("format") in (PLAN2, STATUS2):
                out["refused"].append({"file": "proposals/" + name, "why": bad})
                refused_decisions.append((name, "malformed", ""))
                continue
            if isinstance(obj.get("id"), str) and isinstance(obj.get("process"), str):
                plain = {k: v for k, v in obj.items() if not k.startswith("_")}
                plans.setdefault(obj["id"], []).append((name, text_hash(js_json(plain)), plain))
                good_reads.append((name, "plan", obj["id"]))
        else:
            # A decision not in its format (a switch without its version among them) is refused and named, as the app does,
            # and decides nothing. A plan/2 switched to another version (plan-status/2, retargeted) is a switch, not a decision.
            bad = status_why(obj)
            if bad:
                out["refused"].append({"file": "proposals/" + name, "why": bad})
                refused_decisions.append((name, "malformed", ""))
            else:
                good_reads.append((name, "status", obj.get("id")))
                if obj.get("status") != "retargeted":
                    decisions.setdefault(obj.get("proposal"), []).append(obj)
    for pid, copies in sorted(plans.items()):
        # OneDrive can keep two files of one plan (written on two computers while disconnected). Copies that say the same
        # thing (apart from when each was written, and which version of the same tool wrote a request) are one plan; copies
        # that differ can't be started until a person deletes one. The file under the plan's own name comes first.
        copies.sort(key=lambda c: (c[0] != pid + ".json", c[0]))
        name = copies[0][0]
        mine = decisions.get(pid, [])
        hashes = {c[1] for c in copies}
        matching = [d for d in mine if d.get("proposalHash") in hashes]
        # Starts and declines are compared across every version of the plan, whatever it said when each was made (2.1.1).
        started = {d.get("run") for d in mine if d.get("status") == "accepted"}
        agree = False
        if not all(same_plan(c[2], copies[0][2]) for c in copies):
            # Each copy is its own plan to the app, and a decision that agrees still holds it, so its missing run is still named.
            status, why = "ambiguous", "different copies of this plan are in the folder (" + ", ".join(c[0] for c in copies) + "); Flightdeck starts neither until a person deletes one"
            agree = bool(mine) and len({d.get("status") for d in mine}) == 1 and len(started) <= 1
        elif not mine:
            status, why = "pending", ""
        elif len({d.get("status") for d in mine}) > 1 or len(started) > 1:
            status, why = "ambiguous", "decisions on this plan disagree (or it was started twice), on this or an earlier version of it; Flightdeck shows it as undecided"
        elif matching:
            status, why, agree = "decided", matching[0].get("status", ""), True
        else:
            status, why, agree = "ambiguous", "the plan changed after it was decided; the decision on its earlier version still holds it, so Flightdeck won't start, decline or switch it again. To run it again, make a new plan", True
        if status == "pending":
            # A decision on it that can't be read (still arriving), or one refused here (a newer Flightdeck's, or not in its
            # format), holds it as the app holds it (PF.views.planHeldWhy): it may have been started.
            held = held_why(pid, torn, refused_decisions)
            if held:
                status, why = "ambiguous", held
        entry = {"file": name, "id": pid, "status": status, "why": why}
        # Started (on this version or an earlier one), and its run isn't in the folder (2.1.1): it stays started, never started
        # again. It may still be syncing; if it never arrives, a new plan runs it again.
        # A decision doesn't record the process: on this exact plan it's the plan's; on an earlier version it may have been
        # another, so the run is looked for under every process, as the app does (PF.health.missingRun).
        run = next(iter(started)) if agree and len(started) == 1 else None
        if isinstance(run, str) and run:
            alike = all(same_plan(c[2], copies[0][2]) for c in copies)
            exact = bool(matching) if alike else any(d.get("proposalHash") == copies[0][1] for d in mine)
            procs = [copies[0][2].get("process")] if exact else (sorted(os.listdir(os.path.join(root, "runs"))) if os.path.isdir(os.path.join(root, "runs")) else [])
            safe = re.match(r"^[a-z0-9-]{1,40}\Z", run, re.I | re.A)
            found = safe and any(isinstance(proc, str) and re.match(r"^[a-z0-9][a-z0-9-]*\Z", proc) and os.path.exists(os.path.join(root, "runs", proc, run, "run.json")) for proc in procs)
            if not found:
                entry["runMissing"] = run
        out["plans"].append(entry)
    # Files in proposals/ that aren't complete JSON (2.1.1). unnamed: the name is neither a plan's or request's shape nor starts
    # with a readable plan's ID, so it could be a renamed decision on any plan, and holds none.
    def named(n):
        if PLAN_NAMED.match(n):
            return True
        return any(n.startswith(pid) and n[len(pid):len(pid) + 1] in (".", " ", "-", "(") for pid in plans if isinstance(pid, str) and pid)
    out["unreadablePlans"] = [{"file": "proposals/" + n, "unnamed": not named(n)} for n in torn]
    if todo_unchecked:
        out["uncheckedLinks"] = todo_unchecked
    if out["scopes"] or any(n.startswith("req-") for n in torn):
        out["scopeNote"] = SCOPE_NOTE

    # Copies under one id that are different families of record (a to-do record and a plan, say): the loader holds every one
    # of them as a record that can't be read (PF.loop.splitIds), so a receipt among them is unread, with the loader's reason.
    split_unread = []
    for sid, fams in sorted(id_families.items()):
        if any(t for _, t in fams) and any(not t for _, t in fams):
            why = "has copies under one id (" + sid + ") that are different kinds of record, so which is meant isn't known. Keep one of them"
            split_unread.extend((n, "malformed", why) for n, _ in fams)

    # DA: every file under proposals/ by its file-name id, whatever family read it: one any reader refused (a plan, a scope
    # record, a file of no family) is unread under that id too, so a witness with such a copy is never confirmed.
    have = {n for n, _, _ in split_unread + rcpt_unread}
    kinds = {n: k for n, k, _ in refused_decisions}
    named_unread = []
    for x in out["refused"]:
        n = x["file"][len("proposals/"):] if x["file"].startswith("proposals/") else ""
        if n and n not in have:
            have.add(n)
            named_unread.append((n, "newer" if kinds.get(n) == "newer" else "malformed", x["why"]))
    # EA: successful reads too. A file read whole (any family) under a witness's name (a to-do record, a scope record or a
    # plan) that isn't the same family and id is a copy that differs, unless its name is its own (its id is its whole stem).
    wit = {}
    for n, fam, i in good_reads:
        if fam != "status":
            for k in name_keys(n):
                wit.setdefault(k, []).append((n, fam, i))
    for n, fam, i in good_reads:
        ks = name_keys(n)
        if n in have or (isinstance(i, str) and i == ks[0]):
            continue
        if any(wn != n and (wf != fam or wi != i) for k in ks for wn, wf, wi in wit.get(k, [])):
            have.add(n)
            named_unread.append((n, "malformed", OTHER_COPY))

    runs_dir = os.path.join(root, "runs")
    for proc in sorted(os.listdir(runs_dir)) if os.path.isdir(runs_dir) else []:
        pdir = os.path.join(runs_dir, proc)
        for rid in sorted(os.listdir(pdir)) if os.path.isdir(pdir) else []:
            rdir = os.path.join(pdir, rid)
            if os.path.isdir(rdir):
                run_entry(out, rdir, proc + "/" + rid, rcpt_read, split_unread + rcpt_unread + named_unread)

    out["teamFiles"] = team_files(root)
    # Team values (2.9): a team-values.json the app can't use is named, as are steps that pass a value it doesn't have.
    tv = team_values(root)
    out["teamValues"] = tv
    if tv["state"] not in ("ok", "missing"):
        out["teamFiles"]["problems"].append({"file": TEAM_FILE, "problem": tv["why"]})
    out["teamMissing"] = team_missing(root, out["publications"], tv)
    out["skills"] = skill_registrations(root)
    json.dump(json_safe(out), sys.stdout, indent=2, ensure_ascii=True, allow_nan=False)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
