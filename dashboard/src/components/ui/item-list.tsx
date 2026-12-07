import * as React from "react";
import { cn } from "@/lib/utils";
import { Surface } from "./card";

const ROWS = "divide-y text-sm";

/** A divided list inside a card. */
export function ItemList({ className, ...props }: React.ComponentProps<"ul">) {
  return <ul className={cn(ROWS, "overflow-hidden rounded-lg border", className)} {...props} />;
}

/** A divided list standing on the page by itself. */
export function ListSurface({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <Surface className="overflow-hidden">
      <ul className={cn(ROWS, className)} {...props} />
    </Surface>
  );
}
