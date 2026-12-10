'use strict';

// Work on Pandoc's parsed tree, not the raw note, so examples in code and
// comments cannot accidentally become glosses. Both filters receive the same
// sequence number even when their syntaxes are interleaved.
function indexGlosses(document) {
  const ids = new Set(), blocks = [], glossTexts = [];
  function visit(node) {
    if (Array.isArray(node)) { for (const child of node) visit(child); return; }
    if (!node || typeof node !== 'object') return;
    const isGlossify = node.t === 'CodeBlock' && node.c?.[0]?.[1]?.includes('gloss');
    const isLing = node.t === 'Div' && node.c?.[0]?.[1]?.includes('ex');
    if (isGlossify || isLing) {
      const attr = node.c[0], id = attr[0];
      if (id && ids.has(id)) throw new Error(`Duplicate linguistic example label "${id}".`);
      if (id) ids.add(id);
      blocks.push({id, kind:isGlossify ? 'glossify' : 'ling'});
      attr[2] = (attr[2] || []).filter(pair => pair[0] !== 'scholar-number');
      attr[2].push(['scholar-number', String(blocks.length)]);
      if (isGlossify) glossTexts.push(node.c[1]);
      if (isLing) return; // A sub-example is part of its containing example.
    }
    if (['Code','CodeBlock','RawBlock','RawInline','Math'].includes(node.t)) return;
    for (const value of Object.values(node)) visit(value);
  }
  visit(document.blocks || []);
  return {blocks, ids, glossTexts};
}
function mayHaveGlosses(body) {
  return /(?:`{3,}|~{3,})[^\n]*\bgloss\b|:{3,}[^\n]*\bex\b/.test(String(body || ''));
}
function bibliographyCitationKeys(document, glosses) {
  const keys = new Set();
  function visit(node) {
    if (Array.isArray(node)) { for (const child of node) visit(child); return; }
    if (!node || typeof node !== 'object') return;
    if (node.t === 'Cite' && Array.isArray(node.c?.[0])) {
      const hasExample = node.c[0].some(citation => glosses.ids.has(citation.citationId));
      if (hasExample && node.c[0].length > 1) throw new Error('Put linguistic example references and other references in separate citation brackets.');
      for (const citation of node.c[0]) {
        const id = citation.citationId;
        if (typeof id !== 'string') continue;
        if (id.startsWith('gloss:') && !/^(?:gloss:(?:last|prev|next)(?:[+-]\d+)?(?:\.[a-z])?)$/.test(id) && !glosses.ids.has(id.slice(6).replace(/\.[a-z]$/, ''))) throw new Error(`Linguistic example reference "${id}" has no matching label.`);
        if (glosses.ids.has(id) || id.startsWith('gloss:')) continue;
        keys.add(id);
      }
    }
    for (const value of Object.values(node)) visit(value);
  }
  visit(document);
  return [...keys];
}
module.exports = {indexGlosses, mayHaveGlosses, bibliographyCitationKeys};
