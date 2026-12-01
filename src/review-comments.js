'use strict';

const {escapeLatex} = require('./paper-data');
const INLINE_MARKER = 'scholar-review-inline:';

// Preserve the backtick delimiter length before Pandoc normalizes inline code.
// Only the explicit triple-backtick form is a comment; ordinary code stays code.
function prepareInlineComments(line) {
  let out = '', i = 0;
  while (i < line.length) {
    if (line.startsWith('<!--', i)) {
      const close = line.indexOf('-->', i + 4);
      if (close < 0) { out += line.slice(i); break; }
      out += line.slice(i, close + 3); i = close + 3; continue;
    }
    if (line[i] !== '`' || (i > 0 && line[i - 1] === '\\')) { out += line[i++]; continue; }
    let end = i;
    while (line[end] === '`') end++;
    const marker = line.slice(i, end);
    let close = end;
    while (close < line.length) {
      close = line.indexOf('`', close);
      if (close < 0) break;
      let after = close;
      while (line[after] === '`') after++;
      if (after - close === marker.length) break;
      close = after;
    }
    if (close < 0 || close >= line.length) { out += line.slice(i); break; }
    const content = line.slice(end, close), match = /^\{comment\}\s+([\s\S]*?)\s*$/i.exec(content);
    if (marker.length === 3 && match) out += '`' + INLINE_MARKER + Buffer.from(match[1], 'utf8').toString('base64') + '`';
    else out += line.slice(i, close + marker.length);
    i = close + marker.length;
  }
  return out;
}

// Knitr accepts {comment}, while Pandoc only recognizes fenced attributes such
// as {.comment}. Translate only real, closed comment fences, never examples.
function prepareCommentBlocks(markdown) {
  const lines = markdown.split('\n');
  let fence = null, htmlComment = false;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (htmlComment) { if (line.includes('-->')) htmlComment = false; continue; }
    if (!fence && /^ {0,3}<!--/.test(line)) { if (!line.includes('-->')) htmlComment = true; continue; }
    if (!fence && !/^(?: {4}|\t)/.test(line)) line = lines[i] = prepareInlineComments(line);
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!match) continue;
    const marker = match[1], tail = match[2];
    if (fence) {
      if (marker[0] === fence.char && marker.length >= fence.length && /^\s*$/.test(tail)) fence = null;
      continue;
    }
    fence = {char:marker[0], length:marker.length};
    if (!/^\s*\{comment(?:\s*,[^}]*)?\}\s*$/.test(tail)) continue;
    const closing = lines.slice(i + 1).some(next => {
      const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(next);
      return m && m[1][0] === marker[0] && m[1].length >= marker.length;
    });
    if (closing) lines[i] = line.slice(0, line.indexOf(marker) + marker.length) + '{.scholar-review-comment}';
  }
  return lines.join('\n');
}

function transformReviewComments(document, show) {
  let count = 0;
  const removed = Symbol('removed comment');
  const rawHtml = node => node?.t === 'RawInline' && node.c?.[0] === 'html' ? node.c[1].trim() : '';
  const start = '<!-- scholar:highlight -->', end = '<!-- scholar:end-highlight -->';
  function visit(value, hoisted = null) {
    if (Array.isArray(value)) {
      const output = [];
      for (let i = 0; i < value.length; i++) {
        const item = value[i];
        if (rawHtml(item) === start) {
          const close = value.findIndex((node, index) => index > i && rawHtml(node) === end);
          const attached = close > i && /^<!--[\s\S]*-->$/.test(rawHtml(value[close + 1]));
          const nested = close > i && value.slice(i + 1,close).some(node => rawHtml(node) === start);
          if (attached && !nested) {
            if (show) output.push({t:'RawInline',c:['latex','\\hl{']});
            for (const inner of value.slice(i + 1,close)) { const result = visit(inner,hoisted); if (result !== removed) output.push(result); }
            if (show) output.push({t:'RawInline',c:['latex','}']});
            i = close;
            continue;
          }
          continue;
        }
        if (rawHtml(item) === end) continue;
        // Margin floats cannot be placed inside footnotes or tables. Anchor
        // these notes immediately after the enclosing footnote or table.
        if (!hoisted && item && (item.t === 'Note' || item.t === 'Table')) {
          const pending = [];
          output.push(visit(item, pending));
          output.push(...pending.map(text => makeNote(text, item.t === 'Note')));
          continue;
        }
        const result = visit(item, hoisted);
        if (result !== removed) output.push(result);
      }
      return output;
    }
    if (!value || typeof value !== 'object') return value;
    let text = null, inline = false;
    if ((value.t === 'RawInline' || value.t === 'RawBlock') && value.c?.[0] === 'html') {
      const match = /^<!--([\s\S]*?)-->$/.exec(value.c[1].trim());
      if (match) { text = match[1]; inline = value.t === 'RawInline'; }
    } else if (value.t === 'CodeBlock' && value.c?.[0]?.[1]?.includes('scholar-review-comment')) text = value.c[1];
    else if (value.t === 'Code' && typeof value.c?.[1] === 'string' && value.c[1].startsWith(INLINE_MARKER)) {
      text = Buffer.from(value.c[1].slice(INLINE_MARKER.length), 'base64').toString('utf8');
      inline = true;
    }
    if (text !== null) {
      text = text.trim().replace(/\s+/g, ' ');
      if (!show || !text) return removed;
      count++;
      if (hoisted) { hoisted.push(text); return removed; }
      return makeNote(text, inline);
    }
    for (const key of Object.keys(value)) value[key] = visit(value[key], hoisted);
    return value;
  }
  function makeNote(text, inline) {
    return {t:inline ? 'RawInline' : 'RawBlock', c:['latex', `${inline ? '' : '\\leavevmode'}\\todo[nolist]{${escapeLatex(text)}}`]};
  }
  document.blocks = visit(document.blocks);
  return count;
}

module.exports = {prepareCommentBlocks, transformReviewComments};
