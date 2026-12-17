import { remote, type StoryboardNote } from './remote';

export const noteKey = (id: string, userId?: string) => `mow.storyboard.v1.${userId ?? 'local'}.${id}`;
export const unsavedNoteKey = (slot: string, userId?: string) => noteKey(`draft:${slot}`, userId);
export const emptyNote: StoryboardNote = { body: '', version: 0 };

export function readNote(key: string): StoryboardNote | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as StoryboardNote | null;
    if (value && typeof value.body === 'string' && Number.isInteger(value.version)) return value;
  } catch { /* Keep the editor usable without browser storage. */ }
}

export function removeLocalStoryboard(id: string, userId?: string) {
  const key = noteKey(id, userId);
  try { localStorage.removeItem(key); localStorage.removeItem(`${key}.draft`); localStorage.removeItem(unsavedNoteKey(id, userId)); } catch { /* Storage is unavailable. */ }
}

export function stageStoryboard(slot: string, id: string, userId?: string) {
  const source = unsavedNoteKey(slot, userId);
  const savedKey = noteKey(id, userId);
  const draftKey = `${savedKey}.draft`;
  try {
    const temp = readNote(source);
    if (!temp?.body || readNote(draftKey)) return;
    const pending = { body: temp.body, version: 0 };
    const target = userId || readNote(savedKey) ? draftKey : savedKey;
    localStorage.setItem(target, JSON.stringify(target === savedKey ? { ...pending, version: 1 } : pending));
    if (readNote(source)?.body === temp.body) localStorage.removeItem(source);
    return { draftKey, pending };
  } catch { /* The original temporary note remains on this browser. */ }
}

// Also runs when a queued first save succeeds away from the editing screen.
export async function attachStoryboard(slot: string, id: string, userId: string) {
  try {
    const staged = stageStoryboard(slot, id, userId);
    if (!staged) return;
    const { draftKey, pending } = staged;
    await remote.saveStoryboard(userId, id, pending, AbortSignal.timeout(4500));
    const current = readNote(draftKey);
    if (current?.body === pending.body && current.version === pending.version) localStorage.removeItem(draftKey);
  } catch { /* The temporary or attached draft remains available on this browser. */ }
}
