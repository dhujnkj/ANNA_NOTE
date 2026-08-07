import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnnaRuntime } from "../../src/types/anna-runtime";
import type { Note } from "../../src/types/note";

vi.mock("../../src/anna/runtime", () => ({
  getAnnaRuntime: vi.fn(),
}));

import { getAnnaRuntime } from "../../src/anna/runtime";
import { SUMMARIZER_TOOL_ID } from "../../src/anna/toolIdentity";
import { summarizeNotes } from "../../src/anna/tools";

function note(content: string, order: number): Note {
  return {
    id: `note-${order}`,
    content,
    order,
    createdAt: "2026-08-07T00:00:00.000Z",
  };
}

function createRuntime(result: unknown): AnnaRuntime {
  return {
    storage: {
      get: vi.fn(),
      set: vi.fn(),
    },
    tools: {
      invoke: vi.fn(async () => result),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Anna tools adapter", () => {
  it("invokes the exact Executa identity and returns sampled summary", async () => {
    const runtime = createRuntime({ summary: "  Sampled summary.  " });
    vi.mocked(getAnnaRuntime).mockResolvedValue(runtime);

    await expect(summarizeNotes([note("Second", 2), note("First", 1)])).resolves.toBe(
      "Sampled summary.",
    );
    expect(runtime.tools.invoke).toHaveBeenCalledWith({
      tool_id: SUMMARIZER_TOOL_ID,
      method: "summarize",
      args: { notes: ["First", "Second"] },
      timeoutMs: 65_000,
    });
  });

  it("rejects an invalid or empty result envelope", async () => {
    const runtime = createRuntime({ summary: "" });
    vi.mocked(getAnnaRuntime).mockResolvedValue(runtime);

    await expect(summarizeNotes([note("First", 1)])).rejects.toThrow(/empty or invalid summary/i);
  });

  it("does not invoke the tool when there are no notes", async () => {
    const runtime = createRuntime({});
    vi.mocked(getAnnaRuntime).mockResolvedValue(runtime);

    await expect(summarizeNotes([])).rejects.toThrow(/at least one note/i);
    expect(runtime.tools.invoke).not.toHaveBeenCalled();
  });
});

