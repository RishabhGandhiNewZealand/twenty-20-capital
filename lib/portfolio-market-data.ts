import type { ChartResultArray } from 'yahoo-finance2/modules/chart'
import type { PortfolioHolding, TradeRecord } from '@/types/portfolio'
import cacheManager, { CacheKey } from './cache-manager'
import { logger } from './logger'
import yahooFinance from './yahoo-finance'
import { getPortfolioQuotes } from './portfolio-quotes'
import { valueHolding } from './portfolio'

const DAY = 86_400_000
const dateKey = (date: Date) => date.toISOString().slice(0, 10)
function yahooSymbol(ticker: string) {
  const symbol = ticker.trim().toUpperCase()
  return symbol === 'MFT' ? 'MFT.NZ' : symbol
}
const fxSymbol = (currency: string) => `NZD${currency}=X`

// Request equity and FX quotes together so both participate in freshness checks.
export async function getCurrentValuations(holdings: PortfolioHolding[], includeBenchmark = false) {
  const tickers = holdings.map(h => yahooSymbol(h.symbol))
  const pairs = foreignCurrencies(holdings.map(h => h.instrumentCurrency)).map(fxSymbol)
  const symbols = [...tickers, ...pairs]
  if (includeBenchmark) symbols.push('VT', fxSymbol('USD'))
  const quotes = await getPortfolioQuotes(symbols)
  const values = holdings.map((holding, index) => {
    const quote = quotes.get(tickers[index])!
    const currency = holding.instrumentCurrency
    const fx = currency === 'NZD' ? null : quotes.get(fxSymbol(currency))!
    const rate = fx ? 1 / fx.price : 1
    return {
      ...valueHolding(holding, quote.price, rate),
      quoteAsOf: fx && fx.asOf < quote.asOf ? fx.asOf : quote.asOf,
      quoteStale: quote.stale || Boolean(fx?.stale),
    }
  })
  return { values, quotes }
}

// Only cache market data. The fallback rates on individual trades belong to their owner.
async function getCloses(ticker: string, start: Date, end: Date): Promise<Map<string, number>> {
  const key = `${CacheKey.STOCK_PRICES}:${ticker}:${dateKey(start)}:${dateKey(end)}`
  const cached = await cacheManager.get<Map<string, number>>(key)
  if (cached) return cached.data

  const closes = new Map<string, number>()
  try {
    // Include the previous close for weekends and the whole final trading day.
    const result = (await yahooFinance.chart(
      yahooSymbol(ticker),
      {
        period1: new Date(start.getTime() - 7 * DAY),
        period2: new Date(Date.parse(dateKey(end)) + DAY),
        interval: '1d',
      },
      { validateResult: false }
    )) as ChartResultArray
    // Sydney's opening timestamp can fall on the previous UTC date.
    const tradingDay = new Intl.DateTimeFormat('sv-SE', {
      timeZone: result.meta?.exchangeTimezoneName || 'UTC',
    })
    for (const quote of result.quotes) {
      const price = ticker === 'VT' ? (quote.adjclose ?? quote.close) : quote.close
      if (price != null && Number.isFinite(price) && price > 0) {
        closes.set(tradingDay.format(quote.date), price)
      }
    }
  } catch (error) {
    logger.error(`Error fetching history for ${ticker}`, error)
  }
  // Retry an outage on the next request instead of caching the absence of a quote.
  if (closes.size) await cacheManager.set(key, closes, 300)
  return closes
}

export async function getHistoricalPrices(ticker: string, start: Date, end: Date) {
  const closes = await getCloses(ticker, start, end)
  const prices = new Map<string, number>()
  let lastPrice: number | undefined
  for (let time = start.getTime() - 7 * DAY; time <= end.getTime(); time += DAY) {
    const date = dateKey(new Date(time))
    lastPrice = closes.get(date) ?? lastPrice
    if (lastPrice && time >= start.getTime()) prices.set(date, lastPrice)
  }
  return prices
}

export async function getTickerPrices(tickers: string[], start: Date, end: Date) {
  return new Map(
    await Promise.all(
      tickers.map(async ticker => [ticker, await getHistoricalPrices(ticker, start, end)] as const)
    )
  )
}

function foreignCurrencies(currencies: string[]) {
  return [...new Set(currencies)].filter(currency => currency !== 'NZD')
}

// Yahoo and the ledger both quote foreign units per NZD. Invert once, then
// use the resulting NZD multiplier for every instrument in the same currency.
export async function getHistoricalRatesToNZD(
  currencies: string[],
  trades: TradeRecord[],
  start: Date,
  end: Date
) {
  const rates = new Map<string, Map<string, number>>()
  await Promise.all(
    foreignCurrencies(currencies).map(async currency => {
      const prices = await getHistoricalPrices(fxSymbol(currency), start, end)
      const values = new Map<string, number>()
      const recorded = trades.filter(
        t => t.instrumentCurrency === currency && Number.isFinite(t.exchRate) && t.exchRate > 0
      )
      let i = 0
      let fallback: number | undefined
      for (let time = start.getTime(); time <= end.getTime(); time += DAY) {
        const date = dateKey(new Date(time))
        while (i < recorded.length && recorded[i].date <= date) fallback = recorded[i++].exchRate
        const price = prices.get(date) ?? fallback
        if (price) values.set(date, 1 / price)
      }
      rates.set(currency, values)
    })
  )
  return rates
}
