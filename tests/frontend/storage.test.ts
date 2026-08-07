import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnnaRuntime } from "../../src/types/anna-runtime";
import type { NotesState } from "../../src/types/note";

vi.mock("../../src/anna/runtime", () => ({
  getAnnaRuntime: vi.fn(),
}));

import { getAnnaRuntime } from "../../src/anna/runtime";
import {
  addNote,
  deleteNote,
  loadNotesState,
  parseNotesState,
  resetStorageQueueForTests,
} from "../../src/anna/storage";

function createRuntime(initial?: NotesState) {
  let stored: NotesState | undefined = initial;
  let generation = 0;

  const runtime: AnnaRuntime = {
    storage: {
      get: vi.fn(async () =>
        stored
          ? { value: structuredClone(stored), exists: true, etag: `etag-${generation}` }
          : { value: null, exists: false },
      ),
      set: vi.fn(async ({ value }) => {
        stored = structuredClone(value) as NotesState;
        generation += 1;
        return { etag: `etag-${generation}`, generation };
      }),
    },
    tools: {
      invoke: vi.fn(),
    },
  };

  return { runtime, getStored: () => stored };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetStorageQueueForTests();
});

describe("Anna storage adapter", () => {
  it("maps exists:false to an empty versioned state", async () => {
    const { runtime } = createRuntime();
    vi.mocked(getAnnaRuntime).mockResolvedValue(runtime);

    await expect(loadNotesState()).resolves.toEqual({
      version: 1,
      nextOrder: 1,
      notes: [],
    });
    expect(runtime.storage.get).toHaveBeenCalledWith({ key: "notes" });
  });

  it("accepts legacy storage.get responses that omit exists", async () => {
    const stored: NotesState = {
      version: 1,
      nextOrder: 2,
      notes: [
        {
          id: "legacy-note",
          content: "First",
          order: 1,
          createdAt: "2026-08-07T00:00:00.000Z",
        },
      ],
    };
    const { runtime } = createRuntime();
    runtime.storage.get = vi.fn(async () => ({ value: structuredClone(stored) }));
    vi.mocked(getAnnaRuntime).mockResolvedValue(runtime);

    await expect(loadNotesState()).resolves.toEqual(stored);
  });

  it("serializes concurrent additions and keeps order monotonic", async () => {
    const { runtime, getStored } = createRuntime();
    vi.mocked(getAnnaRuntime).mockResolvedValue(runtime);

    await Promise.all([addNote(" First "), addNote("Second")]);

    expect(getStored()?.notes.map((note) => [note.content, note.order])).toEqual([
      ["First", 1],
      ["Second", 2],
    ]);
    expect(getStored()?.nextOrder).toBe(3);
    expect(runtime.storage.set).toHaveBeenCalledTimes(2);
  });

  it("deletes without reusing the previous order", async () => {
    const { runtime, getStored } = createRuntime();
    vi.mocked(getAnnaRuntime).mockResolvedValue(runtime);

    const firstState = await addNote("First");
    await deleteNote(firstState.notes[0].id);
    await addNote("Second");

    expect(getStored()?.notes).toHaveLength(1);
    expect(getStored()?.notes[0].order).toBe(2);
    expect(getStored()?.nextOrder).toBe(3);
  });

  it("rejects corrupt stored state instead of overwriting it", () => {
    expect(() =>
      parseNotesState({ version: 1, nextOrder: 1, notes: [{ content: "missing fields" }] }),
    ).toThrow(/invalid shape/i);
  });

  it("does not call storage for blank input", async () => {
    const { runtime } = createRuntime();
    vi.mocked(getAnnaRuntime).mockResolvedValue(runtime);

    await expect(addNote("   ")).rejects.toThrow(/cannot be empty/i);
    expect(runtime.storage.get).not.toHaveBeenCalled();
    expect(runtime.storage.set).not.toHaveBeenCalled();
  });
});
