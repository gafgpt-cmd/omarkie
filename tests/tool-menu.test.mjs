import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createServer } from "vite";

let server, menu;
before(async () => {
  server = await createServer({
    configFile: false, appType: "custom",
    server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  menu = await server.ssrLoadModule("/src/glass/tool-menu.ts");
});
after(() => server?.close());

// Intent, from the approved plan: the button each tool sits behind. A tool that stays in the hand looks picked; the others
// open something once and leave Select in the hand.
const stays = {
  select: "select", arrow: "arrow", sticker: "sticker", card: "card", pen: "pen", highlighter: "highlighter", eraser: "eraser",
  sticky: "sticky", clip: "sticky", "extra-page": "sticky", cutout: "sticky", label: "picture", trace: "picture", measure: "picture",
  tile: "page", voice: "media", memo: "media", lecture: "media",
};
const opens = { image: "picture", sketch: "picture", compare: "picture", ask: "ask", "ask-here": "ask", "study-up": "ask", "study-find": "ask" };
const atFirst = { sticky: "sticky", picture: "image", ask: "ask" };
const drawTools = ["pen", "highlighter", "eraser"];

// Bounded check: every order of up to four of these uses, 406,900 orders, with a restart after each use.
test("in every order of four uses one button looks picked, the one its tool sits behind, and each family shows its own last tool", () => {
  const uses = { ...stays, ...opens }, names = Object.keys(uses);
  let orders = 0;
  const walk = (last, want, trail) => {
    for (const name of names) {
      const path = [...trail, name], held = name in stays ? name : "select";
      const hand = drawTools.includes(held) ? "ink" : held;
      const next = menu.lastUsedFrom(JSON.parse(JSON.stringify(menu.keepLastUsed(last, name))));
      const facts = uses[name] in atFirst ? { ...want, [uses[name]]: name } : want;
      orders++;
      const lit = menu.pickedButton(hand, hand === "ink" ? held : "pen");
      if (lit !== stays[held]) assert.equal(lit, stays[held], `the picked button, after ${path.join(" > ")}`);
      for (const family of ["sticky", "picture", "ask"]) {
        const shown = menu.shownTool(family, hand, next);
        if (shown !== facts[family]) assert.equal(shown, facts[family], `what ${family} shows, after ${path.join(" > ")}`);
      }
      if (path.length < 4) walk(next, facts, path);
    }
  };
  walk(menu.lastUsedFrom(null), atFirst, []);
  assert.equal(orders, 25 + 25 ** 2 + 25 ** 3 + 25 ** 4);
});

// Intent: "only the tool in hand looks picked". Read and To board sit in the row of the tool they were picked from.
test("Read and To board keep the button of their row picked, and a page's own pen picks none", () => {
  for (const hand of ["read", "board"]) for (const draw of drawTools) assert.equal(menu.pickedButton(hand, draw), draw);
  for (const draw of drawTools) assert.equal(menu.pickedButton("page-pen", draw), undefined);
});

// Intent: "17 buttons at rest", with every family's tools kept. A saved choice that is damaged falls back to the first tool.
test("a damaged or foreign saved choice never puts another family's tool on a button", () => {
  const every = [...Object.keys(stays), ...Object.keys(opens), "", "gone", null, 7, {}];
  for (const sticky of every) for (const picture of every) for (const ask of every) {
    const uses = { ...stays, ...opens }, own = (value, family) => typeof value === "string" && uses[value] === family ? value : atFirst[family];
    assert.deepEqual({ ...menu.lastUsedFrom({ sticky, picture, ask }) }, { sticky: own(sticky, "sticky"), picture: own(picture, "picture"), ask: own(ask, "ask") });
  }
  for (const saved of [null, undefined, "sticky", 3, []]) assert.deepEqual({ ...menu.lastUsedFrom(saved) }, atFirst);
});

// Intent: "a dot on Page shows something in it is on".
test("Page has its dot exactly when the grid, the glass tiles or hidden labels are on", () => {
  for (const grid of [false, true]) for (const tiles of [false, true]) for (const labelsHidden of [false, true]) {
    assert.equal(menu.pageDot({ grid, tiles, labelsHidden }), [grid, tiles, labelsHidden].includes(true));
  }
});
