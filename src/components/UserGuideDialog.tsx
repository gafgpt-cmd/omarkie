import { useMemo, useState } from "react";
import { helpSections, helpTopics, sectionTitle, whoLabel, type HelpTopic } from "../help/help-topics";
import { goTo } from "./HelpButton";
import { t } from "../i18n";
import { Dialog } from "./Dialog";
import "./user-guide.css";


interface GuideSection {
  id: string;
  title: string;
  entries: readonly HelpTopic[];
}

export default function UserGuideDialog({ close }: { close(): void }) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<string>("all");

  const sections: readonly GuideSection[] = useMemo(() => { const topics = helpTopics(); return helpSections.map(id => ({ id, title: sectionTitle(id), entries: topics.filter(topic => topic.section === id) })); }, []);

  const needle = query.trim().toLowerCase();
  const visible = sections
    .filter(section => tab === "all" || section.id === tab)
    .map(section => ({
      ...section,
      entries: needle
        ? section.entries.filter(entry => `${entry.feature} ${entry.open} ${entry.detail} ${entry.needs ?? ""}`.toLowerCase().includes(needle))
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
              <h3>{section.title}</h3>
              <dl className="user-guide-list">
                {section.entries.map(entry => (
                  <div key={entry.id} data-guide-topic={entry.id} className="user-guide-row">
                    <dt>
                      <strong>{entry.feature}</strong> <span className="help-who" data-who={entry.who}>{whoLabel(entry.who)}</span>
                      <span className="user-guide-open">{entry.open}</span>
                    </dt>
                    <dd>{entry.detail}{entry.needs && <span className="user-guide-needs">{entry.needs}</span>}
                      {entry.goto && <button type="button" className="help-goto" data-guide-goto={entry.id} onClick={() => { const target = entry.goto!; close(); void goTo(target); }}>{entry.goto.label} →</button>}</dd>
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
