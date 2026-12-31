import { htmlLines } from './email-html.js';
import { structuredDrafts } from './email-structured.js';
import { readSender } from './email-senders.js';
import { maxFileBytes } from './files.js';
import { readConfirmation } from './import-booking.js';
import { isJourney, journeyTitle } from './travelers.js';

const sharedFields = ['provider', 'reference', 'cost', 'foreignPrice'];
const hasValue = value => value != null && value !== '';

export function offeredFiles(parts, messageId) {
  return parts.flatMap(({ filename: name, mimeType, body }) => {
    const { attachmentId, size } = body ?? {};
    if (typeof name !== 'string' || !name.trim() || typeof attachmentId !== 'string' || !attachmentId.trim()) return [];
    if (!Number.isInteger(size) || size <= 0 || size > maxFileBytes) return [];
    if (!/^application\/pdf$/i.test(mimeType) && !/\.pdf$/i.test(name)) return [];
    return [{ name, messageId, attachmentId, size, offer: !/receipt|invoice|rechnung|facture|发票|收据/i.test(name) }];
  });
}

function merge(...drafts) {
  const result = {};
  for (const draft of drafts) {
    for (const [key, value] of Object.entries(draft ?? {})) {
      if (!Object.hasOwn(result, key) || !hasValue(result[key])) result[key] = value;
    }
  }
  return result;
}

function withoutLegs({ legs, legIndex, legCount, ...draft }) {
  return draft;
}

const service = number => (number ?? '').replace(/\s+/g, '').toUpperCase();
const sameService = (a, b) => a.number && b.number && service(a.number) === service(b.number);
const sameServiceDay = (a, b) => sameService(a, b) && (!a.date || !b.date || a.date === b.date);

// Match numbered journeys by service and date, and use the route or start time to identify unnumbered journeys.
function matches(journey, candidate) {
  for (const key of ['category', 'kind', 'date']) {
    if (journey[key] && candidate[key] && journey[key] !== candidate[key]) return false;
  }
  if (journey.number && candidate.number) return sameService(journey, candidate);
  return ['from', 'to', 'startTime'].every(key => !journey[key] || !candidate[key] || journey[key] === candidate[key]);
}

function matchingDrafts(journeys, drafts) {
  const unused = new Set(drafts);
  return journeys.map((journey, index) => {
    if (unused.delete(journey)) return journey;
    // Repeated services such as "VY 2016" on the same date need a unique departure time in both layers.
    const repeated = journeys.some(other => other !== journey && sameServiceDay(journey, other))
      || drafts.filter(draft => sameServiceDay(journey, draft)).length > 1;
    const candidates = [...unused].filter(draft => matches(journey, draft));
    if (repeated) {
      if (!journey.startTime || journeys.some(other => other !== journey && sameServiceDay(journey, other) && other.startTime === journey.startTime)) {
        return undefined;
      }
      const departures = candidates.filter(draft => draft.startTime === journey.startTime);
      if (departures.length !== 1) return undefined;
      unused.delete(departures[0]);
      return departures[0];
    }
    const match = candidates.find(draft => sameService(journey, draft))
      ?? candidates.find(draft => ['from', 'to', 'startTime'].some(key => draft[key] && draft[key] === journey[key]))
      ?? (index === 0 && candidates.length === 1 ? candidates[0] : undefined);
    unused.delete(match);
    return match;
  });
}

function textHeaders(lines) {
  const headers = {};
  for (const line of lines) {
    if (!line.trim()) continue;
    const match = line.match(/^\s*(from|to|subject|date|sent|cc|bcc):[ \t]*(.*)$/i);
    if (!match) break;
    const key = match[1].toLowerCase();
    headers[key] ??= match[2].trim();
  }
  return headers;
}

export function readEmail({ from = '', subject = '', html = '', text = '', attachments = [] }, currency, trip = null) {
  const textLines = text.split(/\r\n?|\n/);
  const lines = html ? htmlLines(html) : textLines;
  const headers = html ? {} : textHeaders(textLines);
  const sender = readSender(from || headers.from || '', lines, subject || headers.subject || '', currency)
    ?? (html && text ? readSender(from, textLines, subject, currency) : null);
  if (sender?.notice) return null;

  const body = text || lines.join('\n');
  const envelope = [from && 'From: ' + from, subject && 'Subject: ' + subject].filter(Boolean);
  const fallback = readConfirmation([...envelope, body].join('\n'), currency, trip);
  const structured = html ? structuredDrafts(html) : [];
  if (!structured.length && !sender) {
    if (!fallback.reference && !fallback.date) return null;
    return attachments.length ? { ...fallback, attachments } : fallback;
  }

  const senderFields = sender ? withoutLegs(sender) : {};
  const senderDrafts = sender?.legs?.map((leg, index) => merge(leg, { kind: 'flight', category: 'transport', provider: senderFields.provider }, index === 0 ? senderFields : null))
    ?? (sender ? [merge(senderFields, senderFields.kind ? { category: 'transport' } : null)] : []);
  const fallbackFirst = withoutLegs(fallback);
  const fallbackDrafts = [fallbackFirst, ...(fallback.legs ?? []).map(withoutLegs)];
  const layers = [structured, senderDrafts, fallbackDrafts];
  const itinerary = layers.map(drafts => drafts.filter(isJourney)).find(drafts => drafts.length > 1);
  const journeys = itinerary ?? [layers.find(drafts => drafts.length)[0]];
  const [structuredMatches, senderMatches, fallbackMatches] = layers.map(drafts => matchingDrafts(journeys, drafts));

  const top = merge(structuredMatches[0], senderMatches[0], senderFields, fallbackMatches[0], fallbackFirst);
  const shared = Object.fromEntries(sharedFields.map(key => [key, top[key]]));
  const empty = Object.fromEntries(Object.entries(fallbackFirst).filter(([, value]) => !hasValue(value)));
  const legs = journeys.map((_, index) => {
    const draft = merge(structuredMatches[index], senderMatches[index], fallbackMatches[index], shared, empty);
    if (isJourney(draft)) draft.title = (journeyTitle(draft) || draft.title || '').slice(0, 120);
    if (journeys.length > 1) {
      draft.legIndex = index + 1;
      draft.legCount = journeys.length;
    }
    return draft;
  });
  return { ...legs[0], ...(legs.length > 1 ? { legs: legs.slice(1) } : {}), ...(attachments.length ? { attachments } : {}) };
}
