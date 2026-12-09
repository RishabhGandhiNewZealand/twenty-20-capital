import { NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { getCachedPortfolioCurrentData } from '@/lib/portfolio-cache-service'
import { PortfolioQuoteUnavailableError } from '@/lib/portfolio-quotes'

export async function GET() {
  try {
    const data = await getCachedPortfolioCurrentData()
    return NextResponse.json({
      holdings: data.holdings,
      exitedPositions: data.exitedPositions,
      summary: data.summary,
      firstTransactionDate: data.firstTransactionDate,
      lastUpdated: data.lastUpdated,
      quotesAsOf: data.quotesAsOf,
      quotesStale: data.quotesStale,
      cached: true
    })
  } catch (error) {
    logger.error('Error fetching portfolio data:', error)
    if (error instanceof PortfolioQuoteUnavailableError) {
      return NextResponse.json({ error: 'Portfolio quotes temporarily unavailable' }, { status: 503 })
    }
    return NextResponse.json(
      { 
        error: 'Failed to fetch portfolio data',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    )
  }
}
