// G17 smart ink: geometric gesture recognition over one pen stroke. No ML, no DOM.
// Thresholds are the G17 study's: 24 px minimum path, 16 px underline, 12 px closure slack,
// 0.12 * path length closure, 0.35 line-height flatness and 60% of points inside one text line.
// Nothing here decides what text a circle encloses; the renderer owns the DOM for that.
export const gestureDefaults = {
  minLength: 24,
  minPoints: 4,
  underline: { length: 16, flatness: 0.35, inside: 0.6, over: 0.2, foot: 0.72 },
  circle: { slack: 12, factor: 0.12, tight: 0.06, area: 600, size: 12 },
  arrow: { length: 56, chord: 36, head: 34, turn: 18 },
  confident: 0.8,
};

const finite = value => typeof value === "number" && Number.isFinite(value);

export function pointsOf(points) {
  const out = [];
  for (const point of points ?? []) {
    const x = Array.isArray(point) ? point[0] : point?.x;
    const y = Array.isArray(point) ? point[1] : point?.y;
    if (finite(x) && finite(y)) out.push([x, y]);
  }
  return out;
}

export function pathLength(points) {
  let length = 0;
  for (let index = 1; index < points.length; index++)
    length += Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]);
  return length;
}

export function bounds(points) {
  const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

export const centroid = points => {
  let x = 0, y = 0;
  for (const point of points) { x += point[0]; y += point[1]; }
  return { x: x / Math.max(1, points.length), y: y / Math.max(1, points.length) };
};

export const chordOf = points => points.length < 2 ? 0 : Math.hypot(points.at(-1)[0] - points[0][0], points.at(-1)[1] - points[0][1]);

// Shoelace area of the sampled path; a scribble that doubles back still has a real area,
// which is why closure alone never makes a circle.
export function polygonArea(points) {
  let area = 0;
  for (let index = 0; index < points.length; index++) {
    const [x1, y1] = points[index], [x2, y2] = points[(index + 1) % points.length];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const onSegment = (a, b, c) => Math.abs(cross(a, b, c)) < 0.001 && c[0] >= Math.min(a[0], b[0]) - 0.001 &&
  c[0] <= Math.max(a[0], b[0]) + 0.001 && c[1] >= Math.min(a[1], b[1]) - 0.001 && c[1] <= Math.max(a[1], b[1]) + 0.001;

function crossing(a, b, c, d) {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (d1 === 0 && onSegment(c, d, a)) || (d2 === 0 && onSegment(c, d, b)) ||
    (d3 === 0 && onSegment(a, b, c)) || (d4 === 0 && onSegment(a, b, d));
}

// Sampled so a dense stroke does not cost O(n^2): 96 segments is plenty to spot a lasso.
export function selfCrossings(points, limit = 96) {
  const step = Math.max(1, Math.ceil(points.length / limit));
  const sample = [];
  for (let index = 0; index < points.length; index += step) sample.push(points[index]);
  if (sample.at(-1) !== points.at(-1)) sample.push(points.at(-1));
  let crossings = 0;
  for (let i = 0; i < sample.length - 1; i++) {
    for (let j = i + 2; j < sample.length - 1; j++) {
      if (i === 0 && j === sample.length - 2) continue;
      if (crossing(sample[i], sample[i + 1], sample[j], sample[j + 1])) crossings += 1;
    }
  }
  return crossings;
}

// A recognisable head is two short back-segments: points on both sides of the approach
// axis, close to the tip and behind it. A plain line, curve or corner has none.
export function arrowHeadOf(points, options = gestureDefaults.arrow) {
  const n = points.length;
  if (n < 5) return { head: false, left: 0, right: 0, tip: undefined, base: 0 };
  const start = points[0];
  let tipIndex = n - 1, tipDist = -1;
  for (let i = Math.floor(n * 0.35); i < n; i++) {
    const dist = Math.hypot(points[i][0] - start[0], points[i][1] - start[1]);
    if (dist >= tipDist) { tipDist = dist; tipIndex = i; }
  }
  const tip = points[tipIndex];
  const endToTip = Math.hypot(points[n - 1][0] - tip[0], points[n - 1][1] - tip[1]);
  const headReach = Math.max(options.head * 1.5, 48);
  if (tipDist <= 0 || endToTip > headReach || endToTip >= tipDist * 0.75) return { head: false, left: 0, right: 0, tip, base: 0 };
  // The approach axis: walk back from the tip until at least `head` px behind it.
  let base = tip, index = tipIndex - 1;
  const reach = Math.max(12, options.head);
  for (; index >= 0; index--) {
    base = points[index];
    if (Math.hypot(tip[0] - base[0], tip[1] - base[1]) >= reach) break;
  }
  if (index < 0) return { head: false, left: 0, right: 0, tip, base: 0 };
  const ax = tip[0] - base[0], ay = tip[1] - base[1], axis = Math.hypot(ax, ay) || 1;
  let left = 0, right = 0, maxLeft = 0, maxRight = 0, seenTip = false, backTurns = 0;
  for (let i = Math.max(0, index); i < n; i++) {
    const [x, y] = points[i];
    if (Math.hypot(x - tip[0], y - tip[1]) <= 6) seenTip = true;
    const along = ((x - base[0]) * ax + (y - base[1]) * ay) / axis;
    if (along < -4 || along > axis + 4) continue;
    if (Math.hypot(x - tip[0], y - tip[1]) > headReach) continue;
    if (seenTip && along <= axis - 4) backTurns += 1;
    const side = ((x - base[0]) * ay - (y - base[1]) * ax) / axis;
    if (side >= 2.5) { left += 1; if (side > maxLeft) maxLeft = side; }
    else if (side <= -2.5) { right += 1; if (-side > maxRight) maxRight = -side; }
  }
  const bothSides = (left >= 2 && right >= 2) || (left >= 1 && right >= 1 && maxLeft >= 5 && maxRight >= 5);
  return { head: bothSides && backTurns >= 1, left, right, tip, base: index };
}

function underline(lines, points, length, box, options) {
  if (length < options.length || !lines.length || box.width < options.length) return undefined;
  const dx = points.at(-1)[0] - points[0][0], dy = points.at(-1)[1] - points[0][1];
  const span = Math.hypot(dx, dy);
  if (span < options.length || Math.abs(dx) < Math.abs(dy) * 3 || length > span * 1.45) return undefined;
  let minSide = 0, maxSide = 0;
  for (const [x, y] of points) {
    const side = ((x - points[0][0]) * dy - (y - points[0][1]) * dx) / span;
    if (side < minSide) minSide = side;
    if (side > maxSide) maxSide = side;
  }
  const spread = maxSide - minSide, level = (box.top + box.bottom) / 2;
  let best;
  for (const line of lines) {
    const top = line.top, bottom = line.bottom;
    if (!finite(top) || !finite(bottom) || bottom <= top) continue;
    const lineHeight = bottom - top;
    const underReach = Math.max(8, lineHeight * 0.45);
    const hasX = finite(line.left) && finite(line.right) && line.right > line.left;
    const inside = points.filter(([x, y]) => y >= top - 2 && y <= bottom + underReach
      && (!hasX || (x >= line.left - 16 && x <= line.right + 16))).length / points.length;
    const flat = box.height <= Math.max(6, options.flatness * lineHeight)
      || (spread <= Math.max(6, options.flatness * lineHeight) && box.height <= Math.max(14, lineHeight * 0.7));
    if (inside < options.inside || !flat) continue;
    // Through the letters is a crossing-out, whatever line sits above; over their tops belongs to the line above.
    if (level < top + lineHeight * options.foot) {
      if (level > top + lineHeight * options.over) return undefined;
      continue;
    }
    const score = inside - Math.max(0, (spread / Math.max(1, lineHeight)) * 0.5);
    if (!best || score > best.score) best = { score, inside, line, flat, spread };
  }
  return best;
}

// Minimum gap between start and end of a loop, tolerating slight human overshoot past the start.
function loopClosure(points, length) {
  let best = chordOf(points), start = 0, end = points.length - 1;
  const cum = [0];
  for (let i = 1; i < points.length; i++)
    cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const startCap = length * 0.22, endFloor = length * 0.72, minLoop = length * 0.72;
  for (let i = 0; i < points.length && cum[i] <= startCap; i++) {
    for (let j = points.length - 1; j > i && cum[j] >= endFloor; j--) {
      if (cum[j] - cum[i] < minLoop) break;
      const dist = Math.hypot(points[j][0] - points[i][0], points[j][1] - points[i][1]);
      if (dist < best) { best = dist; start = i; end = j; }
    }
  }
  return { dist: best, start, end };
}

export function classifyGesture(raw, { lines = [] } = {}) {
  const points = pointsOf(raw);
  const none = reason => ({ kind: "none", confidence: 0, reason, points });
  if (points.length < gestureDefaults.minPoints) return none("too-few-points");
  const length = pathLength(points);
  if (length < gestureDefaults.minLength) return none("too-short");
  const box = bounds(points), chord = chordOf(points);

  // 1. Arrow: a tip with two back-segments, a real chord, and no lasso in the shaft.
  // The head's own back-and-forth may cross the shaft; only crossings behind it are a scribble.
  if (length >= gestureDefaults.arrow.length) {
    const head = arrowHeadOf(points);
    const reach = head.tip ? Math.hypot(head.tip[0] - points[0][0], head.tip[1] - points[0][1]) : chord;
    if (head.head && Math.max(chord, reach) >= gestureDefaults.arrow.chord && chord >= Math.max(16, reach * 0.45) && selfCrossings(points.slice(0, head.base + 1)) === 0) {
      const straight = box.height < 8 || box.width < 8 || box.width / Math.max(1, box.height) >= 0.2;
      return { kind: "arrow", confidence: straight ? 0.88 : 0.82, reason: "head", points, length, chord, box, head };
    }
  }

  // 2. Underline: flat, long enough, mostly inside or right under one text line.
  const band = underline(lines, points, length, box, gestureDefaults.underline);
  if (band) {
    const heightMetric = Math.min(box.height, band.spread);
    const confidence = band.inside >= 0.8 && band.line.bottom - band.line.top >= heightMetric * 2 ? 0.9 : 0.68;
    return { kind: "underline", confidence, reason: "line", points, length, chord, box, band };
  }

  // 3. Circle: closed (including slight overshoot), non-trivial area, no self-crossing. Anything else stays ink.
  const slack = Math.max(gestureDefaults.circle.slack, gestureDefaults.circle.factor * length);
  const tight = Math.max(4, gestureDefaults.circle.tight * length);
  const loop = loopClosure(points, length);
  const loopPoints = loop.end - loop.start >= 3 ? points.slice(loop.start, loop.end + 1) : points;
  const area = polygonArea(loopPoints), crossings = selfCrossings(loopPoints);
  const size = Math.min(box.width, box.height);
  if (area >= gestureDefaults.circle.area && size >= gestureDefaults.circle.size && crossings <= 1) {
    if (loop.dist <= tight) return { kind: "circle", confidence: 0.92, reason: "closed", points, length, chord, box, area, crossings };
    if (loop.dist <= slack) return { kind: "circle", confidence: 0.7, reason: "loose", points, length, chord, box, area, crossings };
  }
  if (crossings > 1) return none("lasso");
  if (loop.dist > slack) return none("open");
  return none("small");
}

// Renderer-side choice: an underline needs a text line to become a highlight, and a circle
// needs enclosed words to become a bubble. Recognition alone never converts ink.
export function gestureAction(result, { hasText = false, hasEnds = false } = {}) {
  if (!result || result.kind === "none") return "none";
  if (result.kind === "underline") return "highlight";
  if (result.kind === "arrow") return hasEnds ? "connector" : "none";
  return hasText ? "bubble" : "none";
}

export const gestureLabel = {
  bubble: "Circle → bubble",
  highlight: "Underline → highlight",
  connector: "Arrow → connector",
};
