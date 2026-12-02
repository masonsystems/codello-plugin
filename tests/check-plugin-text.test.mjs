// Text checks for the plugin's Markdown: no old product name, no hard-wrapped paragraphs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { checkFiles, defaultFiles, oldNameProblems, unwrap, wrapProblems } from '../scripts/check-plugin-text.mjs';

const SCRIPT = new URL('../scripts/check-plugin-text.mjs', import.meta.url).pathname;
const lines = (problems) => problems.map((p) => p.line);

test('the old product name fails, with the current name in the message', () => {
  const text = 'Run `codello ls`.\nRun `codetogo ls`.\nRead ~/.codetogo/auth.json.\nUse /CodeToGo:spawn.\n';
  const problems = oldNameProblems('plugin/skills/x/SKILL.md', text);
  assert.deepEqual(lines(problems), [2, 3, 4]);
  assert.match(problems[0].message, /`codello` for the CLI/);
  assert.match(problems[0].message, /`~\/\.codello` for the state folder/);
  assert.match(problems[0].message, /ALLOWED_OLD_NAME in scripts\/check-plugin-text\.mjs/);
});

test('an allowed line may say codetogo, but only in its own file', () => {
  const allowed = [{ path: 'README.md', text: '## Upgrading from codetogo', reason: 'r' }];
  assert.deepEqual(oldNameProblems('README.md', '## Upgrading from codetogo\n', allowed), []);
  assert.deepEqual(lines(oldNameProblems('plugin/README.md', '## Upgrading from codetogo\n', allowed)), [1]);
  assert.deepEqual(lines(oldNameProblems('README.md', '## Upgrading from codetogo\nRun codetogo ls.\n', allowed)), [2]);
});

test('a paragraph, list item, or blockquote continued on the next line fails', () => {
  const text = [
    'One paragraph that the author',
    'wrapped by hand.',
    '',
    '- A list item that',
    '  goes on here.',
    '',
    '> A quote that',
    '> goes on here.',
    '',
  ].join('\n');
  assert.deepEqual(lines(wrapProblems('a.md', text)), [2, 5, 8]);
});

test('blocks that keep their line breaks pass', () => {
  const text = [
    '---',
    'name: x',
    'description: front matter',
    '---',
    '',
    '# Heading',
    'A paragraph right under a heading.',
    '',
    '```bash',
    'line one',
    'line two',
    '```',
    '',
    '| a | b |',
    '| - | - |',
    '| 1 | 2 |',
    '',
    'A paragraph that introduces a list:',
    '- first',
    '- second',
    '  1. nested',
    '  2. nested',
    '',
    '1. **Step.** Run this:',
    '   ```bash',
    '   echo one',
    '   echo two',
    '   ```',
    '   Then this.',
    '   - **Nested.** Run this too:',
    '     ```bash',
    '     echo three',
    '     echo four',
    '     ```',
    '',
    'Some text:',
    '',
    '    indented code',
    '    more code',
    '',
    '<details>',
    '<summary>More</summary>',
    '</details>',
    '',
    'An address line  ',
    'with a deliberate break.',
    '',
    '[docs]: https://codello.app/docs',
    '[home]: https://codello.app',
    '',
  ].join('\n');
  assert.deepEqual(wrapProblems('a.md', text), []);
});

test('unwrap joins the wrapped lines with one space and changes nothing else', () => {
  const text = 'Wrapped\nparagraph.\n\n- Item\n  continued.\n- Next\n\n> Quote\n> continued.\n';
  assert.equal(unwrap('a.md', text), 'Wrapped paragraph.\n\n- Item continued.\n- Next\n\n> Quote continued.\n');
  assert.deepEqual(wrapProblems('a.md', unwrap('a.md', text)), []);
});

test('nested blockquotes join without a stray >, and CRLF files keep CRLF', () => {
  assert.equal(unwrap('a.md', '> > one\n> > two\n'), '> > one two\n');
  assert.equal(unwrap('a.md', 'One\r\ntwo\r\n'), 'One two\r\n');
});

test('a line that starts with inline code opens no fence', () => {
  const text = '```x``` is inline code here\nand this wraps.\n\nLater para\nwraps too.\n';
  assert.deepEqual(lines(wrapProblems('a.md', text)), [2, 5]);
});

test('a fence closes only on the same character, at least as long', () => {
  assert.deepEqual(lines(wrapProblems('a.md', '```\n~~~\nx\ny\n```\nAfter\nwrapped.\n')), [7]);
  assert.deepEqual(lines(wrapProblems('a.md', '````md\n```\ninner\n```\n````\nAfter\nwrapped.\n')), [7]);
});

test('a paragraph inside a list item is not indented code', () => {
  // Four spaces is the item's content indent plus one, so this is a wrapped paragraph.
  assert.deepEqual(lines(wrapProblems('a.md', '1. item\n\n    para in the item\n    continued.\n')), [4]);
});

test('more blocks that keep their line breaks pass', () => {
  const cases = {
    fenceInQuote: '> ```\n> line a\n> line b\n> ```\n',
    fenceInNestedQuote: '> > ```\n> > line a\n> > line b\n> > ```\n',
    pipelessTable: 'a | b\n--- | ---\n1 | 2\n3 | 4\n',
    pipeTableWithBareRow: '| a |\n|---|\nnot a pipe\nstill a row\n',
    indentedCodeInList: '- item\n\n        code a\n        code b\n',
    pre: '<pre>\nline a\nline b\n</pre>\n',
    comment: '<!--\nline a\nline b\n-->\n',
    frontMatterCRLF: '---\r\nname: x\r\ndescription: y\r\n---\r\n',
    lazyQuote: '> quote\nlazy\n',
    brBreak: 'Line one<br>\nline two\n',
  };
  for (const [name, text] of Object.entries(cases)) assert.deepEqual(wrapProblems('a.md', text), [], name);
});

test('--fix works after the file arguments too', () => {
  const dir = mkdtempSync(join(tmpdir(), 'plugin-text-'));
  try {
    const file = join(dir, 'a.md');
    writeFileSync(file, 'Wrapped\nparagraph.\n');
    const run = spawnSync(process.execPath, [SCRIPT, file, '--fix'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(file, 'utf8'), 'Wrapped paragraph.\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the plugin Markdown in this repo passes both checks', () => {
  const files = defaultFiles();
  assert.ok(files.includes('README.md') && files.includes('plugin/skills/cli/SKILL.md'));
  assert.deepEqual(checkFiles(files), []);
});
