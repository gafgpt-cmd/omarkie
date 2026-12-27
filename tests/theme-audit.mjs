import { builtInThemes } from "../src/themes.ts";
import { defaultChromeFont } from "../src/fonts.ts";

const themeAuditExceptions = [
  { selector: ".theme-preview", checks: ["paint", "font", "contrast"], reason: "Palette thumbnails illustrate other registered themes, not the active interface." },
  { selector: ".glass-note", checks: ["paint"], reason: "Persisted physical sticky-paper colours identify the user's annotation; text contrast and interface font are still audited." },
  { selector: "canvas, img, svg, .glass-sticker, .glass-note-colour, .fold-swatch, .study-swatch, .color-picker__button, .glass-arrow-swatch", checks: ["paint", "font", "contrast"], reason: "Authored artwork, mathematical glyphs and colour swatches are content, not interface panels." },
  { selector: ".layers-highlights > [data-colour]", checks: ["paint"], reason: "A highlight button is painted in the colour it applies to the words; its number's contrast and font are still audited." },
  { selector: ":disabled, [aria-disabled=true]", checks: ["contrast"], reason: "Inactive controls are exempt from WCAG text contrast, not from theme paint or fonts." },
  { selector: ".focus-mode .rich-document > [data-cid]:not(.is-active), .focus-mode .source-surface .cm-line:not(.cm-activeLine)", checks: ["contrast"], reason: "Focus mode deliberately dims only inactive source paragraphs; the active paragraph is still audited." },
  { selector: "code, pre, .md-object-source, .math-error, .diagram-error, .md-toc-source, .version-lines, .glass-swap-diff, .board-shell .excalidraw .ScrollableList__wrapper.fonts .dropdown-menu-item__text, .utility-dialog:has(.workflow-tabs) textarea", checks: ["font"], reason: "Source syntax, font specimens and serialized export/diff text retain their code, specimen or mathematical typeface." },
];

export async function auditThemeSurface(page, { language, theme, surface, onCheck }) {
  const registered = builtInThemes.find(item => item.id === theme);
  if (!registered) return [{ theme, surface, rule: "registered-theme", actual: theme }];
  const { violations, checks } = await page.evaluate(({ expected, language, surface, exceptions, collectChecks, defaultInterfaceFont }) => {
    const violations = [], checks = [], root = document.documentElement, rootStyle = getComputedStyle(root);
    const styles = new WeakMap(), colours = new Map(), reported = new Set();
    const context = new OffscreenCanvas(1, 1).getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
    const style = element => {
      if (!styles.has(element)) styles.set(element, getComputedStyle(element));
      return styles.get(element);
    };
    const rgba = value => {
      if (colours.has(value)) return colours.get(value);
      if (!value || !CSS.supports("color", value)) throw new Error(`Unsupported computed colour: ${value}`);
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const channels = [...context.getImageData(0, 0, 1, 1).data];
      channels[3] /= 255;
      colours.set(value, channels);
      return channels;
    };
    const over = (front, back) => {
      const alpha = front[3] + back[3] * (1 - front[3]);
      return alpha ? [...front.slice(0, 3).map((channel, index) => (channel * front[3] + back[index] * back[3] * (1 - front[3])) / alpha), alpha] : [0, 0, 0, 0];
    };
    const luminance = channels => channels.slice(0, 3).reduce((sum, value, index) => {
      value /= 255;
      return sum + [0.2126, 0.7152, 0.0722][index] * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    }, 0);
    const contrast = (front, back) => (Math.max(luminance(front), luminance(back)) + 0.05) / (Math.min(luminance(front), luminance(back)) + 0.05);
    const equal = (left, right) => left.every((channel, index) => Math.abs(channel - right[index]) <= (index === 3 ? 0.01 : 1));
    const font = value => value.toLowerCase().replace(/["']/g, "").split(",").map(item => item.trim()).join(",");
    const location = element => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${[...element.classList].slice(0, 4).map(name => `.${name}`).join("")}`;
    const fail = (rule, element, actual, required) => {
      const selector = element ? location(element) : ":root", key = JSON.stringify([rule, selector, actual, required]);
      if (reported.has(key)) return;
      reported.add(key);
      violations.push({ theme: expected.id, language, surface, rule, selector, actual, required });
    };
    const recordCheck = (caseName, ok, element, actual, required) => {
      if (collectChecks) checks.push({ case: caseName, ok, assertion: true, message: JSON.stringify({ theme: expected.id, language, surface, selector: location(element), actual, required }) });
    };
    const exempt = (element, check) => exceptions.some(item => item.checks.includes(check) && element.closest(item.selector));
    const visible = element => {
      if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })) return false;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) return false;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const css = style(parent), clip = parent.getBoundingClientRect();
        if (/(auto|scroll|hidden|clip)/.test(css.overflowY) && (rect.bottom <= clip.top || rect.top >= clip.bottom)) return false;
        if (/(auto|scroll|hidden|clip)/.test(css.overflowX) && (rect.right <= clip.left || rect.left >= clip.right)) return false;
      }
      return true;
    };
    const validTokens = new Set();
    for (const name of ["--paper", "--sidebar", "--ink", "--muted", "--accent", "--code", "--selected", "--on-accent", "--error", "--warning", "--success"]) {
      const value = rootStyle.getPropertyValue(name).trim();
      if (!value || !CSS.supports("color", value)) fail("theme-colour-token", root, value, name);
      else validTokens.add(name);
    }
    if (!["--paper", "--sidebar", "--ink", "--muted", "--accent", "--code", "--selected"].every(name => validTokens.has(name))) return { violations, checks };
    const token = name => rgba(rootStyle.getPropertyValue(name).trim());
    const paper = token("--paper"), ink = token("--ink"), appearance = root.dataset.appearance;
    if (root.dataset.theme !== expected.id) fail("active-theme", root, root.dataset.theme, expected.id);
    if (!["omarchy", "omarchy-toypora"].includes(expected.id)) {
      if (appearance !== (expected.dark ? "dark" : "light")) fail("appearance", root, appearance, expected.dark ? "dark" : "light");
      if (!equal(paper, rgba(expected.paper))) fail("theme-paper", root, paper, rgba(expected.paper));
      if (!equal(ink, rgba(expected.ink))) fail("theme-ink", root, ink, rgba(expected.ink));
    }
    if (rootStyle.colorScheme !== appearance) fail("colour-scheme", root, rootStyle.colorScheme, appearance);
    const interfaceFont = rootStyle.getPropertyValue("--interface-font").trim();
    const themeFont = rootStyle.getPropertyValue("--chrome-font").trim() || defaultInterfaceFont;
    if (!interfaceFont) fail("interface-font-token", root, interfaceFont, themeFont);
    else if (font(interfaceFont) !== font(themeFont)) fail("theme-font-token", root, interfaceFont, themeFont);
    const rootFontMatches = Boolean(interfaceFont) && font(interfaceFont) === font(themeFont) && font(rootStyle.fontFamily) === font(themeFont);
    recordCheck("theme-interface-font", rootFontMatches, root, { token: interfaceFont, rendered: rootStyle.fontFamily }, themeFont);
    if (font(rootStyle.fontFamily) !== font(themeFont)) fail("interface-font", root, rootStyle.fontFamily, themeFont);
    if (!rootStyle.getPropertyValue("--focus-ring").trim()) fail("focus-ring-token", root, "", "Shared focus ring");
    for (const foreground of ["--ink", "--muted", "--accent", "--error", "--warning", "--success"]) {
      if (!validTokens.has(foreground)) continue;
      for (const background of ["--paper", "--sidebar", "--code", "--selected"]) {
        const ratio = contrast(token(foreground), token(background));
        if (ratio < 4.5) fail("token-contrast", root, { foreground, background, ratio }, 4.5);
      }
    }
    if (validTokens.has("--on-accent") && contrast(token("--on-accent"), token("--accent")) < 4.5) fail("accent-fill-contrast", root, contrast(token("--on-accent"), token("--accent")), 4.5);
    const panels = [
      [".app-shell,.statusbar,.study-bar,.more-menu,.emoji-completion,.utility-dialog,.about-dialog,.table-tools,.table-size-picker,.empty-document,.clean-layer,.fold-view,.fold-topic,.fold-estudio-pane,.fold-pop,.fold-pick,.srs-panel,.exam-panel,.concept-card,.canvas-card,.canvas-toolbar,.canvas-preview,.board-shell,.board-picker,.grammar-fix", "--paper"],
      [".sidebar,.file-context-menu,.rich-search,.cm-search,.layers-rail,.layers-right,.fold-strip-list,.fold-words-card,.fold-peek-card,.fold-send,.fold-recall-mask", "--sidebar"],
    ];
    for (const [selector, background] of panels) for (const element of document.querySelectorAll(selector)) {
      if (!visible(element)) continue;
      let actual = [0, 0, 0, 0];
      for (let parent = element; parent && actual[3] < 1; parent = parent.parentElement) actual = over(actual, rgba(style(parent).backgroundColor));
      actual = over(actual, paper);
      if (!equal(actual, token(background))) fail("panel-paint", element, actual, rootStyle.getPropertyValue(background).trim());
    }
    for (const element of document.querySelectorAll(".board-shell .excalidraw")) {
      if (!visible(element)) continue;
      if (element.classList.contains("theme--dark") !== (appearance === "dark")) fail("board-appearance", element, element.className, appearance);
      for (const [native, app] of [["--island-bg-color", "--paper"], ["--input-bg-color", "--paper"], ["--popup-text-color", "--ink"], ["--text-primary-color", "--ink"]]) {
        if (!equal(rgba(style(element).getPropertyValue(native).trim()), token(app))) fail("board-palette", element, { native, value: style(element).getPropertyValue(native).trim() }, app);
      }
    }
    for (const element of document.querySelectorAll("dialog.estudio-exam[open]")) {
      const backdrop = rgba(getComputedStyle(element, "::backdrop").backgroundColor);
      if (!equal(backdrop, paper)) fail("no-peeking-backdrop", element, backdrop, paper);
    }
    const inverted = ".toast,.canvas-notice,.primary-button,.canvas-primary,.board-picker-new,.fold-stop[data-current],.fold-topic-views [aria-checked=true]";
    for (const element of document.querySelectorAll("body *")) {
      if (!(element instanceof HTMLElement) || !visible(element) || exempt(element, "paint") || element.closest(inverted)) continue;
      if (!element.textContent.trim() && !element.matches("input,textarea,select,[role=dialog],[role=menu],[role=tabpanel]")) continue;
      const background = rgba(style(element).backgroundColor);
      if (background[3] >= 0.99 && (appearance === "dark" ? luminance(background) > 0.5 : luminance(background) < 0.12)) fail("opposite-appearance-paint", element, style(element).backgroundColor, `${appearance} themed surface`);
    }
    const textElements = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent.trim() && node.parentElement instanceof HTMLElement && !node.parentElement.closest("script,style")) textElements.add(node.parentElement);
    }
    for (const element of document.querySelectorAll("input:not([type=checkbox],[type=radio],[type=range],[type=color]),textarea,select")) {
      if (element.value || element.placeholder) textElements.add(element);
    }
    for (const element of textElements) {
      if (!visible(element)) continue;
      const css = style(element), documentText = element.closest(".rich-document,.print-document,.source-surface,.canvas-markdown") && !element.closest(".fold-view,.fold-patient-sheet");
      if (!documentText && !exempt(element, "font")) {
        const matches = font(css.fontFamily) === font(themeFont);
        recordCheck("theme-interface-font", matches, element, css.fontFamily, themeFont);
        if (!matches) fail("interface-font", element, css.fontFamily, themeFont);
      }
      if (exempt(element, "contrast")) continue;
      let dimmedLayer = false;
      for (let parent = element.closest("[data-glass-layer]"); parent; parent = parent.parentElement?.closest("[data-glass-layer]")) {
        if (Number(style(parent).opacity) < 0.99) { dimmedLayer = true; break; }
      }
      if (dimmedLayer) continue;
      const placeholder = element.matches("input,textarea") && !element.value && element.placeholder;
      const textStyle = placeholder ? getComputedStyle(element, "::placeholder") : css;
      let front = [...rgba(textStyle.color)], back = [0, 0, 0, 0];
      if (placeholder) front[3] *= Number(textStyle.opacity);
      for (let parent = element; parent; parent = parent.parentElement) {
        const parentStyle = style(parent), background = rgba(parentStyle.backgroundColor), opacity = Number(parentStyle.opacity);
        front = over(front, background); back = over(back, background);
        front[3] *= opacity; back[3] *= opacity;
      }
      front = over(front, paper); back = over(back, paper);
      const ratio = contrast(front, back), size = parseFloat(css.fontSize), large = size >= 24 || (size >= 18.6667 && Number(css.fontWeight) >= 700), minimum = large ? 3 : 4.5;
      if (ratio < minimum) fail("text-contrast", element, { colour: textStyle.color, background: back, ratio, text: (element.value || element.textContent || element.placeholder).trim().slice(0, 100) }, minimum);
    }
    for (const element of document.querySelectorAll(".fold-view,.fold-document,.fold-topic,.fold-bar,.fold-strip,.fold-estudio-pane,.fold-recall,.estudio-exam,.fold-patient-sheet,.fold-edition")) {
      if (!visible(element)) continue;
      const matches = font(style(element).fontFamily) === font(themeFont);
      recordCheck("fold-theme-font", matches, element, style(element).fontFamily, themeFont);
      if (!matches) fail("fold-surface-font", element, style(element).fontFamily, themeFont);
    }
    for (const view of document.querySelectorAll(".fold-view")) {
      const bar = view.querySelector(".fold-bar");
      if (!bar || !visible(bar)) continue;
      const barBox = bar.getBoundingClientRect(), stop = view.dataset.stop;
      const column = view.querySelector(":scope > .fold-edition .fold-edition-head") ?? view.querySelector(stop === "topic" ? ".fold-topic-page" : stop === "estudio" ? ".fold-estudio-page" : ".fold-document");
      if (!column) {
        recordCheck("fold-bar-centred", false, bar, null, "Active text column");
        fail("fold-active-column", view, null, "Active text column");
      }
      else {
        const box = column.getBoundingClientRect(), css = style(column);
        const textCentre = box.left + (box.width + parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)) / 2;
        const drift = Math.abs((barBox.left + barBox.right) / 2 - textCentre);
        recordCheck("fold-bar-centred", drift <= 1, bar, { drift, barCentre: (barBox.left + barBox.right) / 2, textCentre }, "At most 1 CSS px");
        if (drift > 1) fail("fold-bar-centre", bar, { drift, barCentre: (barBox.left + barBox.right) / 2, textCentre }, "At most 1 CSS px");
      }
      const topic = view.querySelector(".fold-topic");
      if (topic && visible(topic)) {
        const boundary = { bottom: topic.getBoundingClientRect().bottom, barTop: barBox.top };
        recordCheck("fold-topic-bar-boundary", boundary.bottom <= boundary.barTop, topic, boundary, "Topic ends at or above the bar");
        if (boundary.bottom > boundary.barTop) fail("fold-topic-bar-boundary", topic, boundary, "Topic ends at or above the bar");
      }
    }
    for (const grip of document.querySelectorAll(".fold-grip")) {
      if (!visible(grip)) continue;
      const view = grip.closest(".fold-view");
      if (!view) {
        recordCheck("fold-grip-inset", false, grip, null, "Fold view");
        fail("fold-grip-container", grip, null, "Fold view");
      }
      else {
        const inset = grip.getBoundingClientRect().left - view.getBoundingClientRect().left;
        recordCheck("fold-grip-inset", inset >= 4, grip, inset, "At least 4 CSS px inside the Fold view");
        if (inset < 4) fail("fold-grip-inset", grip, inset, "At least 4 CSS px inside the Fold view");
      }
    }
    for (const grid of document.querySelectorAll(".fold-estudio-pane[data-wide] .fold-estudio-grid")) {
      if (!visible(grid)) continue;
      const pane = grid.closest(".fold-estudio-pane"), css = style(pane);
      const inlineSize = pane.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
      if (innerWidth < 1100 || inlineSize < 1000) continue;
      const blocks = [...grid.querySelectorAll(".fold-estudio-block")].filter(block => style(block).display !== "none" && block.textContent.trim());
      const lefts = [];
      for (const block of blocks) for (const rect of block.getClientRects()) {
        if (rect.width > 0 && rect.height > 0 && !lefts.some(left => Math.abs(left - rect.left) <= 1)) lefts.push(rect.left);
      }
      const columns = style(grid).columnCount, matches = lefts.length === 2;
      if (blocks.length >= 2) {
        recordCheck("estudio-wide-columns", matches, grid, { columns, blocks: blocks.length, lefts }, "Two rendered columns");
        if (!matches) fail("estudio-wide-columns", grid, { columns, blocks: blocks.length, lefts }, "Two rendered columns when at least two source blocks exist");
      }
    }
    const sourceWords = ".fold-document .fold-w:not(.fold-added,.fold-atom,.fold-cut),.fold-document .fold-variant :is(th,td),.fold-topic .fold-source";
    for (const element of document.querySelectorAll(sourceWords)) {
      if (!visible(element)) continue;
      const css = style(element), alpha = rgba(css.textDecorationColor)[3];
      if (!element.matches(".fold-topic .fold-source,.fold-document .fold-unit:is(:hover,:focus-within) *")) {
        const calm = !css.textDecorationLine.includes("underline");
        recordCheck("fold-source-ink-rest", calm, element, css.textDecorationLine, "No source underline at rest");
        if (!calm) fail("source-ink-rest", element, css.textDecorationLine, "No source underline at rest");
        continue;
      }
      const matches = css.textDecorationLine.includes("underline") && Math.abs(alpha - 0.33) <= 2 / 255;
      recordCheck("fold-source-ink-33", matches, element, { line: css.textDecorationLine, alpha }, { line: "underline", alpha: 0.33 });
      if (!matches) fail("source-ink", element, { line: css.textDecorationLine, alpha }, { line: "underline", alpha: 0.33 });
    }
    for (const element of document.querySelectorAll(".fold-document .fold-added,.fold-topic .fold-added")) {
      if (!visible(element)) continue;
      const line = style(element).textDecorationLine, matches = !line.includes("underline");
      recordCheck("fold-added-no-source-ink", matches, element, line, "No source underline");
      if (!matches) fail("added-ink", element, line, "No source underline");
    }
    if (!document.querySelector(".app-shell")) fail("application-surface", null, "Missing app shell", "Rendered application");
    return { violations, checks };
  }, { expected: { id: registered.id, paper: registered.paper, ink: registered.ink, dark: registered.dark }, language, surface, exceptions: themeAuditExceptions, collectChecks: typeof onCheck === "function", defaultInterfaceFont: defaultChromeFont });
  if (onCheck) for (const check of checks) await onCheck(check);
  return violations;
}
