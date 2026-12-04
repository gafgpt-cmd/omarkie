// G18: one sticker sheet for the renderer, print, Markdown flatten and the CLI.
// Every mark is SVG text, so an export writes it as a file instead of rasterizing.
const emoji = { smile: "🙂", cool: "😎", think: "🤔", fire: "🔥", bulb: "💡", "thumbs-up": "👍" };

const names = {
  star: "Star sticker", check: "Check sticker", cross: "Red cross sticker", warning: "Red warning sticker",
  question: "Question sticker", heart: "Heart sticker", smile: "Smile sticker", cool: "Cool sticker",
  think: "Thinking sticker", fire: "Fire sticker", bulb: "Idea sticker", "thumbs-up": "Thumbs up sticker",
};

export function stickerName(id) {
  const value = String(id ?? "");
  if (/^number-[1-9]$/.test(value)) return `Number ${value.slice(7)} sticker`;
  return names[value] ?? `${value || "Sticker"} sticker`;
}

export function stickerMarkup(id) {
  if (/^number-[1-9]$/.test(id)) {
    return `<circle cx="16" cy="16" r="15" fill="#ffffff"/><circle cx="16" cy="16" r="13.2" fill="#334155" stroke="#1e293b" stroke-width="1"/><path d="M6.8 11.4A10.8 10.8 0 0 1 25.2 11.4" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="1.6" stroke-linecap="round"/><text x="16" y="16.8" text-anchor="middle" dominant-baseline="central" fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="700">${id.slice(7)}</text>`;
  }
  switch (id) {
    case "star": return `<path d="M16 3.2 19.6 11.4 28.5 12.1 21.7 18.1 23.8 26.8 16 22.1 8.2 26.8 10.3 18.1 3.5 12.1 12.4 11.4Z" fill="#ffffff" stroke="#ffffff" stroke-width="3.6" stroke-linejoin="round"/><path d="M16 3.2 19.6 11.4 28.5 12.1 21.7 18.1 23.8 26.8 16 22.1 8.2 26.8 10.3 18.1 3.5 12.1 12.4 11.4Z" fill="#f5be1a" stroke="#c58b06" stroke-width="1.2" stroke-linejoin="round"/><path d="M16 5.8 18.4 11.4 13.6 11.4Z" fill="#fff7cc" fill-opacity="0.55"/>`;
    case "check": return `<circle cx="16" cy="16" r="15" fill="#ffffff"/><circle cx="16" cy="16" r="13.2" fill="#2d9d5c" stroke="#217946" stroke-width="1"/><path d="M6.8 11.4A10.8 10.8 0 0 1 25.2 11.4" fill="none" stroke="#ffffff" stroke-opacity="0.24" stroke-width="1.6" stroke-linecap="round"/><path d="M9.6 16.5 14.1 21 22.8 11.4" fill="none" stroke="#ffffff" stroke-width="3.1" stroke-linecap="round" stroke-linejoin="round"/>`;
    case "cross": return `<circle cx="16" cy="16" r="15" fill="#ffffff"/><circle cx="16" cy="16" r="13.2" fill="#d63a31" stroke="#a6251d" stroke-width="1"/><path d="M6.8 11.4A10.8 10.8 0 0 1 25.2 11.4" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="1.6" stroke-linecap="round"/><path d="M10.8 10.8 21.2 21.2M21.2 10.8 10.8 21.2" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>`;
    case "warning": return `<path d="M16 3.6 29.4 27.6H2.6Z" fill="#ffffff" stroke="#ffffff" stroke-width="3.6" stroke-linejoin="round"/><path d="M16 3.6 29.4 27.6H2.6Z" fill="#d63a31" stroke="#a6251d" stroke-width="1.3" stroke-linejoin="round"/><path d="M16 10.6v8.6" stroke="#ffffff" stroke-width="3.1" stroke-linecap="round"/><circle cx="16" cy="23.4" r="1.9" fill="#ffffff"/>`;
    case "question": return `<circle cx="16" cy="16" r="15" fill="#ffffff"/><circle cx="16" cy="16" r="13.2" fill="#2b6cb0" stroke="#1f5187" stroke-width="1"/><path d="M6.8 11.4A10.8 10.8 0 0 1 25.2 11.4" fill="none" stroke="#ffffff" stroke-opacity="0.24" stroke-width="1.6" stroke-linecap="round"/><path d="M12.3 12.2a3.8 3.8 0 0 1 7.4 1c0 2.3-2.5 2.9-3.3 4.2-.3.5-.4 1-.4 1.6" fill="none" stroke="#ffffff" stroke-width="2.9" stroke-linecap="round" stroke-linejoin="round"/><circle cx="16" cy="23.2" r="1.8" fill="#ffffff"/>`;
    case "heart": return `<path d="M16 27.6S4.8 20.4 4.8 12.8A6.4 6.4 0 0 1 16 8.8a6.4 6.4 0 0 1 11.2 4c0 7.6-11.2 14.8-11.2 14.8Z" fill="#ffffff" stroke="#ffffff" stroke-width="3.6" stroke-linejoin="round"/><path d="M16 27.6S4.8 20.4 4.8 12.8A6.4 6.4 0 0 1 16 8.8a6.4 6.4 0 0 1 11.2 4c0 7.6-11.2 14.8-11.2 14.8Z" fill="#e3456b" stroke="#b62d4e" stroke-width="1.2" stroke-linejoin="round"/><path d="M9.6 11.2a2.6 2.6 0 0 1 3.4-1.2" fill="none" stroke="#ffffff" stroke-opacity="0.45" stroke-width="1.5" stroke-linecap="round"/>`;
    default: {
      const value = emoji[id];
      if (!value) return `<path d="M16 3.2 19.6 11.4 28.5 12.1 21.7 18.1 23.8 26.8 16 22.1 8.2 26.8 10.3 18.1 3.5 12.1 12.4 11.4Z" fill="#ffffff" stroke="#ffffff" stroke-width="3.6" stroke-linejoin="round"/><path d="M16 3.2 19.6 11.4 28.5 12.1 21.7 18.1 23.8 26.8 16 22.1 8.2 26.8 10.3 18.1 3.5 12.1 12.4 11.4Z" fill="#f5be1a" stroke="#c58b06" stroke-width="1.2" stroke-linejoin="round"/>`;
      return `<circle cx="16" cy="16" r="14.8" fill="#ffffff" stroke="#e2e8f0" stroke-width="0.9"/><text x="16" y="17" text-anchor="middle" dominant-baseline="central" font-size="19.5" font-family="'Noto Color Emoji', 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif">${value}</text>`;
    }
  }
}

export function stickerSvg(id, { size = 72 } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32" role="img" aria-label="${stickerName(id).replaceAll("&", "&amp;").replaceAll('"', "&quot;")}">${stickerMarkup(id)}</svg>`;
}
