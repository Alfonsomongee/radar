// Sell episodes (docs/ANALYZER.md §7): the independent unit of the VENDER contrast. Consecutive VENDER
// analyses of the same position are ONE episode, measured from its first VENDER. It ends when the
// verdict goes back to MANTENER or the position is closed; a later VENDER opens a new one. REDUCIR and
// VIGILAR in between neither close nor duplicate it. Analyses are still stored one by one; only the
// count groups by episode. Pure.

export type AnalysisPoint = { position: string; date: string; verdict: string };
export type SellEpisode = { position: string; start: string; end: string | null; analyses: number };

/**
 * `verdict` defaults to VENDER (the contrast); REDUCIR episodes are reported with the same criterion.
 * `closedOn`: date each position was closed (balance reached 0), if it was. An episode that is still
 * open at the end has `end = null`.
 */
export function sellEpisodes(analyses: AnalysisPoint[], closedOn: ReadonlyMap<string, string> = new Map(), verdict = "VENDER"): SellEpisode[] {
  const byPos = new Map<string, AnalysisPoint[]>();
  for (const a of analyses) byPos.set(a.position, [...(byPos.get(a.position) ?? []), a]);
  const out: SellEpisode[] = [];
  for (const [position, list] of byPos) {
    const closed = closedOn.get(position) ?? null;
    let cur: SellEpisode | null = null;
    for (const a of [...list].sort((x, y) => x.date.localeCompare(y.date))) {
      if (cur && closed !== null && a.date > closed) {
        cur.end = closed;
        out.push(cur);
        cur = null;
      }
      if (closed !== null && a.date > closed) continue; // analyses after the position was closed are not part of any episode
      if (a.verdict === verdict) {
        if (cur) cur.analyses++;
        else cur = { position, start: a.date, end: null, analyses: 1 };
      } else if (a.verdict === "MANTENER" && cur) {
        cur.end = a.date;
        out.push(cur);
        cur = null;
      }
    }
    if (cur) {
      if (closed !== null) cur.end = closed;
      out.push(cur);
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.position.localeCompare(b.position));
}
