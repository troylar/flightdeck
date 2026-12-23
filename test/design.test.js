// Colors and fonts stay inside DESIGN.md: tools/design.py on the real screens, and its own cases in test/test_design.py.
'use strict';
const assert = require('assert'), path = require('path');
const { spawnSync } = require('child_process');
const { rule, run } = require('./harness');

rule('Every screen uses the colors and fonts in DESIGN.md, and the check finds the ones that don\'t', () => {
  const r = spawnSync('python3', [path.join(__dirname, 'test_design.py')], { encoding: 'utf8' });
  assert.ok(!r.error, 'python3 runs: ' + r.error);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const m = /^(\d+)\/(\d+) passed$/m.exec(r.stdout);
  assert.ok(m && +m[2] > 0 && m[1] === m[2], r.stdout);
});

run();
