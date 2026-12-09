export const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}%`);
export const when = (iso: string) => iso.slice(0, 16).replace("T", " ");

export const ms = (n: number | null) => (n === null ? "—" : n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`);
/** One item per line, blanks dropped: how the builder takes key points, authorities and tags. */
export const lines = (v: FormDataEntryValue | null) =>
  typeof v === "string"
    ? v
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
    : [];
