// Markdown that is not prose: front matter, code, math, URLs, link targets, HTML, wiki links, emails.
const skip = [
  /^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)\r?\n/g,
  /^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\2[`~]*[ \t]*(?=\n|$)|$(?![\s\S]))/gm,
  /(`+)[^`\n][\s\S]*?\1/g,
  /\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g,
  /\]\([^)\n]*\)|^ {0,3}\[[^\]\n]+\]:[^\n]*/gm,
  /\[\[[^\]\n]*\]\]/g,
  /<[^>\n]+>/g,
  /\b(?:https?:\/\/|www\.)[^\s)>\]]+/gi,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
];
const word = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;

export function spellingWords(text) {
  let masked = String(text);
  for (const pattern of skip) masked = masked.replace(pattern, match => " ".repeat(match.length));
  const words = [];
  for (const match of masked.matchAll(word)) {
    const value = match[0], from = match.index, to = from + value.length;
    // Acronyms, single letters and words glued to digits or underscores (identifiers) are not prose.
    if (value.length < 2 || value.length > 60 || value === value.toUpperCase() || /[\d_]/.test(masked[from - 1] ?? "") || /[\d_]/.test(masked[to] ?? "")) continue;
    words.push({ from, to, word: value });
  }
  return words;
}
