/** Short display name of a holding (funds have long official names). */
export function shortName(i: { ticker: string | null; name: string; kind: string }): string {
  if (i.kind !== "fondo") return i.name;
  return i.name
    .replace(/\s*\(IE\)|\s*Acc\b|\s*EUR\b|\s*clase\s+\w+|\s*Index Fund|\s*Index\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}
