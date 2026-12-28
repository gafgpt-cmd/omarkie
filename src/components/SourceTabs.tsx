import { useMemo } from "react";
import { BookOpen, FileText, Film, Paperclip, Presentation } from "lucide-react";
import { extractSourceTabs, type SourceTab } from "../../shared/source-tabs.mjs";
import { t } from "../i18n";
import "./source-tabs.css";

interface SourceTabsProps {
  content: string;
  onOpen(tab: SourceTab): void;
}

function SourceIcon({ kind }: { kind: SourceTab["kind"] }) {
  if (kind === "markdown") return <FileText size={13} aria-hidden="true" />;
  if (kind === "pdf") return <BookOpen size={13} aria-hidden="true" />;
  if (kind === "office") return <Presentation size={13} aria-hidden="true" />;
  if (kind === "video") return <Film size={13} aria-hidden="true" />;
  return <Paperclip size={13} aria-hidden="true" />;
}

export function SourceTabs({ content, onOpen }: SourceTabsProps) {
  const tabs = useMemo(() => extractSourceTabs(content), [content]);
  if (!tabs.length) return null;
  return (
    <nav className="source-tabs-strip" aria-label={t("Document sources")} data-source-tabs>
      <span className="source-tabs-label">{t("Document sources")}</span>
      <div className="source-tabs-list">
        {tabs.map(tab => (
          <button
            key={tab.key}
            type="button"
            className="source-tab-chip"
            data-source-kind={tab.kind}
            title={tab.target}
            aria-label={t("Open source {{label}}", { label: tab.label })}
            onClick={() => onOpen(tab)}
          >
            <SourceIcon kind={tab.kind} />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
