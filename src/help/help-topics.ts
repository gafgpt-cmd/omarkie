import { shortcutLabel } from "../commands";
import { t } from "../i18n";
import { modifierKeys, type ModifierKey } from "./modifier-map";

// One list feeds the user guide and every "?" popover (plan: Help, H.1). Line 1 = detail (what it does),
// line 2 = needs (what must exist first), line 3 = goto (one click to where that input is made).
// who: "you" = a manual tool, "ai" = an agent does it, "both" = you and an agent, "app" = the app does it offline.
// Window events: a "?" jump runs an app command; the ? key in a Glass tool opens that tool's help.
export const commandEvent = "omarkie:command", helpOpenEvent = "omarkie:help-open";
export type Who = "you" | "ai" | "both" | "app";
// goto: an optional app command first, then each selector is clicked in turn until the last one exists;
// the last one is the place to go, so it is focused and shown, never clicked.
export interface HelpGoto { label: string; command?: string; path: readonly string[] }
export interface HelpTopic {
  id: string;
  section: string;
  feature: string;
  open: string;
  detail: string;
  who: Who;
  needs?: string;
  goto?: HelpGoto;
  keys?: readonly ModifierKey[];
  // Old names, shown and searched, so a renamed feature is still found by what it was called.
  was?: string;
}
// The old English name stays searchable in every language, beside its translation.
const oldName = (name: string) => t(name) === name ? name : `${t(name)} · ${name}`;

export const helpSections = ["start", "learning", "glass", "boards", "cards", "fold", "tutor"] as const;
export const sectionTitle = (id: string) => ({
  start: t("Writing & navigation"), learning: t("Layers and study"), glass: t("Glass"), boards: t("Boards"), cards: t("Cards & review"),
  fold: t("Fold"), tutor: t("Tutor"),
} as Record<string, string>)[id] ?? id;

export const whoLabel = (who: Who) => ({ you: t("You do"), ai: t("AI does"), both: t("Both"), app: t("App does") })[who];

// Agent setup lives in Preferences: every "set up" door opens it there.
export const agentSetup: HelpGoto = { label: "Local agent", command: "preferences", path: ["[data-agent-settings]"] };

export function helpTopics(): readonly HelpTopic[] {
  const agent = t("Needs a connected agent. With none, nothing is sent and nothing happens.");
  const tutorSetup: HelpGoto = { ...agentSetup, label: t("Tutor setup") };
  const cards: HelpGoto = { label: t("Generate questions"), path: ["[data-view='study']", "[data-open-cards]", "[data-generate-questions]"] };
  const sheets: HelpGoto = { label: t("Study sheets"), path: ["[data-view='layers']", "[data-empty-sheets], .study-sheet"] };
  const glass: HelpGoto = { label: t("Draw", { context: "view" }), path: ["[data-view='draw']"] };
  const boardWord: HelpGoto = { label: t("Board", { context: "view" }), path: ["[data-view='board']"] };
  const cockpit: HelpGoto = { label: t("Study cockpit"), path: ["[data-testid='cockpit-button']"] };
  return [
    { id: "live-render", section: "start", feature: t("即时渲染"), open: `${t("底部栏")} · ${shortcutLabel("Mod-/")}`, who: "you", detail: t("Edit Markdown directly with live formatting, or toggle raw source mode anytime.") },
    { id: "quick-open", section: "start", feature: t("Quick open & search"), open: `${shortcutLabel("Mod-P")} / ${shortcutLabel("Mod-Shift-F")}`, who: "you", detail: t("Jump to any file in your folder or search text across every note.") },
    { id: "focus", section: "start", feature: t("专注模式"), open: `${t("Bottom-left")} → ${t("专注模式")} · F8 / F9`, who: "you", detail: t("Dim everything but the line, sentence or paragraph you are on (Focus: pick which at the bottom right), or keep your cursor centered (Typewriter).") },
    { id: "export", section: "start", feature: t("Export & sync"), open: `${t("文件")} / ${t("Sync")}`, who: "you", detail: t("Export PDF, HTML, DOCX, PNG, or Anki decks; sync your vault with git from the bottom-left cloud icon.") },
    { id: "sync", section: "start", feature: t("Sync"), open: t("Bottom-left"), who: "you", detail: t("Keep this folder the same on every device, through a shared folder or git."),
      needs: t("Needs a one-time setup."), goto: { label: t("Sync"), path: ["[data-testid='sync-button']"] } },

    { id: "learning", section: "learning", feature: t("Layers", { context: "view" }), was: oldName("Learning mode"), open: `${t("Top bar")} → ${t("Layers", { context: "view" })} · ${shortcutLabel("Mod-Shift-Y")}`, who: "you", detail: t("Lists every layer over the page: the eye shows or hides it, the name shows it alone. Your Markdown is not edited."),
      needs: t("Needs a saved note in a folder.") },
    { id: "selection", section: "learning", feature: t("选区操作"), open: `${t("Select text")} + Alt+Enter`, who: "you", detail: t("Turn highlighted text into a note (N), doubt (D), highlight (1-8), one-capture card, card (C), comment, or Tutor question (A)."),
      needs: t("Needs a text selection.") },
    { id: "capture", section: "learning", feature: t("Capture"), open: `${t("选区操作")} → ${t("Capture")}`, who: "you", detail: t("One click creates a highlight that is also a flashcard in your spaced-repetition queue."),
      needs: t("Needs a text selection.") },
    { id: "sheets", section: "learning", feature: t("Study sheets"), open: `${t("Top bar")} → ${t("Layers", { context: "view" })}`, who: "you", detail: t("Show or hide each study sheet; press its name to see it alone, or hold the ` key to see the page without any."),
      needs: t("Needs marks of that sheet."), goto: sheets },
    { id: "incremental", section: "learning", feature: t("Incremental reading"), open: `${t("Top bar")} → ${t("Study", { context: "view" })} → ${t("More")}`, who: "you", detail: t("Read a long note a slice a day; the queue remembers where you stopped."),
      needs: t("Needs a saved note in a folder.") },

    { id: "glass", section: "glass", feature: t("Open the drawing tools"), open: `${t("Top bar")} → ${t("Draw", { context: "view" })} (G)`, who: "you", detail: t("Shows the drawing tools at the bottom of the page. Press G outside text, or Draw in the top bar."), goto: glass },
    { id: "glass-tools", section: "glass", feature: t("More Glass tools"), open: t("Draw", { context: "view" }), who: "you", detail: t("Pin images, labels, arrows, cutout clips, extra pages, before/after compare sliders, glass tiles, or replay Time scrub."),
      needs: t("Needs Glass on."), goto: glass, keys: modifierKeys },
    { id: "sticky", section: "glass", feature: t("Sticky note"), open: `${t("Draw", { context: "view" })} → ${t("Sticky")} (N)`, who: "you", detail: t("Click anywhere on the page to place a colour sticky note; drag to move, fold to a dot, or merge down into Markdown.") },
    { id: "pen", section: "glass", feature: t("Pen & Highlighter"), open: `${t("Draw", { context: "view" })} → P / H / E`, who: "you", detail: t("Draw or highlight on the glass layer; the row above the tools says what the next stroke does. The Highlighter's Along words colours the words themselves, so the highlight moves with them. Smart ink offers to turn a circle into a comment, an underline into a highlight and a drawn arrow into an arrow mark: Off, Ask first or Automatic."), keys: ["shift", "space", "esc"] },
    { id: "floating", section: "glass", feature: t("Floating blocks"), open: t("Drag a block by its grip in the margin"), who: "you",
      detail: t("Drag a paragraph aside with its words; a dim ghost stays home and a thread ties them. Double-click to send it home; Gather brings every block home."),
      needs: t("Needs Glass on."), goto: glass, keys: ["shift", "alt", "ctrl", "esc", "arrows"] },
    { id: "layers", section: "glass", feature: t("Glass layers"), open: `${t("Top bar")} → ${t("Layers", { context: "view" })}`, who: "you", detail: t("Show, hide, lock or fade each layer of marks; a saved workspace switches several at once."),
      needs: t("Needs marks on a layer."), goto: glass },
    { id: "card", section: "glass", feature: t("Card"), open: `${t("Draw", { context: "view" })} → ${t("Card")}`, who: "both", detail: t("Pin a live margin card: linked Section, cached AI answer, expandable Menu, Calculator, Decision flow, or inline Review prompt."),
      needs: t("An AI card needs a connected agent; the others work alone."), goto: tutorSetup },
    { id: "exam", section: "glass", feature: t("Exam mode"), open: `${t("Draw", { context: "view" })} → ${t("Exam")}`, who: "you", detail: t("Fold every glass card, bubble, and image label into a self-test quiz. Use Space to reveal and 1-4 to grade."),
      needs: t("Needs questions or cards on this note."), goto: cards },
    { id: "exam-blanks", section: "glass", feature: t("Exam blanks"), open: `${t("Draw", { context: "view" })} → ${t("Exam blanks")}`, who: "you", detail: t("Hide every highlighted phrase behind a blank; click a blank to check yourself."),
      needs: t("Needs marked phrases (highlights)."), goto: sheets },
    { id: "merge", section: "glass", feature: t("Merge down"), open: `${t("Draw", { context: "view" })} → ${t("Merge down")}`, who: "you", detail: t("Write chosen marks into the Markdown file; preview first, undo after."),
      needs: t("Needs marks to merge."), goto: glass },
    { id: "media", section: "glass", feature: t("Voice memo"), open: `${t("Draw", { context: "view" })} → ${t("Media")} → ${t("Voice memo")}`, who: "you", detail: t("Record audio onto the page; lecture recording transcribes a long session into a new note."),
      needs: t("Needs a microphone; the transcript needs speech-to-text."), goto: glass },
    { id: "timeline", section: "glass", feature: t("Timeline"), open: `${t("Draw", { context: "view" })} → ${t("Media")} → ${t("Timeline")}`, who: "you", detail: t("Play a recording, pin moments and jump through its transcript."),
      needs: t("Needs a voice memo or lecture on the note.") },
    { id: "swap", section: "glass", feature: t("Element swap"), open: `${t("Draw", { context: "view" })} → ${t("X-ray")}`, who: "ai", detail: t("Find, generate or redraw a picture or passage; you review every candidate before it replaces anything."),
      needs: agent, goto: tutorSetup },
    { id: "sketch", section: "boards", feature: t("Sketch"), open: `${t("Draw", { context: "view" })} → ${t("Picture")} → ${t("Sketch")}`, was: `${oldName("Boards")} · ${oldName("Board add-on")}`, who: "you", detail: t("Draw a diagram on the Media layer; it saves as an SVG picture that stays editable.") },
    { id: "explode", section: "boards", feature: t("Board", { context: "view" }), was: oldName("Explode"), open: `${t("Top bar")} → ${t("Board", { context: "view" })} (X)`, who: "you", detail: t("Pull every section and glass artefact apart on a spatial map. Step with Arrows or Tab, press D to dock, hold Space to peek, Esc to exit."),
      goto: boardWord },
    { id: "note-board", section: "boards", feature: t("Note board"), was: `${oldName("Board")} · ${oldName("Board layer")}`, open: `${t("Top bar")} → ${t("Board", { context: "view" })} → ${t("Arrange", { context: "board" })} / ${t("选区操作")} → ${t("Send to")} → ${t("Note board")}`, who: "you", detail: t("The note's own board opens filled with its parts, highlights and ink. A part you take off stays off until Bring back; the note never changes."),
      goto: boardWord },

    { id: "cards", section: "cards", feature: t("学习卡片"), open: `${t("Top bar")} → ${t("Study", { context: "view" })} → ${t("Cards")}`, who: "you", detail: t("Add a New card manually, edit or delete saved cards, or draft cards from highlights, notes, and inline Q:/A: or :: pairs."),
      needs: t("Needs questions or cards on this note."), goto: cards },
    { id: "generate", section: "cards", feature: t("Generate questions"), open: `${t("学习卡片")} → ${t("Generate questions")}`, who: "app", detail: t("Offline generator builds multiple-choice questions from tables and cloze cards from highlights, bold terms, and numbers."),
      needs: t("Needs text in the note."), goto: cards },
    { id: "mimic", section: "cards", feature: t("Mimic exam"), open: `${t("学习卡片")} → ${t("Mimic exam")}`, who: "app", detail: t("Paste past exam questions to match their style and MCQ ratio using your own note."),
      needs: t("Needs a pasted past exam."), goto: { label: t("Mimic exam"), path: ["[data-view='study']", "[data-open-cards]", "[data-mimic-exam]"] } },
    { id: "quick-review", section: "cards", feature: t("Quick review"), open: `${t("学习卡片")} → ${t("Quick review")}`, who: "you", detail: t("Scan every question and answer side by side with arrow keys without changing due dates."),
      needs: t("Needs questions or cards on this note."), goto: cards },
    { id: "test-me", section: "cards", feature: t("考考我"), open: `${t("学习卡片")} → ${t("考考我")}`, who: "you", detail: t("Blurs the page and runs FSRS spaced repetition. Press 1 (Again), 2 (Hard), 3 (Good), or 4 (Easy)."),
      needs: t("Needs questions or cards on this note."), goto: cards },
    { id: "cockpit", section: "cards", feature: t("Study cockpit"), open: `${t("Bottom-left")} → ${t("Study cockpit")}`, who: "you", detail: t("Shows 7/30/90-day retention, streak, section Mastery map, due cards, weak spots, and unread sections across the vault."),
      needs: t("Needs review history: grade some cards first."), goto: cards },
    { id: "leech", section: "cards", feature: t("Leech rescue"), open: `${t("Study cockpit")} → ${t("Leech rescue")}`, who: "you", detail: t("Cards you keep failing, gathered so you can rewrite, split or drop them."),
      needs: t("Needs review history: grade some cards first."), goto: cockpit },

    { id: "fold", section: "fold", feature: t("Fold view"), open: `${t("Top bar")} → ${t("Study", { context: "view" })} → ${t("Shorten")} · ${shortcutLabel("Mod-Shift-H")}`, who: "app", detail: t("Compress a long note between Full, Key, Takeaway, and Topic levels while keeping cards and red-flag callouts."),
      needs: t("Needs headings or text in the note."), goto: { label: t("Fold"), path: ["[data-view='study']", ".fold-toggle"] } },
    { id: "fold-modes", section: "fold", feature: t("Fold study modes"), open: `${t("Fold")} bottom bar`, who: "both", detail: t("Use Marks (M), Hits (/), Estudio, Audio listen, Recall, or export the folded summary as Markdown or Marp slides."),
      needs: t("Needs a Fold stop chosen; Estudio also needs an agent."), goto: { label: t("Fold"), path: ["[data-view='study']", ".fold-toggle"] } },
    { id: "canvas", section: "boards", feature: t("Canvas"), open: `${t("显示")} → ${t("Canvas…")} / ${t("Top bar")} → ${t("Board", { context: "view" })} → ${t("All boards")}`, was: oldName("Canvas board"), who: "you", detail: t("A free board of notes, cards and links saved as a JSON Canvas file in the folder.") },

    { id: "tutor", section: "tutor", feature: t("Tutor"), open: `${t("Top bar")} → ${t("Tutor", { context: "view" })} / A`, who: "ai", detail: t("Ask a local agent about a paragraph, get vault citations, turn answers into cards, or review proposed paragraph edits before accepting."),
      needs: agent, goto: tutorSetup },
    { id: "xray", section: "tutor", feature: t("X-ray"), open: `${t("Draw", { context: "view" })} → ${t("X-ray")}`, who: "you", detail: t("Inspect the exact page context sent to an agent and verify any flagged identifiers are redacted first."), goto: glass },
  ];
}

// The tray "?" and the ? key explain the active Glass tool; tools without a topic of their own share one.
const toolTopics: Record<string, string> = { sticky: "sticky", ink: "pen", read: "pen", board: "pen", "page-pen": "pen", voice: "media", memo: "media", lecture: "media", tile: "floating" };
export const glassToolTopic = (tool: string) => toolTopics[tool] ?? "glass-tools";

export const helpTopic = (id: string) => helpTopics().find(topic => topic.id === id);
