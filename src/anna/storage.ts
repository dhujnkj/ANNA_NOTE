import type { AnnaRuntime, AnnaStorageGetResult } from "../types/anna-runtime";
import type { Note, NotesState } from "../types/note";
import { getAnnaRuntime } from "./runtime";

export const NOTES_STORAGE_KEY = "notes";
export const MAX_NOTE_LENGTH = 2_000;

const MAX_MUTATION_ATTEMPTS = 3;

let mutationTail: Promise<void> = Promise.resolve();

function emptyNotesState(): NotesState {
  return { version: 1, nextOrder: 1, notes: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseNote(value: unknown): Note {
  if (!isRecord(value)) {
    throw new Error("Stored note is not an object.");
  }

  const { id, content, order, createdAt } = value;
  if (
    typeof id !== "string" ||
    typeof content !== "string" ||
    typeof order !== "number" ||
    !Number.isSafeInteger(order) ||
    order < 1 ||
    typeof createdAt !== "string"
  ) {
    throw new Error("Stored note has an invalid shape.");
  }

  return { id, content, order, createdAt };
}

export function parseNotesState(value: unknown): NotesState {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.notes)) {
    throw new Error("Stored notes state has an unsupported shape.");
  }

  const notes = value.notes.map(parseNote);
  const nextOrder = value.nextOrder;
  const maximumOrder = notes.reduce((maximum, note) => Math.max(maximum, note.order), 0);

  if (
    typeof nextOrder !== "number" ||
    !Number.isSafeInteger(nextOrder) ||
    nextOrder <= maximumOrder
  ) {
    throw new Error("Stored notes state has an invalid nextOrder value.");
  }

  return {
    version: 1,
    nextOrder,
    notes: [...notes].sort((left, right) => left.order - right.order),
  };
}

async function readCurrent(runtime: AnnaRuntime): Promise<{
  state: NotesState;
  etag?: string;
}> {
  const result: AnnaStorageGetResult = await runtime.storage.get({
    key: NOTES_STORAGE_KEY,
  });

  const missing =
    result.exists === false ||
    (result.exists === undefined && (result.value === null || result.value === undefined));
  if (missing) {
    return { state: emptyNotesState() };
  }

  return { state: parseNotesState(result.value), etag: result.etag };
}

export async function loadNotesState(): Promise<NotesState> {
  const runtime = await getAnnaRuntime();
  return (await readCurrent(runtime)).state;
}

function isPreconditionFailure(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return /precondition[_ -]?failed/i.test(error.message);
}

async function mutateNotesState(
  transform: (state: NotesState) => NotesState,
): Promise<NotesState> {
  const operation = mutationTail.then(async () => {
    const runtime = await getAnnaRuntime();

    for (let attempt = 1; attempt <= MAX_MUTATION_ATTEMPTS; attempt += 1) {
      const current = await readCurrent(runtime);
      const next = transform(current.state);

      try {
        await runtime.storage.set({
          key: NOTES_STORAGE_KEY,
          value: next,
          ...(current.etag ? { if_match: current.etag } : {}),
        });
        return next;
      } catch (error) {
        if (attempt === MAX_MUTATION_ATTEMPTS || !isPreconditionFailure(error)) {
          throw error;
        }
      }
    }

    throw new Error("Notes mutation exhausted all retries.");
  });

  mutationTail = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}

export async function addNote(rawContent: string): Promise<NotesState> {
  const content = rawContent.trim();
  if (!content) {
    throw new Error("Note content cannot be empty.");
  }
  if (content.length > MAX_NOTE_LENGTH) {
    throw new Error(`Note content cannot exceed ${MAX_NOTE_LENGTH} characters.`);
  }

  return mutateNotesState((state) => ({
    version: 1,
    nextOrder: state.nextOrder + 1,
    notes: [
      ...state.notes,
      {
        id: crypto.randomUUID(),
        content,
        order: state.nextOrder,
        createdAt: new Date().toISOString(),
      },
    ],
  }));
}

export async function deleteNote(noteID: string): Promise<NotesState> {
  return mutateNotesState((state) => {
    const notes = state.notes.filter((note) => note.id !== noteID);
    if (notes.length === state.notes.length) {
      throw new Error("The note no longer exists.");
    }
    return { ...state, notes };
  });
}

export function resetStorageQueueForTests(): void {
  mutationTail = Promise.resolve();
}
