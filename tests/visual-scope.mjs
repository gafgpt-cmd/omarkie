import sharp from "sharp";

// The shell flow owns the chrome around the document: toolbar, sidebar and status bar. Every other flow is compared
// on what is left, so chrome drift fails the shell views once instead of every view of every flow.
export const CHROME = [".toolbar", ".sidebar", ".statusbar"];
export const OWNER = "shell";
export const scoped = flow => flow !== OWNER;

// Runs in the page: CSS-pixel boxes [left, top, right, bottom] of the shown chrome.
export const chromeBoxesInPage = selectors => selectors.flatMap(selector => [...document.querySelectorAll(selector)]
  .map(node => node.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0).map(r => [r.left, r.top, r.right, r.bottom]));

// Paints each box solid magenta, padded 2 px like the counter mask; the same boxes applied to the capture and its reference
// leave chrome out of the comparison without touching the stored references.
export async function maskBoxes(png, boxes, dpr, width, height) {
  if (!boxes.length) return png;
  return sharp(png).composite(boxes.map(([left, top, right, bottom]) => {
    const x = Math.max(0, Math.floor(left * dpr) - 2), y = Math.max(0, Math.floor(top * dpr) - 2);
    return { input: { create: { width: Math.min(width, Math.ceil(right * dpr) + 2) - x, height: Math.min(height, Math.ceil(bottom * dpr) + 2) - y,
      channels: 4, background: "#FF00FF" } }, left: x, top: y };
  })).png().toBuffer();
}
