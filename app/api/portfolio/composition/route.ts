import { NextResponse } from 'next/server'
import { getPublicPortfolioTrades } from '@/lib/trade-data-cache'
import { getCurrentValuations } from '@/lib/portfolio-market-data'
import { CASH_NAME, CASH_SYMBOL, calculateCashBalanceNZD } from '@/lib/portfolio-cash'
import { calculatePortfolioData } from '@/lib/portfolio'
import { MIN_SHARE_THRESHOLD } from '@/lib/constants'
import type { HoldingAtDate } from '@/lib/portfolioCalculations'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  try {
    const trades = await getPublicPortfolioTrades()

    if (!trades || trades.length === 0) {
      return NextResponse.json({ error: 'No trades found' }, { status: 404 })
    }

    const { holdings } = calculatePortfolioData(trades, MIN_SHARE_THRESHOLD)
    const { values } = await getCurrentValuations(holdings)
    let totalPortfolioValue = 0
    const portfolio: HoldingAtDate[] = []
    values.forEach(h => {
      const value = h.currentValueNZD
      if (value > 0.01) {
        totalPortfolioValue += value
        portfolio.push({
          symbol: h.symbol,
          name: h.name,
          shares: h.shares,
          value,
          currency: h.currency,
          percentage: 0, // Calc later
        })
      }
    })

    const cashPositionNZD = calculateCashBalanceNZD(trades)
    if (cashPositionNZD > 0.01) {
      totalPortfolioValue += cashPositionNZD
      portfolio.push({
        symbol: CASH_SYMBOL,
        name: CASH_NAME,
        shares: cashPositionNZD,
        value: cashPositionNZD,
        currency: 'NZD',
        percentage: 0,
        isCash: true,
      })
    }

    portfolio.forEach(p => {
      p.percentage = totalPortfolioValue > 0 ? (p.value / totalPortfolioValue) * 100 : 0
    })

    // Sort by value (desc)
    portfolio.sort((a, b) => b.value - a.value)

    return NextResponse.json({
      timestamp: new Date().toISOString(),
      totalValue: totalPortfolioValue,
      cashPositionNZD,
      holdings: portfolio,
    })
  } catch (error) {
    console.error('Portfolio Snapshot Error:', error)
    return NextResponse.json({ error: 'Failed to calculate portfolio snapshot' }, { status: 500 })
  }
}
