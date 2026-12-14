// Fetch only changed course files. A slow image must not block a smaller MAT file.
export function courseSync(store, current, apply) {
  let listing;
  const downloads = new Map();
  async function refresh(wanted = null) {
    listing ??= store.courseIndex().finally(() => { listing = null; });
    const index = await listing;
    const names = new Set(index.map(row => row.name));
    for (const name of current.keys()) if (!names.has(name)) apply(name, null);
    const jobs = [];
    for (const { name, updated_at } of index) {
      if (wanted && !wanted.has(name)) continue;
      if (current.has(name) && current.get(name).updated_at === updated_at) continue;
      if (!downloads.has(name)) {
        const job = store.courseFile(name).then(row => apply(name, row))
          .finally(() => downloads.delete(name));
        downloads.set(name, job);
      }
      jobs.push(downloads.get(name));
    }
    await Promise.all(jobs);
  }
  return refresh;
}

export function missingInputs(code, files) {
  const missing = new Set();
  const calls = /\b(load|imread)(?:\s*\(\s*(['"])([^'"\r\n]+)\2|[ \t]+([\w.-]+))/gi;
  for (const [, op, , quoted, bare] of code.matchAll(calls)) {
    const name = quoted || bare;
    const alt = op.toLowerCase() === 'load' && !/\.\w+$/.test(name) ? name + '.mat' : name;
    if (!Object.prototype.hasOwnProperty.call(files, name) && !Object.prototype.hasOwnProperty.call(files, alt)) {
      missing.add(name);
      missing.add(alt);
    }
  }
  return missing;
}
