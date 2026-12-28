# Folder sync

Omarkie reads and writes plain files. A folder-sync app (Syncthing, Nextcloud, Drive) moves them between devices. Omarkie never uploads anything and never picks a winner by timestamp.

**Sync is not a backup.** A sync app copies mistakes and deletions to every device within seconds. Keep a real backup (versioned, offline or off-site) of every vault.

## What Omarkie does when files change underneath it

The desktop app checks every open note by content hash about every two seconds.

| Change from another device | Note clean | Note has an unsaved draft |
| --- | --- | --- |
| Content replaced | Loads the new text | Keeps the draft, shows **The file changed on disk**. **Compare versions** opens both side by side |
| Renamed or moved | Follows the identical file, tells you | Same, if exactly one unopened file has the same hash |
| Deleted | Keeps the text in the window, offers **Restore file** | Same |
| Conflict copy appears beside the note | Shows **A sync app kept another version of this note** | Same, after you save |

Choices in **Compare versions**:

- Disk changed: **Keep my draft** or **Use disk version**. The version you drop is written beside the note as `Name.omarkie-conflict-YYYYMMDD-HHMMSS-disk.md` (or `-draft`).
- Conflict copy: **Keep this note** or **Use other version**. The version you drop goes to the system Trash.
- Nothing is overwritten without a choice. Every dropped version stays recoverable: beside the note or in the Trash.

Conflict copies Omarkie knows:

- Syncthing: `Name.sync-conflict-<date>-<time>-<device>.md`
- Omarkie: `Name.omarkie-conflict-<date>-<time>-<origin>.md`, origin `disk`, `draft` or `companion`

Omarkie copies use their own name, so Syncthing's `maxConflicts` cleanup never deletes them. The file tree marks both kinds. Opening a copy links back to its note, or offers **Restore as "Name.md"** when the note is gone.

Scope: the desktop compares Markdown notes. `.base`, `.canvas` and photos get the same rule from the sync app itself (conflict copy, never a silent overwrite); open the copy and the original side by side to merge them.

## Syncthing setup

Peer to peer, no account, no cloud. One folder = one vault.

1. Install Syncthing on each computer (`syncthing` package on Linux; the official installers on Windows and macOS).
2. Android: the official app is discontinued (archived December 2024). Use **Syncthing-Fork** from F-Droid.
3. iOS: no Syncthing client from the project. Use the [phone companion](#phone-companion) with import and export instead.
4. In the Syncthing web UI (`http://127.0.0.1:8384`), on every device:
   - **Settings → General → Anonymous Usage Reporting**: Disabled.
   - **Settings → Connections**: turn off **Global Discovery** and **Enable Relaying**. Keep **Local Discovery** only on a trusted network.
   - Add each peer by device ID with an explicit address, e.g. `tcp://192.0.2.20:22000`, not `dynamic`.
5. Share the vault folder with the peers. **File Versioning**: **Trash Can** (keeps replaced and deleted files in `.stversions`) or **Staggered** for a timeline.
6. Add `.stignore` in the vault root so machine-local files stay put:

   ```text
   .*.tmp
   .omarkie/writer.lock
   .omarkie/journal.lock
   ```

   `.*.tmp` covers Omarkie's atomic-save temp files. Syncthing already skips its own `.syncthing.*.tmp`.

Rules:

- One sync engine per folder. Do not also run [git sync](git-sync.md), Drive or Nextcloud on the same vault.
- Do not put patient or other regulated data in a synced vault.
- Close Omarkie on one device before a big reorganisation on another; renames are followed, but only for notes that match by hash.

### Restore from a versioned copy

1. Syncthing web UI → the folder → **Versions**, or open `.stversions/` in the vault.
2. Pick the version, restore it (or copy it beside the note under a new name).
3. In Omarkie the restored file arrives as a disk change. With a draft open you get **Compare versions**; nothing is lost either way.

## Google Drive (rclone)

Google ships no Drive client for Linux. Desktop **Sync** → **Google Drive** syncs the vault with a Drive folder through [rclone](https://rclone.org) `bisync`.

- Needs rclone 1.66+ on `PATH`, installed separately (Arch: optional dependency `rclone`). Not bundled; without it the panel says so and nothing runs.
- **Connect a Google account** runs rclone's own Google login in the browser. The token stays in rclone's config; Omarkie never reads it and never sees the password.
- Pick the account and a Drive folder (default `Omarkie/<vault name>`). **First sync** joins both sides: one-sided files are copied, a file on both sides keeps the newer, the older is backed up.
- After that: **Sync Drive now**. Runs only on request.

Safety:

| Case | What happens |
| --- | --- |
| Note changed on both sides | Local version kept; Drive's beside it as `Name.omarkie-conflict-<date>-<time>-drive.md` |
| `.omarkie` journals, `settings.json` changed on both sides | Merged by the [git sync](git-sync.md) rules; Drive's copy goes to backups |
| File replaced or deleted | Previous version backed up: app data `drive-sync/backups/<id>/<stamp>/` and Drive folder `<folder>-omarkie-backups/<stamp>/` |
| More than 25% of files deleted, or every file changed, on one side | Stops, changes nothing. **Sync anyway** after checking |
| Offline, login refused, lost sync state | Clear message; work stays local. Lost state: run **First sync** again |
| Vault closed mid-sync | rclone stopped; next sync resumes |

Backups are never pruned; delete old ones by hand. Google Docs files are skipped; `.git/` and the machine-local locks are excluded. Settings and last result live in app data, not the vault.

## Phone companion

The browser build doubles as an offline phone companion. It keeps one vault in the browser's storage on that device.

**Open it on the phone: <https://gafgpt-cmd.github.io/omarkie/>** → browser menu → **Add to Home screen**. Load it once with a connection; after that it works offline. The first load is large (about 15 MB).

- **Phone companion** button (phone icon, bottom bar) → **Import folder…** or **Import .zip…**. Notes, boards (`.canvas`), Bases (`.base`) and pictures are copied in; other files are skipped and counted.
- Offline: open, read, search (magnifier under the file list), edit and save notes and boards. A Base opens as a table; **Edit source** changes its text. A draft survives the browser being suspended or killed.
- **Export changes** downloads a `.zip` of the files changed since the last export, each named `Name.omarkie-conflict-<date>-<time>-companion.<ext>`. New files and pictures keep their own name. Unzip it into the desktop vault: nothing is overwritten, and the desktop offers **Compare versions** for each note. **Export again** repeats the last export when the download was lost.
- **Remove from this device** deletes the vault from the browser. Open notes come back as unsaved drafts, not as a broken folder.

| Question | Answer |
| --- | --- |
| Who can open the address? | Anyone. They get the empty app, never your notes |
| Where are my notes? | In that browser, on that phone. No account, no server, no background sync |
| Can a note call out? | No. The page's own policy blocks every other site: remote pictures and videos stay empty |
| Updates | The page follows `main` once its checks pass. A new version starts at the next opening, with no other omarkie tab open; an open page is never reloaded |
| Phone short of space | The browser may clear a site's storage. Export changes you care about |

Limits: files are read as UTF-8; a board or picture made on the phone arrives as a file beside the originals; a brand-new note saves as a download.

Your own copy: serve the built `dist/` over HTTPS (or `localhost`). [`pages.yml`](../.github/workflows/pages.yml) publishes the address above.

## Proof

- `tests/folder-sync-conflicts.test.mjs`: two isolated synthetic vaults exchange Syncthing-style changes (rename a note, update a `.base`, move a `.canvas`, copy a photo, delete). Every loser is a conflict copy or a versioned file; hashes converge; nothing is decided by mtime.
- `tests/folder-sync-desktop.mjs`: the desktop app with a dirty draft, a replaced file, a Syncthing conflict copy, a delete and a move; English and Spanish; no network request.
- `tests/drive-sync.test.mjs`, `tests/drive-sync-desktop.mjs`: real rclone bisync against a local backend: first-sync backup, conflict copy plus journal merge, mass-delete guard, desktop round trip. Skipped without rclone 1.66+ unless `OMARKIE_REQUIRE_RCLONE=1`; CI sets it and installs a pinned, checksum-verified rclone (`scripts/install-rclone.sh`).
- `tests/companion-browser.mjs`: phone size. Import, offline search and edits of a note, a board and a Base, suspend-safe draft, export as conflict copies, clean removal. Records every request: none leaves the site or names a note. Runs again on the public address after each publication.
- `tests/companion-storage-browser.mjs`: random edits and exports read back exactly and never take a desktop file's path; two tabs cannot overwrite each other.
- `tests/companion-update-browser.mjs`: every order of up to four openings, closings, reloads and one new version: an open page keeps its text and its files.
