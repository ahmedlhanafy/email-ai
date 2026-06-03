/**
 * Rough HTML→text fallback used to populate bodyText when a provider only gives us an HTML body.
 * Not a full renderer — strips script/style, drops tags, and collapses whitespace so search,
 * embeddings, and snippets always have something to work with.
 */
export function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
