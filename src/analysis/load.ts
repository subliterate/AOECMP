import { parseSavedMatch, SavedMatchSummary } from '../bench/replay';
import { EXTRACT_VERSION, GameRecord } from './extract';

export interface MatchFile {
  name: string;
  /** Tells apart two versions of a file with the same name */
  stamp: string;
  /** Added by hand, rather than found in bench-results */
  uploaded: boolean;
  read: () => Promise<string>;
}

/** Matches saved by `npm run bench`; empty when the server does not offer them, as in a static build */
export async function listSavedMatches(): Promise<MatchFile[]> {
  try {
    const list: SavedMatchSummary[] = await (await fetch('/bench-results/index.json', { cache: 'no-store' })).json();
    return list.map((m) => ({
      name: m.file,
      stamp: m.savedAt,
      uploaded: false,
      read: async () => {
        const res = await fetch(`/bench-results/${encodeURIComponent(m.file)}`);
        if (!res.ok) throw new Error(`Could not open ${m.file}`);
        return res.text();
      },
    }));
  } catch {
    return [];
  }
}

export const fromUpload = (f: File): MatchFile => ({ name: f.name, stamp: `${f.size}-${f.lastModified}`, uploaded: true, read: () => f.text() });

/* Replaying a match takes a second or two, so finished work is kept in the browser. */
const STORE = 'games';

function openCache(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('aoecmp-analysis', 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null); // Private browsing: work without a cache
    } catch {
      resolve(null);
    }
  });
}

const settled = <T>(req: IDBRequest<T>) =>
  new Promise<T | undefined>((resolve) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(undefined);
  });

export interface LoadProgress {
  done: number;
  total: number;
  games: GameRecord[];
  failed: { name: string; error: string }[];
}

/** Work through the files in background workers, reporting after each one. Returns a cancel function. */
export function loadGames(files: MatchFile[], onProgress: (p: LoadProgress) => void): () => void {
  let cancelled = false;
  const workers: Worker[] = [];
  const games = new Map<string, GameRecord>();
  const failed: LoadProgress['failed'] = [];
  let done = 0;
  const report = () => {
    if (cancelled) return;
    onProgress({ done, total: files.length, games: [...games.values()].sort((a, b) => a.savedAt.localeCompare(b.savedAt)), failed: [...failed] });
  };

  void (async () => {
    const cache = await openCache();
    const todo: MatchFile[] = [];
    const key = (f: MatchFile) => `${EXTRACT_VERSION}|${f.name}|${f.stamp}`;
    for (const f of files) {
      const hit = cache && (await settled<GameRecord>(cache.transaction(STORE).objectStore(STORE).get(key(f))));
      if (hit) {
        games.set(f.name, hit);
        done++;
      } else todo.push(f);
    }
    report();

    const lane = async () => {
      let worker: Worker | null = null;
      while (todo.length > 0 && !cancelled) {
        const file = todo.shift()!;
        try {
          const text = await file.read();
          parseSavedMatch(text); // Explains files that are something else
          if (cancelled) break;
          if (!worker) {
            worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
            workers.push(worker);
          }
          const w = worker;
          const game = await new Promise<GameRecord>((resolve, reject) => {
            w.onmessage = (e: MessageEvent<{ game?: GameRecord; error?: string }>) =>
              e.data.game ? resolve(e.data.game) : reject(new Error(e.data.error));
            w.onerror = (e) => reject(new Error(e.message || 'The background worker failed'));
            w.postMessage({ file: file.name, text });
          });
          games.set(file.name, game);
          cache?.transaction(STORE, 'readwrite').objectStore(STORE).put(game, key(file));
        } catch (e) {
          failed.push({ name: file.name, error: e instanceof Error ? e.message : String(e) });
        }
        done++;
        report();
      }
      worker?.terminate();
    };
    // Leave a core free, so the page stays responsive
    const lanes = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
    await Promise.all(Array.from({ length: lanes }, lane));
    cache?.close();
  })();

  return () => {
    cancelled = true;
    workers.forEach((w) => w.terminate());
  };
}
