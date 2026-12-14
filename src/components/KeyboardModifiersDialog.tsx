import { modifiers, type ModifierTool } from "../glass/modifiers";
import { t } from "../i18n";
import { Dialog } from "./Dialog";
import "./user-guide.css";

const toolNames: Record<ModifierTool, string> = {
  pen: "Pen", highlighter: "Highlighter", arrow: "Arrow", card: "Card", sticky: "Sticky note", sticker: "Sticker", image: "Image",
};

// Help > Keyboard & modifiers: the shared modifier map, only the rules a tool already honours.
export default function KeyboardModifiersDialog({ close }: { close(): void }) {
  const live = modifiers.filter(item => item.tools.length > 0);
  return <Dialog title={t("Keyboard & modifiers")} close={close}>
    <div className="user-guide" data-keyboard-modifiers>
      <p className="dialog-note">{t("Hold a key while you draw, drag or resize on Glass.")}</p>
      <div className="user-guide-body">
        <dl className="user-guide-list">
          {live.map(item => <div key={item.rule} className="user-guide-row" data-modifier={item.rule}>
            <dt><strong><kbd>{item.keys}</kbd></strong><span className="user-guide-open">{t(item.when)}</span></dt>
            <dd>{t(item.does)} · {item.tools.map(tool => t(toolNames[tool])).join(", ")}</dd>
          </div>)}
        </dl>
      </div>
    </div>
  </Dialog>;
}
