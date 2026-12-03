import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/** Whether an `include` entry uses wildcards (`*`, `?`, `**`), so it can match any number of directories. */
export const hasGlob = (pattern: string): boolean => /[*?]/.test(pattern);

const SKIPPED = new Set(["node_modules"]);

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const segmentRegExp = (segment: string): RegExp =>
  new RegExp(
    "^" +
      segment
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*+/g, "[^/]*")
        .replace(/\?/g, "[^/]") +
      "$",
  );

function subdirectories(dir: string, segment: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  // Wildcards do not match hidden directories or node_modules, unless the segment itself starts with a dot.
  const hidden = segment.startsWith(".");
  return entries
    .filter((e) => e.isDirectory() && !SKIPPED.has(e.name) && (hidden || !e.name.startsWith(".")))
    .map((e) => e.name)
    .sort();
}

/**
 * The directories under `base` that match `pattern` (a `/`-separated path where `*` matches within one name and
 * `**` matches any number of nested directories, including none). Symbolic links are not followed. Results are
 * absolute and sorted, so the same tree always gives the same list.
 */
export function globDirectories(base: string, pattern: string): string[] {
  const segments = pattern.split("/").filter((s) => s && s !== ".");
  const found = new Set<string>();

  const walk = (dir: string, index: number): void => {
    if (index === segments.length) {
      if (isDirectory(dir)) found.add(dir);
      return;
    }
    const segment = segments[index]!;
    if (segment === "**") {
      walk(dir, index + 1); // zero directories
      for (const name of subdirectories(dir, "")) walk(join(dir, name), index); // one more, then again
      return;
    }
    if (!hasGlob(segment)) {
      walk(join(dir, segment), index + 1);
      return;
    }
    const matches = segmentRegExp(segment);
    for (const name of subdirectories(dir, segment)) if (matches.test(name)) walk(join(dir, name), index + 1);
  };

  walk(resolve(base), 0);
  return [...found].sort();
}
