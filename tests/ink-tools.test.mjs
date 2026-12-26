import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createServer } from "vite";

let server, tools;
before(async () => {
  server = await createServer({
    configFile: false, appType: "custom",
    server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  tools = await server.ssrLoadModule("/src/glass/ink-tools.ts");
});
after(() => server?.close());

// Each event is one press a person can make: the state change the app makes, and what that press means in plain facts.
// `press` names the button (a second press puts the tool down), `set` the one setting it chooses.
const events = () => [
  { name: "Pen", run: s => tools.pickDraw(s, "pen"), press: "pen" },
  { name: "Highlighter", run: s => tools.pickDraw(s, "highlighter"), press: "highlighter" },
  { name: "Eraser", run: s => tools.pickDraw(s, "eraser"), press: "eraser" },
  { name: "Read", run: s => tools.pickMode(s, "read"), press: "read" },
  { name: "To board", run: s => tools.pickMode(s, "board"), press: "board" },
  { name: "Select", run: s => tools.takeHand(s, "select"), take: "select" },
  { name: "Arrow", run: s => tools.takeHand(s, "arrow"), take: "arrow" },
  { name: "page A pen on", run: s => tools.pickPagePen(s, "A", true), take: "page A" },
  { name: "page A pen off", run: s => tools.pickPagePen(s, "A", false), drop: "page A" },
  { name: "page B pen on", run: s => tools.pickPagePen(s, "B", true), take: "page B" },
  { name: "Pen blue", run: s => tools.inkColour(s, "pen", "#1d4ed8"), set: ["penColour", "#1d4ed8"] },
  { name: "Pen red", run: s => tools.inkColour(s, "pen", "#b42318"), set: ["penColour", "#b42318"] },
  { name: "Pen width 8", run: s => tools.inkWidth(s, "pen", 8), set: ["penWidth", 8] },
  { name: "Highlighter pink", run: s => tools.inkColour(s, "highlighter", "#f39bb8"), set: ["highlighterColour", "#f39bb8"] },
  { name: "Highlighter width 24", run: s => tools.inkWidth(s, "highlighter", 24), set: ["highlighterWidth", 24] },
  { name: "Freehand", run: s => tools.highlighterWay(s, "freehand"), set: ["way", "freehand"] },
  { name: "Straight", run: s => tools.highlighterWay(s, "straight"), set: ["way", "straight"] },
  { name: "Along words", run: s => tools.highlighterWay(s, "words"), set: ["way", "words"] },
  { name: "Words green", run: s => tools.wordColour(s, "green"), set: ["wordColour", "green"] },
  { name: "Whole stroke", run: s => tools.eraserWay(s, "stroke"), set: ["eraser", "stroke"] },
  { name: "Smart ink off", run: s => tools.smartWay(s, "off"), set: ["smart", "off"] },
  { name: "Smart ink automatic", run: s => tools.smartWay(s, "auto"), set: ["smart", "auto"] },
];
const atStart = { held: "select", row: "pen", penColour: "#24292f", penWidth: 2, highlighterColour: "#f5d547", highlighterWidth: 16, way: "straight", wordColour: "yellow", eraser: "bite", smart: "ask" };
const buttons = ["select", "sticky", "card", "label", "read", "board", "sticker", "arrow", "clip", "extra-page", "cutout", "trace", "measure", "voice", "memo", "lecture", "tile", "pen", "highlighter", "eraser"];
const drawing = ["pen", "highlighter", "eraser"];

function afterPress(facts, event) {
  if (event.set) return { ...facts, [event.set[0]]: event.set[1] };
  if (event.drop) return facts.held === event.drop ? { ...facts, held: "select" } : facts;
  const held = event.take ?? (facts.held === event.press ? "select" : event.press);
  return { ...facts, held, row: drawing.includes(held) ? held : facts.row };
}

const colourWords = { "#24292f": "Black", "#1d4ed8": "Blue", "#b42318": "Red", "#f5d547": "Yellow", "#f39bb8": "Pink" };
const widthWords = { 2: "thin", 4: "medium", 8: "thick" };
const smartWords = { off: "It stays as you draw it.", ask: "Smart ink asks before changing it.", auto: "Smart ink can change it by itself." };
function sentence(facts) {
  if (facts.held === "read") return "Read turns the line you click into text.";
  if (facts.held === "board") return "To board copies the line you click to the board.";
  if (facts.held === "eraser") return facts.eraser === "bite" ? "Eraser rubs out the part you touch." : "Eraser takes away the whole line you touch.";
  if (facts.held === "pen") return `Pen draws a ${widthWords[facts.penWidth]} ${colourWords[facts.penColour]} line. ${smartWords[facts.smart]}`;
  if (facts.held === "highlighter" && facts.way === "words") return `Highlighter colours the words you drag over ${facts.wordColour}.`;
  if (facts.held === "highlighter") return facts.way === "straight" ? `Highlighter draws a straight ${colourWords[facts.highlighterColour]} line.`
    : `Highlighter draws a freehand ${colourWords[facts.highlighterColour]} line. ${smartWords[facts.smart]}`;
  return undefined;
}
const said = line => line && [line.key.replace("{{tool}}", line.tool).replace("{{shape}}", line.shape).replace("{{colour}}", line.colour), line.after].filter(Boolean).join(" ");

// Intent: "no ink tool changes another, and the person sees what the next stroke will do" (the ask behind the ink row).
// Bounded check: every order of up to four of these twenty-two presses, 245,410 orders, on the state the app itself runs on.
test("in every order of four presses one tool is on, no press changes another tool, and the row says what the stroke does", () => {
  const all = events();
  let orders = 0;
  const same = (got, want, rule, path) => { if (got !== want) assert.equal(got, want, `${rule}, after ${path.join(" > ")}`); };
  const walk = (state, facts, path) => {
    for (const event of all) {
      const next = event.run(state), want = afterPress(facts, event), trail = [...path, event.name];
      orders++;
      const on = [...buttons.filter(button => tools.isOn(next, button)), ...["A", "B"].filter(page => tools.isOn(next, { page })).map(page => `page ${page}`)];
      same(on.join(" + "), want.held, "the one tool that is on", trail);
      same(next.pen.color, want.penColour, "the Pen's colour", trail);
      same(next.pen.size, want.penWidth, "the Pen's width", trail);
      same(next.highlighter.color, want.highlighterColour, "the Highlighter's colour", trail);
      same(next.highlighter.size, want.highlighterWidth, "the Highlighter's width", trail);
      same(next.highlighter.way, want.way, "the Highlighter's way", trail);
      same(next.highlighter.words, want.wordColour, "the colour for words", trail);
      same(next.eraser, want.eraser, "the Eraser's way", trail);
      same(next.smart, want.smart, "Smart ink", trail);
      const stroke = tools.nextStroke(next);
      same(stroke.tool, drawing.includes(want.held) ? want.held : null, "the tool the next stroke uses", trail);
      if (want.held === "pen" || want.held === "highlighter") {
        const pen = want.held === "pen";
        same(stroke.color, pen ? want.penColour : want.highlighterColour, "the next stroke's colour", trail);
        same(stroke.size, pen ? want.penWidth : want.highlighterWidth, "the next stroke's width", trail);
        same(stroke.straight, !pen && want.way === "straight", "whether the next stroke is straight", trail);
        same(stroke.words, !pen && want.way === "words" ? want.wordColour : undefined, "the colour the next drag gives the words", trail);
        same(tools.smartInkFor(next, want.held), pen || want.way === "freehand" ? want.smart : "off", "what Smart ink does with the stroke", trail);
      }
      if (want.held === "eraser") same(stroke.eraser, want.eraser, "how the next touch rubs out", trail);
      same(said(tools.rowLine(next)), sentence(want), "the row's first line", trail);
      if (trail.length < 4) walk(next, want, trail);
    }
  };
  walk(tools.startInkTools(), atStart, []);
  assert.equal(orders, 22 + 22 ** 2 + 22 ** 3 + 22 ** 4);
});

// Intent: Smart ink "starts as Ask first; off stays off". The old button saved "on" or "off".
test("a saved Smart ink choice from before the row keeps off as off and turns on into Ask first", () => {
  assert.deepEqual([null, "on", "off", "ask", "auto"].map(saved => tools.startInkTools(saved).smart), ["ask", "ask", "off", "ask", "auto"]);
});
