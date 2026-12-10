'use strict';
const http = require('http');

// Cite As You Write runs on the user's computer; never send library data online.
const DEFAULT_BASE = 'http://127.0.0.1:23119/better-bibtex/cayw';
const DEFAULT_RPC = 'http://127.0.0.1:23119/better-bibtex/json-rpc';
function lookupCitationItems(keys, libraryId = '', endpoint = DEFAULT_RPC) {
  if (!Array.isArray(keys) || !keys.length) return Promise.resolve({});
  if (libraryId && !/^\d+$/.test(libraryId)) return Promise.reject(new Error('The Zotero library ID must be a number.'));
  const params = [keys, false];
  if (libraryId) params.push(Number(libraryId));
  const body = JSON.stringify({jsonrpc:'2.0', id:1, method:'item.pandoc_filter', params});
  return new Promise((resolve, reject) => {
    const request = http.request(endpoint, {method:'POST', headers:{'Content-Type':'application/json','Accept':'application/json','Content-Length':Buffer.byteLength(body)}}, response => {
      let text = ''; response.setEncoding('utf8');
      response.on('data', chunk => { text += chunk; if (text.length > 2 * 1024 * 1024) response.destroy(new Error('Zotero returned too much data.')); });
      response.on('error', reject);
      response.on('end', () => {
        try {
          const data = JSON.parse(text);
          if (response.statusCode !== 200 || data.error || data.id !== 1 || !data.result?.items) throw new Error('Could not look up the cited items in Zotero.');
          const found = {};
          for (const key of keys) {
            const item = data.result.items[key];
            if (!item) continue;
            const uri = /^https?:\/\/(?:www\.)?zotero\.org\/(users|groups)\/(\d+)\/items\/([A-Z0-9]{8})$/i.exec(item.uri || '');
            found[key] = {title:typeof item.title === 'string' ? item.title : '', selectUrl:uri ? `zotero://select/${uri[1] === 'users' ? 'library' : 'groups/'+uri[2]}/items/${uri[3]}` : ''};
          }
          resolve(found);
        } catch (error) { reject(error); }
      });
    });
    request.setTimeout(5000, () => request.destroy(new Error('Zotero lookup timed out.')));
    request.on('error', reject); request.end(body);
  });
}
function exportBibliography(keys, libraryId = '', endpoint = DEFAULT_RPC) {
  if (!Array.isArray(keys) || !keys.length) return Promise.resolve('');
  if (libraryId && !/^\d+$/.test(libraryId)) return Promise.reject(new Error('The Zotero library ID must be a number.'));
  const params = [keys, 'Better BibLaTeX'];
  if (libraryId) params.push(Number(libraryId));
  const body = JSON.stringify({jsonrpc:'2.0', id:1, method:'item.export', params});
  return new Promise((resolve, reject) => {
    const request = http.request(endpoint, {method:'POST', headers:{'Content-Type':'application/json', 'Accept':'application/json', 'Content-Length':Buffer.byteLength(body)}}, response => {
      let text = '', tooLarge = false;
      response.setEncoding('utf8');
      response.on('data', chunk => { text += chunk; if (text.length > 20 * 1024 * 1024 && !tooLarge) { tooLarge = true; response.destroy(new Error('Zotero returned an unexpectedly large bibliography.')); } });
      response.on('error', reject);
      response.on('end', () => {
        if (response.statusCode !== 200) {
          const error = new Error(`Zotero bibliography lookup returned HTTP ${response.statusCode}. Check that Better BibTeX is installed and enabled.`);
          if (response.statusCode === 404 || response.statusCode >= 500) error.code = 'SCHOLAR_ZOTERO_UNAVAILABLE';
          return reject(error);
        }
        try {
          const result = JSON.parse(text);
          if (result.error) return reject(new Error(`Zotero could not find the cited sources: ${result.error.message || 'unknown error'}`));
          if (result.id !== 1 || typeof result.result !== 'string' || !result.result.trim()) return reject(new Error('Zotero returned an invalid or empty bibliography.'));
          resolve(result.result);
        } catch { reject(new Error('Zotero returned an invalid bibliography response.')); }
      });
    });
    request.setTimeout(30000, () => { const error = new Error('Zotero bibliography lookup timed out.'); error.code = 'SCHOLAR_ZOTERO_UNAVAILABLE'; request.destroy(error); });
    request.on('error', error => {
      if (['ECONNREFUSED','EHOSTUNREACH','ECONNRESET','ETIMEDOUT'].includes(error.code)) {
        const unavailable = new Error('Start Zotero and enable Better BibTeX to load the references directly. The preview will retry automatically.');
        unavailable.code = 'SCHOLAR_ZOTERO_UNAVAILABLE';
        reject(unavailable);
      }
      else reject(error);
    });
    request.end(body);
  });
}
function requestPicker(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { headers: { Accept: 'text/plain' } }, response => {
      let text = '', tooLarge = false;
      response.setEncoding('utf8');
      response.on('data', chunk => {
        text += chunk;
        if (text.length > 65536 && !tooLarge) { tooLarge = true; response.destroy(new Error('Zotero returned an unexpectedly large response.')); }
      });
      response.on('error', reject);
      response.on('end', () => {
        if (response.statusCode !== 200) return reject(new Error(`Zotero picker returned HTTP ${response.statusCode}. Make sure Zotero is running and Better BibTeX is installed and enabled.`));
        resolve(text.trim());
      });
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error('The Zotero picker timed out. Make sure Zotero is running and Better BibTeX is enabled, then try again.')));
    request.on('error', error => {
      if (['ECONNREFUSED','EHOSTUNREACH','ECONNRESET','ETIMEDOUT','ENOTFOUND'].includes(error.code)) reject(new Error('Could not connect to Zotero. Start Zotero and install or enable the Better BibTeX plugin, then try again.'));
      else reject(error);
    });
  });
}
async function chooseCitation(base = DEFAULT_BASE) {
  const probe = new URL(base); probe.searchParams.set('probe', '1');
  const state = await requestPicker(probe, 5000);
  if (state.toLowerCase() !== 'ready') throw new Error('The Better BibTeX citation picker is not ready. Check that the plugin is installed and enabled in Zotero.');
  const url = new URL(base); url.searchParams.set('format', 'pandoc'); url.searchParams.set('brackets', '1');
  const citation = await requestPicker(url, 5 * 60 * 1000);
  if (!citation) return null;
  if (!/^\[[^\r\n]*@[^\r\n]*\]$/.test(citation)) throw new Error('Zotero returned an unexpected citation. No text was copied.');
  return citation;
}
async function copyCitation(clipboard, base = DEFAULT_BASE) {
  const citation = await chooseCitation(base);
  if (citation) await clipboard.writeText(citation);
  return citation;
}
module.exports = { chooseCitation, copyCitation, requestPicker, exportBibliography, lookupCitationItems, DEFAULT_BASE, DEFAULT_RPC };
