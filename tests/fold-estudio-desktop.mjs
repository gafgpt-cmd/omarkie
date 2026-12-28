import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { createServer } from "node:http";
import axe from "axe-core";
import { expect } from "playwright/test";
import { fold, launch, learning, openFold, resize, rich, shooter, slider, theme } from "./fold-desktop.mjs";
import { checkFoldSurfaces, focusRing, onScreen, zoom } from "./fold-hardening-desktop.mjs";
import { closeElectron } from "./desktop-window.mjs";

const examples = {
  en: { title: "Canal lock", lead: "Close the upstream gate before opening the downstream gate.", typical: "A vessel waits in the lock chamber.",
    first: "Close the upstream gate.", next: "Open the downstream gate.", never: "Never move both gates together.", why: "Water levels must stay separate.",
    measure: "Wait 5 min for the water to settle.", result: "for the water to settle", unit: "Wait", table: "Gate directions", column: "Action",
    left: "Upstream", right: "Downstream", leftAction: "Turn clockwise.", rightAction: "Turn counterclockwise.",
    background: "The keeper logs the water level at the start of watch. The chart by the door shows the normal range through the year. After a storm, the visible tide mark often sits above that range. Fallen branches can lodge against a gate during the night. Check the walkway for loose timber and ask the deck crew to clear it before any boat enters. Record the time and direction of each crossing in the shift log. The next keeper reads the notes before taking the post.",
    wide: "Wide", write: "Write study sheet", numbers: "Numbers", cards: "Study cards" },
  es: { title: "Esclusa del canal", lead: "Cierra la compuerta superior antes de abrir la inferior.", typical: "Una barca espera en la cámara.",
    first: "Cierra la compuerta superior.", next: "Abre la compuerta inferior.", never: "Nunca muevas ambas compuertas a la vez.", why: "Los niveles de agua deben quedar separados.",
    measure: "Espera 5 min para que se asiente el agua.", result: "para que se asiente el agua", unit: "Espera", table: "Sentidos de giro", column: "Acción",
    left: "Superior", right: "Inferior", leftAction: "Gira a la derecha.", rightAction: "Gira a la izquierda.",
    background: "El guardián anota el nivel del agua al comenzar el turno. El gráfico junto a la puerta muestra el intervalo habitual durante el año. Después de una tormenta, la marca de la marea puede quedar por encima de ese intervalo. Las ramas caídas pueden atascar una compuerta por la noche. Revisa la pasarela y pide a la tripulación que retire la madera suelta antes de que entre una barca. Anota la hora y el sentido de cada cruce. El siguiente guardián lee las notas antes de ocupar el puesto.",
    wide: "Ancho", write: "Crear ficha de estudio", numbers: "Números", cards: "Tarjetas" },
};
Object.assign(examples, {
  ca: { title: "Resclosa del canal", lead: "Tanca la comporta superior abans d'obrir la inferior.", typical: "Una barca espera a la cambra.",
    first: "Tanca la comporta superior.", next: "Obre la comporta inferior.", never: "Mai moguis totes dues comportes alhora.", why: "Els nivells d'aigua han de restar separats.",
    measure: "Espera 5 min perquè s'assenti l'aigua.", result: "perquè s'assenti l'aigua", unit: "Espera", table: "Sentits de gir", column: "Acció",
    left: "Superior", right: "Inferior", leftAction: "Gira a la dreta.", rightAction: "Gira a l'esquerra.",
    background: "El guardià anota el nivell de l'aigua a l'inici del torn. El gràfic prop de la porta mostra l'interval habitual durant l'any. Després d'una tempesta, la marca de la marea pot quedar per sobre d'aquest interval. Les branques caigudes poden encallar una comporta a la nit. Revisa la passarel·la i demana a la tripulació que retiri la fusta solta abans que entri cap barca. Anota l'hora i el sentit de cada pas. El següent guardià llegeix les notes abans d'ocupar el lloc.",
    wide: "Ample", write: "Crea una fitxa d’estudi", numbers: "Nombres", cards: "Targetes" },
  ro: { title: "Ecluza canalului", lead: "Închide poarta din amonte înainte de a deschide poarta din aval.", typical: "O ambarcațiune așteaptă în sas.",
    first: "Închide poarta din amonte.", next: "Deschide poarta din aval.", never: "Nu mișca niciodată ambele porți în același timp.", why: "Nivelurile apei trebuie să rămână separate.",
    measure: "Așteaptă 5 min pentru ca apa să se liniștească.", result: "pentru ca apa să se liniștească", unit: "Așteptare", table: "Sensuri de rotire", column: "Acțiune",
    left: "Amonte", right: "Aval", leftAction: "Rotește spre dreapta.", rightAction: "Rotește spre stânga.",
    background: "Ecluzierul notează nivelul apei la începutul turei. Graficul de lângă ușă arată intervalul obișnuit pe parcursul anului. După o furtună, urma vizibilă a mareei stă adesea peste acel interval. Crengile căzute pot bloca o poartă în timpul nopții. Verifică pasarela pentru lemne desprinse și cere echipajului să le elibereze înainte să intre vreo barcă. Înregistrează ora și direcția fiecărei treceri în jurnal. Următorul ecluzier citește notele înainte de a prelua postul.",
    wide: "Lat", write: "Creează fișa de studiu", numbers: "Valori numerice", cards: "Fișe" },
  zh: { title: "运河船闸", lead: "先关闭上游闸门，再打开下游闸门。", typical: "一艘船在闸室内等待。",
    first: "关闭上游闸门。", next: "打开下游闸门。", never: "切勿同时移动两扇闸门。", why: "水位必须保持分隔。",
    measure: "等待 5 min 让水面平稳。", result: "让水面平稳", unit: "等待", table: "旋转方向", column: "操作",
    left: "上游侧", right: "下游侧", leftAction: "顺时针转动。", rightAction: "逆时针转动。",
    background: "看守员在值班开始时记录水位。门旁的图表显示全年的正常范围。暴风雨过后，可见的潮汐标记常常高于该范围。夜间掉落的树枝可能会卡住闸门。检查步道是否有松动的木板，并在船只进入前请船员清理干净。在值班日志中记录每次通行的时刻与方向。下一位看守员在接班前阅读这些记录。",
    wide: "宽版", write: "生成学习提要", numbers: "数值", cards: "学习卡片" },
});

const requests = [], errors = [];
const disconnect = new Set(Object.keys(examples));
const server = createServer(async (request, response) => {
  try {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { messages } = JSON.parse(body), { outLang, units, slot } = JSON.parse(messages[1].content);
    requests.push({ slot, outLang });
    if (disconnect.delete(outLang)) { response.destroy(); return; }
    const fixture = examples[outLang];
    const evidence = quote => {
      const sources = units.flatMap(unit => unit.cells ?? [unit]);
      const source = sources.find(entry => entry.text.includes(quote));
      assert.ok(source, `Fixture quote is missing: ${quote}`);
      return [{ elementId: source.elementId, quote }];
    };
    const fact = (text, stars = 0) => ({ text, stars, evidence: evidence(text) });
    const cell = text => ({ text, evidence: evidence(text) });
    const reply = {
      oneLiner: fact(fixture.lead, 2),
      caso: [{ ...fact(fixture.typical), entity: fixture.title }],
      vs: [{ title: fixture.table, columns: [fixture.column], rows: [[fixture.left, fixture.leftAction], [fixture.right, fixture.rightAction]].map(([label, action]) => ({
        label, stars: 0, cells: [{ text: action, evidence: [...evidence(action), ...evidence(label), ...evidence(fixture.column), ...evidence(fixture.table)] }],
      })) }],
      numeros: [{ label: fixture.unit, value: "5", unit: "min", consequence: fixture.result, decisive: true, stars: 1, evidence: evidence(fixture.measure) }],
      flujo: [{ title: fixture.title, nodes: [{ ...cell(fixture.first), id: "close" }, { ...cell(fixture.next), id: "open" }], edges: [{ from: "close", to: "open" }] }],
      bloques: [], nunca: [{ ...fact(fixture.never), why: fixture.why, evidence: evidence(`${fixture.never} ${fixture.why}`) }], buzzwords: [], mnemonics: [],
      cards: [[fixture.left, fixture.leftAction], [fixture.right, fixture.rightAction]].map(([q, a]) => ({
        q, a, evidence: [...evidence(q), ...evidence(a)],
      })), gaps: [],
    };
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  } catch (error) { errors.push(error.message); response.writeHead(500).end(); }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}/v1`;
const evidenceDir = process.env.OMARKIE_QA_DIR;
if (evidenceDir) await mkdir(evidenceDir, { recursive: true });
const capture = evidenceDir && shooter(evidenceDir, evidenceDir);
const slidesDir = process.env.OMARKIE_SLIDES_QA_DIR;
if (slidesDir) await mkdir(slidesDir, { recursive: true });
const captureSlides = slidesDir && ((page, name) => page.locator(".fold-view").screenshot({
  path: path.join(slidesDir, `${name}.png`), animations: "disabled",
}));

function starContrast(star) {
  return star.evaluate(node => {
    const canvas = new OffscreenCanvas(1, 1), cx = canvas.getContext("2d");
    const backgrounds = [];
    for (let el = node; el; el = el.parentElement) backgrounds.push(getComputedStyle(el).backgroundColor);
    const luminance = () => {
      const [red, green, blue] = Array.from(cx.getImageData(0, 0, 1, 1).data.subarray(0, 3), value => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    for (const paint of backgrounds.reverse()) { cx.fillStyle = paint; cx.fillRect(0, 0, 1, 1); }
    const background = luminance();
    cx.fillStyle = getComputedStyle(node).color;
    cx.fillRect(0, 0, 1, 1);
    const foreground = luminance();
    return (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05);
  });
}

async function expectThemeFont(locator) {
  await expect.poll(() => locator.evaluate(node => {
    const normalize = value => value.replaceAll(/["'\s]/g, "").toLowerCase();
    const root = getComputedStyle(document.documentElement);
    const font = normalize(root.getPropertyValue("--interface-font"));
    return font.length > 0 && font === normalize(root.getPropertyValue("--chrome-font")) &&
      normalize(getComputedStyle(node).fontFamily) === font;
  }), "UiFoldStudy:T11 uses the active theme font").toBe(true);
}

try {
  for (const [language, d] of Object.entries(examples)) {
    const source = `---\nlang: ${language}\n---\n\n# ${d.title}\n\n${d.lead}\n\n${d.typical} ${d.first} ${d.next} ${d.never} ${d.why} ${d.measure}\n\n${d.background}\n\n| ${d.table} | ${d.column} |\n| --- | --- |\n| ${d.left} | ${d.leftAction} |\n| ${d.right} | ${d.rightAction} |\n`;
    const file = `${d.title}.md`, earlier = "Earlier.md";
    const { app, page, t, errors: pageErrors } = await launch(language, { [file]: source, [earlier]: source.replace("5 min", "4 min") });
    const before = requests.length;
    try {
      await learning(page, t);
      await page.keyboard.press("ControlOrMeta+,");
      const prefs = page.getByRole("dialog", { name: t("偏好设置"), exact: true });
      await prefs.getByLabel(t("Payload model"), { exact: true }).fill("fixture");
      await prefs.getByLabel(t("Payload base URL"), { exact: true }).fill(origin);
      await prefs.locator('[data-fold-slot="estudio"]').getByRole("combobox").selectOption("payload");
      await prefs.getByRole("button", { name: t("完成"), exact: true }).click();

      await openFold(page, t);
      const level = slider(page, t);
      await expect(level).toHaveAttribute("aria-valuemax", "6");
      const leadLine = source.split("\n").findIndex(text => text.includes(d.lead)) + 1;
      const unit = page.locator(`.fold-unit[data-line="${leadLine}"]`);
      await unit.press("h");
      const colour = page.getByRole("button", { name: t("Highlight: {{colour}}", { colour: t("yellow") }), exact: true });
      await expect(colour).toBeFocused();
      await colour.press("Enter");
      await expect(fold(page, t).getByRole("status").filter({ hasText: t("Highlight added") })).toBeVisible();
      if (language === "en") {
        const view = fold(page, t);
        for (const width of [1440, 660]) {
          await resize(app, page, width);
          await expect.poll(() => view.evaluate(root => {
            const toast = root.querySelector(".fold-toast")?.getBoundingClientRect();
            const bar = root.querySelector(".fold-corner") ?? root.querySelector(".fold-bar");
            const top = Math.min(bar.getBoundingClientRect().top, root.querySelector(".fold-bar").getBoundingClientRect().top);
            return toast ? top - toast.bottom : null;
          }), "UiFoldStudy:D8 highlight toast stays at a small gap above the real bar").toBeCloseTo(8, 0);
        }
        await resize(app, page, 1440);
      }
      await page.context().setOffline(true);
      const { estudio, retry, audit } = await checkFoldSurfaces(app, page, language, unit, earlier, language === "en" ? axe.source : null);
      await page.context().setOffline(false);
      const study = fold(page, t).getByRole("region", { name: estudio, exact: true });
      await level.press("5");
      await fold(page, t).getByRole("radio", { name: t("Cards"), exact: true }).press("Space");
      await fold(page, t).locator(".fold-card").first().press("Enter");
      await expect(page.locator(".fold-unit.fold-landed")).toHaveCount(1);
      const landing = await page.evaluateHandle(() => document.querySelector(".fold-landed").getAnimations()
        .find(animation => animation.animationName === "fold-landed"));
      assert.equal(await landing.evaluate(animation => animation?.playState), "running", "a fresh Topic jump starts its landing highlight");
      await level.press("6");
      await expect(study).toBeFocused();
      await expect.poll(() => landing.evaluate(animation => animation.playState)).toMatch(/^(idle|finished)$/);
      await landing.dispose();
      await expect(page.locator(".fold-unit.fold-landed")).toHaveCount(0);
      assert.equal(requests.length, before, "opening Estudio must not call the model");
      const exportButton = fold(page, t).getByRole("button", { name: t("Export {{level}} as Markdown", { level: t("Estudio") }), exact: true, includeHidden: true });
      const slidesButton = fold(page, t).getByRole("button", { name: t("Export {{level}} as Marp slides", { level: t("Estudio") }), exact: true, includeHidden: true });
      await expect(exportButton).toBeDisabled();
      await expect(slidesButton).toBeDisabled();
      if (captureSlides && (language === "en" || language === "es")) {
        await zoom(app, page, 1);
        for (const [shade, name] of [["light", "omarchy-light"], ["dark", "omarchy-dark"]]) {
          await theme(page, t, name);
          await captureSlides(page, `om140-${language}-${shade}-estudio-empty`);
        }
        await zoom(app, page, 2);
      }
      const write = study.getByRole("button", { name: d.write, exact: true });
      await onScreen(write);
      await write.press("Enter");
      await expect(study.getByRole("alert")).not.toBeEmpty();
      await expect(study.locator(".fold-estudio-lead")).toHaveCount(0);
      await expect(exportButton).toBeDisabled();
      const retryWrite = study.getByRole("button", { name: retry, exact: true });
      await onScreen(retryWrite);
      await audit?.("Estudio after connection loss");
      await retryWrite.press("Enter");
      const table = study.getByRole("table", { name: d.table, exact: true });
      await expect(table).toBeVisible();
      await expect(table.getByRole("columnheader").first(), "UiFoldStudy:T1 Comparison has a distinct translated row-name heading").toHaveText(t("Name"));
      await expect(table.getByRole("columnheader", { name: d.table, exact: true }), "UiFoldStudy:T1 the comparison title is not repeated in the header").toHaveCount(0);
      await expect(table.getByRole("columnheader", { name: d.column, exact: true })).toHaveCount(1);
      await expect(study.locator(".fold-estudio-lead").getByRole("img", { name: t("高亮"), exact: true })).toBeVisible();
      const call = { slot: "estudio", outLang: language };
      await expect(slidesButton).toBeEnabled();
      if (language === "en" || language === "es") {
        await theme(page, t, "omarchy-dark");
        const more = page.locator("[data-study-more]");
        await expect(more).toHaveAttribute("aria-expanded", "false");
        await more.press("Space");
        await expect(more).toHaveAttribute("aria-expanded", "true");
        await expect.poll(() => more.evaluate(node => node.closest("[data-study-bar]").getBoundingClientRect().height / innerHeight),
          "UiFoldStudy:D19 the Study bar with More open leaves room for Estudio at 200%").toBeLessThanOrEqual(0.241);
        await more.press("Space");
        await expect(more).toHaveAttribute("aria-expanded", "false");
        await expect(level, "UiFoldStudy:D20 stop 6 announces the active study surface").toHaveAttribute("aria-valuetext", /^Estudio(?: · \d+\/\d+)?$/u);
        await theme(page, t, "omarchy-light");
      }
      assert.deepEqual(requests.slice(before), [call, call], "only explicit retry calls after a disconnect");
      const mismatched = await level.evaluate(track => {
        const size = node => getComputedStyle(node).fontSize;
        const stop = size(track.querySelector(".fold-estudio"));
        return [...track.closest(".fold-bar").querySelectorAll(".fold-extras button")]
          .filter(button => size(button) !== stop).map(button => button.title);
      });
      assert.deepEqual(mismatched, [], "UiFoldStudy:D7 Estudio bar actions use the stop size");
      await expect(fold(page, t).locator(".fold-toast")).toHaveCount(0, { timeout: 10_000 });
      await onScreen(study.getByRole("button", { name: d.wide, exact: true }));
      if (language === "en" || language === "es") {
        const palace = study.getByRole("button", { name: language === "es" ? "Añadir al palacio de la memoria" : "Add to memory palace", exact: true });
        await expect(palace).toHaveText(language === "es" ? "Palacio de la memoria" : "Memory palace");
        const adjacent = study.getByRole("button", { name: d.wide, exact: true });
        await onScreen(palace);
        const [left, right] = await Promise.all([palace.boundingBox(), adjacent.boundingBox()]);
        assert.ok(Math.abs(left.y - right.y) <= 1 && left.x + left.width <= right.x + 1,
          "UiFoldStudy:T3 the short bilingual controls stay adjacent at 200%");
      }
      await audit?.("Grounded Estudio at 200%");
      if (language === "en" || language === "es") {
        for (const preset of ["omarchy-dark", "omarchy-light"]) {
          await theme(page, t, preset);
          await expectThemeFont(study);
          await expectThemeFont(fold(page, t).locator(".fold-bar"));
        }
      }
      await zoom(app, page, 1);
      if (language === "es") {
        const bar = page.locator("[data-study-bar]");
        await expect(bar).toBeVisible();
        await expect.poll(() => bar.evaluate(node => {
          const bounds = node.getBoundingClientRect(), area = node.closest(".writing-area").getBoundingClientRect(), above = document.querySelector(".fold-bar").getBoundingClientRect();
          return node.scrollWidth <= node.clientWidth + 1 && area.left <= bounds.left && bounds.right <= area.right && bounds.bottom <= innerHeight && above.bottom <= bounds.top + 0.5;
        }), "UiFoldStudy:D20 the Spanish Study bar neither overlaps the Fold bar nor scrolls sideways").toBe(true);
      }
      const count = study.getByRole("table", { name: d.numbers, exact: true });
      await expect(count.getByRole("columnheader"), "UiFoldStudy:T1 Numbers keeps distinct translated column labels and no repeated title").toHaveText([t("Label"), t("Value"), t("Consequence")]);
      await expect(count.locator("mark")).toHaveText("5 min");
      if (language === "en") {
        const lead = study.locator(".fold-estudio-lead .fold-estudio-trigger");
        const stars = lead.locator(".fold-estudio-stars");
        for (const shade of ["light", "dark"]) {
          await theme(page, t, `omarchy-${shade}`);
          await lead.press("Enter");
          await expect(lead).toHaveAttribute("aria-expanded", "true");
          assert.ok(await starContrast(stars) >= 4.5, `UiFoldStudy:D17 stars on marked, open evidence have AA contrast in ${shade}`);
          await lead.press("Escape");
        }
        await theme(page, t, "omarchy-light");
      }
      await expect(study.getByRole("heading", { name: `${d.cards} (2)`, exact: true })).toBeVisible();

      const deck = page.locator("[data-srs-open]").first();
      await expect(deck).toHaveAttribute("data-srs-total", "0");
      await study.getByRole("button", { name: t("Accept card: {{question}}", { question: d.left }), exact: true }).press("Enter");
      const acceptedCard = study.getByText(t("Accepted"), { exact: true });
      await expect(acceptedCard).toBeFocused();
      await expect(deck).toHaveAttribute("data-srs-total", "1");
      if (language === "es") {
        // A new pane size, like a font that finishes loading, splits the sheet again and builds the accepted card anew.
        await expect(study.locator('[data-estudio-screen="1"]').getByText(t("Accepted"), { exact: true }), "the accepted card is on a later screen").toHaveCount(0);
        for (const width of [1400, 1440]) {
          const before = await acceptedCard.elementHandle();
          await resize(app, page, width);
          await expect.poll(() => before.evaluate(node => node.isConnected), `the new split at ${width}px rebuilds the accepted card`).toBe(false);
          await before.dispose();
          await expect(acceptedCard, `a new split at ${width}px keeps focus on the accepted card`).toBeFocused();
        }
      }
      if (language === "en") {
        await study.getByRole("button", { name: "Accept all 1", exact: true }).press("Enter");
        await expect(deck).toHaveAttribute("data-srs-total", "2");
        const queue = () => page.evaluate(async () => {
          const result = await window.desktop.glass({ action: "srs-due" });
          if (!result.ok) throw new Error(result.error);
          return result.value.due.map(({ id, due, reps }) => ({ id, due, reps }));
        });
        const scheduled = await queue();
        await study.getByRole("button", { name: "Quiz cells", exact: true }).press("Enter");
        const exam = page.getByRole("dialog", { name: "Estudio exam" });
        await expect(exam.locator("[data-exam-cue]")).toHaveText(`${d.table} · ${d.left} · ${d.column}`);
        await expectThemeFont(exam);
        await expect(exam.locator("[data-exam-answer]")).toHaveCount(0);
        await page.keyboard.press("Space");
        await expect(exam.locator("[data-exam-answer]")).toHaveText(d.leftAction);
        await page.keyboard.press("1");
        await expect(exam.locator('[data-exam-grade="again"]')).toHaveAttribute("aria-pressed", "true");
        await page.keyboard.press("ArrowRight");
        await expect(exam.locator("[data-exam-cue]")).toContainText(d.right);
        const marked = exam.getByRole("checkbox");
        for (let index = 0, limit = await exam.locator("button,input").count(); index < limit &&
          !await marked.evaluate(node => node === document.activeElement); index++) await page.keyboard.press("Tab");
        await focusRing(marked);
        await page.keyboard.press("Escape");
        await expect(exam).toHaveCount(0);
        assert.deepEqual(await queue(), scheduled, "cell exam never changes FSRS due dates or creates cards");
        await deck.click();
        const review = page.locator("[data-srs-panel]");
        const front = await review.locator("[data-srs-front]").textContent();
        const answer = front === d.left ? d.leftAction : d.rightAction;
        await review.getByRole("button", { name: "Jump to source" }).press("Enter");
        await expect(review).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(answer);
        await page.getByRole("button", { name: "Back to fold · Esc" }).press("Enter");
        await expect(table).toBeVisible();
      }

      const connector = study.locator(".fold-estudio-diagram path[data-edge='0-1']");
      await expect.poll(() => connector.evaluate(path => {
        const svg = path.ownerSVGElement;
        const [origin, destination] = [...svg.previousElementSibling.querySelectorAll(".fold-estudio-step .fold-estudio-trigger")];
        const start = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
        const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
        const [a, b] = [origin.getBoundingClientRect(), destination.getBoundingClientRect()];
        const linked = (point, box) => Math.abs(point.x - box.right) <= 2 && Math.abs(point.y - (box.top + box.height / 2)) <= 1;
        return linked(start, a) && linked(end, b);
      }), "UiFoldStudy:S4 the SVG arrow connects the rendered steps").toBe(true);
      const arrow = study.getByRole("button", { name: `${d.first} → ${d.next}`, exact: true });
      await arrow.press("Enter");
      const peek = study.getByRole("group", { name: t("Evidence"), exact: true });
      await expect(peek.locator("q")).toHaveText([d.first, d.next]);
      await arrow.press("Escape");
      await expect(peek).toHaveCount(0);
      const cell = table.getByRole("button", { name: d.rightAction, exact: true });
      await cell.press("Enter");
      const line = source.split("\n").findIndex(text => text.includes(d.rightAction)) + 1;
      await expect(peek.getByRole("button", { name: t("Source · line {{line}}", { line }), exact: true }).first()).toBeVisible();
      await cell.press("Escape");

      const wide = study.getByRole("button", { name: d.wide, exact: true });
      const columns = () => study.locator(".fold-estudio-grid").evaluateAll(grids => Math.max(...grids.map(grid => {
        const lefts = [...grid.children].filter(node => getComputedStyle(node).columnSpan !== "all")
          .map(node => Math.round(node.getBoundingClientRect().left));
        return new Set(lefts).size;
      })));
      const narrow = await columns();
      assert.equal(narrow, 1);
      await wide.press("Space");
      await expect(wide).toHaveAttribute("aria-pressed", "true");
      await expect.poll(columns).toBe(2);
      const columnCount = () => study.locator(".fold-estudio-grid").first().evaluate(node => Number(getComputedStyle(node).columnCount));
      if (language === "en") {
        await resize(app, page, 1100);
        await expect.poll(columnCount, "UiFoldStudy:D6 a visible sidebar leaves the 1100px viewport too narrow for two columns").toBe(1);
        await page.keyboard.press("Control+Shift+L");
        await expect.poll(columnCount, "UiFoldStudy:D6 the cleared pane uses two columns at 1100px").toBe(2);
        await resize(app, page, 1099);
        await expect.poll(columnCount, "UiFoldStudy:D6 Wide stays in one column below 1100px even with room").toBe(1);
        await resize(app, page, 1440);
        await page.keyboard.press("Control+Shift+L");
        await expect.poll(columnCount).toBe(2);
      }
      if (language === "es") {
        await study.locator(".fold-estudio-lead .fold-estudio-trigger").press("d");
        await fold(page, t).getByRole("menuitem", { name: t("Loose scraps"), exact: true }).press("Enter");
        await expect(page.locator(".study-tray")).toBeVisible();
        await expect.poll(columnCount, "UiFoldStudy:D6 Estudio with the loose-scraps tray uses one column at 1440px").toBe(1);
      }
      for (const width of [1440, 720]) {
        if (width === 720) {
          await resize(app, page, width);
          await expect.poll(columns, "Wide collapses to one physical column per screen at 720px").toBe(1);
        }
        if (language === "en" || language === "es") {
          const bar = fold(page, t).locator(".fold-bar");
          await expect.poll(() => study.evaluate(pane => {
            return pane.getBoundingClientRect().bottom <= pane.parentElement.querySelector(".fold-bar").getBoundingClientRect().top;
          }), `UiFoldStudy:${width === 720 ? "D5" : "D9"} the Estudio viewport ends before the bar at ${width}px`).toBe(true);
          if (language === "en") {
            const last = study.locator(".fold-estudio-card").last().locator(".fold-estudio-trigger").last();
            await study.focus();
            let reachedEnd = false;
            const limit = await study.locator("button:not([disabled]),summary,input").count() + 1;
            for (let at = 0; at < limit; at++) {
              await page.keyboard.press("Tab");
              if (!(await study.evaluate(root => root.contains(document.activeElement)))) break;
              await expect.poll(() => study.evaluate(root => {
                const target = document.activeElement, box = target.getBoundingClientRect();
                return box.bottom <= root.getBoundingClientRect().bottom + 1
                  && target.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
              }), `UiFoldStudy:D9 Tab focus stays visible at ${width}px`).toBe(true);
              if (await last.evaluate(node => node === document.activeElement)) { reachedEnd = true; break; }
            }
            assert.ok(reachedEnd, "Tab traverses all the way to the last study card");
          }
          if (width === 720) {
            await study.locator(".fold-estudio-lead .fold-estudio-trigger").press("d");
            await fold(page, t).getByRole("menuitem", { name: t("Loose scraps"), exact: true }).press("Enter");
            await expect.poll(() => bar.evaluate(node => {
              const toast = node.parentElement.querySelector(".fold-sent")?.getBoundingClientRect();
              return toast ? node.getBoundingClientRect().top - toast.bottom : null;
            }), "UiFoldStudy:D8 Estudio send toast follows the bar in flow").toBeCloseTo(8, 0);
          }
        }
        if (capture) for (const [shade, name] of [["light", "omarchy-light"], ["dark", "omarchy-dark"]]) {
          await theme(page, t, name);
          await wide.focus();
          await capture(page, `om115-${language}-${shade}-${width}`, { reset: false, baseline: false });
        }
      }
      const exported = path.join(await app.evaluate(({ app }) => app.getPath("userData")), "estudio.md");
      const saveDialog = async filePath => app.evaluate(({ dialog }, target) => {
        dialog.showSaveDialog = async (_, options) => {
          globalThis.estudioExportOptions = options;
          return { canceled: false, filePath: target };
        };
      }, filePath);
      await saveDialog(exported);
      await exportButton.press("Enter");
      await expect(fold(page, t).getByRole("status").filter({ hasText: t("{{format}} 已导出。", { format: "Markdown" }) })).toBeVisible();
      await expect(exportButton, "Markdown export leaves focus on its button").toBeFocused();
      if (language === "en" || language === "es") {
        const options = await app.evaluate(() => globalThis.estudioExportOptions);
        assert.equal(options.defaultPath, `${d.title} (Estudio).md`, "UiFoldStudy:T14 Markdown filename names the visible Estudio stop");
        assert.equal(options.title, language === "es" ? "Exportar Estudio como Markdown" : "Export Estudio as Markdown");
      }
      const markdown = await readFile(exported, "utf8");
      assert.ok(markdown.includes(d.lead));
      assert.match(markdown, new RegExp(`^1\\. ${d.first}\\S*\\n2\\. ${d.next}\\S*$`, "mu"), "a flow with no branch exports as numbered steps");
      if (language === "en" || language === "es") {
        for (const [shade, name] of [["light", "omarchy-light"], ["dark", "omarchy-dark"]]) {
          await theme(page, t, name);
          await slidesButton.focus();
          await captureSlides?.(page, `om140-${language}-${shade}-estudio-ready`);
          const file = path.join(path.dirname(exported), `estudio-${shade}.marp.md`);
          await saveDialog(file);
          await page.context().setOffline(true);
          await slidesButton.press("Enter");
          await expect(fold(page, t).getByRole("status").filter({ hasText: t("Marp slides exported.") })).toBeVisible();
          await expect(slidesButton, "Marp export leaves focus on its button").toBeFocused();
          await expect(slidesButton).toBeEnabled();
          const options = await app.evaluate(() => globalThis.estudioExportOptions);
          assert.equal(options.defaultPath, `${d.title} (Estudio).marp.md`, "UiFoldStudy:T14 Marp filename names the visible Estudio stop");
          assert.equal(options.title, language === "es" ? "Exportar Estudio como diapositivas Marp" : "Export Estudio as Marp slides");
          const slides = await readFile(file, "utf8");
          // The deck speaks the interface language: its footer names the AI, its evidence heading is the pane's own word.
          assert.ok(slides.includes(`footer: '${t("AI")} · ${t("Estudio")}'`), `Marp footer in ${language}`);
          // Each step is on the slide once, with its own source number.
          assert.ok(slides.replace(/ \(e\d+\)/gu, "").includes(`- ${d.first} → ${d.next}`) && slides.includes(`## ${t("Evidence")}`) && slides.includes(d.lead));
          await captureSlides?.(page, `om140-${language}-${shade}-estudio-saved`);
          await page.context().setOffline(false);
        }
      }
      assert.equal(requests.length, before + 2, "export does not regenerate the sheet");
      await cell.press("Shift+Enter");
      await expect(study).toHaveCount(0);
      await expect(rich(page).locator(".fold-reveal-flash")).toContainText(d.rightAction);
      await expect(page.getByRole("button", { name: t("Back to fold · Esc"), exact: true })).toBeVisible();
      await page.getByRole("button", { name: t("Back to fold · Esc"), exact: true }).press("Enter");
      await expect(table).toBeVisible();
      assert.equal(requests.length, before + 2, "reopening the cached sheet makes no call");
      await wide.press("[");
      await expect(level).toHaveAttribute("aria-valuenow", "5");
      assert.deepEqual(pageErrors, []);
    } finally { await closeElectron(app); }
  }
  assert.deepEqual(errors, []);
} finally { server.close(); await once(server, "close"); }
console.log("PASS: Fold surfaces in five locales at 200%, axe, reconnect and cache, grounded Estudio, and schedule-neutral exam.");
