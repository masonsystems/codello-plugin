// The PreToolUse hook on Bash starts the codello CLI only for a command that begins with it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const HOOK = new URL('../plugin/scripts/allow-reporting.sh', import.meta.url).pathname;
const ALLOW = '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"}}';

// A stand-in for the CLI that saves the payload it was given and allows it.
const bin = mkdtempSync(join(tmpdir(), 'allow-reporting-'));
const received = join(bin, 'received');
writeFileSync(join(bin, 'codello'), `#!/bin/sh\ncat > "${received}"\necho '${ALLOW}'\n`, { mode: 0o755 });
after(() => rmSync(bin, { recursive: true, force: true }));

function runHook(payload, env = { CODELLO_SESSION: 'test' }) {
  rmSync(received, { force: true });
  const input = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const run = spawnSync(HOOK, { input, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: bin, ...env }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return { stdout: run.stdout.trim(), sentToCli: existsSync(received) ? readFileSync(received, 'utf8') : null, input };
}

/** A payload in the form Claude Code sends, from a session in `cwd`. */
const bash = (command, cwd = '/Users/a/src/shop') => ({
  session_id: 's',
  transcript_path: `/Users/a/.claude/projects/${cwd.replaceAll('/', '-')}/s.jsonl`,
  cwd,
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  tool_input: { command, description: 'Report to the user with codello' },
});

for (const command of [
  'codello done -m "Shipped"',
  'codetogo done -m "Shipped"',
  '\ncodello done -m "Shipped"',
  '  codello done -m "Shipped"',
  '\tcodello done -m "Shipped"',
  "codello decide --file - <<'EOF'\n[]\nEOF",
]) {
  test(`the CLI decides ${JSON.stringify(command)}`, () => {
    const { stdout, sentToCli, input } = runHook(bash(command));
    assert.equal(sentToCli, input);
    assert.equal(stdout, ALLOW);
  });
}

for (const command of ['git status', 'grep -rn "codello done" docs', 'cd ~/src/codello && codello done -m "Shipped"']) {
  test(`the CLI is not started for ${JSON.stringify(command)}, even in a folder named codello`, () => {
    const { stdout, sentToCli } = runHook(bash(command, '/Users/a/src/codello'));
    assert.equal(sentToCli, null);
    assert.equal(stdout, '');
  });
}

test('a payload with spaces after its colons still reaches the CLI', () => {
  const { sentToCli, input } = runHook(JSON.stringify(bash('codello done -m "Shipped"'), null, 1));
  assert.equal(sentToCli, input);
});

test('the CLI is not started outside a Codello session', () => {
  assert.equal(runHook(bash('codello done -m "Shipped"'), {}).sentToCli, null);
});
