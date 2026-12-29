// IndexedDB. The legacy `trip-manager` database holds trips stored only on this device and stays untouched
// until migration is verified. Each account gets its own `trip-manager:{userId}` database (IMPLEMENTATION.md §4.4).

function open(name, upgrade) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => upgrade(request.result);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Database upgrade blocked'));
  });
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

// Snapshots of the account's shared trips. Phase 4 adds a files store for tickets saved offline.
export function accountStore(userId) {
  const connection = open(accountName(userId), db => db.createObjectStore('trips', { keyPath: 'id' }));
  const run = (mode, operation) => transaction(connection, ['trips'], mode, tx => operation(tx.objectStore('trips')));
  return {
    all: () => run('readonly', store => store.getAll()),
    put: trip => run('readwrite', store => store.put(trip)),
    replace: (trips, removed) => run('readwrite', store => {
      for (const id of removed) store.delete(id);
      let last;
      for (const trip of trips) last = store.put(trip);
      return last;
    }),
    remove: id => run('readwrite', store => store.delete(id)),
    close: () => connection.then(db => db.close(), () => {})
  };
}

// Sign-out and lost account access delete the whole account database.
export function dropAccount(userId) {
  return new Promise(resolve => {
    const request = indexedDB.deleteDatabase(accountName(userId));
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
  });
}
