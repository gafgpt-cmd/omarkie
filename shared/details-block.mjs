// Pure parser for standalone HTML <details> disclosure blocks so Markdown inside them renders cleanly.

const DETAILS_RE = /^\s*<details(?:\s+([^>]*))?>([\s\S]*?)<\/details>\s*$/i;
const SUMMARY_RE = /^\s*<summary(?:\s+[^>]*)?>([\s\S]*?)<\/summary>([\s\S]*)$/i;
const NESTED_DETAILS_RE = /<\/?details\b/i;
const OPEN_ATTR_RE = /(?:^|\s)open(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?(?=\s|$)/i;
const BLOCK_MD_RE = /(?:^|\n)(?:\s*[-*+]\s|\s*\d+[.)]\s|\s*#{1,6}\s|\s*>\s|\s*```|\s*~~~|\s*\|)|\n\s*\n/;

export function parseDetailsBlock(raw) {
  if (typeof raw !== "string") return null;
  const match = DETAILS_RE.exec(raw);
  if (!match) return null;
  const attrs = match[1] ?? "";
  const inner = match[2] ?? "";
  if (NESTED_DETAILS_RE.test(inner)) return null;

  let summary = null;
  let body = inner;
  const summaryMatch = SUMMARY_RE.exec(inner);
  if (summaryMatch) {
    summary = summaryMatch[1].trim();
    body = summaryMatch[2];
  }
  const trimmedBody = body.trim();
  return {
    open: OPEN_ATTR_RE.test(attrs),
    summary,
    body: trimmedBody,
    blockBody: BLOCK_MD_RE.test(trimmedBody),
  };
}
