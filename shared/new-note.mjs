import { properties, setProperties } from "./frontmatter.mjs";

const noteTitle = name => name.replace(/\.(md|markdown|mdown)$/i, "");

export function newNote(name, now = new Date().toISOString()) {
  const title = noteTitle(name);
  return `---\ntype: Reference\ntitle: ${JSON.stringify(title)}\ntags: []\ngenerated: { by: "process:editor", at: ${JSON.stringify(now)} }\n---\n\n`;
}

export function nextDraftName(existingNames, firstName, numberedName) {
  const taken = new Set(existingNames.map(name => name.toLocaleLowerCase()));
  if (!taken.has(firstName.toLocaleLowerCase())) return firstName;
  for (let count = 2; ; count++) {
    const candidate = numberedName(count);
    if (!taken.has(candidate.toLocaleLowerCase())) return candidate;
  }
}

export function syncDraftTitle(text, draftName, savedName) {
  const from = noteTitle(draftName), to = noteTitle(savedName);
  if (!from || !to || from === to) return text;
  try {
    if (properties(text).title !== from) return text;
    return setProperties(text, { title: to });
  } catch {
    return text;
  }
}
