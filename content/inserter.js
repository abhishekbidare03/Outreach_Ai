'use strict';

// content/inserter.js — puts the chosen draft into LinkedIn's note box or message box.
// It never presses Send. The user always reviews and sends.

(() => {
  if (window.OAInserter) return;

  const { clean, wait, topCard, profileName } = window.OAReader;

  // Compare text without whitespace: editors turn line breaks into paragraphs.
  const same = (a, b) => (a || '').replace(/\s+/g, '') === (b || '').replace(/\s+/g, '');

  const visible = (el) => !!el && el.isConnected && el.getClientRects().length > 0;

  // LinkedIn's newer message window lives inside shadow DOM (and sometimes a same-origin
  // iframe), where document.querySelectorAll can't see. Search every layer.
  function deepAll(selector, root = document, out = []) {
    out.push(...root.querySelectorAll(selector));
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) deepAll(selector, el.shadowRoot, out);
      if (el.tagName === 'IFRAME') {
        try { if (el.contentDocument) deepAll(selector, el.contentDocument, out); } catch (_) {}
      }
    }
    return out;
  }

  const label = (el) => clean(`${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-placeholder') || ''} ${el.getAttribute('data-placeholder') || ''}`);

  // The connection note: a visible textarea inside the invite dialog.
  function findNote() {
    return deepAll('textarea').filter(visible).find(t =>
      t.id === 'custom-message' || t.name === 'message' ||
      /note|personali[sz]e|invitation|add a note/i.test(label(t)) ||
      /add a note|invitation|invite/i.test(clean(t.closest('[role="dialog"], .artdeco-modal')?.textContent || ''))
    ) || null;
  }

  // A visible message editor: any writable box that is about messaging.
  // Search bars, comment boxes and the post composer are excluded.
  function findEditor() {
    const candidates = deepAll('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], textarea')
      .filter(visible)
      .filter(el => !el.closest('[class*="comment"], [class*="share-box"], [class*="search"], form[role="search"]'))
      .filter(el => !el.parentElement?.closest('[contenteditable="true"]'));
    if (!candidates.length) return null;

    const score = (el) => {
      let s = 0;
      const doc = el.ownerDocument;
      if (el.contains(doc.activeElement) || el === doc.activeElement) s += 5;
      if (/write a message|message/i.test(label(el))) s += 4;
      if (/msg|message/i.test(String(el.className))) s += 3;
      if (el.getAttribute('role') === 'textbox') s += 1;
      if (el.tagName === 'TEXTAREA') s -= 1;
      const box = el.closest('[role="dialog"], aside, section, div[class*="overlay"], div[class*="bubble"]');
      const first = profileName().split(' ')[0];
      if (box && first && clean(box.textContent).includes(first)) s += 2;
      return s;
    };
    return candidates.sort((a, b) => score(b) - score(a))[0];
  }

  // What can we insert into right now? Also used for troubleshooting.
  function probe() {
    const note = findNote();
    const editor = note ? null : findEditor();
    return {
      target: note ? 'note' : editor ? 'message' : null,
      limit: note && note.maxLength > 0 ? note.maxLength : 0,
      editors: deepAll('[contenteditable], textarea').filter(visible).map(el =>
        `${el.tagName.toLowerCase()} ${label(el)} ${String(el.className).slice(0, 60)}`.trim()).slice(0, 6)
    };
  }

  function setTextareaValue(el, text) {
    const win = el.ownerDocument.defaultView;
    const setter = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value').set;
    el.focus();
    setter.call(el, text);
    el.dispatchEvent(new win.Event('input',  { bubbles: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  }

  function setEditorText(el, text) {
    const doc = el.ownerDocument;
    const win = doc.defaultView;
    el.focus();
    const range = doc.createRange();
    range.selectNodeContents(el);
    const sel = win.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);

    let ok = false;
    try { ok = doc.execCommand('insertText', false, text); } catch (_) {}

    if (!ok || !same(el.innerText, text)) {
      el.innerHTML = '';
      for (const line of text.split('\n')) {
        const p = doc.createElement('p');
        if (line) p.textContent = line; else p.appendChild(doc.createElement('br'));
        el.appendChild(p);
      }
      el.dispatchEvent(new win.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
  }

  function insert(text) {
    if (!text) return { status: 'empty' };

    const note = findNote();
    if (note) {
      const limit = note.maxLength > 0 ? note.maxLength : 0;
      if (limit && text.length > limit) return { status: 'too_long', target: 'note', limit };
      setTextareaValue(note, text);
      const ok = note.value === text;
      return { status: ok ? 'inserted' : 'failed', target: 'note', limit };
    }

    const editor = findEditor();
    if (editor) {
      if (editor.tagName === 'TEXTAREA') setTextareaValue(editor, text);
      else setEditorText(editor, text);
      const got = editor.tagName === 'TEXTAREA' ? editor.value : editor.innerText;
      const ok = same(got, text);
      return { status: ok ? 'inserted' : 'failed', target: 'message', limit: 0 };
    }

    // No box, but maybe LinkedIn is showing a pop-up that explains why.
    return { status: blocker() || 'no_target' };
  }

  // ─── LinkedIn pop-ups that stop us ────────────────────────────────────────
  // Instead of a note or message box, LinkedIn sometimes shows one of these.
  const BLOCKERS = [
    ['invite_limit',     /weekly invitation limit|reached the weekly|invitation limit/i],
    ['needs_email',      /how do you know|enter (?:their|his|her) email|email address to connect|verify (?:that )?(?:you know|this member)/i],
    ['note_quota',       /personali[sz]ed (?:invitation|note)s?.*(?:limit|left|remaining|premium)|(?:no|out of) (?:custom|personali[sz]ed) notes|unlimited personali[sz]ed/i],
    ['premium_required', /inmail|try premium|reactivate premium|get premium|premium to message|credits/i]
  ];

  function blocker() {
    for (const d of deepAll('[role="dialog"], [role="alertdialog"], .artdeco-modal').filter(visible)) {
      const text = clean(d.textContent);
      if (!text || d.querySelector('textarea, [contenteditable="true"]')) continue;
      for (const [code, re] of BLOCKERS) if (re.test(text)) return code;
    }
    return '';
  }

  // ─── "Open it for me" ─────────────────────────────────────────────────────
  // Runs only when the user clicks the button in the panel. It opens the box; it never sends.
  async function waitFor(fn, timeout = 4000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const v = fn();
      if (v) return v;
      await wait(120);
    }
    return null;
  }

  // Only visible elements count — LinkedIn keeps closed menus in the DOM.
  function findAction(root, test) {
    return Array.from(root.querySelectorAll('button, a, [role="button"], [role="menuitem"]'))
      .find(el => visible(el) && test(clean(el.textContent), clean(el.getAttribute('aria-label'))));
  }

  async function openNote() {
    if (findNote()) return { status: 'ready', target: 'note' };
    const top = topCard();
    if (!top) return { status: 'not_found' };

    // Match this person's invite only, never a "People also viewed" card.
    const first = profileName().split(' ')[0] || '';
    const isConnect = (t, a) => /^connect$/i.test(t) || (/^invite .+ to connect/i.test(a) && a.includes(first));

    let connect = findAction(top, isConnect);
    if (!connect) {
      // Connect is tucked inside the "More" menu on some profiles.
      const more = findAction(top, (t, a) => /^more$/i.test(t) || /^more actions$/i.test(a));
      if (more) {
        more.click();
        connect = await waitFor(() => findAction(top, isConnect), 1500);
      }
    }
    if (!connect) return { status: 'not_found' };
    connect.click();

    const findAddNote = () => deepAll('button, [role="button"]').filter(visible)
      .find(b => /^add a note$/i.test(clean(b.textContent)) || /^add a note$/i.test(clean(b.getAttribute('aria-label'))));
    const step = await waitFor(() => findNote() || findAddNote() || blocker());
    if (!step) return { status: 'needs_user' };
    if (typeof step === 'string') return { status: step };
    if (step.tagName !== 'TEXTAREA') {
      step.click();
      const after = await waitFor(() => findNote() || blocker());
      if (!after) return { status: 'needs_user' };
      if (typeof after === 'string') return { status: after };
    }
    const note = findNote();
    return { status: 'ready', target: 'note', limit: note.maxLength > 0 ? note.maxLength : 0 };
  }

  async function openMessage() {
    if (findEditor()) return { status: 'ready', target: 'message' };
    const top = topCard();
    const btn = top && findAction(top, (t, a) => /^message$/i.test(t) || /^message\b/i.test(a));
    if (!btn) return { status: 'not_found' };
    btn.click();
    const step = await waitFor(() => findEditor() || blocker());
    if (!step) return { status: 'needs_user' };
    if (typeof step === 'string') return { status: step };
    return { status: 'ready', target: 'message' };
  }

  async function open(kind) {
    return kind === 'note' ? openNote() : openMessage();
  }

  window.OAInserter = { probe, insert, open };
})();
