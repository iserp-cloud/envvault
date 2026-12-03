/**
 * A small semver range matcher, enough for a config's `requires = ">=0.4.0"`: comparators (`>= > <= < =`), caret
 * and tilde ranges, partial versions and x-ranges (`1`, `1.2`, `1.x`, `*`), several comparators joined by spaces
 * (and), and alternatives joined by `||` (or). Hyphen ranges are not supported and are reported as invalid.
 *
 * Written here so the CLI does not carry a dependency for one comparison. Pre-releases follow the usual rule: a
 * pre-release version only satisfies a range that names a pre-release of the same major.minor.patch.
 */

type Version = { major: number; minor: number; patch: number; pre: string[] };
type Op = ">=" | ">" | "<=" | "<" | "=";
type Comparator = { op: Op; version: Version };

const NUM = "0|[1-9]\\d*";
const VERSION_RE = new RegExp(`^v?(${NUM})\\.(${NUM})\\.(${NUM})(?:-([0-9A-Za-z.-]+))?(?:\\+[0-9A-Za-z.-]+)?$`);
const PARTIAL_RE = new RegExp(
  `^v?(${NUM}|[xX*])(?:\\.(${NUM}|[xX*]))?(?:\\.(${NUM}|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\\+[0-9A-Za-z.-]+)?$`,
);

/** Parse a full `1.2.3` (optionally `v`-prefixed, with a pre-release); null when it is not one. */
export function parseVersion(text: string): Version | null {
  const m = VERSION_RE.exec(text.trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split(".") : [] };
}

function compareIdentifiers(a: string, b: string): number {
  const an = /^\d+$/.test(a);
  const bn = /^\d+$/.test(b);
  if (an && bn) return Math.sign(Number(a) - Number(b));
  if (an) return -1; // numeric identifiers sort before alphanumeric ones
  if (bn) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function compare(a: Version, b: Version): number {
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  if (!a.pre.length && !b.pre.length) return 0;
  if (!a.pre.length) return 1; // a release is newer than its own pre-releases
  if (!b.pre.length) return -1;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const c = compareIdentifiers(x, y);
    if (c) return c;
  }
  return 0;
}

const v = (major: number, minor = 0, patch = 0, pre: string[] = []): Version => ({ major, minor, patch, pre });

/** A possibly partial version: `undefined` parts are wildcards. */
type Partial3 = { major?: number; minor?: number; patch?: number; pre: string[] };

function parsePartial(text: string): Partial3 | null {
  const m = PARTIAL_RE.exec(text);
  if (!m) return null;
  const part = (s: string | undefined): number | undefined =>
    s === undefined || /^[xX*]$/.test(s) ? undefined : Number(s);
  const major = part(m[1]);
  const minor = part(m[2]);
  const patch = part(m[3]);
  // 1.x.3 is not a thing: once a part is a wildcard, so are the ones after it.
  if (minor === undefined && patch !== undefined) return null;
  if (major === undefined && minor !== undefined) return null;
  return { major, minor, patch, pre: m[4] ? m[4].split(".") : [] };
}

const lower = (p: Partial3): Version => v(p.major ?? 0, p.minor ?? 0, p.patch ?? 0, p.pre);

/** The exclusive upper bound of everything a partial version covers: `1.2` → `1.3.0`, `1` → `2.0.0`. */
function upper(p: Partial3): Version | null {
  if (p.major === undefined) return null;
  if (p.minor === undefined) return v(p.major + 1);
  if (p.patch === undefined) return v(p.major, p.minor + 1);
  return null;
}

function range(lo: Version, hi: Version | null): Comparator[] {
  return hi ? [{ op: ">=", version: lo }, { op: "<", version: hi }] : [{ op: ">=", version: lo }];
}

function caret(p: Partial3): Comparator[] {
  const lo = lower(p);
  if (p.major === undefined) return [{ op: ">=", version: v(0) }];
  if (p.major > 0 || p.minor === undefined) return range(lo, v(p.major + 1));
  if (p.minor > 0 || p.patch === undefined) return range(lo, v(0, p.minor + 1));
  return range(lo, v(0, 0, p.patch + 1));
}

function tilde(p: Partial3): Comparator[] {
  if (p.major === undefined) return [{ op: ">=", version: v(0) }];
  const lo = lower(p);
  return range(lo, p.minor === undefined ? v(p.major + 1) : v(p.major, p.minor + 1));
}

function parseComparator(token: string): Comparator[] | null {
  const m = /^(>=|<=|>|<|=|\^|~)?(.*)$/.exec(token)!;
  const op = m[1] ?? "";
  const p = parsePartial(m[2]!);
  if (!p) return null;
  const hi = upper(p);
  const wildcard = p.major === undefined;
  switch (op) {
    case "^":
      return caret(p);
    case "~":
      return tilde(p);
    case ">=":
      return [{ op: ">=", version: lower(p) }];
    case ">":
      return hi ? [{ op: ">=", version: hi }] : wildcard ? [{ op: "<", version: v(0) }] : [{ op: ">", version: lower(p) }];
    case "<":
      return wildcard ? [{ op: "<", version: v(0) }] : [{ op: "<", version: lower(p) }];
    case "<=":
      return hi ? [{ op: "<", version: hi }] : wildcard ? [{ op: ">=", version: v(0) }] : [{ op: "<=", version: lower(p) }];
    default:
      // "1.2.3" and "=1.2.3" are exact; "1", "1.2", "1.x" and "*" cover a span.
      if (wildcard) return [{ op: ">=", version: v(0) }];
      return hi ? range(lower(p), hi) : [{ op: "=", version: lower(p) }];
  }
}

/** One `||`-free set: comparators joined by spaces, where an operator may be separated from its version. */
function parseSet(text: string): Comparator[] | null {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [{ op: ">=", version: v(0) }];
  const merged: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (/^(>=|<=|>|<|=|\^|~)$/.test(t) && tokens[i + 1] !== undefined) merged.push(t + tokens[++i]!);
    else merged.push(t);
  }
  const out: Comparator[] = [];
  for (const t of merged) {
    if (t === "-") return null; // hyphen ranges
    const c = parseComparator(t);
    if (!c) return null;
    out.push(...c);
  }
  return out;
}

function parseRange(text: string): Comparator[][] | null {
  const sets: Comparator[][] = [];
  for (const part of text.split("||")) {
    const set = parseSet(part);
    if (!set) return null;
    sets.push(set);
  }
  return sets;
}

/** Whether `text` is a range this matcher understands. */
export function validRange(text: string): boolean {
  return parseRange(text) !== null;
}

const satisfiesOp = (version: Version, { op, version: bound }: Comparator): boolean => {
  const c = compare(version, bound);
  return op === ">=" ? c >= 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : op === "<" ? c < 0 : c === 0;
};

/** Whether `version` (a full `1.2.3`) is inside `rangeText`. An unparseable version or range never satisfies. */
export function satisfies(version: string, rangeText: string): boolean {
  const ver = parseVersion(version);
  const sets = parseRange(rangeText);
  if (!ver || !sets) return false;
  return sets.some((set) => {
    if (!set.every((c) => satisfiesOp(ver, c))) return false;
    if (!ver.pre.length) return true;
    // A pre-release only counts when the range itself names a pre-release of the same major.minor.patch.
    return set.some(
      (c) =>
        c.version.pre.length > 0 &&
        c.version.major === ver.major &&
        c.version.minor === ver.minor &&
        c.version.patch === ver.patch,
    );
  });
}
