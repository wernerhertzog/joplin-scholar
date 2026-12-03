'use strict';

function keywordSource(metadata) {
  if (Object.hasOwn(metadata || {}, 'keywords')) return 'keywords';
  if (Object.hasOwn(metadata || {}, 'tags')) return 'tags';
  return 'joplin';
}

function normalizeTags(value) {
  if (value == null) return [];
  const values = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(values) || values.some(item => typeof item !== 'string')) throw new Error('YAML tags must be text or a list of text.');
  return values.map(item => item.trim()).filter(Boolean);
}

async function noteTags(data, noteId) {
  if (!data) return [];
  const tags = [];
  let page = 1;
  do {
    let result;
    try {
      // Joplin's sandbox proxy records each property access. Inspect and invoke
      // the same method reference, or a second `.get` becomes `data.get.get`.
      const get = data.get;
      if (typeof get !== 'function') return [];
      result = await Reflect.apply(get, data, [['notes', noteId, 'tags'], {fields:['title'], limit:100, page, order_by:'title', order_dir:'ASC'}]);
    }
    catch (error) { throw new Error(`Could not load this note's Joplin tags: ${error.message}`); }
    if (!Array.isArray(result?.items)) throw new Error("Could not load this note's Joplin tags: unexpected response.");
    tags.push(...result.items.map(item => item.title).filter(title => typeof title === 'string' && title.trim()).map(title => title.trim()));
    if (!result.has_more) break;
    page++;
  } while (true);
  return tags;
}

async function fallbackKeywords(metadata, data, noteId) {
  const source = keywordSource(metadata);
  return {source, values:source === 'keywords' ? [] : source === 'tags' ? normalizeTags(metadata.tags) : await noteTags(data, noteId)};
}

module.exports = {keywordSource, noteTags, fallbackKeywords};
