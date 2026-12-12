import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { getPublicPortfolioTrades } from '@/lib/trade-data-cache'
import { getPortfolioCompositionsForTrades } from '@/lib/portfolio-cache-service'
import { logger } from '@/lib/logger'

const CACHE_REVALIDATE_SECONDS = 1200
const CACHE_TAG = 'portfolio-compositions'

async function calculatePortfolioCompositions() {
  return getPortfolioCompositionsForTrades(await getPublicPortfolioTrades())
}

const getCachedPortfolioCompositions = unstable_cache(
  calculatePortfolioCompositions,
  [CACHE_TAG, 'published-investments-v2'],
  {
    revalidate: CACHE_REVALIDATE_SECONDS,
    tags: [CACHE_TAG],
  }
)

export async function GET() {
  try {
    const compositions = await getCachedPortfolioCompositions()

    return NextResponse.json(compositions, {
      headers: {
        'Cache-Control': 'public, s-maxage=1200, stale-while-revalidate=1800',
      },
    })
  } catch (error) {
    logger.error('Error in portfolio compositions endpoint:', error)
    return NextResponse.json(
      { error: 'Failed to calculate portfolio compositions' },
      { status: 500 }
    )
  }
}
