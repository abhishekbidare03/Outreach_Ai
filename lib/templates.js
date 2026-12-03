// lib/templates.js — the free, offline writer. No network calls.
// Writes three drafts (detailed / balanced / short) from phrase banks.
// A new seed on every click means "Regenerate" really gives new wording.

// The compose box takes facts and/or instructions. Only an AI can follow instructions,
// so the offline writer keeps the fact sentences and leaves instructions out —
// "Keep it short" must never end up inside someone's message.
const INSTRUCTION_RE = /^(?:please\s+)?(?:make|keep|write|use|don'?t|do not|never|always|avoid|start|begin|end|finish|mention|include|add|be|sound|say|ask|shorter|longer|more|less|no|without|limit|tone|format|tell (?:him|her|them)|sign off)\b|\b(?:\d+|one|two|three|few)\s+(?:sentences?|lines?|words|paragraphs?)\b|\bemojis?\b|\b(?:the )?(?:tone|draft) (?:should|must)\b/i;

export function looksLikeInstruction(sentence) {
  return INSTRUCTION_RE.test((sentence || '').trim());
}

function splitSentences(text) {
  return ((text || '').match(/[^.!?\n]+[.!?]*/g) || []).map(s => s.trim()).filter(Boolean);
}

export function contextFacts(text) {
  return splitSentences(text).filter(s => !looksLikeInstruction(s)).join(' ');
}

export function contextInstructions(text) {
  return splitSentences(text).filter(looksLikeInstruction);
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const article = (w) => (/^[aeiou]/i.test(w || '') ? 'an' : 'a');
const lcFirst = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s);
const ucFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const sentence = (s) => {
  s = (s || '').trim();
  if (!s) return '';
  return /[.!?]$/.test(s) ? ucFirst(s) : ucFirst(s) + '.';
};

const GREETINGS = {
  formal:   ['Hello {n},', 'Dear {n},'],
  friendly: ['Hi {n},', 'Hi {n},', 'Hello {n},'],
  casual:   ['Hey {n},', 'Hi {n}!', 'Hey {n} —']
};

const SIGNOFFS = { formal: 'Kind regards,', friendly: 'Best,', casual: 'Cheers,' };

// One line per fact kind. {t} is the fact text the user approved.
const HOOKS = {
  opening: {
    role:    ["I saw you're hiring for {t}.", 'I saw your recent post about the {t} opening.', "I noticed you're looking for {t}."],
    generic: ['I saw your recent post about openings on your team.', "I noticed you're hiring on your team."]
  },
  role:      ['Your work as {t} caught my attention.', 'I have been reading about your work as {t}.', 'Your role as {t} stood out to me.'],
  skills:    ['Your background in {t} stood out.', 'Your experience with {t} caught my eye.'],
  past:      ['I noticed your earlier experience — {t}.', 'Your path ({t}) caught my eye.'],
  education: ['I saw you studied at {t}.', 'I noticed you are a {t} alum.'],
  shared:    ['{t}.'],
  about:     []
};

const ASKS = {
  connect: {
    formal:   ['I would welcome the chance to connect.', 'It would be great to stay in touch and learn from your work.'],
    friendly: ["I'd love to connect and learn from your work.", "Would be great to connect and swap notes."],
    casual:   ["Would love to connect!", "Let's connect — always good to know more people doing this kind of work."]
  },
  job: {
    formal:   ['I am exploring roles on your team and would value 15 minutes of your time to learn more.', 'Would you be open to a brief conversation about opportunities on your team?'],
    friendly: ["I'm exploring roles on your team — would you be open to a quick 15-minute chat?", "Would you be open to a short call about openings on your team?"],
    casual:   ["I'm looking at roles on your team — up for a quick chat sometime?", "Any chance you'd be up for a 15-minute chat about your team?"]
  },
  referral: {
    formal:   ['If you feel my background is a fit, I would be grateful for a referral or any guidance on the process.', 'Would you be open to sharing advice on the role, or referring me if you think I am a fit?'],
    friendly: ["If you think I'd be a fit, would you be open to referring me? Happy to send details.", "Would you be open to a quick chat about the role — and a referral if it feels right?"],
    casual:   ["If it feels right, would you be up for referring me? Happy to share my resume.", "Mind if I ask a couple of questions about the role — and maybe a referral if I fit?"]
  },
  collaborate: {
    formal:   ['I believe there may be a meaningful way for us to work together and would welcome a short conversation.', 'Would you be open to a brief call to explore a collaboration?'],
    friendly: ["I think there's a real chance to work together — open to a quick call?", "Would you be up for a short call to explore working together?"],
    casual:   ["Feels like we could build something together — up for a quick call?", "Want to jump on a quick call and see if there's something we could do together?"]
  },
  // Recruiting them: the sender has an opening. Without a note, the ask itself says so.
  hiring: {
    formal:   ['We have an opening on our team that closely matches your background. Would you be open to a short conversation about it?', 'I am hiring for a role that seems well suited to your experience — would you be interested in hearing more?'],
    friendly: ["We have an opening that looks like a great fit for your background — would you be open to hearing more?", "I'm hiring for a role that seems right up your street. Interested in a quick chat about it?"],
    casual:   ["We've got an opening that feels made for you — interested in hearing more?", "I'm hiring for a role that looks like a great fit for you. Up for a quick chat?"]
  },
  // Same, when the user's note already describes the role.
  hiringNoted: {
    formal:   ['Would you be open to a short conversation to learn more about it?', 'If this is of interest, I would be glad to share the details.'],
    friendly: ["Would you be open to hearing more about it?", "Interested? Happy to share the details."],
    casual:   ["Interested? Happy to send the details.", "Up for a quick chat about it?"]
  },
  followup: {
    formal:   ['I wanted to follow up on my earlier note and see whether you had a chance to consider it.', 'Following up on my previous message — I would welcome your thoughts when convenient.'],
    friendly: ["Just following up on my last note — would love to hear your thoughts when you have a minute.", "Circling back on my earlier message — any thoughts?"],
    casual:   ["Quick nudge on my last note — any thoughts?", "Bumping this up in case it got buried!"]
  },
  thanks: {
    formal:   ['Thank you for your time and insight — I truly appreciate it.', 'I wanted to thank you for your help; it made a real difference.'],
    friendly: ["Thanks so much for your time — it really helped.", "Just wanted to say thank you — I really appreciated it."],
    casual:   ["Thanks a ton — really appreciated it!", "Huge thanks — that really helped."]
  },
  custom: {
    formal:   ['I would welcome the chance to connect.'],
    friendly: ["I'd love to connect."],
    casual:   ["Would love to connect!"]
  }
};

function pick(list, r) { return list[Math.floor(r() * list.length) % list.length]; }
function fill(tpl, t) { return tpl.replace('{t}', t); }

// A second detail reads as an add-on ("I also noticed…"), never a second "caught my eye".
const SECOND_HOOKS = {
  role:      'I also noticed your role as {t}.',
  skills:    'I also noticed your experience with {t}.',
  past:      'I also noticed your earlier experience — {t}.',
  education: 'I also noticed you studied at {t}.',
  shared:    '{t}, too.'
};

// "Go, Kafka, Redis" → "Go, Kafka and Redis"
const listText = (t) => t.replace(/,\s*([^,]+)$/, ' and $1');

function hookLine(fact, r, second = false) {
  if (!fact) return '';
  if (second) {
    const tpl = SECOND_HOOKS[fact.kind];
    return tpl ? fill(tpl, fact.kind === 'skills' ? listText(fact.text) : fact.text) : '';
  }
  if (fact.kind === 'skills') return fill(pick(HOOKS.skills, r), listText(fact.text));
  if (fact.kind === 'opening') {
    // A role name reads naturally in the sentence; a raw post sentence never gets quoted back.
    return fact.isRole || fact.edited
      ? fill(pick(HOOKS.opening.role, r), fact.text.replace(/[.!?]+$/, ''))
      : pick(HOOKS.opening.generic, r);
  }
  const bank = HOOKS[fact.kind];
  return bank && bank.length ? fill(pick(bank, r), fact.text) : '';
}

function introLine(me, size) {
  if (!me?.role) return '';
  const at = me.company ? ` at ${me.company}` : '';
  const base = `I'm ${article(me.role)} ${me.role}${at}`;
  const pitch = (me.pitch || '').trim().replace(/[.!]+$/, '');
  if (size === 'short' || !pitch) return `${base}.`;
  // "I turn data into…" reads best as its own sentence; "Turning data into…" joins with a dash.
  return /^(i|i'm|i've|my)\b/i.test(pitch) ? `${base}. ${ucFirst(pitch)}.` : `${base} — ${lcFirst(pitch)}.`;
}

function highlightLine(me) {
  const a = me?.highlights?.achievements?.[0];
  if (a) return `Most recently I ${lcFirst(a.replace(/^i\s+/i, '').replace(/[.!]+$/, ''))}.`;
  const skills = me?.highlights?.skills?.slice(0, 3);
  if (skills?.length) return `My focus is ${skills.join(', ')}.`;
  return '';
}

// Assemble pieces, then drop optional pieces until it fits the limit.
function assemble(parts, limit) {
  const order = ['highlight', 'hook2', 'intro', 'contact', 'signoff', 'hook', 'context'];
  const active = { ...parts };
  const build = () => {
    const body = [active.hook, active.hook2, active.context, active.intro, active.highlight]
      .filter(Boolean).join(' ');
    const blocks = [active.greet, body, active.ask, [active.signoff, active.contact].filter(Boolean).join('\n')]
      .filter(Boolean);
    return blocks.join(parts.compact ? '\n' : '\n\n').trim();
  };
  let text = build();
  for (const key of order) {
    if (text.length <= limit) break;
    if (key === 'hook' && parts.hookAlts?.length) {
      // Swap in a shorter personal detail before giving up on personalisation.
      for (const alt of [...parts.hookAlts].sort((a, b) => a.length - b.length)) {
        active.hook = alt;
        text = build();
        if (text.length <= limit) break;
      }
      if (text.length <= limit) break;
    }
    if (active[key]) { active[key] = ''; text = build(); }
  }
  if (text.length > limit) {
    // Last resort: cut at the last full sentence that fits.
    const cut = text.slice(0, limit);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    text = end > 40 ? cut.slice(0, end + 1) : cut.slice(0, limit - 1).trimEnd() + '…';
  }
  return text;
}

// `avoid`: messages already shown, so "Draft again" never repeats one if another wording exists.
export function localVariants(ctx, seed = Date.now(), avoid = []) {
  const tries = Array.from({ length: 8 }, (_, i) => draftSet(ctx, seed + i * 7919));
  return tries[0].map((v, i) => tries.map(set => set[i]).find(x => !avoid.includes(x.message)) || v);
}

function draftSet(ctx, seed) {
  const r = rng(seed);
  const { me, firstName, facts, purpose, tone, context, channel, limits } = ctx;
  const n = firstName || 'there';
  const isNote = channel === 'note';
  const greet = pick(GREETINGS[tone] || GREETINGS.friendly, r).replace('{n}', n);
  let asks = (ASKS[purpose] || ASKS.connect)[tone] || ASKS.connect.friendly;

  // Strongest personal detail first: their opening, shared ground, then the rest.
  const ranked = [...facts].sort((a, b) => weight(b) - weight(a));
  // "Applying for the X role" → "I'm applying for the X role."
  const noteFacts = contextFacts(context).replace(/^([A-Z][a-z]+ing)\b/, (w) => `I'm ${w.toLowerCase()}`);
  const ctxLine = sentence(noteFacts);
  // Hiring: once the note describes the role, the ask shouldn't announce the opening again.
  if (purpose === 'hiring' && ctxLine) asks = ASKS.hiringNoted[tone] || ASKS.hiringNoted.friendly;

  const signoff = isNote ? '' : `${SIGNOFFS[tone] || 'Best,'}\n${me?.name || ''}`.trim();
  const needsContact = !isNote && ['job', 'referral', 'hiring', 'collaborate'].includes(purpose);
  const contact = needsContact ? (me?.contact || '[your email / phone]') : '';

  const hookAlts = ranked.slice(1, 4).map(f => hookLine(f, r)).filter(Boolean);

  const detailed = assemble({
    greet,
    hook: hookLine(ranked[0], r),
    hookAlts,
    hook2: ctxLine ? '' : hookLine(ranked[1], r, true),
    context: ctxLine,
    intro: introLine(me, 'long'),
    highlight: highlightLine(me),
    ask: pick(asks, r),
    signoff,
    contact,
    compact: isNote
  }, limits.detailed);

  const balanced = assemble({
    greet,
    hook: ctxLine ? '' : hookLine(ranked[0], r),
    hookAlts,
    context: ctxLine,
    intro: introLine(me, 'short'),
    ask: pick(asks, r),
    signoff,
    compact: isNote
  }, limits.balanced);

  const shortAsk = pick(asks, r);
  const short = assemble({
    greet,
    hook: ctxLine ? '' : hookLine(ranked[0], r),
    context: ctxLine,
    ask: shortAsk,
    signoff: isNote ? '' : (me?.name ? `— ${me.name.split(' ')[0]}` : ''),
    compact: true
  }, limits.short);

  return [
    { style: 'detailed', message: detailed },
    { style: 'balanced', message: balanced },
    { style: 'short', message: short }
  ];
}

function weight(f) {
  return { opening: 6, shared: 5, role: 3, skills: 2, past: 1, education: 1 }[f.kind] || 0;
}
