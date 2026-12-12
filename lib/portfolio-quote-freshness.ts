export const PORTFOLIO_QUOTE_REFRESH_SECONDS = 300

const markets = [
  { timeZone: 'America/New_York', opens: 9 * 60 + 30, refreshUntil: 16 * 60 + 30 },
  { timeZone: 'Australia/Sydney', opens: 10 * 60, refreshUntil: 16 * 60 + 30 },
  { timeZone: 'Pacific/Auckland', opens: 10 * 60, refreshUntil: 17 * 60 + 30 },
].map(({ timeZone, ...session }) => ({
  ...session,
  clock: new Intl.DateTimeFormat('en-NZ', {
    timeZone,
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }),
}))

export function shouldRefreshPortfolioQuotes(now: Date) {
  return markets.some(({ clock, opens, refreshUntil }) => {
    const parts = clock.formatToParts(now)
    const weekday = parts.find(part => part.type === 'weekday')?.value
    const hour = Number(parts.find(part => part.type === 'hour')?.value)
    const minute = Number(parts.find(part => part.type === 'minute')?.value)
    const minutes = hour * 60 + minute
    return weekday !== 'Sat' && weekday !== 'Sun' && minutes >= opens && minutes < refreshUntil
  })
}

export function formatPortfolioQuoteTime(timestamp: string) {
  return new Date(timestamp).toLocaleString('en-NZ', {
    timeZone: 'Pacific/Auckland',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}
