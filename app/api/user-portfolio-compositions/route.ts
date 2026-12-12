import { NextRequest, NextResponse } from 'next/server'
import { getCachedTradeData } from '@/lib/trade-data-cache'
import { getPortfolioCompositionsForTrades } from '@/lib/portfolio-cache-service'
import { logger } from '@/lib/logger'

export async function GET(request: NextRequest) {
  try {
    const userId = request.headers.get('x-user-id') || ''
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const trades = await getCachedTradeData(userId)
    return NextResponse.json(await getPortfolioCompositionsForTrades(trades))
  } catch (error) {
    logger.error('Error in user portfolio compositions endpoint:', error)
    return NextResponse.json(
      { error: 'Failed to calculate portfolio compositions' },
      { status: 500 }
    )
  }
}
