'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {compile, clean} = require('../src/compiler');
const {placeBibliography} = require('../src/bibliography-placement');

const heading = (text, id = text.toLowerCase()) => ({t:'Header', c:[1,[id,[],[]],[{t:'Str',c:text}]]});
const paragraph = text => ({t:'Para',c:[{t:'Str',c:text}]});

test('locates a real bibliography heading and respects explicit placement', () => {
  const doc = {blocks:[{t:'CodeBlock',c:[['',[],[]],'# References']},heading('References'),heading('Appendix')]};
  assert.equal(placeBibliography(doc),true);
  assert.equal(doc.blocks[2].t,'Div');
  assert.equal(doc.blocks[2].c[0][0],'refs');
  assert.equal(placeBibliography(doc),false);
  const explicit = {blocks:[heading('References'),heading('Appendix'),{t:'Div',c:[['refs',[],[]],[]]}]};
  assert.equal(placeBibliography(explicit),false);
  const last = {blocks:[paragraph('Body'),heading('References')]};
  assert.equal(placeBibliography(last),false);
  const formatted = {blocks:[{t:'Header',c:[1,['sources',[],[]],[{t:'Strong',c:[{t:'Str',c:'Works'},{t:'Space'},{t:'Str',c:'Cited'}]}]]},heading('Appendix')]};
  assert.equal(placeBibliography(formatted),true);
});

const pandoc = process.env.SCHOLAR_TEST_PANDOC;
const options = {pandoc, engine:process.env.SCHOLAR_TEST_ENGINE || '/Library/TeX/texbin/xelatex'};
const embedded = '---\nreferences:\n  - id: local\n    type: book\n    title: Local Unique Study\n    author:\n      - family: Example\n    issued:\n      date-parts: [[2020]]\n---\n\n';

async function pdfText(buffer) {
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document=await pdfjs.getDocument({data:new Uint8Array(buffer),disableFontFace:true}).promise;
  try {
    let text='';
    for(let page=1;page<=document.numPages;page++) text+=(await(await document.getPage(page)).getTextContent()).items.map(x=>x.str).join(' ')+' ';
    return text.replace(/\s+/g,' ');
  } finally { await document.destroy(); }
}

test('embedded references appear before following appendices in PDF and LaTeX', {skip:!pandoc,timeout:90000}, async () => {
  const body = embedded+'# Introduction\n\nA citation [@local].\n\n# References\n\n# Tables and appendices\n\nAppendix opening text.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n';
  const note = {id:'placement',title:'Placement',body};
  let tex,pdf;
  try {
    tex=await compile(note,{},options,'tex');
    const output=tex.output.toString();
    assert.ok(output.indexOf('\\section{References}') < output.indexOf('Local Unique Study'));
    assert.ok(output.indexOf('Local Unique Study') < output.indexOf('\\section{Tables and appendices}'));
    assert.equal((output.match(/\\begin\{CSLReferences\}/g)||[]).length,1);
    pdf=await compile(note,{},options,'pdf');
    const text=await pdfText(pdf.output);
    assert.ok(text.indexOf('References') < text.indexOf('Local Unique Study'));
    assert.ok(text.indexOf('Local Unique Study') < text.indexOf('Tables and appendices'));
    assert.ok(text.indexOf('Tables and appendices') < text.indexOf('Appendix opening text'));
  } finally { await clean(tex); await clean(pdf); }
});

test('Zotero bibliography includes appendix citations but stays at the References heading', {skip:!pandoc,timeout:90000}, async () => {
  const calls=[];
  const server=http.createServer((req,res)=>{let body='';req.on('data',x=>body+=x);req.on('end',()=>{
    calls.push(JSON.parse(body)); res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({jsonrpc:'2.0',id:1,result:'@book{first, author={Smith, Jane}, title={First Study}, year={2023}}\n@book{second, author={Doe, John}, title={Second Study}, year={2022}}'}));
  });});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const opts={...options,bibliographySource:'zotero',zoteroEndpoint:`http://127.0.0.1:${server.address().port}/better-bibtex/json-rpc`};
  let pdf,tex;
  try {
    const note={id:'zotero',title:'Zotero placement',body:'# Introduction\n\nA study [@first].\n\n# References\n\n# Tables and appendices\n\nAnother source [@second].'};
    tex=await compile(note,{},opts,'tex');
    const output=tex.output.toString();
    for (const title of ['First Study','Second Study']) assert.ok(output.indexOf(title)>output.indexOf('\\section{References}') && output.indexOf(title)<output.indexOf('\\section{Tables and appendices}'));
    assert.deepEqual(new Set(calls[0].params[0]),new Set(['first','second']));
    pdf=await compile(note,{},opts,'pdf');
    const text=await pdfText(pdf.output);
    assert.ok(text.indexOf('References') < text.indexOf('First Study'));
    assert.ok(text.indexOf('Second Study') < text.indexOf('Tables and appendices'));
  } finally { await clean(pdf); await clean(tex); await new Promise(resolve=>server.close(resolve)); }
});

test('explicit refs and documents without a References heading retain Pandoc behavior', {skip:!pandoc}, async () => {
  let explicit, end, file; const dir=await fs.mkdtemp(path.join(os.tmpdir(),'scholar-refs-'));
  try {
    const bib=path.join(dir,'sources.bib');
    await fs.writeFile(bib,'@book{outside, author={Smith, Jane}, title={File Based Study}, year={2021}}');
    file=await compile({id:'file',title:'File',body:'# Main\n\n[@outside]\n\n# Bibliography\n\n# Appendix\n\nMore.'},{},{...options,bibliography:bib},'tex');
    assert.ok(file.output.toString().indexOf('File Based Study')<file.output.toString().indexOf('\\section{Appendix}'));
    explicit=await compile({id:'explicit',title:'Explicit',body:embedded+'[@local]\n\n# References\n\n# Appendix\n\n::: {#refs}\n:::'},{},options,'tex');
    assert.ok(explicit.output.toString().indexOf('Local Unique Study')>explicit.output.toString().indexOf('\\section{Appendix}'));
    end=await compile({id:'end',title:'Default',body:embedded+'[@local]\n\n# Appendix\n\nMore.'},{},options,'tex');
    assert.ok(end.output.toString().indexOf('Local Unique Study')>end.output.toString().indexOf('\\section{Appendix}'));
  } finally { await clean(explicit); await clean(end); await clean(file); await fs.rm(dir,{recursive:true,force:true}); }
});

test('references heading retains its cross-reference target when followed by an appendix', {skip:!pandoc}, async () => {
  const body=embedded.replace('references:', 'numbersections: true\nreferences:')+String.raw`See Section \@ref(sec-id:refs) and [@local].

# References {#refs}

# Appendix

More.`;
  let tex;
  try {
    tex=await compile({id:'anchor',title:'Anchor',body},{},options,'tex');
    const output=tex.output.toString();
    assert.match(output,/\\ref\{refs\}/);
    assert.equal((output.match(/\\label\{refs\}/g)||[]).length,1);
    assert.ok(output.indexOf('Local Unique Study') < output.indexOf('\\section{Appendix}'));
  } finally { await clean(tex); }
});
