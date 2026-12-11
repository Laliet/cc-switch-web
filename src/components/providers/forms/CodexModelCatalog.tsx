import { type ReactNode, useState } from "react";
import { GripVertical, Plus, Trash2 } from "lucide-react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ModelDropdown } from "./shared";
import type { FetchedModel } from "@/lib/api/model-fetch";
import { useTranslation } from "react-i18next";
import { CodexModelPicker } from "./CodexModelPicker";
import { CodexReasoningPicker, REASONING_LEVELS } from "./CodexReasoningPicker";
import type { useCodexModelDirectory } from "./hooks/useCodexModelDirectory";

export interface CodexCatalogModel {
  model: string;
  rowId?: string;
  displayName?: string;
  contextWindow?: string | number;
  templateContextWindow?: number;
  reasoningLevels?: string[];
  defaultReasoningLevel?: string;
  fast?: boolean;
  lite?: boolean;
  [key: string]: unknown;
}

export interface CodexCatalog {
  models: CodexCatalogModel[];
  inheritWindows?: boolean;
  defaultContextWindow?: string | number;
  compactRatio?: string | number;
  subagentModel?: string;
  subagentEffort?: string;
  replaceExistingCatalog?: boolean;
  previousCatalogPointer?: string;
  [key: string]: unknown;
}

const selectClass =
  "h-8 min-w-0 rounded-md border border-input bg-background px-2 text-sm";
const rowId = (row: CodexCatalogModel, index: number) =>
  row.rowId ?? `saved-${index}`;
const newRow = (model?: FetchedModel): CodexCatalogModel => ({
  rowId: `added-${crypto.getRandomValues(new Uint32Array(3)).join("-")}`,
  model: model?.id ?? "",
  displayName: model?.codex?.displayName ?? undefined,
  templateContextWindow: model?.codex?.contextWindow ?? undefined,
  reasoningLevels: model?.codex?.reasoningLevels.length
    ? model.codex.reasoningLevels
    : undefined,
  defaultReasoningLevel: model?.codex?.reasoningLevels.includes(
    model.codex.defaultReasoningLevel ?? "",
  )
    ? (model.codex.defaultReasoningLevel ?? undefined)
    : undefined,
});
const formatK = (tokens?: number | string) => {
  if (tokens === undefined || tokens === "") return "";
  if (typeof tokens === "string" && tokens.endsWith("K"))
    return tokens.slice(0, -1);
  const number = Number(tokens);
  if (!Number.isSafeInteger(number) || number <= 0) return "";
  const integer = BigInt(number);
  const fraction = (integer % 1000n)
    .toString()
    .padStart(3, "0")
    .replace(/0+$/, "");
  return `${integer / 1000n}${fraction ? `.${fraction}` : ""}`;
};

function fromK(input: string): number | string | undefined {
  if (!input.trim()) return undefined;
  const match = /^(\d*)(?:\.(\d{0,3}))?$/.exec(input);
  if (match && (match[1] || match[2])) {
    const tokens =
      BigInt(match[1] || "0") * 1000n + BigInt((match[2] ?? "").padEnd(3, "0"));
    if (tokens > 0n && tokens <= BigInt(Number.MAX_SAFE_INTEGER))
      return Number(tokens);
  }
  return `${input}K`;
}

export function mergeModelSelection(
  rows: CodexCatalogModel[],
  models: FetchedModel[],
  picked: ReadonlySet<string>,
) {
  const retained = rows.filter(
    (row) => !row.model.trim() || picked.has(row.model.trim()),
  );
  const configured = new Set(rows.map((row) => row.model.trim()));
  const remote = new Map(models.map((model) => [model.id, model]));
  for (const id of picked) {
    if (!configured.has(id))
      retained.push(newRow(remote.get(id) ?? { id, ownedBy: null }));
  }
  return retained;
}

function WindowInput({
  value,
  placeholder,
  label,
  onChange,
}: {
  value?: number | string;
  placeholder?: string;
  label: string;
  onChange: (value: number | string | undefined) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string>();
  const invalid = typeof value === "string" && value.endsWith("K");
  return (
    <Input
      className="h-8 px-2"
      inputMode="decimal"
      aria-label={label}
      aria-invalid={invalid || undefined}
      title={t("codexCatalog.contextHelp")}
      placeholder={placeholder}
      value={draft ?? formatK(value)}
      onBlur={() => setDraft(undefined)}
      onChange={(event) => {
        setDraft(event.target.value);
        onChange(fromK(event.target.value));
      }}
    />
  );
}

function SortableModel({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  const sortable = useSortable({ id });
  return (
    <li
      ref={sortable.setNodeRef}
      className="flex gap-2 bg-background p-2"
      style={{
        transform: CSS.Transform.toString(sortable.transform),
        transition: sortable.transition,
        position: "relative",
        zIndex: sortable.isDragging ? 1 : undefined,
      }}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-7 shrink-0 touch-none cursor-grab"
        ref={sortable.setActivatorNodeRef}
        {...sortable.attributes}
        {...sortable.listeners}
        aria-label={label}
      >
        <GripVertical className="h-4 w-4" />
      </Button>
      <div className="min-w-0 flex-1 space-y-2">{children}</div>
    </li>
  );
}

export function validateModelCatalogDraft(
  value?: CodexCatalog,
): "invalidWindow" | "invalidRatio" | undefined {
  if (
    [
      value?.defaultContextWindow,
      ...(value?.models ?? []).map((row) => row.contextWindow),
    ].some(
      (window) =>
        window !== undefined &&
        window !== null &&
        window !== "" &&
        (!Number.isSafeInteger(Number(window)) || Number(window) < 1),
    )
  )
    return "invalidWindow";
  const ratio = value?.compactRatio;
  if (
    ratio !== undefined &&
    ratio !== "" &&
    (!/^\d+$/.test(String(ratio)) || Number(ratio) < 1 || Number(ratio) > 90)
  )
    return "invalidRatio";
}

export function CodexModelCatalog({
  value,
  onChange,
  directory,
  defaultModel,
  onDefaultModelChange,
  catalogPointer,
  externalOverrides,
}: {
  value?: CodexCatalog;
  onChange: (value: CodexCatalog) => void;
  directory: ReturnType<typeof useCodexModelDirectory>;
  defaultModel: string;
  onDefaultModelChange: (model: string) => void;
  catalogPointer?: string;
  externalOverrides?: string[];
}) {
  const { t, i18n } = useTranslation();
  const [picking, setPicking] = useState(false);
  const [confirmFollow, setConfirmFollow] = useState(false);
  const rows = value?.models ?? [];
  const models = directory.entry?.models ?? [];
  const ids = rows.map(rowId);
  const configured = rows.map((row) => row.model.trim()).filter(Boolean);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const previousCatalogPointer =
    value?.previousCatalogPointer ??
    (catalogPointer?.split(/[\\/]/).pop() === "cc-switch-web-model-catalog.json"
      ? undefined
      : catalogPointer);
  const update = (patch: Partial<CodexCatalog>) =>
    onChange({ models: rows, ...value, previousCatalogPointer, ...patch });
  const withIds = () =>
    rows.map((row, index) => ({ ...row, rowId: ids[index] }));
  const updateRows = (next: CodexCatalogModel[]) => {
    if (
      defaultModel.trim() &&
      !next.some((row) => row.model.trim() === defaultModel.trim())
    ) {
      onDefaultModelChange("");
    }
    update({
      models: next,
      inheritWindows: value?.inheritWindows ?? (rows.length ? undefined : true),
      subagentModel: next.some(
        (row) => row.model.trim() === value?.subagentModel,
      )
        ? value?.subagentModel
        : undefined,
    });
  };
  const patch = (index: number, change: Partial<CodexCatalogModel>) => {
    const next = withIds();
    if (
      defaultModel.trim() &&
      change.model !== undefined &&
      rows[index].model.trim() === defaultModel.trim() &&
      !rows.some(
        (row, i) => i !== index && row.model.trim() === defaultModel.trim(),
      )
    ) {
      onDefaultModelChange(change.model);
    }
    next[index] = {
      ...next[index],
      ...(change.model !== undefined &&
      change.model.trim() !== rows[index].model.trim()
        ? {
            templateContextWindow:
              models.find(({ id }) => id === change.model?.trim())?.codex
                ?.contextWindow ?? undefined,
          }
        : {}),
      ...change,
    };
    update({
      models: next,
      subagentModel:
        change.model !== undefined &&
        value?.subagentModel === rows[index].model.trim()
          ? change.model.trim() || undefined
          : value?.subagentModel,
    });
  };
  const invalid = validateModelCatalogDraft(value);

  return (
    <section className="space-y-3" aria-label={t("codexCatalog.title")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          {t("codexCatalog.defaultWindowK")}
          <WindowInput
            label={t("codexCatalog.defaultWindowK")}
            value={value?.defaultContextWindow}
            placeholder={t("codexCatalog.inherit")}
            onChange={(defaultContextWindow) =>
              update({ defaultContextWindow, inheritWindows: true })
            }
          />
        </label>
        <label className="grid gap-1 text-sm">
          {t("codexCatalog.compactRatio")}
          <Input
            className="h-8 px-2"
            inputMode="numeric"
            value={value?.compactRatio ?? ""}
            placeholder="80"
            aria-invalid={invalid === "invalidRatio" || undefined}
            onChange={(event) =>
              update({ compactRatio: event.target.value, inheritWindows: true })
            }
          />
        </label>
      </div>
      {invalid && (
        <p role="alert" className="text-xs text-destructive">
          {t(`codexCatalog.${invalid}`)}
        </p>
      )}
      {rows.length > 0 && !value?.inheritWindows && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {t("codexCatalog.legacyWindows")}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => update({ inheritWindows: true })}
          >
            {t("codexCatalog.enableInheritance")}
          </Button>
        </div>
      )}
      {!!externalOverrides?.length && (
        <p role="status" className="text-xs text-muted-foreground">
          {t("codexCatalog.externalOverrides", {
            fields: externalOverrides.join(", "),
          })}
        </p>
      )}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{t("codexCatalog.title")}</h3>
          <p className="text-xs text-muted-foreground">
            {t("codexCatalog.hint")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setPicking(true);
              void directory.load();
            }}
          >
            {t("codexCatalog.selectModels")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => updateRows([...withIds(), newRow()])}
          >
            <Plus className="h-4 w-4" />
            {t("codexCatalog.add")}
          </Button>
        </div>
      </div>
      {directory.entry?.fetchedAt ? (
        <p className="text-xs text-muted-foreground">
          {t("codexCatalog.cacheTime", {
            time: new Intl.DateTimeFormat(i18n?.language || undefined, {
              dateStyle: "short",
              timeStyle: "short",
            }).format(directory.entry.fetchedAt),
          })}
        </p>
      ) : null}
      {picking && (
        <CodexModelPicker
          models={models}
          configuredIds={configured}
          isFetching={directory.loading}
          canFetch={directory.canFetch}
          error={directory.error}
          onRefresh={() => void directory.load(true)}
          onClose={() => setPicking(false)}
          onApply={(picked) => {
            const next = mergeModelSelection(withIds(), models, picked);
            if (
              next.length !== rows.length ||
              next.some((row, index) => row.rowId !== ids[index])
            )
              updateRows(next);
          }}
        />
      )}
      {rows.length > 0 && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={({ active, over }) => {
            if (over && active.id !== over.id)
              updateRows(
                arrayMove(
                  withIds(),
                  ids.indexOf(String(active.id)),
                  ids.indexOf(String(over.id)),
                ),
              );
          }}
        >
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <ul className="divide-y rounded-md border">
              {rows.map((row, index) => (
                <SortableModel
                  key={ids[index]}
                  id={ids[index]}
                  label={t("codexCatalog.dragModel", {
                    model: row.displayName || row.model,
                  })}
                >
                  <div className="grid grid-cols-2 items-end gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(5rem,.5fr)_minmax(7rem,.8fr)_2rem]">
                    <label className="grid min-w-0 gap-1 text-xs">
                      {t("codexCatalog.displayName")}
                      <Input
                        className="h-8 px-2"
                        value={row.displayName ?? ""}
                        placeholder={row.model}
                        onChange={(event) =>
                          patch(index, { displayName: event.target.value })
                        }
                      />
                    </label>
                    <div className="grid min-w-0 gap-1 text-xs">
                      <label htmlFor={`codex-model-${ids[index]}`}>
                        {t("codexCatalog.model")}
                      </label>
                      <div className="flex min-w-0 gap-1 [&_button]:h-8 [&_button]:w-8">
                        <Input
                          className="h-8 min-w-0 px-2"
                          id={`codex-model-${ids[index]}`}
                          value={row.model}
                          onChange={(event) =>
                            patch(index, { model: event.target.value })
                          }
                        />
                        {models.length > 0 && (
                          <ModelDropdown
                            models={models}
                            onSelect={(model) => patch(index, { model })}
                          />
                        )}
                      </div>
                    </div>
                    <label className="grid min-w-0 gap-1 text-xs">
                      {t("codexCatalog.contextK")}
                      <WindowInput
                        label={t("codexCatalog.contextK")}
                        value={row.contextWindow}
                        placeholder={
                          formatK(
                            value?.defaultContextWindow ??
                              row.templateContextWindow,
                          ) || t("codexCatalog.inherit")
                        }
                        onChange={(contextWindow) =>
                          patch(index, { contextWindow })
                        }
                      />
                    </label>
                    <div className="grid min-w-0 gap-1 text-xs">
                      {t("codexCatalog.efforts")}
                      <CodexReasoningPicker
                        levels={row.reasoningLevels}
                        defaultLevel={row.defaultReasoningLevel}
                        onChange={(reasoningLevels, defaultReasoningLevel) =>
                          patch(index, {
                            reasoningLevels,
                            defaultReasoningLevel,
                          })
                        }
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={t("common.delete")}
                      onClick={() =>
                        updateRows(withIds().filter((_, i) => i !== index))
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {(["fast", "lite"] as const).map((field) => (
                      <label
                        key={field}
                        className="flex items-center gap-2 text-xs"
                      >
                        {t(`codexCatalog.${field}`)}
                        <select
                          className={selectClass}
                          value={
                            row[field] === undefined ? "" : String(row[field])
                          }
                          onChange={(event) =>
                            patch(index, {
                              [field]:
                                event.target.value === ""
                                  ? undefined
                                  : event.target.value === "true",
                            })
                          }
                        >
                          <option value="">
                            {t("codexCatalog.defaultOff")}
                          </option>
                          <option value="true">
                            {t("codexCatalog.enabled")}
                          </option>
                          <option value="false">
                            {t("codexCatalog.disabled")}
                          </option>
                        </select>
                      </label>
                    ))}
                  </div>
                </SortableModel>
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
      {rows.length > 0 && (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <label className="grid min-w-40 gap-1 text-sm">
            {t("codexCatalog.defaultModel")}
            <select
              className={selectClass}
              value={
                configured.includes(defaultModel.trim())
                  ? defaultModel.trim()
                  : ""
              }
              onChange={(event) => onDefaultModelChange(event.target.value)}
            >
              <option value="">{t("codexCatalog.firstModel")}</option>
              {[...new Set(configured)].map((model) => (
                <option key={model} value={model}>
                  {rows.find((row) => row.model.trim() === model)
                    ?.displayName || model}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setConfirmFollow(true)}
          >
            {t("codexCatalog.follow")}
          </Button>
        </div>
      )}
      {!!rows.length && (
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,.5fr)]">
          <label className="grid gap-1 text-sm">
            {t("codexCatalog.subagentModel")}
            <select
              className={selectClass}
              value={value?.subagentModel ?? ""}
              onChange={(event) =>
                update({ subagentModel: event.target.value || undefined })
              }
            >
              <option value="">{t("codexCatalog.followMainModel")}</option>
              {[
                ...new Set([
                  ...configured,
                  ...(value?.subagentModel ? [value.subagentModel] : []),
                ]),
              ].map((model) => (
                <option key={model}>{model}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            {t("codexCatalog.subagentEffort")}
            <select
              className={selectClass}
              value={value?.subagentEffort ?? ""}
              onChange={(event) =>
                update({ subagentEffort: event.target.value || undefined })
              }
            >
              <option value="">{t("codexCatalog.automatic")}</option>
              {REASONING_LEVELS.map((level) => (
                <option key={level}>{level}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {!rows.length && (
        <p className="text-xs text-muted-foreground">
          {t("codexCatalog.followHint")}
        </p>
      )}
      {confirmFollow && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-md bg-muted p-2 text-sm"
          role="alert"
        >
          <span>{t("codexCatalog.discardCustom")}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              update({ models: [] });
              setConfirmFollow(false);
            }}
          >
            {t("codexCatalog.follow")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setConfirmFollow(false)}
          >
            {t("common.cancel")}
          </Button>
        </div>
      )}
      {previousCatalogPointer && (
        <p className="break-all text-xs text-muted-foreground">
          {t("codexCatalog.pointer", { path: previousCatalogPointer })}
        </p>
      )}
      {!!rows.length && !!previousCatalogPointer && (
        <label className="flex items-start gap-2 text-xs">
          <input
            type="checkbox"
            checked={value?.replaceExistingCatalog ?? false}
            onChange={(event) =>
              update({ replaceExistingCatalog: event.target.checked })
            }
          />
          {t("codexCatalog.replace")}
        </label>
      )}
    </section>
  );
}
