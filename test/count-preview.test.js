'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');

test('live count remains available when the PDF engine fails', {skip:!process.env.SCHOLAR_TEST_PANDOC,timeout:30000}, async () => {
  let start, onMessage, onSelection; const sent=[]; let note={id:'a',title:'Paper',body:'Two words.'};
  global.joplin = {
    plugins:{register:value=>{start=value.onStart;},installationDir:async()=>path.join(__dirname,'../dist')},
    contentScripts:{register:async()=>{}},
    settings:{registerSection:async()=>{},registerSettings:async()=>{},values:async()=>({pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:'/missing/latex-engine',delay:500}),onChange:async()=>{}},
    views:{panels:{create:async()=> 'panel',setHtml:async()=>{},addScript:async()=>{},postMessage:(_,m)=>sent.push(m),onMessage:async(_,fn)=>{onMessage=fn;},visible:async()=>true,show:async()=>{}},menuItems:{create:async()=>{}},toolbarButtons:{create:async()=>{}},dialogs:{}},
    window:{loadChromeCssFile:async()=>{}},
    commands:{register:async()=>{},execute:async()=>({ok:true,text:note.body,head:note.body.length})},
    data:{userDataGet:async()=>null},
    workspace:{selectedNote:async()=>({...note}),onNoteChange:async()=>{},onNoteSelectionChange:async fn=>{onSelection=fn;}},
  };
  try {
    delete require.cache[require.resolve('../dist/index.js')]; require('../dist/index.js'); await start(); await onMessage({type:'ready'});
    for (let i=0;i<120 && (!sent.some(x=>x.type==='count') || !sent.some(x=>x.type==='error'));i++) await delay(100);
    assert.equal(sent.findLast(x=>x.type==='count')?.counts.words,2);
    assert.ok(sent.some(x=>x.type==='error'),'the PDF failure is reported separately');
    const errorCount=sent.filter(x=>x.type==='error').length;
    note={id:'b',title:'Other',body:'Now three words.'}; onSelection();
    for (let i=0;i<120 && (sent.findLast(x=>x.type==='count')?.counts.words!==3 || sent.filter(x=>x.type==='error').length===errorCount);i++) await delay(100);
    assert.equal(sent.findLast(x=>x.type==='count')?.counts.words,3,'changing notes replaces the old count');
    assert.ok(sent.filter(x=>x.type==='error').length>errorCount,'the second preview finished');
  } finally { delete global.joplin; }
});
