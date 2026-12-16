// Desktop settings live in a main-process file that is on disk before the save call returns.
// localStorage stays the web store; on desktop it can lose its last writes when the app exits abruptly.
let cache: Record<string, string> | undefined;
function desktopSettings() {
  const desktop = globalThis.window?.desktop;
  if (!desktop?.saveSettings) return null;
  if (!cache) {
    try {
      const value = JSON.parse(desktop.loadSettings?.() ?? "{}");
      cache = value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {};
    } catch { cache = {}; }
  }
  return { settings: cache, save: desktop.saveSettings };
}
function localSetting(key: string) { try { return localStorage.getItem(key); } catch { return null; } }
export function getSetting(key: string): string | null {
  const desktop = desktopSettings(), local = localSetting(key);
  if (!desktop) return local;
  if (key in desktop.settings) return desktop.settings[key];
  // One-time move: a value saved before the desktop store existed is adopted, then read from the store.
  if (local !== null) setSetting(key, local);
  return local;
}
export function setSetting(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
  const desktop = desktopSettings();
  if (!desktop || desktop.settings[key] === value) return;
  cache = { ...desktop.settings, [key]: value };
  desktop.save(JSON.stringify(cache));
}
