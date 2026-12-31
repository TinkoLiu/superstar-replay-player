import type { Note, Replay, ReplayRecord, Score, Stream } from "./types.ts";
interface Token {
  time: number;
  track: number;
  text: string;
  endLine: boolean;
  sentenceStart: boolean;
  rap: boolean;
  role?: number;
}
interface PreparedNote extends Note {
  group: number;
  role: number;
  rap: boolean;
}
type NoteGroup = PreparedNote[] & { sentenceTail?: boolean };
interface Beat {
  time: number;
  tick: number;
  tempo: number;
  unit: number;
}
interface Pulse {
  time: number;
  beat: number;
  value: number;
  speed: number;
  alpha: number;
}
interface Segment {
  part: "left" | "middle" | "right";
  x: number;
  endX: number;
  pitch: number;
  endPitch: number;
}
interface Star {
  x: number;
  pitch: number;
}
interface Tail {
  x: number;
  width: number;
}
interface Pose {
  position: number;
  angle: number;
  color: "gray" | "green" | "yellow" | "red";
}
type ChartData = ReturnType<typeof Chart.prepare>;
type MeterState =
  | Partial<Pick<ReplayRecord, "displayEnergy" | "energy" | "phraseRatio" | "duetLevel">>
  | null
  | undefined;

function scrollSpeed(data: ChartData, width: number) {
  return width * (data.songCategory === 4 ? 0.458984375 : 0.341796875);
}

const targetNotes = new WeakMap<Score, PreparedNote[]>();
const rapCache = new WeakMap<
  Stream,
  { score: Score; results: { time: number; group: number; color: number }[] }
>();

export class Chart {
  static prepare(score: Score | null | undefined) {
    const rapTracks = new Map<number, number>();
    const tokens: Token[] = (score?.events ?? [])
      .filter(
        (e) =>
          e.kind === 5 &&
          (e.text.replace(/<[^>]*>/g, "").trim() ||
            /[\r\n]/.test(e.text) ||
            /<sentence(?:@[^>]*)?>|<\/?rap>/i.test(e.text)),
      )
      .sort((a, b) => a.time - b.time)
      .map((e) => {
        // 0x6C22B0: </rap> closes after this sentence, not before its tagged word.
        let rap = rapTracks.get(e.track) ?? 0;
        if (/<sentence(?:@[^>]*)?>/i.test(e.text) && rap === 2) rap = 0;
        if (/<rap>/i.test(e.text)) rap = 1;
        if (/<\/rap>/i.test(e.text)) rap = 2;
        rapTracks.set(e.track, rap);
        return { ...e, rap: rap > 0 };
      })
      .filter(
        (e) =>
          e.text.replace(/<[^>]*>/g, "").trim() ||
          /[\r\n]/.test(e.text) ||
          /<sentence(?:@[^>]*)?>/i.test(e.text),
      )
      .map((e) => ({
        time: e.time,
        track: e.track,
        text: e.text
          .replace(/ +$/, "")
          .replace(/~$/, "-")
          .replace(/<[^>]*>/g, ""),
        endLine: /[\r\n]/.test(e.text),
        sentenceStart: /<sentence(?:@[^>]*)?>/i.test(e.text),
        rap: e.rap,
      }));
    const lines: Token[][] = [];
    let line: Token[] = [];
    for (const t of tokens) {
      if (t.sentenceStart) {
        if (line.some((t) => t.text.trim())) lines.push(line);
        line = [];
      }
      line.push(t);
      if (t.endLine) {
        if (line.some((t) => t.text.trim())) lines.push(line);
        line = [];
      }
    }
    if (line.some((t) => t.text.trim())) lines.push(line);
    lines.forEach((line, i) => line.forEach((t) => (t.role = score?.duetRoles?.[i] ?? 0)));
    const notes = (score?.notes ?? []).map((n) => {
      let token = -1;
      for (let i = 0; i < tokens.length && tokens[i].time <= n.start + 1e-6; i++)
        if (tokens[i].track === n.track && tokens[i].text.trim()) token = i;
      return {
        ...n,
        group: token,
        role: tokens[token]?.role ?? 0,
        rap: tokens[token]?.rap ?? false,
      };
    });
    let low = notes.length ? Math.min(...notes.map((n) => n.pitch)) : 60,
      high = notes.length ? Math.max(...notes.map((n) => n.pitch)) : 84;
    if (high - low < 2) {
      low--;
      high++;
    }
    const groups: NoteGroup[] = [];
    for (const n of notes) {
      const g = groups.at(-1),
        last = g?.at(-1);
      if (
        last &&
        n.group >= 0 &&
        n.group === last.group &&
        n.track === last.track &&
        n.start >= last.end
      )
        g!.push(n);
      else groups.push([n]);
    }
    // 0x689E90: trim only the last note of each lyric group, not its internal pitch changes.
    const tailTrim = Math.fround(0.04);
    for (const g of groups) {
      if (g[0].group < 0) continue;
      const last = g.at(-1)!,
        duration = last.end - tokens[g[0].group].time;
      last.end -= duration >= 2 * tailTrim ? tailTrim : duration * Math.fround(0.4);
    }
    const sentenceTracks = new Set();
    for (const token of tokens.filter((t) => t.sentenceStart)) {
      if (sentenceTracks.has(token.track)) {
        const previous = groups
          .filter((g) => g[0].track === token.track && g[0].start < token.time)
          .at(-1);
        if (previous) previous.sentenceTail = true;
      }
      sentenceTracks.add(token.track);
    }
    const lastWord = tokens.findLastIndex((t) => t.text.trim());
    const lastGroup = groups.filter((g) => lastWord >= 0 && g[0].group === lastWord).at(-1);
    const finalSentenceEnd = lastGroup ? lastGroup.at(-1)!.end : null;
    if (lastGroup) lastGroup.sentenceTail = true;
    const chorus = lines
      .filter((line) => line[0].role === 3)
      .map((line) => {
        const phraseNotes = notes.filter((n) => line.includes(tokens[n.group]));
        if (!phraseNotes.length) return null;
        const previousTail = groups
          .filter((g) => g.sentenceTail && g.at(-1)!.end <= phraseNotes[0].start)
          .at(-1);
        return {
          start: previousTail?.at(-1)!.end ?? phraseNotes[0].start,
          end: Math.max(...phraseNotes.map((n) => n.end)),
        };
      })
      .filter((p) => p !== null);
    const countdowns = lines.map((line) => {
      const words = line.filter((t) => t.text.trim()),
        phraseNotes = notes.filter((n) => line.includes(tokens[n.group]));
      return {
        start: words[0].time,
        end: Math.max(words.at(-1)!.time, ...phraseNotes.map((n) => n.end)),
        role: line[0].role,
      };
    });
    return {
      tokens,
      lines,
      notes,
      groups,
      chorus,
      countdowns,
      low,
      high,
      finalSentenceEnd,
      beats: Chart.beatMap(score),
      songCategory: score?.songCategory ?? null,
    };
  }

  static countdownAt(phrases: { start: number; end: number; role?: number }[], time: number) {
    const i = phrases.findIndex((p) => p.start > time);
    if (i < 0) return null;
    const next = phrases[i],
      previousEnd = i ? phrases[i - 1].end : 0,
      remaining = next.start - time;
    // 0x54F750: strictly >5s rest, then states 5..1 during the final five seconds.
    return next.start - previousEnd > 5 && remaining <= 5
      ? { state: Math.ceil(remaining), role: next.role }
      : null;
  }

  static dialSweep(p: number): [number, number][] {
    if (p <= 0) return [];
    if (p >= 1)
      return [
        [78, 67],
        [8, 67],
        [8, -3],
        [148, -3],
        [148, 67],
      ];
    const angle = Math.PI * p,
      points: [number, number][] = [
        [78, 67],
        [8, 67],
      ];
    if (p >= 0.25) points.push([8, -3]);
    if (p >= 0.75) points.push([148, -3]);
    points.push(
      p < 0.25
        ? [8, 67 - 70 * Math.tan(angle)]
        : p <= 0.75
          ? [78 - 70 / Math.tan(angle), -3]
          : [148, 67 + 70 * Math.tan(angle)],
    );
    return points;
  }

  static beatMap(score: Score | null | undefined): Beat[] {
    let tempo = 500000,
      numerator = 4,
      denominator = 4;
    const nodes = [{ time: 0, tick: 0, tempo, unit: 1 }];
    for (const e of (score?.events ?? [])
      .filter((e) => e.kind === 81 || e.kind === 88)
      .sort((a, b) => a.time - b.time)) {
      if (e.kind === 81) {
        const next = e.data[0] * 65536 + e.data[1] * 256 + e.data[2];
        if (next > 0) tempo = next;
      } else {
        numerator = e.data[0];
        denominator = 2 ** e.data[1];
      }
      nodes.push({
        time: e.time,
        tick: e.tick / (score!.division || 1),
        tempo,
        unit: (4 / denominator) * ([3, 6].includes(numerator) ? 3 : 1),
      });
    }
    return nodes;
  }

  static beatIndex(nodes: Beat[], time: number) {
    let node = nodes[0];
    for (const n of nodes) {
      if (n.time > time) break;
      node = n;
    }
    return Math.floor((node.tick + ((time - node.time) * 1e6) / node.tempo) / node.unit + 1e-9);
  }

  static starPulse(nodes: Beat[], time: number, previous: Pulse | null = null): Pulse {
    const initial = nodes.filter((n) => n.time === 0).at(-1)!,
      T = (initial.tempo / 1e6) * initial.unit;
    const step = (s: Pulse, t: number) => {
      const beat = Chart.beatIndex(nodes, t),
        dt = t - s.time;
      let speed = beat !== s.beat && beat % 2 === 0 ? 50 / T : s.speed,
        value = s.value + dt * speed;
      if (value > 1) {
        value = 1;
        speed = -1 / (1.8 * T);
      } else if (value < 0) {
        value = 0;
        speed = 0;
      }
      return { time: t, beat, value, speed, alpha: 0.55 + 0.35 * value };
    };
    if (previous && time >= previous.time && time - previous.time <= 0.25)
      return step(previous, time);
    // Deterministic seek reconstruction at 60 Hz; native frame scheduling is not recorded.
    let state = { time: 0, beat: Chart.beatIndex(nodes, 0), value: 0, speed: 50 / T, alpha: 0.55 };
    for (let t = 1 / 60; t < time; t += 1 / 60) state = step(state, t);
    return step(state, Math.max(0, time));
  }

  static scrollSpeed(data: ChartData, width: number) {
    return scrollSpeed(data, width);
  }

  static layout(data: ChartData, time: number, width: number) {
    const anchor = width * 0.19125,
      speed = scrollSpeed(data, width);
    return {
      anchor,
      speed,
      notes: data.notes
        .filter(
          (n) =>
            n.end >= time - anchor / speed - 0.1 &&
            n.start <= time + (width - anchor) / speed + 0.1,
        )
        .map((n) => ({
          ...n,
          x: anchor + (n.start - time) * speed,
          endX: anchor + (n.end - time) * speed,
        })),
    };
  }

  static geometry(data: ChartData, time: number, width: number) {
    const anchor = width * 0.19125,
      speed = scrollSpeed(data, width),
      { sx, sy } = Chart.viewport(width),
      height = 9 * sy,
      cap = 9 * sx;
    const x = (t: number) => anchor + (t - time) * speed,
      segments: Segment[] = [],
      stars: Star[] = [],
      tails: Tail[] = [],
      drawGroups: { role: number; star: Star; segments: Segment[]; tail: Tail | null }[] = [],
      rapBars: { group: number; role: number; x: number; tail: Tail | null }[] = [];
    for (const group of data.groups) {
      if (
        x(group.at(-1)!.end) < (-43.75 * width) / 1024 ||
        x(group[0].start) > width + (43.75 * width) / 1024
      )
        continue;
      // 0x69F910 draws sentence tails after both Rap and pitched-note branches.
      const tail = group.sentenceTail ? { x: x(group.at(-1)!.end), width: 12 * sx } : null;
      if (tail) tails.push(tail);
      if (group[0].rap) {
        rapBars.push({ group: group[0].group, role: group[0].role, x: x(group[0].start), tail });
        continue;
      }
      const firstSegment = segments.length;
      const caps = group.map(() => cap); // 0x6A0290 keeps fixed caps even when the middle runs backwards.
      stars.push({ x: x(group[0].start), pitch: group[0].pitch });
      segments.push({
        part: "left",
        x: x(group[0].start),
        endX: x(group[0].start) + caps[0],
        pitch: group[0].pitch,
        endPitch: group[0].pitch,
      });
      group.forEach((n, i) => {
        segments.push({
          part: "middle",
          x: x(n.start) + caps[i],
          endX: x(n.end) - caps[i],
          pitch: n.pitch,
          endPitch: n.pitch,
        });
        const next = group[i + 1];
        if (next)
          segments.push({
            part: "middle",
            x: x(n.end) - caps[i],
            endX: x(next.start) + caps[i + 1],
            pitch: n.pitch,
            endPitch: next.pitch,
          });
      });
      const last = group.at(-1)!;
      segments.push({
        part: "right",
        x: x(last.end) - caps.at(-1)!,
        endX: x(last.end),
        pitch: last.pitch,
        endPitch: last.pitch,
      });
      drawGroups.push({
        role: group[0].role,
        star: stars.at(-1)!,
        segments: segments.slice(firstSegment),
        tail,
      });
    }
    return { anchor, height, segments, stars, tails, drawGroups, rapBars };
  }

  // User-selected virtual full viewport; the cropped canvas height never determines sy.
  static viewport(width: number) {
    return { sx: width / 1024, sy: (width * 9) / 16 / 768 };
  }

  static spriteSizes(width: number, duet = false) {
    const { sx: k, sy } = Chart.viewport(width),
      cursorScale = k * (duet ? 0.7 : 1);
    return {
      star: { width: 87.5 * k, height: 65 * sy },
      cursor: {
        x: -51.2 * cursorScale,
        y: -8.64 * cursorScale,
        width: 51.2 * cursorScale,
        height: 17.28 * cursorScale,
      },
      font: 24 * k,
    };
  }

  static lyricLayout(
    data: ChartData,
    time: number,
    width: number,
    measure: (text: string) => number,
  ) {
    const anchor = width * 0.19125,
      speed = scrollSpeed(data, width);
    const current = data.tokens.filter((t) => t.time <= time && t.text.trim()).at(-1);
    return data.tokens
      .map((t) => ({
        ...t,
        active: t === current,
        text: t.text.replace(/[\r\n]/g, ""),
        x: anchor + (t.time - time) * speed,
      }))
      .filter((t) => t.text.trim() && t.x + measure(t.text) >= 0 && t.x <= width);
  }

  static cursorStep(
    previous: Pose | null,
    {
      pitch,
      target,
      category,
      scoring = !!target,
    }: { pitch?: number; target?: number; category?: number; scoring?: boolean },
    low: number,
    high: number,
    dt: number,
    reset = false,
    pitchSpan = 1,
  ): Pose | null {
    if (!pitch) return null;
    const shown = Math.max(low, Math.min(high, category === 0 && target ? target : pitch)),
      goal = (shown - low) / (high - low);
    let position = goal;
    if (previous && !reset) {
      let delta = (goal - previous.position) * pitchSpan;
      if (Math.abs(delta) > 0 && Math.abs(delta) < 0.01) delta = Math.sign(delta) * 0.04;
      position = previous.position + (delta * Math.min(dt * 30, 1)) / pitchSpan;
      position = delta > 0 ? Math.min(position, goal) : Math.max(position, goal);
    }
    const angle = target ? (target - shown) * 0.1 * Math.min(dt * 15, 1) : 0;
    return {
      position,
      angle,
      color: !scoring ? "gray" : category === 0 ? "green" : category === 1 ? "yellow" : "red",
    };
  }

  static lineAt(data: ChartData, time: number) {
    let result = data.lines[0] ?? [];
    for (const line of data.lines) {
      if (line[0].time > time) break;
      result = line;
    }
    return result;
  }

  static prepareEnergy(records: ReplayRecord[]) {
    let energy = 50,
      displayEnergy = 50,
      skippedZero = false;
    return records.map((r) => {
      for (const c of r.changes) {
        if (c.field !== 6) continue;
        const changed = c.value !== energy;
        energy = c.value;
        if (energy === 0 && !skippedZero) {
          skippedZero = true;
          continue;
        }
        if (changed) displayEnergy = energy;
      }
      return { ...r, energyValue: energy, displayEnergy };
    });
  }

  static rapAt(score: Score | null | undefined, stream: Stream | undefined, time: number) {
    if (!score || !stream) return {} as Record<number, number>;
    let saved = rapCache.get(stream);
    if (saved?.score !== score) {
      const data = Chart.prepare(score),
        words = data.tokens.filter((t) => t.text.trim()),
        results: { time: number; group: number; color: number }[] = [];
      let previous = 65535;
      for (const row of stream.records) {
        const value = row.changes.findLast((c) => c.field === 31)?.value;
        if (typeof value !== "number" || value === previous) continue;
        previous = value;
        // 0x689B00 selects the next sentence as soon as the previous tail ends.
        const phrase = data.countdowns.findIndex((p) => row.time <= p.end),
          first =
            phrase < 0
              ? words.length
              : words.indexOf(data.lines[phrase].find((t) => t.text.trim())!),
          count = value & 255,
          bits = value >>> 8;
        if (count === 255 && bits === 255) continue;
        const start = first + (count === 255 ? -4 : count - 3);
        for (let i = 0; i < 4; i++) {
          const result = (bits >>> (2 * (3 - i))) & 3,
            group = data.tokens.indexOf(words[start + i]);
          if (result !== 3 && data.tokens[group]?.rap)
            results.push({ time: row.time, group, color: [2, 4, 1][result] });
        }
      }
      saved = { score, results };
      rapCache.set(stream, saved);
    }
    const colors: Record<number, number> = {};
    for (const r of saved.results) {
      if (r.time > time) break;
      colors[r.group] = r.color;
    }
    return colors;
  }

  static targetAt(score: Score | null | undefined, time: number) {
    if (!score) return 0;
    if (!targetNotes.has(score)) targetNotes.set(score, Chart.prepare(score).notes);
    const active = targetNotes.get(score)!.filter((n) => !n.rap && n.start < time && time < n.end);
    return active.length && active.every((n) => n.pitch === active[0].pitch) ? active[0].pitch : 0;
  }

  static canUseTV(replay: Replay | null | undefined) {
    return (
      !!replay &&
      !replay.streams.some((s) => s.records.some((r) => r.changes.some((c) => c.field === 40)))
    );
  }

  static progressBounds(panel: "normal" | "tv", duet = false) {
    return !duet && panel === "tv" ? { x: 100, y: 115, width: 825 } : { x: 13, y: 115, width: 993 };
  }

  static settleFinalSentence<T extends { phraseRatio: number } | null | undefined>(
    state: T,
    time: number,
    end: number | null,
  ): T {
    // Replay settlement reads recorded results; only the displayed phrase accumulator resets.
    return state && end !== null && time >= end ? { ...state, phraseRatio: 0 } : state;
  }

  static meters(state: MeterState, time: number, duration: number) {
    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    return {
      energy: clamp((state?.displayEnergy ?? state?.energy ?? 50) / 100),
      phrase: clamp(state?.phraseRatio ?? 0),
      song: clamp(duration ? time / duration : 0),
    };
  }

  static isDuet(score: Score | null | undefined, stream: Stream | undefined) {
    return (
      !!score?.duetRoles?.length ||
      (stream?.records.some((r) => r.changes.some((c) => c.field === 40)) ?? false)
    );
  }

  static duetOrderFlip(replay: Replay | null | undefined) {
    // 0x414BD0/0x415EF0 save character+60 at normalized appearance+9; 0x54C100 sorts players.
    const first = replay?.downloads.find((d) => d.name === "appearance-0.bin")?.bytes[9],
      second = replay?.downloads.find((d) => d.name === "appearance-1.bin")?.bytes[9];
    return first !== undefined && first !== 0 && second === 0;
  }

  static duetMeters(state: MeterState, role: number, flip = false) {
    const primary = Math.max(0, Math.min(1, state?.phraseRatio ?? 0)),
      secondary = role === 3 ? Math.max(0, Math.min(1, state?.duetLevel ?? 0)) : 0;
    // 0x557490: default file replay routes chorus like role 2; pitch cursors use a different branch.
    const left = role === 1 ? primary : role ? secondary : 0,
      right = role === 1 ? secondary : role ? primary : 0;
    return flip ? { left: right, right: left } : { left, right };
  }

  // 0x54FB80: GBK title >28 bytes is shortened to <=25 bytes before centering.
  static songCaption(artist: string, title: string | null | undefined) {
    const chars = Array.from(`${artist} -- ${title ?? ""}`),
      bytes = (ch: string) => (ch.charCodeAt(0) < 128 || ch === "€" ? 1 : 2);
    if (chars.reduce((n, ch) => n + bytes(ch), 0) <= 28) return chars.join("");
    let used = 0,
      result = "";
    for (const ch of chars) {
      if (used + bytes(ch) > 25) break;
      used += bytes(ch);
      result += ch;
    }
    return result + "...";
  }
}
