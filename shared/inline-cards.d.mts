// D2: Inline card syntax (Q:/A:, ::, :::) parsed directly from plain Markdown.
// Pure, deterministic, skips frontmatter, fenced code blocks and display math.

export interface InlineCard {
  front: string;
  back: string;
  kind: "single" | "reverse" | "qa";
  anchor: {
    block: string;
    headings: string[];
    line: number;
    quote: string;
  };
}

export function parseInlineCards(markdown: string): InlineCard[];
