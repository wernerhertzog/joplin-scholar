'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

test('packages the manifest icons used by the Joplin plugin directory', async () => {
  const root=path.join(__dirname,'..');
  const manifest=JSON.parse(await fs.readFile(path.join(root,'publish/joplin-scholar.json'),'utf8'));
  const archive=require('node:child_process').execFileSync('tar',['-tf',path.join(root,'publish/joplin-scholar.jpl')],{encoding:'utf8'}).split('\n');
  for (const size of [16,32,48,128]) {
    const file=manifest.icons[String(size)];
    assert.ok(archive.includes(file), `Missing ${file} from plugin archive`);
    const png=await fs.readFile(path.join(root,'dist',file));
    assert.equal(png.readUInt32BE(16),size); assert.equal(png.readUInt32BE(20),size);
  }
});

test('the packaged plugin finds gloss filters in Joplin’s installation directory', {skip:!process.env.SCHOLAR_TEST_PANDOC}, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'scholar-plugin-sandbox-'));
  const pluginDir = path.join(__dirname, '../dist');
  const entry = path.join(temp, 'index.js');
  // In Joplin's sandbox the executing bundle's __dirname is not the plugin directory.
  await fs.writeFile(entry, await fs.readFile(path.join(pluginDir, 'index.js')));
  const note = {id:'paper',title:'Linguistic examples',body:['```{#one .gloss}','çocuk-lar  gel-di','child-PL   come-PST',"'The children came.'",'```','','::: {#two .ex formatGloss=true}','| Turkish','| çocuk-lar gel-di','| child-PL come-PST','| The children came.',':::'].join('\n')};
  let start, onMessage;
  const sent = [];
  global.joplin = {
    plugins:{register:x=>{start=x.onStart;},installationDir:async()=>pluginDir},
    contentScripts:{register:async()=>{}},
    settings:{registerSection:async()=>{},registerSettings:async()=>{},values:async()=>({pandoc:process.env.SCHOLAR_TEST_PANDOC,engine:'/Library/TeX/texbin/xelatex',delay:500}),onChange:async()=>{}},
    views:{panels:{create:async()=>'p',setHtml:async()=>{},addScript:async()=>{},postMessage:(_,m)=>sent.push(m),onMessage:async(_,fn)=>{onMessage=fn;},visible:async()=>true},menuItems:{create:async()=>{}},toolbarButtons:{create:async()=>{}}},
    window:{loadChromeCssFile:async()=>{}},
    commands:{register:async()=>{},execute:async()=>({ok:false,reason:'readonly'})},
    data:{get:async()=>({items:[],has_more:false}),userDataGet:async()=>null},
    workspace:{selectedNote:async()=>({...note}),onNoteChange:async()=>{},onNoteSelectionChange:async()=>{}},
  };
  try {
    require(entry); await start(); await onMessage({type:'ready'});
    for (let i=0; i<150 && !sent.some(m=>m.type==='pdf' || m.type==='error'); i++) await delay(100);
    const error = sent.find(m=>m.type==='error');
    assert.equal(error, undefined, error?.message);
    assert.ok(sent.some(m=>m.type==='pdf'), 'Expected a PDF preview from the packaged plugin');
  } finally { delete global.joplin; await fs.rm(temp,{recursive:true,force:true}); }
});

test('plugin rebuilds on edits, avoids stale note previews, and exports the selected note', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'scholar-plugin-'));
  const fake = path.join(root, 'pandoc');
  await fs.writeFile(path.join(root,'template'), '$if(title)$\n\\title{$title$}\n$endif$\n\\begin{document}\n$if(title)$\n\\maketitle\n$if(abstract)$\n\\begin{abstract}\n$abstract$\n\\end{abstract}\n$endif$\n$endif$\n');
  await fs.writeFile(fake, '#!/bin/sh\nfor arg in "$@"; do if [ "$arg" = "--to=json" ]; then printf "{\\\"blocks\\\":[]}"; exit 0; fi; if [ "$arg" = "--print-default-template=latex" ]; then cat "${0%/*}/template"; exit 0; fi; done\nsleep 1\nwhile [ "$1" != "-o" ]; do shift; done\nprintf "%%PDF-FAKE" > "$2"\n', { mode: 0o755 });
  const oldPath = process.env.PATH, oldRecord = process.env.SCHOLAR_TEST_OPEN_RECORD;
  const recordFile = path.join(root, 'opened-file');
  if (process.platform !== 'win32') {
    const opener = path.join(root, process.platform === 'darwin' ? 'open' : 'xdg-open');
    await fs.writeFile(opener, '#!/bin/sh\nprintf "%s" "$1" > "$SCHOLAR_TEST_OPEN_RECORD"\n', {mode:0o755});
    process.env.PATH = `${root}${path.delimiter}${oldPath}`;
    process.env.SCHOLAR_TEST_OPEN_RECORD = recordFile;
  }
  let openedSnapshot;
  let callbacks = {}, sent = [], note = { id: 'a', title: 'First', body: 'Text' }, start, clipboard = '', panelHtml = '', panelVisible = true, commentSelection = null;
  let noteTags = [], headOverride = null;
  const commands = {}, toolbarButtons = [], cssFiles = [];
  const authorData = new Map(), migratedData = new Map(), styleData = new Map(), documentStyleData = new Map(), documentOptionsData = new Map();
  const storeFor = key => key.endsWith('authors-migrated') ? migratedData : key.endsWith('citation-style') ? styleData : key.endsWith('document-style') ? documentStyleData : key.endsWith('document-options') ? documentOptionsData : authorData;
  global.joplin = {
    plugins: { register: x => { start = x.onStart; }, installationDir:async()=>path.join(__dirname,'../dist') },
    contentScripts:{register:async()=>{}},
    settings: { registerSection: async()=>{}, registerSettings: async()=>{}, values: async()=>({ pandoc:fake, engine:'xelatex', delay:500 }), onChange: async fn=>{callbacks.settings=fn;} },
    views: { panels: { create:async()=> 'p', setHtml:async(_,html)=>{panelHtml=html;}, addScript:async()=>{}, postMessage:(_,m)=>sent.push(m), onMessage:async(_,fn)=>{callbacks.message=fn;}, visible:async()=>panelVisible, show:async(_,value)=>{panelVisible=value;} }, menuItems: {create:async()=>{}}, toolbarButtons:{create:async(...args)=>toolbarButtons.push(args)}, dialogs: {showOpenDialog:async()=>[root]} },
    window:{loadChromeCssFile:async file=>cssFiles.push(file)},
    commands: {register:async command=>{commands[command.name]=command;}, execute:async(command,opts)=>{if(command==='editor.execCommand'){
      if(opts.name==='scholar__commentSnapshot') return commentSelection ? {ok:true,text:note.body,...commentSelection} : {ok:false,reason:'readonly'};
      if(opts.name==='scholar__insertComment') {const [expected,from,to,comment]=opts.args;if(note.body!==expected)return {ok:false,reason:'changed'};note.body=note.body.slice(0,from)+'<!-- scholar:highlight -->'+note.body.slice(from,to)+'<!-- scholar:end-highlight --><!-- '+comment+' -->'+note.body.slice(to);return {ok:true};}
      if(opts.name==='scholar__citationSnapshot') return {ok:true,text:note.body,head:headOverride ?? note.body.length};
      if(opts.name==='scholar__applyLayout') {const [expected,head,change]=opts.args;if(note.body!==expected || head!==(headOverride ?? note.body.length))return {ok:false,reason:'changed'};note.body=note.body.slice(0,change.from)+change.insert+note.body.slice(change.to);if(headOverride !== null) headOverride=change.from+change.insert.length;return {ok:true};}
      if(opts.name==='scholar__insertCitation') {const [expected,head,reference,change]=opts.args;if(note.body!==expected || note.body.length!==head)return {ok:false,reason:'changed'};const edits=[{from:head,to:head,insert:reference},...(change?[change]:[])].sort((a,b)=>b.from-a.from);for(const edit of edits)note.body=note.body.slice(0,edit.from)+edit.insert+note.body.slice(edit.to);return {ok:true};}
      const [expected,oldHead,newHead]=opts.args;if(note.body!==expected)return {ok:false,reason:'changed'};note.body=newHead+note.body.slice(oldHead.length);return {ok:true};
    }}}, data:{ get:async([,id,relation])=>relation === 'tags' ? {items:noteTags.map(title=>({title})),has_more:false} : ({id,title:'Chapter',body:'# Chapter'}), userDataGet:async(_t,id,key)=>storeFor(key).get(id), userDataSet:async(_t,id,key,value)=>storeFor(key).set(id,value) }, clipboard:{writeText:async value=>{clipboard=value;}},
    workspace:{ selectedNote:async()=>({...note}), onNoteChange:async fn=>{callbacks.change=fn;}, onNoteSelectionChange:async fn=>{callbacks.selection=fn;} },
  };
  try {
    delete require.cache[require.resolve('../dist/index.js')]; require('../dist/index.js'); await start();
    assert.ok(panelHtml.indexOf('id="citation-style"') > panelHtml.indexOf('class="status-row"'));
    assert.ok(panelHtml.indexOf('id="document-style"') < panelHtml.indexOf('id="citation-style"'));
    assert.match(panelHtml, /class="brand-icon" src="data:image\/png;base64,/);
    assert.doesNotMatch(panelHtml, /figure-panel/);
    assert.doesNotMatch(panelHtml, /table-panel/);
    assert.match(panelHtml, /Document options/);
    assert.deepEqual(toolbarButtons, [['toggleJoplinScholarToolbar', 'toggleJoplinScholar', 'noteToolbar']]);
    assert.equal(commands.toggleJoplinScholar.label, 'Toggle Joplin Scholar');
    assert.match(commands.toggleJoplinScholar.iconName, /scholar-toolbar-icon/);
    assert.equal(cssFiles[0], path.join(__dirname,'../dist/toolbar.css'));
    await commands.toggleJoplinScholar.execute();
    assert.equal(panelVisible, false);
    await commands.toggleJoplinScholar.execute();
    assert.equal(panelVisible, true);
    await callbacks.message({type:'ready'});
    await delay(200);
    note = {id:'b',title:'Second',body:'Different'}; callbacks.selection();
    for (let i=0; i<50 && !sent.some(m=>m.type==='pdf'); i++) await delay(100);
    assert.ok(sent.some(m=>m.type==='metadata' && m.noteId==='b' && m.metadata.fields.title==='Second' && m.metadata.titleFromNote));
    const previews = sent.filter(m=>m.type==='pdf');
    assert.equal(previews.length, 1); assert.equal(previews[0].title, 'Second');
    note.body='A claim [@smith2020].'; headOverride=note.body.indexOf('smith')+2;
    await callbacks.message({type:'editCitation'});
    const edit=sent.findLast(message=>message.type==='citationEditOpened');
    assert.equal(edit.items[0].key,'smith2020');
    const changes=edit.items.map(item=>({...item,locator:'p. 42'}));
    note.body+=' Changed elsewhere.';
    await callbacks.message({type:'saveCitationEdit',revision:edit.revision,items:changes});
    assert.match(sent.findLast(message=>message.type==='citationEditError').message,/note or cursor changed/i);
    assert.match(note.body,/Changed elsewhere/);
    note.body='A claim [@smith2020].';
    await callbacks.message({type:'saveCitationEdit',revision:edit.revision,items:changes});
    assert.equal(note.body,'A claim [@smith2020, p. 42].');
    assert.ok(sent.some(message=>message.type==='citationEditSaved' && message.revision===edit.revision));
    headOverride=null;
    note.body='Different';
    commentSelection={from:0,to:9};
    await callbacks.message({type:'commentSnapshot'});
    assert.equal(sent.findLast(m=>m.type==='commentSelection').selected,'Different');
    await callbacks.message({type:'insertComment',text:'Check this.'});
    assert.match(note.body,/scholar:highlight.*Different.*Check this/);
    assert.equal(documentOptionsData.get('b').showComments,true);
    assert.ok(sent.some(m=>m.type==='commentInserted'));
    note.body='Different';
    note.body='# Results\n\n![Growth](test.png)\n\nText: ';
    await callbacks.message({type:'loadCitationTargets'});
    const picker=sent.findLast(m=>m.type==='citationTargets');
    assert.deepEqual(picker.targets.map(t=>t.kind),['sec','fig']);
    await callbacks.message({type:'insertCrossReference', noteId:'b',revision:picker.revision,kind:'fig',index:picker.targets[1].index});
    assert.match(note.body,/!\[Growth\]\(test.png\)\{#fig:figure-1\}/);
    assert.match(note.body,/Text: Figure \\@ref\(fig:figure-1\)/);
    const sectionPicker=sent.findLast(m=>m.type==='citationTargets');
    await callbacks.message({type:'insertCrossReference', noteId:'b',revision:sectionPicker.revision,kind:'sec',index:sectionPicker.targets[0].index});
    assert.match(note.body,/# Results \{#sec:section-1\}/);
    assert.match(note.body,/Section \\@ref\(sec:section-1\)/);
    assert.equal(documentOptionsData.get('b').sections,'on');
    note.body='| A | B |\n|---|---|\n| one | two |\n\nTable: A caption.';
    await callbacks.message({type:'landscapeTable'});
    assert.match(note.body,/::: \{\.landscape-table\}[\s\S]*Table: A caption\.[\s\S]*:::/);
    assert.ok(sent.some(message=>message.type==='layoutStatus' && /landscape/.test(message.message)));
    await callbacks.message({type:'insertPageBreak'});
    assert.match(note.body,/\[pagebreak\]/);
    note.body='Different';
    await callbacks.message({type:'insertProjectNote',value:'[Chapter](:/0123456789abcdef0123456789abcdef)'});
    assert.match(note.body,/\{\{include-note:0123456789abcdef0123456789abcdef\}\}/);
    assert.ok(sent.some(m=>m.type==='projectInserted'));
    note.body='Different';
    if (process.platform !== 'win32') {
      await callbacks.message({type:'openPdf'});
      openedSnapshot = await fs.readFile(recordFile, 'utf8');
      assert.equal(await fs.readFile(openedSnapshot, 'utf8'), '%PDF-FAKE');
      assert.ok(sent.some(message => message.type === 'pdfOpened'));
      await callbacks.message({type:'detach'});
      const detachedUrl = await fs.readFile(recordFile, 'utf8');
      const stream = await fetch(detachedUrl + 'events');
      assert.equal(stream.status, 200);
      for (let i=0; i<30 && panelVisible; i++) await delay(50);
      assert.equal(panelVisible, false);
      const count = sent.filter(m=>m.type==='pdf').length;
      callbacks.change();
      for (let i=0; i<50 && sent.filter(m=>m.type==='pdf').length===count; i++) await delay(100);
      assert.ok(sent.filter(m=>m.type==='pdf').length > count, 'edits compile while the main panel is hidden');
      await fetch(detachedUrl+'return', {method:'POST', headers:{Origin:new URL(detachedUrl).origin}});
      for (let i=0; i<30 && !panelVisible; i++) await delay(50);
      assert.equal(panelVisible, true);
      await stream.body.cancel();
    }
    const {inspectMetadata}=require('../src/metadata-editor');
    let metadata=inspectMetadata(note.body);
    await callbacks.message({type:'saveMetadata', noteId:'b', version:metadata.version, revision:1, authorsChanged:true, authors:[{name:'Alice', affiliations:['UZH'], email:'alice@example.org', corresponding:true},{name:'Bob',email:'bob@example.org',corresponding:true}]});
    assert.equal(require('../src/paper-data').markdownAuthors(note.body)[1].name, 'Bob');
    assert.equal(migratedData.get('b'), true);
    await callbacks.message({type:'saveMetadata', noteId:'a', revision:2, authors:[]});
    assert.ok(sent.some(m=>m.type==='metadataSaveError'));
    await callbacks.message({type:'copyFootnote', text:'A note'});
    assert.equal(clipboard, '{{fn: A note}}');
    await callbacks.message({type:'setStyle', noteId:'b', value:'apa'});
    assert.equal(styleData.get('b'), 'apa');
    await callbacks.message({type:'setStyle', noteId:'a', value:'ieee'});
    assert.equal(styleData.has('a'), false);
    await callbacks.message({type:'setDocumentStyle', noteId:'b', value:'manuscript'});
    assert.equal(documentStyleData.get('b'), 'manuscript');
    await callbacks.message({type:'setDocumentStyle', noteId:'a', value:'compact'});
    assert.equal(documentStyleData.has('a'), false);
    await callbacks.message({type:'setDocumentStyle', noteId:'b', value:'invalid'});
    assert.equal(documentStyleData.get('b'), 'manuscript');
    assert.ok(sent.some(m=>m.type==='documentStyleError'));
    assert.ok(sent.some(m=>m.type==='documentStyle' && m.noteId==='b' && m.value==='manuscript'));
    await callbacks.message({type:'setDocumentOptions', noteId:'b', value:{lineNumbers:'on',affiliations:'end',spacing:'double',sections:'on',paperSize:'a4'}});
    assert.equal(documentOptionsData.get('b').lineNumbers, 'on');
    const unchangedBody=note.body;
    panelVisible=false; // Avoid starting a PDF build with the deliberately minimal fake Pandoc.
    await callbacks.message({type:'setDocumentOptions', noteId:'b', value:{lineNumbers:'on',affiliations:'end',spacing:'double',sections:'on',paperSize:'a4',showWordCount:true}});
    assert.equal(documentOptionsData.get('b').showWordCount,true);
    assert.equal(note.body,unchangedBody,'the checkbox does not modify note metadata');
    await callbacks.message({type:'setDocumentOptions', noteId:'b', value:{lineNumbers:'on',affiliations:'end',spacing:'double',sections:'on',paperSize:'a4'}});
    assert.equal(documentOptionsData.get('b').showWordCount,true,'other option updates preserve the count setting');
    await callbacks.message({type:'setDocumentOptions', noteId:'b', value:{lineNumbers:'on',affiliations:'end',spacing:'double',sections:'on',paperSize:'a4',showWordCount:false}});
    panelVisible=true;
    await callbacks.message({type:'setDocumentOptions', noteId:'a', value:{lineNumbers:'on'}});
    assert.equal(documentOptionsData.has('a'), false);
    await callbacks.message({type:'setDocumentOptions', noteId:'b', value:{lineNumbers:'invalid'}});
    assert.equal(documentOptionsData.get('b').lineNumbers, 'on');
    callbacks.change();
    for (let i=0; i<50 && sent.filter(m=>m.type==='pdf').length<2; i++) await delay(100);
    assert.ok(sent.filter(m=>m.type==='pdf').length >= 2);
    await callbacks.message({ type:'export', format:'pdf' });
    assert.equal(await fs.readFile(path.join(root, 'Second', 'Second.pdf'), 'utf8'), '%PDF-FAKE');
    note.body = '---\nauthor: [Markdown Person]\n---\nBody';
    const previousPreviews = sent.filter(m=>m.type==='pdf').length;
    callbacks.change();
    for (let i=0; i<30 && !sent.some(m=>m.type==='metadata' && m.metadata?.authors[0]?.name==='Markdown Person'); i++) await delay(100);
    assert.ok(sent.some(m=>m.type==='metadata' && m.metadata?.authors[0]?.name==='Markdown Person'));
    metadata=inspectMetadata(note.body);
    note.body=note.body.replace('Markdown Person','Changed Person');
    await callbacks.message({type:'saveMetadata', noteId:'b', version:metadata.version, revision:3, authorsChanged:true, authors:[{name:'Should not overwrite'}]});
    assert.match(note.body,/Changed Person/);
    assert.ok(sent.some(m=>m.type==='metadataSaveError' && /metadata changed/.test(m.message)));
    for (let i=0; i<40 && sent.filter(m=>m.type==='pdf').length === previousPreviews; i++) await delay(100);
    assert.ok(sent.filter(m=>m.type==='pdf').length > previousPreviews);
    note.body = '---\ncsl: ieee\n---\nBody';
    await callbacks.message({type:'setStyle', noteId:'b', value:'apa'});
    assert.ok(sent.some(m=>m.type==='styleError' && /defined|YAML/.test(m.message)));
    note = {id:'legacy',title:'Legacy',body:'# Existing note\n\nKeep this text.'};
    authorData.set('legacy',[{name:'Old Author',affiliations:['Research Lab'],corresponding:true,email:'old@example.org'}]);
    callbacks.selection();
    for (let i=0; i<30 && !sent.some(m=>m.type==='metadata' && m.noteId==='legacy'); i++) await delay(50);
    const loaded=sent.findLast(m=>m.type==='metadata' && m.noteId==='legacy').metadata;
    assert.equal(loaded.legacy,true);
    await callbacks.message({type:'saveMetadata',noteId:'legacy',version:loaded.version,authors:loaded.authors,authorsChanged:false,revision:0});
    assert.match(note.body,/Old Author/);
    assert.match(note.body,/# Existing note\n\nKeep this text/);
    assert.equal(migratedData.get('legacy'),true);
    assert.equal(authorData.get('legacy')[0].name,'Old Author', 'the legacy backup remains intact');
    const bodyBeforeTags=note.body, previewsBeforeTags=sent.filter(message=>message.type==='pdf').length;
    noteTags=['field research'];
    for (let i=0;i<90 && !sent.some(message=>message.type==='metadata' && message.noteId==='legacy' && message.metadata.fields.keywords==='field research');i++) await delay(100);
    assert.ok(sent.some(message=>message.type==='metadata' && message.noteId==='legacy' && message.metadata.fields.keywords==='field research'), 'tag changes update the metadata editor');
    for (let i=0;i<60 && sent.filter(message=>message.type==='pdf').length===previewsBeforeTags;i++) await delay(100);
    assert.ok(sent.filter(message=>message.type==='pdf').length>previewsBeforeTags,'tag changes rebuild the PDF preview');
    assert.equal(note.body,bodyBeforeTags,'using Joplin tags does not edit the note');
    panelVisible=false;
    await delay(1200);
  } finally {
    delete global.joplin;
    process.env.PATH = oldPath;
    if (oldRecord === undefined) delete process.env.SCHOLAR_TEST_OPEN_RECORD; else process.env.SCHOLAR_TEST_OPEN_RECORD = oldRecord;
    if (openedSnapshot) await fs.rm(path.dirname(openedSnapshot), {recursive:true, force:true});
    await fs.rm(root, {recursive:true,force:true});
  }
});

test('creates and opens an example note with its own attachment, and handles failures', async () => {
  const sent = [], posts = [], deleted = [], opened = [], callbacks = {};
  const resourceId = '1234567890abcdef1234567890abcdef';
  let start, folder = {id:'notebook'}, failNote = false, failOpen = false;
  global.joplin = {
    plugins:{register:x=>{start=x.onStart;},installationDir:async()=>path.join(__dirname,'../dist')},
    contentScripts:{register:async()=>{}},
    settings:{registerSection:async()=>{},registerSettings:async()=>{},onChange:async()=>{}},
    views:{panels:{create:async()=> 'p',setHtml:async()=>{},addScript:async()=>{},postMessage:(_,m)=>sent.push(m),onMessage:async(_,fn)=>{callbacks.message=fn;}},menuItems:{create:async()=>{}},toolbarButtons:{create:async()=>{}}},
    window:{loadChromeCssFile:async()=>{}},
    commands:{register:async()=>{},execute:async(command,id)=>{opened.push([command,id]); if(failOpen) throw Error('navigation unavailable');}},
    data:{post:async(resource,_query,body,files)=>{
      posts.push({resource,body,files});
      if (resource[0] === 'resources') { assert.ok((await fs.stat(files[0].path)).size > 0); return {id:resourceId}; }
      if (failNote) throw Error('storage unavailable');
      return {id:'new-note'};
    },delete:async resource=>deleted.push(resource)},
    workspace:{selectedFolder:async()=>folder,onNoteChange:async()=>{},onNoteSelectionChange:async()=>{}},
  };
  try {
    delete require.cache[require.resolve('../dist/index.js')]; require('../dist/index.js'); await start();
    await callbacks.message({type:'createExample'});
    const created=posts.find(p=>p.resource[0]==='notes');
    assert.equal(created.body.parent_id,'notebook');
    assert.match(created.body.body, new RegExp(`!\\[A compact writing workflow[^\\]]*\\]\\(:/${resourceId}\\)`));
    assert.match(created.body.body, /bibliography: \[\]/);
    assert.match(created.body.body, /\\@ref\(eq:mean\)/);
    assert.deepEqual(opened[0],['openNote','new-note']);
    assert.ok(sent.some(m=>m.type==='exampleCreated'));
    folder=null; await callbacks.message({type:'createExample'});
    assert.ok(sent.some(m=>m.type==='exampleError' && /Select a notebook/.test(m.message)));
    folder={id:'notebook'}; failNote=true; await callbacks.message({type:'createExample'});
    assert.deepEqual(deleted,[['resources',resourceId]]);
    assert.ok(sent.some(m=>m.type==='exampleError' && /storage unavailable/.test(m.message)));
    failNote=false; failOpen=true; await callbacks.message({type:'createExample'});
    assert.ok(sent.some(m=>m.type==='exampleCreated' && /Open it from the note list/.test(m.message)));
    assert.equal(deleted.length,1);
  } finally { delete global.joplin; }
});
