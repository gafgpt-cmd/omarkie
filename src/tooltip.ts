import "./tooltip.css";

// One tooltip for the whole window. A control with no visible text shows its name (data-tip, else
// aria-label) on hover; keyboard focus shows it on any control, title included. Shortcut: aria-keyshortcuts.
// Controls with a `title` keep the native hover tip: this layer never edits a control.
const controls = "button, [role='button'], [role='tab'], [role='menuitem'], [role='switch'], a[href], summary, input[type='checkbox'], input[type='radio']";
export const tooltipDelay = 450;

const visibleText = (element: Element) => (element.textContent ?? "").replace(/\s+/gu, "").length > 0;

export function tooltipText(element: Element, focused: boolean): { text: string; keys?: string } | undefined {
  const own = element.getAttribute("data-tip")?.trim();
  const title = element.getAttribute("title")?.trim(), label = element.getAttribute("aria-label")?.trim();
  const keys = element.getAttribute("aria-keyshortcuts")?.trim() || undefined;
  if (own) return { text: own, keys };
  if (title) return focused ? { text: title, keys } : undefined;
  if (!label) return undefined;
  if (!focused && visibleText(element)) return undefined;
  return { text: label, keys };
}

export function installTooltips(doc: Document = document) {
  const tip = doc.createElement("div");
  tip.className = "om-tip";
  tip.setAttribute("role", "tooltip");
  tip.setAttribute("aria-hidden", "true");
  tip.id = "om-tip";
  tip.hidden = true;
  doc.body.append(tip);
  let timer = 0, owner: Element | null = null;
  // After a press, a control re-rendered under a still pointer gets no hover tip until the pointer moves.
  let pressed: { x: number; y: number } | null = null;

  const hide = () => {
    window.clearTimeout(timer);
    timer = 0;
    owner = null;
    tip.hidden = true;
  };
  const show = (element: Element, focused: boolean) => {
    const content = tooltipText(element, focused);
    if (!content || !element.isConnected) { hide(); return; }
    owner = element;
    tip.replaceChildren(doc.createTextNode(content.text));
    if (content.keys) {
      const key = doc.createElement("kbd");
      key.textContent = content.keys.replaceAll("Control+", "Ctrl+").replaceAll("Meta+", "⌘ ");
      tip.append(key);
    }
    tip.hidden = false;
    const box = element.getBoundingClientRect(), own = tip.getBoundingClientRect();
    const room = window.innerHeight - box.bottom;
    const top = room > own.height + 10 ? box.bottom + 6 : Math.max(4, box.top - own.height - 6);
    const left = Math.min(window.innerWidth - own.width - 4, Math.max(4, box.left + box.width / 2 - own.width / 2));
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };
  const target = (event: Event) => (event.target instanceof Element ? event.target.closest(controls) : null);

  const arm = (element: Element | null) => {
    if (element === owner) return;
    if (owner && owner === doc.activeElement && owner.matches(":focus-visible")) return;
    hide();
    if (!element || !tooltipText(element, false) || pressed) return;
    timer = window.setTimeout(() => show(element, false), tooltipDelay);
  };

  doc.addEventListener("pointerover", event => arm(target(event)), true);
  doc.addEventListener("pointerout", event => {
    const element = target(event);
    if (!element || element !== owner && !timer) return;
    const next = (event as PointerEvent).relatedTarget;
    if (next instanceof Node && element.contains(next)) return;
    if (element === doc.activeElement && element.matches(":focus-visible")) return;
    hide();
  }, true);
  doc.addEventListener("focusin", event => {
    const element = target(event);
    if (!element || !element.matches(":focus-visible")) return;
    hide();
    show(element, true);
  }, true);
  doc.addEventListener("focusout", event => { if (target(event) === owner) hide(); }, true);
  doc.addEventListener("pointerdown", event => { hide(); pressed = { x: event.clientX, y: event.clientY }; }, true);
  doc.addEventListener("pointermove", event => {
    if (!pressed || event.clientX === pressed.x && event.clientY === pressed.y) return;
    pressed = null;
    if (!timer && !owner && event.buttons === 0) arm(target(event));
  }, true);
  doc.addEventListener("keydown", event => { if (event.key === "Escape" && owner) hide(); }, true);
  window.addEventListener("scroll", () => { if (owner) hide(); }, true);
  window.addEventListener("blur", hide);
}
