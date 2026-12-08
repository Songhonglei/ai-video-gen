export const editFields = {description: '画面描述', notes: '画面备注', narration: '旁白'} as const;
export type Field = keyof typeof editFields;
export type Form = Record<Field, string>;
export type LocalEdit = {base: Form; changes: Partial<Form>};

export function updateEdit(previous: LocalEdit | undefined, source: Form, field: Field, value: string) {
  const changes = {...previous?.changes};
  const base = {...(previous?.base ?? source)};
  if (!(field in changes)) base[field] = source[field];
  if (value === source[field]) delete changes[field];
  else changes[field] = value;
  return Object.keys(changes).length > 0 ? {base, changes} : undefined;
}

export function conflictingFields(edit: LocalEdit | undefined, source: Form) {
  return (Object.keys(edit?.changes ?? {}) as Field[]).filter(field =>
    edit?.base[field] !== source[field] && edit?.changes[field] !== source[field]);
}

type StorageName = 'localStorage' | 'sessionStorage';

export function readStorage<T>(storage: StorageName, key: string, fallback: T): T {
  try {
    return JSON.parse(window[storage].getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeStorage(storage: StorageName, key: string, value: unknown) {
  try {
    window[storage].setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function readLocal<T>(key: string, fallback: T) {
  return readStorage('localStorage', key, fallback);
}

export function writeLocal(key: string, value: unknown) {
  return writeStorage('localStorage', key, value);
}
