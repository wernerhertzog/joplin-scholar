'use strict';

// Replace only the front matter in the live editor, atomically checking the
// entire document first. Joplin's selectedNote API can lag behind unsaved text.
function replacement(text, expected, oldHead, newHead) {
  if (typeof text !== 'string' || text !== expected || !text.startsWith(oldHead)) return {ok:false, reason:'changed'};
  return {ok:true, from:0, to:oldHead.length, insert:newHead};
}

function citationChanges(text, expected, head, expectedHead, reference, targetChange) {
  if (text !== expected || head !== expectedHead) return {ok:false, reason:'changed'};
  if (!Number.isInteger(head) || head < 0 || head > text.length || typeof reference !== 'string' || !reference) return {ok:false, reason:'invalid'};
  const changes = [{from:head, to:head, insert:reference}];
  let cursor = head + reference.length;
  if (targetChange) {
    const {from, to, insert} = targetChange;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > text.length || typeof insert !== 'string') return {ok:false, reason:'invalid'};
    if (head >= from && head <= to) return {ok:false, reason:'overlap'};
    changes.push({from,to,insert});
    if (to < head) cursor += insert.length - (to-from);
  }
  return {ok:true, changes:changes.sort((a,b)=>a.from-b.from), cursor};
}

function commentChange(text, from, to, comment) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= to || to > text.length) return {ok:false, reason:'selection'};
  const selected = text.slice(from, to);
  if (/\r|\n|[\\`$*_[\]{}<>~^@]|<!--/.test(selected)) return {ok:false, reason:'complex'};
  if (!selected.trim()) return {ok:false, reason:'selection'};
  const frontMatter = /^\uFEFF?---[ \t]*\r?\n(?:[^\n]*\n)*?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  if (frontMatter && from < frontMatter[0].length) return {ok:false,reason:'context'};
  const lineStart = text.lastIndexOf('\n',from - 1) + 1;
  const prior = text.slice(0,lineStart), current = text.slice(lineStart,text.indexOf('\n',lineStart) < 0 ? text.length : text.indexOf('\n',lineStart));
  let fence = null;
  for (const line of prior.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!marker) continue;
    if (!fence && marker[1][0] === '`' && marker[2].includes(marker[1])) continue;
    if (!fence) fence = {char:marker[1][0],length:marker[1].length};
    else if (marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
  }
  if (fence || /^(?: {4}|\t| {0,3}(?:`{3,}|~{3,}))/.test(current)) return {ok:false,reason:'context'};
  const before = text.slice(lineStart,from), wholeBefore = text.slice(0,from);
  if (wholeBefore.lastIndexOf('<!--') > wholeBefore.lastIndexOf('-->')) return {ok:false,reason:'context'};
  if (wholeBefore.lastIndexOf('<!-- scholar:highlight -->') > wholeBefore.lastIndexOf('<!-- scholar:end-highlight -->')) return {ok:false,reason:'context'};
  if (before.lastIndexOf('[') > before.lastIndexOf(']') || before.lastIndexOf('\\(') > before.lastIndexOf('\\)')) return {ok:false,reason:'context'};
  let tick = null, math = false;
  for (const m of before.matchAll(/\\.|`+|\$/g)) {
    if (m[0][0] === '\\') continue;
    if (m[0][0] === '`') { if (!tick) tick = m[0]; else if (tick === m[0]) tick = null; }
    else if (!tick) math = !math;
  }
  if (tick || math) return {ok:false,reason:'context'};
  if (typeof comment !== 'string' || !comment.trim() || /--/.test(comment)) return {ok:false, reason:'comment'};
  const insert = `<!-- scholar:highlight -->${selected}<!-- scholar:end-highlight --><!-- ${comment.trim().replace(/[\r\n]+/g, ' ')} -->`;
  return {ok:true, from, to, insert, cursor:from + insert.length};
}

module.exports = {
  default: () => ({
    plugin: codeMirror => {
      if (codeMirror.cm6) {
        codeMirror.registerCommand('scholar__applyLayout', (expected, expectedHead, change) => {
          const view=codeMirror.editor;
          if (!view || view.editable === false) return {ok:false,reason:'readonly'};
          if (view.state.doc.toString() !== expected || view.state.selection.main.head !== expectedHead) return {ok:false,reason:'changed'};
          if (!change || !Number.isInteger(change.from) || !Number.isInteger(change.to) || change.from < 0 || change.to < change.from || change.to > expected.length || typeof change.insert !== 'string') return {ok:false,reason:'invalid'};
          view.dispatch({changes:change,selection:{anchor:change.from + change.insert.length}}); view.focus(); return {ok:true};
        });
        codeMirror.registerCommand('scholar__commentSnapshot', () => {
          const view = codeMirror.editor;
          if (!view || view.editable === false) return {ok:false, reason:'readonly'};
          const selection = view.state.selection.main;
          return {ok:true,text:view.state.doc.toString(),from:selection.from,to:selection.to};
        });
        codeMirror.registerCommand('scholar__insertComment', (expected, from, to, comment) => {
          const view = codeMirror.editor;
          if (!view || view.editable === false) return {ok:false, reason:'readonly'};
          const selection = view.state.selection.main;
          if (view.state.doc.toString() !== expected || selection.from !== from || selection.to !== to) return {ok:false,reason:'changed'};
          const change = commentChange(expected,from,to,comment);
          if (!change.ok) return change;
          view.dispatch({changes:{from:change.from,to:change.to,insert:change.insert},selection:{anchor:change.cursor}});
          view.focus();
          return {ok:true};
        });
        codeMirror.registerCommand('scholar__citationSnapshot', () => {
          const view = codeMirror.editor;
          if (!view || view.editable === false) return {ok:false, reason:'readonly'};
          return {ok:true, text:view.state.doc.toString(), head:view.state.selection.main.head};
        });
        codeMirror.registerCommand('scholar__insertCitation', (expected, expectedHead, reference, targetChange) => {
          const view = codeMirror.editor;
          if (!view || view.editable === false) return {ok:false, reason:'readonly'};
          const result = citationChanges(view.state.doc.toString(), expected, view.state.selection.main.head, expectedHead, reference, targetChange);
          if (!result.ok) return result;
          view.dispatch({changes:result.changes, selection:{anchor:result.cursor}});
          view.focus();
          return {ok:true};
        });
        codeMirror.registerCommand('scholar__replaceMetadata', (expected, oldHead, newHead) => {
          const view = codeMirror.editor;
          if (!view || view.editable === false) return {ok:false, reason:'readonly'};
          const change = replacement(view.state.doc.toString(), expected, oldHead, newHead);
          if (!change.ok) return change;
          view.dispatch({changes:{from:change.from, to:change.to, insert:change.insert}});
          return {ok:true};
        });
      } else {
        codeMirror.defineExtension('scholar__applyLayout', function(expected, expectedHead, change) {
          if (this.getOption('readOnly')) return {ok:false,reason:'readonly'};
          if (this.getValue() !== expected || this.indexFromPos(this.getCursor('head')) !== expectedHead) return {ok:false,reason:'changed'};
          if (!change || !Number.isInteger(change.from) || !Number.isInteger(change.to) || change.from < 0 || change.to < change.from || change.to > expected.length || typeof change.insert !== 'string') return {ok:false,reason:'invalid'};
          this.replaceRange(change.insert,this.posFromIndex(change.from),this.posFromIndex(change.to),'+scholarLayout');
          this.setCursor(this.posFromIndex(change.from + change.insert.length)); this.focus(); return {ok:true};
        });
        codeMirror.defineExtension('scholar__commentSnapshot', function() {
          if (this.getOption('readOnly')) return {ok:false, reason:'readonly'};
          return {ok:true,text:this.getValue(),from:this.indexFromPos(this.getCursor('from')),to:this.indexFromPos(this.getCursor('to'))};
        });
        codeMirror.defineExtension('scholar__insertComment', function(expected, from, to, comment) {
          if (this.getOption('readOnly')) return {ok:false, reason:'readonly'};
          if (this.getValue() !== expected || this.indexFromPos(this.getCursor('from')) !== from || this.indexFromPos(this.getCursor('to')) !== to) return {ok:false,reason:'changed'};
          const change = commentChange(expected,from,to,comment);
          if (!change.ok) return change;
          this.replaceRange(change.insert,this.posFromIndex(from),this.posFromIndex(to),'+scholarComment');
          this.setCursor(this.posFromIndex(change.cursor)); this.focus();
          return {ok:true};
        });
        codeMirror.defineExtension('scholar__citationSnapshot', function() {
          if (this.getOption('readOnly')) return {ok:false, reason:'readonly'};
          return {ok:true, text:this.getValue(), head:this.indexFromPos(this.getCursor('head'))};
        });
        codeMirror.defineExtension('scholar__insertCitation', function(expected, expectedHead, reference, targetChange) {
          if (this.getOption('readOnly')) return {ok:false, reason:'readonly'};
          const result = citationChanges(this.getValue(), expected, this.indexFromPos(this.getCursor('head')), expectedHead, reference, targetChange);
          if (!result.ok) return result;
          this.operation(() => {
            for (const edit of [...result.changes].reverse()) this.replaceRange(edit.insert, this.posFromIndex(edit.from), this.posFromIndex(edit.to), '+scholarCitation');
            this.setCursor(this.posFromIndex(result.cursor));
          });
          this.focus();
          return {ok:true};
        });
        codeMirror.defineExtension('scholar__replaceMetadata', function(expected, oldHead, newHead) {
          if (this.getOption('readOnly')) return {ok:false, reason:'readonly'};
          const change = replacement(this.getValue(), expected, oldHead, newHead);
          if (!change.ok) return change;
          this.replaceRange(change.insert, {line:0, ch:0}, this.posFromIndex(change.to), '+scholarMetadata');
          return {ok:true};
        });
      }
    },
  }),
};
