import { useState, type FormEvent } from "react";
import { UserPlus } from "lucide-react";
import { inviteToTenant, type Session } from "@/api";
import { validateHandle } from "@envvault/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/** The "Invite member" button and its dialog. `onInvited` reloads the list. */
export function InviteMemberDialog({ session, onInvited, onAuthFailure }: { session: Session; onInvited: (username: string) => Promise<void>; onAuthFailure: (e: unknown) => boolean | void }) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function invite(e: FormEvent) {
    e.preventDefault();
    const name = username.trim();
    const invalid = validateHandle(name);
    setError(invalid);
    if (invalid) return;
    setBusy(true);
    try {
      await inviteToTenant(session, session.activeTenantId, name);
      await onInvited(name);
      setUsername("");
      setOpen(false);
    } catch (err) {
      if (!onAuthFailure(err)) setError(err instanceof Error ? err.message : "Invite failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button onClick={() => { setError(null); setOpen(true); }}><UserPlus className="size-4" /> Invite member</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form noValidate onSubmit={(e) => void invite(e)} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Invite member</DialogTitle>
              <DialogDescription>Exact username only. The person must already have an account.</DialogDescription>
            </DialogHeader>
            <Input autoFocus value={username} onChange={(e) => { setUsername(e.target.value); setError(null); }} placeholder="alice" aria-label="Username" aria-invalid={Boolean(error)} autoComplete="off" spellCheck={false} />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || !username.trim()}>Invite</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
