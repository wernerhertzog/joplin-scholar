'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fallbackKeywords} = require('../src/note-keywords');
const {inspectMetadata,updateMetadata} = require('../src/metadata-editor');
const {markdownMetadata} = require('../src/paper-data');
const {compile,clean} = require('../src/compiler');

test('loads all note tags, while YAML keywords and tags take precedence', async () => {
  const calls=[];
  const data={get:async (path,query)=>{
    calls.push({path,query});
    return query.page === 1 ? {items:[{title:'Research'}],has_more:true} : {items:[{title:'Data & methods'}],has_more:false};
  }};
  const fallback=await fallbackKeywords(null,data,'note-id');
  assert.deepEqual(fallback,{source:'joplin',values:['Research','Data & methods']});
  assert.deepEqual(calls.map(call=>call.path),[['notes','note-id','tags'],['notes','note-id','tags']]);
  assert.deepEqual(calls.map(call=>call.query.page),[1,2]);
  assert.deepEqual(await fallbackKeywords({tags:['YAML tag']},data,'note-id'),{source:'tags',values:['YAML tag']});
  assert.deepEqual(await fallbackKeywords({tags:['Ignored'],keywords:[]},data,'note-id'),{source:'keywords',values:[]});
  assert.equal(calls.length,2);
  await assert.rejects(fallbackKeywords(null,{get:async()=>{throw new Error('disconnected');}},'note-id'),/Could not load.*tags.*disconnected/);
});

test('loads paginated tags through Joplin\'s stateful sandbox proxy', async () => {
  const paths=[];
  // Joplin's real sandbox proxy accumulates property accesses on the namespace
  // until a method is invoked, then removes only the method component.
  const handler={
    get(target,prop) {
      if (!target.namespace) {
        const original=target;
        const wrapper=(...args)=>original(...args);
        wrapper.namespace=[prop];
        target=wrapper;
      } else target.namespace.push(prop);
      return new Proxy(target,handler);
    },
    apply(target,_this,args) {
      const path=target.namespace.join('.');
      target.namespace.pop();
      return target(path,args);
    },
  };
  const joplin=new Proxy(async (path,args)=>{
    paths.push(path);
    if (path !== 'data.get') throw new Error(`Property or method does not exist: ${path}`);
    return args[1].page === 1 ? {items:[{title:'one'}],has_more:true} : {items:[{title:'two'}]};
  },handler);
  assert.deepEqual((await fallbackKeywords(null,joplin.data,'note')).values,['one','two']);
  assert.deepEqual(paths,['data.get','data.get']);
});

test('metadata editor displays fallback and writes explicit overrides only on edit', () => {
  const body='# Paper\n\nText';
  const fallback={source:'joplin',values:['research','field work']};
  const state=inspectMetadata(body,[],'Title',fallback);
  assert.equal(state.fields.keywords,'research\nfield work');
  assert.equal(state.keywordSource,'joplin');
  const changed=updateMetadata(body,{version:state.version,fields:{title:'New title'}});
  assert.equal(markdownMetadata(changed).keywords,undefined);
  assert.deepEqual(markdownMetadata(updateMetadata(body,{version:state.version,fields:{keywords:'new keyword'}})).keywords,['new keyword']);
  assert.deepEqual(markdownMetadata(updateMetadata(body,{version:state.version,fields:{keywords:''}})).keywords,[]);
});

test('renders Joplin tags as keywords in PDF and LaTeX with YAML overrides', {skip:!process.env.SCHOLAR_TEST_PANDOC,timeout:90000}, async () => {
  const opts={pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:'/Library/TeX/texbin/xelatex'};
  const data={get:async()=>({items:[{title:'Field research'},{title:'Data & methods'}],has_more:false})};
  const note={id:'paper',title:'Paper',body:'# Abstract\n\nA short abstract.\n\n# Introduction\n\nText.'};
  const results=[];
  try {
    const make=async (body,format='tex', extra={})=>{const value=await compile({...note,body},data,{...opts,...extra},format);results.push(value);return value.output;};
    const tex=(await make(note.body)).toString();
    assert.match(tex,/Field research/);
    assert.match(tex,/Data \\& methods/);
    const pdf=await make(note.body,'pdf');
    const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc=await pdfjs.getDocument({data:new Uint8Array(pdf),disableFontFace:true}).promise;
    const text=(await (await doc.getPage(1)).getTextContent()).items.map(item=>item.str).join(' ');
    assert.match(text,/Field research/);
    assert.match(text,/Data & methods/);
    const properties=await doc.getMetadata();
    assert.match(properties.info.Keywords,/Field research/);
    await doc.destroy();
    const meta=(await make('---\nkeywords: [Explicit keyword]\ntags: [Other metadata]\n---\n\n'+note.body)).toString();
    assert.match(meta,/Explicit keyword/);
    assert.doesNotMatch(meta,/Field research|Other metadata/);
    const tags=(await make('---\ntags: [Metadata tag]\n---\n\n'+note.body)).toString();
    assert.match(tags,/Metadata tag/);
    assert.doesNotMatch(tags,/Field research/);
    const empty=(await make('---\nkeywords: []\n---\n\n'+note.body)).toString();
    assert.doesNotMatch(empty,/Field research|Data \\& methods/);
    const ieee=(await make(note.body,'tex',{documentStyle:'ieee'})).toString();
    assert.match(ieee,/\\begin\{IEEEkeywords\}/);
    assert.match(ieee,/Field research/);
  } finally { for (const result of results) await clean(result); }
});
