export function getElapsedYears(startDate: string | null | undefined, endDate: string): number {
  if (!startDate) return 0
  const elapsedMs = Date.parse(endDate.slice(0, 10)) - Date.parse(startDate)
  return elapsedMs > 0 ? elapsedMs / (1000 * 60 * 60 * 24 * 365.25) : 0
}

// Cache TTL values (in milliseconds)
export const CACHE_TTL = {
  PORTFOLIO_HISTORY: 5 * 60 * 1000, // 5 minutes
  STOCK_PRICE: 60 * 1000, // 1 minute
  EXCHANGE_RATE: 10 * 60 * 1000, // 10 minutes
}

// Cache revalidation times (in seconds for Next.js)
export const CACHE_REVALIDATE = {
  STOCK_PRICE: 300, // 5 minutes
  EXCHANGE_RATE: 3600, // 1 hour
}

// USD to NZD exchange rate fallback
export const FALLBACK_USD_TO_NZD_RATE = 1.65
export const FALLBACK_NZD_TO_USD_RATE = 0.606

// Minimum share threshold for current holdings
export const MIN_SHARE_THRESHOLD = 0.001
