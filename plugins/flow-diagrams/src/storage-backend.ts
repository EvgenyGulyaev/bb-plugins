import {
  createFolder as kvCreateFolder,
  deleteDiagram as kvDeleteDiagram,
  deleteFolder as kvDeleteFolder,
  deleteNote as kvDeleteNote,
  getDiagram as kvGetDiagram,
  getNote as kvGetNote,
  listDiagrams as kvListDiagrams,
  listFolders as kvListFolders,
  listNotes as kvListNotes,
  moveDiagramToFolder as kvMoveDiagram,
  moveNoteToFolder as kvMoveNote,
  renameFolder as kvRenameFolder,
  saveDiagram as kvSaveDiagram,
  saveNote as kvSaveNote,
  type KvLike,
} from "./storage.ts";
import type {
  DiagramDocument,
  DiagramFolder,
  DiagramSummary,
  NoteDocument,
  NoteSummary,
} from "./types.ts";

/** Unified storage contract implemented by BB KV and the disk folder store. */
export interface DiagramStore {
  listDiagrams(): Promise<DiagramSummary[]>;
  getDiagram(id: string): Promise<DiagramDocument | null>;
  saveDiagram(doc: DiagramDocument): Promise<DiagramDocument>;
  deleteDiagram(id: string): Promise<boolean>;
  moveDiagramToFolder(
    id: string,
    folderId: string | null,
  ): Promise<DiagramDocument | null>;
  /**
   * Optional read-only batch snapshot used by full-store search. A disk store
   * implements it as ONE scan so search never runs N+1 reconciles.
   */
  readAllForSearch?(): Promise<{
    diagrams: DiagramDocument[];
    notes: NoteDocument[];
  }>;
  listNotes(): Promise<NoteSummary[]>;
  getNote(id: string): Promise<NoteDocument | null>;
  saveNote(note: NoteDocument): Promise<NoteDocument>;
  deleteNote(id: string): Promise<boolean>;
  moveNoteToFolder(
    id: string,
    folderId: string | null,
  ): Promise<NoteDocument | null>;
  listFolders(): Promise<DiagramFolder[]>;
  createFolder(name: string, parentId?: string | null): Promise<DiagramFolder>;
  renameFolder(id: string, name: string): Promise<DiagramFolder | null>;
  deleteFolder(id: string): Promise<boolean>;
}

export function createKvStore(kv: KvLike): DiagramStore {
  return {
    listDiagrams: () => kvListDiagrams(kv),
    getDiagram: (id) => kvGetDiagram(kv, id),
    saveDiagram: (doc) => kvSaveDiagram(kv, doc),
    deleteDiagram: (id) => kvDeleteDiagram(kv, id),
    moveDiagramToFolder: (id, folderId) => kvMoveDiagram(kv, id, folderId),
    listNotes: () => kvListNotes(kv),
    getNote: (id) => kvGetNote(kv, id),
    saveNote: (note) => kvSaveNote(kv, note),
    deleteNote: (id) => kvDeleteNote(kv, id),
    moveNoteToFolder: (id, folderId) => kvMoveNote(kv, id, folderId),
    listFolders: () => kvListFolders(kv),
    createFolder: (name, parentId = null) =>
      kvCreateFolder(kv, name, parentId),
    renameFolder: (id, name) => kvRenameFolder(kv, id, name),
    deleteFolder: (id) => kvDeleteFolder(kv, id),
  };
}

export interface MigrationResult {
  migratedFolders: number;
  migratedDiagrams: number;
  migratedNotes: number;
}

/**
 * Copies folders (level 1 first, then level 2), diagrams and standalone notes
 * to another store. Idempotent and non-destructive: existing target ids are
 * skipped and the source is never modified.
 */
export async function migrateStore(
  from: DiagramStore,
  to: DiagramStore,
): Promise<MigrationResult> {
  const sourceFolders = await from.listFolders();
  const targetFolders = await to.listFolders();
  const folderMap = new Map<string, string>();
  let migratedFolders = 0;

  const migrateFolder = async (
    folder: DiagramFolder,
    parentId: string | null,
  ): Promise<string> => {
    const existing = targetFolders.find(
      (entry) =>
        entry.name === folder.name && (entry.parentId ?? null) === parentId,
    );
    if (existing !== undefined) {
      folderMap.set(folder.id, existing.id);
      return existing.id;
    }
    const created = await to.createFolder(folder.name, parentId);
    targetFolders.push(created);
    folderMap.set(folder.id, created.id);
    migratedFolders += 1;
    return created.id;
  };

  for (const folder of sourceFolders.filter((entry) => entry.parentId === null)) {
    await migrateFolder(folder, null);
  }
  for (const folder of sourceFolders.filter(
    (entry) => entry.parentId !== null,
  )) {
    const parentId = folderMap.get(folder.parentId ?? "") ?? null;
    await migrateFolder(folder, parentId);
  }

  let migratedDiagrams = 0;
  for (const summary of await from.listDiagrams()) {
    const doc = await from.getDiagram(summary.id);
    if (doc === null) continue;
    if ((await to.getDiagram(doc.id)) !== null) continue;
    const folderId =
      doc.folderId === null ? null : (folderMap.get(doc.folderId) ?? null);
    await to.saveDiagram({ ...doc, folderId });
    migratedDiagrams += 1;
  }

  let migratedNotes = 0;
  for (const summary of await from.listNotes()) {
    const note = await from.getNote(summary.id);
    if (note === null) continue;
    if ((await to.getNote(note.id)) !== null) continue;
    const folderId =
      note.folderId === null ? null : (folderMap.get(note.folderId) ?? null);
    await to.saveNote({ ...note, folderId });
    migratedNotes += 1;
  }

  return { migratedFolders, migratedDiagrams, migratedNotes };
}
