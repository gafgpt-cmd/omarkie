import assert from "node:assert/strict";
import { expect } from "playwright/test";
import { settle } from "./fold-desktop.mjs";

const chrome = {
  en: ["Fold view", "Fold level", "Key", "Evidence", "Open in editor", "Adjust", "What the fold keeps", "How Topic shows", "Cards", "Map", "Topic cards", "Topic map", "Send line to", "Corte", "Edition", "Compare with an earlier edition", "Memory fold", "Your answer", "Answer covered", "I don’t know", "✗ Missed", "Make card", "Estudio", "Try again"],
  es: ["Vista plegada", "Nivel de pliegue", "Clave", "Evidencia", "Abrir en editor", "Ajustar", "Lo que conserva el pliegue", "Cómo se muestra el Tema", "Tarjetas", "Mapa", "Tarjetas del tema", "Mapa del tema", "Enviar línea a", "Corte", "Edición", "Comparar con una edición anterior", "Pliegue de memoria", "Tu respuesta", "Respuesta oculta", "No sé", "✗ Fallo", "Crear tarjeta", "Estudio", "Reintentar"],
  ca: ["Vista plegada", "Nivell de plec", "Clau", "Evidència", "Obre a l’editor", "Ajusta", "El que conserva el plec", "Com es mostra el Tema", "Targetes", "Mapa", "Targetes del tema", "Mapa del tema", "Envia la línia a", "Tall", "Edició", "Compara amb una edició anterior", "Plec de memòria", "La teva resposta", "Resposta amagada", "No ho sé", "✗ Error", "Crea una targeta", "Estudi", "Torna-ho a provar"],
  ro: ["Vizualizare pliată", "Nivel de pliere", "Esențial", "Dovadă", "Deschide în editor", "Ajustează", "Ce păstrează pliul", "Cum se afișează Tema", "Carduri", "Hartă", "Cardurile temei", "Harta temei", "Trimite rândul la", "Secțiune", "Ediție", "Compară cu o ediție anterioară", "Pliul memoriei", "Răspunsul tău", "Răspuns ascuns", "Nu știu", "✗ Greșit", "Creează fișă", "Studiu", "Încearcă din nou"],
  zh: ["折叠视图", "折叠层级", "要点", "依据", "在编辑器中打开", "调整", "折叠保留的内容", "主题层的显示方式", "卡片", "导图", "主题卡片", "主题导图", "将此行发送到", "剖面", "版本", "与旧版本比较", "记忆折叠", "你的回答", "答案已遮盖", "我不知道", "✗ 未答对", "制作卡片", "学习版", "重试"],
};
const exact = name => ({ name, exact: true });

export async function zoom(app, page, factor) {
  await app.evaluate(({ BrowserWindow }, value) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(value), factor);
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([1440 / factor, 900 / factor]);
}

export async function onScreen(locator) {
  await expect(locator).toBeVisible();
  // Scroll on every try: a late reflow (Estudio table, peek) can push the control back off screen.
  await expect.poll(async () => (await locator.scrollIntoViewIfNeeded(), locator.evaluate(node => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return box.left >= -1 && box.top >= -1 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1 && node.contains(hit);
  }))).toBe(true);
}

export async function focusRing(locator) {
  await expect(locator).toBeFocused();
  await expect.poll(() => locator.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.outlineStyle, style.outlineWidth];
  }), "UiFoldStudy:D15 keyboard focus uses a visible two-pixel ring").toEqual(["solid", "2px"]);
}

export async function auditFold(page, label, selector = ".fold-view") {
  await settle(page);
  const violations = await page.evaluate(async selector => {
    const result = await window.axe.run(selector, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
    return result.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })) }));
  }, selector);
  assert.deepEqual(violations, [], label);
}

export async function checkFoldSurfaces(app, page, language, unit, earlier, axeSource) {
  const [region, level, key, evidence, editor, adjust, keeps, topic, cards, map, cardsList, mapTree, send, cut, edition, picker,
    recall, answer, covered, giveUp, missed, makeCard, estudio, retry] = chrome[language];
  const view = page.getByRole("region", exact(region)), slider = view.getByRole("slider", exact(level));
  const button = name => view.getByRole("button", exact(name));
  const audit = axeSource ? (label, selector) => auditFold(page, label, selector) : null;
  await expect(page.locator("html")).toHaveAttribute("lang", language);
  await zoom(app, page, 2);
  if (axeSource) await page.evaluate(axeSource);
  await onScreen(slider);
  const actions = view.locator(".fold-actions-toggle");
  await onScreen(actions);
  await actions.press("Enter");
  for (const action of [cut, edition, recall]) await onScreen(button(action));
  await actions.press("Escape");
  await slider.press("Home");
  await expect(view).toHaveAttribute("data-stop", "full");
  await audit?.("Full, including the marked source");
  await slider.press("3");
  await expect(view).toHaveAttribute("data-stop", "key");
  assert.ok((await slider.getAttribute("aria-valuetext")).startsWith(key));

  await unit.press("Enter");
  const peek = view.getByRole("group", exact(evidence));
  await onScreen(peek.getByRole("button", exact(editor)));
  await audit?.("Key with evidence open");
  await unit.press("Escape");
  await expect(peek).toHaveCount(0);

  const strip = view.getByRole("group", exact(keeps)).getByRole("button", exact(adjust));
  await expect(strip).toHaveAttribute("aria-expanded", "true");
  await onScreen(view.getByRole("group", exact(keeps)).getByRole("checkbox").first());
  await audit?.("Open pre-fold checklist");
  await strip.press("Escape");
  await expect(strip).toHaveAttribute("aria-expanded", "false");

  await unit.scrollIntoViewIfNeeded();
  await unit.press("d");
  const menu = view.getByRole("menu", exact(send));
  await onScreen(menu.getByRole("menuitem").first());
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await audit?.("Send menu");
  await page.keyboard.press("Escape");
  await expect(unit).toBeFocused();

  await slider.press("5");
  const modes = view.getByRole("radiogroup", exact(topic));
  const cardOption = modes.getByRole("radio", exact(cards)), mapOption = modes.getByRole("radio", exact(map));
  await expect(view.getByRole("list", exact(cardsList))).toBeVisible();
  await onScreen(mapOption);
  await audit?.("Topic cards");
  await cardOption.press("ArrowRight");
  await expect(mapOption).toBeFocused();
  const tree = view.getByRole("tree", exact(mapTree));
  await expect(tree).toBeVisible();
  await audit?.("Topic map");
  await tree.getByRole("treeitem").first().press("Enter");
  await expect(view).toHaveAttribute("data-stop", "key");

  const compare = view.locator(".fold-cut-toggle:not(.fold-growth-toggle)");
  await actions.press("Enter");
  await expect(compare).toHaveAccessibleName(cut);
  await compare.press("Space");
  await expect(compare).toHaveAttribute("aria-pressed", "true");
  const handle = view.locator("[data-compare-handle]");
  await onScreen(handle);
  const divider = await handle.getAttribute("aria-valuenow");
  await handle.press("ArrowRight");
  await expect(handle).not.toHaveAttribute("aria-valuenow", divider);
  await audit?.("Corte divider");
  await handle.press("Escape");
  await expect(compare).toHaveAttribute("aria-pressed", "false");

  await actions.press("Enter");
  await button(edition).press("Enter");
  const chooser = view.getByRole("dialog", exact(picker));
  await onScreen(chooser.getByRole("combobox"));
  await expect(chooser.getByRole("option", { selected: true })).toContainText(earlier);
  await audit?.("Edition picker");
  await chooser.getByRole("combobox").press("Enter");
  const changes = view.locator(".fold-edition-card");
  await expect(changes.first()).toBeVisible();
  await onScreen(changes.first().getByRole("button").first());
  await audit?.("Edition diff");
  await changes.first().press("Escape");
  await expect(changes).toHaveCount(0);

  const recallButton = button(recall);
  await actions.press("Enter");
  await recallButton.press("Enter");
  const dialog = page.getByRole("dialog", exact(recall));
  await focusRing(dialog.getByRole("textbox", exact(answer)));
  await expect(dialog.getByRole("img", exact(covered))).toBeVisible();
  const unsure = dialog.getByRole("button", exact(giveUp));
  await onScreen(unsure);
  await audit?.("Recall before the answer", ".fold-recall");
  await unsure.press("Enter");
  const result = dialog.getByRole("status").filter({ hasText: missed });
  await focusRing(result);
  const symbol = result.locator(".fold-recall-grade-symbol");
  assert.ok(await symbol.evaluate(node => node.textContent === "✗" &&
    parseFloat(getComputedStyle(node).fontSize) >= 1.3 * parseFloat(getComputedStyle(node.parentElement).fontSize)),
  "UiFoldStudy:T6 a miss glyph is at least 30% larger than its text");
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.locator(".fold-recall-cover > .exam-answer")).toBeFocused();
  await onScreen(dialog.getByRole("button", exact(makeCard)));
  await audit?.("Recall after a miss", ".fold-recall");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(actions).toBeFocused();
  return { estudio, retry, audit };
}
