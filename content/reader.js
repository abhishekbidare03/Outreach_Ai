'use strict';

// content/reader.js — reads the LinkedIn profile that is open in this tab.
// Read-only: it never clicks, scrolls or changes the page unless the user asks
// for "Load more details" in the panel.
//
// LinkedIn ships several page layouts at once and renames its CSS classes often,
// so nothing here depends on class names. We anchor on what the user can see:
// the person's name (also in the tab title), section headings, and button labels.

(() => {
  if (window.OAReader) return;

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const wait  = (ms) => new Promise(r => setTimeout(r, ms));

  const DATE_RE   = /\b(19|20)\d{2}\b|\bpresent\b|\b\d+\s*(yrs?|mos?)\b/i;
  const NOISE_RE  = /^(·|•|show all.*|see all.*|show more|see more|…\s*more|more|endorse|endorsed by.*|\d+ endorsements?|followers?|connections?|contact info|message|connect|follow|following|pending|visit my website|verified|posts|comments|images|videos|articles|documents|newsletters|events|reactions)$/i;
  const DEGREE_RE = /^(?:·\s*)?(1st|2nd|3rd\+?)(?:\s+degree(?:\s+connection)?)?$/i;
  const ACTION_RE = /^(message|connect|follow|following|pending|more|open to|add profile section|enhance profile|resources)$/i;
  // Right rail, top nav, messaging overlay, ads: never part of the profile.
  const OUTSIDE_SEL = 'aside, nav, header, footer, [role="complementary"], [role="dialog"], .scaffold-layout__aside, #msg-overlay, .msg-overlay-container';

  const HEADINGS = ['about', 'featured', 'activity', 'experience', 'education', 'licenses & certifications',
    'projects', 'skills', 'recommendations', 'honors & awards', 'languages', 'interests', 'volunteering',
    'courses', 'publications', 'organizations', 'causes', 'services', 'analytics', 'resources'];

  const outside = (el) => !!el.closest(OUTSIDE_SEL);

  // ─── Text helpers ──────────────────────────────────────────────────────────
  // Visible lines of text inside `root`, in reading order. LinkedIn often prints
  // a string twice (visible + screen-reader copy); repeated neighbours are merged.
  function texts(root) {
    if (!root) return [];
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || el.closest('script, style, template, button, [role="button"], .visually-hidden, .sr-only, .a11y-text')) continue;
      const t = clean(n.textContent);
      if (t && t !== out[out.length - 1]) out.push(t);
    }
    return out;
  }

  function nameFromTitle() {
    // "(5) Abhishek Ekka | LinkedIn" → "Abhishek Ekka"
    return clean(document.title.replace(/^\(\d+\+?\)\s*/, '').split('|')[0]);
  }

  // The element that shows the person's name at the top of the profile:
  // the largest text on the page that matches the name in the tab title.
  // Cached per read — finding it means scanning the page.
  let nameCache;

  function nameEl() {
    if (nameCache === undefined || (nameCache && !nameCache.isConnected)) nameCache = findNameEl();
    return nameCache;
  }

  function findNameEl() {
    const want = nameFromTitle().toLowerCase();
    const h1 = Array.from(document.querySelectorAll('h1')).find(h => clean(h.textContent) && !outside(h));
    if (!want || want === 'linkedin') return h1 || null;
    if (h1 && clean(h1.textContent).toLowerCase().startsWith(want)) return h1;

    let best = null;
    let bestSize = 0;
    for (const el of document.querySelectorAll('h1, h2, h3, [role="heading"], a, span, div, p')) {
      if (outside(el)) continue;
      const t = clean(el.textContent).toLowerCase();
      if (t !== want && !(t.startsWith(want) && t.length <= want.length + 3)) continue;
      // Innermost match only.
      if (Array.from(el.children).some(c => clean(c.textContent).toLowerCase().startsWith(want))) continue;
      const size = parseFloat(getComputedStyle(el).fontSize) || 0;
      if (size > bestSize) { best = el; bestSize = size; }
    }
    return best || h1 || null;
  }

  function profileName() {
    return clean(nameEl()?.textContent) || nameFromTitle();
  }

  function isAction(el) {
    const t = clean(el.textContent);
    const a = clean(el.getAttribute('aria-label'));
    return ACTION_RE.test(t) || /^(message|invite .+ to connect|follow|more actions|pending)/i.test(a);
  }

  // The "top card": the smallest block around the name that also holds the profile's own buttons.
  function topCard() {
    const name = nameEl();
    if (!name) return null;
    let el = name;
    for (let i = 0; i < 14 && el.parentElement && el.parentElement !== document.body; i++) {
      el = el.parentElement;
      const buttons = el.querySelectorAll('button, a[role="button"], a[href*="/messaging/"], [role="button"]');
      if (Array.from(buttons).some(b => !outside(b) && isAction(b))) return el;
    }
    return name.closest('section') || name.parentElement;
  }

  function profileRoot() {
    const name = nameEl();
    return name?.closest('main, [role="main"]') || document.querySelector('main, [role="main"]') || document.body;
  }

  // ─── Sections, found by their visible heading ──────────────────────────────
  let headingCache = null;

  function headingEls() {
    if (headingCache) return headingCache;
    const map = new Map();
    const root = profileRoot();
    for (const el of root.querySelectorAll('h2, h3, [role="heading"], span, div, p')) {
      if (outside(el)) continue;
      const t = clean(el.textContent).toLowerCase();
      for (const h of HEADINGS) {
        if (map.has(h)) continue;
        if (t === h || t === `${h} ${h}`) map.set(h, el);
      }
    }
    headingCache = map;
    return map;
  }

  function section(id, heading) {
    const anchor = document.getElementById(id);
    const byAnchor = anchor?.closest('section');
    if (byAnchor && !outside(byAnchor)) return byAnchor;

    const map = headingEls();
    const h = map.get(heading);
    if (!h) return null;
    const others = Array.from(map.entries()).filter(([k]) => k !== heading).map(([, el]) => el);
    const name = nameEl();
    // Grow from the heading until the next step would swallow another section or the top card.
    let box = h;
    while (box.parentElement && box.parentElement !== document.body) {
      const p = box.parentElement;
      if (others.some(o => p.contains(o)) || (name && p.contains(name))) break;
      box = p;
    }
    return box;
  }

  // Lines of a section without its own heading.
  function sectionLines(sec, heading) {
    return texts(sec).filter(t => t.toLowerCase() !== heading && !NOISE_RE.test(t));
  }

  // Top-level list items of a section (grouped roles keep their nested list inside).
  function topItems(sec) {
    if (!sec) return [];
    return Array.from(sec.querySelectorAll('li')).filter(li => {
      const parentLi = li.parentElement?.closest('li');
      return (!parentLi || !sec.contains(parentLi)) && clean(li.textContent);
    });
  }

  // ─── Fields ────────────────────────────────────────────────────────────────
  function introLines(top, name) {
    return texts(top).filter(t =>
      t !== name &&
      !DEGREE_RE.test(t) &&
      !NOISE_RE.test(t) &&
      !/^\(?(he|she|they)\/(him|her|them)\)?$/i.test(t) &&
      !/\b\d[\d,+]*\s*(followers?|connections?)\b/i.test(t) &&
      !/mutual connection|^\d+\+?$/i.test(t)
    );
  }

  function readIntro(lines) {
    const headline = lines.find(t => t.length > 3) || '';
    const after = lines.slice(lines.indexOf(headline) + 1);
    const location = after.find(t => t.length < 80 && /,|\barea\b|remote/i.test(t) && !/[|@]/.test(t)) || '';
    return { headline, location };
  }

  // The person's own photo. The top card also shows small avatars of mutual
  // connections ("Rakesh and 125 other mutual connections"), and every LinkedIn
  // profile picture shares the same kind of URL — so never just take the first
  // profile-looking image. Prefer the person's name in the alt text, then the
  // largest picture; skip thumbnails. No photo beats the wrong person's photo.
  const MIN_PHOTO_PX = 56;

  function photoSize(img) {
    const r = img.getBoundingClientRect();
    return Math.max(r.width, r.height) || Number(img.getAttribute('width')) || 0;
  }

  function readPhoto(top, name) {
    const full = name.toLowerCase();
    const seen = new Set();
    const imgs = [];
    // The photo can sit just outside the top card, so look a few levels up as well.
    for (let box = top, i = 0; box && i < 4 && !outside(box); box = box.parentElement, i++) {
      for (const img of box.querySelectorAll('img')) {
        if (seen.has(img)) continue;
        seen.add(img);
        if (!img.src || !/^https:\/\//.test(img.src) || outside(img)) continue;
        if (/background|banner|cover/i.test(`${img.className} ${img.id} ${img.alt}`)) continue;
        imgs.push(img);
      }
    }
    const big = imgs.filter(img => photoSize(img) >= MIN_PHOTO_PX);
    const byName = big.find(img => full && clean(img.alt).toLowerCase().includes(full));
    if (byName) return byName.src;
    const largest = big
      .filter(img => /profile-?(display|picture|photo)|displayphoto/i.test(img.className + img.src))
      .sort((a, b) => photoSize(b) - photoSize(a))[0];
    return largest ? largest.src : '';
  }

  // For layouts without list markup: each role/school is the largest block holding exactly one date line.
  const isDateLine = (t) => DATE_RE.test(t) && /\b(19|20)\d{2}\b|present/i.test(t);
  const dateCount = (el) => texts(el).filter(isDateLine).length;

  // The largest blocks in `sec` that each hold exactly one line passing `isMarker`.
  function itemsAround(sec, isMarker) {
    if (!sec) return [];
    const count = (el) => texts(el).filter(isMarker).length;
    const items = [];
    const walker = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!isMarker(clean(n.textContent)) || !n.parentElement) continue;
      let el = n.parentElement;
      while (el.parentElement && el.parentElement !== sec && sec.contains(el.parentElement) && count(el.parentElement) <= 1) {
        el = el.parentElement;
      }
      if (!items.includes(el)) items.push(el);
    }
    return items;
  }

  const datedItems = (sec) => itemsAround(sec, isDateLine);

  function readAbout() {
    const lines = sectionLines(section('about', 'about'), 'about');
    return lines.sort((a, b) => b.length - a.length)[0] || '';
  }

  const splitCompany = (line) => clean((line || '').split('·')[0]);

  function readExperience() {
    const sec = section('experience', 'experience');
    if (!sec) return [];
    const entries = [];
    const items = topItems(sec);

    if (items.length) {
      for (const li of items) {
        const lines = texts(li).filter(t => !NOISE_RE.test(t));
        if (!lines.length) continue;
        const nested = Array.from(li.querySelectorAll('li')).filter(x => clean(x.textContent));
        const grouped = nested.length > 0 && nested.some(x => DATE_RE.test(texts(x).join(' ')));
        if (grouped) {
          // One company, several roles: first line is the company.
          const company = splitCompany(lines[0]);
          for (const sub of nested) {
            const s = texts(sub).filter(t => !NOISE_RE.test(t));
            if (!s.length || DATE_RE.test(s[0])) continue;
            entries.push({ title: s[0], company, dates: s.find(t => DATE_RE.test(t)) || '' });
          }
        } else if (!DATE_RE.test(lines[0])) {
          entries.push({
            title:   lines[0],
            company: lines[1] && !DATE_RE.test(lines[1]) ? splitCompany(lines[1]) : '',
            dates:   lines.find(t => DATE_RE.test(t)) || ''
          });
        }
      }
    } else {
      // No list markup: one block per date line — title first, then company.
      for (const item of datedItems(sec)) {
        const lines = texts(item).filter(t => !NOISE_RE.test(t) && t.toLowerCase() !== 'experience');
        if (!lines.length || isDateLine(lines[0])) continue;
        entries.push({
          title:   lines[0],
          company: lines[1] && !isDateLine(lines[1]) ? splitCompany(lines[1]) : '',
          dates:   lines.find(isDateLine) || ''
        });
      }
    }
    return entries.slice(0, 6).map((e, i) => ({ ...e, current: i === 0 && /present/i.test(e.dates || 'present') }));
  }

  function readEducation() {
    const sec = section('education', 'education');
    const items = topItems(sec);
    if (items.length) {
      return items.map(li => {
        const lines = texts(li).filter(t => !NOISE_RE.test(t));
        return lines.length ? { school: lines[0], degree: lines[1] && !DATE_RE.test(lines[1]) ? lines[1] : '' } : null;
      }).filter(Boolean).slice(0, 3);
    }
    const lines = sectionLines(sec, 'education');
    return lines.length ? [{ school: lines[0], degree: lines[1] && !DATE_RE.test(lines[1]) ? lines[1] : '' }] : [];
  }

  function readSkills() {
    const sec = section('skills', 'skills');
    const items = topItems(sec);
    const raw = items.length
      ? items.map(li => texts(li).filter(t => !NOISE_RE.test(t))[0])
      : sectionLines(sec, 'skills');
    return raw
      .filter(t => t && t.length < 60 && !/endorse|\bexperiences? (at|across)\b|\d+ (experiences?|endorsements?)/i.test(t))
      .slice(0, 10);
  }

  // ─── Activity: only recent job / internship openings ───────────────────────
  // A random post quoted back at someone is easy to get wrong (LinkedIn shows only
  // the first lines of each post). An opening posted in the last month is both
  // useful and timely, so that is the only kind of post we use.
  const MAX_OPENING_AGE_DAYS = 30;

  // LinkedIn's post age: "45m", "3h", "5d", "2w", "4mo", "1yr" (often followed by "• Edited").
  const AGE_RE = /^(\d+)\s*(mo|min|yrs?|wk|hr|[smhdwy])\b\.?\s*(?:[•·].*)?$/i;

  function ageInDays(line) {
    const m = clean(line).match(AGE_RE);
    if (!m) return null;
    const n = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === 'mo') return n * 30;
    if (unit.startsWith('y')) return n * 365;
    if (unit === 'w' || unit === 'wk') return n * 7;
    if (unit === 'd') return n;
    return 0; // seconds, minutes, hours
  }

  const OPENING_RE = /#hiring|\bwe(?:'re| are) hiring|\bi(?:'m| am) hiring|\bhiring\b|\bjob openings?\b|\bopenings?\b|\bvacanc(?:y|ies)\b|\binternships?\b|\binterns?\b|\bopen (?:roles?|positions?)\b|\bjoin (?:our|my|the) team\b|\bwe(?:'re| are) looking for\b|\blooking to hire\b|\bapply (?:now|here|via|at|through)\b|\bjob alert\b/i;

  // "We're hiring a Backend Engineer Intern in Bengaluru" → "Backend Engineer Intern"
  function openingRole(text) {
    const m = text.match(/\b(?:[Hh]iring(?: for)?|[Ll]ooking for|[Oo]penings? for|[Vv]acancy for|[Pp]osition of|[Rr]ole of|[Oo]pening:)\s+(?:an?\s+|two\s+|\d+\s+)?((?:[A-Z][\w+#./&-]*|[A-Z]{2,}|of|and|&)(?:\s+(?:[A-Z][\w+#./&-]*|[A-Z]{2,}|of|and|&|\(\w+\))){0,6})/);
    return m ? clean(m[1]).replace(/\s+(of|and|&)$/i, '') : '';
  }

  // The complete sentence that talks about the opening — never half a sentence.
  function openingSentence(text) {
    const sentences = text.replace(/…\s*(see )?more$/i, '').match(/[^.!?\n]+[.!?]?/g) || [];
    const hit = sentences.map(clean).find(s => OPENING_RE.test(s)) || clean(sentences[0] || '');
    if (hit.length <= 140) return hit;
    const cut = hit.slice(0, 140);
    return cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:\s]+$/, '') + '…';
  }

  function readOpenings(name) {
    const sec = section('content_collections', 'activity');
    if (!sec) return [];
    const lowerName = name.toLowerCase();
    let items = topItems(sec);
    if (!items.length) items = itemsAround(sec, t => ageInDays(t) !== null);

    const openings = [];
    for (const item of items) {
      const lines = texts(item);
      const head = lines.slice(0, 6).join(' ').toLowerCase();
      // Their own posts only: skip reposts, comments and reactions.
      if (/reposted this|commented on|replied to|likes? this|celebrates|supports this|finds this|loves this|insightful|funny/.test(head)) continue;

      const ageLine = lines.find(t => ageInDays(t) !== null);
      const days = ageLine ? ageInDays(ageLine) : null;
      if (days === null || days > MAX_OPENING_AGE_DAYS) continue;

      const bodyEl = item.querySelector('.update-components-text, [class*="commentary"], .feed-shared-inline-show-more-text');
      const body = clean(bodyEl?.textContent) ||
        lines.filter(t => t.length > 30 && !t.toLowerCase().startsWith(lowerName) && ageInDays(t) === null)
          .sort((a, b) => b.length - a.length)[0] || '';
      if (!OPENING_RE.test(body)) continue;

      openings.push({
        role: openingRole(body),
        summary: openingSentence(body),
        ageDays: days,
        ageLabel: clean(ageLine).split(/\s*[•·]/)[0]
      });
      if (openings.length >= 2) break;
    }
    return openings;
  }

  // ─── Connection state ──────────────────────────────────────────────────────
  // Order of trust: degree badge > own profile > pending > connect action > message button.
  // Only the top card is searched — "More profiles for you" has its own Connect buttons.
  function readConnection(top) {
    const evidence = [];
    let degree = '';

    if (top) {
      // Take the badge next to the person's name. Earlier lines can belong to
      // someone else (e.g. a mutual connection's "1st" label).
      const lines = texts(top);
      const nameText = clean(nameEl()?.textContent);
      const nameAt = nameText ? lines.findIndex(t => t === nameText || t.startsWith(nameText)) : -1;
      const order = nameAt >= 0 ? [...lines.slice(nameAt), ...lines.slice(0, nameAt)] : lines;
      for (const t of order) {
        const m = t.match(DEGREE_RE);
        if (m) { degree = m[1].toLowerCase(); break; }
      }
      if (!degree) {
        const all = clean(top.textContent);
        const m = all.match(/\b(1st|2nd|3rd\+?)\s+degree connection/i) || all.match(/·\s*(1st|2nd|3rd\+?)\b/);
        if (m) degree = m[1].toLowerCase();
      }
    }
    if (degree) evidence.push(`Degree badge: ${degree}`);

    const actions = top
      ? Array.from(top.querySelectorAll('button, a, [role="button"], [role="menuitem"]')).filter(el => !outside(el))
      : [];
    const flags = { connect: false, pending: false, message: false, remove: false, self: false, follow: false, more: false };
    let connectVisible = false;

    for (const el of actions) {
      const text = clean(el.textContent);
      const aria = clean(el.getAttribute('aria-label'));
      const both = `${text} | ${aria}`;
      if (/^connect$/i.test(text) || /^invite .+ to connect/i.test(aria)) {
        flags.connect = true;
        if (el.getClientRects().length) connectVisible = true;
      }
      if (/^pending$/i.test(text) || /^pending\b|withdraw invitation/i.test(aria)) flags.pending = true;
      if (/^message$/i.test(text) || /^message\b/i.test(aria) || /\/messaging\/(compose|thread)/.test(el.getAttribute('href') || '')) flags.message = true;
      if (/remove (your )?connection/i.test(both)) flags.remove = true;
      if (/^(edit intro|open to|add profile section|enhance profile|edit profile)$/i.test(text) || /^edit (intro|profile)/i.test(aria)) flags.self = true;
      if (/^follow$/i.test(text) || /^follow\b/i.test(aria)) flags.follow = true;
      if (/^more$/i.test(text) || /^more actions$/i.test(aria)) flags.more = true;
    }
    for (const [k, v] of Object.entries(flags)) if (v) evidence.push(`Found "${k}" action`);

    let state = 'unknown';
    let confidence = 'low';
    // LinkedIn never offers Connect to someone you're already connected with, so a
    // Connect button beats a "1st" badge (which may have come from another person).
    // A profile can show both Connect and Message; Message alone proves nothing.
    if (flags.connect && !flags.remove && degree === '1st') {
      evidence.push('Ignored "1st" badge: a Connect button is shown');
      degree = '';
    }
    if (flags.self) { state = 'self'; confidence = 'high'; }
    else if (flags.remove) { state = 'connected'; confidence = 'high'; }
    else if (flags.pending) { state = 'pending'; confidence = 'high'; }
    else if (flags.connect) { state = 'not_connected'; confidence = 'high'; }
    else if (degree === '1st') { state = 'connected'; confidence = 'high'; }
    else if (degree) { state = 'not_connected'; confidence = 'medium'; }
    else if (flags.message) { state = 'connected'; confidence = 'low'; }

    return {
      state, degree, confidence, evidence,
      canMessage: flags.message,
      canConnect: flags.connect,
      // Connect sits in the closed "More" menu (present but not shown).
      connectHidden: flags.connect && !connectVisible,
      // LinkedIn may build the "More" menu only when clicked, so Connect could be in there.
      maybeConnectInMore: !flags.connect && flags.more && state === 'not_connected',
      followOnly: flags.follow && !flags.connect && !flags.message
    };
  }

  // ─── Public API ────────────────────────────────────────────────────────────
  function isProfilePage() {
    return /^\/in\/[^/]+\/?$/.test(location.pathname);
  }

  // LinkedIn is a single-page app: after moving to another profile the old name
  // can stay on screen for a moment. Wait until the page shows the new person.
  let lastRead = null;

  async function waitForProfile(timeout = 8000) {
    const start = Date.now();
    const moved = lastRead && lastRead.path !== location.pathname;
    while (Date.now() - start < timeout) {
      nameCache = undefined;
      const el = nameEl();
      const name = clean(el?.textContent);
      const fresh = !moved || name !== lastRead.name || Date.now() - start > 3000;
      if (name && fresh) return true;
      await wait(200);
    }
    return false;
  }

  async function read() {
    if (!isProfilePage()) throw new Error('This page is not a LinkedIn profile.');
    headingCache = null;
    if (!(await waitForProfile())) {
      throw new Error("We couldn't find the person's name on this page. Scroll to the top of the profile and press Try again — if it keeps happening, LinkedIn may have changed its layout.");
    }
    await wait(250);
    headingCache = null;
    nameCache = undefined;

    const name = profileName();
    const top = topCard();
    const lines = introLines(top, name);
    const { headline, location: where } = readIntro(lines);
    const experience = readExperience();
    const current = experience[0] || null;
    lastRead = { path: location.pathname, name };

    const missing = [];
    if (!section('about', 'about')) missing.push('about');
    if (!section('experience', 'experience')) missing.push('experience');
    if (!section('content_collections', 'activity')) missing.push('activity');

    // Without an Experience section, "Title at Company" in the headline is the next best source.
    const fromHeadline = headline.match(/^(.+?)\s+(?:at|@)\s+(.+?)(?:\s*[|·,].*)?$/i);

    return {
      profileUrl: location.origin + location.pathname.replace(/\/?$/, '/'),
      name,
      firstName: name.split(' ')[0] || '',
      headline,
      location: where,
      photo: readPhoto(top, name),
      about: readAbout(),
      currentTitle:   current?.title   || clean(fromHeadline?.[1]),
      currentCompany: current?.company || clean(fromHeadline?.[2]),
      experience,
      education: readEducation(),
      skills: readSkills(),
      openings: readOpenings(name),
      connection: readConnection(top),
      missing,
      readAt: Date.now()
    };
  }

  // Only runs when the user clicks "Load more details" in the panel.
  // LinkedIn loads lower sections as you scroll, so we scroll gently and return to where the user was.
  async function loadMore() {
    const startY = window.scrollY;
    const height = document.documentElement.scrollHeight;
    for (let y = startY; y < height; y += 700) {
      window.scrollTo({ top: y, behavior: 'smooth' });
      await wait(350);
    }
    window.scrollTo({ top: startY, behavior: 'smooth' });
    await wait(300);
  }

  // Shown in the panel's error view so a failed read can be diagnosed without devtools.
  function diagnose() {
    nameCache = undefined;
    headingCache = null;
    const top = topCard();
    return {
      title: document.title,
      nameFromTitle: nameFromTitle(),
      nameFound: clean(nameEl()?.textContent),
      nameTag: nameEl()?.tagName || '',
      h1s: Array.from(document.querySelectorAll('h1')).map(h => clean(h.textContent)).slice(0, 3),
      hasMain: !!document.querySelector('main, [role="main"]'),
      topCardLines: top ? texts(top).slice(0, 12) : [],
      headings: Array.from(headingEls().keys())
    };
  }

  window.OAReader = { read, loadMore, isProfilePage, topCard, profileName, clean, wait, diagnose };
})();
