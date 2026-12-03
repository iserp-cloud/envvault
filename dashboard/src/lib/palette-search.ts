export type PaletteItem = {
  id: string;
  kind: "page" | "project" | "env";
  /** What is shown and searched, e.g. "module-accounting / dev". */
  label: string;
  project?: string;
  env?: string;
  page?: string;
};

/**
 * Filter and rank palette items. Every space-separated word must appear in the label (case-insensitive,
 * literal); labels that start with the query rank first, then earlier matches, then the given order.
 */
export function searchPalette(items: readonly PaletteItem[], query: string, limit = 50): PaletteItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, limit);
  const words = q.split(/\s+/);
  const scored: Array<{ item: PaletteItem; score: number; order: number }> = [];
  items.forEach((item, order) => {
    const label = item.label.toLowerCase();
    if (!words.every((w) => label.includes(w))) return;
    const score = label.startsWith(q) ? 0 : 1 + label.indexOf(words[0]!);
    scored.push({ item, score, order });
  });
  scored.sort((a, b) => a.score - b.score || a.order - b.order);
  return scored.slice(0, limit).map((s) => s.item);
}
