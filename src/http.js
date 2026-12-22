// fetch с повторами при сетевых сбоях («fetch failed», обрыв соединения).
export async function fetchRetry(url, options = {}, tries = 3) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try {
      return await fetch(url, options.signal ? options : { ...options, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      last = e;
      if (i < tries) await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
  throw last;
}

export function describeError(e) {
  const c = e?.cause;
  return c ? `${e.message} (${c.code || c.name || ''} ${c.message || ''})`.trim() : e?.message || String(e);
}
