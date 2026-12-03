// lib/resume.js — reads a résumé PDF on this device with pdf.js.
// Only the highlights the user reviews are saved. The PDF itself is never stored or uploaded.

/* global pdfjsLib */

export async function pdfText(file) {
  if (!window.pdfjsLib) throw new Error('PDF reader failed to load.');
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdf.worker.min.js');
  const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const pages = [];
  for (let i = 1; i <= Math.min(doc.numPages, 6); i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    // Rebuild lines from text items using their vertical position.
    let lastY = null;
    let line = '';
    const lines = [];
    for (const item of content.items) {
      const y = Math.round(item.transform[5]);
      if (lastY !== null && Math.abs(y - lastY) > 2) { lines.push(line.trim()); line = ''; }
      line += item.str + (item.hasEOL ? '\n' : ' ');
      lastY = y;
    }
    if (line.trim()) lines.push(line.trim());
    pages.push(lines.join('\n'));
  }
  const text = pages.join('\n').replace(/[ \t]+/g, ' ').trim();
  if (text.length < 80) throw new Error("This PDF has no readable text (it may be a scanned image). Fill in your highlights by hand instead.");
  return text;
}

// Offline best guess. The user always reviews and edits the result.
export function guessHighlights(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

  const skills = [];
  const skillsIdx = lines.findIndex(l => /^(technical\s+)?skills\b|^core competencies|^technologies/i.test(l));
  if (skillsIdx >= 0) {
    for (const l of lines.slice(skillsIdx, skillsIdx + 6)) {
      const body = l.replace(/^[^:]*skills[^:]*:?/i, '').replace(/^[^:]{0,30}:/, '');
      for (const s of body.split(/[,|•·;]/)) {
        const t = s.trim();
        if (t.length > 1 && t.length < 32 && !skills.includes(t)) skills.push(t);
      }
      if (skills.length >= 8) break;
    }
  }

  const achievements = lines
    .map(l => l.replace(/^[•\-–▪●*]\s*/, ''))
    .filter(l => l.length > 30 && l.length < 160 && /\d/.test(l) && /^(built|led|launched|grew|reduced|increased|improved|designed|shipped|created|developed|delivered|drove|managed|scaled|automated|won)\b/i.test(l))
    .slice(0, 3);

  const years = (text.match(/\b(19|20)\d{2}\b/g) || []).map(Number).filter(y => y <= new Date().getFullYear());
  const span = years.length ? new Date().getFullYear() - Math.min(...years) : 0;

  return {
    skills: skills.slice(0, 8),
    achievements,
    years: span > 0 && span < 45 ? `${span}+` : ''
  };
}
