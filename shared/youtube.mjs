// OM-165: a YouTube embed or link as a Timeline source. The video id is the only thing read from the URL.
const hosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com", "youtu.be"]);
const videoId = /^[\w-]{11}$/u;

export function youtubeId(src) {
  let url;
  try { url = new URL(String(src)); } catch { return null; }
  if (url.protocol !== "https:" || !hosts.has(url.hostname)) return null;
  const [first, second] = url.pathname.split("/").filter(Boolean);
  const id = url.hostname === "youtu.be" ? first : first === "embed" || first === "shorts" || first === "live" ? second : first === "watch" ? url.searchParams.get("v") : null;
  return id && videoId.test(id) ? id : null;
}

// The Timeline card's own player: the privacy-enhanced host, the postMessage API on.
export const youtubeEmbed = id => `https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1&playsinline=1&rel=0`;
export const youtubeWatch = id => `https://www.youtube.com/watch?v=${id}`;
