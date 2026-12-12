/**
 * Portfolio Graph Data Caching Service
 *
 * This service provides specialized caching for portfolio graph data,
 * integrating with the cache manager and handling portfolio-specific logic.
 */

import cacheManager, { CacheKey, CacheEvent } from './cache-manager'
import { getPublicPortfolioTrades } from './trade-data-cache'
import {
  calculateCapitalFlows,
  calculateDailyCompositions,
  calculateDailyReturns,
} from './portfolioCalculations'
import {
  getCurrentValuations,
  getHistoricalPrices,
  getHistoricalRatesToNZD,
  getTickerPrices,
} from './portfolio-market-data'
import { logger } from './logger'
import { MIN_SHARE_THRESHOLD } from './constants'
import { PORTFOLIO_QUOTE_REFRESH_SECONDS } from './portfolio-quote-freshness'
import { calculatePortfolioData } from './portfolio'
import type { CurrentPortfolioData, TradeRecord } from '@/types/portfolio'
import { revalidateTag } from 'next/cache'
import { CACHE_TAGS } from '@/lib/cache-config'
import { CASH_NAME, CASH_SYMBOL, sortTradesInLedgerOrder } from './portfolio-cash'

// Types
interface DailyPortfolioData {
  date: string
  portfolioValue: number
  costBasis: number
  sp500Value: number
}

interface PortfolioHistory {
  history: DailyPortfolioData[]
  firstTransactionDate: string | null
}

interface PortfolioComposition {
  compositions: any[]
  lastUpdated: string
}

// Cache TTL configuration (in seconds)
const CACHE_TTL = {
  PORTFOLIO_HISTORY: 1200, // 20 minutes
  PORTFOLIO_CURRENT: PORTFOLIO_QUOTE_REFRESH_SECONDS,
  PORTFOLIO_COMPOSITION: 1200, // 20 minutes
}

async function loadHistoricalMarketData(trades: TradeRecord[], start: Date, end: Date) {
  const tickers =
    start.getTime() === end.getTime()
      ? calculatePortfolioData(trades, MIN_SHARE_THRESHOLD).holdings.map(h => h.symbol)
      : [...new Set(trades.map(t => t.code))]
  const currencies = trades.map(t => t.instrumentCurrency)
  const [prices, rates] = await Promise.all([
    getTickerPrices(tickers, start, end),
    getHistoricalRatesToNZD(['USD', ...currencies], trades, start, end),
  ])
  return { prices, rates }
}

export async function getPortfolioHistoryForTrades(
  records: TradeRecord[]
): Promise<PortfolioHistory> {
  const trades = sortTradesInLedgerOrder(records)
  if (!trades.length) return { history: [], firstTransactionDate: null }
  const firstTransactionDate = trades[0].date
  const start = new Date(firstTransactionDate)
  const end = new Date()
  const [{ prices, rates }, vtPrices] = await Promise.all([
    loadHistoricalMarketData(trades, start, end),
    getHistoricalPrices('VT', start, end),
  ])
  return {
    firstTransactionDate,
    history: calculateDailyReturns(trades, prices, rates, vtPrices, start, end),
  }
}

export async function getPortfolioCompositionsForTrades(records: TradeRecord[], date?: string) {
  const trades = sortTradesInLedgerOrder(date ? records.filter(t => t.date <= date) : records)
  if (!trades.length) return {}
  const start = new Date(date ?? trades[0].date)
  const end = date ? start : new Date()
  const { prices, rates } = await loadHistoricalMarketData(trades, start, end)
  return calculateDailyCompositions(trades, prices, rates, start, end)
}

async function calculatePortfolioHistory() {
  return getPortfolioHistoryForTrades(await getPublicPortfolioTrades())
}

export async function getCachedPortfolioHistory(): Promise<PortfolioHistory> {
  return cacheManager.getOrSet(
    CacheKey.PORTFOLIO_HISTORY,
    calculatePortfolioHistory,
    CACHE_TTL.PORTFOLIO_HISTORY
  )
}

// User portfolios share the calculation and market quotes, never the cached public holdings.
export async function getCurrentPortfolioForTrades(
  records: TradeRecord[],
  minimumShares?: number
): Promise<CurrentPortfolioData> {
  const trades = sortTradesInLedgerOrder(records)
  const { holdings, exitedPositions } = calculatePortfolioData(trades, minimumShares)
  const start = new Date(trades[0]?.date ?? Date.now())
  const end = new Date()
  const [{ values, quotes }, vtPrices, historicalRates] = await Promise.all([
    getCurrentValuations(holdings, true),
    getHistoricalPrices('VT', start, end),
    getHistoricalRatesToNZD(['USD'], trades, start, end),
  ])
  const exchangeRate = 1 / quotes.get('NZDUSD=X')!.price
  const vtPrice = quotes.get('VT')!.price
  const quotesAsOf = values.map(h => h.quoteAsOf).sort()[0] ?? null
  const enrichedHoldings: CurrentPortfolioData['holdings'] = values
  const flows = calculateCapitalFlows(trades, historicalRates, vtPrices)
  const {
    cash: cashPositionNZD,
    costBasis: currentCostBasis,
    vtShares,
  } = flows.get(trades[trades.length - 1]?.date) ?? { cash: 0, costBasis: 0, vtShares: 0 }
  if (cashPositionNZD > 0.01) {
    enrichedHoldings.push({
      symbol: CASH_SYMBOL,
      name: CASH_NAME,
      shares: cashPositionNZD,
      currentPrice: 1,
      avgPriceInstrument: 1,
      currentValueNZD: cashPositionNZD,
      costBasisNZD: cashPositionNZD,
      gainNZD: 0,
      gainPercent: 0,
      allocation: 0,
      currency: 'NZD',
      gainNative: 0,
      gainPercentNative: 0,
      isCash: true,
      quoteAsOf: null,
      quoteStale: false,
    })
  }

  const totalValue = enrichedHoldings.reduce((sum, h) => sum + h.currentValueNZD, 0)
  enrichedHoldings.forEach(holding => {
    holding.allocation = totalValue > 0 ? (holding.currentValueNZD / totalValue) * 100 : 0
  })
  enrichedHoldings.sort((a, b) => b.allocation - a.allocation)

  const sp500Value = vtShares * vtPrice * exchangeRate
  const totalGain = totalValue - currentCostBasis
  const totalGainPercent = currentCostBasis > 0 ? (totalGain / currentCostBasis) * 100 : 0
  const sp500GainNZD = sp500Value - currentCostBasis
  const sp500GainPercent = currentCostBasis > 0 ? (sp500GainNZD / currentCostBasis) * 100 : 0

  return {
    holdings: enrichedHoldings,
    exitedPositions,
    firstTransactionDate: trades[0]?.date ?? null,
    summary: {
      totalValueNZD: totalValue,
      totalCostBasisNZD: currentCostBasis,
      totalGainNZD: totalGain,
      totalGainPercent,
      cashPositionNZD,
      sp500Value,
      sp500GainNZD,
      sp500GainPercent,
      exchangeRate,
    },
    lastUpdated: new Date().toISOString(),
    quotesAsOf,
    quotesStale: [...quotes.values()].some(quote => quote.stale),
  }
}

async function calculateCurrentPortfolioData() {
  return getCurrentPortfolioForTrades(await getPublicPortfolioTrades())
}

/**
 * Get cached current portfolio data
 */
export async function getCachedPortfolioCurrentData(): Promise<CurrentPortfolioData> {
  return cacheManager.getOrSet(
    CacheKey.PORTFOLIO_CURRENT,
    calculateCurrentPortfolioData,
    CACHE_TTL.PORTFOLIO_CURRENT
  )
}

/**
 * Get cached portfolio composition data
 */
export async function getCachedPortfolioComposition(): Promise<PortfolioComposition> {
  return cacheManager.getOrSet(
    CacheKey.PORTFOLIO_COMPOSITION,
    async () => {
      const { holdings } = await getCachedPortfolioCurrentData()

      // Calculate composition percentages
      const totalValue = holdings.reduce((sum, h) => sum + h.currentValueNZD, 0)
      const compositions = holdings.map(h => ({
        symbol: h.symbol,
        name: h.name,
        value: h.currentValueNZD,
        percentage: totalValue > 0 ? (h.currentValueNZD / totalValue) * 100 : 0,
        color: '#000000',
      }))

      // Sort by percentage descending
      compositions.sort((a, b) => b.percentage - a.percentage)

      return {
        compositions,
        lastUpdated: new Date().toISOString(),
      }
    },
    CACHE_TTL.PORTFOLIO_COMPOSITION
  )
}

/**
 * Register cache refresh callbacks
 */
export function registerPortfolioCacheRefreshCallbacks(): void {
  // Register refresh callback for portfolio history
  cacheManager.registerRefreshCallback(CacheKey.PORTFOLIO_HISTORY, calculatePortfolioHistory)

  // Register refresh callback for current portfolio (use the same logic as the cache getter)
  cacheManager.registerRefreshCallback(
    CacheKey.PORTFOLIO_CURRENT,
    calculateCurrentPortfolioData,
    CACHE_TTL.PORTFOLIO_CURRENT
  )

  // Register refresh callback for portfolio composition
  cacheManager.registerRefreshCallback(CacheKey.PORTFOLIO_COMPOSITION, async () => {
    const { holdings } = await getCachedPortfolioCurrentData()
    const totalValue = holdings.reduce((sum, h) => sum + h.currentValueNZD, 0)
    const compositions = holdings.map(h => ({
      symbol: h.symbol,
      name: h.name,
      value: h.currentValueNZD,
      percentage: totalValue > 0 ? (h.currentValueNZD / totalValue) * 100 : 0,
      color: '#000000',
    }))

    compositions.sort((a, b) => b.percentage - a.percentage)

    return {
      compositions,
      lastUpdated: new Date().toISOString(),
    }
  })

  logger.info('Portfolio cache refresh callbacks registered')
}

/**
 * Invalidate portfolio caches (called after trade updates)
 */
export async function invalidatePortfolioCaches(): Promise<void> {
  await cacheManager.invalidateOnTradeUpdate()

  // Invalidate Next.js cache tags
  try {
    revalidateTag(CACHE_TAGS.PORTFOLIO_COMPOSITIONS, { expire: 0 })
    revalidateTag(CACHE_TAGS.TRADE_DATA, { expire: 0 })
    revalidateTag(CACHE_TAGS.PORTFOLIO_HISTORY, { expire: 0 })
    logger.info('Next.js cache tags invalidated')
  } catch (error) {
    logger.error('Error invalidating Next.js cache tags:', error)
  }
}

/**
 * Warm up portfolio caches by pre-fetching data
 */
export async function warmUpPortfolioCaches(): Promise<void> {
  logger.info('Warming up portfolio caches...')

  try {
    // Pre-fetch all portfolio data in parallel
    const startTime = Date.now()

    await Promise.all([
      getCachedPortfolioHistory(),
      getCachedPortfolioCurrentData(),
      getCachedPortfolioComposition(),
    ])

    const duration = Date.now() - startTime
    logger.info(`Portfolio caches warmed up in ${duration}ms`)
  } catch (error) {
    logger.error('Error warming up portfolio caches:', error)
  }
}

// Listen for cache events
cacheManager.on(CacheEvent.TRADE_UPDATED, () => {
  logger.info('Trade update event received, portfolio caches invalidated')
})

cacheManager.on(CacheEvent.CACHE_EXPIRED, data => {
  logger.info(`Cache expired event: ${data.key}`)
})

// Export the service
export default {
  getCachedPortfolioHistory,
  getCachedPortfolioCurrentData,
  getCachedPortfolioComposition,
  invalidatePortfolioCaches,
  warmUpPortfolioCaches,
  registerPortfolioCacheRefreshCallbacks,
}
