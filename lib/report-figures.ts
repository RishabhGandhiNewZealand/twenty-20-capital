import { calculateTimeWeightedReturn } from './financial-calculations'

export interface ReportHistoryPoint {
  date: string
  portfolioValue: number
  costBasis: number
  sp500Value: number // Historical API field for the VT Total World benchmark
}

// Include the previous period's closing valuation when chaining daily returns.
const reportPeriods = {
  '2024': ['2023-12-31', '2024-12-31'],
  '2025': ['2024-12-31', '2025-12-31'],
  '2025-Q1': ['2024-12-31', '2025-03-31'],
  '2025-Q2': ['2025-03-31', '2025-06-30'],
  '2025-Q3': ['2025-06-30', '2025-09-30'],
} as const

export type ReportPeriod = keyof typeof reportPeriods

export function getReportFigures(history: ReportHistoryPoint[], period: ReportPeriod) {
  const [openingDate, closingDate] = reportPeriods[period]
  const points = history.filter(point => point.date >= openingDate && point.date <= closingDate)
  const opening = points[0]
  const closing = points[points.length - 1]
  if (opening?.date !== openingDate || closing?.date !== closingDate) return null

  return {
    performance: calculateTimeWeightedReturn(points),
    benchmark: calculateTimeWeightedReturn(points.map(point => ({
      ...point,
      portfolioValue: point.sp500Value,
    }))),
    portfolioValue: closing.portfolioValue,
    additions: closing.costBasis - opening.costBasis,
  }
}
