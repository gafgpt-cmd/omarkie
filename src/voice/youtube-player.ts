// OM-165: a YouTube embed behind a media element's face (time, duration, paused, play, pause, seek and its
// events), so the Timeline's one clock drives it too. Speaks the embed's postMessage protocol; no script is loaded.
import { youtubeEmbed } from "../../shared/youtube.mjs";

const origin = new URL(youtubeEmbed("xxxxxxxxxxx")).origin;
// YouTube player states: 1 playing, 3 buffering; anything else is paused.
const running = (state: number) => state === 1 || state === 3;

export class YouTubePlayer extends EventTarget {
  duration = 0;
  paused = true;
  readyState = 0;
  private time = 0;
  private frame: HTMLIFrameElement | null = null;
  private knock: number | undefined;

  get currentTime() { return this.time; }
  set currentTime(seconds: number) {
    this.time = seconds;
    this.command("seekTo", [seconds, true]);
    this.dispatchEvent(new Event("seeked"));
  }

  // The embed answers once it hears "listening"; knock until it does. Null detaches.
  attach(frame: HTMLIFrameElement | null) {
    if (frame === this.frame) return;
    this.frame = frame;
    window.clearInterval(this.knock);
    window.removeEventListener("message", this.receive);
    if (!frame) return;
    window.addEventListener("message", this.receive);
    const listen = () => this.post({ event: "listening", id: 1, channel: "widget" });
    frame.addEventListener("load", listen);
    this.knock = window.setInterval(listen, 250);
  }

  play() { this.command("playVideo"); return Promise.resolve(); }
  pause() { this.command("pauseVideo"); }

  private post(message: Record<string, unknown>) {
    this.frame?.contentWindow?.postMessage(JSON.stringify(message), origin);
  }

  private command(func: string, args: unknown[] = []) { this.post({ event: "command", func, args, id: 1, channel: "widget" }); }

  private state(next: number) {
    const paused = !running(next);
    if (paused === this.paused) return;
    this.paused = paused;
    this.dispatchEvent(new Event(paused ? "pause" : "play"));
    if (next === 0) this.dispatchEvent(new Event("ended"));
  }

  private receive = (event: MessageEvent) => {
    if (!this.frame || event.source !== this.frame.contentWindow || event.origin !== origin) return;
    let data: { event?: string; info?: unknown };
    try { data = typeof event.data === "string" ? JSON.parse(event.data) : event.data; } catch { return; }
    if (!data || typeof data !== "object") return;
    if (data.event === "onReady") {
      window.clearInterval(this.knock);
      for (const name of ["onStateChange", "onError"]) this.command("addEventListener", [name]);
    } else if (data.event === "onStateChange" && typeof data.info === "number") this.state(data.info);
    else if (data.event === "onError") this.dispatchEvent(new Event("error"));
    else if ((data.event === "infoDelivery" || data.event === "initialDelivery") && data.info && typeof data.info === "object") {
      window.clearInterval(this.knock);
      const info = data.info as { currentTime?: unknown; duration?: unknown; playerState?: unknown };
      if (typeof info.duration === "number" && info.duration > 0 && info.duration !== this.duration) {
        this.duration = info.duration;
        this.readyState = Math.max(this.readyState, 1);
        this.dispatchEvent(new Event("loadedmetadata"));
        this.dispatchEvent(new Event("durationchange"));
      }
      if (typeof info.currentTime === "number") { this.time = info.currentTime; this.dispatchEvent(new Event("timeupdate")); }
      if (typeof info.playerState === "number") this.state(info.playerState);
    }
  };
}
