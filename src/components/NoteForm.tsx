import { FormEvent, useState } from "react";
import { MAX_NOTE_LENGTH } from "../anna/storage";

interface NoteFormProps {
  disabled: boolean;
  onAdd(content: string): Promise<void>;
}

export function NoteForm({ disabled, onAdd }: NoteFormProps) {
  const [content, setContent] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = content.trim();
    if (!normalized || disabled) {
      return;
    }

    await onAdd(normalized);
    setContent("");
  }

  return (
    <form className="note-form" onSubmit={handleSubmit}>
      <label htmlFor="note-content">New note</label>
      <div className="note-form__row">
        <input
          id="note-content"
          value={content}
          maxLength={MAX_NOTE_LENGTH}
          onChange={(event) => setContent(event.target.value)}
          placeholder="What do you want to remember?"
          disabled={disabled}
          autoComplete="off"
        />
        <button type="submit" disabled={disabled || !content.trim()}>
          Add
        </button>
      </div>
    </form>
  );
}

