import { useCallback, useEffect, useState } from "react";
import { listAccessGroups, type Session } from "@/api";
import type { Group } from "@/lib/group-access";

/** The access groups of the active workspace. */
export function useGroups(session: Session, onAuthFailure: (e: unknown) => boolean | void) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setGroups(await listAccessGroups(session));
      setError(null);
    } catch (e) {
      if (!onAuthFailure(e)) setError(e instanceof Error ? e.message : "Could not load groups");
    }
    // follows the workspace, not the callback's identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.activeTenantId, session.token]);
  useEffect(() => {
    setGroups(null);
    void reload();
  }, [reload]);
  return { groups, error, reload };
}
