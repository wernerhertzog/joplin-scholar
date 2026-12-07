'use strict';
const {splitFrontMatter}=require('./metadata-editor');
const {restoreRichTextCitations}=require('./rich-text-citations');
function writingWarning(body) {
  let text=String(body || '');
  try { text=splitFrontMatter(text).tail; } catch (_) { return ''; }
  if (restoreRichTextCitations(text) !== text) return 'Citations escaped by Joplin’s rich-text editor are interpreted for the preview and exports. Use inline code to display one literally.';
  return '';
}
module.exports={writingWarning};
