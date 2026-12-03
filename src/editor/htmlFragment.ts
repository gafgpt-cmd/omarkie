export function htmlFragment(html: string, context?: HTMLElement): DocumentFragment {
  if (!context) {
    const inert = document.createElement("template").content.ownerDocument;
    context = inert.createElement("template");
  }
  const range = context.ownerDocument.createRange();
  range.selectNodeContents(context);
  return range.createContextualFragment(html);
}
