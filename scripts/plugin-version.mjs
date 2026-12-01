#!/usr/bin/env node
/**
 * Set the plugin's version on merge, and keep PRs from setting it (COD-2918).
 *
 * The version lives in two files, plugin/.claude-plugin/plugin.json and the
 * codello entry of .claude-plugin/marketplace.json, and Claude Code updates a
 * marketplace install only when it rises. Every PR used to raise it itself, so
 * two open PRs claimed the same number and the second to merge had to bump
 * again. Now a PR never touches it, and .github/workflows/set-version.yml
 * raises the patch version once after each push to main.
 *
 * Usage:
 *   node scripts/plugin-version.mjs show
 *   node scripts/plugin-version.mjs bump-if-unchanged <ref>
 *       Raise the patch version in both files when main's version still
 *       equals the version at <ref> (the commit before the push). Prints the
 *       new version, or nothing when the version already moved.
 *   node scripts/plugin-version.mjs check-pr <base-ref>
 *       Fail when the PR changes either version or the two files disagree.
 *
 * Exit codes: 0 done, 1 a check failed, 2 the script could not run.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.PLUGIN_VERSION_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..');
export const PLUGIN = 'plugin/.claude-plugin/plugin.json';
export const MARKETPLACE = '.claude-plugin/marketplace.json';

/** The patch version after `version`, which must be X.Y.Z. */
export function nextPatch(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`"${version}" is not X.Y.Z`);
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

/** The two versions in the files' text: `{ plugin, marketplace }`. */
export function versionsOf(pluginText, marketplaceText) {
  const plugin = JSON.parse(pluginText).version;
  const entry = (JSON.parse(marketplaceText).plugins ?? []).find((p) => p.name === 'codello');
  return { plugin, marketplace: entry?.version };
}

/**
 * Replace the version in a manifest's text without reformatting the rest of
 * it. With `after`, look only past the first match of that pattern, so the
 * marketplace's codello entry changes and not another key that holds the
 * same version string. The entry lists "name" before "version".
 */
export function withVersion(text, from, to, after = null) {
  const found = after ? after.exec(text) : null;
  if (after && !found) throw new Error(`no ${after} to find the version after`);
  const start = found ? found.index + found[0].length : 0;
  const pattern = new RegExp(`("version"\\s*:\\s*")${from.replaceAll('.', '\\.')}(")`);
  const tail = text.slice(start);
  if (!pattern.test(tail)) throw new Error(`no "version": "${from}" to replace`);
  return text.slice(0, start) + tail.replace(pattern, `$1${to}$2`);
}

/** Where the codello entry starts in marketplace.json. */
export const CODELLO_ENTRY = /"plugins"\s*:\s*\[[\s\S]*?"name"\s*:\s*"codello"/;

/** Problems with a PR's versions, compared with the base branch's. */
export function prProblems(pr, base) {
  const problems = [];
  if (pr.plugin !== pr.marketplace) problems.push(`${PLUGIN} says ${pr.plugin} but ${MARKETPLACE} says ${pr.marketplace}.`);
  if (pr.plugin !== base.plugin || pr.marketplace !== base.marketplace) {
    problems.push(
      `This PR changes the plugin version (${base.plugin} -> ${pr.plugin}). Put it back to ${base.plugin}: ` +
        'the Set plugin version workflow raises it after the PR merges, so two open PRs never claim the same number.',
    );
  }
  return problems;
}

function git(...args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

const read = (file) => readFileSync(join(root, file), 'utf8');
const readAt = (ref, file) => git('show', `${ref}:${file}`);

function main([command, ref]) {
  const now = versionsOf(read(PLUGIN), read(MARKETPLACE));
  if (command === 'show') {
    console.log(now.plugin);
    return 0;
  }
  if (!ref) throw new Error(`${command ?? '(none)'} needs a git ref`);
  const then = versionsOf(readAt(ref, PLUGIN), readAt(ref, MARKETPLACE));
  if (command === 'check-pr') {
    const problems = prProblems(now, then);
    for (const p of problems) console.error(p);
    return problems.length > 0 ? 1 : 0;
  }
  if (command === 'bump-if-unchanged') {
    if (now.plugin !== then.plugin) return 0;
    if (now.plugin !== now.marketplace) throw new Error(`${PLUGIN} says ${now.plugin} but ${MARKETPLACE} says ${now.marketplace}`);
    const next = nextPatch(now.plugin);
    writeFileSync(join(root, PLUGIN), withVersion(read(PLUGIN), now.plugin, next));
    writeFileSync(join(root, MARKETPLACE), withVersion(read(MARKETPLACE), now.plugin, next, CODELLO_ENTRY));
    console.log(next);
    return 0;
  }
  throw new Error(`unknown command "${command}"; expected show, bump-if-unchanged, or check-pr`);
}

// Compare real paths: on macOS a temp path under /var is a link to /private/var.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`plugin-version: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
