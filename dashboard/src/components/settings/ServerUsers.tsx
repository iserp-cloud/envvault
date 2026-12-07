import { useCallback, useEffect, useState } from "react";
import { ShieldCheck, UserCheck, UserX } from "lucide-react";
import { adminListUsers, adminSetUserRole, adminSetUserStatus, type AdminUser, type Session } from "@/api";
import { Page } from "@/components/layout/Page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isUnauthorized } from "@/lib/auth-errors";
import { formatDate } from "@/lib/env-rows";
import { ListSurface } from "@/components/ui/item-list";

export function ServerUsers({ session, onAuthFailure }: { session: Session; onAuthFailure: () => void }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = useCallback(
    (err: unknown, fallback: string) => {
      if (isUnauthorized(err)) return onAuthFailure();
      setError(err instanceof Error ? err.message : fallback);
    },
    [onAuthFailure],
  );

  const refresh = useCallback(async () => {
    try {
      setUsers(await adminListUsers(session));
    } catch (err) {
      fail(err, "Failed to load users");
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

  return (
    <Page title="Server users" description="Who can sign in to this server. Disabling a user signs them out everywhere; their encrypted data stays, so revoke their workspace access to rotate keys.">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <ListSurface>
        {users.map((u) => {
          const self = u.username === session.username;
          return (
            <li key={u.username} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="grid size-8 place-items-center rounded-full bg-primary/15 text-xs font-semibold uppercase text-primary">
                {u.username.slice(0, 2)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {u.username}
                  {self && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}
                </p>
                <p className="text-xs text-muted-foreground">Joined {formatDate(u.createdAt)}</p>
              </div>
              {u.kind === "service" && <Badge variant="secondary">service</Badge>}
              {u.role === "admin" && <Badge variant="outline">admin</Badge>}
              {u.status === "disabled" && <Badge variant="destructive">disabled</Badge>}
              {!self && u.kind === "user" && (
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () =>
                          adminSetUserRole(session, u.username, u.role === "admin" ? "member" : "admin"),
                        "Role change failed",
                      )
                    }
                  >
                    <ShieldCheck />
                    {u.role === "admin" ? "Remove admin" : "Make admin"}
                  </Button>
                  <Button
                    size="sm"
                    variant={u.status === "active" ? "destructive" : "ghost"}
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () =>
                          adminSetUserStatus(
                            session,
                            u.username,
                            u.status === "active" ? "disabled" : "active",
                          ),
                        "Status change failed",
                      )
                    }
                  >
                    {u.status === "active" ? <UserX /> : <UserCheck />}
                    {u.status === "active" ? "Disable" : "Enable"}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ListSurface>
    </Page>
  );
}
