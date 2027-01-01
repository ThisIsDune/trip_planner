import { config } from './config.js';
import { loadGoogleIdentity } from './gmail-import.js';

const scope = 'https://www.googleapis.com/auth/calendar.events.owned';
const emailScope = 'https://www.googleapis.com/auth/userinfo.email';
const events = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
let connection;
let attempt = 0;

export const calendarIdentity = () => loadGoogleIdentity().catch(() => { throw new Error('calendarUnavailable'); });
export const calendarAccount = () => connection?.expires > Date.now() ? connection.account : null;
export function disconnectCalendar() { connection = undefined; attempt++; }

export async function connectCalendar(oauth) {
  const request = ++attempt;
  connection = undefined;
  const authorization = await new Promise((resolve, reject) => {
    oauth.initTokenClient({
      client_id: config.googleClientId, scope: `${scope} openid ${emailScope}`, include_granted_scopes: false,
      callback: value => value.access_token && oauth.hasGrantedAllScopes(value, scope, 'openid', emailScope)
        ? resolve(value) : reject(new Error('calendarDenied')),
      error_callback: () => reject(new Error('calendarDenied'))
    }).requestAccessToken({ prompt: 'select_account' });
  });
  let response;
  try {
    response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${authorization.access_token}` }
    });
  } catch { throw networkError(); }
  if (!response.ok) throw new Error('calendarDenied');
  const { sub, email } = await response.json();
  if (!sub || !email || request !== attempt) throw new Error('calendarDenied');
  connection = { account: { subject: sub, email }, value: authorization.access_token, expires: Date.now() + Number(authorization.expires_in) * 1000 - 15000 };
  return connection.account;
}

const networkError = () => new Error(globalThis.navigator?.onLine === false ? 'offlineSave' : 'calendarRequestFailed');

export function calendarClient(subject) {
  const access = connection;
  if (!calendarAccount()) throw new Error('calendarReconnect');
  if (access.account.subject !== subject) throw new Error('calendarWrongAccount');
  return async (method, eventId = '', body, etag) => {
    if (connection !== access || !calendarAccount()) throw new Error('calendarReconnect');
    const url = new URL(eventId ? `${events}/${encodeURIComponent(eventId)}` : events);
    if (method !== 'GET') url.searchParams.set('sendUpdates', 'none');
    const headers = { Authorization: `Bearer ${access.value}` };
    if (body) headers['Content-Type'] = 'application/json';
    if (etag) headers['If-Match'] = etag;
    let response;
    try { response = await fetch(url, { method, headers, body: body && JSON.stringify(body) }); }
    catch { throw Object.assign(networkError(), { uncertain: true }); }
    if (response.status === 401) {
      if (connection === access) disconnectCalendar();
      throw new Error('calendarReconnect');
    }
    if (response.status === 403) throw new Error('calendarDenied');
    if (response.status === 204) return { status: response.status, data: null };
    if (!response.ok && ![404, 409, 410, 412].includes(response.status)) {
      throw Object.assign(new Error('calendarRequestFailed'), { uncertain: response.status >= 500 });
    }
    return { status: response.status, data: await response.json().catch(() => null) };
  };
}
