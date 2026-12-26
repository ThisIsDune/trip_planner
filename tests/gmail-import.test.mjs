import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectGmail, readGmailConfirmation, searchGmail } from '../gmail-import.js';
import { readConfirmation } from '../import-booking.js';

test('selects a Gmail result and parses only its full confirmation', async context => {
  await connectGmail({
    initTokenClient: config => ({
      requestAccessToken: () => config.callback({ access_token: 'fake-token', expires_in: 3600 })
    }),
    hasGrantedAllScopes: () => true
  }, 'fixture.apps.googleusercontent.com');

  const body = 'Hotel name: Example Inn\nConfirmation number: TEST1234\nCheck-in: 2027-02-11\nTotal price: USD 88.50';
  const calls = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer fake-token');
    const format = url.searchParams.get('format');
    calls.push([url.pathname, format]);
    if (!format) {
      assert.match(url.searchParams.get('q'), /from:booking\.com/);
      return Response.json({ messages: [{ id: 'one' }, { id: 'two' }], nextPageToken: 'next' });
    }
    const payload = { headers: [{ name: 'Subject', value: url.pathname.endsWith('/two') ? 'Selected reservation' : 'Other reservation' }, { name: 'From', value: 'test@booking.com' }] };
    if (format === 'full') {
      payload.mimeType = 'multipart/mixed';
      payload.parts = [
        { mimeType: 'text/plain', body: { data: Buffer.from(body).toString('base64url') } },
        { mimeType: 'text/plain', filename: 'attachment.txt', body: { data: Buffer.from('Unrelated attachment').toString('base64url') } }
      ];
    }
    return Response.json({ internalDate: '1798245399000', payload });
  });

  const page = await searchGmail();
  assert.deepEqual(page.messages.map(message => message.subject), ['Other reservation', 'Selected reservation']);
  assert.equal(page.nextPage, 'next');
  assert.equal(calls.filter(([, format]) => format === 'full').length, 0);
  const email = await readGmailConfirmation(page.messages[1].id);
  assert.match(email, /Subject: Selected reservation/);
  assert.doesNotMatch(email, /Unrelated attachment/);
  const draft = readConfirmation(email, 'USD');
  assert.equal(draft.title, 'Example Inn');
  assert.equal(draft.cost, 8850);
  assert.deepEqual(calls.filter(([, format]) => format === 'full'), [['/gmail/v1/users/me/messages/two', 'full']]);
});
