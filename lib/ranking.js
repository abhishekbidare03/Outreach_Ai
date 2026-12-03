// lib/ranking.js — scores each draft with checks the user can see and verify,
// then nudges toward the style the user usually picks.

import { contextFacts } from './templates.js';

export const CLICHES = [
  /hope (this|my) (message|note|email) finds you well/i,
  /i came across your profile/i,
  /\bdelve\b/i,
  /\bthrilled\b/i,
  /\bsynerg(y|ies)\b/i,
  /\besteemed\b/i,
  /in today'?s fast[- ]paced/i,
  /\btestament to\b/i,
  /i am writing to/i,
  /\bleverage\b/i,
  /pick your brain/i,
  /touch base/i
];

export const PLACEHOLDER_RE = /\[(your [^\]]+)\]/i;

const ASK_RE = /\?|would you|are you open|open to|happy to|could you|would love to|can we|let me know|mind if/i;

const STOP = new Set(['about', 'their', 'there', 'these', 'those', 'which', 'would', 'could', 'should', 'share', 'excited', 'happy', 'thrilled', 'proud', 'today', 'where', 'while', 'being', 'after', 'before', 'with', 'from', 'that', 'this', 'your', 'have', 'work', 'team', 'years']);

const keyWords = (text) => (text.match(/[a-z0-9][a-z0-9+#.-]{3,}/g) || []).filter(w => !STOP.has(w));
const hasWord = (msg, w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.+#-]/g, '\\$&')}`).test(msg);

// Did the message actually use this fact? Checks the words that carry its meaning.
export function factUsed(fact, message) {
  const msg = message.toLowerCase();
  const t = (fact.text || '').replace(/["“”]/g, '').toLowerCase().trim();
  if (!t) return false;
  if (fact.kind === 'role') {
    // "AI Builder at Acme" or a headline "AI Builder | PyTorch": the company OR a word of the title counts.
    const [title, company] = t.split(/\s+at\s+/);
    if (company && msg.includes(company.split(/\s*[|·,]/)[0].trim())) return true;
    return keyWords(title.split(/\s*[|·]/)[0]).some(w => hasWord(msg, w));
  }
  if (fact.kind === 'opening' && /hiring|opening|looking for/i.test(msg) && !fact.isRole) return true;
  if (fact.kind === 'skills') return t.split(',').some(s => s.trim() && msg.includes(s.trim()));
  const words = keyWords(t);
  if (!words.length) return msg.includes(t);
  return words.filter(w => hasWord(msg, w)).length >= Math.min(2, words.length);
}

const FACT_REASON = {
  opening: 'Mentions their hiring post',
  role: 'References their current role',
  skills: 'Mentions their skills',
  past: 'Mentions their past company',
  education: 'Mentions their school',
  shared: 'Points out what you share',
  about: 'Draws on their About section'
};

// Only the fact part of the user's note counts — instructions ("keep it short") aren't meant to appear.
function contextUsed(message, context) {
  const facts = contextFacts(context);
  if (!facts) return false;
  const words = facts.toLowerCase().match(/[a-z0-9]{4,}/g) || [];
  if (!words.length) return false;
  const msg = message.toLowerCase();
  return words.filter(w => msg.includes(w)).length >= Math.min(2, words.length);
}

export function scoreVariant(v, ctx, prefs) {
  const msg = v.message || '';
  const limit = ctx.limits[v.style] || ctx.limits.hard;
  const reasons = [];
  const warnings = [];
  let score = 50;

  if (msg.length > ctx.limits.hard) {
    score -= 40;
    warnings.push(`Over LinkedIn's ${ctx.limits.hard}-character limit`);
  } else if (msg.length > limit) {
    score -= 8;
  } else {
    score += 10;
    if (ctx.channel === 'note') reasons.push(`Fits the ${ctx.limits.hard}-char note`);
  }

  if (ctx.channel !== 'note' && msg.length >= 250 && msg.length <= 650) {
    score += 6;
    reasons.push('Ideal length for a message');
  }

  if (contextUsed(msg, ctx.context)) { score += 12; reasons.push('Uses your context'); }

  let used = 0;
  for (const f of ctx.facts) {
    if (factUsed(f, msg)) {
      used++;
      if (used <= 2) { score += 8; if (used === 1) reasons.push(FACT_REASON[f.kind] || 'Personalised'); }
    }
  }
  if (!used && !contextUsed(msg, ctx.context)) warnings.push('Not personalised to them');

  if (ctx.firstName && msg.includes(ctx.firstName)) score += 4;

  const questions = (msg.match(/\?/g) || []).length;
  if (ASK_RE.test(msg)) { score += 8; reasons.push('Clear, easy ask'); }
  if (questions > 2) score -= 5;

  for (const re of CLICHES) {
    const m = msg.match(re);
    if (m) { score -= 12; warnings.push(`Sounds generic: “${m[0]}”`); }
  }

  if (PLACEHOLDER_RE.test(msg)) warnings.push(`Fill in ${msg.match(PLACEHOLDER_RE)[0]} before sending`);

  const sentences = msg.split(/[.!?]+\s/).filter(Boolean);
  const avgWords = msg.split(/\s+/).length / Math.max(1, sentences.length);
  if (avgWords > 28) score -= 6;

  // Preference: what this user usually picks.
  const counts = prefs.styleCounts || {};
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (total >= 3) {
    const share = (counts[v.style] || 0) / total;
    score += Math.round(14 * share);
    if (share >= 0.5) reasons.push('Matches the style you usually pick');
  }

  return { score, reasons: reasons.slice(0, 3), warnings };
}

export function rankVariants(variants, ctx, prefs) {
  return variants
    .map((v, i) => ({ ...v, ...scoreVariant(v, ctx, prefs), order: i }))
    .sort((a, b) => (b.score - a.score) || (a.order - b.order))
    .map((v, i) => ({ ...v, rank: i + 1 }));
}
