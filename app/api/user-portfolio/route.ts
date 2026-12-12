import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { FALLBACK_USD_TO_NZD_RATE, MIN_SHARE_THRESHOLD } from '@/lib/constants'
import { getCachedTradeData } from '@/lib/trade-data-cache'
import { getCurrentPortfolioForTrades } from '@/lib/portfolio-cache-service'

export async function GET(request: NextRequest) {
  try {
    const userId = request.headers.get('x-user-id') || ''
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const trades = await getCachedTradeData(userId)
    if (!trades || trades.length === 0) {
      return NextResponse.json(
        {
          holdings: [],
          firstTransactionDate: null,
          summary: {
            totalValueNZD: 0,
            totalCostBasisNZD: 0,
            totalGainNZD: 0,
            totalGainPercent: 0,
            cashPositionNZD: 0,
            sp500Value: 0,
            sp500GainNZD: 0,
            sp500GainPercent: 0,
            exchangeRate: FALLBACK_USD_TO_NZD_RATE,
          },
          lastUpdated: new Date().toISOString(),
        },
        {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
            Pragma: 'no-cache',
            Expires: '0',
          },
        }
      )
    }

    const data = await getCurrentPortfolioForTrades(trades, MIN_SHARE_THRESHOLD)
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
      },
    })
  } catch (error) {
    logger.error('Error fetching user portfolio current data:', error)
    return NextResponse.json({ error: 'Failed to fetch portfolio data' }, { status: 500 })
  }
}
