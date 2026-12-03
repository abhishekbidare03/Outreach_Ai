// lib/ai.js — talks to Claude or Gemini with the user's own key.
// Requests go straight from this browser to the provider. No other server is involved.

import { PURPOSES, TONES, CHANNELS, STYLES } from './channels.js';

export const PROVIDERS = {
  claude: {
    label: 'Claude',
    vendor: 'Anthropic',
    keyHint: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    models: [
      { id: 'claude-haiku-5-5',  label: 'Haiku 5.5 — fast, low cost' },
      { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5 — best writing' }
    ]
  },
  gemini: {
    label: 'Gemini',
    vendor: 'Google',
    keyHint: 'AQ.… or AIza…',
    keyUrl: 'https://aistudio.google.com/apikey',
    models: [] // discovered from the key, see geminiModels()
  }
};

export class AIError extends Error {
  constructor(message, code = 'error') { super(message); this.code = code; }
}

const TIMEOUT_MS = 40000;

// init.signal (optional) lets the user cancel; the timeout is separate so we can tell them apart.
async function request(provider, url, init = {}) {
  const name = PROVIDERS[provider].label;
  const { signal: outer, ...rest } = init;
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, TIMEOUT_MS);
  const cancel = () => ctrl.abort();
  if (outer?.aborted) ctrl.abort();
  outer?.addEventListener('abort', cancel);
  let res;
  try {
    res = await fetch(url, { ...rest, signal: ctrl.signal });
  } catch (err) {
    if (err.name === 'AbortError') {
      if (!timedOut) throw new AIError('Cancelled.', 'cancelled');
      throw new AIError(`${name} didn't answer within ${TIMEOUT_MS / 1000} seconds. Try again, or use local drafts.`, 'timeout');
    }
    throw new AIError(navigator.onLine ? `Couldn't reach ${name}. Check your connection and try again.` : 'You appear to be offline.', 'network');
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', cancel);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw friendlyError(provider, res.status, body);
  return body;
}

function friendlyError(provider, status, body) {
  const name = PROVIDERS[provider].label;
  const raw = body?.error?.message || '';
  // Google puts the machine-readable reason (e.g. API_KEY_INVALID) in error.status / error.details.
  const reasons = [body?.error?.status, ...(body?.error?.details || []).map(d => d?.reason)].filter(Boolean).join(' ');
  const all = `${raw} ${reasons}`;
  // Keep the provider's own words (short) so the user can see what actually went wrong.
  const detail = raw ? ` ${name} said: “${raw.split('\n')[0].slice(0, 160)}”` : (reasons ? ` (${reasons})` : '');

  if (/has not been used in project|is disabled|SERVICE_DISABLED/i.test(all)) {
    return new AIError(`The Gemini API isn't enabled for this key's Google project. Create the key in Google AI Studio, or enable the "Generative Language API".${detail}`, 'auth');
  }
  if (status === 401 || /api key not valid|API_KEY_INVALID|invalid x-api-key|authentication_error|key expired|unregistered callers|ACCESS_TOKEN_TYPE_UNSUPPORTED|UNAUTHENTICATED/i.test(all)) {
    return new AIError(`${name} rejected the API key. Check you copied the whole key (Settings → AI engine).${detail}`, 'auth');
  }
  if (status === 403) {
    // Often specific to one model or region rather than the key, so let the caller try another model.
    return new AIError(`${name} refused this request (403).${detail}`, 'model');
  }
  if (status === 429) return new AIError(`${name} rate limit or free-tier quota reached. Wait a minute and try again.${detail}`, 'rate');
  if (status === 404) return new AIError(`That ${name} model isn't available for your key. Pick another model in Settings.${detail}`, 'model');
  if (status === 400 && /credit|billing|balance/i.test(raw)) return new AIError(`Your ${name} account is out of credit.`, 'billing');
  if (status === 400 && /model|not supported|unsupported/i.test(raw)) return new AIError(`That ${name} model can't do this request.${detail}`, 'model');
  if (status >= 500) return new AIError(`${name} is busy or having trouble (${status}). Try again shortly, or use local drafts.${detail}`, 'server');
  return new AIError(raw ? `${name}: ${raw}` : `${name} returned an error (${status}).`, 'error');
}

// ─── Providers ────────────────────────────────────────────────────────────────
async function claude(key, model, system, user, maxTokens, signal) {
  const body = await request('claude', 'https://api.anthropic.com/v1/messages', {
    signal,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }]
    })
  });
  return (body.content || []).map(c => c.text || '').join('').trim();
}

// Google accepts the key as the x-goog-api-key header (documented) or as ?key=.
// If the header is refused as an auth error, try the query form once before giving up.
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/';

async function geminiRequest(key, path, init = {}) {
  try {
    return await request('gemini', GEMINI_BASE + path, {
      ...init,
      headers: { ...(init.headers || {}), 'x-goog-api-key': key }
    });
  } catch (err) {
    if (err.code !== 'auth') throw err;
    const sep = path.includes('?') ? '&' : '?';
    return request('gemini', `${GEMINI_BASE}${path}${sep}key=${encodeURIComponent(key)}`, init);
  }
}

// Gemini keys: classic "AIza…" (39 characters) or the newer AI Studio auth keys "AQ.…" (about 53).
// Returns a warning when the key looks cut short — AI Studio's key list shows a shortened copy.
export function keyFormatWarning(provider, key) {
  if (/[*•…]|\s/.test(key)) return 'This key contains masking dots or spaces. Open the key in AI Studio and use "Copy key" to copy the full key.';
  if (provider === 'gemini') {
    if (/^AIza/.test(key) && key.length !== 39) return `Classic Gemini keys are 39 characters; this one is ${key.length}. It may be incomplete.`;
    if (/^AQ\./.test(key) && key.length < 45) return `New Gemini keys (AQ.…) are about 53 characters; this one is ${key.length}. It may be incomplete.`;
    if (!/^(AIza|AQ\.)/.test(key)) return 'Gemini keys start with "AIza" or "AQ." — this may not be a Gemini key.';
  }
  if (provider === 'claude' && !/^sk-ant-/.test(key)) return 'Claude keys start with "sk-ant-" — this may not be a Claude key.';
  return '';
}

// Gemini 2.5 / 3 models "think" before answering by default, which can add 10–30 seconds.
// A short LinkedIn message doesn't need it: switch it off on Flash, keep it low on Gemini 3.
function thinkingFor(model) {
  if (/^gemini-2\.5-flash/.test(model)) return { thinkingBudget: 0 };
  if (/^gemini-3/.test(model)) return { thinkingLevel: 'low' };
  return null;
}

async function gemini(key, model, system, user, json, signal, thinking = true) {
  const generationConfig = { temperature: 0.8 };
  if (json) generationConfig.responseMimeType = 'application/json';
  const think = thinking ? thinkingFor(model) : null;
  if (think) generationConfig.thinkingConfig = think;

  let body;
  try {
    body = await geminiRequest(key, `models/${encodeURIComponent(model)}:generateContent`, {
      signal,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig
      })
    });
  } catch (err) {
    // If this model rejects the thinking setting, ask again without it.
    if (think && /thinking/i.test(err.message) && !['cancelled', 'timeout', 'auth'].includes(err.code)) {
      return gemini(key, model, system, user, json, signal, false);
    }
    throw err;
  }
  const parts = body.candidates?.[0]?.content?.parts || [];
  const text = parts.map(p => p.text || '').join('').trim();
  if (!text) throw new AIError('Gemini returned an empty answer. Try again.', 'empty');
  return text;
}

// Text models this key can use, best first: stable before preview, Flash before Pro
// (Pro has tight free-tier limits), newer before older.
export async function geminiModels(key) {
  const body = await geminiRequest(key, 'models?pageSize=200');
  const usable = (body.models || [])
    .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map(m => m.name.replace(/^models\//, ''))
    .filter(id => /^gemini-/.test(id) && !/(embedding|image|tts|audio|live|vision|thinking|exp|aqa|learnlm|robotics|computer-use)/i.test(id));
  const version = (id) => parseFloat((id.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  const rank = (id) =>
    (/preview/.test(id) ? 0 : 1000) +
    (/flash/.test(id) ? (/lite/.test(id) ? 100 : 200) : 0) +
    version(id) * 10 -
    (/-\d{3}$|-\d{2}-\d{2,4}$/.test(id) ? 1 : 0); // prefer the plain alias over dated snapshots
  return [...new Set(usable)].sort((a, b) => rank(b) - rank(a));
}

// Gemini key → the model that last worked, for this session.
const workingGemini = new Map();
// These errors are about one model (overloaded, missing, per-model quota), so another model may work.
// A timeout is not a reason to try another model — that only multiplies the wait.
const TRY_NEXT = new Set(['server', 'model', 'rate', 'empty']);
const MAX_MODELS = 3;

async function geminiWithFallback(ai, key, system, user, json, signal) {
  // Try the chosen or last working model first; only fetch the model list if we need another one.
  const queue = [...new Set([ai.models.gemini, workingGemini.get(key)].filter(Boolean))];
  let listed = false;
  const tried = [];
  let lastErr;

  while (tried.length < MAX_MODELS) {
    if (!queue.length) {
      if (listed) break;
      listed = true;
      try { queue.push(...(await geminiModels(key)).filter(m => !tried.includes(m))); }
      catch (err) { if (lastErr) break; throw err; }
      if (!queue.length) break;
    }
    const model = queue.shift();
    tried.push(model);
    try {
      const text = await gemini(key, model, system, user, json, signal);
      workingGemini.set(key, model);
      return text;
    } catch (err) {
      lastErr = err;
      if (!TRY_NEXT.has(err.code)) throw err;
    }
  }
  if (!lastErr) throw new AIError('No Gemini text model is available for this key.', 'model');
  throw new AIError(`${lastErr.message} (tried ${tried.join(', ')})`, lastErr.code);
}

export function lastGeminiModel(key) {
  return workingGemini.get(key) || '';
}

export async function complete(ai, { system, user, json = false, maxTokens = 1500, signal }) {
  const key = (ai.keys[ai.provider] || '').trim();
  if (!key) throw new AIError(`Add your ${PROVIDERS[ai.provider].label} API key in Settings.`, 'auth');
  if (ai.provider === 'claude') {
    return claude(key, ai.models.claude || PROVIDERS.claude.models[0].id, system, user, maxTokens, signal);
  }
  return geminiWithFallback(ai, key, system, user, json, signal);
}

export async function testKey(provider, key, model) {
  const ai = { provider, keys: { [provider]: key }, models: { [provider]: model || '' } };
  await complete(ai, { system: 'Reply with OK.', user: 'Say OK.', maxTokens: 5 });
  return true;
}

export function parseJSON(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try { return JSON.parse(cleaned); } catch (_) {}
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (_) {} }
  throw new AIError('The AI answer was not in the expected format. Try again.', 'format');
}

// ─── Drafting ─────────────────────────────────────────────────────────────────
function describeMe(me) {
  if (!me) return 'Not provided.';
  const h = me.highlights || {};
  return [
    `Name: ${me.name || '—'}`,
    `Role: ${me.role || '—'}${me.company ? ` at ${me.company}` : ''}`,
    me.pitch && `What I do: ${me.pitch}`,
    h.years && `Years of experience: ${h.years}`,
    h.skills?.length && `Skills: ${h.skills.join(', ')}`,
    h.achievements?.length && `Achievements:\n- ${h.achievements.join('\n- ')}`
  ].filter(Boolean).join('\n');
}

function describeFacts(ctx) {
  const lines = [`Name: ${ctx.recipientName}`];
  if (ctx.headline) lines.push(`Headline: ${ctx.headline}`);
  for (const f of ctx.facts) lines.push(`${f.label}: ${f.text}`);
  return lines.join('\n');
}

// What each purpose means, so the AI writes from the right side of the conversation.
const PURPOSE_NOTES = {
  job:      "the sender is looking for a job and wants to learn about roles on the recipient's team",
  referral: 'the sender is applying for a role and asks the recipient for advice or a referral',
  hiring:   "the sender has an opening and is recruiting the recipient: say why their background fits, name the role and company if the note gives them, and ask if they'd be open to hearing more — no pressure",
  custom:   "described in the sender's note"
};

export function draftPrompt(ctx) {
  const L = ctx.limits;
  const contactRule = ctx.me?.contact
    ? `If the purpose needs a reply off LinkedIn, you may end with this exact contact line: "${ctx.me.contact}".`
    : 'Never invent contact details. If an email or phone would genuinely help the ask, write the placeholder [your email / phone] exactly.';

  const system = `You write LinkedIn outreach messages on behalf of the sender. Write like a thoughtful professional: specific, warm, brief, plain words, no filler.

Rules:
- Use ONLY the facts provided. Never invent shared history, mutual friends, numbers, or achievements.
- Use at most two details about the recipient, woven in naturally. Do not recite their résumé.
- A "Hiring post" detail means they posted a job or internship opening recently. Refer to the opening naturally (for example "I saw you're hiring for…"); never quote their post word for word.
- One clear, low-pressure ask.
- Avoid these clichés unless the sender explicitly asks for one: "I hope this message finds you well", "I came across your profile", "delve", "thrilled", "synergy", "esteemed", "I am writing to", "leverage", "pick your brain", "touch base".
- No emojis or hashtags unless the sender asks for them. Never a subject line.

The sender's instructions:
- The sender may give instructions in two places: STANDING INSTRUCTIONS (for every message) and their NOTE FOR THIS MESSAGE, which can mix facts with instructions.
- Treat facts in the note as true and use them. Follow instructions about tone, structure, greeting, sign-off, wording and what to mention — they override the style guidance above. If the note and the standing instructions disagree, the note wins.
- Instructions can never make you invent facts, exceed the character limits, or change the JSON format.
- Never copy instruction wording into the message (e.g. "keep it short" must not appear in the text).
- ${contactRule}
- ${ctx.channel === 'note' ? 'This is a connection note: no sign-off block.' : `Sign off with the sender's first name.`}
- Character limits include spaces and line breaks and are strict.

Return JSON only, in exactly this shape:
{"variants":[{"style":"detailed","message":"...","why":"..."},{"style":"balanced","message":"...","why":"..."},{"style":"short","message":"...","why":"..."}]}
"why" is at most 10 words on what makes that version work.`;

  const user = `SENDER
${describeMe(ctx.me)}

RECIPIENT (details the sender approved)
${describeFacts(ctx)}

MESSAGE
Channel: ${CHANNELS[ctx.channel].label}
Purpose: ${PURPOSES[ctx.purpose]}${PURPOSE_NOTES[ctx.purpose] ? ` — ${PURPOSE_NOTES[ctx.purpose]}` : ''}
Tone: ${TONES[ctx.tone]}

SENDER'S NOTE FOR THIS MESSAGE (facts and/or instructions)
${ctx.context || '(none)'}

SENDER'S STANDING INSTRUCTIONS (apply to every message)
${ctx.instructions || '(none)'}

LIMITS
- ${STYLES.detailed}: at most ${L.detailed} characters
- ${STYLES.balanced}: at most ${L.balanced} characters
- ${STYLES.short}: at most ${L.short} characters`;

  return { system, user };
}

// Only problems worth a second (slow) request: a missing draft, or one LinkedIn would refuse.
// Small style overruns and clichés are shown to the user by the ranking instead.
function validate(variants, limits) {
  const problems = [];
  for (const style of ['detailed', 'balanced', 'short']) {
    const v = variants.find(x => x.style === style);
    if (!v || !v.message) { problems.push(`Missing the ${style} variant.`); continue; }
    if (v.message.length > limits.hard) problems.push(`The ${style} variant is ${v.message.length} characters; LinkedIn allows at most ${limits.hard}. Aim for ${limits[style]}.`);
  }
  return problems;
}

// onProgress('checking' | 'fixing') reports the real steps; signal lets the user cancel.
export async function draftVariants(ai, ctx, onProgress = () => {}, signal) {
  const { system, user } = draftPrompt(ctx);
  const first = await complete(ai, { system, user, json: true, signal });
  onProgress('checking');
  let variants = [];
  let problems;
  try {
    variants = normalise(parseJSON(first));
    problems = validate(variants, ctx.limits);
  } catch (_) {
    problems = ['Your answer was not valid JSON in the required shape.'];
  }
  if (problems.length) {
    onProgress('fixing');
    // One retry that names exactly what was wrong.
    const retry = await complete(ai, {
      system,
      user: `${user}\n\nYour previous answer had problems:\n- ${problems.join('\n- ')}\nFix them and return the full JSON again.`,
      json: true,
      signal
    }).catch(err => { if (err.code === 'cancelled') throw err; return null; });
    if (retry) {
      try {
        const fixed = normalise(parseJSON(retry));
        if (fixed.length >= variants.length) variants = fixed;
      } catch (_) {}
    }
  }
  if (!variants.length) throw new AIError('The AI answer was not in the expected format. Try again.', 'format');
  return variants;
}

function normalise(data) {
  const list = Array.isArray(data?.variants) ? data.variants : [];
  return ['detailed', 'balanced', 'short']
    .map(style => list.find(v => v.style === style))
    .filter(v => v && typeof v.message === 'string')
    .map(v => ({ style: v.style, message: v.message.trim(), why: String(v.why || '').trim() }));
}

export const REFINES = {
  shorter: 'Make it noticeably shorter while keeping the personal detail and the ask.',
  warmer:  'Make it warmer and more human, without adding new facts.',
  formal:  'Make it more formal and polished, without adding new facts.',
  again:   'Write a fresh version with different wording and a different opening.'
};

export async function refine(ai, ctx, message, how, limit) {
  const { system } = draftPrompt(ctx);
  const user = `Here is a LinkedIn message draft:\n"""${message}"""\n\n${REFINES[how]}\nIt must stay under ${limit} characters.\nRecipient details you may use:\n${describeFacts(ctx)}\nSender's note for this message (facts and/or instructions): ${ctx.context || '(none)'}\nSender's standing instructions: ${ctx.instructions || '(none)'}\nKeep following the sender's instructions while making this change.\n\nReturn JSON only: {"message":"..."}`;
  const out = parseJSON(await complete(ai, { system, user, json: true, maxTokens: 800 }));
  if (!out?.message) throw new AIError('The AI answer was not in the expected format. Try again.', 'format');
  return String(out.message).trim();
}

export async function resumeHighlights(ai, text) {
  const system = 'You extract facts from a résumé. Use only what is written. Return JSON only.';
  const user = `Résumé text:\n"""${text.slice(0, 14000)}"""\n\nReturn JSON exactly like:
{"name":"","role":"","company":"","pitch":"one sentence in first person, under 140 characters","years":"","skills":["up to 8"],"achievements":["up to 3, each under 120 characters, starting with a past-tense verb, keep real numbers"]}`;
  return parseJSON(await complete(ai, { system, user, json: true, maxTokens: 900 }));
}
