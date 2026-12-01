'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {countPaper} = require('../src/paper-counts');
const {compile,clean} = require('../src/compiler');
const pandoc = process.env.SCHOLAR_TEST_PANDOC;

test('counts prose and notes while excluding markup, headings, citations, tables and references', {skip:!pandoc}, async () => {
  const body = '---\ntitle: Ignore title\nkeywords: [ignored]\n---\n\n# Abstract\n\nTwo words.\n\n# Heading ignored\n\nThree more words [@ignore] and footnote.[^n]\n\n[^n]: Footnote words.\n\n![Ignore caption](x.png)\n\n| Ignore | table |\n|---|---|\n| Ignore | cells |\n\n`ignore code` $x+y$\n\n# References\n\nIgnore bibliography entries.\n';
  const count = await countPaper({id:'x',body},{},{pandoc});
  assert.equal(count.words,9);
  assert.ok(count.characters > count.charactersWithoutSpaces);
  const chars=await countPaper({id:'x',body:'A é 🙂 b'},{},{pandoc});
  assert.deepEqual(chars,{words:3,characters:7,charactersWithoutSpaces:4});
});

test('counts YAML abstracts and included notes without requiring a working PDF engine', {skip:!pandoc}, async () => {
  const id='1234567890abcdef1234567890abcdef';
  const note={id:'root',body:`---\nabstract: Summary words.\n---\n\nMain text.\n\n{{include-note:${id}}}`};
  const data={get:async()=>({id,body:'# Chapter\n\nIncluded prose.'})};
  assert.equal((await countPaper(note,data,{pandoc})).words,6);
});

test('prints the calculated count only when enabled and preserves it in exported LaTeX', {skip:!pandoc,timeout:60000}, async () => {
  const body='# Abstract\n\nTwo words.\n\n# Intro\n\nThree more words.';
  let tex, off, pdf, legacy;
  try {
    const options={pandoc,engine:process.env.SCHOLAR_TEST_ENGINE || '/Library/TeX/texbin/xelatex',documentStyle:'article'};
    tex=await compile({id:'x',title:'Test',body},{},{...options,documentOptions:{showWordCount:true}},'tex');
    assert.match(tex.output.toString(),/\\textbf\{Word count:\} 5/);
    off=await compile({id:'x',title:'Test',body:'---\nscholar-show-word-count: true\n---\n\n'+body},{},{...options,documentOptions:{showWordCount:false}},'tex');
    assert.doesNotMatch(off.output.toString(),/Word count:/);
    legacy=await compile({id:'x',title:'Test',body:'---\nscholar-show-word-count: true\n---\n\n'+body},{},options,'tex');
    assert.match(legacy.output.toString(),/\\textbf\{Word count:\} 5/);
    pdf=await compile({id:'x',title:'Test',body},{},{...options,documentOptions:{showWordCount:true}},'pdf');
    const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc=await pdfjs.getDocument({data:new Uint8Array(pdf.output),disableFontFace:true}).promise;
    const text=(await (await doc.getPage(1)).getTextContent()).items.map(item=>item.str).join(' ');
    await doc.destroy();
    assert.match(text,/Word count:\s*5/);
    await assert.rejects(compile({id:'x',title:'Test',body:'---\nscholar-show-word-count: true\n---\n\n'+body},{},{...options,template:'custom'},'tex'),/custom LaTeX template/);
  } finally {await clean(tex);await clean(off);await clean(pdf);await clean(legacy);}
});
