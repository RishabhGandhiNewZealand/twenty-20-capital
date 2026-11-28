'use client'

import { useEffect, useState } from 'react'
import { useAnonymization } from '@/contexts/AnonymizationContext'
import { maskCurrency } from '@/lib/anonymization-utils'
import { formatPercentage } from '@/lib/financial-calculations'
import { getReportFigures, type ReportHistoryPoint, type ReportPeriod } from '@/lib/report-figures'

export function useReportFigures() {
  const [history, setHistory] = useState<ReportHistoryPoint[] | null>(null)
  const { isAnonymized } = useAnonymization()

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch('/api/portfolio-history', { signal: controller.signal })
        if (!response.ok) throw new Error('Portfolio history unavailable')
        const data = await response.json()
        setHistory(Array.isArray(data.history) ? data.history : [])
      } catch {
        if (!controller.signal.aborted) setHistory([])
      }
    }
    void load()
    return () => controller.abort()
  }, [])

  return (period: ReportPeriod) => {
    const figures = history && getReportFigures(history, period)
    const fallback = history === null ? '…' : 'Unavailable'
    return {
      performance: figures ? formatPercentage(figures.performance, 2) : fallback,
      benchmark: figures ? formatPercentage(figures.benchmark, 2) : fallback,
      portfolioValue: figures ? maskCurrency(figures.portfolioValue, isAnonymized, 'NZD') : fallback,
      additions: figures ? maskCurrency(figures.additions, isAnonymized, 'NZD') : fallback,
    }
  }
}
