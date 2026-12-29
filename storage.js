// IndexedDB. The legacy `trip-manager` database holds trips stored only on this device and stays untouched
// until migration is verified. Each account gets its own `trip-manager:{userId}` database (IMPLEMENTATION.md §4.4).

// Every connection closes when a newer version of the app needs to upgrade the database, so an open tab never
// blocks another. A tab still running older code can block an upgrade until it closes. The request then stays
// queued (a second request would only queue behind it), so callers wait for it through `ready`, which gives up
// after a moment instead of hanging.
function open(name, upgrade, version = 1) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = event => upgrade(request.result, event.oldVersion);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => globalThis.dispatchEvent?.(new Event('storage-blocked'));
  });
}

const WAIT_MS = 2000;
const ready = connection => Promise.race([connection,
  new Promise((_, reject) => setTimeout(() => reject(new Error('storageBlocked')), WAIT_MS))]);

// Opens on first use, and again after the connection closed for a newer version or failed to open.
function reopening(openConnection) {
  let connection;
  return () => {
    connection ??= openConnection().then(db => {
      const close = db.onversionchange;
      db.onversionchange = event => { connection = undefined; close?.call(db, event); };
      return db;
    }, error => { connection = undefined; throw error; });
    return ready(connection);
  };
}

async function transaction(connection, stores, mode, operation) {
  const db = await connection;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const request = operation(tx);
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

let legacy;
const local = () => legacy ??= open('trip-manager', db => {
  db.createObjectStore('trips', { keyPath: 'id' });
  db.createObjectStore('files', { keyPath: 'id' });
});

export const loadTrips = () => transaction(local(), ['trips'], 'readonly', tx => tx.objectStore('trips').getAll());
export const loadFile = id => transaction(local(), ['files'], 'readonly', tx => tx.objectStore('files').get(id));

export function saveTrip(trip, { files = [], remove = [] } = {}) {
  return transaction(local(), ['trips', 'files'], 'readwrite', tx => {
    const store = tx.objectStore('files');
    for (const file of files) store.put(file);
    for (const id of remove) store.delete(id);
    return tx.objectStore('trips').put(trip);
  });
}

export function deleteTrip(trip) {
  return transaction(local(), ['trips', 'files'], 'readwrite', tx => {
    for (const booking of trip.bookings) {
      for (const file of booking.files) tx.objectStore('files').delete(file.id);
    }
    return tx.objectStore('trips').delete(trip.id);
  });
}

const accountName = userId => 'trip-manager:' + userId;

// Snapshots of the account's shared trips, and copies of ticket files: { id, tripId, blob, name, type, pinned }.
// `pinned` marks files the traveler chose to Save offline; other copies were cached when opened.
export function accountStore(userId) {
  const connection = reopening(() => open(accountName(userId), (db, oldVersion) => {
    if (oldVersion < 1) db.createObjectStore('trips', { keyPath: 'id' });
    if (oldVersion < 2) db.createObjectStore('files', { keyPath: 'id' }).createIndex('tripId', 'tripId');
  }, 2));
  const run = (mode, operation) => transaction(connection(), ['trips'], mode, tx => operation(tx.objectStore('trips')));
  const files = (mode, operation) => transaction(connection(), ['files'], mode, tx => operation(tx.objectStore('files')));
  return {
    file: id => files('readonly', store => store.get(id)),
    putFile: record => files('readwrite', store => store.put(record)),
    fileIds: () => files('readonly', store => store.getAllKeys()),
    pinnedFor: tripId => files('readonly', store => store.index('tripId').getAll(tripId)),
    removeFiles: ids => files('readwrite', store => { let last; for (const id of ids) last = store.delete(id); return last; }),
    all: () => run('readonly', store => store.getAll()),
    put: trip => run('readwrite', store => store.put(trip)),
    replace: (trips, removed) => run('readwrite', store => {
      for (const id of removed) store.delete(id);
      let last;
      for (const trip of trips) last = store.put(trip);
      return last;
    }),
    remove: id => run('readwrite', store => store.delete(id)),
    close: () => connection().then(db => db.close(), () => {})
  };
}

// Sign-out and lost account access delete the whole account database.
export function dropAccount(userId) {
  return new Promise(resolve => {
    const request = indexedDB.deleteDatabase(accountName(userId));
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
  });
}
