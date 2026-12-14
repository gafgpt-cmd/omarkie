import { spawn } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { hookArguments } from "./cli-hook.mjs";
import { t } from "./i18n.mjs";

// No OMARKIE_TTS: use an offline system voice when one is installed, reading the text from stdin.
const voices = [["spd-say", "-w", "-e"], ["espeak-ng", "--stdin"], ["espeak", "--stdin"]];

export async function offlineVoice(path = process.env.PATH ?? "") {
  for (const [name, ...args] of voices) {
    for (const folder of path.split(delimiter).filter(Boolean)) {
      const file = join(folder, name);
      try { await access(file, constants.X_OK); return JSON.stringify([file, ...args]); }
      catch { /* not here */ }
    }
  }
  return "";
}

export function speak(configured, text, signal) {
  if (signal.aborted) return;
  const argv = hookArguments(configured);
  if (!argv) throw new Error(t("朗读设置无效：请检查 OMARKIE_TTS。"));
  return new Promise((resolve, reject) => {
    const [command, ...args] = argv;
    const child = spawn(command, args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true, signal, killSignal: "SIGKILL" });
    let failure;
    child.on("error", error => { failure = error; });
    child.stdin.on("error", error => { failure ??= error; });
    child.once("close", code => {
      if (signal.aborted || code === 0 && !failure) resolve();
      else if (["ENOENT", "EACCES", "EPERM"].includes(failure?.code)) reject(new Error(t("无法启动朗读程序：请检查 OMARKIE_TTS。")));
      else reject(new Error(t("朗读程序未能完成播放。")));
    });
    child.stdin.end(text, "utf8");
  });
}
