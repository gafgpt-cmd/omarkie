// The note graph is one canvas, so its names are read from the calls that draw them, in the canvas's own pixels.
export async function graphNames(graph) {
  return graph.locator("canvas").evaluate(async canvas => {
    const context = canvas.getContext("2d"), names = [];
    context.clearRect = (...box) => { names.length = 0; CanvasRenderingContext2D.prototype.clearRect.apply(context, box); };
    context.fillText = (text, x, y) => {
      names.push({ text, left: x, right: x + context.measureText(text).width, top: y - 6, bottom: y + 6 });
      CanvasRenderingContext2D.prototype.fillText.call(context, text, x, y);
    };
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "0" }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    delete context.clearRect; delete context.fillText;
    const origin = canvas.getBoundingClientRect();
    const buttons = [...canvas.parentElement.querySelectorAll("button")].map(button => {
      const box = button.getBoundingClientRect();
      return { left: box.left - origin.left, right: box.right - origin.left, top: box.top - origin.top, bottom: box.bottom - origin.top };
    });
    const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return {
      drawn: names.map(name => name.text),
      cut: names.filter(name => name.left < 0 || name.top < 0 || name.right > canvas.clientWidth || name.bottom > canvas.clientHeight || buttons.some(button => meet(name, button))).map(name => name.text),
      covered: names.filter((name, at) => names.some((other, place) => place !== at && meet(name, other))).map(name => name.text),
    };
  });
}
