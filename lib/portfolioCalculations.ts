import type { TradeRecord } from '@/types/portfolio'
import { FALLBACK_USD_TO_NZD_RATE, MIN_SHARE_THRESHOLD } from './constants'
import {
  CASH_NAME,
  CASH_SYMBOL,
  applyTradeToCashBalance,
  getTradeValueNZD,
  sortTradesInLedgerOrder,
} from './portfolio-cash'

type DailyPrices = Map<string, Map<string, number>>

export interface HoldingAtDate {
  symbol: string
  name: string
  shares: number
  value: number
  percentage: number
  currency: string
  isCash?: boolean
}

function rateToNZD(rates: DailyPrices, currency: string, date: string) {
  if (currency === 'NZD') return 1
  const rate = rates.get(currency)?.get(date)
  if (rate && Number.isFinite(rate) && rate > 0) return rate
  if (currency === 'USD') return FALLBACK_USD_TO_NZD_RATE
  throw new Error(`Missing NZD rate for ${currency} on ${date}`)
}

/** Each contribution buys VT in USD at that day's USD rate, regardless of the stock bought. */
export function calculateCapitalFlows(
  trades: TradeRecord[],
  rates: DailyPrices,
  vtPrices: Map<string, number>
) {
  const flows = new Map<string, { costBasis: number; vtShares: number; cash: number }>()
  let costBasis = 0
  let vtShares = 0
  let cash = 0
  for (const trade of sortTradesInLedgerOrder(trades)) {
    if (trade.type === 'Buy') {
      const contribution = Math.max(0, getTradeValueNZD(trade) - cash)
      costBasis += contribution
      const priceUSD = vtPrices.get(trade.date)
      if (priceUSD) vtShares += contribution / (priceUSD * rateToNZD(rates, 'USD', trade.date))
    }
    cash = applyTradeToCashBalance(cash, trade)
    flows.set(trade.date, { costBasis, vtShares, cash })
  }
  return flows
}

/** Daily totals and allocation charts must use the same close, FX rate and cash balance. */
export function calculateDailyCompositions(
  trades: TradeRecord[],
  tickerPrices: DailyPrices,
  rates: DailyPrices,
  startDate: Date,
  endDate: Date
) {
  const sorted = sortTradesInLedgerOrder(trades)
  const positions = new Map<string, { name: string; shares: number; currency: string }>()
  const compositions: Record<string, HoldingAtDate[]> = {}
  let cash = 0
  let index = 0
  for (let time = startDate.getTime(); time <= endDate.getTime(); time += 86_400_000) {
    const date = new Date(time).toISOString().slice(0, 10)
    // Include earlier trades when only one snapshot was requested.
    while (index < sorted.length && sorted[index].date <= date) {
      const trade = sorted[index++]
      const position = positions.get(trade.code) ?? {
        name: trade.name,
        shares: 0,
        currency: trade.instrumentCurrency,
      }
      position.shares += trade.type === 'Sell' ? -Math.abs(trade.qty) : trade.qty
      if (position.shares > MIN_SHARE_THRESHOLD) positions.set(trade.code, position)
      else positions.delete(trade.code)
      cash = applyTradeToCashBalance(cash, trade)
    }

    const holdings: HoldingAtDate[] = []
    for (const [symbol, position] of positions) {
      const price = tickerPrices.get(symbol)?.get(date)
      if (!price) continue
      const value = position.shares * price * rateToNZD(rates, position.currency, date)
      holdings.push({ symbol, ...position, value, percentage: 0 })
    }
    if (cash > 0.01) {
      holdings.push({
        symbol: CASH_SYMBOL,
        name: CASH_NAME,
        shares: cash,
        currency: 'NZD',
        value: cash,
        percentage: 0,
        isCash: true,
      })
    }
    if (holdings.length) {
      const total = holdings.reduce((sum, h) => sum + h.value, 0)
      for (const h of holdings) h.percentage = (h.value / total) * 100
      compositions[date] = holdings.sort((a, b) => b.value - a.value)
    }
  }
  return compositions
}

export function calculateDailyReturns(
  trades: TradeRecord[],
  tickerPrices: DailyPrices,
  rates: DailyPrices,
  vtPrices: Map<string, number>,
  startDate: Date,
  endDate: Date
) {
  const compositions = calculateDailyCompositions(trades, tickerPrices, rates, startDate, endDate)
  const flows = calculateCapitalFlows(trades, rates, vtPrices)
  const history = []
  let flow = { costBasis: 0, vtShares: 0, cash: 0 }
  for (let time = startDate.getTime(); time <= endDate.getTime(); time += 86_400_000) {
    const date = new Date(time).toISOString().slice(0, 10)
    flow = flows.get(date) ?? flow
    const portfolioValue = (compositions[date] ?? []).reduce((sum, h) => sum + h.value, 0)
    const vtValue = flow.vtShares * (vtPrices.get(date) ?? 0) * rateToNZD(rates, 'USD', date)
    if (portfolioValue > 0 || flow.costBasis > 0) {
      history.push({
        date,
        portfolioValue: Math.round(portfolioValue * 100) / 100,
        costBasis: Math.round(flow.costBasis * 100) / 100,
        sp500Value: Math.round(vtValue * 100) / 100,
      })
    }
  }
  return history
}
