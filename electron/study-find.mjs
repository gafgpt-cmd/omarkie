// Study it up, online tier: video metadata through yt-dlp search. Nothing is downloaded; only the query leaves the machine.
import { execFile } from "node:child_process";

const timeoutMs = 20_000;
const dateOf = value => /^\d{8}$/.test(String(value ?? "")) ? `${String(value).slice(0, 4)}-${String(value).slice(4, 6)}-${String(value).slice(6)}` : "";

export function searchVideos(query, { limit = 2, bin = process.env.OMARKIE_YTDLP?.trim() || "yt-dlp" } = {}) {
  const count = Math.max(1, Math.min(limit, 5));
  const args = ["--ignore-config", "--flat-playlist", "--dump-json", "--skip-download", "--no-warnings", `ytsearch${count}:${query}`];
  // A JavaScript stand-in runs through this runtime's own node: Windows cannot spawn a script file directly (EFTYPE).
  const script = /\.[cm]?js$/i.test(bin);
  return new Promise(resolve => {
    execFile(script ? process.execPath : bin, script ? [bin, ...args] : args,
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true, ...(script ? { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } } : {}) }, (error, stdout) => {
        if (error && !stdout) return resolve({ videos: [], error: error.code === "ENOENT" ? "yt-dlp is not installed." : "Video search failed." });
        const videos = [];
        for (const line of String(stdout).split("\n")) {
          let row;
          try { row = JSON.parse(line); } catch { continue; }
          const id = typeof row?.id === "string" && /^[\w-]{6,20}$/.test(row.id) ? row.id : "";
          if (!id) continue;
          videos.push({ url: `https://www.youtube.com/watch?v=${id}`, title: String(row.title ?? "").trim().slice(0, 300) || id,
            channel: String(row.channel ?? row.uploader ?? "").trim().slice(0, 120), date: dateOf(row.upload_date) });
          if (videos.length >= count) break;
        }
        resolve({ videos });
      });
  });
}
