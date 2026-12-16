// Non-whitespace code points, as Array.from(text.replace(/\s/g, "")).length, without building the copy.
const space = /\s/;
// Switching back to a document counts its unchanged text again: the last few counts are kept.
const counted = new Map<string, number>();
export function countCharacters(text: string) {
  const known = counted.get(text);
  if (known !== undefined) return known;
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
  if (counted.size >= 4) counted.delete(counted.keys().next().value!);
  counted.set(text, count);
  return count;
}
