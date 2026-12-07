'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {restoreRichTextCitations} = require('../src/rich-text-citations');

test('restores rich-text citation brackets in prose without altering code, HTML, math, links, or double escapes', () => {
  const source = [
    'A claim \\[@smith2023\\] and \\[see @doe2020, p. 3; -@smith2023\\].',
    'Literal: `\\[@code\\]` and ``multiline\n\\[@code2\\]``.',
    'A link \\[@link\\](https://example.org) and \\\\[@literal\\\\].',
    '$\\[@math\\]$, \\(\\[@math2\\]\\), <span title="\\[@attribute\\]">HTML</span> and <!-- \\[@comment\\] -->.',
    '', '```md', '\\[@fenced\\]', '```', '', '    \\[@indented\\]', '',
    '<div>', '\\[@html\\]', '</div>', '', 'After \\[@last\\].',
  ].join('\n');
  const expected = source.replace('\\[@smith2023\\]', '[@smith2023]')
    .replace('\\[see @doe2020, p. 3; -@smith2023\\]', '[see @doe2020, p. 3; -@smith2023]')
    .replace('\\[@last\\]', '[@last]');
  assert.equal(restoreRichTextCitations(source), expected);
});
