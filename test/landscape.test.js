'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {landscapeEdit}=require('../src/layout-edit');
const {compile,clean}=require('../src/compiler');

test('marks only the Markdown table under the cursor, retaining its caption',()=>{
  const body='Before.\n\n| A | B |\n|---|---|\n| x | y |\n\nTable: Sample. {#tab:sample}\n\nAfter.';
  const edit=landscapeEdit(body,body.indexOf('| x'));
  assert.equal(body.slice(edit.from,edit.to),'| A | B |\n|---|---|\n| x | y |\n\nTable: Sample. {#tab:sample}');
  assert.match(edit.insert,/^::: \{\.landscape-table\}/);
  assert.match(edit.insert,/Table: Sample\. \{#tab:sample\}\n\n:::$/);
  assert.throws(()=>landscapeEdit(body,0),/cursor inside/);
  const marked=body.slice(0,edit.from)+edit.insert+body.slice(edit.to);
  assert.throws(()=>landscapeEdit(marked,marked.indexOf('| x')),/already marked/);
  assert.throws(()=>landscapeEdit('```\n| A | B |\n|---|---|\n| x | y |\n```',14),/cursor inside/);
  const manual='| A | B |\n|---|---|\n| x | y |\n\nTable 2. Existing caption\n\nAfter.';
  const moved=landscapeEdit(manual,manual.indexOf('| x'));
  assert.match(moved.insert,/Table 2\. Existing caption\n\n:::$/);
  const before='Table 3. Existing caption\n\n| A | B |\n|---|---|\n| x | y |';
  assert.match(landscapeEdit(before,before.indexOf('| x')).insert,/^::: \{\.landscape-table\}\n\nTable 3\./);
});

test('fits a long cited table on one landscape page and honors page breaks', {skip:!process.env.SCHOLAR_TEST_PANDOC,timeout:90000},async()=>{
  const rows=Array.from({length:45},(_,i)=>`| Row ${i+1} | numerical analysis | Field work | 12345 |`).join('\n');
  const body='---\nreferences:\n  - id: sample\n    type: book\n    title: Example Study\n    author:\n      - family: Smith\n    issued:\n      date-parts: [[2020]]\n---\n\nSTART PORTRAIT. See Table \\@ref(tab:wide).\n\n::: {.landscape-table}\n\n| Item | Method | Context | Value |\n|---|---|---|---|\n| Cited [@sample] | Note[^n] | Text | 5 |\n'+rows+'\n\nTable: Example wide data. {#tab:wide}\n\n:::\n\n[^n]: Footnote text.\n\n[pagebreak]\n\nFINAL PAGE.\n\n# References\n';
  const opts={pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:'/Library/TeX/texbin/xelatex'};
  let tex,pdf;
  try {
    tex=await compile({id:'table',title:'Table test',body},{},opts,'tex');
    const source=tex.output.toString();
    assert.match(source,/\\begin\{landscape\}/);
    assert.match(source,/\\captionof\{table\}\{Example wide data\.\}\\label\{tab:wide\}/);
    assert.match(source,/\\ref\{tab:wide\}/);
    assert.match(source,/Smith.*2020/);
    assert.match(source,/Footnote text/);
    assert.match(source,/\\clearpage/);
    pdf=await compile({id:'table',title:'Table test',body},{},opts,'pdf');
    const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc=await pdfjs.getDocument({data:new Uint8Array(pdf.output),disableFontFace:true}).promise;
    try {
      assert.equal(doc.numPages,3);
      const pages=[];
      for(let n=1;n<=doc.numPages;n++){const page=await doc.getPage(n);pages.push({rotate:page.rotate,text:(await page.getTextContent()).items.map(x=>x.str).join(' ')});}
      assert.deepEqual(pages.map(p=>p.rotate),[0,90,0]);
      assert.match(pages[0].text,/START PORTRAIT/);
      assert.match(pages[0].text,/Table 1/);
      assert.match(pages[1].text,/Example wide data/);
      assert.match(pages[1].text,/Row 45/);
      assert.match(pages[1].text,/Smith.*2020/);
      assert.match(pages[1].text,/Footnote text/);
      assert.match(pages[2].text,/FINAL PAGE/);
    } finally {await doc.destroy();}
  } finally {await clean(tex);await clean(pdf);}
});

test('keeps a previously separated numbered caption with the table and respects explicit column widths', {skip:!process.env.SCHOLAR_TEST_PANDOC,timeout:90000},async()=>{
  const rows=Array.from({length:40},(_,i)=>`| Row ${i+1} | Some descriptive material |`).join('\n');
  const body='Before.\n\n::: {.landscape-table}\n\n| Term | Description |\n|:-----------------------|:-------------------------------------------------------|\n'+rows+'\n\n:::\n\nTable 2. This caption belongs with the table.\n\nNote. This note remains after the table.\n';
  const opts={pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:'/Library/TeX/texbin/xelatex'};
  let tex,pdf;
  try {
    tex=await compile({id:'legacy-caption',title:'Test',body},{},opts,'tex');
    const source=tex.output.toString();
    assert.match(source,/\\real\{0\.3000\}/);
    assert.match(source,/\\real\{0\.7000\}/);
    assert.ok(source.indexOf('Table 2. This caption') < source.indexOf('\\end{landscape}'));
    assert.ok(source.indexOf('Note. This note') > source.indexOf('\\end{landscape}'));
    pdf=await compile({id:'legacy-caption',title:'Test',body},{},opts,'pdf');
    const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc=await pdfjs.getDocument({data:new Uint8Array(pdf.output),disableFontFace:true}).promise;
    try {
      const landscape=[];
      for(let n=1;n<=doc.numPages;n++){const page=await doc.getPage(n);if(page.rotate===90) landscape.push((await page.getTextContent()).items.map(x=>x.str).join(' '));}
      assert.equal(landscape.length,1);
      assert.match(landscape[0],/Table 2\. This caption/);
      assert.match(landscape[0],/Row 40/);
    } finally {await doc.destroy();}
  } finally {await clean(tex);await clean(pdf);}
});

test('keeps manually numbered captions before or inside a landscape block', {skip:!process.env.SCHOLAR_TEST_PANDOC},async()=>{
  const table='| A | B |\n|---|---|\n| one | two |';
  const bodies=[`Table 3. Before the table\n\n::: {.landscape-table}\n\n${table}\n\n:::`,`::: {.landscape-table}\n\n${table}\n\nTable 3. Before the table\n\n:::`];
  const outputs=[];
  try {
    for(const body of bodies) {
      const result=await compile({id:'manual-caption',title:'Test',body},{},{pandoc:process.env.SCHOLAR_TEST_PANDOC},'tex');
      outputs.push(result);
      const source=result.output.toString();
      assert.ok(source.indexOf('Table 3. Before the table')>source.indexOf('\\begin{landscape}'));
      assert.ok(source.indexOf('Table 3. Before the table')<source.indexOf('\\end{landscape}'));
      assert.equal((source.match(/Table 3\. Before the table/g)||[]).length,1);
    }
  } finally {for(const result of outputs) await clean(result);}
});

test('captionless landscape tables render with general and two-column styles', {skip:!process.env.SCHOLAR_TEST_PANDOC,timeout:90000},async()=>{
  const body='Before.\n\n::: {.landscape-table}\n\n| A | B |\n|---|---|\n| one | two |\n\n:::\n\nAfter.';
  const opts={pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:'/Library/TeX/texbin/xelatex'};
  const outputs=[];
  try {
    for(const style of ['default','ieee']) {
      const result=await compile({id:'no-caption',title:'Table',body},{},{...opts,documentStyle:style,documentOptions:{lineNumbers:'on'}},'pdf');
      outputs.push(result);
      assert.equal(result.output.subarray(0,5).toString(),'%PDF-');
    }
  } finally {for(const result of outputs) await clean(result);}
});
