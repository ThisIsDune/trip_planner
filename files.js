// Ticket files: checks, upload and finish, opening, offline copies and eviction (IMPLEMENTATION.md §4.4, §6.5).
// Device trips keep files in the legacy database. Shared trips keep them in the private `tickets` bucket, with copies
// in the account database after they are opened or saved offline.
import { authClient } from './auth.js';
import { loadFile } from './storage.js';
import { account, accountFiles } from './sync.js';
import { ApiError, deleteRow, insertRow, rpc } from './api.js';
import { id } from './model.js';

export const maxFileBytes = 10 * 1024 * 1024;
export const fileTypes = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const extensionTypes = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

// The real type from the first bytes, whatever the file name or browser says (§6.5).
export function sniffType(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const ascii = (start, text) => [...text].every((char, index) => b[start + index] === char.charCodeAt(0));
  if (ascii(0, '%PDF-')) return 'application/pdf';
  if (b[0] === 0x89 && ascii(1, 'PNG')) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  if (ascii(4, 'ftyp') && /^(heic|heix|hevc|mif1|msf1)$/.test(String.fromCharCode(...b.slice(8, 12)))) return 'image/heic';
  return '';
}

// iPhone photos are often HEIC. Convert them to JPEG where the browser can decode them (Safari can).
async function fromHeic(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new Error();
    return { blob, type: 'image/jpeg', name: file.name.replace(/\.(heic|heif)$/i, '') + '.jpg' };
  } catch { throw new Error('fileHeicError'); }
}

// Returns { name, type, blob } ready to store, or throws a strings.js key explaining the rejection.
export async function prepareFile(file) {
  const type = sniffType(await file.slice(0, 16).arrayBuffer());
  let prepared = { name: file.name.slice(-255) || 'ticket', type, blob: new Blob([file], { type }) };
  if (type === 'image/heic') prepared = await fromHeic(file);
  else if (!fileTypes.includes(type)) {
    const claimed = file.type || extensionTypes[file.name.split('.').pop()?.toLowerCase()];
    throw new Error(claimed && fileTypes.includes(claimed) ? 'fileContentError' : 'fileTypeError');
  }
  if (prepared.blob.size > maxFileBytes) throw new Error('fileSizeError');
  if (!prepared.blob.size) throw new Error('fileTypeError');
  return prepared;
}

const storageKey = (tripId, fileId) => `trips/${tripId}/${fileId}`;
const bucket = async () => (await authClient()).storage.from('tickets');

// Attachment row (uploading) → object upload → finish_attachment checks the object and marks it ready.
// A copy is kept on this device, pinned, because the uploader evidently wants the file.
export async function uploadFile(trip, booking, prepared, { memberId = null } = {}) {
  const fileId = id();
  await insertRow('attachment', { id: fileId, trip_id: trip.id, booking_id: booking.id, name: prepared.name,
    media_type: prepared.type, byte_size: prepared.blob.size, member_id: memberId || null }, 'id');
  const tickets = await bucket();
  // A failed upload or check removes what it left behind now; anything missed is cleaned as a stale upload (§6.5).
  const abandon = async code => {
    await tickets.remove([storageKey(trip.id, fileId)]).catch(() => {});
    await deleteRow('attachment', fileId).catch(() => {});
    throw new ApiError(navigator.onLine ? code : 'offlineSave');
  };
  const { error } = await tickets.upload(storageKey(trip.id, fileId), prepared.blob, { contentType: prepared.type, upsert: false })
    .catch(cause => ({ error: cause }));
  if (error) await abandon('uploadFailed');
  let finished = false;
  try { finished = await rpc('finish_attachment', { p_attachment: fileId }); } catch (cause) { if (cause.code !== 'offlineSave') await abandon(cause.code ?? 'uploadFailed'); throw cause; }
  if (!finished) await abandon('uploadFailed');
  // The upload is done. Keeping a copy on this device is a convenience, so its failure doesn't fail the upload.
  await accountFiles()?.putFile({ id: fileId, tripId: trip.id, blob: prepared.blob, name: prepared.name, type: prepared.type, pinned: true }).catch(() => {});
  return fileId;
}

// Removes the stored object first, since storage reads need the attachment row, then the row (§6.5).
// If the object can't be removed, the row stays so the delete can be retried.
export async function deleteFile(trip, fileId) {
  const { error } = await (await bucket()).remove([storageKey(trip.id, fileId)]).catch(cause => ({ error: cause }));
  if (error) throw error;
  await deleteRow('attachment', fileId);
  await accountFiles()?.removeFiles([fileId]).catch(() => {});
}

// Before a shared booking is deleted: its attachment rows go with it, so remove the stored files first. ids comes from
// the server and includes other travelers' personal tickets, which this caller can't list. A failed removal throws,
// so the booking is kept rather than leaving files behind.
export async function removeBookingFiles(trip, ids) {
  if (ids.length) {
    const { error } = await (await bucket()).remove(ids.map(fileId => storageKey(trip.id, fileId))).catch(cause => ({ error: cause }));
    if (error) throw error;
  }
  await accountFiles()?.removeFiles(ids).catch(() => {});
}

// Before a shared trip is deleted: its attachment rows go with the trip, so remove the stored files first.
export async function removeTripFiles(trip) {
  const keys = trip.bookings.flatMap(booking => booking.files.map(file => storageKey(trip.id, file.id)));
  if (keys.length) await (await bucket()).remove(keys).catch(() => {});
  await accountFiles()?.removeFiles(trip.bookings.flatMap(booking => booking.files.map(file => file.id))).catch(() => {});
}

// Unfinished uploads older than 15 minutes, listed in an editor's snapshot.
export async function cleanStaleUploads(trip, ids) {
  for (const fileId of ids) {
    await (await bucket()).remove([storageKey(trip.id, fileId)]).catch(() => {});
    await deleteRow('attachment', fileId).catch(() => {});
  }
}

export class FileError extends Error {}

// Returns { blob, saved } for a file: from this device when present, otherwise downloaded and cached.
// Errors distinguish a missing file (`fileMissing`) from no connection (`fileOffline`) and no access (`forbidden`).
export async function openFile(trip, file) {
  if (!trip.shared) {
    const record = await loadFile(file.id);
    if (!record?.blob) throw new FileError('fileMissing');
    return { blob: record.blob, saved: true };
  }
  const store = accountFiles();
  const cached = await store?.file(file.id).catch(() => null);
  if (cached?.blob) return { blob: cached.blob, saved: Boolean(cached.pinned) };
  if (!navigator.onLine) throw new FileError('fileOffline');
  const { data, error } = await (await bucket()).download(storageKey(trip.id, file.id));
  if (error) {
    const status = Number(error.status ?? error.statusCode ?? error.originalError?.status);
    throw new FileError(status === 400 || status === 404 ? 'fileMissing' : status === 401 || status === 403 ? 'forbidden' : navigator.onLine ? 'fileFailed' : 'fileOffline');
  }
  await store?.putFile({ id: file.id, tripId: trip.id, blob: data, name: file.name, type: file.type, pinned: false }).catch(() => {});
  return { blob: data, saved: false };
}

// Save offline: pin the copy and ask the browser to keep this site's storage (§4.4). Returns whether storage is persistent.
export async function saveOffline(trip, file) {
  const { blob } = await openFile(trip, file);
  await accountFiles().putFile({ id: file.id, tripId: trip.id, blob, name: file.name, type: file.type, pinned: true });
  try { return await navigator.storage?.persist?.() ?? false; } catch { return false; }
}

// Drops copies of files no longer in any of the account's trips (deleted, or access lost).
export async function evictFiles() {
  const store = accountFiles();
  if (!store) return;
  const known = new Set(account.trips.flatMap(trip => trip.bookings.flatMap(booking => booking.files.map(file => file.id))));
  const stale = (await store.fileIds()).filter(fileId => !known.has(fileId));
  if (stale.length) await store.removeFiles(stale);
}

// Ready offline needs the snapshot current and every file marked Save offline actually present (§4.4).
// Returns { ready, missing: [file names] }. Never cached as a flag: browsers can evict storage at any time.
export async function readiness(trip) {
  if (!trip.shared) return { ready: true, missing: [] };
  const store = accountFiles();
  if (!store || !trip.complete) return { ready: false, missing: [] };
  const records = await store.pinnedFor(trip.id).catch(() => []);
  const present = new Set(records.filter(record => record.pinned && record.blob?.size).map(record => record.id));
  const wanted = records.filter(record => record.pinned).map(record => record.id);
  const names = new Map(trip.bookings.flatMap(booking => booking.files.map(file => [file.id, file.name])));
  const missing = wanted.filter(fileId => names.has(fileId) && !present.has(fileId)).map(fileId => names.get(fileId));
  return { ready: !missing.length, missing };
}

// IDs of this trip's files saved offline on this device.
export async function pinnedIds(trip) {
  const records = await accountFiles()?.pinnedFor(trip.id).catch(() => []) ?? [];
  return new Set(records.filter(record => record.pinned && record.blob?.size).map(record => record.id));
}
