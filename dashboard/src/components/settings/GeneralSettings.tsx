import { useState, type FormEvent } from "react";
import { Building2, Trash2 } from "lucide-react";
import { createOrgTenant, deleteOrgTenant, type Session, type TenantMeta } from "@/api";
import { validateHandle } from "@envvault/shared";
import { Page } from "@/components/layout/Page";
import { useConfirm } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isUnauthorized } from "@/lib/auth-errors";

type Props = {
  session: Session;
  activeTenant: TenantMeta | undefined;
  busy: boolean;
  onStatus: (message: string) => void;
  onError: (message: string | null) => void;
  onBusy: (busy: boolean) => void;
  onAuthFailure: () => void;
  onOrgCreated: (tenantId: string) => void | Promise<void>;
  onOrgDeleted: () => void | Promise<void>;
};

export function GeneralSettings({ session, activeTenant, busy, onStatus, onError, onBusy, onAuthFailure, onOrgCreated, onOrgDeleted }: Props) {
  const confirm = useConfirm();
  const [orgName, setOrgName] = useState("");
  const [confirmSlug, setConfirmSlug] = useState("");
  const [orgError, setOrgError] = useState<string | null>(null);
  const isPersonal = activeTenant?.kind === "personal";
  const isOwner = activeTenant?.role === "owner";
  const orgSlug = activeTenant?.slug ?? activeTenant?.name ?? "";

  async function onCreateOrg(e: FormEvent) {
    e.preventDefault();
    const name = orgName.trim();
    const invalid = validateHandle(name, "Organization name");
    setOrgError(invalid);
    if (invalid) return;
    onBusy(true);
    onError(null);
    try {
      const org = await createOrgTenant(session, name);
      setOrgName("");
      onStatus(`Organization "${org.name}" created`);
      await onOrgCreated(org.id);
    } catch (err) {
      if (isUnauthorized(err)) {
        onAuthFailure();
        return;
      }
      onError(err instanceof Error ? err.message : "Failed to create organization");
    } finally {
      onBusy(false);
    }
  }

  async function onDeleteOrg(e: FormEvent) {
    e.preventDefault();
    if (!isOwner || isPersonal || !activeTenant) return;
    if (confirmSlug.trim().toLowerCase() !== orgSlug.toLowerCase()) {
      onError(`Type “${orgSlug}” to confirm deletion`);
      return;
    }
    const ok = await confirm({
      title: `Delete organization “${orgSlug}”?`,
      description: "All projects and member access will be permanently removed.",
      confirmLabel: "Delete organization",
      destructive: true,
    });
    if (!ok) return;

    onBusy(true);
    onError(null);
    try {
      await deleteOrgTenant(session, activeTenant.id);
      setConfirmSlug("");
      onStatus(`Deleted organization ${orgSlug}`);
      await onOrgDeleted();
    } catch (err) {
      if (isUnauthorized(err)) {
        onAuthFailure();
        return;
      }
      onError(err instanceof Error ? err.message : "Failed to delete organization");
    } finally {
      onBusy(false);
    }
  }

  return (
    <Page
      title="General"
      description={isPersonal ? "Your personal vault is private to you. Create an organization to share projects." : `Settings for ${activeTenant?.name ?? "this organization"}.`}
    >
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="size-4" />
            Create organization
          </CardTitle>
          <CardDescription>
            Globally unique handle (like a username) — cannot match an existing user or
            organization. Up to 10 orgs per account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            noValidate
            className="flex max-w-xl flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={(e) => void onCreateOrg(e)}
          >
            <div className="flex-1 space-y-2">
              <Label htmlFor="org-name">Name</Label>
              <Input
                id="org-name"
                value={orgName}
                onChange={(e) => {
                  setOrgName(e.target.value);
                  setOrgError(null);
                }}
                aria-invalid={Boolean(orgError)}
                placeholder="acme"
                autoComplete="off"
                spellCheck={false}
              />
              {orgError && (
                <p role="alert" className="text-xs text-destructive">
                  {orgError}
                </p>
              )}
            </div>
            <Button type="submit" disabled={busy || !orgName.trim()}>
              Create
            </Button>
          </form>
        </CardContent>
      </Card>

      {isOwner && !isPersonal && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <Trash2 className="size-4" />
              Delete organization
            </CardTitle>
            <CardDescription>
              Permanently deletes {orgSlug}, all projects, and member access. This cannot
              be undone. Type the organization name to confirm.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              noValidate
              className="flex max-w-xl flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={(e) => void onDeleteOrg(e)}
            >
              <div className="flex-1 space-y-2">
                <Label htmlFor="confirm-delete-org">Confirm name</Label>
                <Input
                  id="confirm-delete-org"
                  value={confirmSlug}
                  onChange={(e) => setConfirmSlug(e.target.value)}
                  placeholder={orgSlug}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  busy || confirmSlug.trim().toLowerCase() !== orgSlug.toLowerCase()
                }
              >
                Delete organization
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </Page>
  );
}
