import { useEffect, useMemo, useRef } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { detectAndParseImport, type ImportFormat } from "../../env-import";
import { Surface } from "@/components/ui/card";

type Props = {
  text: string;
  onText: (text: string) => void;
  hint: string | null;
  onMerge: () => void;
  onReplace: () => void;
};

/** Paste a .env file or JSON, see what it was detected as, and merge it in or replace everything. */
export function ImportPanel({ text, onText, hint, onMerge, onReplace }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // Opening the panel while the key list is scrolled down brings it into view and puts the cursor in the box.
  useEffect(() => {
    panel.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    box.current?.focus({ preventScroll: true });
  }, []);
  const preview = useMemo(() => {
    if (!text.trim()) return null;
    try {
      const result = detectAndParseImport(text);
      return {
        format: result.format as ImportFormat,
        count: Object.keys(result.env).length,
        groups: result.hasGroups ? new Set(Object.values(result.groups)).size : 0,
        error: null as string | null,
      };
    } catch (err) {
      return { format: null as ImportFormat | null, count: 0, groups: 0, error: err instanceof Error ? err.message : "Invalid input" };
    }
  }, [text]);

  return (
    <Surface ref={panel} className="mb-4 space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium" title="Groups: `# @group name` lines in .env, or a nested object per group in JSON">
          Paste .env or JSON
        </p>
        {preview?.format && !preview.error ? (
          <Badge variant="success">
            Detected {preview.format === "json" ? "JSON" : ".env"} · {preview.count} keys
            {preview.groups > 0 ? ` · ${preview.groups} group${preview.groups === 1 ? "" : "s"}` : ""}
          </Badge>
        ) : preview?.error ? (
          <Badge variant="destructive">{preview.error}</Badge>
        ) : (
          <span className="text-xs text-muted-foreground">Auto-detects format as you paste</span>
        )}
      </div>
      <Textarea ref={box} value={text} onChange={(e) => onText(e.target.value)} spellCheck={false} className="font-mono text-xs" rows={8} />
      {hint && (
        <Alert variant="destructive">
          <AlertDescription>{hint}</AlertDescription>
        </Alert>
      )}
      <div className="flex gap-2">
        <Button size="sm" disabled={!text.trim()} onClick={onMerge}>
          Merge import
        </Button>
        <Button size="sm" variant="outline" disabled={!text.trim()} onClick={onReplace}>
          Replace all
        </Button>
      </div>
    </Surface>
  );
}
