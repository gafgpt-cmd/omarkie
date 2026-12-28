// Just under 4:3, the shape cameras and phones shoot, so a photo cropped by a few pixels still counts; 5:4 and square stay out.
const landscapeRatio = 1.3;
// Taller than any phone screen: a long screenshot or flowchart, unreadable at a photo's height, so it keeps the column's width.
const stripRatio = 0.4;
// Photos and video stills start at 320 × 180; a smaller picture is an icon, and a flatter one a badge or a rule.
const photoWidth = 320, photoHeight = 100;

/** How a picture alone on its line meets the text column: "wide" fills it, "upright" is kept to a height; undefined follows the scale limit alone. */
export function pictureShape(width: number, height: number): "wide" | "upright" | undefined {
  const ratio = width / height;
  if (ratio >= landscapeRatio) return width >= photoWidth && height >= photoHeight ? "wide" : undefined;
  return ratio >= stripRatio ? "upright" : undefined;
}

/** Marks a picture for the shape rules in styles.css. A style or align the writer gave may size or float it, so it is left alone. */
export function shapePicture(image: HTMLImageElement, [width, height]: readonly [number, number]) {
  if (image.hasAttribute("style") || image.hasAttribute("align")) return;
  const shape = pictureShape(width, height);
  if (shape) image.classList.add(`md-${shape}-image`);
  // The stylesheet limits the width, not the height: a height limit would leave an empty frame beside the picture.
  if (shape === "upright") image.style.setProperty("--picture-ratio", String(Number((width / height).toFixed(4))));
}
