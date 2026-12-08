import { PercentScore } from "@srp/core";
import type {
  GroupSettlement,
  PlayerSettlement,
  Replay,
  Score,
  Settlement,
  Stream,
} from "@srp/core";
type ImageRow = [
  file: (typeof duetImages)[number] | "complete_sign",
  x: number,
  y: number,
  width: number,
  height: number,
];
type NumberRow = [
  value: string | number,
  key: keyof typeof atlases,
  x: number,
  y: number,
  align: "left" | "center" | "right",
];
export type FieldKey = (typeof fields)[number][0];
const fields = [
  ["combo", "Combo", 166, 59],
  ["perfect", "Perfect", 166, 92],
  ["great", "Great", 166, 125],
  ["good", "Good", 410, 59],
  ["poor", "Poor", 410, 92],
  ["miss", "Miss", 410, 125],
  ["basic", "基本得分", 701, 67],
  ["item", "道具得分", 701, 106],
  ["coefficient", "系数", 926, 86],
  ["judge", "评审评分", 946, 110],
  ["completion", "完成度", 525, 147],
  ["total", "总分", 870, 158],
] as const;
const display = (p: PlayerSettlement, key: FieldKey) =>
  p[key] === null ? "—" : String(p[key]) + (key === "completion" ? "%" : "");
// Remaster rule, not the unconfirmed native TV formula.
function tvPercent(stream: Stream | undefined, score: Score | null) {
  return PercentScore.at(PercentScore.prepare(score, stream));
}
const atlases = {
  small: ["xiaoshuzi", 13, 16, 10],
  basic: ["jibendefen", 24, 27, 10],
  item: ["daojudefen", 24, 27, 12],
  coefficient: ["xishudefen", 24, 27, 12],
  total: ["zuizhongdefen", 32, 37, 10],
  completion: ["complete_num", 19, 25, 10],
  tv: ["jiesuanshuzitv", 42, 55, 12],
  groupCount: ["hezuoshuzi", 8, 11, 10],
  groupBasic: ["hezuojiben", 13, 16, 10],
} as const;
// Native italic glyphs cross the 8px advance; split along their slanted gutters, not equal cells.
const countTop = [0, 8, 16, 25, 33, 41, 50, 56, 64, 72, 80],
  countBottom = [0, 8, 16, 24, 32, 40, 48, 56, 62, 71, 80];
const countEdge = (i: number, y: number) =>
  Math.round(countTop[i] + ((countBottom[i] - countTop[i]) * y) / 10);
const duetImages = [
  "hezuojiesuan",
  "jiesuanqinglv",
  "xiaoyouxibaifenbi",
  "moqi01",
  "moqi02",
  "moqi03",
  "moqi04",
  "moqi05",
  "moqi06",
  "moqi07",
  "moqi08",
  "moqi09",
  "pingjia",
  "e1",
  "d1",
  "c1",
  "b1",
  "a1",
  "s1",
  "bronze",
  "silver",
  "gold",
  "superstar",
  "sc1",
  "sp1",
  "ss1",
  "e",
  "d",
  "c",
  "b",
  "a",
  "s",
  "sc",
  "sp",
  "ss",
] as const;
const normalRanks = [
  "e",
  "d",
  "c",
  "b",
  "a",
  "s",
  "bronze",
  "silver",
  "gold",
  "superstar",
  "sc",
  "sp",
  "ss",
] as const;
const rankImage = (p: PlayerSettlement) =>
  normalRanks.find((rank) => rank === p.rank?.toLowerCase()) ?? null;
const relayRanks = [
  "e1",
  "d1",
  "c1",
  "b1",
  "a1",
  "s1",
  "bronze",
  "silver",
  "gold",
  "superstar",
  "sc1",
  "sp1",
  "ss1",
] as const;
function groupImages(data: Settlement): ImageRow[] {
  const rows: ImageRow[] = [["complete_sign", 877, 25, 19, 25]];
  if (data.kind === "survival") return rows;
  if (data.kind === "duet")
    return [
      ...rows,
      ["jiesuanqinglv", 144, 209, 292, 47],
      [rapportImage(data.group!.rapport), 726.5, 193, 157, 62],
      ["xiaoyouxibaifenbi", 314, 225, 12, 17],
    ];
  rows.push(["pingjia", 725, 79, 138, 138]);
  const rank = data.group!.rank!,
    file = relayRanks[rank];
  if (file) {
    const w = rank >= 6 && rank <= 9 ? 172 : 161,
      h = rank >= 6 && rank <= 9 ? 97 : 64;
    rows.push([file, 795 - w / 2, 146 - h / 2, w, h]);
  }
  return rows;
}
function rapportImage(value: number) {
  const index = [30, 50, 70, 75, 80, 90, 94, 97, 100].findIndex((limit) => value <= limit);
  return `moqi${String(index < 0 ? 1 : index + 1).padStart(2, "0")}` as `moqi0${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;
}
function duetNumbers(group: GroupSettlement, relay: boolean | "survival" = false) {
  const rows = group.judgements.flatMap((p, i) =>
    (["perfect", "great", "good", "poor", "miss"] as const).map((key, j): NumberRow => [
      p[key],
      "groupCount",
      322 + 80 * j,
      137 + 30 * i,
      "center",
    ]),
  );
  for (const [key, x, y] of [
    ["combo", 280, 194],
    ["basic", 451, 194],
    ["item", 584, 194],
    ["coefficient", 664, 194],
    ["judge", 664, 214],
    ["hearts", 406, 222],
    ["bolts", 406, 247],
  ] as const)
    if (!relay || (key !== "hearts" && key !== "bolts"))
      rows.push([group[key] ?? "—", "groupBasic", x, y, "center"]);
  if (!relay) rows.push([group.miniCompletion, "groupBasic", 314, 227, "right"]);
  rows.push(
    [group.completion, "completion", 871, 25, "right"],
    [group.total, "total", 900, 260, "right"],
  );
  return rows;
}
function duetText(group: GroupSettlement, names: string[], relay: boolean | "survival" = false) {
  return (
    group.judgements
      .map(
        (p, i) =>
          `${names[i + 1] || `结算槽 ${i + 1}`}：` +
          (["perfect", "great", "good", "poor", "miss"] as const)
            .map((k) => `${k} ${p[k]}`)
            .join(" · "),
      )
      .join("；") +
    `；最大 Combo ${group.combo} · 基本得分 ${group.basic} · 道具得分 ${group.item} · 系数 ${group.coefficient ?? "—"} · 评审评分 ${group.judge} · 总分 ${group.total} · 完成度 ${group.completion}%` +
    (relay === "survival"
      ? ""
      : relay
        ? ` · 接唱评价 ${relayRanks[group.rank!] ?? group.rank}`
        : ` · 小游戏完成度 ${group.miniCompletion}% · 爱心 ${group.hearts} · 闪电 ${group.bolts} · 默契 ${group.rapport}`)
  );
}
function canvasHeightRatio(replay: Replay, panel: "normal" | "tv" = "normal") {
  if (["duet", "relay", "survival"].includes(replay.metadata.settlement?.kind)) return 307 / 923;
  if (panel === "tv") return 261 / 1024;
  const count =
    replay.metadata.settlement?.players?.slice(
      0,
      replay.metadata.names[2] || replay.streams.length > 1 ? 2 : 1,
    ).length || 1;
  return (count * 188) / 1001;
}

export {
  fields,
  atlases,
  countEdge,
  duetImages,
  groupImages,
  duetNumbers,
  duetText,
  rankImage,
  display,
  tvPercent,
  canvasHeightRatio,
};
