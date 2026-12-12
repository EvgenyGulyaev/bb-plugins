import { useCallback, useEffect, useRef, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { formatHomePathForDisplay } from "@/lib/utils";
import type { rpcContract } from "../../server.ts";
import { ActionTooltip } from "./Tooltip.tsx";

interface Listing {
  currentDir: string;
  parentDir: string | null;
  shortcuts: Array<{ id: string; label: string; path: string }>;
  directories: string[];
  files: string[];
}

export interface FolderPickerModalProps {
  open: boolean;
  title: string;
  initialDir?: string;
  onClose: () => void;
  onPick: (dir: string) => void;
}

function baseName(value: string): string {
  const parts = value.split(/[\\/]/u).filter((part) => part !== "");
  return parts[parts.length - 1] ?? value;
}

/** Folder browser with an inline "create folder" action. */
export function FolderPickerModal({
  open,
  title,
  initialDir,
  onClose,
  onPick,
}: FolderPickerModalProps) {
  const rpc = useRpc<typeof rpcContract>();
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const seqRef = useRef(0);
  const createBusyRef = useRef(false);

  const load = useCallback(
    async (dir?: string) => {
      const request = ++seqRef.current;
      setBusy(true);
      setError(null);
      try {
        const result = await rpc.call(
          "fs_list_dir",
          dir === undefined ? {} : { path: dir },
        );
        if (request !== seqRef.current) return;
        setListing(result);
      } catch (cause) {
        if (request !== seqRef.current) return;
        // A stale configured path (e.g. a deleted folder) must not dead-end
        // the dialog: fall back to Home so shortcuts and «Создать» still work.
        if (dir !== undefined) {
          setError(null);
          setBusy(false);
          void load(undefined);
          return;
        }
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (request === seqRef.current) setBusy(false);
      }
    },
    [rpc],
  );

  useEffect(() => {
    if (!open) return;
    setCreating(false);
    setNewName("");
    void load(initialDir);
    // Reload only when the dialog opens.
  }, [open, initialDir, load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  const createDir = async () => {
    if (createBusyRef.current || busy || listing === null || newName.trim() === "") {
      return;
    }
    createBusyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await rpc.call("fs_create_dir", {
        parentDir: listing.currentDir,
        name: newName.trim(),
      });
      setCreating(false);
      setNewName("");
      await load(result.createdPath);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      createBusyRef.current = false;
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <ActionTooltip label="Закрыть выбор папки">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              aria-label="Закрыть"
              className="grid size-8 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Icon name="X" className="size-4" />
            </button>
          </ActionTooltip>
        </div>

        <div className="flex flex-wrap gap-1.5 border-b border-border px-4 py-2">
          {(listing?.shortcuts ?? []).map((shortcut) => (
            <ActionTooltip
              key={shortcut.id}
              label={`Открыть папку: ${shortcut.label}`}
            >
              <button
                type="button"
                onClick={() => void load(shortcut.path)}
                className="cursor-pointer rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {shortcut.label}
              </button>
            </ActionTooltip>
          ))}
          <span className="flex-1" />
          <ActionTooltip label="Создать папку внутри текущей">
            <button
              type="button"
              onClick={() => setCreating((value) => !value)}
              aria-label="Создать папку"
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Icon name="FolderPlus" className="size-3.5" />
              Новая папка
            </button>
          </ActionTooltip>
        </div>

        {creating ? (
          <div className="flex items-center gap-2 border-b border-border px-4 py-2">
            <input
              autoFocus
              value={newName}
              maxLength={120}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void createDir();
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setCreating(false);
                }
              }}
              placeholder="bb-diagrams"
              aria-label="Название новой папки"
              className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1 text-sm outline-none"
            />
            <ActionTooltip label="Создать папку внутри текущей">
              <Button
                type="button"
                size="sm"
                disabled={busy || newName.trim() === ""}
                onClick={() => void createDir()}
              >
                Создать
              </Button>
            </ActionTooltip>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-auto px-4 py-2">
          <div className="flex items-center gap-2 pb-2 text-xs text-muted-foreground">
            <Icon name="Folder" className="size-3.5 shrink-0" />
            <span className="truncate" title={listing?.currentDir ?? ""}>
              {listing === null
                ? "Загрузка…"
                : formatHomePathForDisplay(listing.currentDir)}
            </span>
          </div>
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {listing?.parentDir != null ? (
              <ActionTooltip label="Перейти в родительскую папку">
                <button
                  type="button"
                  onClick={() => void load(listing.parentDir ?? undefined)}
                  className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                >
                  <Icon name="ArrowUp" className="size-4 text-muted-foreground" />
                  Наверх
                </button>
              </ActionTooltip>
            ) : null}
            {(listing?.directories ?? []).map((directory) => (
              <ActionTooltip
                key={directory}
                label={`Открыть папку «${baseName(directory)}»`}
              >
                <button
                  type="button"
                  onClick={() => void load(directory)}
                  className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                >
                  <Icon name="Folder" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{baseName(directory)}</span>
                </button>
              </ActionTooltip>
            ))}
            {listing !== null && listing.directories.length === 0 ? (
              <div className="px-3 py-3 text-xs text-muted-foreground">
                Подкаталогов нет.
              </div>
            ) : null}
          </div>
          {error === null ? null : (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-3">
          <span className="truncate text-xs text-muted-foreground">
            {listing === null ? "" : formatHomePathForDisplay(listing.currentDir)}
          </span>
          <div className="flex items-center gap-2">
            <ActionTooltip label="Закрыть без выбора папки">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Отмена
              </Button>
            </ActionTooltip>
            <ActionTooltip label="Использовать текущую папку">
              <Button
                type="button"
                size="sm"
                disabled={busy || listing === null}
                onClick={() => {
                  if (listing !== null) onPick(listing.currentDir);
                  onClose();
                }}
              >
                Выбрать эту папку
              </Button>
            </ActionTooltip>
          </div>
        </div>
      </div>
    </div>
  );
}
