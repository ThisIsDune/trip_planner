import { minorUnits } from './model.js';

function field(text, names) {
  return text.match(new RegExp('^\\s*(?:' + names + ')[ \\t]*[:：][ \\t]*([^\\r\\n]+)', 'im'))?.[1].trim() ?? '';
}

export function readConfirmation(text, currency) {
  const provider = text.match(/\bbooking\.com\b/i) ? 'Booking.com' : text.match(/\btrip\.com\b/i) ? 'Trip.com' : '';
  const stay = /check[ -]?in\s*(?:date)?\s*[:：]|hotel name|property name|入住日期|酒店名称/i.test(text);
  const transport = /flight number|train number|航班号|车次/i.test(text);
  const attraction = /attraction name|景点名称/i.test(text);
  const reference = field(text, 'booking (?:number|reference|id|no\\.?)|confirmation (?:number|code)|reservation (?:number|id)|订单编号|订单号|预订编号|确认编号')
    .match(/^[A-Z0-9][A-Z0-9-]{3,39}(?![A-Z0-9-])/i)?.[0] ?? '';
  const subject = field(text, 'subject|主题');
  const title = field(text, 'hotel name|property name|accommodation name|attraction name|酒店名称|住宿名称|景点名称') || subject;
  const rawDate = field(text, 'check[ -]?in(?: date)?|departure date|visit date|入住日期|出发日期|游览日期');
  const isoDate = rawDate.match(/^\d{4}-\d{2}-\d{2}\b/)?.[0] ?? '';
  const parsedDate = new Date(isoDate);
  const date = Number.isFinite(+parsedDate) && parsedDate.toISOString().slice(0, 10) === isoDate ? isoDate : '';
  const price = field(text, 'total(?: price| cost| paid| amount)?|grand total|总价|总金额');
  const codeFirst = price.match(/^([A-Z]{3})\s*([\d,]+(?:\.\d+)?)$/i);
  const codeLast = price.match(/^([\d,]+(?:\.\d+)?)\s*([A-Z]{3})$/i);
  const priceCurrency = codeFirst?.[1] ?? codeLast?.[2];
  const priceAmount = codeFirst?.[2] ?? codeLast?.[1] ?? '';
  let cost = null;
  if (priceCurrency?.toUpperCase() === currency && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(priceAmount)) {
    try { cost = minorUnits(priceAmount.replaceAll(',', ''), currency); } catch {}
  }

  return { provider, title: title.slice(0, 120), reference, date, cost,
    category: stay ? 'stay' : transport ? 'transport' : attraction ? 'attraction' : undefined };
}
