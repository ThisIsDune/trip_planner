import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectGmail, searchGmail } from '../gmail-import.js';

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
      assert.match(url.searchParams.get('q'), /from:booking\.com/);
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
