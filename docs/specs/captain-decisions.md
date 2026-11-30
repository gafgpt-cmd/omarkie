# Captain UI decisions (2026-11-30, drill)

Captain's answers quoted; firstmate resolution after the arrow.

## Glass
- Undo: "one-stack" -> one undo/redo stack for every Glass change (ink, sticky move/resize/colour, stickers, arrows, labels).
- Ink palette: shown the current popover; chose "keep-popover" -> keep the popover above the pen, round colour swatches, update the design note (glass.css:632 comment + docs) to match.
- Pencil case keyboard: "no idea, you decide. probably standard toolbar one tab stop" -> one Tab stop, roving arrows (WAI-ARIA toolbar).
- Lost marks listed twice (G22): "sometimes some redundancy is better but if it's too obvious and too much clutter only leave one" -> lost marks only in the lost (orphan) tray; check tray counts only real candidates.
- .omarkie folder: "if you just open glass and you don't do any change there then there's no point to have a folder. it would just bring clutter" -> create it on the first real Glass change only, never on switch-on.
- Small Glass polish: "all" -> sticky arrow nudge like stickers, new stickies cascade 16 px, one focus-ring token, colour names instead of hex, empty label input with placeholder, drop duplicate "Capas" rail heading.

## Fold / Estudio
- Font: "they start in the theme font ... if you want another font for the app of course you can change the theme" -> every surface (Fold bar, strip, Estudio, exam/recall dialogs) follows the theme font; define --interface-font from the theme.
- Source-ink underline: "33%. make sure you thoroughly investigate how it's seen when changing dark and light themes. and within those all the subsections coz some things at times stay white or dark contrary to the themed desire." -> 33%; sweep every theme (light + dark, all omarchy themes) and every surface/subsection for elements that ignore the theme (hard-coded white/dark); fix each.
- Quiz/recall backdrop: "keep hiding no peeking" -> keep. New feature request "a quick review mode where you actually can go through all the questions and fast read the good answers" -> separate backlog item after the audit lands.
- Spanish tú/usted: "just leave it as is" -> no change.
- Recall grading: "accept correct one-words, one-liners" -> local check accepts correct one-word and one-line key answers.
- Source check sheet: "pmid/doi are clickable links and generally in a text it should be folded by default unless one wants to see it. we prioritize review without clutter" -> verification detail folded by default; PMID/DOI clickable links in a foldable sources list at the bottom; no chip wall.
- Small Fold/Estudio polish: "all" -> bar centred on the text column, 4 px grip inset, Topic pane ends at the bar, key hints on every tooltip, key 6 status reason, deck pop closes on focus-out, balanced Estudio columns, shorter toolbar labels, ⇧↵ hint on first button only, translated export names + "Escuchar Clave", local-check label, AI badge "✓ n/N", vault-relative paths.

## Firstmate calls (technical, not taste)
- F12 Tab dead in read-only Learning mode -> fix (Tab must move focus).
- D10 recall Cancel focus drop -> fix.
- D3 export column "Number" vs pane "Numbers" -> match the pane label in every locale.
- Catalan stop names -> one consistent word set, matching the bar.
- T6 recall glyph size + split date, T7 dialog layout jump -> fix (spec: no layout jump).
- D1 containment rule, R4 Topic ink -> keep as implemented.
