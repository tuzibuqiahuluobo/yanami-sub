import type { LinkVideoFormat } from "./types";

type Probe = {expires: number; result: Promise<LinkVideoFormat[]>};
export function createProbeCache(inspect: (url: string) => Promise<LinkVideoFormat[]>) {
  const cache = new Map<string, Probe>();
  return (url: string) => {
    const now = Date.now();
    for (const [key, item] of cache) if (item.expires <= now) cache.delete(key);
    const existing = cache.get(url);
    if (existing) return existing.result;
    const result = Promise.resolve().then(() => inspect(url)).then(formats => {
      const item = cache.get(url);
      if (item) item.expires = Date.now() + 300_000;
      if (cache.size > 64) for (const [key, entry] of cache) {
        if (Number.isFinite(entry.expires)) cache.delete(key);
        if (cache.size <= 64) break;
      }
      return formats;
    }).catch(error => { cache.delete(url); throw error; });
    cache.set(url, { result, expires: Infinity });
    return result;
  };
}
