// sidepanel.js — the whole UI: compose, recent, settings, onboarding.

import * as store from './lib/storage.js';
import { CHANNELS, PURPOSES, TONES, STYLES, styleLimits, defaultChannel, channelOptions, connectionLabel, noteLimit } from './lib/channels.js';
import { localVariants, contextInstructions } from './lib/templates.js';
import { rankVariants, scoreVariant, PLACEHOLDER_RE } from './lib/ranking.js';
import { PROVIDERS, draftVariants, refine, testKey, geminiModels, lastGeminiModel, keyFormatWarning, resumeHighlights } from './lib/ai.js';
import { pdfText, guessHighlights } from './lib/resume.js';

const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const GOALS = {
  job: 'Job search', hiring: 'Hiring',
  networking: 'Networking', collaborate: 'Collaboration', mentorship: 'Mentorship'
};
const GOAL_PURPOSE = { job: 'job', hiring: 'hiring', networking: 'connect', collaborate: 'collaborate', mentorship: 'connect' };
// Purposes that no longer exist (e.g. the old "Sales") fall back to Connect.
const validPurpose = (p) => (p in PURPOSES ? p : 'connect');

const S = {
  me: null, ai: null, prefs: null,
  windowId: null, tabId: null, url: '',
  profile: null, conn: null, facts: [],
  channel: 'note', channelTouched: false, purpose: 'connect', tone: 'friendly', context: '',
  variants: [], busy: false,
  recentFilter: 'all',
  pendingContext: null,
  pendingProvider: null,
  geminiModels: [],
  ob: { step: 1, highlights: null, linkedinUrl: '' }
};

// ═══════════════════════════════════════════════════════════════════════════
// Boot
// ═══════════════════════════════════════════════════════════════════════════
init();

async function init() {
  [S.me, S.ai, S.prefs] = await Promise.all([store.get('me'), store.get('ai'), store.get('prefs')]);
  renderEngine();

  wireTabs();
  wireCompose();
  wireRecent();
  wireSettings();
  wireOnboarding();
  wireModal();
  renderSettings();
  renderRecent();

  $('#version-line').textContent = `Version ${chrome.runtime.getManifest().version} · No account, no server — your data stays on this device`;

  const win = await chrome.windows.getCurrent();
  S.windowId = win.id;
  chrome.tabs.onActivated.addListener(info => { if (info.windowId === S.windowId) refresh(); });
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (tabId === S.tabId && (info.url || info.status === 'complete')) refreshSoon();
  });
  store.onChange('history', () => { renderRecent(); renderHistoryBanner(); });

  if (!S.me) openOnboarding();
  refresh();
}

// ═══════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function initials(name) {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
}
function setAvatar(el, name, photo) {
  if (photo) { el.style.backgroundImage = `url("${photo.replace(/"/g, '%22')}")`; el.textContent = ''; }
  else { el.style.backgroundImage = ''; el.textContent = initials(name); }
}
function truncate(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), n - 12)).replace(/[,;:.\s]+$/, '') + '…';
}
// As many complete sentences as fit in n characters; a single long sentence is cut at a word.
function wholeSentences(s, n) {
  const sentences = String(s || '').replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]*/g) || [];
  let out = '';
  for (const sen of sentences) {
    if ((out + sen).trim().length > n) break;
    out += sen;
  }
  return out.trim() || truncate(s, n);
}

function firstSentence(s, n) {
  const m = String(s || '').replace(/\s+/g, ' ').trim().match(/^.*?[.!?](\s|$)/);
  return truncate(m ? m[0] : s, n);
}
function relTime(ts) {
  const diff = (ts - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [u, s] of units) if (Math.abs(diff) >= s) return rtf.format(Math.round(diff / s), u);
  return 'just now';
}
function shortDate(ts) {
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

let toastTimer;
function toast(msg, kind = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast ${kind}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, kind === 'err' ? 5000 : 3200);
}

function radioButton(value, label, sub, checked, onPick, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-checked', String(checked));
  b.dataset.v = value;
  if (cls) b.className = cls;
  b.innerHTML = sub ? `${esc(label)}<small>${esc(sub)}</small>` : esc(label);
  b.addEventListener('click', () => onPick(value));
  return b;
}

// ═══════════════════════════════════════════════════════════════════════════
// Modal
// ═══════════════════════════════════════════════════════════════════════════
let modalResolve = null;

function wireModal() {
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(null); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('#modal').hidden) closeModal(null);
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !$('#view-compose').hidden && !$('#state-ready').hidden && $('#modal').hidden) {
      e.preventDefault();
      generate();
    }
  });
}

// actions: [{ label, value, kind }]. Resolves with the chosen value, or null if dismissed.
function modal({ title, body, actions }) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = body;
  // Links inside the body can close the modal with a value too.
  $$('[data-modal-value]', $('#modal-body')).forEach(b => b.addEventListener('click', () => closeModal(b.dataset.modalValue)));
  const row = $('#modal-actions');
  row.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn btn-${a.kind || 'secondary'}`;
    b.textContent = a.label;
    b.addEventListener('click', () => closeModal(a.value));
    row.appendChild(b);
  }
  $('#modal').hidden = false;
  (row.querySelector('.btn-primary') || row.lastElementChild)?.focus();
  return new Promise(resolve => { modalResolve = resolve; });
}

function closeModal(value) {
  $('#modal').hidden = true;
  const r = modalResolve;
  modalResolve = null;
  r?.(value);
}

// ═══════════════════════════════════════════════════════════════════════════
// Tabs
// ═══════════════════════════════════════════════════════════════════════════
function wireTabs() {
  $$('.tab').forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));
  $('#engine-badge').addEventListener('click', () => {
    switchTab('settings');
    $('#sec-ai').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function switchTab(name) {
  $$('.tab').forEach(t => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
  $$('.view').forEach(v => { v.hidden = v.id !== `view-${name}`; });
  if (name === 'recent') renderRecent();
  if (name === 'settings') renderModels(S.pendingProvider || S.ai.provider);
}

// ═══════════════════════════════════════════════════════════════════════════
// Talking to the LinkedIn tab
// ═══════════════════════════════════════════════════════════════════════════
const CONTENT_FILES = ['content/reader.js', 'content/inserter.js', 'content/main.js'];

async function sendToTab(msg) {
  if (S.tabId == null) throw new Error('No LinkedIn tab is active.');
  const send = () => chrome.tabs.sendMessage(S.tabId, { ns: 'oa', ...msg });
  let res;
  try {
    res = await send();
  } catch (err) {
    // Tabs opened before the extension was installed or updated have no content script yet.
    if (!/receiving end|could not establish/i.test(err.message)) throw err;
    await chrome.scripting.executeScript({ target: { tabId: S.tabId }, files: CONTENT_FILES });
    res = await send();
  }
  if (!res) throw new Error('The LinkedIn tab did not answer. Reload the page and try again.');
  if (!res.ok) throw new Error(res.error || 'Something went wrong on the LinkedIn page.');
  return res;
}

// ═══════════════════════════════════════════════════════════════════════════
// Following the active tab
// ═══════════════════════════════════════════════════════════════════════════
const refreshSoon = debounce(() => refresh(), 450);
let readToken = 0;

const PROFILE_URL_RE = /^https:\/\/www\.linkedin\.com\/in\/[^/?#]+\/?(?:[?#].*)?$/;

async function refresh(force = false) {
  const [tab] = await chrome.tabs.query({ active: true, windowId: S.windowId });
  S.tabId = tab?.id ?? null;
  const url = tab?.url || '';
  const onLinkedIn = url.startsWith('https://www.linkedin.com/');

  if (!PROFILE_URL_RE.test(url)) {
    readToken++;
    S.url = '';
    S.profile = null;
    showEmpty(onLinkedIn);
    updateObLinkedIn();
    return;
  }
  const cleanUrl = url.split(/[?#]/)[0].replace(/\/?$/, '/');
  if (!force && cleanUrl === S.url && S.profile) return;
  S.url = cleanUrl;
  await readProfile('read');
}

function showState(name) {
  for (const s of ['empty', 'loading', 'error', 'self', 'ready']) $(`#state-${s}`).hidden = s !== name;
  $('#action-bar').hidden = name !== 'ready';
}

function showEmpty(onLinkedIn) {
  $('#empty-title').textContent = onLinkedIn ? "Open someone's profile" : 'Open a LinkedIn profile';
  $('#empty-text').textContent = onLinkedIn
    ? 'Go to the profile of the person you want to message. This panel reads it and helps you write something personal.'
    : "Go to someone's profile on linkedin.com and this panel will read it, so you can draft a personal message in seconds.";
  showState('empty');
}

async function readProfile(cmd) {
  const token = ++readToken;
  showState('loading');
  try {
    const { data } = await sendToTab({ cmd });
    if (token !== readToken) return;
    S.profile = data;
    S.url = data.profileUrl;
    updateObLinkedIn();
    const isMe = data.connection.state === 'self' || (S.me?.linkedinUrl && S.me.linkedinUrl === data.profileUrl);
    if (isMe) { showState('self'); return; }
    await loadDraft();
    renderReady();
  } catch (err) {
    if (token !== readToken) return;
    $('#error-text').textContent = err.message;
    showState('error');
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Facts ("What we read")
// ═══════════════════════════════════════════════════════════════════════════
function buildFacts(p, me) {
  const facts = [];
  const add = (kind, label, text, on) => {
    if (text) facts.push({ kind, label, text, on, edited: false });
  };

  const myCo = (me?.company || '').trim().toLowerCase();
  if (myCo) {
    if (p.currentCompany.toLowerCase() === myCo) add('shared', 'Shared ground', `We both work at ${p.currentCompany}`, true);
    else {
      const past = p.experience.slice(1).find(e => e.company.toLowerCase() === myCo);
      if (past) add('shared', 'Shared ground', `You used to be at ${past.company}, where I work now`, true);
    }
  }
  const mySkills = (me?.highlights?.skills || []).map(s => s.toLowerCase());
  const common = p.skills.filter(s => mySkills.includes(s.toLowerCase()));
  if (common.length) add('shared', 'Shared skills', `We both work with ${common.slice(0, 2).join(' and ')}`, true);

  // Posts are used only when they are their own job/internship opening from the last 30 days.
  const opening = (p.openings || [])[0];
  if (opening) {
    add('opening', `Hiring post · ${opening.ageLabel} ago`, opening.role || opening.summary, true);
    facts[facts.length - 1].isRole = !!opening.role;
  }

  if (p.currentTitle || p.currentCompany) {
    add('role', 'Current role', [p.currentTitle, p.currentCompany].filter(Boolean).join(' at '), true);
  } else if (p.headline) {
    add('role', 'Headline', truncate(p.headline, 90), true);
  }
  if (p.about) add('about', 'About', wholeSentences(p.about, 180), true);

  const past = p.experience.slice(1)
    .filter(e => e.company && e.company !== p.currentCompany)
    .slice(0, 2)
    .map(e => (e.title ? `${e.title} at ${e.company}` : e.company));
  if (past.length) add('past', 'Earlier experience', past.join('; '), true);

  if (p.skills.length) add('skills', 'Skills', p.skills.slice(0, 3).join(', '), false);
  if (p.education[0]?.school) add('education', 'Education', p.education[0].school, false);

  // Keep the message focused: at most four details ticked by default.
  let ticked = 0;
  for (const f of facts) { if (f.on && ++ticked > 4) f.on = false; }
  return facts;
}

// Keep the user's ticks and edits when the profile is read again.
function mergeFacts(fresh, saved) {
  if (!saved?.length) return fresh;
  const byKey = new Map(saved.map(f => [`${f.kind}|${f.label}`, f]));
  return fresh.map(f => {
    const s = byKey.get(`${f.kind}|${f.label}`);
    return s ? { ...f, on: s.on, text: s.edited ? s.text : f.text, edited: s.edited } : f;
  });
}

function renderFacts() {
  const list = $('#fact-list');
  list.innerHTML = '';
  if (!S.facts.length) {
    list.innerHTML = '<li class="muted small" style="padding:4px 6px">We couldn\'t find much on this profile. Add a line of context below so your message is still personal.</li>';
  }
  S.facts.forEach((f, i) => {
    const li = document.createElement('li');
    li.className = `fact${f.on ? '' : ' off'}`;
    li.innerHTML = `
      <input type="checkbox" id="fact-${i}" ${f.on ? 'checked' : ''} />
      <label class="fact-label" for="fact-${i}">${esc(f.label)}</label>
      <textarea class="fact-text" rows="1" spellcheck="false" aria-label="${esc(f.label)} — editable"></textarea>`;
    const box = $('input', li);
    const ta = $('textarea', li);
    ta.value = f.text;
    box.addEventListener('change', () => {
      f.on = box.checked;
      li.classList.toggle('off', !f.on);
      updateFactsCount();
      saveDraftSoon();
    });
    ta.addEventListener('input', () => {
      f.text = ta.value;
      f.edited = true;
      saveDraftSoon();
    });
    list.appendChild(li);
  });
  updateFactsCount();

  const names = { about: 'About', experience: 'Experience', activity: 'Activity' };
  const missing = (S.profile.missing || []).map(m => names[m]).filter(Boolean);
  $('#facts-missing').hidden = !missing.length;
  $('#facts-missing-text').textContent = missing.length ? `Not loaded yet: ${missing.join(', ')}.` : '';
}

// Collapsed summary: which details the drafts will use, as small pills.
function updateFactsCount() {
  const on = S.facts.filter(f => f.on);
  const preview = $('#facts-preview');
  if (!S.facts.length) {
    preview.innerHTML = '<span class="muted">nothing found — add details in step 2</span>';
  } else if (!on.length) {
    preview.innerHTML = '<span class="muted">no details ticked</span>';
  } else {
    preview.innerHTML = on.map(f => `<span class="fact-pill" title="${esc(f.text)}">${esc(f.label.split(' · ')[0])}</span>`).join('');
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Drafts (autosaved per profile)
// ═══════════════════════════════════════════════════════════════════════════
async function loadDraft() {
  const p = S.profile;
  const draft = await store.getDraft(p.profileUrl);
  S.conn = { ...p.connection };
  const fresh = buildFacts(p, S.me);

  if (draft) {
    if (draft.connOverride) S.conn.state = draft.connOverride;
    S.conn.override = draft.connOverride || '';
    S.facts = mergeFacts(fresh, draft.facts);
    S.channelTouched = !!draft.channelTouched;
    S.channel = S.channelTouched ? draft.channel : defaultChannel(S.conn);
    S.purpose = validPurpose(draft.purpose || S.prefs.defaultPurpose);
    S.tone = draft.tone || S.prefs.defaultTone;
    S.context = draft.context || '';
    S.variants = draft.variants || [];
  } else {
    S.conn.override = '';
    S.facts = fresh;
    S.channelTouched = false;
    S.channel = defaultChannel(S.conn);
    S.purpose = validPurpose(S.prefs.defaultPurpose);
    S.tone = S.prefs.defaultTone;
    S.context = '';
    S.variants = [];
  }

  if (S.pendingContext?.url === p.profileUrl) {
    S.context = S.pendingContext.text;
    S.pendingContext = null;
  }
}

const saveDraftSoon = debounce(() => {
  if (!S.profile) return;
  store.saveDraft(S.profile.profileUrl, {
    connOverride: S.conn.override || '',
    channel: S.channel,
    channelTouched: S.channelTouched,
    purpose: S.purpose,
    tone: S.tone,
    context: S.context,
    facts: S.facts,
    variants: S.variants
  });
}, 400);

// ═══════════════════════════════════════════════════════════════════════════
// Compose
// ═══════════════════════════════════════════════════════════════════════════
function wireCompose() {
  $('#retry-btn').addEventListener('click', () => refresh(true));
  $('#diagnose-btn').addEventListener('click', copyDiagnostics);
  $('#reread-btn').addEventListener('click', () => refresh(true));
  $('#load-more-btn').addEventListener('click', () => readProfile('loadMore'));
  $('#use-self-btn').addEventListener('click', useSelfProfile);
  $('#generate-btn').addEventListener('click', () => generate());

  $('#conn-select').addEventListener('change', e => {
    S.conn.state = e.target.value;
    S.conn.override = e.target.value;
    if (!S.channelTouched) S.channel = defaultChannel(S.conn);
    renderConn();
    renderChannel();
    saveDraftSoon();
  });

  $('#context-input').addEventListener('input', e => {
    S.context = e.target.value;
    renderContextHint();
    saveDraftSoon();
  });
}

// Copies what the reader and inserter saw on the page (structure only) for troubleshooting.
async function copyDiagnostics() {
  try {
    const { data } = await sendToTab({ cmd: 'diagnose' });
    await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
    toast('Page details copied. Paste them to whoever is helping you fix this.', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
}

function renderReady() {
  const p = S.profile;
  setAvatar($('#p-avatar'), p.name, p.photo);
  $('#p-name').textContent = p.name;
  $('#p-headline').textContent = p.headline;
  $('#context-input').value = S.context;
  $('#facts-panel').open = false;

  renderConn();
  renderFacts();
  renderChannel();
  renderPurpose();
  renderTone();
  renderContextField();
  renderHistoryBanner();
  renderResults(false);
  $('#gen-error').hidden = true;
  setBusy(false);
  showState('ready');
}

function renderConn() {
  const chip = $('#conn-chip');
  const sel = $('#conn-select');
  sel.value = ['connected', 'not_connected', 'pending'].includes(S.conn.state) ? S.conn.state : 'not_connected';
  chip.dataset.state = sel.value;
  chip.dataset.confidence = S.conn.override ? 'high' : S.conn.confidence;
  const detected = connectionLabel(S.profile.connection);
  const why = S.profile.connection.evidence.length ? `\nBased on: ${S.profile.connection.evidence.join('; ')}` : '';
  chip.title = S.conn.override
    ? `You set this. We detected: ${detected}.`
    : `Detected: ${detected}${why}\nWrong? Pick the right status here.`;
  // Show the degree inside the first option so the chip reads "1st · Connected".
  const deg = S.profile.connection.degree;
  // Full wording, e.g. "1st · Connected" or "3rd · Not connected".
  sel.options[0].textContent = deg === '1st' ? '1st · Connected' : 'Connected';
  sel.options[1].textContent = deg && deg !== '1st' ? `${deg} · Not connected` : 'Not connected';
  sel.options[2].textContent = 'Invite pending';
}

function connOptions() {
  return channelOptions({ ...S.conn, firstName: S.profile.firstName });
}

function renderChannel() {
  const seg = $('#channel-seg');
  seg.innerHTML = '';
  const opts = connOptions();
  const best = defaultChannel({ ...S.conn, firstName: S.profile.firstName });
  const sub = { note: `${noteLimit(S.prefs)} chars`, dm: 'no tight limit', inmail: '1,900 chars' };
  for (const [k, c] of Object.entries(CHANNELS)) {
    const label = k === best && opts[k].ok ? `${c.short} ★` : c.short;
    const b = radioButton(k, label, opts[k].ok ? sub[k] : 'not available', S.channel === k, v => {
      S.channel = v;
      S.channelTouched = true;
      renderChannel();
      markStale();
      saveDraftSoon();
    });
    b.classList.toggle('unavailable', !opts[k].ok);
    b.title = opts[k].why;
    seg.appendChild(b);
  }

  // Explain why this channel is (or isn't) possible for this person.
  const hint = $('#channel-hint');
  const opt = opts[S.channel];
  let text = opt.why;
  if (!opt.ok) {
    const alt = Object.keys(CHANNELS).find(k => opts[k].ok);
    text += alt ? ` Try ${CHANNELS[alt].short} instead — or draft here and copy.` : ' You can still draft and copy it.';
  } else if (S.channel === 'note' && S.prefs.premium === 'auto' && !S.prefs.learnedNoteLimit) {
    text += ' (200 characters without Premium.)';
  }
  hint.textContent = text;
  hint.classList.toggle('warn', !opt.ok || !!opt.maybe);
}

function renderPurpose() {
  const wrap = $('#purpose-chips');
  wrap.innerHTML = '';
  for (const [k, label] of Object.entries(PURPOSES)) {
    wrap.appendChild(radioButton(k, label, '', S.purpose === k, v => {
      S.purpose = v;
      renderPurpose();
      renderSuggestions();
      markStale();
      saveDraftSoon();
    }, 'chip'));
  }
}

function renderTone() {
  const seg = $('#tone-seg');
  seg.innerHTML = '';
  for (const [k, label] of Object.entries(TONES)) {
    seg.appendChild(radioButton(k, label, '', S.tone === k, v => {
      S.tone = v;
      renderTone();
      markStale();
      saveDraftSoon();
    }));
  }
}

// One box for this message. With an AI it takes facts and instructions; the offline
// writer can only use facts, so the label, example and hint change with the engine.
function renderContextField() {
  const ai = engineInUse() !== 'local';
  $('#context-label').textContent = ai ? 'Anything to add?' : "What's this message about?";
  $('#context-input').placeholder = ai
    ? 'Facts or instructions — e.g. Applying for the Data Analyst role (ID 1234). Keep it to 3 lines and mention my GitHub.'
    : "e.g. We met at the Bangalore AI meetup. I'm applying for the Data Analyst role.";
  renderContextHint();
  renderSuggestions();
}

function renderContextHint() {
  const hint = $('#context-hint');
  const ai = engineInUse() !== 'local';
  const instructions = ai ? [] : contextInstructions(S.context);
  if (instructions.length) {
    hint.textContent = `“${instructions[0]}” reads like an instruction. Local drafts can't follow instructions, so it is left out of your message. Add a free Gemini key in Settings to have instructions followed.`;
    hint.className = 'field-hint warn';
  } else {
    hint.textContent = ai
      ? 'Facts and instructions both work. Rules for every message: Settings → Writing preferences.'
      : 'Used as facts in your drafts. To give instructions, add a free Gemini key in Settings.';
    hint.className = 'field-hint';
  }
}

function renderSuggestions() {
  const p = S.profile;
  const co = p.currentCompany || 'your team';
  const list = {
    job:         [`I'm applying for the … role at ${co}`, 'I have … years of experience in …'],
    referral:    [`I'm applying for the … role at ${co} (job ID …)`, 'My background in … fits because …'],
    collaborate: ["I'm working on … and think we could …"],
    hiring:      ["We're hiring a … at …", 'The role is … (remote / location …)', 'Your experience with … stood out'],
    followup:    ['Following up on my note from last week about …'],
    thanks:      ['Thank you for …'],
    custom:      ['I want to …'],
    connect:     []
  }[S.purpose] || [];
  const opening = S.facts.find(f => f.kind === 'opening');
  const openingLine = opening
    ? [`I'm interested in the ${opening.isRole ? opening.text : '…'} opening you posted`]
    : [];
  const facts = [...openingLine, ...list, 'We met at …', `I'm curious about your work at ${co} on …`];
  // With an AI, also offer a couple of instructions so people see the box takes both.
  const all = engineInUse() !== 'local'
    ? [...facts.slice(0, 2), 'Keep it to 3 lines.', 'Start with a question.']
    : facts.slice(0, 3);

  const wrap = $('#context-suggest');
  wrap.innerHTML = '';
  for (const s of all) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = s;
    b.addEventListener('click', () => {
      const input = $('#context-input');
      const before = input.value.trim();
      input.value = before ? `${before.replace(/[.\s]*$/, '.')} ${s}` : s;
      S.context = input.value;
      renderContextHint();
      saveDraftSoon();
      // Put the cursor on the first "…" so the user just types over it.
      const at = input.value.indexOf('…', before.length);
      input.focus();
      if (at >= 0) input.setSelectionRange(at, at + 1);
    });
    wrap.appendChild(b);
  }
}

async function renderHistoryBanner() {
  const el = $('#history-banner');
  if (!S.profile) { el.hidden = true; return; }
  const last = await store.lastContact(S.profile.profileUrl);
  if (!last) { el.hidden = true; return; }
  const verb = last.status === 'inserted' ? 'inserted a message for' : 'copied a message for';
  el.innerHTML = `<span>You ${verb} ${esc(S.profile.firstName)} ${esc(relTime(last.time))} (${esc(shortDate(last.time))}).</span><button class="btn-link" type="button">View</button>`;
  $('button', el).addEventListener('click', () => {
    switchTab('recent');
    $('#recent-search').value = S.profile.name;
    renderRecent();
  });
  el.hidden = false;
}

function draftCtx() {
  const p = S.profile;
  return {
    me: S.me,
    recipientName: p.name,
    firstName: p.firstName,
    headline: p.headline,
    // When you're the one hiring, their own hiring post isn't relevant to the message.
    facts: S.facts.filter(f => f.on && f.text.trim() && !(S.purpose === 'hiring' && f.kind === 'opening')),
    purpose: S.purpose,
    tone: S.tone,
    context: S.context.trim(),
    instructions: (S.ai.instructions || '').trim(),
    channel: S.channel,
    limits: styleLimits(S.channel, S.prefs)
  };
}

function engineInUse() {
  const p = S.ai.provider;
  return p !== 'local' && S.ai.keys[p] ? p : 'local';
}

function setBusy(on, label) {
  S.busy = on;
  const btn = $('#generate-btn');
  btn.disabled = on;
  $('.spinner', btn).hidden = !on;
  $('#generate-label').textContent = on ? label : (S.variants.length ? 'Draft again' : 'Draft 3 messages');
}

function markStale() {
  if (S.variants.length) $('#results-sub').textContent = 'Settings changed — draft again to update';
}

async function generate({ forceLocal = false } = {}) {
  if (S.busy || !S.profile) return;
  if (S.purpose === 'custom' && !S.context.trim()) {
    toast('For a custom message, describe what you want in "Your context".');
    $('#context-input').focus();
    return;
  }

  let engine = forceLocal ? 'local' : engineInUse();
  if (!forceLocal && S.ai.provider !== 'local' && engine === 'local') {
    toast(`No ${PROVIDERS[S.ai.provider].label} key yet — using local drafts.`);
  }
  if (engine !== 'local' && !S.ai.disclosed[engine]) {
    const choice = await disclosureModal(engine);
    if (!choice) return;
    if (choice === 'local') engine = 'local';
    else {
      S.ai.disclosed[engine] = true;
      await store.set('ai', S.ai);
    }
  }

  const ctx = draftCtx();
  $('#gen-error').hidden = true;
  setBusy(true, engine === 'local' ? 'Writing 3 drafts…' : `Writing with ${PROVIDERS[engine].label}…`);
  const abort = new AbortController();
  const drafting = engine === 'local' ? null : showDrafting(engine, () => abort.abort());
  try {
    const raw = engine === 'local'
      ? localVariants(ctx, Date.now(), S.variants.map(v => v.message))
      : await draftVariants(S.ai, ctx, step => drafting.step(step), abort.signal);
    if (!raw.length) throw new Error('No drafts came back. Try again.');
    S.variants = rankVariants(raw, ctx, S.prefs).map(v => ({ ...v, engine }));
    drafting?.stop();
    setBusy(false);
    renderResults(true);
    saveDraftSoon();
    store.addHistory({ ...historyBase(), message: S.variants[0].message, style: S.variants[0].style, status: 'drafted' });
  } catch (err) {
    drafting?.stop();
    setBusy(false);
    renderResults(false); // bring back the previous drafts, if any
    if (err.code === 'cancelled') { toast('Cancelled.'); return; }
    showGenError(err, engine);
  }
}

const PEN_SVG = `<svg class="pen" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M13.5 6.5l4 4" stroke="currentColor" stroke-width="1.8"/></svg>`;

// The "AI is writing" state: a live status line with a seconds counter, over three
// placeholder cards. Every message reflects a real step; nothing is faked.
function showDrafting(engine, onCancel) {
  const name = PROVIDERS[engine].label;
  const wrap = $('#results');
  const list = $('#variant-list');
  wrap.hidden = false;
  $('#results-sub').textContent = `Writing with ${name}`;
  list.innerHTML = `
    <div class="drafting" role="status" aria-live="polite">
      ${PEN_SVG}
      <span class="drafting-text">Sending the details you ticked to ${esc(name)}…</span>
      <span class="elapsed" aria-hidden="true">0s</span>
      <button class="btn-link small drafting-cancel" type="button">Cancel</button>
    </div>
    ${['detailed', 'balanced', 'short'].map((s, i) => `
      <div class="card ghost-card" style="--d:${i * 0.25}s" aria-hidden="true">
        <div class="variant-head"><span class="rank">${i + 1}</span><h3>${esc(STYLES[s])}</h3></div>
        <div class="ghost-body">
          ${[92, 100, 78, 64].slice(0, s === 'short' ? 2 : s === 'balanced' ? 3 : 4)
            .map((w, j) => `<span class="ghost-line" style="--w:${w}%;--j:${j}"></span>`).join('')}<span class="caret"></span>
        </div>
      </div>`).join('')}`;
  wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });

  $('.drafting-cancel', list).addEventListener('click', onCancel);
  const text = $('.drafting-text', list);
  const elapsed = $('.elapsed', list);
  const start = Date.now();
  let phase = 'sending';
  const tick = setInterval(() => {
    const s = Math.round((Date.now() - start) / 1000);
    elapsed.textContent = `${s}s`;
    if (phase === 'sending' && s >= 2) { phase = 'writing'; text.textContent = `${name} is writing your 3 drafts…`; }
    if (phase === 'writing' && s >= 15) text.textContent = `Still writing — ${name} is slower right now. You can cancel anytime.`;
  }, 500);

  return {
    step(step) {
      phase = step;
      if (step === 'checking') text.textContent = 'Checking lengths and ranking the drafts…';
      if (step === 'fixing') text.textContent = `A draft ran over the limit — asking ${name} to tighten it…`;
    },
    stop() { clearInterval(tick); }
  };
}

function showGenError(err, engine) {
  const el = $('#gen-error');
  el.innerHTML = `<span>${esc(err.message)}</span>`;
  if (engine !== 'local') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn-link';
    b.textContent = 'Use local drafts';
    b.addEventListener('click', () => generate({ forceLocal: true }));
    el.appendChild(b);
  }
  el.hidden = false;
}

function disclosureModal(engine) {
  const prov = PROVIDERS[engine];
  return modal({
    title: `Write with ${prov.label}?`,
    body: `
      <p>Your drafts will be written by ${esc(prov.label)} using your own key. This is sent from this browser straight to <strong>${esc(prov.vendor)}</strong>:</p>
      <ul>
        <li>The details you ticked under <strong>What we read</strong> about ${esc(S.profile.name)}</li>
        <li>Your own profile: name, role, one-liner and highlights</li>
        <li>Your note for this message, your writing preferences, purpose and tone</li>
      </ul>
      <p>Nothing goes to any other server. We only ask once.</p>`,
    actions: [
      { label: 'Use local drafts', value: 'local' },
      { label: `Continue with ${prov.label}`, value: 'ai', kind: 'primary' }
    ]
  });
}

// ─── Variant cards ────────────────────────────────────────────────────────
function renderResults(scroll) {
  const wrap = $('#results');
  const list = $('#variant-list');
  list.innerHTML = '';
  if (!S.variants.length) { wrap.hidden = true; return; }
  const engine = S.variants[0].engine;
  $('#results-sub').textContent = `Ranked best first · ${engine && engine !== 'local' ? PROVIDERS[engine].label : 'local drafts'}`;
  S.variants.forEach((v, i) => list.appendChild(variantCard(v, i)));
  wrap.hidden = false;
  if (scroll) wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function variantCard(v, i) {
  const el = document.createElement('article');
  el.className = `card variant${v.rank === 1 ? ' best' : ''}`;
  el.innerHTML = `
    <div class="variant-head">
      <span class="rank" aria-label="Rank ${v.rank}">${v.rank}</span>
      <h3>${esc(STYLES[v.style] || v.style)}</h3>
      ${v.rank === 1 ? '<span class="best-tag">Best match</span>' : ''}
      <span class="count" aria-live="polite"></span>
    </div>
    <div class="text-wrap">
      <textarea class="variant-text" spellcheck="true" aria-label="${esc(STYLES[v.style])} draft — editable"></textarea>
      <div class="refine-overlay" role="status" aria-live="polite"></div>
    </div>
    <p class="why" hidden></p>
    <ul class="reasons"></ul>
    <ul class="warnings"></ul>
    <div class="refine" role="group" aria-label="Adjust this draft">
      <span class="refine-label">Adjust</span>
      <button class="btn btn-ghost" type="button" data-refine="shorter">Shorter</button>
      <button class="btn btn-ghost" type="button" data-refine="warmer">Warmer</button>
      <button class="btn btn-ghost" type="button" data-refine="formal" title="Make it more formal">Formal</button>
      <button class="btn btn-ghost" type="button" data-refine="again" title="Write a new version">Rewrite</button>
    </div>
    <div class="variant-actions">
      <button class="btn btn-secondary" type="button" data-act="copy">Copy</button>
      <button class="btn btn-primary" type="button" data-act="insert">Insert into LinkedIn</button>
    </div>`;

  const ta = $('textarea', el);
  ta.value = v.message;
  ta.addEventListener('input', () => {
    v.message = ta.value;
    Object.assign(v, scoreVariant(v, draftCtx(), S.prefs));
    updateCardMeta(el, v);
    saveDraftSoon();
  });
  $$('[data-refine]', el).forEach(b => b.addEventListener('click', () => refineVariant(v, b.dataset.refine, el)));
  $('[data-act="copy"]', el).addEventListener('click', () => copyVariant(v));
  $('[data-act="insert"]', el).addEventListener('click', () => insertVariant(v));
  updateCardMeta(el, v);
  return el;
}

function updateCardMeta(el, v) {
  const limits = styleLimits(S.channel, S.prefs);
  const len = v.message.length;
  const count = $('.count', el);
  if (S.channel === 'note') {
    count.textContent = `${len} / ${limits.hard}`;
    count.className = `count${len > limits.hard ? ' over' : len > limits.hard * 0.92 ? ' near' : ''}`;
  } else {
    count.textContent = `${len} chars`;
    count.className = `count${len > limits.hard ? ' over' : ''}`;
  }
  const why = $('.why', el);
  why.textContent = v.why || '';
  why.hidden = !v.why;
  $('.reasons', el).innerHTML = (v.reasons || []).map(r => `<li>${esc(r)}</li>`).join('');
  $('.warnings', el).innerHTML = (v.warnings || []).map(w => `<li>${esc(w)}</li>`).join('');
}

async function refineVariant(v, how, el) {
  const ctx = draftCtx();
  const engine = engineInUse();
  const useAI = engine !== 'local' && S.ai.disclosed[engine];
  const target = how === 'shorter'
    ? Math.max(60, Math.round(Math.min(ctx.limits[v.style], v.message.length) * 0.75))
    : ctx.limits[v.style];
  // While the AI rewrites, the card shows a pen and what it is doing; local refines are instant.
  const btn = $(`[data-refine="${how}"]`, el);
  if (useAI) {
    const doing = { shorter: 'Shortening', warmer: 'Making it warmer', formal: 'Making it more formal', again: 'Writing a new version' }[how];
    $('.refine-overlay', el).innerHTML = `${PEN_SVG}<span>${doing}</span><span class="dots"><i></i><i></i><i></i></span>`;
    el.classList.add('refining');
    btn.classList.add('working');
  }
  el.classList.add('busy');
  try {
    v.message = useAI ? await refine(S.ai, ctx, v.message, how, target) : localRefine(v, how, ctx, target);
    v.why = '';
    Object.assign(v, scoreVariant(v, ctx, S.prefs));
    $('textarea', el).value = v.message;
    updateCardMeta(el, v);
    saveDraftSoon();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    el.classList.remove('busy', 'refining');
    btn.classList.remove('working');
  }
}

function localRefine(v, how, ctx, target) {
  if (how === 'shorter') return shorten(v.message, target);
  const tone = how === 'formal' ? 'formal' : how === 'warmer' ? (ctx.tone === 'formal' ? 'friendly' : 'casual') : ctx.tone;
  return localVariants({ ...ctx, tone }, Date.now(), [v.message]).find(x => x.style === v.style).message;
}

// Drop middle sentences (keep greeting, the ask and the sign-off) until it fits.
function shorten(text, target) {
  const blocks = text.split(/\n\n/);
  const greet = /[,—!]$/.test(blocks[0].trim()) && blocks[0].length < 40 ? blocks.shift() : '';
  const sign = blocks.length > 1 && /^(best|kind regards|cheers|thanks|regards|—)/i.test(blocks[blocks.length - 1].trim()) ? blocks.pop() : '';
  let sentences = blocks.join(' ').match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) || [];
  sentences = sentences.map(s => s.trim()).filter(Boolean);
  const build = () => [greet, sentences.join(' '), sign].filter(Boolean).join('\n\n');
  while (build().length > target && sentences.length > 1) {
    const middle = sentences.slice(0, -1);
    const longest = middle.reduce((a, b) => (b.length > a.length ? b : a));
    sentences.splice(sentences.indexOf(longest), 1);
  }
  return build();
}

// ─── Copy / Insert ────────────────────────────────────────────────────────
function historyBase() {
  const p = S.profile;
  return {
    profileUrl: p.profileUrl,
    name: p.name,
    headline: p.headline,
    company: p.currentCompany,
    photo: p.photo,
    purpose: S.purpose,
    channel: S.channel,
    context: S.context.trim(),
    time: Date.now()
  };
}

async function recordPick(v, status) {
  S.prefs.styleCounts[v.style] = (S.prefs.styleCounts[v.style] || 0) + 1;
  await store.set('prefs', S.prefs);
  await store.addHistory({ ...historyBase(), message: v.message.trim(), style: v.style, status });
}

async function copyVariant(v) {
  try {
    await navigator.clipboard.writeText(v.message.trim());
    toast('Copied. Paste it into LinkedIn.', 'ok');
    recordPick(v, 'copied');
  } catch (_) {
    toast("Couldn't copy — select the text and press Ctrl+C.", 'err');
  }
}

async function insertVariant(v, { afterOpen = false } = {}) {
  const text = v.message.trim();
  const ph = text.match(PLACEHOLDER_RE);
  if (ph && !afterOpen) {
    const go = await modal({
      title: 'Fill in your contact details?',
      body: `<p>This draft still contains <strong>${esc(ph[0])}</strong>. Replace it here first, or insert as-is and edit it on LinkedIn.</p><p class="small">Tip: add a contact line in Settings → About you and it is filled in automatically.</p>`,
      actions: [{ label: 'Edit first', value: false }, { label: 'Insert anyway', value: true, kind: 'primary' }]
    });
    if (!go) {
      const ta = $$('.variant-text').find(t => t.value === v.message);
      if (ta) { const at = ta.value.indexOf(ph[0]); ta.focus(); ta.setSelectionRange(at, at + ph[0].length); }
      return;
    }
  }

  let res;
  try { res = await sendToTab({ cmd: 'insert', text }); }
  catch (err) { toast(err.message, 'err'); return; }

  if (res.target === 'note' && res.limit) learnNoteLimit(res.limit);

  switch (res.status) {
    case 'inserted':
      toast(res.target === 'note' ? 'Added to your invitation note. Review it, then press Send.' : 'Added to the message box. Review it, then press Send.', 'ok');
      recordPick(v, 'inserted');
      return;
    case 'too_long': {
      const fits = S.variants.filter(x => x.message.trim().length <= res.limit).sort((a, b) => a.rank - b.rank)[0];
      const choice = await modal({
        title: "Too long for LinkedIn's note",
        body: `<p>LinkedIn's note box allows <strong>${res.limit}</strong> characters and this draft has <strong>${text.length}</strong>. Nothing was cut off or inserted.</p>`,
        actions: [
          { label: 'Edit it myself', value: 'edit' },
          ...(fits ? [{ label: `Insert “${STYLES[fits.style]}” instead`, value: 'fits', kind: 'primary' }] : [])
        ]
      });
      if (choice === 'fits') insertVariant(fits);
      return;
    }
    case 'failed':
      toast("LinkedIn didn't accept the text. Click into the box once, then press Insert again.", 'err');
      return;
    case 'no_target':
      if (afterOpen) { toast('The box opened but is not ready yet. Press Insert again in a moment.'); return; }
      guidance(v);
      return;
    default:
      if (BLOCKERS[res.status]) explainBlocker(res.status, v);
  }
}

// What LinkedIn showed instead of a note or message box, and what the user can do next.
const BLOCKERS = {
  invite_limit: {
    title: 'Weekly invitation limit reached',
    body: n => `<p>LinkedIn says you've hit your weekly limit for connection invites, so ${n} can't be invited right now.</p><p>If ${n} has a <strong>Message</strong> button, switch to <strong>InMail</strong> and write without connecting — or try again next week.</p>`,
    switchTo: 'inmail'
  },
  note_quota: {
    title: 'No personalised notes left this month',
    body: n => `<p>LinkedIn limits how many invites with a note free accounts can send each month.</p><p>You can send the invite <strong>without a note</strong> on LinkedIn, then message ${n} once they accept — keep this draft for that. Or switch to <strong>InMail</strong> if ${n} has a Message button.</p>`,
    switchTo: 'inmail'
  },
  needs_email: {
    title: `LinkedIn wants their email first`,
    body: n => `<p>To send ${n} an invite, LinkedIn asks for their email address (it does this for some people outside your network).</p><p>Enter it in LinkedIn's window, choose <strong>Add a note</strong>, then press <strong>Insert</strong> here again.</p>`
  },
  premium_required: {
    title: 'Messaging needs Premium (InMail)',
    body: n => `<p>LinkedIn is asking for Premium or InMail credits to message ${n} without being connected.</p><p>Switch to a <strong>connection note</strong> instead — it's free — or copy the draft for later.</p>`,
    switchTo: 'note'
  }
};

async function explainBlocker(code, v) {
  const b = BLOCKERS[code];
  const name = esc(S.profile.firstName);
  const choice = await modal({
    title: b.title,
    body: b.body(name),
    actions: [
      { label: 'Copy draft', value: 'copy' },
      ...(b.switchTo && b.switchTo !== S.channel ? [{ label: `Switch to ${CHANNELS[b.switchTo].short}`, value: 'switch', kind: 'primary' }] : [{ label: 'OK', value: 'ok', kind: 'primary' }])
    ]
  });
  if (choice === 'copy') copyVariant(v);
  if (choice === 'switch') {
    S.channel = b.switchTo;
    S.channelTouched = true;
    renderChannel();
    markStale();
    saveDraftSoon();
    toast(`Switched to ${CHANNELS[b.switchTo].short}. Press Draft again for drafts that fit it.`);
  }
}

async function guidance(v) {
  const isNote = S.channel === 'note';
  const n = esc(S.profile.firstName);
  const opt = connOptions()[S.channel];
  const steps = isNote
    ? `<ol style="margin:0;padding-left:18px"><li>On ${n}'s profile, click <strong>Connect</strong> (sometimes under <strong>More</strong>).</li><li>Choose <strong>Add a note</strong>.</li><li>Press <strong>Insert</strong> here again.</li></ol>`
    : `<ol style="margin:0;padding-left:18px"><li>On ${n}'s profile, click <strong>Message</strong>${S.channel === 'inmail' ? ' — it works without connecting' : ''}.</li><li>Press <strong>Insert</strong> here again.</li></ol>`;
  const unavailable = opt.ok ? '' : `<p class="small" style="color:var(--warn)">Heads-up: ${esc(opt.why)}</p>`;
  const choice = await modal({
    title: isNote ? 'Open the note box first' : 'Open the message box first',
    body: `<p>There is no ${isNote ? 'invitation note' : 'message'} box open on the page yet.</p>${steps}${unavailable}<p class="small">“Open it for me” clicks those buttons for you. It never sends anything.</p><p class="small"><button type="button" class="btn-link small" data-modal-value="diag">Box already open? Copy page details for support</button></p>`,
    actions: [
      { label: 'Copy instead', value: 'copy' },
      { label: 'Open it for me', value: 'open', kind: 'primary' }
    ]
  });
  if (choice === 'diag') return copyDiagnostics();
  if (choice === 'copy') return copyVariant(v);
  if (choice !== 'open') return;

  let res;
  try { res = await sendToTab({ cmd: 'open', kind: isNote ? 'note' : 'message' }); }
  catch (err) { toast(err.message, 'err'); return; }
  if (res.limit) learnNoteLimit(res.limit);
  if (res.status === 'ready') return insertVariant(v, { afterOpen: true });
  if (BLOCKERS[res.status]) return explainBlocker(res.status, v);
  if (res.status === 'needs_user') toast('LinkedIn needs one more step from you. Finish it, then press Insert.');
  else toast(`Couldn't find the ${isNote ? 'Connect' : 'Message'} button on ${S.profile.firstName}'s profile. Open the box yourself, then press Insert.`, 'err');
}

async function learnNoteLimit(limit) {
  if (!limit || S.prefs.premium !== 'auto' || S.prefs.learnedNoteLimit === limit) return;
  S.prefs.learnedNoteLimit = limit;
  await store.set('prefs', S.prefs);
  renderPremiumHint();
  if (!$('#state-ready').hidden && S.channel === 'note') {
    renderChannel();
    $$('#variant-list .variant').forEach((el, i) => S.variants[i] && updateCardMeta(el, S.variants[i]));
  }
}

// ─── Own profile ──────────────────────────────────────────────────────────
function profileToMe(p) {
  return {
    name: p.name,
    role: p.currentTitle || truncate(p.headline, 60),
    company: p.currentCompany,
    pitch: p.about ? firstSentence(p.about, 150) : '',
    skills: p.skills.slice(0, 8),
    linkedinUrl: p.profileUrl
  };
}

function useSelfProfile() {
  const d = profileToMe(S.profile);
  const form = $('#settings-profile-form');
  fillProfileForm(form, {
    ...(S.me || {}),
    name: d.name, role: d.role, company: d.company,
    pitch: d.pitch || S.me?.pitch,
    highlights: { ...(S.me?.highlights || {}), skills: d.skills.length ? d.skills : S.me?.highlights?.skills }
  });
  form.dataset.linkedinUrl = d.linkedinUrl;
  switchTab('settings');
  $('#sec-profile').scrollIntoView({ behavior: 'smooth' });
  toast('Filled in from your profile. Review it, then press Save profile.');
}

// ═══════════════════════════════════════════════════════════════════════════
// Recent
// ═══════════════════════════════════════════════════════════════════════════
function wireRecent() {
  $('#recent-search').addEventListener('input', debounce(renderRecent, 150));
  $$('#recent-filter button').forEach(b => b.addEventListener('click', () => {
    S.recentFilter = b.dataset.v;
    $$('#recent-filter button').forEach(x => x.setAttribute('aria-checked', String(x === b)));
    renderRecent();
  }));
  $('#clear-history-btn').addEventListener('click', async () => {
    const ok = await modal({
      title: 'Clear message history?',
      body: '<p>This removes every entry in Recent from this device. Drafts and settings are kept.</p>',
      actions: [{ label: 'Cancel', value: false }, { label: 'Clear history', value: true, kind: 'danger' }]
    });
    if (ok) { await store.set('history', []); toast('History cleared.'); }
  });
}

async function renderRecent() {
  const all = await store.get('history');
  const q = $('#recent-search').value.trim().toLowerCase();
  const items = all.filter(e =>
    (S.recentFilter === 'all' || e.status === S.recentFilter) &&
    (!q || [e.name, e.headline, e.company, e.message].join(' ').toLowerCase().includes(q))
  );

  const list = $('#recent-list');
  list.innerHTML = '';
  items.forEach(e => list.appendChild(entryCard(e)));

  const empty = $('#recent-empty');
  empty.hidden = items.length > 0;
  $('#recent-empty-title').textContent = all.length ? 'No matches' : 'No messages yet';
  $('#recent-empty-text').textContent = all.length
    ? 'Try a different name or filter.'
    : 'Drafts you copy or insert will appear here, so you never message the same person twice by accident.';
  $('#recent-foot').hidden = !all.length;
}

function entryCard(e) {
  const el = document.createElement('article');
  el.className = 'card entry';
  const statusLabel = { inserted: 'Inserted', copied: 'Copied', drafted: 'Drafted' }[e.status] || e.status;
  el.innerHTML = `
    <div class="entry-head">
      <div class="avatar" aria-hidden="true"></div>
      <div class="entry-who">
        <div class="entry-name">${esc(e.name)}</div>
        <div class="entry-sub">${esc(e.headline || e.company || '')}</div>
      </div>
      <button class="icon-btn" type="button" data-act="delete" aria-label="Delete this entry" title="Delete">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
    </div>
    <div class="entry-meta">
      <span class="pill ${esc(e.status)}">${esc(statusLabel)}</span>
      <span>${esc(PURPOSES[e.purpose] || '')}</span>·
      <span>${esc(CHANNELS[e.channel]?.short || '')}</span>·
      <span title="${esc(new Date(e.time).toLocaleString())}">${esc(relTime(e.time))}</span>
    </div>
    <div class="entry-msg"></div>
    <div class="entry-actions">
      <button class="btn btn-ghost" type="button" data-act="more">Show all</button>
      ${e.context ? '<button class="btn btn-ghost" type="button" data-act="reuse">Reuse context</button>' : ''}
      <button class="btn btn-ghost" type="button" data-act="open">Open profile</button>
      <button class="btn btn-secondary" type="button" data-act="copy">Copy</button>
    </div>`;
  setAvatar($('.avatar', el), e.name, e.photo);
  $('.entry-msg', el).textContent = e.message;

  $('[data-act="more"]', el).addEventListener('click', ev => {
    el.classList.toggle('open');
    ev.target.textContent = el.classList.contains('open') ? 'Show less' : 'Show all';
  });
  $('[data-act="copy"]', el).addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(e.message); toast('Copied.', 'ok'); }
    catch (_) { toast("Couldn't copy.", 'err'); }
  });
  $('[data-act="open"]', el).addEventListener('click', () => chrome.tabs.create({ url: e.profileUrl }));
  $('[data-act="reuse"]', el)?.addEventListener('click', () => {
    S.pendingContext = { url: e.profileUrl, text: e.context };
    switchTab('compose');
    if (S.profile?.profileUrl === e.profileUrl) {
      S.context = e.context;
      S.pendingContext = null;
      $('#context-input').value = e.context;
      saveDraftSoon();
    } else {
      chrome.tabs.create({ url: e.profileUrl });
    }
  });
  $('[data-act="delete"]', el).addEventListener('click', () =>
    store.update('history', list => list.filter(x => x.id !== e.id)));
  return el;
}

// ═══════════════════════════════════════════════════════════════════════════
// Profile form (shared by onboarding and settings)
// ═══════════════════════════════════════════════════════════════════════════
function mountProfileForm(root, prefix, groups) {
  const html = $('#tpl-profile-fields').innerHTML.replaceAll('{p}', prefix);
  root.innerHTML = html;
  $$('[data-group]', root).forEach(el => { if (!groups.includes(el.dataset.group)) el.remove(); });
  const goals = $('[data-field="goals"]', root);
  if (goals) {
    for (const [k, label] of Object.entries(GOALS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.v = k;
      b.setAttribute('aria-pressed', 'false');
      b.textContent = label;
      b.addEventListener('click', () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')));
      goals.appendChild(b);
    }
  }
  wireResume(root);
}

function fillProfileForm(root, me) {
  const h = me?.highlights || {};
  const values = {
    name: me?.name, role: me?.role, company: me?.company, pitch: me?.pitch, contact: me?.contact,
    skills: (h.skills || []).join(', '),
    achievements: (h.achievements || []).join('\n'),
    years: h.years
  };
  for (const [k, v] of Object.entries(values)) {
    const el = $(`[data-field="${k}"]`, root);
    if (el && v != null) el.value = v;
  }
  $$('[data-field="goals"] .chip', root).forEach(b => b.setAttribute('aria-pressed', String((me?.goals || []).includes(b.dataset.v))));
}

function readProfileForm(root) {
  const val = k => $(`[data-field="${k}"]`, root)?.value.trim();
  const out = {};
  for (const k of ['name', 'role', 'company', 'pitch', 'contact']) {
    const v = val(k);
    if (v !== undefined) out[k] = v;
  }
  if ($('[data-field="skills"]', root)) {
    out.highlights = {
      skills: val('skills').split(',').map(s => s.trim()).filter(Boolean).slice(0, 10),
      achievements: val('achievements').split('\n').map(s => s.trim()).filter(Boolean).slice(0, 4),
      years: val('years')
    };
  }
  if ($('[data-field="goals"]', root)) {
    out.goals = $$('[data-field="goals"] .chip[aria-pressed="true"]', root).map(b => b.dataset.v);
  }
  return out;
}

function wireResume(root) {
  const drop = $('[data-resume]', root);
  if (!drop) return;
  const input = $('input[type="file"]', drop);
  const status = $('[data-resume-status]', root);

  const setStatus = (html, cls = '') => { status.innerHTML = html; status.className = `small ${cls}`; };

  async function handle(file) {
    if (!file) return;
    if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) return setStatus('Please choose a PDF file.', 'err');
    if (file.size > 8 * 1024 * 1024) return setStatus('That file is over 8 MB. Try a smaller PDF.', 'err');
    setStatus('Reading your résumé on this device…');
    try {
      const text = await pdfText(file);
      const h = guessHighlights(text);
      applyHighlights(root, h);
      const found = [h.skills.length && `${h.skills.length} skills`, h.achievements.length && `${h.achievements.length} achievements`, h.years && `${h.years} years`].filter(Boolean);
      setStatus(found.length
        ? `Found ${found.join(', ')}. Review them before saving. The PDF itself is not stored.`
        : 'Read it, but couldn\'t spot clear highlights. Fill them in by hand — the PDF is not stored.', 'ok');

      const engine = engineInUse();
      if (engine !== 'local') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn-link';
        b.style.marginLeft = '4px';
        b.textContent = `Summarize with ${PROVIDERS[engine].label}`;
        b.addEventListener('click', () => summarize(text, engine));
        status.appendChild(b);
      }
    } catch (err) {
      setStatus(esc(err.message), 'err');
    }
  }

  async function summarize(text, engine) {
    const ok = await modal({
      title: `Send your résumé to ${PROVIDERS[engine].label}?`,
      body: `<p>The text of your résumé (not the file) will be sent from this browser to <strong>${esc(PROVIDERS[engine].vendor)}</strong> to pull out your role, skills and achievements. You review everything before it is saved.</p>`,
      actions: [{ label: 'Cancel', value: false }, { label: 'Summarize', value: true, kind: 'primary' }]
    });
    if (!ok) return;
    setStatus(`Summarizing with ${PROVIDERS[engine].label}…`);
    try {
      const r = await resumeHighlights(S.ai, text);
      for (const k of ['name', 'role', 'company', 'pitch']) {
        const el = $(`[data-field="${k}"]`, root);
        if (el && !el.value.trim() && r[k]) el.value = r[k];
      }
      applyHighlights(root, {
        skills: (r.skills || []).slice(0, 8),
        achievements: (r.achievements || []).slice(0, 3),
        years: r.years || ''
      });
      setStatus('Done. Review the fields, then save.', 'ok');
    } catch (err) {
      setStatus(esc(err.message), 'err');
    }
  }

  drop.addEventListener('click', e => { if (e.target !== input) { e.preventDefault(); input.click(); } });
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => handle(input.files[0]));
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('drag'); handle(e.dataTransfer.files[0]); });
}

// Fill highlight fields if this form has them; otherwise keep them for onboarding.
function applyHighlights(root, h) {
  const skills = $('[data-field="skills"]', root);
  if (skills) {
    if (h.skills?.length) skills.value = h.skills.join(', ');
    if (h.achievements?.length) $('[data-field="achievements"]', root).value = h.achievements.join('\n');
    if (h.years) $('[data-field="years"]', root).value = h.years;
  } else {
    S.ob.highlights = { ...(S.ob.highlights || {}), ...h };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Settings
// ═══════════════════════════════════════════════════════════════════════════
function wireSettings() {
  mountProfileForm($('#settings-profile-form'), 'set', ['identity', 'highlights']);
  $('#save-profile-btn').addEventListener('click', saveProfileFromSettings);

  $$('input[name="engine"]').forEach(r => r.addEventListener('change', () => pickEngine(r.value)));
  $('#key-toggle').addEventListener('click', () => {
    const input = $('#key-input');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('#key-toggle').setAttribute('aria-label', show ? 'Hide key' : 'Show key');
  });
  $('#key-test-btn').addEventListener('click', testAndSaveKey);
  $('#ai-instructions').addEventListener('input', debounce(async e => {
    S.ai.instructions = e.target.value.trim();
    await store.set('ai', S.ai);
    $('#ai-instructions-status').textContent = 'Saved. Used for every AI draft from now on.';
  }, 600));
  $('#key-input').addEventListener('keydown', e => { if (e.key === 'Enter') testAndSaveKey(); });
  $('#model-select').addEventListener('change', async e => {
    const p = S.pendingProvider || S.ai.provider;
    S.ai.models[p] = e.target.value;
    await store.set('ai', S.ai);
    renderEngine();
    toast('Model saved.');
  });

  const purpose = $('#pref-purpose');
  for (const [k, l] of Object.entries(PURPOSES)) if (k !== 'custom') purpose.add(new Option(l, k));
  const tone = $('#pref-tone');
  for (const [k, l] of Object.entries(TONES)) tone.add(new Option(l, k));

  const savePref = (key, fn) => async e => {
    S.prefs[key] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    fn?.();
    await store.set('prefs', S.prefs);
    toast('Saved.');
  };
  purpose.addEventListener('change', savePref('defaultPurpose'));
  tone.addEventListener('change', savePref('defaultTone'));
  $('#pref-premium').addEventListener('change', savePref('premium', () => {
    S.prefs.learnedNoteLimit = 0;
    renderPremiumHint();
    if (!$('#state-ready').hidden) renderChannel();
  }));
  $('#pref-history').addEventListener('change', savePref('historyOn'));

  $('#export-btn').addEventListener('click', exportData);
  $('#delete-all-btn').addEventListener('click', deleteAll);
}

function renderSettings() {
  fillProfileForm($('#settings-profile-form'), S.me);

  const p = S.ai.provider;
  $$('input[name="engine"]').forEach(r => { r.checked = r.value === p; });
  S.pendingProvider = null;
  renderKeyBlock(p);
  $('#ai-instructions').value = S.ai.instructions || '';

  $('#pref-purpose').value = validPurpose(S.prefs.defaultPurpose);
  $('#pref-tone').value = S.prefs.defaultTone;
  $('#pref-premium').value = S.prefs.premium;
  $('#pref-history').checked = S.prefs.historyOn;
  renderPremiumHint();
}

function renderPremiumHint() {
  const n = S.prefs.learnedNoteLimit;
  $('#premium-hint').textContent = S.prefs.premium === 'auto'
    ? (n ? `LinkedIn's note box allowed ${n} characters last time.` : 'We check the real limit when you insert a note.')
    : '';
}

async function saveProfileFromSettings() {
  const form = $('#settings-profile-form');
  const data = readProfileForm(form);
  if (!data.name) { toast('Add your name first.', 'err'); $('[data-field="name"]', form).focus(); return; }
  S.me = { ...(S.me || {}), ...data, skipped: false };
  if (form.dataset.linkedinUrl) { S.me.linkedinUrl = form.dataset.linkedinUrl; delete form.dataset.linkedinUrl; }
  await store.set('me', S.me);
  toast('Profile saved. Your next drafts will use it.', 'ok');
  if (S.profile && !$('#state-ready').hidden) {
    S.facts = mergeFacts(buildFacts(S.profile, S.me), S.facts);
    renderFacts();
  }
}

function renderEngine() {
  const engine = engineInUse();
  const badge = $('#engine-badge');
  let label = 'Local drafts';
  if (engine === 'claude') {
    const m = PROVIDERS.claude.models.find(x => x.id === S.ai.models.claude);
    label = `Claude · ${m ? m.label.split(' —')[0] : S.ai.models.claude}`;
  } else if (engine === 'gemini') {
    label = S.ai.models.gemini ? `Gemini · ${S.ai.models.gemini.replace(/^gemini-/, '')}` : 'Gemini';
  }
  $('#engine-label').textContent = label;
  badge.classList.toggle('ai', engine !== 'local');
  $('#engine-foot').textContent = engine === 'local' ? 'Local drafts · free, on this device' : `Written by ${label} with your key`;
  if (S.profile && !$('#state-ready').hidden) renderContextField();
}

function pickEngine(p) {
  if (p === 'local') {
    S.ai.provider = 'local';
    S.pendingProvider = null;
    store.set('ai', S.ai);
    renderEngine();
    renderKeyBlock('local');
    toast('Using local drafts.');
    return;
  }
  if (S.ai.keys[p]) {
    S.ai.provider = p;
    S.pendingProvider = null;
    store.set('ai', S.ai);
    renderEngine();
    toast(`Drafts now use ${PROVIDERS[p].label}.`);
  } else {
    // Not active until a key is saved.
    S.pendingProvider = p;
  }
  renderKeyBlock(p);
}

async function renderKeyBlock(p) {
  const block = $('#key-block');
  block.hidden = p === 'local';
  if (p === 'local') return;
  const prov = PROVIDERS[p];
  $('#key-label').textContent = `${prov.vendor} API key`;
  $('#key-link').href = prov.keyUrl;
  $('#vendor-name').textContent = prov.vendor;
  const input = $('#key-input');
  input.value = S.ai.keys[p] || '';
  input.placeholder = prov.keyHint;
  input.type = 'password';
  const status = $('#key-status');
  status.className = 'key-status small';
  status.textContent = S.ai.keys[p]
    ? (S.ai.provider === p ? `Key saved. Drafts use ${prov.label}.` : 'Key saved.')
    : `Paste your key and press Test & save. ${p === 'gemini' ? 'Gemini keys are free to create.' : ''}`;
  await renderModels(p);
}

async function renderModels(p) {
  if (p === 'local') return;
  const sel = $('#model-select');
  sel.innerHTML = '';
  if (p === 'claude') {
    for (const m of PROVIDERS.claude.models) sel.add(new Option(m.label, m.id));
    sel.value = S.ai.models.claude || PROVIDERS.claude.models[0].id;
    return;
  }
  sel.add(new Option('Automatic — newest Flash model', ''));
  // Only ask Google for the model list while Settings is on screen.
  if (S.ai.keys.gemini && !S.geminiModels.length && !$('#view-settings').hidden) {
    try { S.geminiModels = await geminiModels(S.ai.keys.gemini); } catch (_) {}
  }
  for (const id of S.geminiModels) sel.add(new Option(id, id));
  sel.value = S.ai.models.gemini || '';
}

async function testAndSaveKey() {
  const p = S.pendingProvider || S.ai.provider;
  if (p === 'local') return;
  const key = $('#key-input').value.trim();
  const status = $('#key-status');
  if (!key) { status.textContent = 'Paste a key first.'; status.className = 'key-status small err'; return; }

  const warning = keyFormatWarning(p, key);
  const btn = $('#key-test-btn');
  btn.disabled = true;
  status.textContent = `${warning ? warning + ' ' : ''}Checking with ${PROVIDERS[p].label}…`;
  status.className = 'key-status small';
  try {
    await testKey(p, key, $('#model-select').value || (p === 'claude' ? PROVIDERS.claude.models[0].id : ''));
    await saveKey(p, key);
    const answered = p === 'gemini' ? lastGeminiModel(key) : '';
    status.textContent = `Key works. Drafts now use ${PROVIDERS[p].label}${answered ? ` (${answered} answered the test)` : ''}.`;
    status.className = 'key-status small ok';
    if (p === 'gemini') { S.geminiModels = []; await renderModels('gemini'); }
  } catch (err) {
    status.className = 'key-status small err';
    status.textContent = `${err.message} ${err.code === 'auth' && warning ? warning + ' ' : ''}`;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn-link';
    b.textContent = 'Save anyway';
    b.addEventListener('click', async () => {
      await saveKey(p, key);
      status.textContent = 'Saved without a successful test.';
      status.className = 'key-status small';
    });
    status.appendChild(b);
  } finally {
    btn.disabled = false;
  }
}

async function saveKey(p, key) {
  S.ai.keys[p] = key;
  S.ai.provider = p;
  S.pendingProvider = null;
  await store.set('ai', S.ai);
  renderEngine();
}

async function exportData() {
  const data = await store.exportAll();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `outreach-assistant-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Exported. API keys are left out of the file.');
}

async function deleteAll() {
  const ok = await modal({
    title: 'Delete all data?',
    body: '<p>This permanently removes your profile, API keys, drafts, history and settings from this device. It cannot be undone.</p>',
    actions: [{ label: 'Cancel', value: false }, { label: 'Delete everything', value: true, kind: 'danger' }]
  });
  if (!ok) return;
  await store.clearAll();
  location.reload();
}

// ═══════════════════════════════════════════════════════════════════════════
// Onboarding
// ═══════════════════════════════════════════════════════════════════════════
let obTone = 'friendly';

function wireOnboarding() {
  mountProfileForm($('#ob-profile-form'), 'ob', ['identity']);

  const goals = $('#ob-goals');
  for (const [k, label] of Object.entries(GOALS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.v = k;
    b.setAttribute('aria-pressed', 'false');
    b.textContent = label;
    b.addEventListener('click', () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')));
    goals.appendChild(b);
  }

  $('#ob-next').addEventListener('click', obNext);
  $('#ob-back').addEventListener('click', () => obStep(S.ob.step - 1));
  $('#ob-skip').addEventListener('click', async () => {
    S.me = { name: '', role: '', skipped: true, highlights: { skills: [], achievements: [], years: '' } };
    await store.set('me', S.me);
    $('#onboarding').hidden = true;
    toast('You can fill this in any time under Settings → About you.');
  });
  $('#ob-from-linkedin').addEventListener('click', () => {
    const d = profileToMe(S.profile);
    fillProfileForm($('#ob-profile-form'), { name: d.name, role: d.role, company: d.company, pitch: d.pitch });
    S.ob.highlights = { ...(S.ob.highlights || {}), skills: d.skills };
    S.ob.linkedinUrl = d.linkedinUrl;
    toast('Filled in from your LinkedIn profile. Edit anything that is off.');
  });
}

function openOnboarding() {
  obTone = S.prefs.defaultTone;
  renderObTone();
  $('#onboarding').hidden = false;
  obStep(1);
  updateObLinkedIn();
}

function renderObTone() {
  const seg = $('#ob-tone');
  seg.innerHTML = '';
  for (const [k, label] of Object.entries(TONES)) {
    seg.appendChild(radioButton(k, label, '', obTone === k, v => { obTone = v; renderObTone(); }));
  }
}

function updateObLinkedIn() {
  $('#ob-from-linkedin').hidden = !(S.profile && S.profile.connection.state === 'self');
}

function obStep(n) {
  S.ob.step = n;
  $$('.ob-step').forEach(s => { s.hidden = Number(s.dataset.step) !== n; });
  $$('.step-dot').forEach((d, i) => d.classList.toggle('on', i < n));
  $('#ob-back').hidden = n === 1;
  $('#ob-next').textContent = n === 3 ? 'Finish' : 'Continue';
  $('.ob-step:not([hidden]) input, .ob-step:not([hidden]) button.chip')?.focus();
}

async function obNext() {
  const form = $('#ob-profile-form');
  if (S.ob.step === 1) {
    const name = $('[data-field="name"]', form);
    if (!name.value.trim()) { name.focus(); toast('Add your name so messages can be signed.'); return; }
    return obStep(2);
  }
  if (S.ob.step === 2) return obStep(3);

  const identity = readProfileForm(form);
  const goals = $$('#ob-goals .chip[aria-pressed="true"]').map(b => b.dataset.v);
  S.me = {
    ...identity,
    contact: $('#ob-contact').value.trim(),
    goals,
    highlights: { skills: [], achievements: [], years: '', ...(S.ob.highlights || {}) },
    linkedinUrl: S.ob.linkedinUrl || '',
    skipped: false
  };
  S.prefs.defaultTone = obTone;
  S.prefs.defaultPurpose = GOAL_PURPOSE[goals[0]] || 'connect';
  await Promise.all([store.set('me', S.me), store.set('prefs', S.prefs)]);
  $('#onboarding').hidden = true;
  renderSettings();
  toast(S.profile ? "You're set. Draft your first message below." : "You're set. Open any LinkedIn profile to start.", 'ok');
  if (S.profile) {
    if (S.profile.connection.state === 'self') return;
    await loadDraft();
    renderReady();
  }
}
