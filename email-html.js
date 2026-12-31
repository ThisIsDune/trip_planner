const named = { nbsp: '\u00a0', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", eacute: 'é', egrave: 'è', agrave: 'à', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß', ndash: '–', mdash: '—', rarr: '→', hellip: '…' };
const voidTags = new Set(['meta', 'link', 'br', 'img', 'hr', 'input']);
const skipTags = new Set(['head', 'style', 'script', 'title']);
const blockTags = new Set(['br', 'p', 'div', 'tr', 'td', 'th', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table']);

// "Caf&eacute; &#8211;" becomes "Café –"; an unknown name such as "&bogus;" stays as written.
function decode(text) {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (all, dec, hex, name) => {
    if (name) return named[name.toLowerCase()] ?? all;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

// An attribute list as an object of lower-case names: ' itemprop="airline" itemscope' gives { itemprop: 'airline', itemscope: '' }.
function attributes(source) {
  const attrs = {};
  for (const [, name, double, single, bare] of source.matchAll(/([^\s=\/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    attrs[name.toLowerCase()] = decode(double ?? single ?? bare ?? '');
  }
  return attrs;
}

// Walks the markup as text, opening tags, closing tags, and raw script or style bodies marked with their tag and attributes.
function* tokens(html) {
  const pattern = /<!--[\s\S]*?(?:-->|$)|<[!?][^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(html))) {
    if (match.index > last) yield { text: html.slice(last, match.index) };
    last = pattern.lastIndex;
    if (!match[2]) continue;
    const name = match[2].toLowerCase();
    if (match[1]) { yield { close: name }; continue; }
    const attrs = attributes(match[3]);
    yield { open: name, attrs, selfClosing: voidTags.has(name) || match[3].trimEnd().endsWith('/') };
    if (name === 'script' || name === 'style') {
      const end = html.slice(last).search(new RegExp('</' + name + '(?=[\\s/>])', 'i'));
      const stop = end < 0 ? html.length : last + end;
      yield { raw: html.slice(last, stop), tag: name, attrs, closed: end >= 0 };
      pattern.lastIndex = last = stop;
    }
  }
  if (last < html.length) yield { text: html.slice(last) };
}

const tidy = text => text.replace(/[\u200b-\u200d\ufeff\u00ad]/g, '').replace(/\s+/g, ' ').trim();

// The visible text runs of an email in document order: "<td>BCN</td><td>GRX</td>" gives ['BCN', 'GRX']. Head, style,
// script and title are skipped, and a block or cell boundary always ends a run.
export function htmlLines(html) {
  const lines = [];
  let run = '';
  let skipping = '';
  const flush = () => {
    const line = tidy(run);
    if (line) lines.push(line);
    run = '';
  };
  for (const token of tokens(html)) {
    if ('raw' in token) continue;
    const name = token.open ?? token.close;
    if (skipping) {
      if (token.close === skipping) skipping = '';
      continue;
    }
    if (token.open && skipTags.has(name) && !token.selfClosing) { skipping = name; continue; }
    if (name) {
      if (blockTags.has(name)) flush();
    } else {
      run += decode(token.text);
    }
  }
  flush();
  return lines;
}

// Every application/ld+json block parsed, top-level arrays flattened: a block of [a, b] gives a then b. A block that is
// not valid JSON ("{oops") is skipped.
export function jsonLd(html) {
  const items = [];
  for (const { raw, tag, attrs, closed } of tokens(html)) {
    if (tag !== 'script' || !closed || attrs.type?.trim().toLowerCase() !== 'application/ld+json') continue;
    try {
      items.push(...[JSON.parse(raw)].flat());
    } catch { /* a broken block is skipped */ }
  }
  return items;
}

// Top-level itemscope items shaped like JSON-LD, so one mapper reads both: a FlightReservation with an itemprop
// "reservationFor" Flight inside becomes { '@type': 'FlightReservation', reservationFor: { '@type': 'Flight', … } }.
// A value comes from content, then href, then the element's text.
export function microdata(html) {
  const items = [];
  const stack = [];
  const nearestScope = () => stack.findLast(entry => entry.item)?.item;
  const store = (item, prop, value) => {
    if (!item) return;
    item[prop] = prop in item ? [item[prop]].flat().concat([value]) : value;
  };
  const close = name => {
    const at = stack.findLastIndex(entry => entry.name === name);
    if (at < 0) return;
    for (const entry of stack.splice(at).reverse()) {
      if (entry.prop && !entry.item) store(nearestScope(), entry.prop, entry.value ?? tidy(entry.text));
    }
  };
  for (const token of tokens(html)) {
    if ('raw' in token) continue;
    if (token.close) { close(token.close); continue; }
    if (token.text !== undefined) {
      for (const entry of stack) if (entry.prop && !entry.item) entry.text += decode(token.text);
      continue;
    }
    const { open: name, attrs } = token;
    const entry = { name, text: '' };
    if ('itemscope' in attrs) {
      entry.item = { '@type': (attrs.itemtype ?? '').split('/').filter(Boolean).pop() ?? '' };
      if (attrs.itemprop) store(nearestScope(), attrs.itemprop, entry.item);
      else if (!nearestScope()) items.push(entry.item);
    } else if (attrs.itemprop) {
      entry.prop = attrs.itemprop;
      entry.value = attrs.content ?? attrs.href;
    }
    if (token.selfClosing) {
      if (entry.prop && !entry.item) store(nearestScope(), entry.prop, entry.value ?? '');
    } else {
      stack.push(entry);
    }
  }
  return items;
}
