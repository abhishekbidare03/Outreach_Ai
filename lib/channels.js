// lib/channels.js — where the message goes, and how long it may be.

export const CHANNELS = {
  note:   { label: 'Connection note', short: 'Note',    hint: 'Sent with your invite' },
  dm:     { label: 'Direct message',  short: 'Message', hint: 'For people you are connected with' },
  inmail: { label: 'Message without connecting', short: 'InMail', hint: 'Open Profile or InMail — no invite needed' }
};

export const PURPOSES = {
  connect:     'Connect',
  job:         'Job',
  referral:    'Referral',
  hiring:      'Hiring',
  collaborate: 'Collaborate',
  followup:    'Follow-up',
  thanks:      'Thank you',
  custom:      'Custom'
};

export const TONES = { formal: 'Formal', friendly: 'Friendly', casual: 'Casual' };

export const STYLES = {
  detailed: 'Detailed',
  balanced: 'Balanced',
  short:    'Short & punchy'
};

// LinkedIn's connection-note limit: 300 with Premium, 200 without.
// When the note box has been opened we read its real maxLength and trust that over everything.
export function noteLimit(prefs) {
  if (prefs.learnedNoteLimit) return prefs.learnedNoteLimit;
  return prefs.premium === 'yes' ? 300 : 200;
}

// Character budget per style. `hard` is LinkedIn's own limit for the channel.
export function styleLimits(channel, prefs) {
  if (channel === 'note') {
    const n = noteLimit(prefs);
    return { detailed: n, balanced: Math.round(n * 0.8), short: Math.round(n * 0.55), hard: n };
  }
  if (channel === 'inmail') return { detailed: 900, balanced: 550, short: 300, hard: 1900 };
  return { detailed: 700, balanced: 450, short: 250, hard: 8000 };
}

// What LinkedIn actually lets you send to this person, per channel.
// Being "not connected" and "can't message" are different things: Open Profiles and
// InMail show a Message button to people who are not connected.
// Each entry: { ok: true | false, why }. Unavailable channels can still be drafted and copied.
export function channelOptions(conn) {
  const c = conn || {};
  const first = c.firstName || 'them';
  const connected = c.state === 'connected';
  const pending = c.state === 'pending';
  return {
    note: connected
      ? { ok: false, why: "You're already connected — no invite needed." }
      : pending
        ? { ok: false, why: 'Your invite is still pending, so LinkedIn won\'t take another note.' }
        : c.canConnect
          ? { ok: true, why: c.connectHidden ? 'Connect is under “More” on their profile — “Open it for me” can find it.' : 'Sent along with your connection invite.' }
          : c.maybeConnectInMore
            ? { ok: true, maybe: true, why: 'Connect is probably under “More” on their profile — “Open it for me” will check.' }
            : { ok: false, why: `No Connect button on ${first}'s profile — they may only allow Follow.` },
    dm: connected
      ? { ok: true, why: 'You\'re connected, so you can message freely.' }
      : pending
        ? { ok: false, why: `Available once ${first} accepts your invite — draft it now, copy it, and send it after they accept.` }
        : { ok: false, why: 'Direct messages are for 1st-degree connections.' },
    inmail: connected
      ? { ok: false, why: 'You\'re connected — use Message instead.' }
      : c.canMessage
        ? { ok: true, why: `${first} has a Message button — you can write without connecting (Open Profile or InMail).` }
        : { ok: false, why: `${first} has no Message button for you. InMail needs Premium.` }
  };
}

export function defaultChannel(conn) {
  if (!conn) return 'note';
  if (conn.state === 'connected') return 'dm';
  const opts = channelOptions(conn);
  if (opts.inmail.ok) return 'inmail'; // a Message button beats a 200-character note
  if (opts.note.ok) return 'note';
  // Invite pending and no Message button: prepare the message for after they accept.
  return conn.state === 'pending' ? 'dm' : 'note';
}

export function connectionLabel(conn) {
  if (!conn) return 'Unknown';
  const deg = conn.degree ? `${conn.degree}-degree` : '';
  switch (conn.state) {
    case 'connected':     return deg ? `${deg} · Connected` : 'Connected';
    case 'pending':       return 'Invite pending';
    case 'not_connected': return deg ? `${deg} · Not connected` : 'Not connected';
    case 'self':          return 'Your profile';
    default:              return 'Connection unknown';
  }
}
