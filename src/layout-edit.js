'use strict';
const MarkdownIt = require('markdown-it');
const {splitFrontMatter} = require('./metadata-editor');
const parser = new MarkdownIt({html:true});

function landscapeEdit(text, cursor) {
  if (!Number.isInteger(cursor) || cursor < 0 || cursor > text.length) throw new Error('Place the cursor inside a table in the Markdown editor.');
  const head = splitFrontMatter(text).head;
  const source = head.replace(/[^\r\n]/g, ' ') + text.slice(head.length);
  const lines = text.split(/\r?\n/), starts = []; let offset = 0;
  for (const line of lines) { starts.push(offset); offset += line.length + (text.slice(offset + line.length, offset + line.length + 2) === '\r\n' ? 2 : 1); }
  const tokens = parser.parse(source, {}), newline = text.includes('\r\n') ? '\r\n' : '\n';
  for (const token of tokens) {
    if (token.type !== 'table_open' || !token.map || token.level !== 0) continue;
    let first=token.map[0], last=token.map[1]-1, before=first-1, after=last+1;
    while (before>=0 && !lines[before].trim()) before--;
    while (after<lines.length && !lines[after].trim()) after++;
    const canonical = line => /^Table:\s*/i.test(line || '');
    const numbered = line => /^(?:\*\*)?Table\s+\d+[.:]\s+\S/i.test(line || '');
    if (before>=0 && canonical(lines[before])) first=before;
    else if (after<lines.length && canonical(lines[after])) last=after;
    else if (after<lines.length && numbered(lines[after])) last=after;
    else if (before>=0 && numbered(lines[before])) first=before;
    const from=starts[first], to=starts[last]+lines[last].length;
    if (cursor < from || cursor > to) continue;
    if (/::: ?\{[^\n]*\.landscape-table[^\n]*\}\s*$/i.test(text.slice(0,from))) throw new Error('This table is already marked for landscape.');
    return {from,to,insert:`::: {.landscape-table}${newline}${newline}${text.slice(from,to)}${newline}${newline}:::`};
  }
  throw new Error('Place the cursor inside a Markdown table or its caption, then try again.');
}
module.exports = {landscapeEdit};
