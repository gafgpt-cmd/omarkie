import { t } from "./i18n";

// The sync engines word their outcomes in English and store them that way; this is where a person's language is applied.
// An error with a code from anywhere else is internal text and never becomes the message.
export function syncText(message = "", code?: string): string {
  const known: Record<string, string> = {
    "Remote refused the token. Save a current token in Sync settings.": t("Remote refused the token. Save a current token in Sync settings."),
    "Remote repository was not found.": t("Remote repository was not found."),
    "Remote is unreachable. Work stays local; try again when online.": t("Remote is unreachable. Work stays local; try again when online."),
    "The server took too long to answer. It may be slow or offline. Work stays local; try again later.": t("The server took too long to answer. It may be slow or offline. Work stays local; try again later."),
    "Remove the user name or token from the remote URL.": t("Remove the user name or token from the remote URL."),
    "Sync needs an HTTPS git remote. Set one in Sync settings.": t("Sync needs an HTTPS git remote. Set one in Sync settings."),
    "Use the repository address that starts with https://.": t("Use the repository address that starts with https://."),
    "Vault settings.json is not valid JSON; fix it before syncing.": t("Vault settings.json is not valid JSON; fix it before syncing."),
    "Paste the HTTPS remote first.": t("Paste the HTTPS remote first."),
    "Branch name is not valid.": t("Branch name is not valid."),
    "This vault is not a git repository at its root. Set one up in git first.": t("This vault is not a git repository at its root. Set one up in git first."),
    "This vault is open read-only. Close the other window or wait for it to finish.": t("This vault is open read-only. Close the other window or wait for it to finish."),
    "Git ignores part of .omarkie, so glass ops or boards cannot sync. Remove it from .gitignore first.": t("Git ignores part of .omarkie, so glass ops or boards cannot sync. Remove it from .gitignore first."),
    "This repository has no origin remote. Add one in git, then try again.": t("This repository has no origin remote. Add one in git, then try again."),
    "The repository remote is not HTTPS. Set an HTTPS remote in Sync settings.": t("The repository remote is not HTTPS. Set an HTTPS remote in Sync settings."),
    "Files changed during sync. Local edits were kept; sync again to merge them.": t("Files changed during sync. Local edits were kept; sync again to merge them."),
    "The remote changed while sending. Settle the files below, then sync again.": t("The remote changed while sending. Settle the files below, then sync again."),
    "A sync is already running for this vault.": t("A sync is already running for this vault."),
    "Check out a branch before syncing.": t("Check out a branch before syncing."),
    "Remote is empty.": t("Remote is empty."),
    "Pulled the vault.": t("Pulled the vault."),
    "Name a Drive folder such as Omarkie/Notes: no colon, backslash, empty part, . or ..": t("Name a Drive folder such as Omarkie/Notes: no colon, backslash, empty part, . or .."),
    "Drive sync stopped before it finished because the folder closed. Nothing is lost; the next sync picks up where it stopped.": t("Drive sync stopped before it finished because the folder closed. Nothing is lost; the next sync picks up where it stopped."),
    "Drive sync stopped: every file changed on one side, which is often a copy or clock mistake. Nothing was changed. Check both folders; if the changes are wanted, choose Sync anyway.": t("Drive sync stopped: every file changed on one side, which is often a copy or clock mistake. Nothing was changed. Check both folders; if the changes are wanted, choose Sync anyway."),
    "Another Drive sync is running for this folder. Try again in a few minutes.": t("Another Drive sync is running for this folder. Try again in a few minutes."),
    "Google refused the login. Connect the Google account again.": t("Google refused the login. Connect the Google account again."),
    "Google Drive is unreachable. Work stays local; try again when online.": t("Google Drive is unreachable. Work stays local; try again when online."),
    "Drive sync lost track of the last sync. Run First sync again: it keeps the files of both sides.": t("Drive sync lost track of the last sync. Run First sync again: it keeps the files of both sides."),
    "Install rclone 1.66 or newer first.": t("Install rclone 1.66 or newer first."),
    "Choose a Google Drive account that rclone knows.": t("Choose a Google Drive account that rclone knows."),
    "A Google login is already waiting in the browser.": t("A Google login is already waiting in the browser."),
    "Name the account with letters, digits, dot, dash or underscore.": t("Name the account with letters, digits, dot, dash or underscore."),
    "rclone already has an account with that name. Choose it from the list or pick another name.": t("rclone already has an account with that name. Choose it from the list or pick another name."),
    "Google login cancelled.": t("Google login cancelled."),
    "The Google login did not finish. Try Connect again.": t("The Google login did not finish. Try Connect again."),
    "A Drive sync is already running for this folder.": t("A Drive sync is already running for this folder."),
    "Choose a Google account and a Drive folder first.": t("Choose a Google account and a Drive folder first."),
    "Run First sync to join this folder with the Drive folder.": t("Run First sync to join this folder with the Drive folder."),
    "Joined this folder with Google Drive.": t("Joined this folder with Google Drive."),
    "Synced with Google Drive.": t("Synced with Google Drive."),
    "Saved sync token cannot be unlocked on this keychain.": t("Saved sync token cannot be unlocked on this keychain."),
    "Saved sync token cannot be unlocked. Save it again.": t("Saved sync token cannot be unlocked. Save it again."),
    "Paste a token first.": t("Paste a token first."),
    "Your keychain backend is basic_text, which stores secrets in plain text. Use the token for this session only, or unlock a system keyring and try again.": t("Your keychain backend is basic_text, which stores secrets in plain text. Use the token for this session only, or unlock a system keyring and try again."),
    "The OS keychain is not available. Use the token for this session only, or unlock a system keyring and try again.": t("The OS keychain is not available. Use the token for this session only, or unlock a system keyring and try again."),
    "Already up to date.": t("Already up to date."),
    "Pulled remote changes.": t("Pulled remote changes."),
    "Pushed local changes.": t("Pushed local changes."),
    "Some files changed on both devices. Settle each one below, then sync again.": t("Some files changed on both devices. Settle each one below, then sync again."),
    "Synced with Google Drive. Some notes changed on both sides; both versions are kept.": t("Synced with Google Drive. Some notes changed on both sides; both versions are kept."),
    "Sync failed.": t("Sync failed."),
    "changed locally during sync": t("changed locally during sync"),
    "deleted locally, changed remotely": t("deleted locally, changed remotely"),
    "changed locally, deleted remotely": t("changed locally, deleted remotely"),
    "changed on both sides": t("changed on both sides"),
  };
  if (Object.hasOwn(known, message)) return known[message];
  let found = /^Uploaded files: (\d+)\.$/.exec(message);
  if (found) return t("Uploaded files: {{files}}.", { files: found[1] });
  found = /^(\d+) files merged(?:, (\d+) journals unioned)?\.$/.exec(message);
  if (found) return found[2] ? t("Files merged: {{files}}. Journals combined: {{journals}}.", { files: found[1], journals: found[2] }) : t("Files merged: {{files}}.", { files: found[1] });
  found = /^changed here and on Drive; Drive's version is (.+)$/.exec(message);
  if (found) return t("changed here and on Drive; Drive's version is {{name}}", { name: found[1] });
  found = /^Drive sync stopped before deleting more than (\d+)% /.exec(message);
  if (found) return t("Drive sync stopped before deleting more than {{percent}}% of the files on one side. Nothing was deleted. Check both folders; if the deletes are wanted, choose Sync anyway.", { percent: found[1] });
  if (/^Remote returned HTTP /.test(message)) return t("The remote server refused the request. Try again later.");
  if (/^(rclone exited|Drive sync failed)/.test(message) || (code && !/^(SYNC|DRIVE|TOKEN)_/.test(code))) return t("Sync failed.");
  return message;
}
