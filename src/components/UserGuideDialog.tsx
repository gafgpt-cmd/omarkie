import { useMemo, useState } from "react";
import { modifierMap } from "../../shared/modifier-map.mjs";
import { commandDefinitions, commandKey, shortcutLabel } from "../commands";
import { t } from "../i18n";
import { Dialog } from "./Dialog";
import "./user-guide.css";

interface GuideEntry {
  feature: string;
  open: string;
  detail: string;
  // Old names, shown and searched, so a renamed feature is still found by what it was called.
  was?: string;
  command?: string;
  modifier?: string;
}
// The old English name stays searchable in every language, beside its translation.
const oldName = (name: string) => t(name) === name ? name : `${t(name)} · ${name}`;

interface GuideSection {
  id: string;
  title: string;
  entries: readonly GuideEntry[];
}

export default function UserGuideDialog({ close }: { close(): void }) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<string>("all");

  const sections: readonly GuideSection[] = useMemo(() => [
    {
      id: "start",
      title: t("Writing & navigation"),
      entries: [
        { feature: t("即时渲染"), open: `${t("底部栏")} · ${shortcutLabel("Mod-/")}`, detail: t("Edit Markdown directly with live formatting, or toggle raw source mode anytime.") },
        { feature: t("Quick open & search"), open: `${shortcutLabel("Mod-P")} / ${shortcutLabel("Mod-Shift-F")}`, detail: t("Jump to any file in your folder or search text across every note.") },
        { feature: t("专注模式"), open: `${t("Bottom-left")} → ${t("专注模式")} · F8 / F9`, detail: t("Dim everything outside the active paragraph (Focus) or keep your cursor centered (Typewriter).") },
        { feature: t("Export & sync"), open: `${t("文件")} / ${t("Sync")}`, detail: t("Export PDF, HTML, DOCX, PNG, or Anki decks; sync your vault with git from the bottom-left cloud icon.") },
      ],
    },
    {
      id: "learning",
      title: t("Learning mode"),
      entries: [
        { feature: t("Learning mode"), open: `${t("Top-right button")} · ${shortcutLabel("Mod-Shift-Y")}`, detail: t("Opens the Read / Practice / Review study rail without editing your original Markdown.") },
        { feature: t("选区操作"), open: `${t("Select text")} + Alt+Enter`, detail: t("Turn highlighted text into a note (N), doubt (D), highlight (1-4), one-capture card, card (C), comment, or Tutor question (A).") },
        { feature: t("Capture"), open: `${t("选区操作")} → ${t("Capture")}`, detail: t("One click creates a highlight that is also a flashcard in your spaced-repetition queue.") },
        { feature: t("Study sheets"), open: `${t("Left rail")} → ${t("Study sheets")}`, detail: t("Toggle study overlays on or off; Alt-click any sheet to solo it, or hold Peek to view the clean page.") },
      ],
    },
    {
      id: "glass",
      title: t("Glass"),
      entries: [
        { feature: t("Open Glass toolbar"), open: `${t("Left rail")} → ${t("Glass")} (G)`, detail: t("Shows the bottom annotation toolbar (pencil case). Press G outside text or click Glass in the rail.") },
        { feature: t("Sticky note"), open: `${t("Glass")} → ${t("Sticky")} (N)`, detail: t("Click anywhere on the page to place a colour sticky note; drag to move, fold to a dot, or merge down into Markdown.") },
        { feature: t("Pen & Highlighter"), open: `${t("Glass")} → P / H / E`, detail: t("Draw or highlight on the glass layer. With Smart ink on, circles become bubbles, underlines highlight, and arrows connect.") },
        { feature: t("Card"), open: `${t("Glass")} → ${t("Card")}`, detail: t("Pin a live margin card: linked Section, cached AI answer, expandable Menu, Calculator, Decision flow, or inline Review prompt.") },
        { feature: t("Exam mode"), open: `${t("Glass")} → ${t("Exam")}`, detail: t("Fold every glass card, bubble, and image label into a self-test quiz. Use Space to reveal and 1-4 to grade.") },
        { feature: t("More Glass tools"), open: `${t("Glass")} toolbar`, detail: t("Pin images, labels, arrows, cutout clips, extra pages, before/after compare sliders, glass tiles, or replay Time scrub.") },
      ],
    },
    {
      id: "boards",
      title: t("Boards"),
      entries: [
        { feature: t("Note board"), open: `${t("Layers")} → ${t("Note board")} · Alt+0`, was: `${oldName("Board")} · ${oldName("Board layer")}`,
          detail: t("This note's own board as a layer: cards you send float beside their words. No cards yet: the eye shows how to send one and Open board.") },
        { feature: t("Canvas"), open: `${t("显示")} → ${t("Canvas…")} / ${t("Left rail")} → ${t("Canvas")}`, was: oldName("Canvas board"),
          detail: t("Free .canvas boards in the folder, the JSON Canvas format Obsidian uses: cards, notes, links, groups and arrows.") },
        { feature: t("Sketch"), open: `${t("Glass")} → ${t("Sketch")}`, was: `${oldName("Boards")} · ${oldName("Board add-on")}`,
          detail: t("Excalidraw drawings kept with the note. Turn on the Sketch add-on in Settings first.") },
      ],
    },
    {
      id: "cards",
      title: t("Cards & review"),
      entries: [
        { feature: t("学习卡片"), open: `${t("Left rail")} → ${t("学习卡片")}`, detail: t("Add a New card manually, edit or delete saved cards, or draft cards from highlights, notes, and inline Q:/A: or :: pairs.") },
        { feature: t("Generate questions"), open: `${t("学习卡片")} → ${t("Generate questions")}`, detail: t("Offline generator builds multiple-choice questions from tables and cloze cards from highlights, bold terms, and numbers.") },
        { feature: t("Mimic exam"), open: `${t("学习卡片")} → ${t("Mimic exam")}`, detail: t("Paste past exam questions to match their style and MCQ ratio using your own note.") },
        { feature: t("Quick review"), open: `${t("学习卡片")} → ${t("Quick review")}`, detail: t("Scan every question and answer side by side with arrow keys without changing due dates.") },
        { feature: t("考考我"), open: `${t("学习卡片")} → ${t("考考我")}`, detail: t("Blurs the page and runs FSRS spaced repetition. Press 1 (Again), 2 (Hard), 3 (Good), or 4 (Easy).") },
        { feature: t("Study cockpit"), open: `${t("Bottom-left")} → ${t("Study cockpit")}`, detail: t("Shows 7/30/90-day retention, streak, section Mastery map, due cards, weak spots, and unread sections across the vault.") },
      ],
    },
    {
      id: "fold",
      title: `${t("Fold")} & ${t("Explode the note")}`,
      entries: [
        { feature: t("Fold view"), open: `${t("Left rail")} → ${t("Fold")} · ${shortcutLabel("Mod-Shift-H")}`, detail: t("Compress a long note between Full, Key, Takeaway, and Topic levels while keeping cards and red-flag callouts.") },
        { feature: t("Fold study modes"), open: `${t("Fold")} bottom bar`, detail: t("Use Marks (M), Hits (/), Estudio, Audio listen, Recall, or export the folded summary as Markdown or Marp slides.") },
        { feature: t("Explode the note"), open: `${t("Left rail")} → ${t("Explode the note")} (X)`, detail: t("Pull every section and glass artefact apart on a spatial map. Step with Arrows or Tab, press D to dock, hold Space to peek, Esc to exit.") },
      ],
    },
    {
      id: "tutor",
      title: t("Tutor"),
      entries: [
        { feature: t("Tutor"), open: `${t("Top-right")} → ${t("Tutor")} / A`, detail: t("Ask a local agent about a paragraph, get vault citations, turn answers into cards, or review proposed paragraph edits before accepting.") },
        { feature: t("X-ray"), open: `${t("Glass")} → ${t("X-ray")}`, detail: t("Inspect the exact page context sent to an agent and verify any flagged identifiers are redacted first.") },
      ],
    },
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
  ], []);
  const commandCount = commandDefinitions.length;

  const needle = query.trim().toLowerCase();
  const visible = sections
    .filter(section => tab === "all" || section.id === tab)
    .map(section => ({
      ...section,
      entries: needle
        ? section.entries.filter(entry => `${entry.feature} ${entry.open} ${entry.detail} ${entry.was ?? ""}`.toLowerCase().includes(needle))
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
                {section.entries.map(entry => (
                  <div key={entry.command ?? entry.modifier ?? entry.feature} className="user-guide-row" data-guide-command={entry.command} data-guide-modifier={entry.modifier}>
                    <dt>
                      <strong>{entry.feature}</strong>
                      {entry.open && <span className="user-guide-open">{entry.command ? <kbd>{entry.open}</kbd> : entry.open}</span>}
                      {entry.was && <span className="user-guide-was" data-guide-was>{t("Was: {{names}}", { names: entry.was })}</span>}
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
