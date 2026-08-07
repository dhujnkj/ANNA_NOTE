import type { Note } from "../types/note";
import { getAnnaRuntime } from "./runtime";
import { SUMMARIZER_METHOD, SUMMARIZER_TOOL_ID } from "./toolIdentity";

const MAX_SUMMARY_NOTES = 200;
const MAX_SUMMARY_CHARACTERS = 64_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function summarizeNotes(notes: Note[]): Promise<string> {
  if (notes.length === 0) {
    throw new Error("Add at least one note before summarizing.");
  }
  if (notes.length > MAX_SUMMARY_NOTES) {
    throw new Error(`At most ${MAX_SUMMARY_NOTES} notes can be summarized at once.`);
  }

  const orderedContent = [...notes]
    .sort((left, right) => left.order - right.order)
    .map((note) => note.content);
  const totalCharacters = orderedContent.reduce(
    (total, content) => total + content.length,
    0,
  );
  if (totalCharacters > MAX_SUMMARY_CHARACTERS) {
    throw new Error("The notes are too large to summarize in one request.");
  }

  const runtime = await getAnnaRuntime();
  const result = await runtime.tools.invoke({
    tool_id: SUMMARIZER_TOOL_ID,
    method: SUMMARIZER_METHOD,
    args: { notes: orderedContent },
    timeoutMs: 65_000,
  });

  if (!isRecord(result) || typeof result.summary !== "string" || !result.summary.trim()) {
    throw new Error("The summarizer returned an empty or invalid summary.");
  }

  return result.summary.trim();
}

