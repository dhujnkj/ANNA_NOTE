import { useEffect, useRef, useState } from "react";
import { addNote, deleteNote, loadNotesState } from "./anna/storage";
import { summarizeNotes } from "./anna/tools";
import { NoteForm } from "./components/NoteForm";
import { NoteList } from "./components/NoteList";
import { SummaryPanel } from "./components/SummaryPanel";
import type { Note } from "./types/note";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function App() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [mutationPending, setMutationPending] = useState(false);
  const [deletingID, setDeletingID] = useState<string | null>(null);
  const [notesError, setNotesError] = useState("");
  const [summary, setSummary] = useState("");
  const [summaryError, setSummaryError] = useState("");
  const [summaryLoading, setSummaryLoading] = useState(false);
  const summaryRequestID = useRef(0);

  function invalidateSummary() {
    summaryRequestID.current += 1;
    setSummary("");
    setSummaryError("");
    setSummaryLoading(false);
  }

  useEffect(() => {
    let active = true;
    void loadNotesState()
      .then((state) => {
        if (active) {
          setNotes(state.notes);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setNotesError(errorMessage(error));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleAdd(content: string) {
    setMutationPending(true);
    setNotesError("");
    try {
      const state = await addNote(content);
      setNotes(state.notes);
      invalidateSummary();
    } catch (error) {
      setNotesError(errorMessage(error));
      throw error;
    } finally {
      setMutationPending(false);
    }
  }

  async function handleDelete(noteID: string) {
    setDeletingID(noteID);
    setNotesError("");
    try {
      const state = await deleteNote(noteID);
      setNotes(state.notes);
      invalidateSummary();
    } catch (error) {
      setNotesError(errorMessage(error));
    } finally {
      setDeletingID(null);
    }
  }

  async function handleSummarize() {
    const requestID = summaryRequestID.current + 1;
    summaryRequestID.current = requestID;
    setSummaryLoading(true);
    setSummaryError("");
    try {
      const nextSummary = await summarizeNotes(notes);
      if (summaryRequestID.current === requestID) {
        setSummary(nextSummary);
      }
    } catch (error) {
      if (summaryRequestID.current === requestID) {
        setSummaryError(errorMessage(error));
      }
    } finally {
      if (summaryRequestID.current === requestID) {
        setSummaryLoading(false);
      }
    }
  }

  return (
    <main className="app-shell">
      <header className="hero">
        <p className="eyebrow">Anna App</p>
        <h1>Mini Notes</h1>
        <p>Capture the small things, then borrow the host LLM for the big picture.</p>
      </header>

      <section className="notes-panel" aria-labelledby="notes-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Anna storage</p>
            <h2 id="notes-heading">Notes</h2>
          </div>
          <span className="count-badge">{notes.length}</span>
        </div>

        <NoteForm disabled={loading || mutationPending} onAdd={handleAdd} />
        {notesError ? <p className="error-message">{notesError}</p> : null}
        {loading ? (
          <p className="empty-state">Connecting to Anna Runtime…</p>
        ) : (
          <NoteList
            notes={notes}
            deletingID={deletingID}
            onDelete={handleDelete}
          />
        )}
      </section>

      <SummaryPanel
        summary={summary}
        error={summaryError}
        loading={summaryLoading}
        disabled={loading || notes.length === 0}
        onSummarize={handleSummarize}
      />
    </main>
  );
}
