'use client'

import { ChartLine, DollarSign, TrendingUp } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getElapsedYears } from '@/lib/constants'
import {
  calculateCAGRFromGainPercent,
  calculateCAGRFromTotalReturn,
  calculateTimeWeightedReturn,
  formatCurrency,
  formatPercentage,
} from '@/lib/financial-calculations'
import {
  formatPortfolioQuoteTime,
  PORTFOLIO_QUOTE_REFRESH_SECONDS,
  shouldRefreshPortfolioQuotes,
} from '@/lib/portfolio-quote-freshness'
import type { CurrentPortfolioData } from '@/types/portfolio'

interface PortfolioHistory {
  history: { date: string; portfolioValue: number; costBasis: number; sp500Value: number }[]
  firstTransactionDate: string | null
}

export function usePublicPortfolio(isAnonymized: boolean) {
  const [current, setCurrent] = useState<CurrentPortfolioData | null>(null)
  const [history, setHistory] = useState<PortfolioHistory | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshFailed, setRefreshFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const options = { cache: 'no-store', signal: controller.signal } as const
    const refreshMs = PORTFOLIO_QUOTE_REFRESH_SECONDS * 1000
    let inProgress = false
    let lastRequested = 0

    async function refresh() {
      if (inProgress) return
      inProgress = true
      lastRequested = Date.now()
      try {
        const response = await fetch('/api/portfolio-current', options)
        if (!response.ok) throw new Error('Failed to load current portfolio data')
        const data: CurrentPortfolioData = await response.json()
        if (controller.signal.aborted) return
        setCurrent(data)
        setRefreshFailed(false)
      } catch (error) {
        if (controller.signal.aborted) return
        console.error('Failed to refresh the public portfolio:', error)
        setRefreshFailed(true)
      } finally {
        inProgress = false
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    function refreshIfDue() {
      const now = new Date()
      if (
        document.visibilityState === 'visible' &&
        now.getTime() - lastRequested >= refreshMs &&
        shouldRefreshPortfolioQuotes(now)
      ) {
        void refresh()
      }
    }

    void refresh()
    void fetch('/api/portfolio-history', options)
      .then(response => response.ok ? response.json() : null)
      .then((data: PortfolioHistory | null) => {
        if (!controller.signal.aborted && data?.history.length) setHistory(data)
      })
      .catch(error => {
        if (!controller.signal.aborted) console.error('Failed to load portfolio history:', error)
      })

    const timer = window.setInterval(refreshIfDue, refreshMs)
    document.addEventListener('visibilitychange', refreshIfDue)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshIfDue)
    }
  }, [])

  const summary = current?.summary ?? null
  const firstTransactionDate = history?.firstTransactionDate ?? current?.firstTransactionDate ?? null
  const latestHistory = history?.history[history.history.length - 1]
  const years = getElapsedYears(firstTransactionDate, latestHistory?.date ?? current?.lastUpdated ?? '')
  let portfolioCAGR = calculateCAGRFromGainPercent(summary?.totalGainPercent ?? 0, years)
  let benchmarkCAGR = calculateCAGRFromGainPercent(summary?.sp500GainPercent ?? 0, years)
  if (history) {
    const benchmarkHistory = history.history.map(point => ({
      date: point.date,
      portfolioValue: point.sp500Value,
      costBasis: point.costBasis,
    }))
    portfolioCAGR = calculateCAGRFromTotalReturn(calculateTimeWeightedReturn(history.history), years)
    benchmarkCAGR = calculateCAGRFromTotalReturn(calculateTimeWeightedReturn(benchmarkHistory), years)
  }

  let value = loading ? 'Loading…' : 'Unavailable'
  if (summary) value = isAnonymized ? 'NZ$***' : formatCurrency(summary.totalValueNZD)
  const portfolioStats = [
    { title: 'Portfolio Value (NZD)', value, icon: DollarSign },
    {
      title: 'Portfolio Yearly CAGR',
      value: formatPercentage(portfolioCAGR),
      description: 'Total Value Returns since inception',
      icon: TrendingUp,
    },
    {
      title: 'VT Yearly CAGR',
      value: formatPercentage(benchmarkCAGR),
      description: 'VT Total World return since inception (NZD)',
      icon: ChartLine,
    },
  ]

  let quoteStatus = ''
  if (current?.quotesAsOf) {
    quoteStatus = `Oldest valuation quote: ${formatPortfolioQuoteTime(current.quotesAsOf)}`
  }
  if (current && (current.quotesStale || refreshFailed)) {
    quoteStatus = ['Using stale market data', quoteStatus].filter(Boolean).join(' · ')
  } else if (refreshFailed) {
    quoteStatus = 'Current portfolio quotes are temporarily unavailable.'
  }

  return {
    holdings: current?.holdings ?? [],
    exitedPositions: current?.exitedPositions ?? [],
    summary,
    firstTransactionDate,
    portfolioStats,
    quoteStatus,
    loading,
    unavailable: refreshFailed && !current,
  }
}
