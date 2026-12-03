'use strict';

// Pandoc's citeproc otherwise puts the bibliography at the end, even when a
// References heading appears earlier. Work on the parsed document so headings
// in code blocks and quoted examples cannot be mistaken for real headings.
function mayHaveBibliographyHeading(markdown) {
  return /\b(?:references|bibliography|works)\b/i.test(String(markdown || ''));
}

function headingText(inlines) {
  if (!Array.isArray(inlines)) return '';
  return inlines.map(node => {
    if (!node || typeof node !== 'object') return '';
    if (node.t === 'Str') return node.c || '';
    if (node.t === 'Space' || node.t === 'SoftBreak' || node.t === 'LineBreak') return ' ';
    if (node.t === 'Code') return node.c?.[1] || '';
    if (node.t === 'Span' || node.t === 'Link') return headingText(node.c?.[1]);
    if (node.t === 'Quoted') return headingText(node.c?.[1]);
    return Array.isArray(node.c) ? headingText(node.c) : '';
  }).join('').replace(/\s+/g, ' ').trim();
}

function hasExplicitBibliography(node) {
  if (Array.isArray(node)) return node.some(hasExplicitBibliography);
  if (!node || typeof node !== 'object') return false;
  if (node.t === 'Div') {
    const id = node.c?.[0]?.[0];
    if (id === 'refs' || (typeof id === 'string' && id.endsWith('__refs'))) return true;
  }
  return Object.values(node).some(hasExplicitBibliography);
}

function placeBibliography(document) {
  const blocks = document?.blocks;
  if (!Array.isArray(blocks) || hasExplicitBibliography(blocks)) return false;
  const index = blocks.findIndex(block => block?.t === 'Header' && /^(?:references|bibliography|works cited)$/i.test(headingText(block.c?.[2])));
  // A final heading is already handled by Pandoc, including its unnumbered
  // bibliography-heading behavior. Preserve that behavior and its TOC entry.
  if (index < 0 || index === blocks.length - 1) return false;
  const header = blocks[index];
  // Avoid two identical HTML/LaTeX anchor IDs if the heading is itself #refs.
  // The inserted bibliography div retains that destination just below it.
  if (header.c?.[1]?.[0] === 'refs') header.c[1][0] = '';
  blocks.splice(index + 1, 0, {t:'Div', c:[['refs', [], []], []]});
  return true;
}

module.exports = {mayHaveBibliographyHeading, placeBibliography};
