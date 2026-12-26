import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const files = new Map([
  ['index.html', 'text/html'], ['style.css', 'text/css'], ['app.js', 'text/javascript'],
  ['strings.js', 'text/javascript'], ['model.js', 'text/javascript'],
  ['import-booking.js', 'text/javascript'], ['gmail-import.js', 'text/javascript'], ['storage.js', 'text/javascript'], ['sw.js', 'text/javascript'],
  ['trip-draft.js', 'text/javascript'], ['day-map.js', 'text/javascript']
]);
const port = Number(process.env.PORT ?? 5173);

createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname.slice(1) || 'index.html';
  if (!files.has(path)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(new URL(path, import.meta.url));
    response.writeHead(200, { 'Content-Type': files.get(path) + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    response.end(body);
  } catch {
    response.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`Trip Manager running at http://127.0.0.1:${port}`));
