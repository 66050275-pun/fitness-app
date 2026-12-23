import { getLocale } from '../i18n/index.ts';

/**
 * A release date ("2026-12-23", or "2026-09" when only the month is known) in the screen language.
 * It is a calendar date, so the device's time zone never moves it. Anything else is returned unchanged.
 */
export function formatReleaseDate(date: string, locale: string = getLocale()): string {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(date);
  if (!match) return date;
  const year = Number(match[1]), month = Number(match[2]) - 1, day = Number(match[3] ?? 1);
  const value = new Date(Date.UTC(year, month, day));
  // Date.UTC rolls 30 February over into March; such a date is not real.
  if (value.getUTCMonth() !== month || value.getUTCDate() !== day) return date;
  // English reads day first: "23 Dec 2026".
  return new Intl.DateTimeFormat(locale.startsWith('en') ? 'en-GB' : locale, {
    timeZone: 'UTC', year: 'numeric', ...(match[3] ? { day: 'numeric', month: 'short' } : { month: 'long' }),
  }).format(value);
}
