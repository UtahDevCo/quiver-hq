export type KeepFor = 'day' | 'week' | 'month' | 'year';

export const KEEP_CHOICES: Array<{ id: KeepFor; label: string }> = [
  { id: 'day', label: 'A day' },
  { id: 'week', label: 'A week' },
  { id: 'month', label: 'A month' },
  { id: 'year', label: 'A year' },
];

export function keptUntil(from: Date, choice: KeepFor): Date {
  const end = new Date(from);
  if (choice === 'day') end.setDate(end.getDate() + 1);
  if (choice === 'week') end.setDate(end.getDate() + 7);
  if (choice === 'month' || choice === 'year') {
    const day = end.getDate();
    end.setMonth(end.getMonth() + (choice === 'month' ? 1 : 12));
    // January 31 plus a month lands in March. Step back to the end of February.
    if (end.getDate() !== day) end.setDate(0);
  }
  return end;
}

export function sizeLabel(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function dateLabel(iso: string): string {
  const date = new Date(iso);
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year });
}
