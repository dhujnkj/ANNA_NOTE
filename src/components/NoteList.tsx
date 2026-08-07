import type { Note } from "../types/note";

interface NoteListProps {
  notes: Note[];
  deletingID: string | null;
  onDelete(noteID: string): Promise<void>;
}

export function NoteList({ notes, deletingID, onDelete }: NoteListProps) {
  if (notes.length === 0) {
    return <p className="empty-state">No notes yet. Add one above.</p>;
  }

  return (
    <ol className="note-list">
      {notes.map((note) => (
        <li className="note-card" key={note.id} value={note.order}>
          <div>
            <span className="note-card__order">#{note.order}</span>
            <p>{note.content}</p>
          </div>
          <button
            className="button--danger"
            type="button"
            disabled={deletingID !== null}
            onClick={() => void onDelete(note.id)}
            aria-label={`Delete note ${note.order}`}
          >
            {deletingID === note.id ? "Deleting…" : "Delete"}
          </button>
        </li>
      ))}
    </ol>
  );
}

