import { Chart } from "./chart.ts";
import type { Interval, Note, ReplayRecord, Score, Stream } from "./types.ts";
interface PercentData {
  phrases: { start: number; end: number; notes: Note[]; weight: number; ratio: number | null }[];
  rows: ReplayRecord[];
  missing: Interval[];
}
const cache = new WeakMap<Stream, { score: Score; data: PercentData }>();
export function before<T>(items: T[], time: number, key: keyof T): number {
  let lo = 0,
    hi = items.length;
  while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (Number(items[m][key]) <= time) lo = m + 1;
    else hi = m;
  }
  return lo - 1;
}

function peakRatio(rows: ReplayRecord[], start: number, index: number) {
  let peak: number | null = null;
  for (let i = index; i >= 0 && rows[i].time >= start; i--) {
    const ratio = rows[i].phraseRatio;
    if (Number.isFinite(ratio)) peak = Math.max(peak ?? 0, ratio);
  }
  return peak;
}

export class PercentScore {
  static count(note: Interval & { rap?: boolean }, time = Infinity) {
    // 0x4A8B60: Rap counts onset targets on a 256-sample grid, not sustained pitch windows.
    if (note.rap) return Math.ceil((note.start * 22050) / 256) * 256 <= time * 22050 ? 1 : 0;
    const first = Math.floor(Math.trunc(note.start * 22050 + 511) / 512) * 512;
    const end = Math.min(
      Math.trunc(note.end * 22050),
      time === Infinity ? Infinity : Math.floor(time * 22050) + 1,
    );
    return Math.max(0, Math.ceil((end - first) / 512));
  }

  static prepare(
    score: Score | null | undefined,
    stream: Stream | null | undefined,
  ): PercentData | null {
    if (!score || !stream) return null;
    const saved = cache.get(stream);
    if (saved?.score === score) return saved.data;

    const p = Chart.prepare(score),
      rows = stream.records,
      missing = stream.missing ?? [];
    const phrases = p.lines.map((line, i) => {
      const notes = p.notes.filter((n) => line.includes(p.tokens[n.group])),
        { start, end } = p.countdowns[i];
      let index = before(rows, end, "time");
      while (index >= 0 && rows[index].time >= end) index--;
      const last = rows[index],
        unknown =
          !last ||
          last.time < start ||
          rows.at(-1)!.time < end ||
          missing.some((g) => g.start < end && g.end > last.time);
      return {
        start,
        end,
        notes,
        weight: notes.reduce((s, n) => s + PercentScore.count(n), 0),
        ratio: unknown ? peakRatio(rows, start, index) : last.phraseRatio,
      };
    });
    const data = { phrases, rows, missing };
    cache.set(stream, { score, data });
    return data;
  }

  static at(data: PercentData | null | undefined, time = Infinity) {
    if (!data) return null;
    let earned = 0,
      weight = 0;
    for (const p of data.phrases) {
      if (!p.weight || time < p.start) continue;
      let ratio = p.ratio,
        elapsed = p.weight;
      if (time < p.end) {
        const index = before(data.rows, time, "time"),
          row = data.rows[index];
        if (
          !row ||
          row.time < p.start ||
          data.rows.at(-1)!.time < time ||
          data.missing.some((g) => g.start <= time && g.end > row.time)
        )
          ratio = peakRatio(data.rows, p.start, index);
        else ratio = row.phraseRatio;
        if (ratio === null) return null;
        // Match the numerator's recorded instant; do not add unsampled future judgments between packets.
        elapsed = p.notes.reduce((s, n) => s + PercentScore.count(n, row.time), 0);
      }
      if (ratio == null || !Number.isFinite(ratio)) return null;
      if (!elapsed) continue;
      earned += Math.min(elapsed, Math.max(0, Math.min(1, ratio)) * p.weight);
      weight += elapsed;
    }
    return weight ? (100 * earned) / weight : null;
  }
}
