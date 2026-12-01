// COD-2918: the plugin version is set on merge, never in a PR.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { CODELLO_ENTRY, nextPatch, prProblems, versionsOf, withVersion } from '../scripts/plugin-version.mjs';

const SCRIPT = new URL('../scripts/plugin-version.mjs', import.meta.url).pathname;
const pluginJson = (v) => `{\n  "name": "codello",\n  "version": "${v}",\n  "description": "x"\n}\n`;
const marketJson = (v) => `{\n  "name": "m",\n  "plugins": [\n    {\n      "name": "codello",\n      "version": "${v}"\n    }\n  ]\n}\n`;

test('nextPatch raises the patch number', () => {
  assert.equal(nextPatch('2.10.51'), '2.10.52');
  assert.equal(nextPatch('1.0.9'), '1.0.10');
  assert.throws(() => nextPatch('2.10'));
});

test('withVersion changes only the version', () => {
  assert.equal(withVersion(pluginJson('1.2.3'), '1.2.3', '1.2.4'), pluginJson('1.2.4'));
  assert.throws(() => withVersion(pluginJson('1.2.3'), '9.9.9', '1.2.4'));
});

test('withVersion with CODELLO_ENTRY changes the codello entry, not an earlier key with the same version', () => {
  const text = '{\n  "metadata": { "version": "1.2.3" },\n  "plugins": [\n    { "name": "other", "version": "1.2.3" },\n    { "name": "codello", "version": "1.2.3" }\n  ]\n}\n';
  const out = withVersion(text, '1.2.3', '1.2.4', CODELLO_ENTRY);
  assert.equal(out, text.replace('{ "name": "codello", "version": "1.2.3" }', '{ "name": "codello", "version": "1.2.4" }'));
  assert.deepEqual(versionsOf(pluginJson('1.2.4'), out), { plugin: '1.2.4', marketplace: '1.2.4' });
});

test('prProblems refuses a changed or mismatched version', () => {
  const base = { plugin: '1.2.3', marketplace: '1.2.3' };
  assert.deepEqual(prProblems(base, base), []);
  assert.match(prProblems({ plugin: '1.2.4', marketplace: '1.2.4' }, base)[0], /changes the plugin version \(1\.2\.3 -> 1\.2\.4\)/);
  assert.equal(prProblems({ plugin: '1.2.3', marketplace: '1.2.4' }, base).length, 2);
});

test('end to end: bump once per push, skip when the version already moved, refuse a PR that sets it', () => {
  const repo = mkdtempSync(join(tmpdir(), 'cod-2918-plugin-'));
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const run = (...args) => spawnSync('node', [join(repo, 'scripts/plugin-version.mjs'), ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, PLUGIN_VERSION_ROOT: repo } });
  try {
    mkdirSync(join(repo, 'scripts'));
    mkdirSync(join(repo, 'plugin/.claude-plugin'), { recursive: true });
    mkdirSync(join(repo, '.claude-plugin'));
    copyFileSync(SCRIPT, join(repo, 'scripts/plugin-version.mjs'));
    writeFileSync(join(repo, 'plugin/.claude-plugin/plugin.json'), pluginJson('2.0.0'));
    writeFileSync(join(repo, '.claude-plugin/marketplace.json'), marketJson('2.0.0'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 'T');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    const before = git('rev-parse', 'HEAD');

    // A merged PR that changed only a skill.
    writeFileSync(join(repo, 'plugin/skill.md'), 'x\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'pr');
    assert.equal(run('check-pr', before).status, 0);
    const bump = run('bump-if-unchanged', before);
    assert.equal(bump.status, 0, bump.stderr);
    assert.equal(bump.stdout.trim(), '2.0.1');
    assert.deepEqual(versionsOf(readFileSync(join(repo, 'plugin/.claude-plugin/plugin.json'), 'utf8'), readFileSync(join(repo, '.claude-plugin/marketplace.json'), 'utf8')), { plugin: '2.0.1', marketplace: '2.0.1' });

    // The second run for the same push sees the version already moved.
    git('commit', '-q', '-am', 'chore: plugin 2.0.1');
    const again = run('bump-if-unchanged', before);
    assert.equal(again.status, 0);
    assert.equal(again.stdout.trim(), '');

    // A PR that sets the version fails the check.
    const check = run('check-pr', before);
    assert.equal(check.status, 1);
    assert.match(check.stderr, /Put it back to 2\.0\.0/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
