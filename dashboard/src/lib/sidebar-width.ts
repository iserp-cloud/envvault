/** The sidebar's width in px: its limits and how it is remembered. Applies from the `md` breakpoint up. */
export const SIDEBAR_WIDTH = {
  default: 256,
  min: 200,
  max: 480,
  keyboardStep: 16,
  key: "envvault.sidebarWidth",
} as const;

/** Keep `px` between the minimum and the smaller of the maximum and half the viewport (the minimum always wins). */
export function clampWidth(px: number, viewport: number): number {
  if (!Number.isFinite(px)) return SIDEBAR_WIDTH.default;
  const upper = Math.max(SIDEBAR_WIDTH.min, Math.min(SIDEBAR_WIDTH.max, Math.floor(viewport / 2)));
  return Math.min(Math.max(px, SIDEBAR_WIDTH.min), upper);
}

/** The remembered width, or the default when nothing usable is stored (or storage is blocked). */
export function readWidth(storage: Pick<Storage, "getItem"> | null, viewport: number): number {
  try {
    const stored = storage?.getItem(SIDEBAR_WIDTH.key);
    if (stored == null) return SIDEBAR_WIDTH.default;
    const px = Number.parseInt(stored, 10);
    return Number.isFinite(px) ? clampWidth(px, viewport) : SIDEBAR_WIDTH.default;
  } catch {
    return SIDEBAR_WIDTH.default;
  }
}

export function writeWidth(storage: Pick<Storage, "setItem"> | null, px: number): void {
  try {
    storage?.setItem(SIDEBAR_WIDTH.key, String(Math.round(px)));
  } catch {
    // storage blocked or full: the width just isn't remembered
  }
}
