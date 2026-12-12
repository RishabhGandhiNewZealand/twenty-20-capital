import { NextRequest, NextResponse } from 'next/server'
import { getCachedTradeData } from '@/lib/trade-data-cache'
import { getPortfolioHistoryForTrades } from '@/lib/portfolio-cache-service'

export async function GET(request: NextRequest) {
  const userId = request.headers.get('x-user-id') || ''
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const trades = await getCachedTradeData(userId)
  const data = await getPortfolioHistoryForTrades(trades)
  return NextResponse.json(
    {
      ...data,
      lastUpdated: new Date().toISOString(),
      cached: false,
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
