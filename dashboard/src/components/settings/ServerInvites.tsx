import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, Copy, Link2 } from "lucide-react";
import { adminCreateInvite, adminListInvites, adminRevokeInvite, type AdminInvite, type Session, type TenantMeta } from "@/api";
import { Page } from "@/components/layout/Page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { isUnauthorized } from "@/lib/auth-errors";
import { formatDate } from "@/lib/env-rows";
import { ListSurface } from "@/components/ui/item-list";

const EXPIRY: Array<[string, string]> = [
  ["24", "1 day"],
  ["72", "3 days"],
  ["168", "7 days"],
  ["720", "30 days"],
];

const STATE_VARIANT = {
  active: "success",
  used: "secondary",
  revoked: "destructive",
  expired: "outline",
} as const;

export function ServerInvites({ session, tenants, onAuthFailure }: { session: Session; tenants: TenantMeta[]; onAuthFailure: () => void }) {
  const [invites, setInvites] = useState<AdminInvite[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [expiry, setExpiry] = useState("72");
  const [tenantId, setTenantId] = useState("none");
  const [tenantRole, setTenantRole] = useState<"member" | "admin">("member");
  const [created, setCreated] = useState<{ link: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Workspaces this admin may invite people into.
  const inviteTargets = tenants.filter((t) => t.kind === "org" && (t.role === "owner" || t.role === "admin"));

  const fail = useCallback(
    (err: unknown, fallback: string) => {
      if (isUnauthorized(err)) return onAuthFailure();
      setError(err instanceof Error ? err.message : fallback);
    },
    [onAuthFailure],
  );

  const refresh = useCallback(async () => {
    try {
      setInvites(await adminListInvites(session));
    } catch (err) {
      fail(err, "Failed to load invites");
    }
  }, [session, fail]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(action: () => Promise<unknown>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      fail(err, fallback);
    } finally {
      setBusy(false);
    }
  }

  async function onCreateInvite(e: FormEvent) {
    e.preventDefault();
    setCreated(null);
    setCopied(false);
    await run(async () => {
      const result = await adminCreateInvite(session, {
        expiresInHours: Number(expiry),
        note: note.trim(),
        ...(tenantId !== "none" ? { tenantId, tenantRole } : {}),
      });
      setCreated({ link: result.link, expiresAt: result.expiresAt });
      setNote("");
    }, "Failed to create invite");
  }

  async function copyLink() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy — select the link and copy it manually");
    }
  }

  return (
    <Page title="Invites" description="Each link works once and expires. The person chooses their own password in their browser; you never see it.">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Card>
        <CardContent className="space-y-4">
          <form onSubmit={(e) => void onCreateInvite(e)} className="grid max-w-3xl gap-3 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="invite-note">Note (optional)</Label>
              <Input
                id="invite-note"
                value={note}
                maxLength={120}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Sam from the payments team"
              />
            </div>
            <div className="space-y-2">
              <Label>Expires in</Label>
              <Select value={expiry} onValueChange={setExpiry}>
                <SelectTrigger className="h-9 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPIRY.map(([v, label]) => (
                    <SelectItem key={v} value={v}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Also invite to workspace</Label>
              <Select value={tenantId} onValueChange={setTenantId}>
                <SelectTrigger className="h-9 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {inviteTargets.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.slug || t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {tenantId !== "none" && (
              <div className="space-y-2">
                <Label>Workspace role</Label>
                <Select
                  value={tenantRole}
                  onValueChange={(v) => setTenantRole(v as "member" | "admin")}
                >
                  <SelectTrigger className="h-9 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="member">Member</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="flex items-end sm:col-span-2">
              <Button type="submit" disabled={busy}>
                <Link2 />
                Create invite link
              </Button>
            </div>
          </form>

          {created && (
            <div className="rounded-lg border border-primary/30 bg-accent/50 p-4">
              <p className="text-sm font-medium">
                Share this link — it won&apos;t be shown again.
              </p>
              <div className="mt-2 flex gap-2">
                <Input readOnly value={created.link} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
                <Button type="button" variant="outline" onClick={() => void copyLink()}>
                  {copied ? <Check /> : <Copy />}
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Expires {formatDate(created.expiresAt)}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

          {invites.length > 0 && (
            <ListSurface>
              {invites.map((inv) => (
                <li key={inv.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <Badge variant={STATE_VARIANT[inv.state]}>{inv.state}</Badge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{inv.note || "Invite"}</p>
                    <p className="text-xs text-muted-foreground">
                      {inv.state === "used" && inv.usedBy
                        ? `Joined as ${inv.usedBy} · `
                        : ""}
                      by {inv.createdBy} · expires {formatDate(inv.expiresAt)}
                    </p>
                  </div>
                  {inv.state === "active" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void run(() => adminRevokeInvite(session, inv.id), "Revoke failed")}
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ListSurface>
          )}
    </Page>
  );
}
