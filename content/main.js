'use strict';

// content/main.js — answers requests from the side panel.

(() => {
  if (window.__oaMainLoaded) return;
  window.__oaMainLoaded = true;

  const handlers = {
    ping:     async () => ({ alive: true }),
    read:     async () => ({ data: await window.OAReader.read() }),
    loadMore: async () => { await window.OAReader.loadMore(); return { data: await window.OAReader.read() }; },
    diagnose: async () => ({ data: { ...window.OAReader.diagnose(), insert: window.OAInserter.probe() } }),
    probe:    async () => window.OAInserter.probe(),
    insert:   async (msg) => window.OAInserter.insert(msg.text),
    open:     async (msg) => window.OAInserter.open(msg.kind)
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.ns !== 'oa' || !handlers[msg.cmd]) return;
    handlers[msg.cmd](msg)
      .then(res => sendResponse({ ok: true, ...res }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  });
})();
