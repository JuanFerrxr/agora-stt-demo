export function notesToMarkdown(notes, segments) {
  const lines = [`# ${notes.title}`, '', '## Summary', notes.summary, ''];
  const list = (title, items) => {
    if (!items?.length) return;
    lines.push(`## ${title}`, ...items.map((i) => `- ${i}`), '');
  };
  list('Key points', notes.key_points);
  list('Decisions', notes.decisions);
  if (notes.action_items?.length) {
    lines.push('## Action items');
    for (const a of notes.action_items) {
      lines.push(`- [ ] ${a.task}${a.owner ? ` — **${a.owner}**` : ''}${a.due ? ` (due: ${a.due})` : ''}`);
    }
    lines.push('');
  }
  list('Open questions', notes.open_questions);
  if (segments?.length) {
    lines.push('## Transcript', ...segments.map((s) => `- [${s.time}] **${s.speaker}:** ${s.text}`), '');
  }
  return lines.join('\n');
}

export function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
