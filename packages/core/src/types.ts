export type Bytes = Uint8Array<ArrayBuffer>;
export interface Interval {
  start: number;
  end: number;
}
export interface MidiEvent {
  track: number;
  tick: number;
  time: number;
  status: number;
  kind: number | null;
  data: number[];
  text: string;
}
export interface Note extends Interval {
  track: number;
  pitch: number;
  velocity: number;
}
export interface MidiScore {
  format: number;
  division: number;
  tracks: {
    index: number;
    name: string;
    events: number;
    notes: number;
    lyrics: number;
    tempos: number;
  }[];
  notes: Note[];
  lyrics: { time: number; text: string; track: number }[];
  events: MidiEvent[];
}
export interface Score extends MidiScore {
  stream: number;
  duetRoles?: number[];
  songCategory?: number | null;
}
export type EventValue = number | [number, number];
// Only protocol fields 18..22 contain float pairs; all other fields are scalar.
export type EventState = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  [number, number],
  [number, number],
  [number, number],
  [number, number],
  [number, number],
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
export type EventChange = { reset: boolean } & (
  | { field: 18 | 19 | 20 | 21 | 22; value: [number, number] }
  | {
      field:
        | 0
        | 1
        | 2
        | 3
        | 4
        | 5
        | 6
        | 7
        | 8
        | 9
        | 10
        | 11
        | 12
        | 13
        | 14
        | 15
        | 16
        | 17
        | 23
        | 24
        | 25
        | 26
        | 27
        | 28
        | 29
        | 30
        | 31
        | 32
        | 33
        | 34
        | 35
        | 36
        | 37
        | 38
        | 39
        | 40
        | 41;
      value: number;
    }
);
export interface ReplayRecord {
  clock: number;
  time: number;
  offset: number;
  checksum: number;
  changes: EventChange[];
  pitch: number;
  duetPitch: number;
  duetLevel: number;
  duetFlag: number;
  duetGrade: number;
  duetStars: number;
  target: number;
  score: number;
  category: number;
  phraseRatio: number;
  phraseScore: number;
  combo: number;
  phrase: number;
  energy: number;
  energyValue?: number;
  displayEnergy?: number;
}
export interface EventPacket {
  clock: number;
  duration: number;
  sequence: number;
  transport: string;
  optional: string[];
  records: ReplayRecord[];
}
export interface Stream {
  index: number;
  frames: number;
  packets: (EventPacket & { offset: number; frame: number })[];
  records: ReplayRecord[];
  missing: Interval[];
}
export interface AudioBlock {
  position: number;
  samples: number;
  sourceStart: number;
  decodedSamples: number;
}
export interface AudioLane {
  name: string;
  stream: number;
  lane: number;
  channels: number;
  start: number;
  gaps: number;
  shortBlocks: number;
  blocks: AudioBlock[];
  timelineSamples: number;
  samples: number;
  packetCount: number;
  declaredEnd: number;
  ogg: Bytes;
}
export interface Judgements {
  miss: number;
  poor: number;
  good: number;
  great: number;
  perfect: number;
}
export interface SettlementTotals {
  basic: number;
  item: number;
  combo: number;
  judge: number;
  coefficient: number | null;
  total: number;
  completion: number;
}
export interface PlayerSettlement extends SettlementTotals, Judgements {
  slot: number;
  raw: string;
  rank: string | null;
}
export interface GroupSettlement extends SettlementTotals {
  rapport: number;
  miniCompletion: number;
  hearts: number;
  bolts: number;
  judgements: Judgements[];
  rank?: number;
}
export interface Settlement {
  supported: boolean;
  kind: "normal" | "duet" | "relay" | "survival";
  players: PlayerSettlement[];
  group: GroupSettlement | null;
}
export interface Replay {
  metadata: {
    version: number;
    sourceVersion: number;
    size: number;
    normalizedSize: number;
    names: string[];
    songIds: number[];
    titles: string[];
    credits: string[];
    counts: number[];
    rate: number;
    clockSpeed: number;
    clockScale: number;
    settlement: Settlement;
  };
  scores: Score[];
  streams: Stream[];
  audio: AudioLane[];
  downloads: { name: string; bytes: Bytes }[];
  warnings: string[];
}
export type ParserMessage =
  | { type: "progress"; message: string }
  | { type: "result"; result: Replay }
  | { type: "error"; message: string };
