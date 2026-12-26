const connection = new Promise((resolve, reject) => {
  const request = indexedDB.open('trip-manager', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('trips', { keyPath: 'id' });
    request.result.createObjectStore('files', { keyPath: 'id' });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  request.onblocked = () => reject(new Error('Database upgrade blocked'));
});

async function transaction(stores, mode, operation) {
  const db = await connection;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const request = operation(tx);
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

export const loadTrips = () => transaction(['trips'], 'readonly', tx => tx.objectStore('trips').getAll());
export const loadFile = id => transaction(['files'], 'readonly', tx => tx.objectStore('files').get(id));

export function saveTrip(trip, { files = [], remove = [] } = {}) {
  return transaction(['trips', 'files'], 'readwrite', tx => {
    const store = tx.objectStore('files');
    for (const file of files) store.put(file);
    for (const id of remove) store.delete(id);
    return tx.objectStore('trips').put(trip);
  });
}

export function deleteTrip(trip) {
  return transaction(['trips', 'files'], 'readwrite', tx => {
    for (const booking of trip.bookings) {
      for (const file of booking.files) tx.objectStore('files').delete(file.id);
    }
    return tx.objectStore('trips').delete(trip.id);
  });
}
