import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { getElapsedYears } from '../lib/constants'
import { calculateCAGRFromTotalReturn } from '../lib/financial-calculations'
import { getReportFigures } from '../lib/report-figures'
import { isPublishedTrade } from '../lib/trade-data-cache'

test('published trades recognise the NZ listing and keep other investments', () => {
  const listing = { code: 'MFT', marketCode: 'NZX', instrumentCurrency: 'NZD' }
  assert.equal(isPublishedTrade(listing), false)
  assert.equal(isPublishedTrade({ ...listing, code: ' mft.nz ' }), false)
  assert.equal(isPublishedTrade({ ...listing, marketCode: '' }), false)
  assert.equal(isPublishedTrade({ ...listing, code: 'AIR' }), true)
  assert.equal(isPublishedTrade({ code: 'MFT', marketCode: 'NYSE', instrumentCurrency: 'USD' }), true)
})

test('portfolio CAGR uses the exact time from the first transaction to valuation', () => {
  const firstTransactionDate = '2023-12-26'
  const valuationDate = '2025-12-31'
  const years = 736 / 365.25
  assert.equal(getElapsedYears(firstTransactionDate, valuationDate), years)
  assert.equal(getElapsedYears(firstTransactionDate, `${valuationDate}T22:00:00Z`), years)
  assert.equal(calculateCAGRFromTotalReturn(0.44, years), 1.44 ** (365.25 / 736) - 1)
  assert.equal(getElapsedYears(null, valuationDate), 0)
  assert.equal(getElapsedYears(firstTransactionDate, firstTransactionDate), 0)
})

test('quarterly figures include first-day performance and adjust for new capital', () => {
  const history = [
    { date: '2024-12-31', portfolioValue: 100, costBasis: 80, sp500Value: 100 },
    { date: '2025-01-01', portfolioValue: 110, costBasis: 80, sp500Value: 100 },
    { date: '2025-03-31', portfolioValue: 231, costBasis: 180, sp500Value: 200 },
  ]
  const report = getReportFigures(history, '2025-Q1')
  assert.ok(report)
  assert.ok(Math.abs(report.performance - 0.21) < 1e-12)
  assert.equal(report.benchmark, 0)
  assert.equal(report.additions, 100)
  assert.equal(report.portfolioValue, 231)
  assert.equal(getReportFigures(history.slice(1), '2025-Q1'), null)
  assert.equal(getReportFigures(history.slice(0, -1), '2025-Q1'), null)
})
