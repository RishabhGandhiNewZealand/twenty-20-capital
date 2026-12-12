import { FALLBACK_USD_TO_NZD_RATE } from './constants'
import { TradeRecord } from '@/types/portfolio'

export const CASH_SYMBOL = 'CASH'
export const CASH_NAME = 'Cash (NZD)'

const TRADE_TYPE_ORDER: Record<TradeRecord['type'], number> = {
  Sell: 0,
  Buy: 1,
  Reinvestment: 2,
}

/**
 * Return trades in ledger order. Sells are processed before buys on the same
 * date so sale proceeds can fund another purchase made that day.
 */
export function sortTradesInLedgerOrder(trades: TradeRecord[]): TradeRecord[] {
  return [...trades].sort((a, b) => {
    const dateComparison = new Date(a.date).getTime() - new Date(b.date).getTime()
    if (dateComparison !== 0) return dateComparison
    return TRADE_TYPE_ORDER[a.type] - TRADE_TYPE_ORDER[b.type]
  })
}

/**
 * Trades normally store their final NZD value. The price-based calculation is
 * retained as a defensive fallback for older or incomplete records.
 */
export function getTradeValueNZD(trade: TradeRecord): number {
  const storedValue = Number(trade.value)
  if (Number.isFinite(storedValue) && Math.abs(storedValue) > 0) {
    return Math.abs(storedValue)
  }

  return calculateTradeValueNZD(trade)
}

/** exchRate is units of the instrument currency per NZD, including for AUD and CAD. */
export function calculateTradeValueNZD(trade: TradeRecord): number {
  const quantity = Math.abs(Number(trade.qty) || 0)
  const price = Math.abs(Number(trade.price) || 0)
  const toNZD = (amount: number, currency: string) => {
    if (!amount || currency === 'NZD') return amount
    if (currency !== trade.instrumentCurrency && trade.instrumentCurrency !== 'NZD') {
      throw new Error('Brokerage needs its own exchange rate or an NZD amount')
    }
    if (Number.isFinite(trade.exchRate) && trade.exchRate > 0) return amount / trade.exchRate
    if (currency === 'USD') return amount * FALLBACK_USD_TO_NZD_RATE
    throw new Error(`Missing NZD exchange rate for ${currency}`)
  }
  const grossValueNZD = toNZD(quantity * price, trade.instrumentCurrency)

  const brokerage = Math.abs(Number(trade.brokerage) || 0)
  const brokerageNZD = toNZD(brokerage, trade.brokerageCurrency)

  return trade.type === 'Sell'
    ? Math.max(0, grossValueNZD - brokerageNZD)
    : grossValueNZD + brokerageNZD
}

/**
 * Cash is never withdrawn: sale proceeds accumulate and subsequent buys use
 * that balance before they are treated as new portfolio contributions.
 */
export function applyTradeToCashBalance(cashBalanceNZD: number, trade: TradeRecord): number {
  const tradeValueNZD = getTradeValueNZD(trade)

  if (trade.type === 'Sell') {
    return cashBalanceNZD + tradeValueNZD
  }

  if (trade.type === 'Buy') {
    return Math.max(0, cashBalanceNZD - tradeValueNZD)
  }

  return cashBalanceNZD
}

export function calculateCashBalanceNZD(trades: TradeRecord[]): number {
  return sortTradesInLedgerOrder(trades).reduce(applyTradeToCashBalance, 0)
}
