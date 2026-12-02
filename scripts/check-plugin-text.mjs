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

const HEADING = /^ {0,3}#{1,6}(\s|$)/;
const LIST_ITEM = /^(\s*([-*+]|\d{1,9}[.)]))(\s+|$)/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const SETEXT = /^ {0,3}(=+|-+)\s*$/;
const LINK_DEFINITION = /^ {0,3}\[[^\]]+\]:\s/;
const QUOTE_LEVEL = /^ {0,3}> ?/;
// A table row that starts with a pipe, or a delimiter row with or without the outer pipes.
const PIPE_ROW = /^\s*\|/;
const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
// HTML blocks that run to a closing tag, and those that run to a blank line.
const HTML_TO_TAG = [
  [/^\s{0,3}<(pre|script|style|textarea)(\s|>|$)/i, /<\/(pre|script|style|textarea)>/i],
  [/^\s{0,3}<!--/, /-->/],
  [/^\s{0,3}<\?/, /\?>/],
  [/^\s{0,3}<![A-Za-z]/, />/],
  [/^\s{0,3}<!\[CDATA\[/, /\]\]>/],
];
const HTML_TO_BLANK = /^\s{0,3}<\/?[A-Za-z]/;

/**
 * The fence a line opens: its character run, or null. Any indent counts, since a fence nested
 * in a list item is indented past three spaces. A backtick fence's info string can't hold a
 * backtick, so a line that starts with inline code like ```x``` opens no fence.
 */
function fenceOpen(body) {
  const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(body);
  if (!m) return null;
  if (m[1][0] === '`' && m[2].includes('`')) return null;
  return m[1];
}

/** Whether `body` closes the fence `fence`: the same character, at least as many, nothing after. */
function fenceCloses(body, fence) {
  const m = /^\s*(`{3,}|~{3,})\s*$/.exec(body);
  return Boolean(m && m[1][0] === fence[0] && m[1].length >= fence.length);
}

/** Whether `line` ends in a deliberate line break: two trailing spaces, a backslash, or <br>. */
function hardBreak(line) {
  return / {2,}$/.test(line) || /\\$/.test(line) || /<br\s*\/?>\s*$/i.test(line);
}

/** Whether `body` can't continue a paragraph because it starts a block of its own. */
function startsBlock(body) {
  return (
    fenceOpen(body) !== null ||
    HEADING.test(body) ||
    LIST_ITEM.test(body) ||
    PIPE_ROW.test(body) ||
    HTML_TO_BLANK.test(body) ||
    HTML_TO_TAG.some(([start]) => start.test(body)) ||
    RULE.test(body) ||
    SETEXT.test(body) ||
    LINK_DEFINITION.test(body)
  );
}

/** A line split into its blockquote depth and the text after every `>`. */
function splitQuote(line) {
  let depth = 0;
  let body = line;
  for (let m = QUOTE_LEVEL.exec(body); m; m = QUOTE_LEVEL.exec(body)) {
    depth++;
    body = body.slice(m[0].length);
  }
  return { depth, body };
}

/** The width of a line's leading whitespace, with a tab as four columns. */
function indentOf(body) {
  return /^[ \t]*/.exec(body)[0].replace(/\t/g, '    ').length;
}

/** Hard-wrap problems in one Markdown file's text. */
export function wrapProblems(path, text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const problems = [];
  let i = 0;
  // Front matter.
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) i = end + 1;
  }
  let fence = null; // { chars, depth } while inside a fenced block
  let html = null; // the closing pattern while inside an HTML block, or 'blank'
  let table = false; // inside a table, after its delimiter row
  let codeIndent = null; // the indent an indented code block needs while inside one
  let listIndent = null; // the content indent of the current list item, or null outside a list
  let prev = null; // the previous line when it was prose that a next line could continue
  let prevBlank = true;
  let lastBody = null; // the previous line's text when it was outside code, HTML, and tables
  for (; i < lines.length; i++) {
    const line = lines[i];
    const above = lastBody;
    lastBody = null;
    const { depth, body } = splitQuote(line);
    const blank = body.trim() === '';

    if (fence && depth < fence.depth) fence = null; // the quote ended, and the fence with it
    if (fence) {
      if (fenceCloses(body, fence.chars)) fence = null;
      prev = null;
      prevBlank = false;
      continue;
    }
    if (html) {
      if (html === 'blank' ? blank : html.test(line)) html = null;
      prev = null;
      prevBlank = blank;
      continue;
    }
    if (blank) {
      prev = null;
      prevBlank = true;
      table = false;
      continue;
    }

    // Indented code: indented four columns past the enclosing list item, after a blank line.
    const indent = indentOf(body);
    if (codeIndent !== null && indent < codeIndent) codeIndent = null;
    const needed = (listIndent ?? 0) + 4;
    if (codeIndent === null && prevBlank && prev === null && indent >= needed) codeIndent = needed;
    prevBlank = false;
    if (codeIndent !== null) {
      prev = null;
      continue;
    }

    const opened = fenceOpen(body);
    if (opened) {
      fence = { chars: opened, depth };
      prev = null;
      continue;
    }
    const toTag = HTML_TO_TAG.find(([start]) => start.test(body));
    if (toTag) {
      if (!toTag[1].test(body.replace(toTag[0], ''))) html = toTag[1];
      prev = null;
      continue;
    }
    if (HTML_TO_BLANK.test(body)) {
      html = 'blank';
      prev = null;
      continue;
    }
    if (table) {
      if (!startsBlock(body) || PIPE_ROW.test(body)) {
        prev = null;
        continue;
      }
      table = false;
    }
    if (above !== null && above.includes('|') && body.includes('|') && DELIMITER_ROW.test(body)) {
      // The line above was a table's header row, not prose.
      if (problems.length && problems[problems.length - 1].line === i) problems.pop();
      table = true;
      prev = null;
      continue;
    }

    const item = LIST_ITEM.exec(body);
    if (item) listIndent = item[0].length;
    else if (prev === null && indent === 0) listIndent = null;

    if (prev !== null && !startsBlock(body) && prev.depth === depth && !hardBreak(prev.line)) {
      problems.push({
        path,
        line: i + 1,
        joined: body.trim(),
        message:
          'continues the paragraph from the line above. Join them: write each paragraph, list item, and blockquote on one line and let the editor soft-wrap it. `node scripts/check-plugin-text.mjs --fix` joins them for you.',
      });
    }
    const prose = !(HEADING.test(body) || RULE.test(body) || SETEXT.test(body) || LINK_DEFINITION.test(body) || PIPE_ROW.test(body));
    prev = prose ? { line, depth } : null;
    lastBody = body;
  }
  return problems;
}

/** `text` with every line wrapProblems flags joined onto the line above it with one space. */
export function unwrap(path, text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const joins = new Map(wrapProblems(path, text).map((p) => [p.line - 1, p.joined]));
  const out = [];
  text.replace(/\r\n/g, '\n').split('\n').forEach((line, i) => {
    if (joins.has(i)) out[out.length - 1] = `${out[out.length - 1].trimEnd()} ${joins.get(i)}`;
    else out.push(line);
  });
  return out.join(eol);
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
  const fix = argv.includes('--fix');
  argv = argv.filter((a) => a !== '--fix');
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
