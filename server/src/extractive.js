// Offline fallback when Gemini is unavailable: picks key sentences by word frequency and finds
// decisions, action items and questions with patterns. English and Spanish.
const STOPWORDS = new Set(`
a an the and or but if then so to of in on at for with from by as is are was were be been being am
i you he she it we they me him her us them my your his its our their this that these those there here
do does did doing have has had having will would can could should may might must shall not no yes
just very really also too about into over than more most some any all each both few only own same
what which who whom when where why how okay ok yeah uh um like so well right gonna wanna get got go
before after thanks thank want need going let make sure sounds great good hi hello today
el la los las un una unos unas y o pero si entonces de del en a al por para con sin como es son era
fue ser estar está están estoy yo tú usted él ella nosotros ellos me te se nos le les lo mi tu su
este esta estos estas ese esa eso que qué quien cuando donde porque muy también ya no sí bueno pues
`.split(/\s+/).filter(Boolean));

const DAY = '(today|tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next week|this week|end of (the )?(day|week)|hoy|mañana|esta noche|lunes|martes|miércoles|miercoles|jueves|viernes|sábado|sabado|domingo|la próxima semana|esta semana)';
const DUE = new RegExp(`\\b(by |before |on |until |para el |antes del? |el )?${DAY}\\b`, 'i');
const FIRST_PERSON_TASK = /\b(i'll|i will|i'm going to|i am going to|i can take|let me|voy a|me encargo|yo hago|yo me encargo)\b/i;
const OTHER_TASK = /\b(we need to|we have to|we should|someone needs to|can you|could you|please|you'll|you will|hay que|tenemos que|necesitamos|puedes|podrías|podrias)\b/i;
const DECISION = /\b(we decided|we agreed|decided to|agreed to|let's go with|we'll go with|we will go with|the decision is|final answer|decidimos|acordamos|quedamos en|vamos con)\b/i;

const clean = (s) => s.replace(/\s+/g, ' ').trim();
const cap = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const tokens = (s) => s.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}']+/gu) ?? [];

function splitSentences(segments) {
  const out = [];
  segments.forEach((seg, segIndex) => {
    const parts = clean(seg.text).match(/[^.!?¿¡]+[.!?]*|[¿¡][^?!]+[?!]?/g) ?? [];
    for (const p of parts) {
      const text = clean(p);
      if (tokens(text).length >= 3) out.push({ text, speaker: seg.speaker, index: out.length, segIndex });
    }
  });
  return out;
}

export function extractiveNotes(segments) {
  const sentences = splitSentences(segments);
  const freq = new Map();
  for (const s of sentences) for (const w of tokens(s.text)) if (!STOPWORDS.has(w) && w.length > 2) freq.set(w, (freq.get(w) ?? 0) + 1);
  const max = Math.max(1, ...freq.values());

  for (const s of sentences) {
    const ws = tokens(s.text).filter((w) => !STOPWORDS.has(w) && w.length > 2);
    const base = ws.reduce((sum, w) => sum + (freq.get(w) ?? 0) / max, 0) / Math.max(1, Math.sqrt(ws.length));
    const bonus = (DECISION.test(s.text) ? 0.4 : 0) + (FIRST_PERSON_TASK.test(s.text) || OTHER_TASK.test(s.text) ? 0.25 : 0);
    s.score = base + bonus - (s.text.endsWith('?') ? 0.2 : 0);
  }

  const ranked = [...sentences].sort((a, b) => b.score - a.score);
  const inOrder = (list) => [...list].sort((a, b) => a.index - b.index);
  const summarySents = inOrder(ranked.slice(0, 3));
  const used = new Set(summarySents.map((s) => s.index));
  const keyPoints = inOrder(ranked.filter((s) => !used.has(s.index) && !s.text.endsWith('?')).slice(0, 5));

  const decisions = sentences.filter((s) => DECISION.test(s.text)).slice(0, 10);
  const actionItems = sentences
    .filter((s) => (FIRST_PERSON_TASK.test(s.text) || OTHER_TASK.test(s.text)) && !s.text.endsWith('?'))
    .slice(0, 15)
    .map((s) => ({
      owner: FIRST_PERSON_TASK.test(s.text) ? s.speaker : null,
      task: cap(s.text, 300),
      due: s.text.match(DUE)?.[0]?.trim() ?? null,
    }));
  const questions = sentences.filter((s) => s.text.endsWith('?')).slice(0, 10);

  const topWords = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => w);
  const speakers = [...new Set(segments.map((s) => s.speaker))];
  const intro = `Call between ${speakers.join(', ')}.`;

  return {
    title: cap(topWords.length ? `Call notes: ${topWords.join(', ')}` : 'Call notes', 120),
    summary: cap(`${intro} ${summarySents.map((s) => `${s.speaker}: ${s.text}`).join(' ')}`.trim(), 1500),
    key_points: keyPoints.map((s) => cap(`${s.speaker}: ${s.text}`, 300)),
    decisions: decisions.map((s) => cap(`${s.speaker}: ${s.text}`, 300)),
    action_items: actionItems,
    open_questions: questions.map((s) => cap(`${s.speaker}: ${s.text}`, 300)),
  };
}
