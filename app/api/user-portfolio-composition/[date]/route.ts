import { NextRequest, NextResponse } from 'next/server'
import { getCachedTradeData } from '@/lib/trade-data-cache'
import { getPortfolioCompositionsForTrades } from '@/lib/portfolio-cache-service'
import { logger } from '@/lib/logger'

export async function GET(request: NextRequest, { params }: { params: Promise<{ date: string }> }) {
  try {
    const userId = request.headers.get('x-user-id') || ''
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { date } = await params
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) {
      return NextResponse.json({ error: 'Invalid date' }, { status: 400 })
    }
    const trades = await getCachedTradeData(userId)
    const compositions = await getPortfolioCompositionsForTrades(trades, date)
    const holdings = compositions[date] ?? []
    const totalValue = holdings.reduce((sum, h) => sum + h.value, 0)
    return NextResponse.json({ date, holdings, totalValue, cached: false })
  } catch (error) {
    logger.error('Error calculating user portfolio composition:', error)
    return NextResponse.json(
      { error: 'Failed to calculate portfolio composition' },
      { status: 500 }
    )
  }
}
