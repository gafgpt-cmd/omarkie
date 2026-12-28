import { ChevronDown, ChevronRight, ExternalLink, FileText } from "lucide-react";
import { shortPlaces } from "../../shared/board-notes.mjs";
import { t } from "../i18n";

export const noteTitle = (file: string) => file.split("/").pop()!.replace(/\.(md|markdown|mdown)$/i, "");

/** A card's place in the order Play follows; a closed note carries the places of the parts inside it. */
export function ChainPlace({ place }: { place?: string }) {
  return place ? <span className="board-chain-place" data-chain-place={place} title={`${t("Place in the chain")}: ${place}`}>{shortPlaces(place)}</span> : null;
}

/** Opens the note into its parts here, or closes it back to a card. */
export function NoteToggle({ open, press }: { open: boolean; press(): void }) {
  const label = t(open ? "Close the note here" : "Open the note here");
  return <button type="button" className="canvas-card-action board-note-toggle nodrag" data-note-toggle aria-expanded={open} aria-label={label} title={label} onClick={press}>
    {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}</button>;
}

const OpenPage = ({ press }: { press(): void }) => <button type="button" className="canvas-card-action nodrag" onClick={press} aria-label={t("Open note")} title={t("Open note")}><ExternalLink size={13} /></button>;

export function NoteHead({ file, open, toggle, page }: { file: string; open: boolean; toggle?(): void; page(): void }) {
  return <div className={`canvas-card-kind${open ? " board-note-head" : ""}`}>
    {toggle ? <NoteToggle open={open} press={toggle} /> : <FileText size={13} aria-hidden="true" />}
    <span className="canvas-file-name" title={file}>{noteTitle(file)}</span>
    <OpenPage press={page} />
  </div>;
}
