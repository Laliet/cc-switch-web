import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isWeb } from "@/lib/api/adapter";
import {
  fetchModelsForConfig,
  getSavedCodexCatalog,
  requestCodexCatalogCache,
  type CodexCatalogCacheEntry,
} from "@/lib/api/model-fetch";

export function useCodexModelDirectory(
  providerId: string | undefined,
  endpoint: string,
  apiKey: string,
  modelsUrl: string | undefined,
  savedCatalogId: string | undefined,
  enabled: boolean,
) {
  const source = useMemo(
    () => ({
      providerId,
      endpoint,
      apiKey,
      modelsUrl,
      savedCatalogId,
      enabled,
    }),
    [providerId, endpoint, apiKey, modelsUrl, savedCatalogId, enabled],
  );
  const current = useRef<{
    source: typeof source;
    lookup: Promise<CodexCatalogCacheEntry | null>;
    pending?: Promise<void>;
  }>();
  const [state, setState] = useState<{
    source: typeof source;
    entry: CodexCatalogCacheEntry | null;
    loading: boolean;
    error?: unknown;
  }>();
  const remote = Boolean((endpoint || modelsUrl) && apiKey);
  const persistent = Boolean(enabled && providerId && remote && isWeb());

  useEffect(() => {
    const lookup =
      persistent && providerId
        ? requestCodexCatalogCache(
            providerId,
            endpoint,
            apiKey,
            modelsUrl,
            false,
          )
        : savedCatalogId && enabled
          ? getSavedCodexCatalog(savedCatalogId).then((models) => ({
              models,
              fetchedAt: 0,
            }))
          : Promise.resolve(null);
    const session = { source, lookup: lookup.catch(() => null) };
    current.current = session;
    void session.lookup.then((entry) => {
      if (current.current !== session) return;
      setState((previous) =>
        previous?.source === source && previous.loading
          ? { ...previous, entry }
          : { source, entry, loading: false },
      );
    });
    return () => {
      if (current.current === session) current.current = undefined;
    };
  }, [
    enabled,
    source,
    persistent,
    providerId,
    endpoint,
    apiKey,
    modelsUrl,
    savedCatalogId,
  ]);

  const load = useCallback(
    (refresh = false) => {
      const session = current.current;
      if (
        !enabled ||
        !session ||
        session.source !== source ||
        (!remote && !savedCatalogId)
      )
        return;
      if (session.pending) return session.pending;
      const request = async () => {
        setState((previous) => ({
          source,
          entry: previous?.source === source ? previous.entry : null,
          loading: true,
        }));
        try {
          const previous = await session.lookup;
          if (current.current !== session) return;
          const entry =
            !refresh && previous
              ? previous
              : persistent && providerId
                ? await requestCodexCatalogCache(
                    providerId,
                    endpoint,
                    apiKey,
                    modelsUrl,
                    true,
                  )
                : {
                    models: remote
                      ? await fetchModelsForConfig(
                          endpoint,
                          apiKey,
                          undefined,
                          undefined,
                          modelsUrl,
                          true,
                        )
                      : await getSavedCodexCatalog(savedCatalogId!),
                    fetchedAt: remote ? Date.now() : 0,
                  };
          if (current.current !== session) return;
          session.lookup = Promise.resolve(entry);
          setState({ source, entry, loading: false });
        } catch (error) {
          if (current.current !== session) return;
          setState((previous) => ({
            source,
            entry: previous?.source === source ? previous.entry : null,
            loading: false,
            error,
          }));
        } finally {
          session.pending = undefined;
        }
      };
      session.pending = request();
      return session.pending;
    },
    [
      source,
      enabled,
      remote,
      savedCatalogId,
      persistent,
      providerId,
      endpoint,
      apiKey,
      modelsUrl,
    ],
  );
  const snapshot = state?.source === source ? state : undefined;
  return {
    entry: snapshot?.entry,
    loading: snapshot?.loading ?? false,
    error: snapshot?.error,
    canFetch: enabled && Boolean(remote || savedCatalogId),
    load,
  };
}
