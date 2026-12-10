'use strict';
const { compile, clean, exportResult, exportBundle } = require('./compiler');
const { AUTHOR_KEY, normalizeAuthors, markdownAuthors, markdownMetadata } = require('./paper-data');
const { MIGRATED_KEY, inspectMetadata, updateMetadata, splitFrontMatter } = require('./metadata-editor');
const { STYLE_KEY, labels: styleLabels, styleId } = require('./citation-styles');
const { DOCUMENT_STYLE_KEY, documentStyles, documentStyleId, layoutOverrides, layoutDefaults } = require('./document-styles');
const { DOCUMENT_OPTIONS_KEY, normalizeDocumentOptions } = require('./document-options');
const { chooseCitation, lookupCitationItems } = require('./zotero');
const { findCitation, parseBracketed, serializeCitation } = require('./citation-edit');
const { targetList } = require('./citation-targets');
const { writingWarning } = require('./writing-diagnostics');
const { countPaper } = require('./paper-counts');
const { fallbackKeywords, keywordSource, noteTags } = require('./note-keywords');
const { landscapeEdit } = require('./layout-edit');
const { openPdfSnapshot, openWithDefault } = require('./open-pdf');
const { createDetachedPreview } = require('./detached-preview');
const fs = require('fs/promises');
const path = require('path');

joplin.plugins.register({ onStart: async function() {
  await joplin.contentScripts.register('codeMirrorPlugin', 'scholarMetadataEditor', './metadata-codemirror.js');
  await joplin.settings.registerSection('scholar', { label: 'Joplin Scholar', iconName: 'fas fa-graduation-cap' });
  await joplin.settings.registerSettings({
    pandoc: { section: 'scholar', type: 2, value: '', public: true, label: 'Pandoc executable', description: 'Leave blank to search the usual locations, or enter the full path.' },
    engine: { section: 'scholar', type: 2, value: 'xelatex', public: true, label: 'PDF engine', description: 'For example xelatex, pdflatex, or the full path to an installed engine.' },
    bibliographySource: { section: 'scholar', type: 2, value: 'auto', public: true, isEnum: true, options: {auto:'Automatic: file or note metadata, otherwise Zotero', zotero:'Zotero directly', file:'Bibliography file'}, label: 'Bibliography source', description: 'Direct Zotero uses the running Zotero application and Better BibTeX.' },
    bibliography: { section: 'scholar', type: 2, value: '', public: true, label: 'Bibliography file', description: 'Optional absolute path to a .bib or CSL JSON file.' },
    zoteroLibrary: { section: 'scholar', type: 2, value: '', public: true, label: 'Zotero library ID (optional)', description: 'Leave blank for My Library. Set a numeric library ID to use one group library.' },
    csl: { section: 'scholar', type: 2, value: '', public: true, label: 'Citation style file', description: 'Optional absolute path to a .csl file (requires a bibliography).' },
    template: { section: 'scholar', type: 2, value: '', public: true, label: 'Pandoc LaTeX template', description: 'Optional absolute path to a Pandoc-compatible LaTeX template.' },
    springerClass: { section: 'scholar', type: 2, value: '', public: true, label: 'Springer Nature class file', description: 'Path to sn-jnl.cls from Springer Nature’s journal template package, unless it is installed in TeX.' },
    delay: { section: 'scholar', type: 1, value: 1800, public: true, label: 'Preview delay in milliseconds', description: 'Wait this long after editing before rebuilding the preview.' },
    toolbarStyle: { section:'scholar', type:2, value:'icons', public:true, isEnum:true, options:{icons:'Icons', text:'Text labels'}, label:'Toolbar buttons', description:'Choose icons or text labels for the Scholar toolbar.' },
  });
  let logoData = '';
  try { logoData = (await fs.readFile(path.join(await joplin.plugins.installationDir(), 'assets/icon-48.png'))).toString('base64'); } catch (_) { /* Keep the panel usable if the optional icon is missing. */ }
  const panel = await joplin.views.panels.create('joplinScholar.preview');
  const panelHtml = `<main class="app toolbar-icons">
    <div id="toolbar-tooltip" class="toolbar-tooltip" role="tooltip" aria-hidden="true" hidden></div>
    <header class="toolbar" aria-label="Joplin Scholar controls">
      <h1>${logoData ? `<img class="brand-icon" src="data:image/png;base64,${logoData}" alt="" aria-hidden="true">` : ''}Joplin Scholar</h1>
      <button id="refresh" type="button" title="Rebuild preview" aria-label="Rebuild preview">↻</button>
      <button id="open-pdf" type="button" title="Open PDF" aria-label="Open PDF" disabled><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v7M21 3l-9 9M18 13v7H4V6h7"/></svg><span class="tool-label">Open PDF</span></button>
      <button id="detach-preview" type="button" title="Detach" aria-label="Detach"><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="13" height="13" rx="2"/><path d="M11 3h10v10M21 3l-8 8"/></svg><span class="tool-label">Detach</span></button>
      <details class="export-menu" id="export-menu"><summary title="Export" aria-label="Export"><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4"/></svg><span class="tool-label">Export</span></summary><div class="export-options"><button id="export-pdf" type="button">PDF</button><button id="export-tex" type="button">LaTeX</button><button id="export-bundle" type="button">Submission ZIP</button></div></details>
      <button id="create-example" type="button" title="Example paper" aria-label="Example paper"><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h8"/></svg><span class="tool-label">Example paper</span></button>
      <span class="toolbar-separator" aria-hidden="true"></span>
      <button class="tool-toggle" type="button" title="Document options" aria-label="Document options" aria-expanded="false" aria-controls="document-options-panel"><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6"/></svg><span class="tool-label">Document options</span></button>
      <button class="tool-toggle" type="button" title="Project" aria-label="Project" aria-expanded="false" aria-controls="project-panel"><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h7l2 2h9v11H3z"/></svg><span class="tool-label">Project</span></button>
      <button class="tool-toggle" type="button" title="Page layout" aria-label="Page layout" aria-expanded="false" aria-controls="layout-panel"><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14v7H5zM5 14h14v7H5zM3 12h18"/></svg><span class="tool-label">Page layout</span></button>
      <button class="tool-toggle" type="button" title="Document metadata" aria-label="Document metadata" aria-expanded="false" aria-controls="metadata-panel"><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5zM14 3v5h5M8 13h8M8 17h6"/></svg><span class="tool-label">Document metadata</span></button>
      <details class="cite-menu" id="cite-menu"><summary title="Cite" aria-label="Cite"><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 7H5v6h5v-3c0 4-1 6-4 7M20 7h-5v6h5v-3c0 4-1 6-4 7"/></svg><span class="tool-label">Cite</span></summary><div class="cite-options" aria-label="Add a citation"><p class="hint">Place the cursor in the Markdown editor, then choose a source.</p><div class="citation-kinds"><button id="pick-citation" type="button">From Zotero</button><button id="edit-citation" type="button">Edit citation</button><button data-citation-kind="sec" type="button" disabled>Section</button><button data-citation-kind="fig" type="button" disabled>Figure</button><button data-citation-kind="tab" type="button" disabled>Table</button></div><div id="citation-targets" class="citation-targets" hidden></div><button id="refresh-zotero" type="button">Refresh references</button><p id="citation-status" class="hint" role="status">Choose a source to insert a reference.</p><code id="citation-result" class="citation-result" hidden></code><button id="copy-citation-result" type="button" hidden>Copy citation</button></div></details>
      <button class="tool-toggle" type="button" title="Footnote" aria-label="Footnote" aria-expanded="false" aria-controls="footnote-panel"><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17h16M5 21h7M7 4v9M5 6l2-2M16 6c0-2 3-2 3 0 0 1-3 3-3 4h3"/></svg><span class="tool-label">Footnote</span></button>
      <button id="comment-toggle" class="tool-toggle" type="button" title="Add comment" aria-label="Add comment" aria-expanded="false" aria-controls="comment-panel"><svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v12H9l-5 4zM12 7v6M9 10h6"/></svg><span class="tool-label">Add comment</span></button>
    </header>
    <p id="example-status" class="hint" role="status" aria-live="polite" hidden></p>
    <p id="writing-warning" class="hint" role="status" hidden></p>
    <section class="paper-controls" id="citation-edit-panel" aria-label="Edit citation" hidden><div class="form-inner"><p class="hint">Edit the sources in this citation. The note changes only when you save.</p><div id="citation-edit-items"></div><div class="actions"><button id="citation-add-source" type="button">Add from Zotero</button><button id="citation-save" type="button">Save citation</button><button id="citation-cancel" type="button">Cancel</button></div><p id="citation-edit-status" class="hint" role="status"></p></div></section>
    <section class="paper-controls" id="layout-panel" aria-label="Page layout" hidden><div class="form-inner"><p class="hint">Use the Markdown editor. Place the cursor where a page should start, or inside a table to fit it on a landscape page.</p><div class="actions"><button id="insert-page-break" type="button">Insert page break</button><button id="landscape-table" type="button">Fit table on landscape page</button></div><p id="layout-status" class="hint" role="status">Landscape tables are scaled to fit; very large tables may become hard to read.</p></div></section>
    <section class="paper-controls" id="project-panel" aria-label="Paper project" hidden><div class="form-inner"><p class="hint">Copy a Joplin note link, then insert it at the desired position. Included notes stay separate and appear in this paper in order.</p><label for="project-note">Joplin note link or ID</label><input id="project-note" type="text" placeholder=":/note-id"><button id="project-insert" type="button">Insert note</button><p id="project-status" class="hint" role="status">Use the Markdown editor to insert a note.</p></div></section>
    <section class="paper-controls" id="document-options-panel" aria-label="Document options" hidden><div class="form-inner document-options">
      <label>Line numbers <select id="option-lineNumbers" disabled><option value="default">Style default</option><option value="on">Continuous</option><option value="off">Off</option></select></label>
      <label>Affiliations <select id="option-affiliations" disabled><option value="default">Style default</option><option value="below">Below authors</option><option value="end">End of paper</option></select></label>
      <label>Line spacing <select id="option-spacing" disabled><option value="default">Style default</option><option value="single">Single</option><option value="onehalf">1.5</option><option value="double">Double</option></select></label>
      <label>Section numbering <select id="option-sections" disabled><option value="default">Style default</option><option value="on">On</option><option value="off">Off</option></select></label>
      <label>Paper size <select id="option-paperSize" disabled><option value="default">Style default</option><option value="a4">A4</option><option value="letter">US Letter</option></select></label>
      <label class="corresponding-choice"><input id="option-showWordCount" type="checkbox" disabled> Show word count in document</label>
      <label class="corresponding-choice"><input id="option-showComments" type="checkbox" disabled> Show comments in PDF margins</label>
      <p id="document-options-status" class="hint" role="status">Select a note.</p>
    </div></section>
    <section class="paper-controls" id="metadata-panel" aria-label="Document metadata" hidden><div class="form-inner">
      <p class="hint">Changes are written to YAML at the start of this note. Put each affiliation on a separate line.</p>
      <div class="metadata-fields"><label>Title <input id="metadata-title" type="text" aria-describedby="metadata-title-hint" disabled></label><label>Subtitle <input id="metadata-subtitle" type="text" disabled></label><label>Date <input id="metadata-date" type="text" disabled></label></div><p id="metadata-title-hint" class="hint">The document title defaults to the Joplin note title. Editing it sets a separate title in YAML.</p>
      <label>Keywords <textarea id="metadata-keywords" rows="3" aria-describedby="metadata-keywords-hint" disabled></textarea></label><p id="metadata-keywords-hint" class="hint">Enter one keyword or phrase per line.</p>
      <strong>Authors and affiliations</strong><div id="authors-list"></div><div class="actions"><button id="add-author" type="button" disabled>Add author</button></div>
      <details><summary>Full YAML (all metadata fields)</summary><p class="hint">Edit or add any YAML metadata, including abstracts, keywords, references and custom fields. Save changes to update the note.</p><label for="metadata-yaml">YAML metadata</label><textarea id="metadata-yaml" rows="10" spellcheck="false" disabled></textarea></details>
      <div class="actions"><button id="save-metadata" type="button" disabled>Save metadata</button><button id="reload-metadata" type="button" disabled>Reload metadata</button></div><p id="authors-status" class="hint" role="status">Select a note.</p>
    </div></section>
    <section class="paper-controls" id="footnote-panel" aria-label="Add a footnote" hidden><div class="form-inner"><label for="footnote-text">Footnote text</label><textarea id="footnote-text" rows="2" placeholder="Type the footnote here"></textarea><button id="copy-footnote" type="button">Copy footnote</button><p id="footnote-status" class="hint" role="status">Paste it into the note where the number should appear. In Markdown you can also use [^1] and a matching [^1]: definition.</p></div></section>
    <section class="paper-controls" id="comment-panel" aria-label="Add a comment" hidden><div class="form-inner"><p class="hint">Select text in the Markdown editor, then add a comment. Comments appear in PDF margins when enabled in Document options.</p><p id="comment-selection" class="hint"></p><label for="comment-text">Comment</label><textarea id="comment-text" rows="2" placeholder="Write a comment" disabled></textarea><button id="insert-comment" type="button" disabled>Add comment</button><p id="comment-status" class="hint" role="status">Select text in the Markdown editor.</p></div></section>
    <div class="status-row"><div class="style-control"><label for="document-style">Document style</label><select id="document-style" aria-describedby="document-style-status" disabled>${Object.entries(documentStyles).map(([id, style]) => `<option value="${id}">${style.label}</option>`).join('')}</select></div><div class="style-control"><label for="citation-style">Citation style</label><select id="citation-style" aria-describedby="style-status" disabled><option value="default">Default / configured CSL</option>${Object.entries(styleLabels).map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></div><p id="status" role="status" aria-live="polite">Select a note to begin.</p><details class="count-menu" id="count-menu"><summary id="count-summary">Words: —</summary><div class="count-details"><p id="count-detail" role="status">Select a note to count.</p><p>Includes prose, abstract and footnotes. Excludes headings, tables, captions, citations, equations, code and reference sections. Counts are estimates.</p></div></details><div class="zoom" aria-label="Preview zoom"><button id="zoom-out" type="button" title="Zoom out" aria-label="Zoom out">−</button><button id="zoom-fit" type="button" title="Fit to width" aria-label="Fit to width">100%</button><button id="zoom-in" type="button" title="Zoom in" aria-label="Zoom in">+</button></div></div><p id="document-style-status" class="hint" role="status" hidden></p><p id="style-status" class="hint" role="status" hidden></p><details id="errors" hidden><summary>Show details</summary><pre id="error-text"></pre></details><div id="preview" tabindex="0" aria-label="PDF preview. Scroll to move through the paper; hold Shift and scroll to zoom." title="Scroll through the paper; hold Shift while scrolling to zoom"><div id="placeholder">Your typeset paper will appear here.</div></div></main>`;
  await joplin.views.panels.setHtml(panel, panelHtml);
  let detached = null;
  const send = message => { joplin.views.panels.postMessage(panel, message); detached?.send(message); };
  let generation = 0, timer = null, countTimer = null, counting = false, countRequested = false, lastCounts = null, compiling = false, requested = false, selectedId = null, lastPdf = null, webviewReady = false, authorLoadId = 0, authorView = null, choosingCitation = false, creatingExample = false, openingDetached = false, styleLoadId = 0, documentStyleLoadId = 0, documentOptionsLoadId = 0, citationLoadId = 0, citationView = null, commentView = null;
  let tagState = null, pollingTags = false;
  async function sendToolbarStyle() { const value = (await joplin.settings.values(['toolbarStyle'])).toolbarStyle; send({type:'toolbarStyle',value:value === 'text' ? 'text' : 'icons'}); }
  async function options() { const o = await joplin.settings.values(['pandoc', 'engine', 'bibliographySource', 'bibliography', 'zoteroLibrary', 'csl', 'template', 'springerClass', 'delay']); for (const k of ['pandoc','engine','bibliographySource','bibliography','zoteroLibrary','csl','template','springerClass']) o[k] = String(o[k] || '').trim(); o.pluginDir = await joplin.plugins.installationDir(); return o; }
  async function authorsFor(noteId) { if (await joplin.data.userDataGet(1, noteId, MIGRATED_KEY)) return []; return normalizeAuthors((await joplin.data.userDataGet(1, noteId, AUTHOR_KEY)) || []); }
  async function styleFor(noteId) { const value = await joplin.data.userDataGet(1, noteId, STYLE_KEY); return styleId(value) || 'default'; }
  async function documentStyleFor(noteId) { return documentStyleId(await joplin.data.userDataGet(1, noteId, DOCUMENT_STYLE_KEY)) || 'default'; }
  async function documentOptionsFor(noteId) { return normalizeDocumentOptions((await joplin.data.userDataGet(1, noteId, DOCUMENT_OPTIONS_KEY)) || {}); }
  async function loadDocumentOptions() {
    const loadId = ++documentOptionsLoadId;
    try {
      const note = await joplin.workspace.selectedNote();
      const value = note ? await documentOptionsFor(note.id) : normalizeDocumentOptions();
      const metadata = note ? markdownMetadata(note.body) : null;
      const styleId = note ? await documentStyleFor(note.id) : 'default';
      const settings = await joplin.settings.values(['template']);
      if (loadId !== documentOptionsLoadId || (await joplin.workspace.selectedNote())?.id !== note?.id) return;
      const style = documentStyles[styleId];
      const adapter = (!metadata?.documentclass || metadata.documentclass === style.metadata.documentclass) && style.adapter;
      const customTemplate = !!String(settings.template || '').trim();
      const locked = customTemplate || (!!adapter && adapter !== 'ieee');
      const overrides = ['linestretch','numbersections','papersize'].filter(key => Object.hasOwn(metadata || {}, key));
      for (const key of ['geometry','classoption']) if (/a4paper|letterpaper|papersize|paperwidth|paperheight/i.test(JSON.stringify(metadata?.[key] || ''))) overrides.push(key);
      send({type:'documentOptions', noteId:note?.id || null, value, legacyWordCount:metadata?.['scholar-show-word-count'] === true, locked, customTemplate, spacingLocked:adapter === 'acm', overrides});
    } catch (error) { if (loadId === documentOptionsLoadId) send({type:'documentOptionsError', message:error.message}); }
  }
  async function loadDocumentStyle() {
    const loadId = ++documentStyleLoadId;
    try {
      const note = await joplin.workspace.selectedNote();
      const value = note ? await documentStyleFor(note.id) : 'default';
      const metadata = note ? markdownMetadata(note.body) : null;
      const settings = await joplin.settings.values(['template']);
      if (loadId !== documentStyleLoadId || (await joplin.workspace.selectedNote())?.id !== note?.id) return;
      send({type:'documentStyle', noteId:note?.id || null, value, overrides:layoutOverrides(metadata), customTemplate:!!String(settings.template || '').trim()});
    } catch (error) { if (loadId === documentStyleLoadId) send({type:'documentStyleError', message:error.message}); }
  }
  async function loadStyle() {
    const loadId = ++styleLoadId;
    try {
      const note = await joplin.workspace.selectedNote();
      const metadata = note ? markdownMetadata(note.body) : null;
      const value = note ? await styleFor(note.id) : 'default';
      if (loadId !== styleLoadId || (await joplin.workspace.selectedNote())?.id !== note?.id) return;
      send({type:'style', noteId:note?.id || null, value, metadata:metadata?.csl || '', metadataStyle:styleId(metadata?.csl)});
    } catch (error) { if (loadId === styleLoadId) send({type:'styleError', message:error.message}); }
  }
  async function loadAuthors(force = false) {
    const loadId = ++authorLoadId;
    try {
      const note = await joplin.workspace.selectedNote();
      if (!note) { if (loadId === authorLoadId) { authorView = null; send({type:'metadata', noteId:null}); } return; }
      const legacy = await authorsFor(note.id);
      const fallback = await fallbackKeywords(markdownMetadata(note.body), joplin.data, note.id);
      const metadata = inspectMetadata(note.body, legacy, note.title, fallback);
      const signature = JSON.stringify([note.id, metadata]);
      if (loadId === authorLoadId && (await joplin.workspace.selectedNote())?.id === note.id && (force || signature !== authorView?.signature)) {
        tagState = fallback.source === 'joplin' ? {id:note.id, signature:JSON.stringify(fallback.values)} : null;
        authorView = {noteId:note.id, signature};
        send({type:'metadata', noteId:note.id, metadata});
      }
    } catch (error) { if (loadId === authorLoadId) { authorView = null; send({type:'metadataError', message:`Could not load metadata: ${error.message}`}); } }
  }
  async function citationSnapshot() {
    let result;
    try { result = await joplin.commands.execute('editor.execCommand', {name:'scholar__citationSnapshot'}); }
    catch (_) { throw new Error('Switch to Joplin’s Markdown editor to insert citations and cross-references.'); }
    if (!result || typeof result !== 'object') throw new Error('Switch to Joplin’s Markdown editor to insert citations and cross-references.');
    if (!result.ok) throw new Error(result.reason === 'readonly' ? 'This note is read-only.' : 'Switch to Joplin’s Markdown editor to insert citations and cross-references.');
    if (typeof result.text !== 'string' || !Number.isInteger(result.head)) throw new Error('Could not read the current editor position.');
    return result;
  }
  async function loadCitationTargets() {
    const loadId = ++citationLoadId;
    try {
      const note = await joplin.workspace.selectedNote();
      if (!note) { if (loadId === citationLoadId) { citationView = null; send({type:'citationTargets', noteId:null, targets:[]}); } return; }
      let snapshot, editorError = '';
      try { snapshot = await citationSnapshot(); }
      catch (error) { snapshot = {text:note.body || '', head:0}; editorError = error.message; }
      const targets = targetList(snapshot.text);
      if (loadId !== citationLoadId || (await joplin.workspace.selectedNote())?.id !== note.id) return;
      citationView = {noteId:note.id, text:snapshot.text, targets, revision:loadId};
      send({type:'citationTargets', noteId:note.id, revision:loadId, editorError, targets:targets.map(({kind,title,index,unnumbered})=>({kind,title,index,unnumbered}))});
    } catch (error) { if (loadId === citationLoadId) { citationView = null; send({type:'citationError', message:error.message}); } }
  }
  async function insertCitation(snapshot, reference, change) {
    let result;
    try { result = await joplin.commands.execute('editor.execCommand', {name:'scholar__insertCitation', args:[snapshot.text,snapshot.head,reference,change || null]}); }
    catch (_) { throw new Error('Switch to Joplin’s Markdown editor before inserting a citation.'); }
    if (!result || typeof result !== 'object') throw new Error('Switch to Joplin’s Markdown editor before inserting a citation.');
    if (!result.ok) throw new Error(result.reason === 'overlap' ? 'Place the cursor where the reference should go, outside the selected target.' : result.reason === 'readonly' ? 'This note is read-only.' : 'The note or cursor changed. Choose the reference again.');
  }
  let citationEditView = null, citationEditRevision = 0;
  async function loadCitationDetails(view, keys) {
    try {
      const config = await options();
      const items = await lookupCitationItems([...new Set(keys)], config.zoteroLibrary);
      if (citationEditView === view) send({type:'citationEditDetails', revision:view.revision, items});
    } catch (_) { if (citationEditView === view) send({type:'citationEditDetailsUnavailable', revision:view.revision}); }
  }
  let zoteroRetryTimer = null;
  function schedule(immediate = false, selectionChanged = false) {
    generation++; const scheduledVersion = generation; clearTimeout(timer); clearTimeout(countTimer); clearTimeout(zoteroRetryTimer); zoteroRetryTimer = null;
    if (selectionChanged) { selectedId = null; lastPdf = null; lastCounts = null; send({ type: 'clear' }); }
    if (webviewReady) { send({ type: 'waiting' }); send({type:'countWaiting'}); }
    countTimer = setTimeout(() => { countRequested = true; void drainCount(); }, immediate ? 0 : 500);
    const next = async () => { requested = true; void drain(); };
    if (immediate) void next(); else void options().then(o => { if (scheduledVersion === generation) timer = setTimeout(next, Math.max(500, Math.min(30000, Number(o.delay) || 1800))); });
  }
  // Joplin does not reliably send note-change events for tag association edits.
  // Poll only while the preview is in use, and rebuild only when tags change.
  const tagPoll = setInterval(async () => {
    if (pollingTags || !webviewReady) return;
    pollingTags = true;
    try {
      if (!detached?.connected && !await joplin.views.panels.visible(panel)) return;
      const note = await joplin.workspace.selectedNote();
      if (!note || keywordSource(markdownMetadata(note.body)) !== 'joplin') { tagState = null; return; }
      const signature = JSON.stringify(await noteTags(joplin.data, note.id));
      if ((await joplin.workspace.selectedNote())?.id !== note.id) return;
      const changed = tagState?.id === note.id && tagState.signature !== signature;
      tagState = {id:note.id, signature};
      if (changed) { void loadAuthors(); schedule(true); }
    } catch (_) { /* The next preview build reports any persistent tag lookup error. */ }
    finally { pollingTags = false; }
  }, 4000);
  tagPoll?.unref?.();
  async function drainCount() {
    if (counting) return;
    counting = true;
    try { while (countRequested) {
      countRequested = false;
      const scheduledVersion = generation;
      try {
        if (!webviewReady || (!detached?.connected && !await joplin.views.panels.visible(panel))) continue;
        const note = await joplin.workspace.selectedNote();
        if (scheduledVersion !== generation) continue;
        if (!note) { send({type:'countClear'}); continue; }
        // Markdown editor snapshots include unsaved text; rich-text mode falls back to Joplin's saved body.
        try { const snapshot = await citationSnapshot(); if ((await joplin.workspace.selectedNote())?.id === note.id) note.body = snapshot.text; } catch (_) {}
        const config = await options();
        const counts = await countPaper(note, joplin.data, config);
        if (scheduledVersion === generation && (await joplin.workspace.selectedNote())?.id === note.id) { lastCounts = {version:scheduledVersion, counts}; send({type:'count', counts}); }
      } catch (error) { if (scheduledVersion === generation) send({type:'countError', message:error.message}); }
    } } finally { counting = false; if (countRequested) void drainCount(); }
  }
  async function drain() {
    if (compiling) return;
    compiling = true;
    try {
      while (requested) {
        requested = false;
        const version = generation;
        if (!detached?.connected && !await joplin.views.panels.visible(panel)) continue;
        const note = await joplin.workspace.selectedNote();
        if (version !== generation) continue;
        if (!note) { selectedId = null; lastPdf = null; send({ type: 'clear', message: 'Select a note to begin.' }); continue; }
        try { const snapshot = await citationSnapshot(); if (version === generation && (await joplin.workspace.selectedNote())?.id === note.id) note.body = snapshot.text; } catch (_) {}
        if (version !== generation) continue;
        if (selectedId !== note.id) { selectedId = note.id; lastPdf = null; send({ type: 'clear' }); }
        send({type:'writingWarning', message:writingWarning(note.body)});
        send({ type: 'building', title: note.title });
        let result;
        try {
          const config = await options();
          config.authors = markdownAuthors(note.body) === null ? await authorsFor(note.id) : [];
          config.citationStyle = await styleFor(note.id);
          config.documentStyle = await documentStyleFor(note.id);
          config.documentOptions = await documentOptionsFor(note.id);
          result = await compile(note, joplin.data, config, 'pdf');
          if (version === generation) { lastPdf = { base64: result.output.toString('base64'), title: note.title }; send({ type: 'pdf', ...lastPdf }); }
        } catch (error) {
          if (version === generation) {
            send({ type: 'error', message: error.message });
            if (error.code === 'SCHOLAR_ZOTERO_UNAVAILABLE') {
              clearTimeout(zoteroRetryTimer);
              zoteroRetryTimer = setTimeout(() => { zoteroRetryTimer = null; if (version === generation) schedule(true); }, 10000);
              zoteroRetryTimer?.unref?.();
            }
          }
        } finally { await clean(result); }
      }
    } finally { compiling = false; if (requested) void drain(); }
  }
  async function doExport(format) {
    try {
      const dirs = await joplin.views.dialogs.showOpenDialog({ title: 'Choose where to save the paper', properties: ['openDirectory', 'createDirectory'] });
      if (!dirs || !dirs.length) return;
      const note = await joplin.workspace.selectedNote();
      if (!note) throw new Error('Select a note before exporting.');
      try { const snapshot = await citationSnapshot(); if ((await joplin.workspace.selectedNote())?.id === note.id) note.body = snapshot.text; } catch (_) {}
      send({ type: 'exporting', format });
      let result;
      try {
        const config = await options();
        config.authors = markdownAuthors(note.body) === null ? await authorsFor(note.id) : [];
        config.citationStyle = await styleFor(note.id);
        config.documentStyle = await documentStyleFor(note.id);
        config.documentOptions = await documentOptionsFor(note.id);
        result = await compile(note, joplin.data, config, format === 'bundle' ? 'tex' : format);
        const file = format === 'bundle' ? await exportBundle(result, dirs[0]) : await exportResult(result, dirs[0]);
        send({ type: 'exported', file });
      } finally { await clean(result); }
    } catch (error) { send({ type: 'error', message: error.message }); }
  }
  async function createExample() {
    if (creatingExample) return;
    creatingExample = true;
    send({type:'exampleCreating'});
    let resource, note;
    try {
      const folder = await joplin.workspace.selectedFolder();
      if (!folder?.id) throw new Error('Select a notebook first.');
      const installDir = await joplin.plugins.installationDir();
      const template = await fs.readFile(path.join(installDir, 'joplin-scholar-example.md'), 'utf8');
      const marker = '(example-workflow.png)';
      if (!template.includes(marker)) throw new Error('The bundled example is incomplete.');
      resource = await joplin.data.post(['resources'], null, {title:'Joplin Scholar example workflow.png'}, [{path:path.join(installDir, 'example-workflow.png')}]);
      if (!/^[a-f0-9]{32}$/i.test(resource?.id || '')) throw new Error('Could not create the example image.');
      note = await joplin.data.post(['notes'], null, {parent_id:folder.id, title:'Writing a Paper with Joplin Scholar', body:template.replace(marker, `(:/${resource.id})`)});
      if (!note?.id) throw new Error('Could not create the example note.');
      try {
        await joplin.commands.execute('openNote', note.id);
        send({type:'exampleCreated', message:'Example paper created in the selected notebook.'});
      } catch (error) {
        send({type:'exampleCreated', message:'Example paper created in the selected notebook. Open it from the note list.'});
      }
    } catch (error) {
      if (resource?.id && !note?.id) { try { await joplin.data.delete(['resources', resource.id]); } catch (_) {} }
      send({type:'exampleError', message:`Could not create the example paper. ${error.message}`});
    } finally { creatingExample = false; }
  }
  const handleMessage = async message => {
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'ready') { webviewReady = true; void sendToolbarStyle(); void loadAuthors(true); void loadStyle(); void loadDocumentStyle(); void loadDocumentOptions(); if (lastPdf) { send({ type: 'pdf', ...lastPdf }); if (lastCounts?.version === generation) send({type:'count',counts:lastCounts.counts}); else { countRequested = true; void drainCount(); } } else schedule(true); }
    if (message.type === 'commentSnapshot') {
      commentView = null;
      try {
        const note = await joplin.workspace.selectedNote();
        if (!note) throw new Error('Select a note first.');
        let snapshot;
        try { snapshot = await joplin.commands.execute('editor.execCommand', {name:'scholar__commentSnapshot'}); }
        catch (_) { throw new Error('Switch to the Markdown editor, select text, and try again.'); }
        if (!snapshot?.ok) throw new Error(snapshot?.reason === 'readonly' ? 'This note is read-only.' : 'Switch to the Markdown editor, select text, and try again.');
        if (typeof snapshot.text !== 'string' || !Number.isInteger(snapshot.from) || !Number.isInteger(snapshot.to) || snapshot.from >= snapshot.to) throw new Error('Select some text in the Markdown editor, then open Add comment.');
        const selected = snapshot.text.slice(snapshot.from,snapshot.to);
        if (/\r|\n|[\\`$*_[\]{}<>~^@]/.test(selected)) throw new Error('Select plain text within one line, without Markdown formatting, and try again.');
        if ((await joplin.workspace.selectedNote())?.id !== note.id) throw new Error('The selected note changed. Try again.');
        commentView = {noteId:note.id,...snapshot};
        send({type:'commentSelection', selected:selected.slice(0,180)});
      } catch (error) { send({type:'commentError',message:error.message}); }
    }
    if (message.type === 'insertComment') {
      try {
        const view = commentView, note = await joplin.workspace.selectedNote();
        if (!view || !note || note.id !== view.noteId) throw new Error('The note or selection changed. Select the text and open Add comment again.');
        const text = String(message.text || '').trim();
        if (!text) throw new Error('Enter a comment first.');
        if (text.length > 4000) throw new Error('Keep the comment under 4,000 characters.');
        if (text.includes('--')) throw new Error('A Markdown comment cannot contain two consecutive hyphens.');
        let result;
        try { result = await joplin.commands.execute('editor.execCommand',{name:'scholar__insertComment',args:[view.text,view.from,view.to,text]}); }
        catch (_) { throw new Error('Switch to the Markdown editor, select text, and try again.'); }
        if (!result?.ok) throw new Error(result?.reason === 'complex' ? 'Select plain text within one line, without Markdown formatting.' : result?.reason === 'context' ? 'Select prose outside YAML, code, math, or an existing comment.' : result?.reason === 'readonly' ? 'This note is read-only.' : 'The note or selection changed. Select the text and open Add comment again.');
        commentView = null;
        let warning = '';
        try {
          const opts = await documentOptionsFor(note.id);
          if (!opts.showComments) { await joplin.data.userDataSet(1,note.id,DOCUMENT_OPTIONS_KEY,{...opts,showComments:true}); await loadDocumentOptions(); }
        } catch (_) { warning = ' Enable Show comments in PDF margins in Document options.'; }
        send({type:'commentInserted',message:`Comment added.${warning}`}); schedule(true);
      } catch (error) { send({type:'commentError',message:error.message,canRetry:!!commentView}); }
    }
    if (message.type === 'createExample') await createExample();
    if (message.type === 'detach' && !openingDetached) {
      openingDetached = true;
      try {
        if (!detached) detached = createDetachedPreview({ html:panelHtml, directory:await joplin.plugins.installationDir(), onMessage:handleMessage, onConnect:async () => { await joplin.views.panels.show(panel, false); }, onDisconnect:async wasConnected => { detached = null; if (wasConnected) { await joplin.views.panels.show(panel, true); schedule(true); } } });
        await detached.open();
      } catch (error) { detached = null; send({type:'openPdfError', message:`Could not open a separate window. ${error.message}`}); }
      finally { openingDetached = false; }
    }
    if (message.type === 'setDocumentStyle') {
      try {
        const note = await joplin.workspace.selectedNote();
        if (!note || note.id !== message.noteId) throw new Error('The selected note changed.');
        const value = documentStyleId(message.value);
        if (!value) throw new Error('Choose a valid document style.');
        await joplin.data.userDataSet(1, note.id, DOCUMENT_STYLE_KEY, value);
        await loadDocumentStyle();
        await loadDocumentOptions();
        if ((await joplin.workspace.selectedNote())?.id === note.id) schedule(true);
      } catch (error) { await loadDocumentStyle(); send({type:'documentStyleError', message:error.message}); }
    }
    if (message.type === 'setStyle') {
      try {
        const note = await joplin.workspace.selectedNote();
        if (!note || note.id !== message.noteId) throw new Error('The selected note changed.');
        if (markdownMetadata(note.body)?.csl) throw new Error('This note defines its style in YAML; edit the csl field.');
        const value = message.value === 'default' ? 'default' : styleId(message.value);
        if (!value) throw new Error('Choose a valid citation style.');
        await joplin.data.userDataSet(1, note.id, STYLE_KEY, value);
        await loadStyle(); schedule(true);
      } catch (error) { await loadStyle(); send({type:'styleError', message:error.message}); }
    }
    if (message.type === 'setDocumentOptions') {
      try {
        const note = await joplin.workspace.selectedNote();
        if (!note || note.id !== message.noteId) throw new Error('The selected note changed.');
        if (!message.value || typeof message.value !== 'object' || Array.isArray(message.value)) throw new Error('Invalid document options.');
        const previous = await documentOptionsFor(note.id);
        const value = normalizeDocumentOptions({...message.value, showWordCount:Object.hasOwn(message.value || {}, 'showWordCount') ? message.value.showWordCount : previous.showWordCount, showComments:Object.hasOwn(message.value || {}, 'showComments') ? message.value.showComments : previous.showComments});
        await joplin.data.userDataSet(1, note.id, DOCUMENT_OPTIONS_KEY, value);
        await loadDocumentOptions();
        if ((await joplin.workspace.selectedNote())?.id === note.id) schedule(true);
      } catch (error) { await loadDocumentOptions(); send({type:'documentOptionsError', message:error.message}); }
    }
    if (message.type === 'refresh') schedule(true);
    if (message.type === 'openPdf') {
      try {
        const note = await joplin.workspace.selectedNote();
        if (!lastPdf || !note || selectedId !== note.id) throw new Error('Select a note and wait for its PDF preview first.');
        await openPdfSnapshot(Buffer.from(lastPdf.base64, 'base64'));
        send({type:'pdfOpened'});
      } catch (error) { send({type:'openPdfError', message:`Could not open the PDF. ${error.message}`}); }
    }
    if (message.type === 'export' && ['pdf', 'tex', 'bundle'].includes(message.format)) await doExport(message.format);
    if (message.type === 'insertProjectNote') {
      try {
        const note=await joplin.workspace.selectedNote(), match=String(message.value || '').trim().match(/(?:^|:\/|[?&]id=)([a-f0-9]{32})(?:$|[&#)\s])/i);
        if (!note) throw new Error('Select a paper note first.');
        if (!match) throw new Error('Paste a Joplin note link or 32-character note ID.');
        const id=match[1].toLowerCase();
        if (id===note.id) throw new Error('A paper cannot include itself.');
        const child=await joplin.data.get(['notes',id],{fields:['id','title']});
        if (!child?.id) throw new Error('That note could not be found.');
        const snapshot=await citationSnapshot();
        if ((await joplin.workspace.selectedNote())?.id!==note.id) throw new Error('The selected note changed.');
        await insertCitation(snapshot, `\n\n{{include-note:${id}}}\n\n`);
        send({type:'projectInserted',message:`Added ${child.title || 'note'} to the paper.`}); schedule();
      } catch(error) { send({type:'projectError',message:error.message}); }
    }
    if (message.type === 'insertPageBreak' || message.type === 'landscapeTable') {
      try {
        const note=await joplin.workspace.selectedNote();
        if (!note) throw new Error('Select a note first.');
        const snapshot=await citationSnapshot();
        if ((await joplin.workspace.selectedNote())?.id !== note.id) throw new Error('The selected note changed. Try again.');
        if (message.type === 'insertPageBreak') await insertCitation(snapshot, '\n\n[pagebreak]\n\n');
        else {
          const change=landscapeEdit(snapshot.text,snapshot.head);
          const result=await joplin.commands.execute('editor.execCommand',{name:'scholar__applyLayout',args:[snapshot.text,snapshot.head,change]});
          if (!result?.ok) throw new Error(result?.reason === 'readonly' ? 'This note is read-only.' : 'The note or cursor changed. Try again.');
        }
        send({type:'layoutStatus',message:message.type === 'insertPageBreak' ? 'Page break added.' : 'Table marked for a landscape page.'});
        schedule(true);
      } catch (error) { send({type:'layoutStatus',message:error.message}); }
    }
    if (message.type === 'reloadMetadata') { await loadAuthors(true); }
    if (message.type === 'loadCitationTargets') { await loadCitationTargets(); }
    if (message.type === 'insertCrossReference') {
      try {
        const view = citationView;
        const note = await joplin.workspace.selectedNote();
        if (!view || !note || note.id !== view.noteId || message.noteId !== view.noteId || message.revision !== view.revision) throw new Error('The selected note changed. Open Cite and choose the reference again.');
        const target = view.targets[message.index];
        if (!target || target.index !== message.index || target.kind !== message.kind) throw new Error('The reference list changed. Choose the target again.');
        if (target.unnumbered) throw new Error('This heading is marked unnumbered and cannot be referenced by number.');
        const snapshot = await citationSnapshot();
        if (snapshot.text !== view.text) throw new Error('The note changed. Open Cite and choose the target again.');
        let enableSections = false, docOptions;
        if (target.kind === 'sec') {
          const metadata = markdownMetadata(snapshot.text), styleId = await documentStyleFor(note.id);
          docOptions = await documentOptionsFor(note.id);
          const defaults = layoutDefaults(styleId, metadata), depth = Number(metadata?.secnumdepth ?? defaults.secnumdepth ?? 5);
          const style = documentStyles[styleId], chapter = style.chapterStyle && (!metadata?.documentclass || metadata.documentclass === style.metadata.documentclass);
          if (target.level > depth + (chapter ? 1 : 0)) throw new Error('This heading is deeper than the document’s section numbering depth.');
          if (metadata?.numbersections === false) throw new Error('Section numbering is turned off in the note’s YAML. Change numbersections to true before inserting a section reference.');
          enableSections = metadata?.numbersections == null && !(docOptions.sections === 'on' || (docOptions.sections === 'default' && defaults.numbersections));
        }
        if ((await joplin.workspace.selectedNote())?.id !== note.id) throw new Error('The selected note changed. Choose the reference again.');
        const word = {sec:'Section',fig:'Figure',tab:'Table'}[target.kind];
        await insertCitation(snapshot, `${word} \\@ref(${target.refId})`, target.change);
        let warning = '';
        if (enableSections) {
          try { await joplin.data.userDataSet(1, note.id, DOCUMENT_OPTIONS_KEY, {...docOptions,sections:'on'}); await loadDocumentOptions(); }
          catch (_) { warning = ' Enable section numbering in Document options.'; }
        }
        const hint = target.addedCaption ? ' A blank table caption was added; edit it to describe the table.' : target.addedFigureCaption ? ' A figure caption was added; edit it to describe the image.' : enableSections && !warning ? ' Section numbering was enabled.' : '';
        citationView = null; await loadCitationTargets();
        send({type:'citationInserted', message:`${word} reference inserted.${hint}${warning}`}); schedule();
      } catch (error) { await loadCitationTargets(); send({type:'citationError', message:error.message}); }
    }
    if (message.type === 'saveMetadata') {
      try {
        const note = await joplin.workspace.selectedNote();
        if (!note || note.id !== message.noteId) throw new Error('The selected note changed. Select it again before saving.');
        const legacy = await authorsFor(note.id);
        const current = await joplin.workspace.selectedNote();
        if (!current || current.id !== note.id) throw new Error('The selected note changed. Select it again before saving.');
        const body = updateMetadata(current.body, message, legacy);
        const updated = inspectMetadata(body, [], current.title);
        const latest = await joplin.workspace.selectedNote();
        if (!latest || latest.id !== note.id || latest.body !== current.body) throw new Error('The note changed during saving. Your draft is still in the panel; try again.');
        let applied;
        try {
          applied = await joplin.commands.execute('editor.execCommand', {name:'scholar__replaceMetadata', args:[current.body, splitFrontMatter(current.body).head, splitFrontMatter(body).head]});
        } catch (_) { throw new Error('Open the note in Joplin’s Markdown editor before saving document metadata.'); }
        if (!applied || typeof applied !== 'object') throw new Error('Open the note in Joplin’s Markdown editor before saving document metadata.');
        if (!applied.ok) throw new Error(applied.reason === 'readonly' ? 'This note is read-only.' : 'The note has unsaved changes. Wait for Joplin to save, then try again; your metadata draft is still in the panel.');
        let warning = '';
        try { await joplin.data.userDataSet(1, note.id, MIGRATED_KEY, true); }
        catch (_) { warning = 'Metadata was saved, but older author data could not be marked as migrated. Keep an author field in YAML to prevent older authors from reappearing.'; }
        send({type:'metadataSaved', noteId:note.id, revision:message.revision});
        authorView = {noteId:note.id, signature:JSON.stringify([note.id, updated])};
        send({type:'metadata', noteId:note.id, metadata:updated});
        if (warning) send({type:'metadataNotice', noteId:note.id, message:warning});
        if ((await joplin.workspace.selectedNote())?.id === note.id) schedule();
      } catch (error) { send({type:'metadataSaveError', noteId:message.noteId, message:error.message}); }
    }
    if (message.type === 'editCitation') {
      try {
        const note = await joplin.workspace.selectedNote();
        if (!note) throw new Error('Select a note first.');
        const snapshot = await citationSnapshot();
        const citation = findCitation(snapshot.text, snapshot.head);
        if ((await joplin.workspace.selectedNote())?.id !== note.id) throw new Error('The selected note changed. Try again.');
        const view = {noteId:note.id, snapshot, citation, revision:++citationEditRevision, originalItems:[...citation.items], keys:new Set(citation.items.map(item=>item.key))};
        citationEditView = view;
        send({type:'citationEditOpened', revision:view.revision, items:citation.items});
        void loadCitationDetails(view, citation.items.map(item=>item.key));
      } catch (error) { send({type:'citationError', message:error.message}); }
    }
    if (message.type === 'cancelCitationEdit') { if (citationEditView?.revision === message.revision) citationEditView = null; }
    if (message.type === 'saveCitationEdit') {
      try {
        const view = citationEditView;
        if (!view || view.revision !== message.revision || (await joplin.workspace.selectedNote())?.id !== view.noteId) throw new Error('The selected note or citation changed. Open the citation again.');
        if (!Array.isArray(message.items) || message.items.some(item => !view.keys.has(item?.key))) throw new Error('Choose new sources through Zotero before saving.');
        const insert = serializeCitation(message.items, view.originalItems, view.citation.escaped);
        const change = {from:view.citation.from, to:view.citation.to, insert};
        const result = await joplin.commands.execute('editor.execCommand', {name:'scholar__applyLayout',args:[view.snapshot.text,view.snapshot.head,change]});
        if (!result?.ok) throw new Error(result?.reason === 'readonly' ? 'This note is read-only.' : 'The note or cursor changed. Your draft is still here; reopen the citation before saving.');
        citationEditView = null; send({type:'citationEditSaved',revision:view.revision}); schedule();
      } catch (error) { send({type:'citationEditError',revision:message.revision,message:error.message}); }
    }
    if (message.type === 'addCitationSources' && !choosingCitation) {
      const view = citationEditView;
      if (view && view.revision === message.revision) {
        choosingCitation = true; send({type:'citationEditPicking',revision:view.revision});
        try {
          const picked = await chooseCitation();
          if (!picked) { if (citationEditView === view) send({type:'citationEditPickCancelled',revision:view.revision}); }
          else {
            const added = parseBracketed(picked).items;
            if (citationEditView !== view || (await joplin.workspace.selectedNote())?.id !== view.noteId) throw new Error('The selected note or citation changed.');
            for (const item of added) { view.keys.add(item.key); view.originalItems.push(item); }
            send({type:'citationEditSourcesAdded',revision:view.revision,items:added});
            void loadCitationDetails(view, added.map(item=>item.key));
          }
        } catch (error) { if (citationEditView === view) send({type:'citationEditError',revision:view.revision,message:error.message}); }
        finally { choosingCitation = false; }
      }
    }
    if (message.type === 'openCitationInZotero') {
      try {
        const view = citationEditView;
        if (!view || view.revision !== message.revision || !view.keys.has(message.key) || (await joplin.workspace.selectedNote())?.id !== view.noteId) throw new Error('The citation changed. Open it again.');
        const config = await options();
        const items = await lookupCitationItems([message.key],config.zoteroLibrary);
        const uri = items[message.key]?.selectUrl;
        if (!uri) throw new Error('This source could not be found in the configured Zotero library.');
        if (citationEditView !== view || (await joplin.workspace.selectedNote())?.id !== view.noteId) throw new Error('The selected note changed.');
        await openWithDefault(uri);
      } catch (error) { send({type:'citationEditError',revision:message.revision,message:error.message}); }
    }
    if (message.type === 'pickCitation' && !choosingCitation) {
      choosingCitation = true;
      send({type:'citationPicking'});
      let citation = null;
      try {
        const note = await joplin.workspace.selectedNote();
        if (!note) throw new Error('Select a note before adding a citation.');
        let snapshot = null, editorError = '';
        try { snapshot = await citationSnapshot(); } catch (error) { editorError = error.message; }
        citation = await chooseCitation();
        if (!citation) send({type:'citationCancelled'});
        else {
          if (!snapshot) throw new Error(editorError);
          if ((await joplin.workspace.selectedNote())?.id !== note.id) throw new Error('The selected note changed.');
          await insertCitation(snapshot, citation);
          send({type:'citationInserted', message:'Zotero citation inserted.'}); schedule();
        }
      } catch (error) { send({type:'citationError', message:error.message, citation}); }
      finally { choosingCitation = false; }
    }
    if (message.type === 'copyCitationResult') {
      try { if (typeof message.citation !== 'string' || !/^\[[^\r\n]*@[^\r\n]*\]$/.test(message.citation)) throw new Error('No citation to copy.'); await joplin.clipboard.writeText(message.citation); send({type:'citationCopied'}); }
      catch (error) { send({type:'citationError', message:error.message}); }
    }
    if (message.type === 'copyFootnote') {
      try {
        const text = String(message.text || '').replace(/\s+/g, ' ').trim();
        if (!text) throw new Error('Enter the footnote text first.');
        if (/[{}]/.test(text)) throw new Error('Footnote text cannot contain { or }.');
        if (text.length > 4000) throw new Error('Keep the footnote under 4,000 characters.');
        await joplin.clipboard.writeText(`{{fn: ${text}}}`);
        send({type:'footnoteCopied'});
      } catch (error) { send({type:'footnoteError', message:error.message}); }
    }
  };
  await joplin.views.panels.onMessage(panel, handleMessage);
  await joplin.views.panels.addScript(panel, './panel.css');
  await joplin.views.panels.addScript(panel, './worker.js');
  await joplin.views.panels.addScript(panel, './panel.js');
  await joplin.window.loadChromeCssFile(path.join(await joplin.plugins.installationDir(), 'toolbar.css'));
  await joplin.commands.register({ name: 'toggleJoplinScholar', label: 'Toggle Joplin Scholar', iconName: 'fas fa-graduation-cap scholar-toolbar-icon', execute: async () => { const visible = await joplin.views.panels.visible(panel); await joplin.views.panels.show(panel, !visible); if (!visible) schedule(true); } });
  await joplin.views.toolbarButtons.create('toggleJoplinScholarToolbar', 'toggleJoplinScholar', 'noteToolbar');
  await joplin.views.menuItems.create('toggleJoplinScholarMenu', 'toggleJoplinScholar', 'view');
  await joplin.workspace.onNoteChange(() => { void loadAuthors(); void loadStyle(); void loadDocumentStyle(); void loadDocumentOptions(); send({type:'citationTargetsDirty'}); schedule(); });
  await joplin.workspace.onNoteSelectionChange(() => { authorView = null; commentView = null; citationEditView = null; send({type:'metadataLoading'}); send({type:'paperChanged'}); void loadAuthors(); void loadStyle(); void loadDocumentStyle(); void loadDocumentOptions(); schedule(true, true); });
  await joplin.settings.onChange(() => { void sendToolbarStyle(); void loadDocumentStyle(); void loadDocumentOptions(); schedule(true); });
}});
