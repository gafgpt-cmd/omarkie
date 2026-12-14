// OM-160: say which speech engine won, or what to set up and why a found one was not used.
import { t } from "../i18n";
import type { VoiceInfo } from "./voice-client";

export function voiceEngineLabel(info: Pick<VoiceInfo, "engine" | "source">) {
  if (info.source === "env") return "OMARKIE_STT";
  if (info.source === "file") return t("Speech command saved in app data");
  if (info.source === "omarchy") return t("{{engine}} (Omarchy dictation default)", { engine: info.engine ?? "" });
  if (info.source === "path") return t("{{engine}} (found on this computer)", { engine: info.engine ?? "" });
  return t("None");
}

export function voiceSkipped(notes: VoiceInfo["notes"]) {
  return notes.map(note => note.reason === "cloud"
    ? t("Superwhisper is in cloud mode, so it is not used: audio would leave this computer. Switch it to an offline model.")
    : note.reason === "unknown-mode" ? t("Superwhisper's mode could not be read, so it is not used.")
      : note.reason === "missing" ? t("{{engine}} is the Omarchy dictation default but is not installed.", { engine: note.engine })
        : note.reason === "no-model" ? t("whisper-cli has no model in ~/.local/share/whisper.cpp/models.")
          : t("{{engine}} cannot transcribe a file, so it is not used.", { engine: note.engine })).join(" ");
}

export function voiceSetupHint(info: Pick<VoiceInfo, "configured" | "notes">) {
  if (info.configured) return "";
  const why = voiceSkipped(info.notes);
  return [t("Set up voice: choose voxtype in Omarchy Setup > Defaults > Dictation, install whisper-cli with a model, or set OMARKIE_STT."),
    ...(why ? [why] : []), t("Voxtype's default model is English only; Spanish needs a multilingual model.")].join(" ");
}
