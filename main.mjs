// Fastest Nested JSON Flattener to Dotted CSV — make.fun bounty entry.
// Reads the single JSON file in the input directory (an array of row
// objects), flattens nested plain objects into dotted column names,
// and writes the CSV table to the matching file in the output
// directory. Columns are every flattened name any row has, in
// JavaScript's default string order; cells follow the exact forms
// the brief sets (strings decoded, numbers and arrays as
// JSON.stringify writes them, null and missing empty), quoted only
// when they hold a comma, a double quote, a line feed or a CR.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
let file = '';
for (const name of readdirSync(inDir)) {
  if (name.endsWith('.in')) { file = name; break; }
}
const rows = JSON.parse(readFileSync(inDir + '/' + file, 'utf8'));

const NEEDS_QUOTE = /[",\n\r]/;
function quoted(text) {
  return NEEDS_QUOTE.test(text)
    ? '"' + (text.indexOf('"') < 0 ? text : text.replace(/"/g, '""')) + '"'
    : text;
}

// One walk over every row. Flattened paths are interned in a trie:
// each distinct key path is one node holding its full dotted name
// and, once a leaf lands on it, its column index. A dotted key and
// the same nested path are different trie nodes but resolve to the
// same column through the name map, which is only consulted the
// first time a column is seen. Cells are recorded as (index, text)
// pairs in two flat arrays; rowStart marks where each row begins,
// because the final column order is known only after every row.
const colIndex = new Map();
const colNames = [];
const pairIndex = [];
const pairText = [];
const rowStart = [0];
const root = { kids: Object.create(null), name: '', index: -1 };

function walk(obj, node) {
  for (const key in obj) {
    const value = obj[key];
    let child = node.kids[key];
    if (child === undefined) {
      child = {
        kids: Object.create(null),
        name: node === root ? key : node.name + '.' + key,
        index: -1,
      };
      node.kids[key] = child;
    }
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      walk(value, child);
      continue;
    }
    if (child.index < 0) {
      let index = colIndex.get(child.name);
      if (index === undefined) {
        index = colNames.length;
        colIndex.set(child.name, index);
        colNames.push(child.name);
      }
      child.index = index;
    }
    pairIndex.push(child.index);
    if (value === null) pairText.push('');
    else if (typeof value === 'string') pairText.push(quoted(value));
    else if (typeof value === 'number') pairText.push('' + value);
    else if (typeof value === 'boolean') pairText.push(value ? 'true' : 'false');
    else pairText.push(quoted(JSON.stringify(value)));
  }
}
for (let r = 0; r < rows.length; r++) {
  walk(rows[r], root);
  rowStart.push(pairIndex.length);
}

const sortedNames = colNames.slice().sort();
const position = new Int32Array(colNames.length);
for (let i = 0; i < sortedNames.length; i++) {
  position[colIndex.get(sortedNames[i])] = i;
}
const width = sortedNames.length;
// The 96-column split below is measured, not guessed: at or under
// it, joining a reused dense row beats sorting sparse cells; above
// it, comma runs win on wide tables where most cells are empty.
const parts = [sortedNames.map(quoted).join(',')];

if (width <= 96) {
  // Narrow table: place each row's cells in a reused array and join.
  const cells = new Array(width).fill('');
  for (let r = 0; r < rows.length; r++) {
    const a = rowStart[r], b = rowStart[r + 1];
    for (let p = a; p < b; p++) cells[position[pairIndex[p]]] = pairText[p];
    parts.push(cells.join(','));
    for (let p = a; p < b; p++) cells[position[pairIndex[p]]] = '';
  }
} else {
  // Wide sparse table: sort each row's few cells by column position
  // (encoded with the pair number into one sortable number) and emit
  // the empty stretches as cached comma runs instead of joining a
  // mostly-empty array of the full width for every row.
  const commas = [''];
  for (let i = 1; i <= width; i++) commas.push(commas[i - 1] + ',');
  const keys = [];
  for (let r = 0; r < rows.length; r++) {
    const a = rowStart[r], b = rowStart[r + 1];
    keys.length = 0;
    for (let p = a; p < b; p++) keys.push(position[pairIndex[p]] * 4294967296 + p);
    keys.sort((x, y) => x - y);
    let line = '', prev = 0, last = -1;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const pos = Math.floor(k / 4294967296);
      line += commas[pos - prev] + pairText[k - pos * 4294967296];
      prev = pos;
      last = pos;
    }
    line += commas[last < 0 ? Math.max(0, width - 1) : width - 1 - last];
    parts.push(line);
  }
}
writeFileSync(outDir + '/' + file.slice(0, -3) + '.out', parts.join('\n') + '\n');
