'use strict';
const MarkdownIt = require('markdown-it');
const {splitFrontMatter} = require('./metadata-editor');
const parser = new MarkdownIt({html:true});

// The guided editor deliberately accepts a conservative subset. Unknown Pandoc
// markup stays untouched instead of being silently flattened or reinterpreted.
const keyPattern = /^[\p{L}\p{N}_][\p{L}\p{N}_:.#$%&+?~/-]*$/u;
const locatorPattern = /^(?:(?:p{1,2}\.|pages?|chapters?|chap\.|ch\.|sections?|secs?\.|§{1,2}|volumes?|vols?\.|lines?|ll?\.|figures?|figs?\.|paragraphs?|paras?\.|notes?|nn?\.)\s*)?(?:\d+|[ivxlcdm]+)(?:\s*[-–—,]\s*(?:\d+|[ivxlcdm]+))*(?=$|,\s)/i;
function parseItems(content) {
  if (!content || /[\r\n\[\]{}\\`]/.test(content)) throw new Error('This citation uses complex Markdown. Please edit it directly in the Markdown editor.');
  return content.split(';').map(part => {
    const raw = part.trim();
    const m = /^(.*?)(-?)@([\p{L}\p{N}_][\p{L}\p{N}_:.#$%&+?~/-]*)(.*)$/u.exec(raw);
    if (!m || !keyPattern.test(m[3]) || (m[1] && !/[\s(]$/.test(m[1])) || /@/.test(m[1] + m[4])) throw new Error('This citation uses unsupported syntax. Please edit it directly in Markdown.');
    const tail = m[4].trim();
    if (tail && !tail.startsWith(',')) throw new Error('This citation uses unsupported syntax. Please edit it directly in Markdown.');
    const extra = tail ? tail.slice(1).trim() : '';
    const locator = locatorPattern.exec(extra)?.[0] || '';
    const suffix = locator ? extra.slice(locator.length).replace(/^,\s*/, '') : extra;
    return {key:m[3], prefix:m[1].trim(), locator, suffix, suppress:!!m[2], raw};
  });
}
function parseBracketed(citation) {
  const match = /^(\\?\[)([^\[\]\r\n]+?)(\\?\])$/.exec(citation);
  if (!match || (match[1].startsWith('\\') !== match[3].startsWith('\\'))) throw new Error('Select a bracketed Pandoc citation, such as [@smith2020].');
  return {escaped:match[1].startsWith('\\'), items:parseItems(match[2])};
}
function findCitation(text, head) {
  if (typeof text !== 'string' || !Number.isInteger(head) || head < 0 || head > text.length) throw new Error('Could not read the editor position.');
  const {head:front} = splitFrontMatter(text);
  if (head < front.length) throw new Error('Place the cursor inside a citation in the paper, outside YAML metadata.');
  const source = front.replace(/[^\r\n]/g, ' ') + text.slice(front.length);
  const blocked = new Set();
  for (const token of parser.parse(source, {})) if (token.map && ['fence','code_block','html_block'].includes(token.type)) for (let i=token.map[0]; i<token.map[1]; i++) blocked.add(i);
  const lineStart = head === 0 ? 0 : text.lastIndexOf('\n', head-1) + 1;
  const lineEnd = text.indexOf('\n', head);
  const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
  const lineNo = text.slice(0,lineStart).split('\n').length - 1;
  if (blocked.has(lineNo)) throw new Error('Place the cursor in a citation outside code or HTML.');
  const matches = [...line.matchAll(/\\?\[[^\[\]\r\n]*@[^\[\]\r\n]*\\?\](?![([])/gu)];
  const hit = matches.find(m => head >= lineStart+m.index && head <= lineStart+m.index+m[0].length);
  if (!hit) throw new Error('Place the cursor inside a bracketed citation such as [@smith2020], then choose Edit citation.');
  const before = line.slice(0,hit.index);
  const prior = source.slice(0,lineStart+hit.index);
  // Refuse code spans, comments, inline math, and image/link labels.
  if (before.endsWith('!') || prior.lastIndexOf('<!--') > prior.lastIndexOf('-->') || before.lastIndexOf('<') > before.lastIndexOf('>') || prior.lastIndexOf('\\(') > prior.lastIndexOf('\\)') || (prior.match(/(?<!\\)\$\$/g) || []).length % 2 || /(?:^|[^\\])`[^`]*$/.test(before) || /(?:^|[^\\])\$[^$]*$/.test(before)) throw new Error('Place the cursor in a citation outside code, images, comments, or math.');
  const parsed = parseBracketed(hit[0]);
  return {...parsed, from:lineStart+hit.index, to:lineStart+hit.index+hit[0].length, original:hit[0]};
}
function serializeCitation(items, originalItems = [], escaped = false) {
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error('Keep at least one source in the citation.');
  const parts = items.map(item => {
    if (!item || !keyPattern.test(item.key || '')) throw new Error('One citation key is invalid.');
    for (const field of ['prefix','locator','suffix']) if (typeof item[field] !== 'string' || item[field].length > 1000 || /[\r\n\[\]{};@\\`]/.test(item[field])) throw new Error('Citation fields cannot contain line breaks, brackets, braces, semicolons, @, backslashes, or code markup.');
    if (typeof item.suppress !== 'boolean') throw new Error('Invalid author setting.');
    const previous = originalItems.find(old => old.raw === item.raw && old.key === item.key && old.prefix === item.prefix && old.locator === item.locator && old.suffix === item.suffix && old.suppress === item.suppress);
    if (previous) return previous.raw;
    return `${item.prefix.trim() ? item.prefix.trim()+' ' : ''}${item.suppress ? '-' : ''}@${item.key}${item.locator.trim() ? ', '+item.locator.trim() : ''}${item.suffix.trim() ? ', '+item.suffix.trim() : ''}`;
  });
  return `${escaped?'\\':''}[${parts.join('; ')}${escaped?'\\':''}]`;
}
module.exports = {findCitation, parseBracketed, serializeCitation};
