'use strict';
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const {execFile} = require('child_process');
const {promisify} = require('util');
const {resolveProject} = require('./projects');
const {formatFootnotes} = require('./paper-data');
const {splitFrontMatter} = require('./metadata-editor');
const {prepareCommentBlocks} = require('./review-comments');
const {restoreRichTextCitations} = require('./rich-text-citations');
const run = promisify(execFile);

// Count readable prose from Pandoc's original AST, before citeproc or layout.
// In particular, citations, figure captions, tables and raw code are not prose.
function countDocument(document) {
  const words = [], append = node => {
    if (!node) return;
    if (Array.isArray(node)) { for (const item of node) append(item); return; }
    if (typeof node !== 'object') return;
    if (['Cite','Image','Math','Code','CodeBlock','RawBlock','RawInline','Table','Figure','Header'].includes(node.t)) { words.push(' '); return; }
    if (node.t === 'Str' || node.t === 'MetaString') { words.push(String(node.c || '')); return; }
    if (node.t === 'Space' || node.t === 'SoftBreak' || node.t === 'LineBreak') { words.push(' '); return; }
    if (['Note','Para','Plain'].includes(node.t)) { words.push(' '); append(node.c); words.push(' '); return; }
    if (node.c) append(node.c);
  };
  const abstract = document.meta?.abstract;
  if (abstract) { append(abstract); words.push(' '); }
  let bibliographyLevel = null;
  for (const block of document.blocks || []) {
    if (block.t === 'Header') {
      const level = block.c?.[0] || 1;
      if (bibliographyLevel !== null && level <= bibliographyLevel) bibliographyLevel = null;
      if (bibliographyLevel === null) {
        const label = (block.c?.[2] || []).map(x => x.t === 'Str' ? x.c : x.t === 'Space' ? ' ' : '').join('').trim();
        if (/^(references|bibliography|works cited)$/i.test(label)) bibliographyLevel = level;
      }
      continue;
    }
    if (bibliographyLevel !== null || (block.t === 'Div' && block.c?.[0]?.[0] === 'refs')) continue;
    append(block); words.push(' ');
  }
  const text = words.join('').replace(/\s+/gu, ' ').trim();
  const wordSegments = new Intl.Segmenter(undefined, {granularity:'word'}).segment(text);
  const graphemes = [...new Intl.Segmenter(undefined, {granularity:'grapheme'}).segment(text)];
  return {words:[...wordSegments].filter(segment => segment.isWordLike).length, characters:graphemes.length, charactersWithoutSpaces:graphemes.filter(segment => !/^\s+$/u.test(segment.segment)).length};
}

async function countPaper(note, data, options = {}) {
  if (!note?.id) throw new Error('Select a note to count.');
  const assembled = /\{\{include-note:/i.test(note.body || '') ? await resolveProject(note, data) : note;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'scholar-count-'));
  try {
    const parts = splitFrontMatter(assembled.body || '');
    await fs.writeFile(path.join(dir, 'paper.md'), parts.head + formatFootnotes(prepareCommentBlocks(restoreRichTextCitations(parts.tail))), 'utf8');
    const extra = process.platform === 'darwin' ? ['/opt/homebrew/bin','/usr/local/bin','/Library/TeX/texbin'] : ['/usr/local/bin','/usr/bin'];
    const result = await run(options.pandoc || 'pandoc', ['paper.md','--from=markdown+tex_math_single_backslash','--to=json'], {cwd:dir,env:{...process.env,PATH:[...extra,process.env.PATH || ''].join(path.delimiter)},timeout:30000,maxBuffer:20*1024*1024});
    return countDocument(JSON.parse(result.stdout));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Word count needs Pandoc. Install Pandoc or set its path in Joplin Scholar settings.');
    throw new Error(`Could not count this paper. ${String(error.stderr || error.message).trim().slice(-1000)}`);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
}
module.exports = {countDocument, countPaper};
