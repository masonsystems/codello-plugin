// COD-3803: the SessionStart text gains the line about codello complain only
// while the file CODELLO_AGENT_COMPLAINTS_MARKER names holds "on", and the
// output is valid JSON either way.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const SCRIPT = new URL('../plugin/scripts/session-start.sh', import.meta.url).pathname;
// The host removes lines starting "- Complain about Codello itself" from the pi
// and OpenCode file when the switch turns off (AGENT_COMPLAINT_LINE_PREFIX in
// codetogo's src/shared/agent-complaints.ts), so keep the line's start.
const LINE_START = '\n- Complain about Codello itself, freely and without asking the user:';

// A stand-in codello on PATH, which is all the script checks for.
const dir = mkdtempSync(join(tmpdir(), 'session-start-'));
writeFileSync(join(dir, 'codello'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
const marker = join(dir, 'agent-complaints-on');
after(() => rmSync(dir, { recursive: true, force: true }));

function run(env) {
  const result = spawnSync(SCRIPT, { env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, CODELLO_SESSION: 'test', ...env }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function contextOf(stdout) {
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.hookSpecificOutput.hookEventName, 'SessionStart');
  return parsed.hookSpecificOutput.additionalContext;
}

test('without the variable, the text is valid JSON and never mentions complaints', () => {
  const context = contextOf(run({}));
  assert.ok(!/complain/i.test(context));
  assert.ok(context.includes('- An exception: any agent, lead or not, runs codello emergency'));
  assert.ok(!context.includes('The one exception'));
});

test('with the variable naming a missing file, there is no line', () => {
  rmSync(marker, { force: true });
  assert.ok(!/complain/i.test(contextOf(run({ CODELLO_AGENT_COMPLAINTS_MARKER: marker }))));
});


for (const content of ['', 'off\n', 'onn\n']) {
  test(`with a marker holding ${JSON.stringify(content)}, there is no line`, () => {
    writeFileSync(marker, content);
    assert.ok(!/complain/i.test(contextOf(run({ CODELLO_AGENT_COMPLAINTS_MARKER: marker }))));
  });
}

test('with the marker holding on, the approved line comes last, exactly once', () => {
  writeFileSync(marker, 'on\n');
  const on = contextOf(run({ CODELLO_AGENT_COMPLAINTS_MARKER: marker }));
  const off = contextOf(run({}));
  assert.equal(on, `${off}${LINE_START} a bug, a wrong or confusing instruction, a missing doc, a command you expected and didn't find, a feature that would have helped. Run codello complain "<what you tried, what happened, what you expected>" --kind bug, then keep working; the kind is bug, docs, feature, or other. Small annoyances count, and so do repeats. It goes to the people who make Codello, so describe Codello and leave out the user's code, file names, project details, and secrets. Nobody replies, so it never replaces asking the user or codello emergency. Any agent may run it, lead or not.`);
});

test('outside a Codello session it prints nothing, marker or not', () => {
  writeFileSync(marker, 'on\n');
  const result = spawnSync(SCRIPT, { env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, CODELLO_AGENT_COMPLAINTS_MARKER: marker }, encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
});
