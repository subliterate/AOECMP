import { parentPort, workerData } from 'node:worker_threads';
import {
  AlikeNote,
  buildSpace,
  Candidate,
  Characteristic,
  Entry,
  findGroupCandidatesSlice,
  findGroups,
  Group,
  GroupOptions,
  Space,
  splitIntoTiers,
  Unit,
  Value,
  Weighted,
} from './lineup';
import type { OpenRouterModel } from './openrouter';

export interface SerializedChar {
  key: string;
  kind: 'number' | 'category';
  unit: Unit;
  log: boolean;
  about: string;
}

export interface SerializedEntry {
  id: string;
  values: [string, Value][];
}

export interface LineupWorkerInit {
  entries: SerializedEntry[];
  chars: SerializedChar[];
  opts: GroupOptions;
}

export interface CompactGroup {
  memberIds: string[];
  score: number;
  spreads: number[];
  alike: AlikeNote[];
}

export interface CompactGroupResult {
  groups: CompactGroup[];
  poolSize: number;
  dropped: Space['dropped'];
  possible: number;
}

export interface CompactTierResult {
  tiers: CompactGroup[];
  leftOutIds: string[];
  poolSize: number;
  dropped: Space['dropped'];
}

export type LineupWorkerRequest =
  | { type: 'combo'; id: number; by: Weighted[] }
  | { type: 'combo-tiers'; id: number; by: Weighted[] }
  | { type: 'slice'; id: number; stride: number; offset: number }
  | { type: 'shutdown' };

export type LineupWorkerResponse =
  | { type: 'combo-result'; id: number; result: CompactGroupResult }
  | { type: 'combo-tiers-result'; id: number; result: CompactTierResult }
  | { type: 'slice-result'; id: number; candidates: Candidate[] }
  | { type: 'error'; id: number; message: string };

const init = workerData as LineupWorkerInit;
const dummyModel = { id: '' } as OpenRouterModel;
const entries: Entry[] = init.entries.map((e) => ({
  id: e.id,
  model: dummyModel,
  values: new Map(e.values),
  unplayable: null,
}));
const chars = new Map<string, Characteristic>(
  init.chars.map((c) => [c.key, { ...c, get: () => null }])
);
const opts = init.opts;
let cachedSpace: Space | null = null;

function compactGroup(g: Group): CompactGroup {
  return {
    memberIds: g.members.map((m) => m.id),
    score: g.score,
    spreads: g.spreads,
    alike: g.alike,
  };
}

parentPort!.on('message', (msg: LineupWorkerRequest) => {
  if (msg.type === 'shutdown') {
    parentPort!.close();
    return;
  }
  try {
    if (msg.type === 'combo') {
      const res = findGroups(entries, chars, { ...opts, by: msg.by });
      parentPort!.postMessage({
        type: 'combo-result',
        id: msg.id,
        result: {
          groups: res.groups.map(compactGroup),
          poolSize: res.poolSize,
          dropped: res.dropped,
          possible: res.possible,
        },
      } satisfies LineupWorkerResponse);
    } else if (msg.type === 'combo-tiers') {
      const res = splitIntoTiers(entries, chars, { ...opts, by: msg.by });
      parentPort!.postMessage({
        type: 'combo-tiers-result',
        id: msg.id,
        result: {
          tiers: res.tiers.map(compactGroup),
          leftOutIds: res.leftOut.map((e) => e.id),
          poolSize: res.poolSize,
          dropped: res.dropped,
        },
      } satisfies LineupWorkerResponse);
    } else if (msg.type === 'slice') {
      if (!cachedSpace) cachedSpace = buildSpace(entries, chars, opts);
      const candidates = findGroupCandidatesSlice(cachedSpace, msg.stride, msg.offset);
      parentPort!.postMessage({
        type: 'slice-result',
        id: msg.id,
        candidates,
      } satisfies LineupWorkerResponse);
    }
  } catch (e) {
    parentPort!.postMessage({
      type: 'error',
      id: msg.id,
      message: e instanceof Error ? e.message : String(e),
    } satisfies LineupWorkerResponse);
  }
});
