// lib/storage.js — the only place that touches chrome.storage.
// Everything lives in chrome.storage.local on this device. Nothing is synced.

const DEFAULTS = {
  // Who the user is. null until onboarding is finished.
  me: null,
  // AI engine. provider: 'local' | 'claude' | 'gemini'
  ai: {
    provider: 'local',
    keys:   { claude: '', gemini: '' },
    models: { claude: 'claude-haiku-5-5', gemini: '' },
    disclosed: { claude: false, gemini: false },
    instructions: ''        // standing writing preferences, used only by AI engines
  },
  prefs: {
    defaultPurpose: 'connect',
    defaultTone: 'friendly',
    premium: 'auto',        // 'auto' | 'yes' | 'no'
    learnedNoteLimit: 0,    // read from LinkedIn's note box when it is opened
    historyOn: true,
    styleCounts: { detailed: 0, balanced: 0, short: 0 }
  },
  history: [],
  drafts: {}
};

const MAX_HISTORY = 50;
const MAX_DRAFTS  = 30;

function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }

function merge(base, value) {
  if (Array.isArray(base) || base === null || typeof base !== 'object') return value ?? clone(base);
  const out = clone(base);
  for (const [k, v] of Object.entries(value || {})) {
    out[k] = (k in base) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])
      ? merge(base[k], v)
      : v;
  }
  return out;
}

export async function get(key) {
  const res = await chrome.storage.local.get(key);
  return merge(DEFAULTS[key], res[key]);
}

export async function set(key, value) {
  await chrome.storage.local.set({ [key]: value });
  return value;
}

export async function update(key, fn) {
  const next = await fn(await get(key));
  return set(key, next);
}

// ─── History ──────────────────────────────────────────────────────────────────
export async function addHistory(entry) {
  const prefs = await get('prefs');
  if (!prefs.historyOn) return;
  await update('history', list => {
    // A newer action on the same person replaces their older "drafted" entry.
    const rest = list.filter(e => e.profileUrl !== entry.profileUrl ||
      (e.status !== 'drafted' && e.message !== entry.message));
    return [{ id: crypto.randomUUID(), ...entry }, ...rest].slice(0, MAX_HISTORY);
  });
}

// Last time a message was actually copied or inserted for this person.
export async function lastContact(profileUrl) {
  if (!profileUrl) return null;
  const list = await get('history');
  return list.find(e => e.profileUrl === profileUrl && e.status !== 'drafted') || null;
}

// ─── Drafts (one per profile) ─────────────────────────────────────────────────
export async function getDraft(profileUrl) {
  if (!profileUrl) return null;
  const drafts = await get('drafts');
  return drafts[profileUrl] || null;
}

export async function saveDraft(profileUrl, draft) {
  if (!profileUrl) return;
  await update('drafts', drafts => {
    drafts[profileUrl] = { ...draft, updatedAt: Date.now() };
    const keys = Object.keys(drafts).sort((a, b) => drafts[b].updatedAt - drafts[a].updatedAt);
    for (const k of keys.slice(MAX_DRAFTS)) delete drafts[k];
    return drafts;
  });
}

// ─── Privacy ──────────────────────────────────────────────────────────────────
export async function exportAll({ includeKeys = false } = {}) {
  const data = await chrome.storage.local.get(null);
  if (!includeKeys && data.ai?.keys) data.ai = { ...data.ai, keys: { claude: '', gemini: '' } };
  return data;
}

export async function clearAll() {
  await chrome.storage.local.clear();
}

export function onChange(key, fn) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && key in changes) fn(merge(DEFAULTS[key], changes[key].newValue));
  });
}
