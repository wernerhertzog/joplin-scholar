'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {compile, clean} = require('../src/compiler');
const {indexGlosses} = require('../src/glossing');
const enabled = !!process.env.SCHOLAR_TEST_PANDOC;
const common = {pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:'/Library/TeX/texbin/xelatex'};
const glossify = ['```{#one .gloss}','çocuk-lar  gel-di','child-PL   come-PST',"'The children came.'",'```'].join('\n');
const ling = ['::: {#two .ex formatGloss=true}','| Turkish','| çocuk-lar gel-di','| child-PL come-PST','| The children came.',':::'].join('\n');

test('assigns one sequence and rejects duplicate labels while leaving ordinary code alone',()=>{
  const attr=(id,cls)=>[id,[cls],[]];
  const doc={blocks:[{t:'CodeBlock',c:[attr('one','gloss'),'text']},{t:'CodeBlock',c:[attr('ordinary','js'),'text']},{t:'Div',c:[attr('two','ex'),[]]}]};
  const result=indexGlosses(doc);
  assert.equal(result.blocks.length,2);
  assert.deepEqual(doc.blocks[2].c[0][2],[['scholar-number','2']]);
  assert.deepEqual(doc.blocks[1].c[0][2],[]);
  doc.blocks[2].c[0][0]='one';
  assert.throws(()=>indexGlosses(doc),/Duplicate/);
});

test('both syntaxes share numbering and references in the PDF and LaTeX', {skip:!enabled}, async()=>{
  const note={id:'gloss',title:'Glosses',body:[glossify,'See @gloss:one.',ling,'See [@two]. Previous @gloss:last. Next @gloss:next.',glossify.replace('#one','#three'),'See @gloss:three and @gloss:two.'].join('\n\n')};
  let pdf,tex;
  try {
    pdf=await compile(note,{},common,'pdf');
    const text=execFileSync('python3',['-c','import pypdf,sys; print("\\n".join(p.extract_text() for p in pypdf.PdfReader(sys.argv[1]).pages))',pdf.dir+'/paper.pdf'],{encoding:'utf8'}).replace(/\s+/g,' ');
    assert.match(text,/\(1\).*çocuk-lar.*child-.*gel-di.*come-.*See \(\s*1\)/);
    assert.match(text,/\(2\).*Turkish.*See \(\s*2\).*Previous \(\s*2\).*Next \(\s*3\)/);
    assert.match(text,/\(3\).*çocuk-lar.*See \(\s*3\) and \(\s*2\)/);
    const links=execFileSync('python3',['-c','import pypdf,sys; r=pypdf.PdfReader(sys.argv[1]); print(sum(1 for p in r.pages for a in p.get("/Annots",[]) if a.get_object().get("/Subtype")=="/Link"))',pdf.dir+'/paper.pdf'],{encoding:'utf8'});
    assert.ok(Number(links)>=5, 'example references should be clickable PDF links');
    tex=await compile(note,{},common,'tex');
    assert.match(tex.output.toString(),/\\usepackage\{linguex\}/);
    assert.match(tex.output.toString(),/\\setcounter\{ExNo\}\{1\}/);
    assert.match(tex.output.toString(),/\\hbox\{\\transcriptionstyle/);
  } finally { await clean(pdf); await clean(tex); }
});

test('gloss small caps use the document font, a fallback font, or uppercase as available', {skip:!enabled || !fsSync.existsSync('/System/Library/Fonts/Supplemental/Times New Roman.ttf')}, async()=>{
  const examples=[glossify,ling].join('\n\n');
  const options={...common};
  const inspect = file => JSON.parse(execFileSync('python3',['-c',
    'import json,pypdf,sys; r=pypdf.PdfReader(sys.argv[1]); print(json.dumps({"fonts":[str(f.get_object().get("/BaseFont")) for p in r.pages for f in p["/Resources"]["/Font"].values()],"text":" ".join(p.extract_text() or "" for p in r.pages)}))',file],{encoding:'utf8'}));
  let normal,times,tex;
  try {
    normal=await compile({id:'one',title:'Example',body:examples},{},options,'pdf');
    const defaultPdf=inspect(path.join(normal.dir,'paper.pdf'));
    assert.ok(defaultPdf.fonts.some(font=>/LMRomanCaps/.test(font)), 'Use the default font’s small caps');
    assert.ok(!defaultPdf.fonts.some(font=>/TeXGyreTermes/.test(font)), 'Do not replace available small caps');
    const note={id:'two',title:'Example',body:'---\nmainfont: Times New Roman\n---\n\n'+examples};
    times=await compile(note,{},options,'pdf');
    const timesPdf=inspect(path.join(times.dir,'paper.pdf'));
    assert.ok(timesPdf.fonts.some(font=>/TimesNewRoman/.test(font)), 'Retain Times New Roman for the paper');
    assert.ok(timesPdf.fonts.some(font=>/TeXGyreTermes/.test(font)), 'Use the small-cap fallback for glosses');
    tex=await compile(note,{},options,'tex');
    const source=tex.output.toString();
    assert.equal((source.match(/\\scholargloss\{PL\}/g)||[]).length,2,'Both gloss formats use the fallback');
    // Simulate a TeX installation without the fallback font. The PDF must keep
    // the original uppercase instead of silently rendering lowercase.
    await fs.writeFile(path.join(tex.dir,'missing.tex'),source.replaceAll('texgyretermes-regular.otf','scholar-missing-smallcaps.otf'));
    execFileSync(options.engine,['-interaction=nonstopmode','-halt-on-error','missing.tex'],{cwd:tex.dir,timeout:30000,stdio:'pipe'});
    const missingPdf=inspect(path.join(tex.dir,'missing.pdf'));
    assert.equal((missingPdf.text.match(/child-PL/g)||[]).length,2);
    assert.ok(!missingPdf.fonts.some(font=>/TeXGyreTermes/.test(font)));
  } finally { await clean(normal); await clean(times); await clean(tex); }
});

test('gloss references are not sent to Zotero and citations inside glosses are included', {skip:!enabled}, async()=>{
  const calls=[];
  const server=http.createServer((req,res)=>{let body='';req.on('data',x=>body+=x);req.on('end',()=>{calls.push(JSON.parse(body));res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id:1,result:'@book{smith2020, author={Smith, Jane}, title={Book}, year={2020}}\n@book{doe2021, author={Doe, John}, title={Another Book}, year={2021}}'}));});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const note={id:'cites',title:'Glosses',body:[glossify.replace('çocuk-lar  gel-di','Turkish [@doe2021]\n\nçocuk-lar  gel-di'),'See @gloss:one and [@smith2020].',ling,'See [@two].','# References'].join('\n\n')};
  let tex;
  try {
    tex=await compile(note,{}, {...common,bibliographySource:'zotero',zoteroEndpoint:`http://127.0.0.1:${server.address().port}/rpc`},'tex');
    assert.deepEqual(new Set(calls[0].params[0]),new Set(['smith2020','doe2021']));
    assert.match(tex.output.toString(),/Another Book/);
    assert.match(tex.output.toString(),/Book/);
    assert.match(tex.output.toString().split('\\hypertarget{refs}')[0],/Doe/);
    assert.doesNotMatch(tex.output.toString(),/gloss:one\?/);
  } finally { await clean(tex); await new Promise(resolve=>server.close(resolve)); }
});

test('unknown and ambiguous example references fail with an actionable error', {skip:!enabled},async()=>{
  await assert.rejects(compile({id:'bad',title:'Bad',body:glossify+'\n\nSee @gloss:missing.'},{},common,'tex'),/no matching label/);
  await assert.rejects(compile({id:'bad',title:'Bad',body:ling+'\n\nSee [@two; @smith2020].'},{},common,'tex'),/separate citation brackets/);
});
