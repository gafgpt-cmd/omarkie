import { useEffect, useRef, useState, type RefObject } from "react";
import { t } from "../../i18n";
import { cancelTranscribe, transcribeCapture, VoiceRecorder, voiceInfo, type VoiceInfo } from "../../voice/voice-client";

interface Recording { capture: VoiceRecorder; id: string; timer?: number; transcribing?: boolean }
type Phase = "idle" | "starting" | "recording" | "transcribing";

function discard(recording: Recording) {
  window.clearTimeout(recording.timer);
  recording.capture.cancel();
  if (recording.transcribing) cancelTranscribe(recording.id);
}

export function useFoldDictation(input: RefObject<HTMLTextAreaElement | null>, append: (text: string) => void,
  setError: (message: string) => void, ephemeral = false) {
  const run = useRef<Recording>(null);
  const [voice, setVoice] = useState<VoiceInfo | null | undefined>(() =>
    window.desktop?.voice && VoiceRecorder.supported() ? undefined : null);
  const [phase, setPhase] = useState<Phase>("idle");
  useEffect(() => {
    let live = true;
    if (window.desktop?.voice && VoiceRecorder.supported()) void voiceInfo().then(info => { if (live) setVoice(info); });
    return () => {
      live = false;
      const recording = run.current;
      run.current = null;
      if (recording) discard(recording);
    };
  }, []);

  function cancel() {
    const recording = run.current;
    if (!recording) return;
    run.current = null;
    discard(recording);
    setPhase("idle");
    input.current?.focus();
  }

  async function finish(recording: Recording) {
    if (run.current !== recording || recording.transcribing) return;
    window.clearTimeout(recording.timer);
    recording.transcribing = true;
    setPhase("transcribing");
    try {
      const part = await recording.capture.stop();
      if (run.current !== recording) return;
      const reply = await transcribeCapture(part.wav, { language: voice?.language, id: recording.id, discardOnFailure: ephemeral });
      if (run.current !== recording) return;
      if (reply.ok && reply.text) append(reply.text);
      else setError(!ephemeral && reply.message ? reply.message : reply.code === "no-speech" || reply.ok
        ? t("No speech was heard.") : t("Could not transcribe locally. Try again or type your explanation."));
    } catch (error) {
      if (run.current === recording) setError(ephemeral ? t("Could not transcribe locally. Try again or type your explanation.") : (error as Error).message);
    } finally {
      if (run.current === recording) { run.current = null; setPhase("idle"); input.current?.focus(); }
    }
  }

  async function toggle() {
    if (run.current) { if (phase === "recording") void finish(run.current); return; }
    if (!voice?.valid) return;
    const recording: Recording = { capture: new VoiceRecorder(), id: crypto.randomUUID() };
    run.current = recording;
    setPhase("starting"); setError("");
    try {
      await recording.capture.start();
      if (run.current !== recording) { recording.capture.cancel(); return; }
      setPhase("recording");
      recording.timer = window.setTimeout(() => void finish(recording), (ephemeral ? Math.min(voice.maxSeconds, 120) : voice.maxSeconds) * 1000);
    } catch {
      recording.capture.cancel();
      if (run.current === recording) {
        run.current = null;
        setPhase("idle");
        setError(t("Could not start the microphone. Check its permission or type your explanation."));
      }
    }
  }

  const status = phase === "idle" ? "" : t(phase === "recording" ? "Recording…" : phase === "transcribing" ? "Transcribing…" : "Starting microphone…");
  return { ready: !!voice?.valid, available: voice === undefined ? undefined : !!voice?.valid, phase, status, toggle, cancel, busy: () => !!run.current };
}
