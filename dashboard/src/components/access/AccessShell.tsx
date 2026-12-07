import { CircleCheck } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { Skipped } from "@/lib/group-access";
import type { Failure } from "./applyOps";

/** The notices every access page shows: load errors, progress, what was applied and what failed. */
export function Notices({ errors, progress, notice, failures, skipped = [], waiting = 0, onRetry }: { errors: (string | null)[]; progress: { done: number; total: number } | null; notice: string | null; failures: Failure[]; skipped?: Skipped[]; waiting?: number; onRetry?: () => void }) {
  return (
    <>
      {errors.filter(Boolean).map((e) => <Alert key={e} variant="destructive"><AlertDescription>{e}</AlertDescription></Alert>)}
      {progress && progress.total > 0 && <Alert><AlertDescription>Applying access… {progress.done} of {progress.total}</AlertDescription></Alert>}
      {notice && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><CircleCheck className="size-4 text-primary" /> {notice}</p>}
      {failures.length > 0 && (
        <Alert variant="destructive"><AlertDescription>
          <ul className="list-disc pl-4">{failures.map((f) => <li key={f.where}><b>{f.where}</b>: {f.message}</li>)}</ul>
        </AlertDescription></Alert>
      )}
      {skipped.length > 0 && (
        <Alert variant="destructive"><AlertDescription>
          <p>These did not happen because you don't have permission. Ask someone who manages the environment to do them from its access panel.</p>
          <ul className="mt-1 list-disc pl-4">{skipped.map((s) => <li key={`${s.person} ${s.project}/${s.name}`}>{s.what}: <b>{s.person}</b> on {s.project}/{s.name}</li>)}</ul>
        </AlertDescription></Alert>
      )}
      {waiting > 0 && !progress && (
        <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">
          <span>{waiting} access change{waiting === 1 ? "" : "s"} needed to match the groups.</span>
          {onRetry && <Button size="sm" variant="outline" onClick={onRetry}>Review and apply</Button>}
        </AlertDescription></Alert>
      )}
    </>
  );
}
