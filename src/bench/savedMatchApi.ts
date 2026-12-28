/** True when running under `npm run dev` where the local delete middleware is active. */
export const canDeleteSavedMatches = import.meta.env.DEV;

/** Deletes a saved match file from `bench-results/` via the Vite dev server and rebuilds `index.json`. */
export async function deleteSavedMatch(file: string): Promise<{ deleted: string; remaining: number }> {
  const res = await fetch(`/api/bench-results/${encodeURIComponent(file)}`, { method: 'DELETE' });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      body?.error ??
        `Could not delete ${file} (HTTP ${res.status}). Deleting saved matches from the webpage requires "npm run dev".`
    );
  }
  return { deleted: body?.deleted ?? file, remaining: body?.remaining ?? 0 };
}
