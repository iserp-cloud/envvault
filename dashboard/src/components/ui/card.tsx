import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * The one raised area of the dashboard. Cards, tables, lists and panels are all this, so none of them can end up
 * the colour of the page behind it, or with a corner of its own.
 */
function Surface({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="surface" className={cn("rounded-xl border bg-card text-card-foreground shadow-xs", className)} {...props} />;
}

/** A surface with a header and padded content. */
function Card({ className, ...props }: React.ComponentProps<"div">) {
  return <Surface data-slot="card" className={cn("flex flex-col gap-4 py-5", className)} {...props} />;
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn("flex flex-col gap-1.5 px-5", className)}
      {...props}
    />
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn("text-base font-semibold leading-none tracking-tight", className)}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-content" className={cn("px-5", className)} {...props} />;
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn("flex items-center px-5", className)}
      {...props}
    />
  );
}

export { Surface, Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent };
