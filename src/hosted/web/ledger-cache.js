// One instance per signed-in ledger. Only explicitly selected reads enter this map.
export function ledgerCache(request, now = Date.now) {
  const entries = new Map();
  function read(path, body) {
    const key = JSON.stringify([path, body]);
    const hit = entries.get(key);
    if (hit && hit.expires > now()) return hit.promise;

    const entry = { path, expires: Infinity };
    entry.promise = request(path, body).then(value => {
      entry.expires = now() + 30_000;
      return value;
    }, error => {
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    });
    entries.set(key, entry);
    if (entries.size > 64) entries.delete(entries.keys().next().value);
    return entry.promise;
  }

  async function write(path, body, method) {
    try {
      return await request(path, body, method);
    } finally {
      // A timed-out write may have committed. Drop affected pending reads too.
      for (const [key, entry] of entries) {
        if (entry.path === '/context') continue;
        if (path === '/budget' && !entry.path.startsWith('/budget')) continue;
        if (entry.path.startsWith('/payment-options') && !path.startsWith('/payment-options')) continue;
        entries.delete(key);
      }
    }
  }
  return { read, write, clear: () => entries.clear() };
}
