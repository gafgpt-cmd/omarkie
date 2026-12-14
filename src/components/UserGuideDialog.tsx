import { useMemo, useState } from "react";
import { modifierMap } from "../../shared/modifier-map.mjs";
import { commandDefinitions, commandKey, shortcutLabel } from "../commands";
import { helpSections, helpTopics, sectionTitle, whoLabel, type HelpTopic } from "../help/help-topics";
import { goTo } from "./HelpButton";
import { t } from "../i18n";
import { Dialog } from "./Dialog";
import "./user-guide.css";

interface GuideEntry {
  feature: string;
  open: string;
  detail: string;
  command?: string;
  modifier?: string;
}

interface GuideSection {
  id: string;
  title: string;
  entries: readonly (HelpTopic | GuideEntry)[];
}

const isTopic = (entry: HelpTopic | GuideEntry): entry is HelpTopic => "who" in entry;

export default function UserGuideDialog({ close }: { close(): void }) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<string>("all");

  const sections: readonly GuideSection[] = useMemo(() => {
    const topics = helpTopics();
    return [
      ...helpSections.map(id => ({ id, title: sectionTitle(id), entries: topics.filter(topic => topic.section === id) })),
      {
        id: "commands",
        title: t("Commands"),
        entries: commandDefinitions.map(command => ({
          feature: t(command.label), open: commandKey(command) ? shortcutLabel(commandKey(command)) : "", detail: "", command: command.action,
        })),
      },
      {
        id: "modifiers",
        title: t("Modifier keys"),
        entries: modifierMap.map(row => ({ feature: `${row.key} · ${t(row.meaning)}`, open: "", detail: t(row.examples), modifier: row.key })),
      },
    ];
  }, []);
  const commandCount = commandDefinitions.length;

  const needle = query.trim().toLowerCase();
  const visible = sections
    .filter(section => tab === "all" || section.id === tab)
    .map(section => ({
      ...section,
      entries: needle
        ? section.entries.filter(entry => `${entry.feature} ${entry.open} ${entry.detail} ${isTopic(entry) ? `${entry.needs ?? ""} ${entry.was ?? ""}` : ""}`.toLowerCase().includes(needle))
        : section.entries,
    }))
    .filter(section => section.entries.length > 0);

  return (
    <Dialog title={t("使用指南")} close={close}>
      <div className="user-guide" data-user-guide>
        <p className="dialog-note">{t("Plain-language guide to every Omarkie tool and shortcut.")}</p>
        <div className="user-guide-controls">
          <input
            type="search"
            className="user-guide-search"
            aria-label={t("Filter guide")}
            placeholder={t("Filter guide (e.g. Glass, cards, Fold, shortcut)…")}
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
          <div className="user-guide-tabs" role="tablist" aria-label={t("Guide sections")}>
            <button type="button" role="tab" aria-selected={tab === "all"} onClick={() => setTab("all")}>{t("All")}</button>
            {sections.map(section => (
              <button type="button" role="tab" key={section.id} aria-selected={tab === section.id} onClick={() => setTab(section.id)}>
                {section.title}
              </button>
            ))}
          </div>
        </div>
        <div className="user-guide-body">
          {visible.length === 0 ? (
            <p className="dialog-note">{t("No matching guide topics.")}</p>
          ) : visible.map(section => (
            <section key={section.id} className="user-guide-section">
              <h3>{section.title}{section.id === "commands" && <small className="user-guide-count" data-guide-count={section.entries.length}>
                {needle ? t("{{shown}} of {{total}}", { shown: section.entries.length, total: commandCount }) : t("Commands: {{total}}", { total: commandCount })}</small>}</h3>
              <dl className="user-guide-list">
                {section.entries.map(entry => isTopic(entry) ? (
                  <div key={entry.id} data-guide-topic={entry.id} className="user-guide-row">
                    <dt>
                      <strong>{entry.feature}</strong> <span className="help-who" data-who={entry.who}>{whoLabel(entry.who)}</span>
                      <span className="user-guide-open">{entry.open}</span>
                      {entry.was && <span className="user-guide-was" data-guide-was>{t("Was: {{names}}", { names: entry.was })}</span>}
                    </dt>
                    <dd>{entry.detail}{entry.needs && <span className="user-guide-needs">{entry.needs}</span>}
                      {entry.goto && <button type="button" className="help-goto" data-guide-goto={entry.id} onClick={() => { const target = entry.goto!; close(); void goTo(target); }}>{entry.goto.label} →</button>}</dd>
                  </div>
                ) : (
                  <div key={entry.command ?? entry.modifier ?? entry.feature} className="user-guide-row" data-guide-command={entry.command} data-guide-modifier={entry.modifier}>
                    <dt>
                      <strong>{entry.feature}</strong>
                      {entry.open && <span className="user-guide-open">{entry.command ? <kbd>{entry.open}</kbd> : entry.open}</span>}
                    </dt>
                    {entry.detail && <dd>{entry.detail}</dd>}
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
