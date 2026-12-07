import { useCallback, useEffect, useState } from "react";
import { accessOverview, type AccessOverviewDto, type Session } from "@/api";

/** The environments the caller may share or re-key, with who holds what, for the active workspace. */
export function useAccessOverview(session: Session, onAuthFailure: (e: unknown) => boolean | void) {
  const [data, setData] = useState<AccessOverviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await accessOverview(session));
      setError(null);
    } catch (e) {
      if (!onAuthFailure(e)) setError(e instanceof Error ? e.message : "Could not load access");
    }
    // the overview follows the workspace, not the callback's identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.activeTenantId, session.token]);
  useEffect(() => {
    setData(null);
    void reload();
  }, [reload]);
  return { data, error, reload };
}
