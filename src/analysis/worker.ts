import { extractGame } from './extract';

self.onmessage = (e: MessageEvent<{ file: string; text: string }>) => {
  const { file, text } = e.data;
  try {
    self.postMessage({ game: extractGame(file, JSON.parse(text)) });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
