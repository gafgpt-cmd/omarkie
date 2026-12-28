import { t } from "../i18n.ts";

// Why `#^id` shows or opens nothing: no block has the id, or several do.
export function blockNotice(id: string, note: string, matches: number) {
  return matches > 1 ? t("{{total}} paragraphs in {{note}} share ^{{id}}. Give each its own id.", { total: matches, note, id })
    : t("Paragraph ^{{id}} not found in {{note}}.", { id, note });
}
