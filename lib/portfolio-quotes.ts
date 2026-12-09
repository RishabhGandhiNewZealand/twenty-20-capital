import cacheManager from './cache-manager'
import { logger } from './logger'
import { PORTFOLIO_QUOTE_REFRESH_SECONDS } from './portfolio-quote-freshness'
import yahooFinance from './yahoo-finance'

const LAST_QUOTE_TTL = 7 * 24 * 60 * 60

interface PortfolioQuote {
  price: number
  asOf: string
  stale: boolean
}

const pendingQuotes = new Map<string, Promise<Map<string, PortfolioQuote>>>()

export class PortfolioQuoteUnavailableError extends Error {}

function parsePrice(price: number | undefined, time: Date | undefined): PortfolioQuote | undefined {
  if (price === undefined || !Number.isFinite(price) || price <= 0) return
  if (!time || !Number.isFinite(time.getTime())) return
  return { price, asOf: time.toISOString(), stale: false }
}

async function fetchPortfolioQuotes(tickers: string[]) {
  const quotes = await yahooFinance.quote(tickers, { return: 'map' }).catch(error => {
    logger.error('Error fetching current portfolio quotes:', error)
    return undefined
  })

  const entries = await Promise.all(tickers.map(async symbol => {
    const cacheKey = `portfolio:last-quote:${symbol}`
    const lastQuote = (await cacheManager.get<PortfolioQuote>(cacheKey))?.data
    const quote = quotes?.get(symbol)
    const current = parsePrice(quote?.regularMarketPrice, quote?.regularMarketTime)

    if (current && (!lastQuote || current.asOf >= lastQuote.asOf)) {
      const allowedAgeMs = (
        Math.max(0, quote?.exchangeDataDelayedBy ?? 0) * 60 + PORTFOLIO_QUOTE_REFRESH_SECONDS * 2
      ) * 1000
      current.stale =
        quote?.marketState === 'REGULAR' && Date.now() - Date.parse(current.asOf) > allowedAgeMs
      if (!lastQuote || current.asOf > lastQuote.asOf) {
        await cacheManager.set(cacheKey, current, LAST_QUOTE_TTL)
      }
      if (!current.stale) return [symbol, current] as const
    }

    if (lastQuote && (!current || current.asOf < lastQuote.asOf)) {
      return [symbol, { ...lastQuote, stale: true }] as const
    }

    // Chart metadata can have a newer trade when the quote endpoint is behind.
    const chart = await yahooFinance.chart(symbol, {
      period1: new Date(Date.now() - LAST_QUOTE_TTL * 1000),
      interval: '1d',
    }).catch(error => {
      logger.error(`Error fetching fallback portfolio quote for ${symbol}:`, error)
      return undefined
    })
    const chartQuote = parsePrice(chart?.meta.regularMarketPrice, chart?.meta.regularMarketTime)
    if (chartQuote && (!current || chartQuote.asOf > current.asOf)) {
      chartQuote.stale = true
      await cacheManager.set(cacheKey, chartQuote, LAST_QUOTE_TTL)
      return [symbol, chartQuote] as const
    }
    if (current) return [symbol, current] as const
    throw new PortfolioQuoteUnavailableError(`Quote unavailable for ${symbol}`)
  }))

  return new Map(entries)
}

export function getPortfolioQuotes(symbols: string[]) {
  const tickers = [...new Set(symbols)].sort()
  const cacheKey = JSON.stringify(tickers)
  const pending = pendingQuotes.get(cacheKey)
  if (pending) return pending

  const request = fetchPortfolioQuotes(tickers).finally(() => pendingQuotes.delete(cacheKey))
  pendingQuotes.set(cacheKey, request)
  return request
}
