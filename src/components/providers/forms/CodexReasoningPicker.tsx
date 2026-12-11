import { Check, ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

export const REASONING_LEVELS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
] as const;

// Trigger label for the picked levels, kept narrow for the catalog cell. Each
// run of three or more adjacent canonical levels collapses to "first → last"
// ("none, low → max" when minimal is skipped); a range never spans a gap, so
// it can't imply an unpicked level. Non-canonical order stays a plain list.
export function formatReasoningLevelsLabel(levels: string[]): string {
  const canonical = REASONING_LEVELS as readonly string[];
  const positions = levels.map((level) => canonical.indexOf(level));
  const ordered = positions.every(
    (position, index) =>
      position >= 0 && (index === 0 || position > positions[index - 1]),
  );
  if (!ordered) return levels.join(", ");

  const parts: string[] = [];
  let runStart = 0;
  for (let index = 1; index <= levels.length; index++) {
    if (
      index < levels.length &&
      positions[index] === positions[index - 1] + 1
    ) {
      continue;
    }
    const run = levels.slice(runStart, index);
    if (run.length >= 3) {
      parts.push(`${run[0]} → ${run[run.length - 1]}`);
    } else {
      parts.push(...run);
    }
    runStart = index;
  }
  return parts.join(", ");
}

export function CodexReasoningPicker({
  levels,
  defaultLevel,
  onChange,
}: {
  levels?: string[];
  defaultLevel?: string;
  onChange: (
    levels: string[] | undefined,
    defaultLevel: string | undefined,
  ) => void;
}) {
  const { t } = useTranslation();
  const selected = REASONING_LEVELS.filter((level) => levels?.includes(level));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          role="combobox"
          variant="outline"
          className="h-8 w-full min-w-0 justify-between px-2 font-normal"
          aria-label={t("codexCatalog.efforts")}
          title={selected.join(", ")}
        >
          <span className="truncate">
            {formatReasoningLevelsLabel(selected) ||
              t("codexCatalog.automatic")}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-[var(--radix-popover-content-available-height)] w-52 flex-col p-0"
      >
        <Command className="min-h-0">
          <CommandInput placeholder={t("codexCatalog.searchEfforts")} />
          <CommandList className="overflow-y-auto">
            <CommandEmpty>{t("codexCatalog.noMatches")}</CommandEmpty>
            <CommandGroup>
              {REASONING_LEVELS.map((level) => (
                <CommandItem
                  key={level}
                  value={level}
                  onSelect={() => {
                    const picked = REASONING_LEVELS.filter((item) =>
                      item === level
                        ? !selected.includes(item)
                        : selected.includes(item),
                    );
                    onChange(
                      picked.length ? picked : undefined,
                      picked.some((item) => item === defaultLevel)
                        ? defaultLevel
                        : undefined,
                    );
                  }}
                >
                  <Check
                    aria-hidden="true"
                    className={
                      selected.includes(level)
                        ? "mr-2 h-4 w-4"
                        : "mr-2 h-4 w-4 opacity-0"
                    }
                  />
                  <span>{level}</span>
                  <span className="sr-only">
                    {t(
                      selected.includes(level)
                        ? "codexCatalog.selected"
                        : "codexCatalog.unselected",
                    )}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        <label className="grid shrink-0 gap-1 border-t p-2 text-xs">
          {t("codexCatalog.defaultEffort")}
          <select
            className="h-8 rounded-md border border-input bg-background px-2"
            value={defaultLevel ?? ""}
            onChange={(event) =>
              onChange(levels, event.target.value || undefined)
            }
          >
            <option value="">{t("codexCatalog.automatic")}</option>
            {selected.map((level) => (
              <option key={level}>{level}</option>
            ))}
          </select>
        </label>
      </PopoverContent>
    </Popover>
  );
}
