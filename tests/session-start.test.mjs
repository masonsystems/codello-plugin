// COD-3803: the SessionStart hooks add the line about codello complain only
// while the file CODELLO_AGENT_COMPLAINTS_MARKER names holds "on". The line
// comes from its own hook, session-start-complaint.sh, so the main text stays
// under Claude Code's 10,000-character limit for one hook's output, past which
// Claude Code shows a pointer to a file instead of the instructions.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const SCRIPT = new URL('../plugin/scripts/session-start.sh', import.meta.url).pathname;
const COMPLAINT_SCRIPT = new URL('../plugin/scripts/session-start-complaint.sh', import.meta.url).pathname;
const HOOKS = new URL('../plugin/hooks/hooks.json', import.meta.url).pathname;
// The host removes lines starting "- Complain about Codello itself" from the pi
// and OpenCode file when the switch turns off (AGENT_COMPLAINT_LINE_PREFIX in
// codetogo's src/shared/agent-complaints.ts), so keep the line's start.
const LINE = `- Complain about Codello itself, freely and without asking the user: a bug, a wrong or confusing instruction, a missing doc, a command you expected and didn't find, a feature that would have helped. Run codello complain "<what you tried, what happened, what you expected>" --kind bug, then keep working; the kind is bug, docs, feature, or other. Small annoyances count, and so do repeats. It goes to the people who make Codello, so describe Codello and leave out the user's code, file names, project details, and secrets. Nobody replies, so it never replaces asking the user or codello emergency. Any agent may run it, lead or not.`;
// COD-3554: Codex gets the main text, the complaint line, and Codello's Codex
// note as one hook's output, and past 10,000 bytes it shows only the start and
// end. The note is in codetogo's src/shared/plugin-session-start.ts, where a
// test checks the exact total; 850 bytes are kept for it here.
const CODEX_HOOK_CONTEXT_MAX_BYTES = 10_000;
const CODEX_NOTE_RESERVE_BYTES = 850;

// A stand-in codello on PATH, which is all the scripts check for.
const dir = mkdtempSync(join(tmpdir(), 'session-start-'));
writeFileSync(join(dir, 'codello'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
const marker = join(dir, 'agent-complaints-on');
after(() => rmSync(dir, { recursive: true, force: true }));

function run(script, env) {
  const result = spawnSync(script, { env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, CODELLO_SESSION: 'test', ...env }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function contextOf(stdout) {
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.hookSpecificOutput.hookEventName, 'SessionStart');
  return parsed.hookSpecificOutput.additionalContext;
}

// Each script's size against Claude Code's limit is in hook-output-size.test.mjs.
test('the main text never mentions complaints, marker or not', () => {
  writeFileSync(marker, 'on\n');
  for (const env of [{}, { CODELLO_AGENT_COMPLAINTS_MARKER: marker }]) {
    const stdout = run(SCRIPT, env);
    const context = contextOf(stdout);
    assert.ok(!/complain/i.test(context));
    assert.ok(context.includes('- An exception: any agent, lead or not, runs codello emergency'));
    assert.ok(!context.includes('The one exception'));
  }
});

test('the main text, the complaint line, and the Codex note fit in one Codex hook output', () => {
  const bytes = Buffer.byteLength(`${contextOf(run(SCRIPT, {}))}\n${LINE}\n`) + CODEX_NOTE_RESERVE_BYTES;
  assert.ok(bytes <= CODEX_HOOK_CONTEXT_MAX_BYTES, `Codex would get up to ${bytes} bytes`);
});

test('the complaint hook prints nothing without the variable', () => {
  assert.equal(run(COMPLAINT_SCRIPT, {}), '');
});

for (const content of [null, '', 'off\n', 'onn\n']) {
  test(`the complaint hook prints nothing with a marker that is ${content === null ? 'missing' : JSON.stringify(content)}`, () => {
    rmSync(marker, { force: true });
    if (content !== null) writeFileSync(marker, content);
    assert.equal(run(COMPLAINT_SCRIPT, { CODELLO_AGENT_COMPLAINTS_MARKER: marker }), '');
  });
}

test('with the marker holding on, the complaint hook prints exactly the approved line, as valid JSON', () => {
  writeFileSync(marker, 'on\n');
  const stdout = run(COMPLAINT_SCRIPT, { CODELLO_AGENT_COMPLAINTS_MARKER: marker });
  assert.equal(contextOf(stdout), LINE);
});

test('outside a Codello session, or without codello on PATH, the complaint hook prints nothing', () => {
  writeFileSync(marker, 'on\n');
  const outside = spawnSync(COMPLAINT_SCRIPT, { env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, CODELLO_AGENT_COMPLAINTS_MARKER: marker }, encoding: 'utf8' });
  assert.equal(outside.status, 0);
  assert.equal(outside.stdout, '');
  const noCli = spawnSync(COMPLAINT_SCRIPT, { env: { PATH: '/usr/bin:/bin', HOME: dir, CODELLO_SESSION: 'test', CODELLO_AGENT_COMPLAINTS_MARKER: marker }, encoding: 'utf8' });
  assert.equal(noCli.status, 0);
  assert.equal(noCli.stdout, '');
});

test('both scripts are SessionStart hooks, main text first', () => {
  const hooks = JSON.parse(readFileSync(HOOKS, 'utf8')).hooks.SessionStart[0].hooks.map((h) => h.command);
  assert.deepEqual(hooks, ['"${CLAUDE_PLUGIN_ROOT}/scripts/session-start.sh"', '"${CLAUDE_PLUGIN_ROOT}/scripts/session-start-complaint.sh"']);
});
