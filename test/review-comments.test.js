'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {compile,clean} = require('../src/compiler');
const {countPaper} = require('../src/paper-counts');
const {prepareCommentBlocks} = require('../src/review-comments');
const {normalizeDocumentOptions} = require('../src/document-options');

test('review option defaults off, and example code fences are preserved', () => {
  assert.equal(normalizeDocumentOptions().showComments, false);
  assert.throws(() => normalizeDocumentOptions({showComments:'yes'}), /showComments/);
  const input = '````markdown\n```{comment}\nexample\n```\n````\n\n```{comment}\nactual\n```';
  const prepared = prepareCommentBlocks(input);
  assert.match(prepared, /````markdown\n```\{comment\}/);
  assert.match(prepared, /```\{\.scholar-review-comment\}\nactual/);
  const inline = prepareCommentBlocks('By analyzing ```{comment} FINISH THIS``` more.\n\n```{comment}\nadd note here\n```\n\n`{comment} ordinary code`');
  assert.match(inline, /scholar-review-inline:/);
  assert.match(inline, /```\{\.scholar-review-comment\}\nadd note here/);
  assert.match(inline, /`\{comment\} ordinary code`/);
});

test('review comments in footnotes and tables do not break the PDF', {skip:!process.env.SCHOLAR_TEST_PANDOC,timeout:90000}, async () => {
  const note = {id:'contexts',title:'Contexts',body:'Text with a footnote.[^x]\n\n[^x]: Footnote <!-- Check footnote -->\n\n| A | B |\n|---|---|\n| test <!-- Check table --> | yes |'};
  const options = {pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:process.env.SCHOLAR_TEST_ENGINE || '/Library/TeX/texbin/xelatex',documentOptions:{showComments:true}};
  let tex,pdf;
  try {
    tex = await compile(note,{},options,'tex');
    assert.match(tex.output.toString(),/Check footnote/);
    assert.match(tex.output.toString(),/Check table/);
    pdf = await compile(note,{},options,'pdf');
    assert.equal(pdf.output.subarray(0,4).toString(),'%PDF');
  } finally { await clean(tex); await clean(pdf); }
});

test('one-line comments work alongside R Markdown blocks without changing ordinary code', {skip:!process.env.SCHOLAR_TEST_PANDOC,timeout:90000}, async () => {
  const note = {id:'inline',title:'Inline',body:'By analyzing ```{comment} FINISH THIS``` later.\n\n```{comment}\nadd note here\n```\n\nHere is `{comment} ordinary code`.\n\n````markdown\n```{comment} example```\n````'};
  const options = {pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:process.env.SCHOLAR_TEST_ENGINE || '/Library/TeX/texbin/xelatex'};
  let on,off,pdf;
  try {
    off = await compile(note,{},options,'tex');
    assert.doesNotMatch(off.output.toString(),/FINISH THIS|add note here|scholar-review-inline/);
    assert.ok(off.output.toString().includes('ordinary'));
    on = await compile(note,{}, {...options,documentOptions:{showComments:true}},'tex');
    assert.match(on.output.toString(),/\\todo\[nolist\]\{FINISH THIS\}/);
    assert.match(on.output.toString(),/\\todo\[nolist\]\{add note here\}/);
    assert.ok(on.output.toString().includes('ordinary'));
    assert.match(on.output.toString(),/example/);
    pdf = await compile(note,{}, {...options,documentOptions:{showComments:true}},'pdf');
    assert.equal(pdf.output.subarray(0,4).toString(),'%PDF');
    if (process.env.SCHOLAR_TEST_PDF_TEXT) {
      const text = execFileSync('python3',['-c','import sys; from pypdf import PdfReader; print(" ".join(p.extract_text() for p in PdfReader(sys.argv[1]).pages))',`${pdf.dir}/paper.pdf`],{encoding:'utf8'}).replace(/-\s+/g,'').replace(/\s+/g,' ');
      assert.ok(text.includes('FINISH THIS'));
      assert.ok(text.includes('add note here'));
    }
    const counts = await countPaper(note,{},options);
    assert.equal(counts.words,5);
  } finally { await clean(on); await clean(off); await clean(pdf); }
});

test('selected text is highlighted only when comments are shown', {skip:!process.env.SCHOLAR_TEST_PANDOC,timeout:90000}, async () => {
  const note = {id:'selection',title:'Selection',body:'Before <!-- scholar:highlight -->selected text with several words<!-- scholar:end-highlight --><!-- Please check this claim. --> after.'};
  const opts={pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:process.env.SCHOLAR_TEST_ENGINE || '/Library/TeX/texbin/xelatex'};
  let off,on,pdf;
  try {
    off=await compile(note,{},opts,'tex');
    assert.match(off.output.toString(),/selected text with several words/);
    assert.doesNotMatch(off.output.toString(),/scholar:highlight|Please check|\\hl\{/);
    on=await compile(note,{}, {...opts,documentOptions:{showComments:true}},'tex');
    const latex=on.output.toString();
    assert.match(latex,/\\hl\{selected text with several\s+words\}/);
    assert.match(latex,/\\todo\[nolist\]\{Please check this claim\.\}/);
    pdf=await compile(note,{}, {...opts,documentOptions:{showComments:true}},'pdf');
    assert.equal(pdf.output.subarray(0,4).toString(),'%PDF');
    const counts=await countPaper(note,{},opts);
    assert.equal(counts.words,7);
  } finally { await clean(off); await clean(on); await clean(pdf); }
});

test('review comments are hidden by default and render safely in PDF and LaTeX', {skip:!process.env.SCHOLAR_TEST_PANDOC,timeout:90000}, async () => {
  const options = {pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:process.env.SCHOLAR_TEST_ENGINE || '/Library/TeX/texbin/xelatex'};
  const note = {id:'review',title:'Review',body:'Visible prose. <!-- Inline note 10% & $5. -->\n\n<!-- Block note -->\n\n```{comment}\nKnitr review note.\n```\n\nEnd text.\n\n```text\n<!-- Code example -->\n```'};
  let off,on,pdf;
  try {
    off = await compile(note,{},options,'tex');
    const plain = off.output.toString();
    assert.doesNotMatch(plain,/Inline note|Block note|Knitr review note|todonotes/);
    assert.match(plain,/Code example/);
    on = await compile(note,{}, {...options,documentOptions:{showComments:true}},'tex');
    const tex = on.output.toString();
    assert.ok(tex.includes(String.raw`\usepackage[textsize=small]{todonotes}`));
    assert.ok(tex.includes(String.raw`Inline note 10\% \& \$5`));
    assert.match(tex,/Block note/);
    assert.match(tex,/Knitr review note/);
    assert.equal(tex.split(String.raw`\todo[nolist]`).length - 1,3);
    const counts = await countPaper(note,{},options);
    assert.equal(counts.words,4);
    pdf = await compile(note,{}, {...options,documentOptions:{showComments:true}},'pdf');
    assert.equal(pdf.output.subarray(0,4).toString(),'%PDF');
    if (process.env.SCHOLAR_TEST_PDF_TEXT) {
      const text = execFileSync('python3',['-c','import sys; from pypdf import PdfReader; print(" ".join(p.extract_text() for p in PdfReader(sys.argv[1]).pages))',`${pdf.dir}/paper.pdf`],{encoding:'utf8'}).replace(/-\s+/g,'').replace(/\s+/g,' ');
      for (const expected of ['Inline note','Block note','Knitr review note']) assert.ok(text.includes(expected), `missing ${expected}: ${text}`);
    }
  } finally { await clean(off); await clean(on); await clean(pdf); }
});
