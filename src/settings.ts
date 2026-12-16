// Desktop settings: localStorage stays the live store, and every change is first written to a main-process file
// that is on disk before the save call returns. localStorage can lose its last writes when the app exits abruptly;
// a sequence number saved beside both tells a lagging localStorage apart from a current one, which is refilled from the file.
const sequenceKey = "omarkie-settings-seq";
type Saved = { sequence: number; values: Record<string, string> };
let saved: Saved | undefined;
function localSetting(key: string) { try { return localStorage.getItem(key); } catch { return null; } }
function desktopSettings() {
  const desktop = globalThis.window?.desktop;
  if (!desktop?.saveSettings) return null;
  if (!saved) {
    saved = { sequence: 0, values: {} };
    try {
      const value = JSON.parse(desktop.loadSettings?.() ?? "{}");
      if (Number.isSafeInteger(value?.sequence) && value.values && typeof value.values === "object" && !Array.isArray(value.values))
        saved = { sequence: value.sequence, values: Object.fromEntries(Object.entries(value.values).filter((entry): entry is [string, string] => typeof entry[1] === "string")) };
    } catch { /* unreadable file: localStorage stays the source */ }
    if ((Number(localSetting(sequenceKey)) || 0) < saved.sequence) {
      try {
        for (const [key, value] of Object.entries(saved.values)) localStorage.setItem(key, value);
        localStorage.setItem(sequenceKey, String(saved.sequence));
      } catch { /* storage unavailable */ }
    }
  }
  return { saved, save: desktop.saveSettings };
}
export function getSetting(key: string): string | null {
  desktopSettings();
  return localSetting(key);
}
export function setSetting(key: string, value: string) {
  const desktop = desktopSettings();
  if (desktop && !(desktop.saved.values[key] === value && localSetting(key) === value)) {
    saved = { sequence: desktop.saved.sequence + 1, values: { ...desktop.saved.values, [key]: value } };
    desktop.save(JSON.stringify(saved));
  }
  try {
    localStorage.setItem(key, value);
    if (desktop && saved) localStorage.setItem(sequenceKey, String(saved.sequence));
  } catch { /* storage unavailable */ }
}
