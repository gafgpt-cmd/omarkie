import { BOLT } from "./rails";

// ⚡ as a path, the rails' boltIcon in React: an emoji glyph costs a font fallback (40-150 ms) where it first paints.
export function Bolt() {
  return <svg viewBox="0 0 16 16" aria-hidden="true"><path d={BOLT} /></svg>;
}
