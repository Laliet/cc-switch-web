import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FetchedModel } from "@/lib/api/model-fetch";

export function CodexModelPicker({
  models,
  configuredIds,
  isFetching,
  canFetch,
  error,
  onRefresh,
  onApply,
  onClose,
}: {
  models: FetchedModel[];
  configuredIds: string[];
  isFetching: boolean;
  canFetch: boolean;
  error?: unknown;
  onRefresh: () => void;
  onApply: (picked: ReadonlySet<string>) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  const [picked, setPicked] = useState(() => new Set(configuredIds));
  const remote = new Map(models.map((model) => [model.id, model]));
  // Keep configured and newly checked IDs visible if the refresh omits them.
  const ids = [...new Set([...configuredIds, ...picked, ...remote.keys()])];
  const term = query.trim().toLowerCase();
  const visible = ids.filter(
    (id) =>
      (!onlySelected || picked.has(id)) &&
      (id.toLowerCase().includes(term) ||
        remote.get(id)?.ownedBy?.toLowerCase().includes(term)),
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader className="pr-9">
          <div className="flex items-center justify-between gap-2">
            <DialogTitle>{t("codexCatalog.selectModels")}</DialogTitle>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canFetch || isFetching}
              onClick={onRefresh}
            >
              {isFetching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              {t("codexCatalog.refresh")}
            </Button>
          </div>
          <DialogDescription>{t("codexCatalog.chooseHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 px-6 pb-4">
          <div className="flex flex-wrap gap-2">
            <Input
              className="min-w-28 flex-1"
              placeholder={t("codexCatalog.searchModels")}
              aria-label={t("codexCatalog.searchModels")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPicked(new Set(ids))}
            >
              {t("codexCatalog.selectAll")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPicked(new Set())}
            >
              {t("codexCatalog.selectNone")}
            </Button>
          </div>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {t("codexCatalog.selectionCount", {
                selected: picked.size,
                total: ids.length,
              })}
            </span>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={onlySelected}
                onChange={(event) => setOnlySelected(event.target.checked)}
              />
              {t("codexCatalog.onlySelected")}
            </label>
          </div>
          {isFetching && (
            <p role="status" className="text-xs text-muted-foreground">
              {t("codexCatalog.loading")}
            </p>
          )}
          {!canFetch && (
            <p className="text-xs text-muted-foreground">
              {t("providerForm.fetchModelsNeedConfig")}
            </p>
          )}
          {Boolean(error) && (
            <p role="alert" className="text-xs text-destructive">
              {t("providerForm.fetchModelsFailed")}
            </p>
          )}
          <div className="max-h-[42vh] min-h-20 divide-y overflow-y-auto rounded-md border">
            {visible.map((id) => (
              <label
                key={id}
                className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm"
              >
                <input
                  type="checkbox"
                  checked={picked.has(id)}
                  onChange={(event) => {
                    const next = new Set(picked);
                    if (event.target.checked) next.add(id);
                    else next.delete(id);
                    setPicked(next);
                  }}
                />
                <span className="min-w-0 flex-1 break-all">{id}</span>
                <span className="text-xs text-muted-foreground">
                  {remote.has(id)
                    ? remote.get(id)?.ownedBy
                    : t("codexCatalog.remoteMissing")}
                </span>
              </label>
            ))}
            {!visible.length && !isFetching && (
              <p className="p-3 text-sm text-muted-foreground">
                {t("codexCatalog.noMatches")}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            onClick={() => {
              onApply(picked);
              onClose();
            }}
          >
            {t("codexCatalog.apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
