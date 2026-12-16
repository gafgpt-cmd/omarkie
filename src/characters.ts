// Non-whitespace code points, as Array.from(text.replace(/\s/g, "")).length, without building the copy.
const space = /\s/;
// Switching back to a document counts its unchanged text again: the latest count of the last few documents is kept.
const counted = new Map<string, { text: string; count: number }>();
export function countCharacters(text: string, document?: string) {
  const known = document === undefined ? undefined : counted.get(document);
  if (known?.text === text) return known.count;
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xdc00 && code <= 0xdfff && i > 0) {
      const lead = text.charCodeAt(i - 1);
      if (lead >= 0xd800 && lead <= 0xdbff) continue;
    }
    if (code > 32 && code < 127) count++;
    else if (!space.test(text[i])) count++;
  }
  if (document !== undefined) {
    counted.delete(document);
    if (counted.size >= 4) counted.delete(counted.keys().next().value!);
    counted.set(document, { text, count });
  }
  return count;
}
