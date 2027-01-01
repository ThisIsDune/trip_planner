const wallMinute = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const zonedInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const namedZone = /^[a-z][\w+-]*(?:\/[\w+-]+)*$/i;
const hour = 60 * 60 * 1000;

function formatterFor(zone) {
  if (typeof zone !== 'string' || !namedZone.test(zone)) return null;
  try {
    return new Intl.DateTimeFormat('en', {
      timeZone: zone, calendar: 'iso8601', numberingSystem: 'latn', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function formatWall(formatter, milliseconds) {
  const { year, month, day, hour, minute, second } = Object.fromEntries(
    formatter.formatToParts(new Date(milliseconds)).map(({ type, value }) => [type, value])
  );
  return `${year.padStart(4, '0')}-${month}-${day}T${hour}:${minute}:${second}`;
}

function wallAsUTC(value) {
  if (typeof value !== 'string' || !wallMinute.test(value) || value.startsWith('0000')) return NaN;
  const guess = Date.parse(value + ':00Z');
  return Number.isFinite(guess) && new Date(guess).toISOString().slice(0, 16) === value ? guess : NaN;
}

export function resolveWallTime(value, zone) {
  const invalid = { status: 'invalid', instants: [] };
  const guess = wallAsUTC(value);
  if (!Number.isFinite(guess)) return invalid;
  const formatter = formatterFor(zone);
  if (!formatter) return invalid;

  // Sample nearby offsets, then round-trip each candidate so an overlap yields both instants and a gap yields none.
  const candidates = new Set();
  for (let at = guess - 36 * hour; at <= guess + 36 * hour; at += 6 * hour) {
    const offset = Date.parse(formatWall(formatter, at) + 'Z') - at;
    if (Number.isFinite(offset)) candidates.add(guess - offset);
  }
  const instants = [...candidates].filter(at => formatWall(formatter, at) === value + ':00')
    .sort((a, b) => a - b).map(at => new Date(at).toISOString());
  return { status: instants.length === 0 ? 'gap' : instants.length === 1 ? 'unique' : 'overlap', instants };
}

export function wallTimeInZone(instant, zone) {
  if (typeof instant !== 'string' || !zonedInstant.test(instant)) return '';
  if (!Number.isFinite(wallAsUTC(instant.slice(0, 16)))) return '';
  const milliseconds = Date.parse(instant);
  const formatter = formatterFor(zone);
  return formatter && Number.isFinite(milliseconds) ? formatWall(formatter, milliseconds).slice(0, 16) : '';
}
