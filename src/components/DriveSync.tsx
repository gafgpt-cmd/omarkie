import { useCallback, useEffect, useState } from "react";
import { Cloud, Loader2 } from "lucide-react";
import { host } from "../host";
import { t } from "../i18n";
import { syncText } from "../syncText";

interface DriveConflict { path: string; reason: string }
interface DriveLast { state?: string; message?: string; conflicts?: DriveConflict[] }
interface DriveStatus {
  rclone: { installed: boolean; version: string | null; supported: boolean };
  remotes: string[]; remote: string | null; folder: string; ready: boolean; last: DriveLast | null;
  connecting: { url: string | null } | null; backups: { local: string; drive: string | null };
}

// Google Drive through rclone. rclone runs the Google login in the user's browser and keeps the token in its own config.
export default function DriveSync({ notify }: { notify(message: string): void }) {
  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [remoteDraft, setRemote] = useState<string | null>(null);
  const [folderDraft, setFolder] = useState<string | null>(null);
  const [account, setAccount] = useState("gdrive");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [guard, setGuard] = useState(false);

  const refresh = useCallback(async () => host.sync!({ action: "drive-status" }).then(reply => {
    const next = reply as DriveStatus;
    setStatus(next);
    return next;
  }), []);
  useEffect(() => {
    void refresh().catch((problem: Error & { code?: string }) => setError(syncText(problem.message, problem.code)));
  }, [refresh]);
  // The login address shows here too, in case no browser opened.
  useEffect(() => {
    if (busy !== "connect") return;
    const timer = window.setInterval(() => { void refresh().catch(() => {}); }, 1500);
    return () => window.clearInterval(timer);
  }, [busy, refresh]);

  const act = async (label: string, request: Record<string, unknown>) => {
    setBusy(label);
    setError("");
    setGuard(false);
    try {
      return await host.sync!(request);
    } catch (problem) {
      const failure = problem as Error & { code?: string };
      setError(syncText(failure.message, failure.code));
      setGuard(failure.code === "DRIVE_GUARD");
      return null;
    } finally {
      setBusy("");
      await refresh().catch(() => {});
    }
  };
  const connect = async () => {
    const name = account.trim();
    if (await act("connect", { action: "drive-connect", name })) { setRemote(name); notify(t("Google account connected.")); }
  };
  const remote = remoteDraft ?? status?.remote ?? status?.remotes[0] ?? "";
  const folder = folderDraft ?? status?.folder ?? "";
  const changed = !!status && (status.remote !== remote || status.folder !== folder.trim());
  const sync = async (options: { first?: boolean; force?: boolean }) => {
    if (changed) {
      if (!await act("save", { action: "drive-configure", remote, folder })) return;
      setRemote(null);
      setFolder(null);
    }
    const result = await act("sync", { action: "drive-now", ...options }) as { message?: string } | null;
    if (result) notify(syncText(result.message) || t("Sync finished."));
  };

  const last = status?.last, conflicts = last?.conflicts ?? [];
  const first = !status?.ready || changed;
  return <fieldset className="sync-token sync-drive" data-testid="drive-sync">
    <legend>Google Drive</legend>
    {!status ? <p className="sync-muted">{error || t("Reading Drive setup…")}</p> : !status.rclone.installed ? <p className="sync-muted">{t("Google Drive sync uses rclone, a free tool you install separately. Install rclone 1.66 or newer, then reopen Sync.")}</p>
      : !status.rclone.supported ? <p className="sync-warning">{t("rclone {{version}} is too old for safe two-way sync. Install rclone 1.66 or newer.", { version: status.rclone.version ?? "?" })}</p>
        : <>
          {status.remotes.length ? <label className="workspace-field">{t("Google account")}
            <select aria-label={t("Google account")} value={remote} onChange={event => setRemote(event.target.value)}>
              {status.remotes.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </label> : <p className="sync-muted">{t("No Google account is connected yet.")}</p>}
          <div className="sync-row">
            <input aria-label={t("New account name")} value={account} onChange={event => setAccount(event.target.value)} />
            <button type="button" disabled={!!busy || !account.trim()} onClick={() => void connect()}>{t("Connect a Google account")}</button>
          </div>
          {busy === "connect" && <div className="sync-muted" role="status">
            <p><Loader2 size={13} className="sync-spin" /> {t("Finish the Google login in your browser. Omarkie never sees your password or token.")}</p>
            {status.connecting?.url && <p>{t("If no browser opened, visit:")} <code>{status.connecting.url}</code></p>}
            <button type="button" onClick={() => void host.sync!({ action: "drive-cancel" })}>{t("Cancel")}</button>
          </div>}
          <label className="workspace-field">{t("Drive folder")}
            <input aria-label={t("Drive folder")} value={folder} placeholder="Omarkie/Notes" onChange={event => setFolder(event.target.value)} />
          </label>
          {first && <p className="sync-muted">{t("First sync joins this folder with the Drive folder: files on one side are copied to the other; when both have a file, the newer one wins and the older is backed up.")}</p>}
          <div className="sync-row">
            <button type="button" data-testid="drive-sync-now" disabled={!!busy || !remote || !folder.trim()} onClick={() => void sync({ first })}>
              {busy === "sync" ? <Loader2 size={15} className="sync-spin" /> : <Cloud size={15} />}{busy === "sync" ? t("Syncing…") : first ? t("First sync") : t("Sync Drive now")}
            </button>
            {(guard || last?.state === "guard") && <button type="button" disabled={!!busy} onClick={() => void sync({ force: true })}>{t("Sync anyway")}</button>}
          </div>
          {last && <p className="sync-last" data-state={last.state}>{last.state === "conflict" ? t("Last sync needs attention: {{message}}", { message: syncText(last.message) }) : last.state === "error" || last.state === "guard" ? t("Last sync failed: {{message}}", { message: syncText(last.message) }) : t("Last sync: {{message}}", { message: syncText(last.message) })}</p>}
          {conflicts.length > 0 && <div className="sync-conflicts" role="alert">
            <strong>{t("Conflicts")}</strong>
            <ul>{conflicts.map(item => <li key={item.path}><code>{item.path}</code> — {syncText(item.reason)}</li>)}</ul>
          </div>}
          {status.backups.drive && <p className="sync-muted">{t("Replaced and deleted files are kept in {{local}} and in the Drive folder {{drive}}.", { local: status.backups.local, drive: status.backups.drive })}</p>}
        </>}
    {status && error && error !== syncText(last?.message) && <p className="sync-warning" role="alert">{error}</p>}
  </fieldset>;
}
