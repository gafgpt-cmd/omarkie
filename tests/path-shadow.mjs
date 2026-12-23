// Hide commands from a PATH without dropping the folders that hold them.
// Dropping a folder takes every other program in it along: with an agent CLI in /usr/bin, a monkey PATH once lost bwrap,
// GTK's file chooser could not load its icons through glycin, and its assertion aborted Electron.
import { mkdtemp, readdir, realpath, symlink } from "node:fs/promises";
import path from "node:path";

// Each folder holding a hidden name is replaced by a shadow folder under `shadowRoot` linking to everything else in it.
export async function withoutCommands(environment, names, shadowRoot) {
  const hidden = new Set(names), shadows = new Map(), folders = [];
  for (const folder of (environment.PATH ?? "").split(path.delimiter)) {
    const entries = folder ? await readdir(folder).catch(() => []) : [];
    if (!entries.some(name => hidden.has(name))) { folders.push(folder); continue; }
    // Merged-/usr hosts link /bin, /sbin and /usr/sbin to /usr/bin: one shadow serves every name for a folder.
    const real = await realpath(folder);
    if (!shadows.has(real)) {
      const shadow = await mkdtemp(path.join(shadowRoot, "path-"));
      await Promise.all(entries.filter(name => !hidden.has(name)).map(name => symlink(path.join(real, name), path.join(shadow, name))));
      shadows.set(real, shadow);
    }
    folders.push(shadows.get(real));
  }
  return { ...environment, PATH: folders.join(path.delimiter) };
}
