export interface Note {
  id: string;
  content: string;
  order: number;
  createdAt: string;
}

export interface NotesState {
  version: 1;
  nextOrder: number;
  notes: Note[];
}

