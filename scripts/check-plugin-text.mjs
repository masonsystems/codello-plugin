#!/usr/bin/env node
/**
 * Text checks for the plugin's Markdown.
 *
 * 1. Old product name. CodeToGo is now Codello: the CLI is `codello`, the
 *    command namespace is `/codello:`, and the state folder is `~/.codello`.
 *    Skill text that says `codetogo` sends agents to a name that is going away
 *    (codello-plugin PRs #25 and #38). Lines that name the old product on
 *    purpose, such as the upgrade notes, are listed in ALLOWED_OLD_NAME with a
 *    reason each.
 * 2. Hard-wrapped Markdown. A paragraph, list item, or blockquote is one line,
 *    however long; the editor soft-wraps it (codello-plugin PR #71). A prose
 *    line followed by another prose line in the same block fails.
 *
 * Usage:
 *   node scripts/check-plugin-text.mjs [--fix] [file ...]
 *       With no files, checks README.md and every .md file under plugin/.
 *       --fix joins hard-wrapped lines first, then checks.
 *
 * Exit codes: 0 clean, 1 a check failed, 2 the script could not run.
 */

import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Lines that may say `codetogo`. Each entry matches a line in `path` that
 * contains `text`; keep `text` specific enough to match only that line.
 */
export const ALLOWED_OLD_NAME = [
  { path: 'README.md', text: '## Upgrading from codetogo', reason: 'upgrade notes for users of the old plugin' },
  { path: 'README.md', text: 'the old `codetogo` names are gone', reason: 'upgrade notes for users of the old plugin' },
  { path: 'README.md', text: '/plugin uninstall codetogo@codetogo-marketplace', reason: 'removes the old plugin' },
  { path: 'README.md', text: '/plugin marketplace remove codetogo-marketplace', reason: 'removes the old marketplace' },
  { path: 'README.md', text: 'names a `/codetogo:` command', reason: 'tells users to edit prompts that still use the old namespace' },
  { path: 'README.md', text: 'installs both a `codello` and a `codetogo` binary', reason: 'explains the CLI deprecation window and the state folder move' },
  { path: 'README.md', text: '(or the older `CODETOGO_SESSION`)', reason: 'older hosts still set the old variable' },
  { path: 'README.md', text: '(`CODELLO_CONFIG_DIR`, else `~/.codetogo`)', reason: 'the mod falls back to ~/.codetogo, which works before and after the state folder move' },
  { path: 'plugin/skills/cli/SKILL.md', text: '(`[codetogo] ` on hosts running an older CLI', reason: 'older CLIs still print the old prefix' },
  { path: 'plugin/skills/cli/SKILL.md', text: '`~/.codetogo/auth.json`:', reason: '~/.codetogo works on every host: it is the folder before the move and a symlink to ~/.codello after it' },
  { path: 'plugin/skills/cli/SKILL.md', text: 'SRV=$(jq -r .serverId ~/.codetogo/auth.json)', reason: '~/.codetogo works on every host: it is the folder before the move and a symlink to ~/.codello after it' },
  { path: 'plugin/skills/cli/SKILL.md', text: '(`~/.codetogo/snapshots/`', reason: '~/.codetogo works on every host: it is the folder before the move and a symlink to ~/.codello after it' },
  { path: 'plugin/evals/spawn-prompt-file-old-cli/prompt.md', text: 'Usage: codetogo spawn', reason: 'the eval reproduces an older CLI on purpose' },
];

/** Files the hard-wrap check skips. Each entry needs a reason. */
export const ALLOWED_WRAPPED = [
  { pattern: /^plugin\/evals\/[^/]+\/prompt\.md$/, reason: 'an eval prompt is the literal message the agent receives, so each line break is part of the test input' },
];

const OLD_NAME = /codetogo/i;

/** `codetogo` problems in one file's text, one per line. */
export function oldNameProblems(path, text, allowed = ALLOWED_OLD_NAME) {
  const problems = [];
  text.split('\n').forEach((line, i) => {
    if (!OLD_NAME.test(line)) return;
    if (allowed.some((a) => a.path === path && line.includes(a.text))) return;
    problems.push({
      path,
      line: i + 1,
      message:
        'says "codetogo", the old product name. Write `codello` for the CLI, `/codello:` for commands, `CODELLO_*` for variables, and `~/.codello` for the state folder. ' +
        'If the line names the old product on purpose, add it to ALLOWED_OLD_NAME in scripts/check-plugin-text.mjs with a reason.',
    });
  });
  return problems;
}

// Any indent: a fence nested in a list item is indented past three spaces.
const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^ {0,3}#{1,6}(\s|$)/;
const LIST_ITEM = /^\s*([-*+]|\d{1,9}[.)])(\s+|$)/;
const TABLE = /^\s*\|/;
const HTML = /^\s*<\/?[A-Za-z!]/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const BLOCKQUOTE = /^ {0,3}>/;
const SETEXT = /^ {0,3}(=+|-+)\s*$/;
const LINK_DEFINITION = /^ {0,3}\[[^\]]+\]:\s/;

/** Whether `line` ends in a deliberate line break: two trailing spaces, a backslash, or <br>. */
function hardBreak(line) {
  return / {2,}$/.test(line) || /\\$/.test(line) || /<br\s*\/?>\s*$/i.test(line);
}

/** Whether `line` can't continue a paragraph because it starts a block of its own. */
function startsBlock(line) {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    LIST_ITEM.test(line) ||
    TABLE.test(line) ||
    HTML.test(line) ||
    RULE.test(line) ||
    SETEXT.test(line) ||
    LINK_DEFINITION.test(line)
  );
}

/** Hard-wrap problems in one Markdown file's text. */
export function wrapProblems(path, text) {
  const lines = text.split('\n');
  const problems = [];
  let i = 0;
  // Front matter.
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) i = end + 1;
  }
  let fence = null; // the fence string while inside a fenced block
  let prev = null; // the previous line when it was prose that a next line could continue
  let inIndentedCode = false;
  let inList = false;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      const m = FENCE.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) fence = null;
      prev = null;
      continue;
    }
    const f = FENCE.exec(line);
    if (f) {
      fence = f[1];
      prev = null;
      continue;
    }
    if (line.trim() === '') {
      prev = null;
      inIndentedCode = false;
      continue;
    }
    // Indented code: four or more spaces after a blank line, outside a list.
    const indented = /^( {4,}|\t)/.test(line);
    if (inIndentedCode || (indented && prev === null && !inList && (i === 0 || lines[i - 1].trim() === ''))) {
      inIndentedCode = indented || inIndentedCode;
      if (inIndentedCode) {
        prev = null;
        continue;
      }
    }
    if (LIST_ITEM.test(line)) inList = true;
    else if (!indented && prev === null) inList = false;

    const quoted = BLOCKQUOTE.test(line);
    const body = quoted ? line.replace(/^ {0,3}>\s?/, '') : line;
    if (prev !== null && !startsBlock(body) && body.trim() !== '' && prev.quoted === quoted && !hardBreak(prev.line)) {
      problems.push({
        path,
        line: i + 1,
        joined: body.trim(),
        message:
          'continues the paragraph from the line above. Join them: write each paragraph, list item, and blockquote on one line and let the editor soft-wrap it. `node scripts/check-plugin-text.mjs --fix` joins them for you.',
      });
    }
    const bodyIsProse = body.trim() !== '' && !(FENCE.test(body) || HEADING.test(body) || TABLE.test(body) || HTML.test(body) || RULE.test(body) || SETEXT.test(body) || LINK_DEFINITION.test(body));
    prev = bodyIsProse ? { line, quoted } : null;
  }
  return problems;
}

/** `text` with every line wrapProblems flags joined onto the line above it with one space. */
export function unwrap(path, text) {
  const joins = new Map(wrapProblems(path, text).map((p) => [p.line - 1, p.joined]));
  const out = [];
  text.split('\n').forEach((line, i) => {
    if (joins.has(i)) out[out.length - 1] = `${out[out.length - 1].trimEnd()} ${joins.get(i)}`;
    else out.push(line);
  });
  return out.join('\n');
}

/** README.md and every .md file under plugin/, relative to `base`. */
export function defaultFiles(base = root) {
  const out = ['README.md'];
  const walk = (dir) => {
    for (const entry of readdirSync(join(base, dir), { withFileTypes: true })) {
      const rel = join(dir, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (entry.name.endsWith('.md')) out.push(rel.split(sep).join('/'));
    }
  };
  walk('plugin');
  return out.sort();
}

/** Every problem in `files`, which are paths relative to `base`. */
export function checkFiles(files, base = root) {
  const problems = [];
  for (const path of files) {
    const text = readFileSync(join(base, path), 'utf8');
    problems.push(...oldNameProblems(path, text));
    if (checksWrap(path)) problems.push(...wrapProblems(path, text));
  }
  return problems;
}

function checksWrap(path) {
  return !ALLOWED_WRAPPED.some((a) => a.pattern.test(path));
}

function main(argv) {
  const fix = argv[0] === '--fix';
  if (fix) argv = argv.slice(1);
  const files = argv.length ? argv.map((f) => relative(root, f).split(sep).join('/')) : defaultFiles();
  let problems;
  try {
    if (fix) {
      for (const path of files.filter(checksWrap)) {
        const text = readFileSync(join(root, path), 'utf8');
        const fixed = unwrap(path, text);
        if (fixed !== text) writeFileSync(join(root, path), fixed);
      }
    }
    problems = checkFiles(files);
  } catch (err) {
    console.error(`check-plugin-text: ${err.message}`);
    return 2;
  }
  for (const p of problems) console.error(`${p.path}:${p.line}: ${p.message}`);
  if (problems.length) {
    console.error(`\n${problems.length} problem(s) in the plugin's Markdown.`);
    return 1;
  }
  console.log(`Checked ${files.length} Markdown files: no old product name, no hard-wrapped paragraphs.`);
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
