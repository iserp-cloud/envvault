import { Badge } from "@/components/ui/badge";
import { summarizeChanges, type ChangeCounts } from "@/lib/key-status";

/** The header badge for unsaved work: what changed, or just "Unsaved changes" when only groups or ordering did. */
export function ChangeSummary({ counts, dirty }: { counts: ChangeCounts; dirty: boolean }) {
  if (!dirty) return null;
  const summary = summarizeChanges(counts);
  return <Badge variant="destructive">{summary ? `Unsaved · ${summary}` : "Unsaved changes"}</Badge>;
}
