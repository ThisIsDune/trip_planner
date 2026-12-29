// Phase 0 spike: does script-written storage survive on iPhone Safari, and does persist() help?
const log = line => { document.querySelector('#log').textContent += line + '\n'; };

const db = new Promise((resolve, reject) => {
  const request = indexedDB.open('trip-manager-spike', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('marks');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const tx = async (mode, run) => { const store = (await db).transaction('marks', mode).objectStore('marks'); return new Promise((resolve, reject) => { const r = run(store); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); };

async function report() {
  const now = new Date().toISOString();
  const first = await tx('readonly', store => store.get('first'));
  if (!first) await tx('readwrite', store => store.put(now, 'first'));
  const last = await tx('readonly', store => store.get('last'));
  await tx('readwrite', store => store.put(now, 'last'));
  let blob = await tx('readonly', store => store.get('blob'));
  if (!blob) await tx('readwrite', store => store.put(new Blob([new Uint8Array(512 * 1024)], { type: 'application/pdf' }), 'blob'));
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  log('user agent: ' + navigator.userAgent);
  log('opened from Home Screen: ' + standalone);
  log('IndexedDB first seen: ' + (first ?? now + ' (new — nothing was stored before)'));
  log('previous visit: ' + (last ?? 'none'));
  log('512 KB test blob present from earlier visit: ' + Boolean(blob));
  log('storage.persisted(): ' + (await navigator.storage?.persisted?.() ?? 'unsupported'));
  const estimate = await navigator.storage?.estimate?.();
  if (estimate) log(`estimate: ${(estimate.usage / 1e6).toFixed(2)} MB used of ${(estimate.quota / 1e6).toFixed(0)} MB`);
}

document.querySelector('#persist').addEventListener('click', async () => {
  log('storage.persist(): ' + (await navigator.storage?.persist?.() ?? 'unsupported'));
});
report().catch(error => log('✗ ' + error.message));
