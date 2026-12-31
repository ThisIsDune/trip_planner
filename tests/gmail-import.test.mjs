import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { connectGmail, fetchAttachment, searchGmail } from '../gmail-import.js';

test('filters Gmail results by known reservation dates and includes overlapping stays', async context => {
  await connectGmail({
    initTokenClient: config => ({
      requestAccessToken: () => config.callback({ access_token: 'fake-token', expires_in: 3600 })
    }),
    hasGrantedAllScopes: () => true
  }, 'fixture.apps.googleusercontent.com');

  const dates = {
    before: ['2027-01-01', '2027-01-02'],
    overlapping: ['2027-02-08', '2027-02-11'],
    within: ['2027-02-11', '2027-02-12'],
    after: ['2027-02-14', '2027-02-16'],
    unknown: ['', '']
  };
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer fake-token');
    const format = url.searchParams.get('format');
    if (!format) {
      assert.doesNotMatch(url.searchParams.get('q'), /from:/);
      assert.match(url.searchParams.get('q'), /subject:reservation/);
      assert.doesNotMatch(url.searchParams.get('q'), /(?:after|before):/);
      return Response.json({ messages: Object.keys(dates).map(id => ({ id })), nextPageToken: 'next' });
    }
    assert.equal(format, 'full');
    const id = url.pathname.split('/').at(-1);
    const [start, end] = dates[id];
    const dateLines = start ? `\nCheck-in: ${start}\nCheck-out: ${end}` : '';
    const body = 'Hotel name: Example Inn\nConfirmation number: TEST1234' + dateLines + '\nTotal price: USD 88.50';
    return Response.json({
      internalDate: '1798245399000',
      payload: {
        headers: [{ name: 'Subject', value: id }, { name: 'From', value: 'test@booking.com' }],
        mimeType: 'text/plain',
        body: { data: Buffer.from(body).toString('base64url') }
      }
    });
  });

  const page = await searchGmail({ currency: 'USD', start: '2027-02-10', end: '2027-02-13' });
  assert.deepEqual(page.messages.map(message => message.subject), ['overlapping', 'within']);
  assert.equal(page.messages[0].draft.date, '2027-02-08');
  assert.equal(page.messages[0].draft.endDate, '2027-02-11');
  assert.equal(page.messages[1].draft.cost, 8850);
  assert.equal(page.nextPage, 'next');
});

test('finds a car rental in an older page using the HTML alternative', async context => {
  await connectGmail({
    initTokenClient: config => ({
      requestAccessToken: () => config.callback({ access_token: 'fake-token', expires_in: 3600 })
    }),
    hasGrantedAllScopes: () => true
  }, 'fixture.apps.googleusercontent.com');

  const flattenedHtml = 'Confirmation: EXAMPLE123\nPick-up\n\nThursday, 31 December 2026 13:00\nDrop-off\nSunday, 03 January 2027 13:00';
  // Supply the text a browser exposes after removing HTML tags.
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement: () => ({ content: { querySelectorAll: () => [], textContent: flattenedHtml } })
  };
  context.after(() => { globalThis.document = previousDocument; });
  const seenPages = [];
  context.mock.method(globalThis, 'fetch', async url => {
    if (!url.searchParams.get('format')) {
      assert.match(url.searchParams.get("q"), /subject:"car rental"/);
      const pageToken = url.searchParams.get('pageToken');
      seenPages.push(pageToken);
      return Response.json(pageToken ? { messages: [{ id: 'rental' }] } : { nextPageToken: 'older' });
    }
    assert.equal(url.pathname.split('/').at(-1), 'rental');
    return Response.json({ payload: {
      headers: [
        { name: 'From', value: 'email@cars.booking.com' },
        { name: 'Subject', value: 'Thanks! Your car rental with Example Rental is confirmed' }
      ],
      mimeType: 'multipart/alternative',
      parts: [
        { mimeType: 'text/plain', body: { data: Buffer.from('Please view this confirmation in HTML.').toString('base64url') } },
        { mimeType: 'text/html', body: { data: Buffer.from('<p>Rental confirmation</p>').toString('base64url') } }
      ]
    } });
  });

  const trip = { currency: 'CAD', start: '2026-12-31', end: '2027-01-06' };
  const first = await searchGmail(trip);
  assert.deepEqual(first.messages, []);
  const older = await searchGmail(trip, first.nextPage);
  assert.deepEqual(seenPages, [null, 'older']);
  assert.equal(older.nextPage, '');
  assert.match(older.messages[0].subject, /Your car rental with Example Rental is confirmed/);
  assert.equal(older.messages[0].draft.title, 'Car Rental');
  assert.equal(older.messages[0].draft.date, '2026-12-31');
  assert.equal(older.messages[0].draft.endDate, '2027-01-03');
  assert.equal(older.messages[0].draft.category, 'transport');
});

const trip = { currency: 'CAD', start: '2027-02-10', end: '2027-02-13' };
const encoded = text => Buffer.from(text).toString('base64url');

async function connectFixture() {
  await connectGmail({
    initTokenClient: config => ({
      requestAccessToken: () => config.callback({ access_token: 'fake-token', expires_in: 3600 })
    }),
    hasGrantedAllScopes: () => true
  }, 'fixture.apps.googleusercontent.com');
}

test('lists an HTML-only confirmation with its PDF', async context => {
  await connectFixture();
  const html = readFileSync(new URL('./fixtures/emails/flixbus.html', import.meta.url), 'utf8')
    .replaceAll('2026-12-06', '2027-02-11');
  context.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname.endsWith('/messages')) return Response.json({ messages: [{ id: 'bus' }] });
    assert.ok(url.pathname.endsWith('/messages/bus'));
    assert.equal(url.searchParams.get('format'), 'full');
    return Response.json({ payload: {
      mimeType: 'multipart/mixed',
      headers: [{ name: 'Subject', value: 'Booking confirmation' }, { name: 'From', value: 'booking@flixbus.com' }],
      parts: [
        { mimeType: 'text/html', body: { data: encoded(html) } },
        { mimeType: 'multipart/related', parts: [
          { filename: 'Boarding-Pass.pdf', mimeType: 'application/pdf', body: { attachmentId: 'att1', size: 1000 } }
        ] }
      ]
    } });
  });
  const { messages } = await searchGmail(trip);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].draft.kind, 'bus');
  assert.deepEqual(messages[0].draft.attachments, [
    { name: 'Boarding-Pass.pdf', messageId: 'bus', attachmentId: 'att1', size: 1000, offer: true }
  ]);
});

test('skips a title-only result', async context => {
  await connectFixture();
  context.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname.endsWith('/messages')) return Response.json({ messages: [{ id: 'title' }] });
    return Response.json({ payload: {
      mimeType: 'text/plain',
      body: { data: encoded('Hotel name: Example Inn\nCheck-in: 2027-02-11\nCheck-out: 2027-02-12') }
    } });
  });
  assert.deepEqual((await searchGmail(trip)).messages, []);
});

test('ignores malformed body parts and keeps valid messages on the page', async context => {
  await connectFixture();
  const plain = {
    mimeType: 'text/plain',
    body: { data: encoded('Hotel name: Example Inn\nConfirmation number: TEST1234\nCheck-in: 2027-02-11') }
  };
  const malformed = { mimeType: 'text/html', body: { data: '***' } };
  const payloads = {
    alternative: { mimeType: 'multipart/alternative', parts: [plain, malformed] },
    malformed,
    plain
  };
  context.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname.endsWith('/messages')) {
      return Response.json({ messages: Object.keys(payloads).map(id => ({ id })) });
    }
    const id = url.pathname.split('/').at(-1);
    return Response.json({ payload: { ...payloads[id], headers: [{ name: 'Subject', value: id }] } });
  });
  const { messages } = await searchGmail(trip);
  assert.deepEqual(messages.map(({ subject }) => subject), ['alternative', 'plain']);
});

test('fetchAttachment decodes the PDF', async context => {
  await connectFixture();
  const signal = new AbortController().signal;
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.pathname.endsWith('/messages/message%2Fid/attachments/part%2Fid'));
    assert.equal(options.headers.Authorization, 'Bearer fake-token');
    assert.equal(options.signal, signal);
    return Response.json({ data: encoded('%PDF-1.4') });
  });
  const pdf = await fetchAttachment('message/id', 'part/id', signal);
  assert.ok(pdf instanceof Blob);
  assert.equal(pdf.type, 'application/pdf');
  assert.equal(await pdf.text(), '%PDF-1.4');
});

test('fetchAttachment distinguishes invalid data from Gmail request errors', async context => {
  await connectFixture();
  const responses = [
    Response.json({}),
    Response.json({ data: '***' }),
    new Response(null, { status: 403 }),
    new Response(null, { status: 401 })
  ];
  context.mock.method(globalThis, 'fetch', async () => responses.shift());
  const download = () => fetchAttachment('message', 'attachment');
  await assert.rejects(download, { message: 'gmailAttachmentFailed' });
  await assert.rejects(download, { message: 'gmailAttachmentFailed' });
  await assert.rejects(download, { message: 'gmailAccessFailed' });
  await assert.rejects(download, { message: 'gmailReconnect' });
});
