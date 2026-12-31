// Dev tool: prints an .eml's From, Subject and the visible lines of its HTML part, e.g.
// node scripts/email-lines.mjs "design/sample_booking_emails/Your booking confirmation.eml"
import { readFileSync } from 'node:fs';
import { htmlLines } from '../email-html.js';

// Headers as an object of lower-case names, with folded lines joined: "Subject: a\n b" gives { subject: 'a b' }.
function parseHeaders(block) {
  const headers = {};
  for (const line of block.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at > 0) headers[line.slice(0, at).toLowerCase()] ??= line.slice(at + 1).trim();
  }
  return headers;
}

const param = (value = '', name) => value.match(new RegExp(name + '\\s*=\\s*(?:"([^"]*)"|([^\\s;]+))', 'i'))?.slice(1).find(Boolean);

// "=?UTF-8?B?...?=" and "=?utf-8?Q?...?=" words in a header.
function decodeWords(value = '') {
  return value.replace(/=\?([\w-]+)\?([bq])\?([^?]*)\?=/gi, (all, charset, kind, text) => {
    const bytes = kind.toLowerCase() === 'b' ? Buffer.from(text, 'base64') : quotedPrintable(text.replace(/_/g, ' '));
    return new TextDecoder(charset).decode(bytes);
  });
}

function quotedPrintable(text) {
  const clean = text.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] === '=' && /^[\da-f]{2}$/i.test(clean.slice(i + 1, i + 3))) { bytes.push(parseInt(clean.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(...Buffer.from(clean[i]));
  }
  return Buffer.from(bytes);
}

function decodeBody(body, headers) {
  const encoding = (headers['content-transfer-encoding'] ?? '').toLowerCase();
  const bytes = encoding === 'base64' ? Buffer.from(body.replace(/\s+/g, ''), 'base64')
    : encoding === 'quoted-printable' ? quotedPrintable(body) : Buffer.from(body, 'latin1');
  const charset = param(headers['content-type'], 'charset') ?? 'utf-8';
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

// The first text/html part, searching multipart bodies depth first.
function findHtml(headers, body) {
  const type = (headers['content-type'] ?? 'text/plain').toLowerCase();
  if (type.startsWith('multipart/')) {
    const boundary = param(headers['content-type'], 'boundary');
    for (const part of body.split('--' + boundary).slice(1)) {
      if (part.startsWith('--')) break;
      const [head, ...rest] = part.replace(/^\r?\n/, '').split(/\r?\n\r?\n/);
      const found = findHtml(parseHeaders(head), rest.join('\n\n'));
      if (found) return found;
    }
    return '';
  }
  return type.startsWith('text/html') ? decodeBody(body, headers) : '';
}

const raw = readFileSync(process.argv[2], 'latin1');
const [head, ...rest] = raw.split(/\r?\n\r?\n/);
const headers = parseHeaders(head);
console.log('From: ' + decodeWords(headers.from));
console.log('Subject: ' + decodeWords(headers.subject));
console.log(htmlLines(findHtml(headers, rest.join('\n\n'))).join('\n'));
