'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {findCitation, parseBracketed, serializeCitation} = require('../src/citation-edit');

test('edits individual and grouped citations while preserving unchanged items and escaped brackets', () => {
  const text = 'Before \\[see @smith2020, pp. 12–14, emphasis added; -@doe2021, ch. 2\\] after.';
  const found = findCitation(text, text.indexOf('smith2020') + 3);
  assert.equal(found.escaped,true);
  assert.deepEqual(found.items.map(({key,prefix,locator,suffix,suppress})=>({key,prefix,locator,suffix,suppress})),[
    {key:'smith2020',prefix:'see',locator:'pp. 12–14',suffix:'emphasis added',suppress:false},
    {key:'doe2021',prefix:'',locator:'ch. 2',suffix:'',suppress:true},
  ]);
  assert.equal(serializeCitation(found.items,found.items,true),found.original);
  const edited=found.items.map(x=>({...x})); edited[0].locator='p. 42'; edited[0].prefix='compare';
  assert.equal(serializeCitation(edited.reverse(),found.items,true),'\\[-@doe2021, ch. 2; compare @smith2020, p. 42, emphasis added\\]');
  assert.equal(text.slice(found.from,found.to),found.original);
});

test('rejects code, metadata, links, missing citations and complicated syntax',()=>{
  for (const text of ['---\ntitle: "[@x]"\n---\nBody','`[@x]`','```\n[@x]\n```','    [@x]','<!-- [@x] -->','$[@x]$','$$\n[@x]\n$$','\\([@x]\\)','text <span title="[@x]">ok</span>','![see @x](a.png)','[see @x](https://example.org)','no citation here']) {
    const pos = text.includes('@x') ? text.indexOf('@x')+1 : 3;
    assert.throws(()=>findCitation(text,pos),undefined,text);
  }
  assert.throws(()=>parseBracketed('[@x, {pp. iv, vi}]'),/complex|unsupported/);
  assert.throws(()=>parseBracketed('[person@example.org]'),/unsupported/);
  assert.throws(()=>serializeCitation([]),/at least one/);
  assert.throws(()=>serializeCitation([{key:'x',prefix:'a; @y',locator:'',suffix:'',suppress:false}]),/cannot contain/);
});
