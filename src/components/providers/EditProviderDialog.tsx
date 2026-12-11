import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Save } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { Provider } from "@/types";
import {
  ProviderForm,
  type ProviderFormValues,
} from "@/components/providers/forms/ProviderForm";
import { providersApi, vscodeApi, type AppId } from "@/lib/api";

interface EditProviderDialogProps {
  open: boolean;
  provider: Provider | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (
    provider: Provider,
    onSaved?: () => void,
  ) => Promise<void | boolean> | void | boolean;
  appId: AppId;
  page?: boolean;
  active?: boolean;
}

export function EditProviderDialog({
  open,
  provider,
  onOpenChange,
  onSubmit,
  appId,
  page = false,
  active = false,
}: EditProviderDialogProps) {
  const { t } = useTranslation();
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const pageState = useRef({ dirty, saving, onOpenChange, t });
  pageState.current = { dirty, saving, onOpenChange, t };
  const allowLeave = useRef(false);
  const pageHistory = useRef(false);

  const leave = (saved = false) => {
    if (
      !saved &&
      (saving || (dirty && !window.confirm(t("codexCatalog.discardChanges"))))
    )
      return;
    if (pageHistory.current) {
      allowLeave.current = true;
      window.history.back();
    } else {
      onOpenChange(false);
    }
  };

  useEffect(() => {
    if (!page) return;
    const marker = "ccSwitchProviderEdit";
    if (!window.history.state?.[marker]) {
      window.history.pushState({ ...window.history.state, [marker]: true }, "");
    }
    pageHistory.current = true;
    const onPop = (event: PopStateEvent) => {
      if (event.state?.[marker]) return;
      const state = pageState.current;
      if (
        !allowLeave.current &&
        (state.saving ||
          (state.dirty &&
            !window.confirm(state.t("codexCatalog.discardChanges"))))
      ) {
        window.history.pushState({ ...event.state, [marker]: true }, "");
        return;
      }
      pageHistory.current = false;
      state.onOpenChange(false);
    };
    const onUnload = (event: BeforeUnloadEvent) => {
      if (!pageState.current.dirty && !pageState.current.saving) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [page]);

  // 默认使用传入的 provider.settingsConfig，若当前编辑对象是“当前生效供应商”，则尝试读取实时配置替换初始值
  const [liveSettings, setLiveSettings] = useState<Record<
    string,
    unknown
  > | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!open || !provider || page) {
        setLiveSettings(null);
        return;
      }
      try {
        const currentId = await providersApi.getCurrent(appId);
        if (currentId && provider.id === currentId) {
          try {
            const live = (await vscodeApi.getLiveProviderSettings(
              appId,
            )) as Record<string, unknown>;
            if (!cancelled && live && typeof live === "object") {
              setLiveSettings(live);
            }
          } catch {
            // 读取实时配置失败则回退到 SSOT（不打断编辑流程）
            if (!cancelled) setLiveSettings(null);
          }
        } else {
          if (!cancelled) setLiveSettings(null);
        }
      } finally {
        // no-op
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, provider, appId, page]);

  const initialSettingsConfig = useMemo(() => {
    if (appId === "opencode" && liveSettings && provider) {
      const providerMap = liveSettings.provider;
      if (providerMap && typeof providerMap === "object") {
        const currentSettings = (providerMap as Record<string, unknown>)[
          provider.id
        ];
        if (currentSettings && typeof currentSettings === "object") {
          return currentSettings as Record<string, unknown>;
        }
      }

      return (provider.settingsConfig ?? {}) as Record<string, unknown>;
    }

    if (appId === "openclaw" && liveSettings && provider) {
      const providerMap = (
        liveSettings.models as Record<string, unknown> | undefined
      )?.providers;
      if (providerMap && typeof providerMap === "object") {
        const currentSettings = (providerMap as Record<string, unknown>)[
          provider.id
        ];
        if (currentSettings && typeof currentSettings === "object") {
          return currentSettings as Record<string, unknown>;
        }
      }
      return (provider.settingsConfig ?? {}) as Record<string, unknown>;
    }

    if (appId === "codex" && liveSettings) {
      return { ...provider?.settingsConfig, ...liveSettings };
    }
    return (liveSettings ?? provider?.settingsConfig ?? {}) as Record<
      string,
      unknown
    >;
  }, [appId, liveSettings, provider]);

  const initialData = useMemo(
    () =>
      provider
        ? {
            name: provider.name,
            notes: provider.notes,
            websiteUrl: provider.websiteUrl,
            settingsConfig: initialSettingsConfig,
            category: provider.category,
            meta: provider.meta,
          }
        : undefined,
    [provider, initialSettingsConfig],
  );

  const handleSubmit = useCallback(
    async (values: ProviderFormValues) => {
      if (!provider) return;

      const parsedConfig = JSON.parse(values.settingsConfig) as Record<
        string,
        unknown
      >;

      const updatedProvider: Provider = {
        ...provider,
        name: values.name.trim(),
        notes: values.notes?.trim() || undefined,
        websiteUrl: values.websiteUrl?.trim() || undefined,
        settingsConfig: parsedConfig,
        ...(values.presetCategory ? { category: values.presetCategory } : {}),
        // 保留或更新 meta 字段
        ...(values.meta ? { meta: values.meta } : {}),
      };

      setSaving(true);
      try {
        if (page && pageHistory.current) {
          await onSubmit(updatedProvider, () => {
            allowLeave.current = true;
            window.history.back();
          });
        } else if ((await onSubmit(updatedProvider)) !== false) {
          onOpenChange(false);
        }
      } finally {
        setSaving(false);
      }
    },
    [onSubmit, onOpenChange, provider, page],
  );

  if (!provider) {
    return null;
  }

  const form = (
    <ProviderForm
      appId={appId}
      providerId={provider.id}
      submitLabel={t("common.save")}
      onSubmit={handleSubmit}
      onCancel={() => leave()}
      initialData={initialData}
      showButtons={false}
      onDirtyChange={page ? setDirty : undefined}
    />
  );
  const buttons = (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={saving}
        onClick={() => leave()}
      >
        {t("common.cancel")}
      </Button>
      <Button type="submit" form="provider-form" disabled={saving}>
        <Save className="h-4 w-4" />
        {t("common.save")}
      </Button>
    </>
  );

  if (page) {
    return (
      <div className="flex h-dvh flex-col bg-background">
        <header className="shrink-0 border-b">
          <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3 sm:px-6">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => leave()}
              disabled={saving}
              aria-label={t("codexCatalog.backToProviders")}
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">
                {t(`apps.${appId}`)}
              </p>
              <h1 className="break-words text-lg font-semibold">
                {t("provider.editProvider")} · {provider.name}
              </h1>
              {active && (
                <p className="text-sm text-muted-foreground">
                  {t("codexCatalog.editActive")}
                </p>
              )}
            </div>
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6">{form}</div>
        </main>
        <footer className="shrink-0 border-t bg-background">
          <div className="mx-auto flex max-w-5xl justify-end gap-2 px-4 py-3 sm:px-6">
            {buttons}
          </div>
        </footer>
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] flex flex-col max-w-3xl min-h-[600px]">
        <DialogHeader>
          <DialogTitle>{t("provider.editProvider")}</DialogTitle>
          <DialogDescription>
            {t("provider.editProviderHint")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto px-6 py-4">{form}</div>
        <DialogFooter>{buttons}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
