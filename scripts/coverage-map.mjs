// Puts V8 reports of a bundled chunk onto each source's own text, at the offsets Node reports when it runs that source.
// c8 maps a chunk range by looking up its two ends separately, so a range whose ends land in two sources is dropped, and
// a function's ends land a few columns off the source's own function (the printer reprints `export`, parentheses and
// literals). Those entries stay uncovered beside the source's real ones and code that never ran reads as covered.
import { createRequire } from "node:module";

const ts = createRequire(import.meta.url)("typescript");
const K = ts.SyntaxKind;

const lineStarts = text => { const starts = [0]; for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) starts.push(at + 1); return starts; };
const digits = Object.fromEntries([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].map((c, i) => [c, i]));
function decode(mappings) {
  const rows = [], state = [0, 0, 0, 0];
  for (const line of mappings.split(";")) {
    const row = [];
    state[0] = 0;
    for (const segment of line.split(",")) {
      if (!segment) continue;
      const fields = [];
      for (let i = 0, value = 0, shift = 0; i < segment.length; i++) {
        const digit = digits[segment[i]];
        if (digit === undefined) throw new Error(`Invalid source map mappings near ${JSON.stringify(segment)}`);
        value += (digit & 31) * 2 ** shift;
        if (digit & 32) shift += 5;
        else { fields.push(value % 2 ? -(value - 1) / 2 : value / 2); value = 0; shift = 0; }
      }
      state[0] += fields[0];
      if (fields.length < 4) { row.push([state[0]]); continue; }
      for (let k = 1; k < 4; k++) state[k] += fields[k];
      row.push([state[0], state[1], state[2], state[3]]);
    }
    rows.push(row);
  }
  return rows;
}

// Node and V8 start a function at its first token left after type erasure and end it after its last such token.
const erased = new Set([K.ExportKeyword, K.DefaultKeyword, K.PublicKeyword, K.PrivateKeyword, K.ProtectedKeyword, K.ReadonlyKeyword, K.OverrideKeyword, K.AbstractKeyword, K.DeclareKeyword, K.Decorator]);
const typeOnly = node => ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node) || ts.isModuleDeclaration(node) || (ts.isEnumDeclaration(node) && node.modifiers?.some(m => m.kind === K.ConstKeyword)) || ts.isFunctionDeclaration(node) && !node.body || node.modifiers?.some(m => m.kind === K.DeclareKeyword);
const runtime = new Set([K.ExpressionStatement, K.VariableStatement, K.FunctionDeclaration, K.ClassDeclaration, K.IfStatement, K.ReturnStatement, K.ForStatement, K.ForInStatement, K.ForOfStatement, K.WhileStatement, K.DoStatement, K.SwitchStatement, K.ThrowStatement, K.TryStatement, K.BreakStatement, K.ContinueStatement, K.LabeledStatement, K.EnumDeclaration, K.ExportAssignment]);
export function parse(file, text) {
  const kind = /\.tsx$/.test(file) ? ts.ScriptKind.TSX : /\.ts$/.test(file) ? ts.ScriptKind.TS : /\.jsx$/.test(file) ? ts.ScriptKind.JSX : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind), functions = [], statements = [], branches = [];
  const logical = new Set([K.AmpersandAmpersandToken, K.BarBarToken, K.QuestionQuestionToken, K.AmpersandAmpersandEqualsToken, K.BarBarEqualsToken, K.QuestionQuestionEqualsToken]);
  const first = node => { let start = node.getStart(sf); for (const m of node.modifiers ?? []) { if (!erased.has(m.kind) || m.getStart(sf) !== start) break; start = ts.skipTrivia(text, m.end); } return start; };
  const last = node => { let at = node; while (ts.isAsExpression(at) || ts.isNonNullExpression(at) || ts.isSatisfiesExpression(at) || ts.isTypeAssertionExpression(at)) at = at.expression; return at.end; };
  const visit = node => {
    if (ts.isFunctionLike(node) && node.body !== undefined) functions.push({ start: first(node), end: ts.isArrowFunction(node) && !ts.isBlock(node.body) ? last(node.body) : node.end, body: node.body.getStart(sf), source: true });
    if (ts.isClassLike(node)) {
      if (!node.members.some(m => ts.isConstructorDeclaration(m) && m.body)) functions.push({ start: first(node), end: node.end });
      const fields = node.members.filter(m => ts.isPropertyDeclaration(m) && !m.modifiers?.some(x => x.kind === K.StaticKeyword || x.kind === K.DeclareKeyword || x.kind === K.AbstractKeyword));
      if (fields.length) { const tail = fields.at(-1); functions.push({ start: first(fields[0]), end: tail.initializer ? last(tail.initializer) : tail.name.end }); }
    }
    // Each arm is read at its first token, where V8 starts the block range it counts for that arm.
    if (ts.isIfStatement(node)) branches.push([node.thenStatement, node.elseStatement].filter(Boolean).map(arm => arm.getStart(sf)));
    if (ts.isConditionalExpression(node)) branches.push([node.whenTrue.getStart(sf), node.whenFalse.getStart(sf)]);
    if (ts.isBinaryExpression(node) && logical.has(node.operatorToken.kind)) branches.push([node.left.getStart(sf), node.right.getStart(sf)]);
    if (ts.isSwitchStatement(node)) branches.push(node.caseBlock.clauses.map(clause => (clause.statements[0] ?? clause).getStart(sf)));
    if (runtime.has(node.kind) && !typeOnly(node)) {
      const list = ts.isVariableStatement(node) ? node.declarationList.declarations : [];
      if (list.length > 1) for (const declaration of list) statements.push({ start: declaration.getStart(sf), end: declaration.end, node: declaration });
      else statements.push({ start: node.getStart(sf), end: node.end, node });
    }
    if (!typeOnly(node)) ts.forEachChild(node, visit);
  };
  visit(sf);
  functions.sort((a, b) => a.start - b.start || b.end - a.end);
  return { text, lines: lineStarts(text), functions, statements, branches: branches.filter(arms => arms.length), sf };
}

const below = (list, value) => { let low = 0, high = list.length; while (low < high) { const middle = (low + high) >> 1; if (list[middle] < value) low = middle + 1; else high = middle; } return low; };
// Sorted offsets the maps anchor in one source: text with none ran nowhere, because the bundler dropped it.
export function absent(source, anchors) {
  const touched = (from, to) => { const k = below(anchors, from); return k < anchors.length && anchors[k] < to; };
  const spans = [], inside = [];
  for (const statement of source.statements) {
    if (inside.some(([from, to]) => statement.start >= from && statement.end <= to)) continue;
    if (touched(statement.start, statement.end)) continue;
    inside.push([statement.start, statement.end]);
    if (spans.length && !touched(spans.at(-1)[1], statement.start) && statement.start >= spans.at(-1)[1]) spans.at(-1)[1] = statement.end;
    else spans.push([statement.start, statement.end]);
  }
  return spans.sort((a, b) => a[0] - b[0]);
}

// A boundary maps exactly when a segment starts on it, when the text since the last segment was copied unchanged, or
// when only text the printer copies or adds (whitespace, punctuation, operators, keywords) lies between it and the next
// segment and the source has that same text before the next segment's anchor.
function chunk(text, mappings, sources) {
  const lines = lineStarts(text), flat = [];
  decode(mappings).forEach((row, line) => row.forEach(segment => {
    const source = segment.length === 4 ? sources[segment[1]] : undefined;
    flat.push({ from: lines[line] + segment[0], index: segment.length === 4 ? segment[1] : undefined, source, anchor: source ? source.lines[segment[2]] + segment[3] : -1 });
  }));
  flat.sort((a, b) => a.from - b.from);
  const at = probe => { let low = 0, high = flat.length; while (low < high) { const middle = (low + high) >> 1; if (flat[middle].from <= probe) low = middle + 1; else high = middle; } return low - 1; };
  // undefined: no source text there (bundler code); null: a source c8 does not report.
  const kept = segment => segment === undefined || segment.index === undefined ? undefined : segment.source ? segment : null;
  const token = (code, from) => from + (/^(?:[\w$]+|\S)/.exec(code.slice(from, from + 256))?.[0].length ?? 0);
  const back = (code, offset, gap) => {
    let at = offset;
    for (let i = gap.length - 1; i >= 0; i--) {
      if (/\s/.test(gap[i])) { while (at > 0 && /\s/.test(code[at - 1])) at--; continue; }
      while (at > 0 && /\s/.test(code[at - 1]) && code[at - 1] !== gap[i]) at--;
      if (code[at - 1] === gap[i]) at--;
      else if (!"();".includes(gap[i])) return undefined;
    }
    return at;
  };
  const start = offset => {
    const k = at(offset), found = kept(flat[k]);
    if (found) {
      const { source, from, anchor } = found;
      if (from === offset) {
        // Type erasure removes modifiers (`export`, `private`) the map still anchors a function on.
        let moved = anchor;
        for (let word; (word = /^(export|default|public|private|protected|readonly|override|abstract|declare)\s+/.exec(source.text.slice(moved, moved + 64))) && !text.startsWith(word[1], offset);) moved += word[0].length;
        return { index: found.index, offset: moved };
      }
      if (text.slice(from, offset) === source.text.slice(anchor, anchor + offset - from)) return { index: found.index, offset: anchor + offset - from };
    }
    const next = kept(flat[k + 1]);
    if (!next) return found === null || next === null ? null : undefined;
    const moved = back(next.source.text, next.anchor, text.slice(offset, next.from));
    return moved === undefined ? undefined : { index: next.index, offset: moved };
  };
  const end = offset => {
    const k = at(offset - 1), found = kept(flat[k]);
    if (found) {
      const { source, from, anchor } = found;
      if (text.slice(from, offset) === source.text.slice(anchor, anchor + offset - from)) return { index: found.index, offset: anchor + offset - from };
    }
    const next = kept(flat[k + 1]);
    if (next && (!found || found.index === next.index)) {
      const moved = back(next.source.text, next.anchor, text.slice(offset, next.from));
      if (moved !== undefined) return { index: next.index, offset: moved };
    }
    // A token the printer renamed (`finite$1`) still ends where the source's token ends.
    if (found && token(text, found.from) === offset) return { index: found.index, offset: token(found.source.text, found.anchor) };
    return found === null ? null : undefined;
  };
  // First and last source text a generated stretch holds, for a function whose own ends the printer rewrote.
  const inner = (from, to) => {
    let k = at(from);
    if (!flat[k] || flat[k].from < from) k++;
    let head, tail;
    for (; k < flat.length && flat[k].from < to; k++) {
      const found = kept(flat[k]);
      if (!found) continue;
      head ??= found;
      if (found.index === head.index) tail = found;
    }
    return head && { index: head.index, from: head.anchor, to: tail.anchor };
  };
  const before = (offset, index) => { for (let k = at(offset - 1); k >= 0; k--) if (flat[k].index === index && flat[k].source) return flat[k].anchor; return undefined; };
  const after = (offset, index) => { for (let k = Math.max(0, at(offset - 1) + 1); k < flat.length; k++) if (flat[k].from >= offset && flat[k].index === index && flat[k].source) return flat[k].anchor; return Infinity; };
  const anchors = sources.map(() => []);
  for (const segment of flat) if (segment.source) anchors[segment.index].push(segment.anchor);
  anchors.forEach(list => list.sort((a, b) => a - b));
  return { start, end, inner, before, after, anchors };
}

// V8 bounds a stretch by expressions: it runs from the end of the expression before it to the end of its last one. When
// the printer rewrote a stretch's edge (JSX into calls, `undefined` into `void 0`), the edge is read off the source's
// syntax tree instead, from the source text the stretch holds.
const holding = (sf, offset) => { let node = sf, next; while ((next = ts.forEachChild(node, child => child.getStart(sf) <= offset && offset < child.end ? child : undefined))) node = next; return node; };
function widenEnd(source, from, last, next = Infinity) {
  const { sf } = source;
  let node = holding(sf, last);
  if (node === sf || node.getStart(sf) < from) return undefined;
  while (node.parent && node.parent !== sf && node.parent.getStart(sf) >= from && node.parent.end <= next) node = node.parent;
  // A stretch that runs past a block's last statement ends at the block's closing brace.
  return ts.isStatement(node) && ts.isBlock(node.parent) && node.parent.statements.at(-1) === node ? node.parent.end - 1 : node.end;
}
function widenStart(source, previous, first, to) {
  const { sf } = source;
  let node = holding(sf, first);
  if (node === sf || node.end > to || node.getStart(sf) <= previous) return undefined;
  while (node.parent && node.parent !== sf && node.parent.getStart(sf) > previous && node.parent.end <= to) node = node.parent;
  let sibling;
  ts.forEachChild(node.parent, child => { if (child === node) return true; sibling = child; return undefined; });
  // After a statement it starts where that statement ends, after an operator at the operator, else at its own text.
  if (sibling && ts.isStatement(sibling) && ts.isStatement(node) && sibling.end > previous) return sibling.end;
  return sibling && sibling.kind <= K.LastToken && sibling.getStart(sf) > previous ? sibling.getStart(sf) : node.getStart(sf);
}

// The source function a generated function is: the one starting where it starts, else ending where it ends, else the
// innermost one holding all of its source text.
function snap(functions, index, s, e, held) {
  if (s?.index === index) { const hits = functions.filter(fn => fn.start === s.offset); if (hits.length) return hits.find(fn => fn.end === e?.offset) ?? hits[0]; }
  const around = held && functions.filter(fn => fn.start <= held.from && fn.end > held.to);
  if (e?.index === index) { const hits = functions.filter(fn => fn.end === e.offset && (!held || fn.start <= held.from)); if (hits.length) return hits.at(-1); }
  return around?.at(-1);
}

// sources: per map source, { url, ...parse() } for a source c8 reports, else null. Gives each such source its functions as
// { functionName, startOffset, endOffset, zero }, zero being the stretches that never ran.
export function split(entry, text, mappings, sources) {
  const { start, end, inner, before, after, anchors } = chunk(text, mappings, sources), out = new Map(), counts = { functions: 0, dropped: 0, stretches: 0, lost: 0 };
  const put = (index, fn) => { if (!out.has(index)) out.set(index, []); out.get(index).push(fn); };
  // Each block range moves onto the source by itself; which stretches ran is then read off the moved ranges, so a range
  // that cannot move takes no nested range along with it.
  const moved = (ranges, index, from, to) => {
    const placed = [];
    for (const range of ranges) {
      if (range.count === 0) counts.stretches++;
      let a = start(range.startOffset), b = end(range.endOffset);
      const held = inner(range.startOffset, range.endOffset);
      if (held?.index === index) {
        if (a === undefined && b?.index === index) { const previous = before(range.startOffset, index), offset = previous === undefined ? undefined : widenStart(sources[index], previous, held.from, b.offset); if (offset !== undefined) a = { index, offset }; }
        if (b === undefined && a?.index === index) { const offset = widenEnd(sources[index], a.offset, held.to, after(range.endOffset, index)); if (offset !== undefined) b = { index, offset }; }
      }
      if (a?.index !== index && b?.index !== index && held?.index !== index) continue;
      if (a?.index !== index || b?.index !== index || a.offset >= b.offset) { if (range.count === 0) counts.lost++; continue; }
      const low = Math.max(from, a.offset), high = Math.min(to, b.offset);
      if (low < high) placed.push({ startOffset: low, endOffset: high, count: range.count });
    }
    placed.sort((x, y) => x.startOffset - y.startOffset || y.endOffset - x.endOffset);
    return unrunOf([{ startOffset: from, endOffset: to, count: 1 }, ...placed]).map(range => [range.startOffset, range.endOffset]);
  };
  for (const fn of entry.functions) {
    const [outer, ...ranges] = fn.ranges;
    if (outer.startOffset === 0 && outer.endOffset === text.length) {
      const ran = outer.count > 0;
      for (const [index] of anchors.entries()) if (sources[index] && anchors[index].length) put(index, { functionName: "", startOffset: 0, endOffset: sources[index].text.length, zero: ran ? moved(ranges, index, 0, sources[index].text.length) : [[0, sources[index].text.length]] });
      continue;
    }
    const s = start(outer.startOffset), e = end(outer.endOffset), held = inner(outer.startOffset, outer.endOffset);
    const index = s?.index ?? e?.index ?? held?.index;
    if (index === undefined || !sources[index]) continue;
    counts.functions++;
    const found = snap(sources[index].functions, index, s, e, held?.index === index ? held : undefined);
    if (!found) { counts.dropped++; continue; }
    put(index, { functionName: fn.functionName, startOffset: found.start, endOffset: found.end, zero: outer.count > 0 ? moved(ranges, index, found.start, found.end) : [[found.start, found.end]] });
  }
  return { entries: [...out].map(([index, functions]) => ({ index, url: sources[index].url, functions })), anchors, counts };
}

// Stretches of a V8 function's ranges that ran zero times, as ranges, nested ranges overriding their parents.
function unrunOf(ranges) {
  const zero = [], open = [];
  let at = ranges[0].startOffset;
  const flush = to => {
    if (to <= at) return;
    if (open.at(-1).count === 0) { if (zero.at(-1)?.endOffset === at) zero.at(-1).endOffset = to; else zero.push({ startOffset: at, endOffset: to, count: 0 }); }
    at = to;
  };
  for (const range of ranges) {
    while (open.length && open.at(-1).endOffset <= range.startOffset) { flush(open.at(-1).endOffset); open.pop(); }
    if (open.length) flush(range.startOffset);
    open.push(range);
  }
  while (open.length) { flush(open.at(-1).endOffset); open.pop(); }
  return zero;
}
