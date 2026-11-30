#!/usr/bin/env bash
# The test suite. With no settings this is the full run, the only one that counts as the final gate.
#
#   bash test/run.sh                 the full run: every job in parallel, then the speed budgets alone
#   TIER=fast bash test/run.sh       everything but the slowest jobs (FAST_LEAVES_OUT) and the budgets, about 2 minutes
#   TIER=rest bash test/run.sh       the jobs TIER=fast leaves out; fast + rest + perf is exactly the full run
#   TIER=perf bash test/run.sh       the speed budgets only, alone, after waiting for a quiet moment
#   ONLY=app,find-walk bash test/run.sh   just these jobs, printing only their results. A name is a file (app, app.test.js,
#                                    test/app.test.js: every shard, and its budgets if it has any), one shard (app.2of12)
#                                    or a file's budgets alone (perf.budgets). A name no job has is an error.
#   RULE=<text> bash test/run.sh     only the rules whose names hold the text, in whichever jobs run. It's the harness's
#                                    ONLY=<text>, which still works when you run one file: ONLY=gate node test/rules.test.js
#   RACE_CASE=<text> ONLY=app-learn bash test/run.sh   every race case whose name holds the text (test/race-harness.js). A file
#                                    whose shards all ran and none had such a case fails the run.
#
# More settings: TIMES=1 prints every job's time, slowest first. LIST=1 prints the jobs chosen and runs nothing. JOBS=<n> sets
# how many run at once (the CPU count by default). KEEP_LOGS=1 keeps the logs and prints where. PERF_WAIT=<seconds> (60) and
# PERF_BUSY=<percent of all CPUs> (25) set how long the budgets wait for a quiet moment and what counts as quiet
# (test/machine-load.js). SKIP_BUILD=1 uses dist/flightdeck.html as it is (test/build.test.js runs this script while other jobs
# read it).
#
# Every job runs even after one fails, so a single failure never hides the rest; the failed ones are listed at the end. The
# longest files are split into shards (SHARD=i/n in test/harness.js). Rules that assert a wall-clock budget (budget() in
# test/harness.js) never run in the parallel jobs: they run once each, alone at the end, and any failure there fails the run.
#
# A first failure stands, even when the job then passes when run again (that rerun is only a diagnosis). One thing can end in exit 0: a
# parallel job where node itself crashed with a segfault (exit 139) and no rule failed, which then passes every rule when run
# again. The final output lists it. A crash in a budget job is final.
#
# Generated matrices (every path x fault x moment) run a seeded sample of their cells: about 1 in 8 (test/harness.js, sample).
# Each run picks a seed and prints it; SAMPLE_SEED=<n> repeats that run's sample exactly. CELLS=all runs every cell, which is
# what a release needs (CELLS=all bash test/run.sh); CELLS=<n> samples about 1 in n.
#
# A release needs a full run with CELLS=all and no failures. If the only failures were speed budgets missed under load, it also needs a
# clean TIER=perf on a quiet machine. TIER=perf is a separate run: it never changes the earlier run's result.
set -euo pipefail
cd "$(dirname "$0")/.."
TIER="${TIER:-full}"; only="${ONLY:-}"; unset ONLY
if [ -n "${RULE:-}" ]; then export ONLY="$RULE"; fi
case "$TIER" in full|fast|rest|perf) ;; *) echo "TIER=$TIER isn't a tier: use fast, rest, perf or full" >&2; exit 2;; esac
if [ -n "$only" ] && [ "$TIER" != full ]; then echo "ONLY and TIER don't combine: ONLY names the jobs itself" >&2; exit 2; fi
JOBS="${JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)}"
export CELLS="${CELLS:-8}" SAMPLE_SEED="${SAMPLE_SEED:-$(( (RANDOM << 15) | RANDOM ))}"
case "$CELLS" in all|[1-9]|[1-9][0-9]*) ;; *) echo "CELLS=$CELLS isn't all or a whole number" >&2; exit 2;; esac

# Longest first, so the jobs that decide how long the run takes start while CPUs are free: ordered by a full run's job times
# (TIMES=1). Re-sort when a job's time changes a lot; a long job listed late sets the run's length on its own.
ALL_JOBS="$(cat <<'JOBS_LIST'
test/evidence-living.test.js 0/2
test/evidence-living.test.js 1/2
test/run-corpus.test.js -
test/app-spreads.test.js 3/8
test/app-spreads.test.js 6/8
test/app-spreads.test.js 5/8
test/app-spreads.test.js 4/8
test/app-spreads.test.js 7/8
test/app-spreads.test.js 0/8
test/app-spreads.test.js 2/8
test/app-spreads.test.js 1/8
test/assistant-files.test.js -
test/app-facts.test.js -
test/nav-app.test.js -
test/assistant-start.test.js 0/2
test/app-spread-deps.test.js 1/4
test/app-spread-deps.test.js 2/4
test/app-spread-deps.test.js 0/4
test/app-spread-deps.test.js 3/4
test/assistant-start.test.js 1/2
test/app.test.js 3/12
test/spread-cli.test.js -
test/bounds-app.test.js 0/12
test/bounds-app.test.js 1/12
test/bounds-app.test.js 2/12
test/bounds-app.test.js 3/12
test/bounds-app.test.js 4/12
test/bounds-app.test.js 5/12
test/bounds-app.test.js 6/12
test/bounds-app.test.js 7/12
test/bounds-app.test.js 8/12
test/bounds-app.test.js 9/12
test/bounds-app.test.js 10/12
test/bounds-app.test.js 11/12
test/app-loops.test.js 4/6
test/app-loops.test.js 3/6
test/app-loops.test.js 2/6
test/app-loops.test.js 0/6
test/app-loops.test.js 1/6
test/app-loops.test.js 5/6
test/app-detours.test.js -
test/app-receipts.test.js 0/2
test/find-runs.test.js 2/6
test/find-process.test.js 0/6
test/compat.test.js 0/6
test/compat.test.js 1/6
test/practice-app.test.js -
test/compat.test.js 5/6
test/compat.test.js 4/6
test/guide-editor.test.js 1/2
test/spread-deps.test.js 0/4
test/app-learn.test.js 7/8
test/find-runs.test.js 1/6
test/perf.test.js -
test/compat.test.js 3/6
test/compat.test.js 2/6
test/cli.test.js -
test/spread-deps.test.js 1/4
test/spread-deps.test.js 3/4
test/spread-deps.test.js 2/4
test/find-runs.test.js 0/6
test/compat-receipts.test.js -
test/find-runs.test.js 5/6
test/app.test.js 4/12
test/app.test.js 10/12
test/app-receipts.test.js 1/2
test/app-todos.test.js -
test/compat-bridge.test.js -
test/find-notes.test.js 2/5
test/find-process.test.js 2/6
test/scale-app.test.js 1/3
test/app-learn.test.js 2/8
test/app-reports.test.js -
test/readiness-stage-app.test.js -
test/find-process.test.js 4/6
test/find-process.test.js 3/6
test/scale-app.test.js 0/3
test/app-learn.test.js 3/8
test/find-notes.test.js 0/5
test/app.test.js 5/12
test/find-notes.test.js 3/5
test/app-teamvalues.test.js -
test/app.test.js 11/12
test/app.test.js 1/12
test/find-notes.test.js 1/5
test/app.test.js 0/12
test/scale-app.test.js 2/3
test/app-learn.test.js 4/8
test/find-process.test.js 1/6
test/find-process.test.js 5/6
test/app.test.js 9/12
test/app-learn.test.js 5/8
test/find-runs.test.js 4/6
test/agents-inventory.test.js -
test/app.test.js 2/12
test/old-bundles.test.js -
test/app.test.js 8/12
test/cli-parity.test.js -
test/search-app.test.js -
test/detours-cli.test.js -
test/guards.test.js -
test/views.test.js -
test/find.test.js -
test/app-learn.test.js 6/8
test/app-learn.test.js 1/8
test/light-views.test.js -
test/app.test.js 6/12
test/find-roles-diff.test.js -
test/propose-app.test.js -
test/app.test.js 7/12
test/patch-2111.test.js -
test/live-app.test.js -
test/skills-parity.test.js -
test/app-learn.test.js 0/8
test/find-runs.test.js 3/6
test/build.test.js -
test/app-todos-ui.test.js -
test/app-todos-inbox.test.js -
test/learn-cli.test.js -
test/fact-cli.test.js -
test/find-notes.test.js 4/5
test/shots-app.test.js -
test/checker.test.js -
test/guide-editor.test.js 0/2
test/ui-states.test.js -
test/facts.test.js -
test/docs.test.js -
test/evidence.test.js -
test/find-r20.test.js -
test/find-r21.test.js -
test/light.test.js -
test/wrong-record.test.js -
test/test-runs-app.test.js -
test/loop-cli.test.js -
test/find-twins.test.js 1/2
test/run-polish.test.js -
test/find-twins.test.js 0/2
test/staging-app.test.js -
test/compat-staging.test.js -
test/spreads.test.js 1/4
test/find-r22.test.js -
test/spreads.test.js 0/4
test/spreads.test.js 2/4
test/app-results.test.js -
test/find-walk.test.js -
test/spreads.test.js 3/4
test/todo-cli.test.js -
test/type-cli.test.js -
test/type-guards.test.js -
test/find-r15.test.js -
test/compat-pins.test.js -
test/find-r18.test.js -
test/rules.test.js -
test/find-r16.test.js -
test/compat-formats.test.js -
test/search-linked.test.js -
test/failed-reads.test.js -
test/compat-conditions.test.js -
test/find-selectors.test.js -
test/compat-results.test.js -
test/folder.test.js -
test/compat-loops.test.js -
test/compat-typed.test.js -
test/checker-todos.test.js -
test/compat-typesave.test.js -
test/find-r19.test.js -
test/compat-todos.test.js -
test/clarity-compat.test.js -
test/compat-teamvalues.test.js -
test/compat-pass.test.js -
test/patterns.test.js -
test/sync.test.js -
test/staging.test.js -
test/results.test.js -
test/outline.test.js -
test/readiness-stage.test.js -
test/learn.test.js -
test/pins.test.js -
test/test-runs.test.js -
test/todos-rules.test.js -
test/loops.test.js -
test/find-tiers.test.js -
test/search-consumers.test.js -
test/scale.test.js -
test/practice.test.js -
test/receipts.test.js -
test/guide.test.js -
test/todos.test.js -
test/conditions.test.js -
test/detours.test.js -
test/typed.test.js -
test/envelope.test.js -
test/insights.test.js -
test/search-runs.test.js -
test/search-screen.test.js -
test/search.test.js -
test/reports.test.js -
test/teamvalues.test.js -
test/search-reports.test.js -
test/timeline.test.js -
test/links.test.js -
test/refs.test.js -
test/library.test.js -
test/search-practice.test.js -
test/jira-search.test.js -
test/save.test.js -
test/link-fields.test.js -
test/readers.test.js -
test/race-harness.test.js -
JOBS_LIST
)"
# Files with budget() rules; test/build.test.js checks this against the files.
export BUDGET_FILES="test/todos.test.js test/perf.test.js test/practice.test.js test/practice-app.test.js test/timeline.test.js test/views.test.js test/find-runs.test.js"
# What TIER=fast leaves out, the slowest files by TIMES=1. test/build.test.js checks each is a file with a job.
FAST_LEAVES_OUT="bounds-app find-runs find-process find-notes compat perf scale-app"

short() { local n="${1##*/}"; n="${n%.js}"; echo "${n%.test}"; } # test/app.test.js, app.test.js, app.test, app -> app
names=(); if [ -n "$only" ]; then IFS=, read -r -a names <<< "$only"; fi
norm() { local w; w="$(short "$1")"; echo "${w/.test./.}"; } # app.test.2of8 -> app.2of12
named() { # a job's short name, and its shard as i/n or -: whether ONLY names it
  local want w; for want in "${names[@]}"; do
    w="$(norm "$want")"
    if [ "$w" = "$1" ] || { [ "$2" != - ] && [ "$w" = "$1.${2/\//of}" ]; }; then return 0; fi
  done; return 1
}
known() { # each name in ONLY is a job or a file's budgets
  local want w ok f s; for want in "${names[@]}"; do
    w="$(norm "$want")"; ok=
    while read -r f s; do
      if [ "$w" = "$(short "$f")" ] || { [ "$s" != - ] && [ "$w" = "$(short "$f").${s/\//of}" ]; }; then ok=1; break; fi
    done <<< "$ALL_JOBS"
    for f in $BUDGET_FILES; do if [ "$w" = "$(short "$f").budgets" ]; then ok=1; fi; done
    if [ -z "$ok" ]; then echo "ONLY=$want: no job has that name. Names are files (app, find-walk), shards (app.2of12) or budgets (perf.budgets); RULE=<text> picks rules by name." >&2; return 1; fi
  done
}
if [ -n "$only" ]; then known || exit 2; fi
plain=""; budgets=""
while read -r f s; do
  n="$(short "$f")"
  if [ -n "$only" ]; then named "$n" "$s" || continue
  else case " $FAST_LEAVES_OUT " in
    *" $n "*) case "$TIER" in full|rest) ;; *) continue;; esac;;
    *) case "$TIER" in full|fast) ;; *) continue;; esac;;
  esac; fi
  plain="$plain$f $s"$'\n'
done <<< "$ALL_JOBS"
for f in $BUDGET_FILES; do
  n="$(short "$f")"
  if [ -n "$only" ]; then
    if named "$n" - || named "$n.budgets" -; then budgets="$budgets $f"; fi
  elif [ "$TIER" = full ] || [ "$TIER" = perf ]; then budgets="$budgets $f"; fi
done
if [ -n "${LIST:-}" ]; then printf '%s' "$plain"; for f in $budgets; do echo "$f budgets"; done; exit 0; fi

now_ms() { if [ -n "${EPOCHREALTIME:-}" ]; then local t="${EPOCHREALTIME/,/.}"; echo "${t%.*}$(printf '%.3s' "${t#*.}")"; else perl -MTime::HiRes=time -e 'printf "%d\n", time * 1000' 2>/dev/null || echo "$(date +%s)000"; fi; }
started="$(now_ms)"
if [ "$CELLS" = all ]; then echo "matrices: every cell (CELLS=all)"; else echo "matrices: about 1 in $CELLS cells, SAMPLE_SEED=$SAMPLE_SEED (CELLS=all runs every one)"; fi
if [ -z "${SKIP_BUILD:-}" ]; then if [ -n "$only" ]; then python3 build.py > /dev/null; else python3 build.py; fi; fi
# Folders left by runs and test processes that were killed outright (no cleanup can run then), once they are a day old.
# Nothing still running is that old, and nothing else uses these names.
# A test that died while it had a folder locked leaves it unremovable until it's unlocked.
# Never the temp folder itself, never through a symlink, and never fatal: another run may be sweeping the same folders.
base="$(cd -- "${TMPDIR:-/tmp}" && pwd -P)"
find "$base" -mindepth 1 -maxdepth 1 -type d \( -name 'flightdeck-run.*' -o -name 'flightdeck-test-*' \) -mtime +0 -print0 2>/dev/null |
  while IFS= read -r -d '' d; do chmod -R u+rwx "$d" 2>/dev/null || true; rm -rf "$d" 2>/dev/null || true; done || true
logs="$(mktemp -d "$base/flightdeck-run.XXXXXX")"
# Tests make temp folders; give the run one of its own, removed at the end, also on Ctrl-C or kill (KEEP_LOGS keeps both).
tmp="$logs/tmp"; mkdir "$tmp"; export TMPDIR="$tmp" TEMP="$tmp" TMP="$tmp"   # TEMP and TMP: Node's temp folder on Windows
if [ -n "${KEEP_LOGS:-}" ]; then echo "logs: $logs, temp files: $tmp"; else trap 'rm -rf "$logs"' EXIT; fi
touch "$logs/status" "$logs/times"
job() { # file, and its shard i/n, - for the whole file, or budgets for its budget rules alone; the results file it adds to
  local f="$1" s="$2" out="$3" name what rc=0 t0 mode=skip sh=
  case "$s" in
    -) name="$(basename "$f" .js)"; what="$f";;
    budgets) name="$(basename "$f" .js).budgets"; what="$f (budgets)"; mode=only;;
    *) name="$(basename "$f" .js).${s/\//of}"; what="$f (shard $s)";;
  esac
  t0="$(now_ms)"
  case "$s" in */*) sh="$s";; esac
  BUDGETS="$mode" SHARD="$sh" node "$f" > "$logs/$name.log" 2>&1 < /dev/null || rc=$?
  # A failed rule is a failure whatever the exit code says, and so is a file that stopped before saying how its rules went.
  if [ "$rc" = 0 ] && { grep -q '^FAIL' "$logs/$name.log" || ! grep -Eq '^[0-9]+ passed, 0 failed$' "$logs/$name.log"; }; then rc=1; fi
  # Always one of this run's own files, named by the caller: never a STATUS (or any other variable) the caller's shell has.
  printf '%s\t%s\t%s\n' "$rc" "$what" "$name" >> "$out"
  printf '%s\t%s\n' "$(( $(now_ms) - t0 ))" "$name" >> "$logs/times"
}
export -f job now_ms; export logs
# The older releases are cached once, before any job reads them (tools/old-bundles.js); its own errors show in the tests.
node tools/old-bundles.js > "$logs/old-bundles.log" 2>&1 || true
if [ -n "$plain" ]; then printf '%s' "$plain" | xargs -P "$JOBS" -L 1 bash -c 'job "$0" "$1" "$logs/status"'; fi
# A job that failed is run again, to help diagnose it. Its first result stands, unless node itself crashed with no rule failed:
# then a full pass when run again replaces it, and the final output says so. The reruns go side by side, as the first pass
# did: one after another, a few crashed long shards used to add most of an hour to the run.
mv "$logs/status" "$logs/status.par"; touch "$logs/status" "$logs/status.again"; alone=(); crashed=(); rerun=""
while IFS=$'\t' read -r rc what name; do
  if [ "$rc" = 0 ]; then continue; fi
  f="${what%% *}"; s="-"; case "$what" in *"(shard "*) s="${what##*shard }"; s="${s%)}";; esac
  cp "$logs/$name.log" "$logs/$name.parallel.log"; rerun="$rerun$f $s"$'\n'
done < "$logs/status.par"
if [ -n "$rerun" ]; then printf '%s' "$rerun" | xargs -P "$JOBS" -L 1 bash -c 'job "$0" "$1" "$logs/status.again"'; fi
while IFS=$'\t' read -r rc what name; do
  if [ "$rc" = 0 ]; then printf '%s\t%s\t%s\n' "$rc" "$what" "$name" >> "$logs/status"; continue; fi
  crash=; if [ "$rc" = 139 ] && ! grep -q '^FAIL' "$logs/$name.parallel.log"; then crash=1; fi
  again="$(awk -F'\t' -v n="$name" '$3 == n { r = $1 } END { print r }' "$logs/status.again")"
  if [ -n "$crash" ] && [ "$again" = 0 ] && tail -n 1 "$logs/$name.log" | grep -Eq '^[1-9][0-9]* passed, 0 failed$'; then
    printf '0\t%s\t%s\n' "$what" "$name" >> "$logs/status"
    crashed+=("$what: exit 139 (segfault) in the parallel run, no rule failed, then passed in full"); continue
  fi
  cp "$logs/$name.log" "$logs/$name.alone.log"; cp "$logs/$name.parallel.log" "$logs/$name.log"
  printf '%s\t%s\t%s\n' "$rc" "$what" "$name" >> "$logs/status"
  if [ "$again" = 0 ]; then alone+=("$what"); fi
done < "$logs/status.par"
# The speed budgets, alone and last, each once, after waiting a bounded time for a quiet moment. Load is only reported: a
# sampler that fails makes it "unknown", and neither it nor the load changes the outcome.
machine() { local m; m="$(node test/machine-load.js "$@" 2>/dev/null || true)"; case "$m" in quiet:*|busy:*) echo "$m";; *) echo unknown;; esac; }
over=()
if [ -n "$budgets" ]; then
  if [ -n "$only" ]; then wait_s=0; else wait_s="${PERF_WAIT:-60}"; fi
  before="$(machine --wait "$wait_s")"
  echo "speed budgets: machine $before"
  for f in $budgets; do
    job "$f" budgets "$logs/status"
    last="$(tail -n 1 "$logs/status")"
    if [ "${last%%$'\t'*}" != 0 ]; then over+=("$f"); fi
  done
  if [ ${#over[@]} -gt 0 ]; then after="$(machine)"; fi
fi
failed=()
while IFS=$'\t' read -r rc what name; do
  if [ "$rc" != 0 ]; then failed+=("$what"); echo "=== $what (exit $rc)"; cat "$logs/$name.log"; elif [ -n "$only" ]; then printf '%-34s %s\n' "$name" "$(tail -n 1 "$logs/$name.log")"; fi
done < <(sort -t$'\t' -k2 "$logs/status")
# RACE_CASE=<text> (test/race-harness.js): a shard with no such case only says so, since another shard of its file may have
# it. Once every shard of the file has run and none had it, the request named nothing, which fails the run. With only some
# of its shards run, that can't be known, and the run says so.
if [ -n "${RACE_CASE:-}" ]; then
  while read -r f; do
    b="$(basename "$f" .js)"
    if ! grep -qs '^RACE_CASE unmatched' "$logs/$b".*of*.log || grep -qs '^RACE_CASE matched' "$logs/$b".*of*.log; then continue; fi
    ran="$(printf '%s' "$plain" | grep -c "^$f " || true)"; of="$(printf '%s\n' "$ALL_JOBS" | grep -c "^$f " || true)"
    if [ "$ran" = "$of" ]; then failed+=("$f: RACE_CASE=$RACE_CASE names no case in any of its $of shards")
    else echo "RACE_CASE=$RACE_CASE names no case in the $ran of $of shards of $f run here; the others may have it"; fi
  done < <(printf '%s' "$plain" | awk '$2 != "-" { print $1 }' | sort -u)
fi
# Every job chosen has a result: one that left none is a failure, never a pass.
want=$(( $(printf '%s' "$plain" | wc -l) + $(echo $budgets | wc -w) )); have="$(wc -l < "$logs/status" | tr -d ' ')"
if [ "$have" != "$want" ]; then failed+=("$((want - have)) of $want jobs left no result"); fi
secs="$(( ($(now_ms) - started) / 1000 ))"
echo "$(wc -l < "$logs/status" | tr -d ' ') test jobs run, ${#failed[@]} failed, ${secs}s ($(( secs / 60 ))m $(( secs % 60 ))s)"
if [ -n "${TIMES:-}" ]; then echo "Job times, slowest first (ms; parallel jobs compete for the CPUs):"; sort -t$'\t' -k1,1nr "$logs/times" | awk -F'\t' '{printf "  %8d  %s\n", $1, $2}'; fi
if [ ${#alone[@]} -gt 0 ]; then echo "FAILED in the parallel run, then passed when run again (the failure stands; timing under load, or a real race):"; printf '  %s\n' "${alone[@]}"; fi
if [ ${#over[@]} -gt 0 ]; then
  echo "SPEED BUDGET RULES FAILED, which fails this run. A time miss may be the load, not the code: confirm with TIER=perf on a quiet machine. That is a separate run and doesn't change this result."
  echo "  machine before the pass: $before"; echo "  machine after the pass: $after"; printf '  %s\n' "${over[@]}"
fi
if [ ${#crashed[@]} -gt 0 ]; then echo "NODE CRASHED (not a test failure):"; printf '  %s\n' "${crashed[@]}"; fi
if [ -z "$only" ]; then node -e "
const fs=require('fs'),vm=require('vm');const h=fs.readFileSync('dist/flightdeck.html','utf8');
for (const id of ['pf-core','pf-storage','pf-app']){const m=new RegExp('<script id=\"'+id+'\">([\\\\s\\\\S]*?)</script>').exec(h);new vm.Script(m[1]);}
if (/<script[^>]+src=|<link[^>]+stylesheet|googleapis|cdnjs|jsdelivr|unpkg/.test(h)) { console.log('FAIL: external resource in the build'); process.exit(1); }
console.log('build: one self-contained file, scripts parse');" || failed+=("build check"); fi
if [ ${#failed[@]} -gt 0 ]; then echo; echo "FAILED FILES (${#failed[@]}):"; printf '  %s\n' "${failed[@]}"; exit 1; fi
