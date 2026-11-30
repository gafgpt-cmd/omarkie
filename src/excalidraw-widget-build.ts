import { parse } from "@babel/parser";

type Node = { type: string; start: number; end: number; [key: string]: unknown };
type Edit = { start: number; end: number; text: string };
const ignored: Record<string, true> = { loc: true, start: true, end: true, comments: true, tokens: true, extra: true };
const node = (value: unknown): Node | undefined => value && typeof value === "object" && "type" in value && typeof value.type === "string" ? value as Node : undefined;
const field = (value: Node | undefined, key: string) => node(value?.[key]);
const list = (value: Node | undefined, key: string): Node[] => Array.isArray(value?.[key]) ? value[key] as Node[] : [];
const key = (property: Node) => field(property, "key")?.name ?? field(property, "key")?.value;
const property = (value: Node | undefined, name: string) => list(value, "properties").find(item => item.type === "ObjectProperty" && key(item) === name);
const literal = (value: Node | undefined, name: string, text: string) => {
  const candidate = field(property(value, name), "value");
  return candidate?.type === "StringLiteral" && candidate.value === text;
};

export function adaptExcalidrawWidgets(code: string, widgetModule: string): string {
  const ast = parse(code, { sourceType: "module", attachComment: false });
  const edits: Edit[] = [], functions: Node[] = [], ancestors: Node[] = [];
  const found: Record<string, number> = { color: 0, font: 0, shade: 0, emptyShade: 0, menu: 0, fontTrigger: 0, popup: 0, colorPopup: 0, fontPopup: 0, list: 0, fontList: 0 };
  const translate = "__omarkieNativeWidgetT", button = "__omarkieNativeFontButton", dialogLabel = "__omarkieNativeDialogLabel", listRole = "__omarkieNativeListRole";
  let popupComponent: string | undefined, listComponent: string | undefined;
  function fail(message: string): never { throw new Error(`Unsupported Excalidraw 0.18.1 widget shape: ${message}`); }
  const text = (value: Node | undefined) => {
    if (!value || typeof value.start !== "number" || typeof value.end !== "number") return fail("missing source range");
    return code.slice(value.start, value.end);
  };
  const labelBinding = (fn: Node | undefined) => {
    const params = list(fn, "params"), pattern = params.length === 1 && params[0].type === "ObjectPattern" ? params[0] : undefined;
    const binding = field(property(pattern, "label"), "value");
    if (binding?.type !== "Identifier") return fail("contextual color label");
    return text(binding);
  };
  const insertProperty = (value: Node, expression: string) => {
    if (property(value, "aria-label") || property(value, "aria-labelledby")) fail("widget already has a name");
    edits.push({ start: value.start + 1, end: value.start + 1, text: `"aria-label": ${expression}, ` });
  };
  const replaceInside = (outer: Node, inner: Node, replacement: string) => code.slice(outer.start, inner.start) + replacement + code.slice(inner.end, outer.end);
  function visit(input: unknown, parent?: Node, callers = false) {
    const current = node(input);
    if (!current) return;
    const isFunction = current.type === "ArrowFunctionExpression" || current.type === "FunctionExpression" || current.type === "FunctionDeclaration";
    if (isFunction) functions.push(current);
    ancestors.push(current);
    if (!callers && current.type === "Identifier" && (current.name === translate || current.name === button || current.name === dialogLabel || current.name === listRole)) fail("reserved binding exists");
    if (current.type === "ObjectExpression") {
      const args = list(parent, "arguments"), tag = parent?.type === "CallExpression" && args[1] === current ? args[0] : undefined;
      if (callers) {
        if (tag?.type === "Identifier" && tag.name === popupComponent) {
          const font = literal(current, "className", "properties-content");
          insertProperty(current, font ? `${translate}("Font picker")` : labelBinding(functions.at(-1)));
          found[font ? "fontPopup" : "colorPopup"]++;
        }
        if (tag?.type === "Identifier" && tag.name === listComponent && literal(current, "className", "dropdown-menu fonts manual-hover")) {
          if (property(current, "role")) fail("font choice group already has a role");
          edits.push({ start: current.start + 1, end: current.start + 1, text: 'role: "group", ' });
          found.fontList++;
        }
      } else {
        const color = literal(current, "className", "color-picker-container"), font = literal(current, "className", "FontPicker__container");
        if (color || font) {
          if (tag?.value !== "div" || !literal(current, "role", "dialog") || !literal(current, "aria-modal", "true")) fail("dialog props");
          insertProperty(current, color ? labelBinding(functions.at(-1)) : `${translate}("Font picker")`);
          found[color ? "color" : "font"]++;
        }
        if (literal(current, "aria-label", "Shade")) {
          const classes = field(property(current, "className"), "value"), title = field(property(current, "title"), "value");
          const ordinal = title?.type === "TemplateLiteral" && list(title, "expressions").length === 2 ? list(title, "expressions")[1] : undefined;
          const index = list(functions.at(-1), "params")[1], left = field(ordinal, "left"), right = field(ordinal, "right");
          if (tag?.value !== "button" || classes?.type !== "CallExpression" || list(classes, "arguments")[0]?.value !== "color-picker__button color-picker__button--large" || ordinal?.type !== "BinaryExpression" || ordinal.operator !== "+" || left?.type !== "Identifier" || index?.type !== "Identifier" || left.name !== index.name || right?.type !== "NumericLiteral" || right.value !== 1) fail("shade ordinal");
          const target = field(property(current, "aria-label"), "value")!;
          edits.push({ start: target.start, end: target.end, text: `${translate}("Shade {{number}}", ${text(ordinal)})` });
          found.shade++;
        }
        if (literal(current, "className", "color-picker__button color-picker__button--large color-picker__button--no-focus-visible")) {
          const tab = field(property(current, "tabIndex"), "value");
          if (tag?.value !== "button" || list(current, "properties").length !== 3 || !literal(current, "type", "button") || tab?.type !== "UnaryExpression" || tab.operator !== "-" || field(tab, "argument")?.value !== 1) fail("decorative empty shade");
          edits.push({ start: tag.start, end: tag.end, text: '"span"' }, { start: current.start, end: current.end, text: `{className: ${text(field(property(current, "className"), "value"))}}` });
          found.emptyShade++;
        }
        if (literal(current, "className", "main-menu-trigger")) {
          if (tag?.type !== "MemberExpression" || field(tag, "property")?.name !== "Trigger" || !literal(current, "data-testid", "main-menu-trigger")) fail("main menu trigger");
          insertProperty(current, `${translate}("Canvas board menu")`);
          found.menu++;
        }
        const classes = field(property(current, "className"), "value");
        if (classes?.type === "CallExpression" && list(classes, "arguments")[0]?.value === "ScrollableList__wrapper") {
          const pattern = list(functions.at(-1), "params")[0], role = field(property(current, "role"), "value");
          const binding = field(ancestors.findLast(item => item.type === "VariableDeclarator"), "id");
          if (tag?.value !== "div" || pattern?.type !== "ObjectPattern" || property(pattern, "role") || role?.type !== "StringLiteral" || role.value !== "menu" || binding?.type !== "Identifier" || typeof binding.name !== "string") fail("font choice group structure");
          listComponent = binding.name;
          edits.push({ start: pattern.start + 1, end: pattern.start + 1, text: `role: ${listRole} = "menu", ` });
          edits.push({ start: role.start, end: role.end, text: listRole });
          found.list++;
        }
        if (classes?.type === "CallExpression" && list(classes, "arguments")[0]?.value === "focus-visible-none" && property(current, "onCloseAutoFocus") && property(current, "data-prevent-outside-click")) {
          if (tag?.type !== "MemberExpression" || field(tag, "property")?.name !== "Content") fail("Radix popup content");
          const parameters = list(functions.at(-1), "params"), pattern = parameters[0];
          if (pattern?.type !== "ObjectPattern" || property(pattern, "aria-label")) fail("popup parameters");
          let declaration: Node | undefined;
          for (let index = ancestors.length - 1; index >= 0; index--) if (ancestors[index].type === "VariableDeclarator") { declaration = ancestors[index]; break; }
          const binding = field(declaration, "id");
          if (binding?.type !== "Identifier" || typeof binding.name !== "string") fail("popup component binding");
          popupComponent = binding.name;
          edits.push({ start: pattern.start + 1, end: pattern.start + 1, text: `"aria-label": ${dialogLabel}, ` });
          insertProperty(current, dialogLabel);
          found.popup++;
        }
        if (literal(current, "testId", "font-family-show-fonts")) {
          if (!parent || !tag || tag.type !== "Identifier" || !literal(current, "className", "properties-trigger")) fail("font button");
          let trigger: Node | undefined;
          for (let index = ancestors.length - 1; index >= 0; index--) {
            const candidate = ancestors[index], candidateTag = list(candidate, "arguments")[0];
            if (candidate.type === "CallExpression" && candidateTag?.type === "MemberExpression" && field(candidateTag, "property")?.name === "Trigger") { trigger = candidate; break; }
          }
          const props = list(trigger, "arguments")[1], asChild = field(property(props, "asChild"), "value"), layout = field(property(props, "children"), "value");
          const layoutArgs = list(layout, "arguments"), layoutProps = layoutArgs[1], nested = field(property(layoutProps, "children"), "value");
          const childIsTrue = asChild?.type === "BooleanLiteral" && asChild.value === true
            || asChild?.type === "UnaryExpression" && asChild.operator === "!" && field(asChild, "argument")?.type === "NumericLiteral" && field(asChild, "argument")?.value === 0;
          if (!trigger || props?.type !== "ObjectExpression" || !childIsTrue || layout?.type !== "CallExpression" || layoutArgs[0]?.value !== "div" || list(layoutProps, "properties").length !== 1 || nested !== parent) fail("font trigger layout");
          const nativeButton = replaceInside(parent, tag, button);
          const nativeTrigger = replaceInside(trigger, layout, nativeButton);
          edits.push({ start: trigger.start, end: trigger.end, text: replaceInside(layout, parent, nativeTrigger) });
          found.fontTrigger++;
        }
      }
    }
    for (const name in current) {
      if (ignored[name]) continue;
      const value = current[name];
      if (Array.isArray(value)) { for (const child of value) visit(child, current, callers); }
      else if (value && typeof value === "object") visit(value, current, callers);
    }
    ancestors.pop();
    if (isFunction) functions.pop();
  }
  visit(ast);
  if (!popupComponent || !listComponent) fail("missing popup or scrollable list component");
  visit(ast, undefined, true);
  for (const name in found) if (found[name] !== 1) fail(`${name} count ${found[name]}`);
  const importOffset = ast.program.body[0]?.start ?? code.length;
  edits.push({ start: importOffset, end: importOffset, text: `import {nativeWidgetT as ${translate}, NativeFontPickerButton as ${button}} from ${JSON.stringify(widgetModule)};\n` });
  edits.sort((left, right) => left.start - right.start);
  const pieces: string[] = [];
  let offset = 0;
  for (const edit of edits) {
    if (edit.start < offset) fail("overlapping widget edits");
    pieces.push(code.slice(offset, edit.start), edit.text);
    offset = edit.end;
  }
  pieces.push(code.slice(offset));
  return pieces.join("");
}
