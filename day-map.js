import { validCoordinates } from './trip-draft.js';

export const isLocated = stop => validCoordinates(stop.latitude, stop.longitude);
const tileSize = 256;
const tileSource = 'https://tile.openstreetmap.org';

function project(latitude, longitude) {
  const sin = Math.sin(latitude * Math.PI / 180);
  return [(longitude + 180) / 360, (1 - Math.log((1 + sin) / (1 - sin)) / (2 * Math.PI)) / 2];
}

export function mountDayMap(map, stops, t) {
  const points = stops.flatMap((stop, index) => isLocated(stop) ? [{ stop, index, coordinate: project(stop.latitude, stop.longitude) }] : []);
  if (!points.length) {
    map.textContent = t('mapNoPins');
    return () => {};
  }
  // Keep nearby pins together even on either side of the date line.
  const anchor = points[0].coordinate[0];
  for (const { coordinate } of points) coordinate[0] += Math.round(anchor - coordinate[0]);
  const xs = points.map(point => point.coordinate[0]);
  const ys = points.map(point => point.coordinate[1]);
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  const ymin = Math.min(...ys), ymax = Math.max(...ys);
  const center = [(xmin + xmax) / 2, (ymin + ymax) / 2];
  const tiles = document.createElement('div');
  const pins = document.createElement('div');
  tiles.className = 'map-tiles';
  pins.className = 'map-pins';
  const attribution = document.createElement('a');
  attribution.className = 'map-credit';
  attribution.href = 'https://www.openstreetmap.org/copyright';
  attribution.target = '_blank';
  attribution.rel = 'noopener noreferrer';
  attribution.textContent = '© OpenStreetMap contributors';
  const unavailable = document.createElement('span');
  unavailable.className = 'map-unavailable';
  unavailable.textContent = t('mapOffline');
  unavailable.hidden = true;
  map.append(tiles, pins, attribution, unavailable);

  const markers = points.map(({ stop, index, coordinate }) => {
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = 'map-pin';
    marker.dataset.action = 'map-stop';
    marker.dataset.id = stop.id;
    marker.textContent = String(index + 1);
    marker.setAttribute('aria-label', String(index + 1) + ' ' + stop.title);
    marker.setAttribute('aria-pressed', 'false');
    pins.append(marker);
    return { coordinate, marker };
  });

  function draw() {
    const { clientWidth: width, clientHeight: height } = map;
    if (!width || !height) return;
    const fit = Math.min((width - 64) / (xmax - xmin || Number.EPSILON), (height - 64) / (ymax - ymin || Number.EPSILON));
    const zoom = Math.max(0, Math.min(15, Math.floor(Math.log2(fit / tileSize))));
    const scale = tileSize * 2 ** zoom;
    const left = center[0] * scale - width / 2;
    const top = center[1] * scale - height / 2;
    unavailable.hidden = navigator.onLine;
    const images = [];
    const count = 2 ** zoom;
    if (navigator.onLine) {
      for (let x = Math.floor(left / tileSize); x < Math.ceil((left + width) / tileSize); x++) {
        for (let y = Math.max(0, Math.floor(top / tileSize)); y < Math.min(count, Math.ceil((top + height) / tileSize)); y++) {
          const image = document.createElement('img');
          image.alt = '';
          image.draggable = false;
          image.style.left = x * tileSize - left + 'px';
          image.style.top = y * tileSize - top + 'px';
          image.addEventListener('error', () => { unavailable.hidden = false; });
          image.src = tileSource + '/' + zoom + '/' + ((x % count + count) % count) + '/' + y + '.png';
          images.push(image);
        }
      }
    }
    tiles.replaceChildren(...images);
    for (const { coordinate, marker } of markers) {
      marker.style.left = coordinate[0] * scale - left + 'px';
      marker.style.top = coordinate[1] * scale - top + 'px';
    }
  }

  const observer = new ResizeObserver(draw);
  observer.observe(map);
  addEventListener('online', draw);
  addEventListener('offline', draw);
  return () => {
    observer.disconnect();
    removeEventListener('online', draw);
    removeEventListener('offline', draw);
  };
}

const placeCache = new Map();
let lastLookup = 0;

export async function findPlaces(query, signal) {
  if (placeCache.has(query)) return placeCache.get(query);
  if (Date.now() - lastLookup < 1000) throw new Error('placeWait');
  lastLookup = Date.now();
  const url = new URL('https://photon.komoot.io/api/');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '5');
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('placeFailed');
  const { features = [] } = await response.json();
  const results = features.flatMap(feature => {
    const [longitude, latitude] = feature.geometry?.coordinates ?? [];
    if (!validCoordinates(latitude, longitude)) return [];
    const { name, street, housenumber, city, state, country } = feature.properties ?? {};
    const label = [...new Set([name, [housenumber, street].filter(Boolean).join(' '), city, state, country].filter(Boolean))].join(', ');
    return label ? [{ label, latitude, longitude, city: city ?? '' }] : [];
  });
  if (placeCache.size >= 64) placeCache.delete(placeCache.keys().next().value);
  placeCache.set(query, results);
  return results;
}
