import type { KeyboardEvent, PointerEvent } from "react";
import { SIDEBAR_WIDTH } from "@/lib/sidebar-width";
import { cn } from "@/lib/utils";

type Props = {
  width: number;
  max: number;
  dragging: boolean;
  onPointerDown: (e: PointerEvent) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onDoubleClick: () => void;
};

/** The draggable right edge of the sidebar (desktop only). Arrow keys resize it; double-click resets it. */
export function SidebarResizeHandle({ width, max, dragging, onPointerDown, onKeyDown, onDoubleClick }: Props) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      aria-valuemin={SIDEBAR_WIDTH.min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={onDoubleClick}
      className={cn(
        "absolute inset-y-0 right-0 z-10 hidden w-1.5 translate-x-1/2 cursor-col-resize touch-none transition-colors md:block",
        "hover:bg-primary/30 focus-visible:bg-primary/40 focus-visible:outline-none",
        dragging && "bg-primary/50",
      )}
    />
  );
}
