import { inTripWindow, readConfirmation } from './import-booking.js';
import { config } from './config.js';

const scope = 'https://www.googleapis.com/auth/gmail.readonly';
const baseURL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
// Any sender: confirmations come from booking sites and from hotels', railways' and museums' own sites. No date
// limit, since bookings are often made long before the trip; results are kept only when a reservation date
// overlaps the trip, and More reaches older pages.
const query = '{subject:booking subject:reservation subject:confirmation subject:confirmed subject:"car rental" subject:"car hire" subject:ticket subject:tickets subject:e-ticket subject:itinerary subject:order subject:预订 subject:订单 subject:确认 subject:出票} -category:promotions -category:social';
const clientKey = 'trip-gmail-client-id';
let token;
let identityLibrary;

export const validClientId = value => /^[\w-]+\.apps\.googleusercontent\.com$/.test(value);
export const gmailConnected = () => Boolean(token && token.expires > Date.now());
// The deployment's Google web client (config.js) unless this browser saved its own for local testing.
export const deploymentClientId = () => (validClientId(config.googleClientId ?? '') ? config.googleClientId : '');
export function gmailClientId() {
  let saved = '';
  try { saved = globalThis.localStorage?.getItem(clientKey) ?? ''; } catch {}
  return saved || deploymentClientId();
}

export function saveGmailClientId(value) {
  if (!validClientId(value)) throw new Error('gmailClientInvalid');
  if (value !== gmailClientId()) token = undefined;
  localStorage.setItem(clientKey, value);
}

export function loadGoogleIdentity() {
  if (identityLibrary) return identityLibrary;
  identityLibrary = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    const fail = () => {
      script.remove();
      reject(new Error('gmailGoogleUnavailable'));
    };
    script.addEventListener('load', () => {
      const authorization = globalThis.google?.accounts?.oauth2;
      if (authorization) resolve(authorization);
      else fail();
    }, { once: true });
    script.addEventListener('error', fail, { once: true });
    document.head.append(script);
  }).catch(error => {
    identityLibrary = undefined;
    throw error;
  });
  return identityLibrary;
}

export function connectGmail(authorization, clientId) {
  return new Promise((resolve, reject) => {
    const client = authorization.initTokenClient({
      client_id: clientId,
      scope,
      include_granted_scopes: false,
      callback: response => {
        if (response.error || !response.access_token || !authorization.hasGrantedAllScopes(response, scope)) {
          reject(new Error('gmailAuthorizationFailed'));
          return;
        }
        token = { value: response.access_token, expires: Date.now() + Number(response.expires_in) * 1000 - 15000 };
        resolve();
      },
      error_callback: () => reject(new Error('gmailPopupFailed'))
    });
    client.requestAccessToken({ prompt: 'select_account' });
  });
}

async function request(url, signal) {
  if (!gmailConnected()) throw new Error('gmailReconnect');
  const access = token;
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + access.value }, signal });
  if (response.status === 401) {
    if (token === access) token = undefined;
    throw new Error('gmailReconnect');
  }
  if (response.status === 403) throw new Error('gmailAccessFailed');
  if (!response.ok) throw new Error('gmailRequestFailed');
  return response.json();
}

function header(message, name) {
  return message.payload?.headers?.find(item => item.name.toLowerCase() === name)?.value ?? '';
}

export async function searchGmail(trip, pageToken, signal) {
  const url = new URL(baseURL);
  url.searchParams.set('q', query);
  url.searchParams.set('maxResults', '12');
  if (pageToken) url.searchParams.set('pageToken', pageToken);
  const page = await request(url, signal);
  const messages = await Promise.all((page.messages ?? []).map(async ({ id }) => {
    const url = new URL(baseURL + '/' + encodeURIComponent(id));
    url.searchParams.set('format', 'full');
    const message = await request(url, signal);
    const draft = matchingConfirmation(message, trip);
    if (!draft) return null;
    return { subject: header(message, 'subject'), from: header(message, 'from'), draft };
  }));
  return { messages: messages.filter(Boolean), nextPage: page.nextPageToken ?? '' };
}

function bodyParts(part, mimeType) {
  if (!part || part.filename || header({ payload: part }, 'content-disposition').startsWith('attachment')) return [];
  if (part.mimeType === mimeType && part.body?.data) return [part.body.data];
  return (part.parts ?? []).flatMap(child => bodyParts(child, mimeType));
}

function decodeBody(data) {
  const binary = atob(data.replaceAll('-', '+').replaceAll('_', '/'));
  return new TextDecoder().decode(Uint8Array.from(binary, character => character.charCodeAt(0)));
}

function htmlText(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('head, script, style, template, noscript').forEach(node => node.remove());
  for (const node of template.content.querySelectorAll('br, p, div, tr, li, h1, h2, h3, td, th')) {
    node.after(document.createTextNode(node.matches('td, th') ? '\t' : '\n'));
  }
  return template.content.textContent;
}

function matchingConfirmation(message, trip) {
  const envelope = 'From: ' + header(message, 'from') + '\nSubject: ' + header(message, 'subject') + '\n';
  // Some confirmations include a short plain-text placeholder and put the reservation only in HTML.
  for (const mime of ['text/plain', 'text/html']) {
    const body = bodyParts(message.payload, mime).map(data => {
      const decoded = decodeBody(data);
      return mime === 'text/html' ? htmlText(decoded) : decoded;
    }).join('\n');
    if (!body.trim()) continue;
    const draft = readConfirmation(envelope + body, trip.currency, trip);
    if ((draft.reference || draft.title) && inTripWindow(draft, trip)) return draft;
  }
  return null;
}
