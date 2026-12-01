// Text checks for the plugin's Markdown: no old product name, no hard-wrapped paragraphs.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkFiles, defaultFiles, oldNameProblems, unwrap, wrapProblems } from '../scripts/check-plugin-text.mjs';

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

test('the plugin Markdown in this repo passes both checks', () => {
  const files = defaultFiles();
  assert.ok(files.includes('README.md') && files.includes('plugin/skills/cli/SKILL.md'));
  assert.deepEqual(checkFiles(files), []);
});
