import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { JSDOM } from "jsdom";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

let server, liveBoxes, resolveBox;
before(async () => {
  server = await createServer({
    configFile: false, plugins: [react()], appType: "custom",
    server: { middlewareMode: true, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  ({ liveBoxes, resolveBox } = await server.ssrLoadModule("/src/glass/ink-model.ts"));
});
after(() => server?.close());

function page(html) {
  const { document } = new JSDOM(`<!doctype html><body>${html}</body>`).window;
  const table = document.querySelector("table"), list = document.querySelector("ul");
  const blocks = [
    ...(table ? [{ block: "table", headings: [], line: 1, kind: "table", element: table }] : []),
    ...(list ? [{ block: "list", headings: [], line: 9, kind: "list", element: list }] : []),
  ];
  return { document, table, list, blocks };
}

const tableHtml = `<table data-cid="t" data-kind="table" data-line="1"><tbody>
<tr><th>Drug</th><th>Renal</th><th>Hepatic</th></tr>
<tr><td>A</td><td>Yes</td><td>Yes</td></tr>
<tr><td>B</td><td>No</td><td>Yes</td></tr></tbody></table>`;
const listHtml = `<ul data-cid="l" data-kind="list" data-line="9"><li>Check</li><li>Record</li><li>Check</li></ul>`;

test("ink drawn on a table cell stays on that cell when another cell holds the same text", () => {
  const { table, blocks } = page(tableHtml);
  const boxes = liveBoxes(blocks);
  assert.equal(boxes.length, 9);
  for (const box of boxes) {
    const resolved = resolveBox(table, box.ref);
    assert.equal(resolved, box.element, `${box.key} (${box.ref.text}) resolved to row ${resolved?.parentElement?.rowIndex} column ${resolved?.cellIndex}`);
  }
});

test("ink drawn on a list item stays on that item when an earlier item holds the same text", () => {
  const { list, blocks } = page(listHtml);
  const items = [...list.querySelectorAll("li")];
  for (const box of liveBoxes(blocks)) assert.equal(items.indexOf(resolveBox(list, box.ref)), box.ref.index, box.key);
});

test("ink still follows its cell or item by text after the rows above it change", () => {
  const { document, table, list, blocks } = page(tableHtml + listHtml);
  const boxes = liveBoxes(blocks);
  const cell = boxes.find(box => box.ref.kind === "cell" && box.ref.text === "No");
  const item = boxes.find(box => box.ref.kind === "item" && box.ref.text === "Record");
  const row = document.createElement("tr");
  row.innerHTML = "<td>C</td><td>Yes</td><td>Yes</td>";
  table.rows[1].before(row);
  const first = document.createElement("li");
  first.textContent = "Prepare";
  list.prepend(first);
  assert.equal(resolveBox(table, cell.ref), cell.element);
  assert.equal(resolveBox(list, item.ref), item.element);
});
