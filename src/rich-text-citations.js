'use strict';
const MarkdownIt = require('markdown-it');
const parser = new MarkdownIt({html:true});

// Joplin's rich-text editor serializes [@key] as \[@key\]. Repair this
// recognizable form for Pandoc only; never alter the note itself. Protect
// code and raw HTML so documentation and examples remain literal.
function restoreRichTextCitations(markdown) {
  const source = String(markdown || '');
  if (!source.includes('\\[')) return source;
  const blocked = new Set();
  for (const token of parser.parse(source, {})) {
    if (!['fence','code_block','html_block'].includes(token.type) || !token.map) continue;
    for (let line = token.map[0]; line < token.map[1]; line++) blocked.add(line);
  }
  let result = '', line = 0;
  for (let i = 0; i < source.length;) {
    const ch = source[i];
    if (ch === '\n') { result += ch; i++; line++; continue; }
    if (blocked.has(line)) {
      const end = source.indexOf('\n', i);
      const next = end < 0 ? source.length : end;
      result += source.slice(i, next); i = next; continue;
    }
    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4);
      if (end >= 0) {
        const chunk = source.slice(i, end + 3);
        result += chunk; line += (chunk.match(/\n/g) || []).length; i = end + 3; continue;
      }
    }
    if (ch === '<' && /^<\/?[A-Za-z][^>\n]*>/.test(source.slice(i))) {
      const end = source.indexOf('>', i) + 1;
      result += source.slice(i, end); i = end; continue;
    }
    if (source.startsWith('\\(', i) && (i === 0 || source[i - 1] !== '\\')) {
      const end = source.indexOf('\\)', i + 2);
      if (end >= 0) {
        const chunk = source.slice(i, end + 2);
        result += chunk; line += (chunk.match(/\n/g) || []).length; i = end + 2; continue;
      }
    }
    if (ch === '`' && (i === 0 || source[i - 1] !== '\\')) {
      const ticks = /^`+/.exec(source.slice(i))[0];
      const closePattern = new RegExp(`(?<!\u0060)${ticks}(?!\u0060)`, 'g');
      closePattern.lastIndex = i + ticks.length;
      const close = closePattern.exec(source);
      if (close) {
        const end = close.index + ticks.length;
        const chunk = source.slice(i, end);
        result += chunk; line += (chunk.match(/\n/g) || []).length; i = end; continue;
      }
    }
    if (ch === '$' && (i === 0 || source[i - 1] !== '\\')) {
      const delimiter = source[i + 1] === '$' ? '$$' : '$';
      const end = source.indexOf(delimiter, i + delimiter.length);
      if (end >= 0) {
        const chunk = source.slice(i, end + delimiter.length);
        result += chunk; line += (chunk.match(/\n/g) || []).length; i = end + delimiter.length; continue;
      }
    }
    if (ch === '\\' && (i === 0 || source[i - 1] !== '\\')) {
      const match = /^\\\[([^\r\n\[\]]{1,500}?)\\\](?![([])/.exec(source.slice(i));
      if (match && /(?:^|[\s;,(])-?@[\p{L}\p{N}_]/u.test(match[1])) {
        result += `[${match[1]}]`; i += match[0].length; continue;
      }
    }
    result += ch; i++;
  }
  return result;
}
module.exports = {restoreRichTextCitations};
