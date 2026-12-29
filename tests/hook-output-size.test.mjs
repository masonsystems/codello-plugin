// Every SessionStart script's text must fit in one hook output in Claude Code.
//
// Claude Code's hooks reference, "JSON output"
// (https://code.claude.com/docs/en/hooks#json-output):
//   "A hook's `additionalContext`, `systemMessage`, and `initialUserMessage`
//   strings, and its plain stdout, are capped at 10,000 characters"
//   "Claude Code measures each string on its own, even when several hooks run
//   for the same event."
//   "Over the limit: ... Claude Code saves the output to a file in the session
//   directory. It replaces the output with the file path and a preview of up
//   to the first 2,000 characters."
//   "Claude Code doesn't ask Claude to read the file"
//
// So the limit counts characters, per hook and per field. Going over it
// silently replaces every Codello instruction with a file path the agent never
// opens. COD-3803 found the main text at about 9,700 characters, so a small edit
// can cross it; this test fails first.
//
// JavaScript's `length` counts UTF-16 code units, never fewer than characters,
// so a text that passes here is within the limit however Claude Code counts.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

export const CLAUDE_CODE_HOOK_TEXT_LIMIT = 10_000;

const SCRIPTS_DIR = new URL('../plugin/scripts/', import.meta.url).pathname;
const HOOKS = new URL('../plugin/hooks/hooks.json', import.meta.url).pathname;

// A stand-in codello on PATH and a marker holding `on`, so every script prints
// the most it ever prints.
const dir = mkdtempSync(join(tmpdir(), 'hook-output-size-'));
writeFileSync(join(dir, 'codello'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
const marker = join(dir, 'agent-complaints-on');
writeFileSync(marker, 'on\n');
after(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Throws when a hook's output is over Claude Code's limit: each JSON field on
 * its own, or plain stdout whole when it is not JSON.
 */
export function assertFitsOneHook(name, stdout) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    assert.ok(stdout.length <= CLAUDE_CODE_HOOK_TEXT_LIMIT, `${name}: plain stdout is ${stdout.length} characters, over ${CLAUDE_CODE_HOOK_TEXT_LIMIT}`);
    return;
  }
  for (const field of ['additionalContext', 'systemMessage', 'initialUserMessage']) {
    const text = parsed.hookSpecificOutput?.[field] ?? parsed[field];
    if (typeof text !== 'string') continue;
    assert.ok(text.length <= CLAUDE_CODE_HOOK_TEXT_LIMIT, `${name}: ${field} is ${text.length} characters, over Claude Code's ${CLAUDE_CODE_HOOK_TEXT_LIMIT}`);
  }
}

/** The SessionStart scripts hooks.json runs, by file name. */
function sessionStartScripts() {
  const hooks = JSON.parse(readFileSync(HOOKS, 'utf8')).hooks.SessionStart.flatMap((entry) => entry.hooks);
  return hooks.map((hook) => hook.command.match(/scripts\/([^"]+)"/)[1]);
}

function run(script) {
  const result = spawnSync(join(SCRIPTS_DIR, script), {
    env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, CODELLO_SESSION: 'test', CODELLO_AGENT_COMPLAINTS_MARKER: marker },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('every SessionStart script hooks.json runs is a script in the plugin', () => {
  const scripts = sessionStartScripts();
  assert.ok(scripts.length >= 2);
  for (const script of scripts) assert.ok(readdirSync(SCRIPTS_DIR).includes(script), script);
});

for (const script of sessionStartScripts()) {
  test(`${script} prints text that fits in one Claude Code hook output`, () => {
    const stdout = run(script);
    assert.notEqual(stdout, '', `${script} printed nothing inside a Codello session with the marker on`);
    assertFitsOneHook(script, stdout);
  });
}

test('the check fails a text one character over the limit, and passes one at it', () => {
  const shaped = (text) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } });
  const over = 'x'.repeat(CLAUDE_CODE_HOOK_TEXT_LIMIT + 1);
  assert.throws(() => assertFitsOneHook('padded', shaped(over)), /additionalContext is 10001 characters/);
  assert.doesNotThrow(() => assertFitsOneHook('at the limit', shaped(over.slice(0, CLAUDE_CODE_HOOK_TEXT_LIMIT))));
});
