// Adapted from obgnail/typora_plugin editor_width_slider (MIT); see READING-NOTICE.
import { t } from "../../i18n.ts";
import { type ReadingAPI } from "./dom.ts";
import type { PluginContext } from "../runtime.ts";
export default ({ BasePlugin, utils }: PluginContext) => class extends BasePlugin {
  control?: HTMLElement;
  call() { if (this.control) this.control.hidden = !this.control.hidden; }
  process() {
    const api: ReadingAPI = utils.reading, label = document.createElement("label"), input = document.createElement("input"), value = document.createElement("output");
    label.className = "reading-width-slider md-ui"; label.textContent = t("Editor columns"); input.type = "range"; input.min = "40"; input.max = "160"; input.step = "1"; input.setAttribute("aria-label", t("Editor columns"));
    const sync = () => { input.value = String(api.width()); value.textContent = input.value; };
    input.addEventListener("input", () => { api.setWidth(Number(input.value)); value.textContent = input.value; });
    label.append(input, value); (document.querySelector(".statusbar") ?? document.querySelector(".writing-area"))?.prepend(label); this.control = label; sync();
    utils.insertStyle("width", `.reading-width-slider{display:flex;align-items:center;gap:8px;font-size:12px}.reading-width-slider[hidden]{display:none}.reading-width-slider input{width:96px;height:12px;margin:0;accent-color:var(--accent)}.reading-width-slider output{min-width:3ch;font-variant-numeric:tabular-nums}`);
    utils.eventHub.on("displayChanged", sync);
    api.own(() => { label.remove(); this.control = undefined; });
  }
};
