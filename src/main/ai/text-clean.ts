/**
 * Strip reply chains and signature/footer cruft from an email body before it is embedded for
 * retrieval or fed to the labeler. Quoted history and signatures dominate raw bodies and bury the
 * actual content under boilerplate, which poisons both vector recall and single-label classification.
 *
 * Conservative on purpose: only removes lines that are unambiguously quoted history or signatures so
 * we never drop real content. Used at the document-embed site (embedding-indexer) and the labeler
 * input — NOT a general-purpose HTML sanitizer (bodies are already plain text here).
 */
export function stripQuotedAndSignature(body: string): string {
  if (!body) return ''
  const lines = body.split(/\r?\n/)
  const out: string[] = []

  // "On <date>, <person> wrote:" attribution that precedes a quoted reply chain — cut there.
  const replyAttribution = /^\s*(On\b.*\bwrote:\s*$|-{2,}\s*Original Message\s*-{2,}|From:\s.+)/i

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()

    // Quoted reply line (possibly nested ">>"). Drop it.
    if (/^\s*>+/.test(line)) continue

    // Attribution line that introduces a quoted chain — stop here, the rest is history.
    if (replyAttribution.test(line)) break

    // Signature delimiter "-- " (RFC 3676) or a long dash divider on its own line — stop here.
    if (trimmed === '--' || trimmed === '-- ' || /^[-_=*]{3,}$/.test(trimmed)) break

    // "Sent from my iPhone" / "Sent via …" mobile footers — drop the line, keep scanning.
    if (/^\s*Sent (from|via)\b/i.test(line)) continue

    out.push(line)
  }

  // Collapse runs of blank lines and trim trailing/leading whitespace.
  return out
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
