import assert from 'node:assert/strict'
import test from 'node:test'
import type { TradeRecord } from '@/types/portfolio'
import { calculatePortfolioData, valueHolding } from '@/lib/portfolio'
import { getTradeValueNZD } from '@/lib/portfolio-cash'
import { calculateDailyCompositions, calculateDailyReturns } from '@/lib/portfolioCalculations'
import {
  getCurrentValuations,
  getHistoricalPrices,
  getHistoricalRatesToNZD,
} from '@/lib/portfolio-market-data'
import {
  getCurrentPortfolioForTrades,
  getPortfolioHistoryForTrades,
} from '@/lib/portfolio-cache-service'
import { maskCurrency } from '@/lib/anonymization-utils'
import yahooFinance from '@/lib/yahoo-finance'
import cacheManager from '@/lib/cache-manager'

const friday = '2026-01-09'
const saturday = '2026-01-10'
const start = new Date(friday)
const end = new Date(saturday)

function trade(fields: Partial<TradeRecord> = {}): TradeRecord {
  return {
    code: 'A.AX',
    marketCode: 'ASX',
    instrumentCurrency: 'AUD',
    name: 'Australian holding',
    type: 'Buy',
    date: friday,
    qty: 10,
    price: 8,
    brokerage: 2,
    brokerageCurrency: 'AUD',
    exchRate: 0.8,
    value: 102.5,
    ...fields,
  }
}

function closeTo(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `expected ${expected}, got ${actual}`)
}

test('AUD price return is independent of FX and brokerage, and NZD return uses settlement', () => {
  const [holding] = calculatePortfolioData([trade()]).holdings
  const local = valueHolding(holding, 10, 1.25)
  assert.equal(local.avgPriceInstrument, 8)
  assert.equal(local.avgPriceUSD, undefined)
  assert.equal(local.gainNative, 20)
  assert.equal(local.gainPercentNative, 25)
  assert.equal(local.currentValueNZD, 125)
  assert.equal(local.costBasisNZD, 102.5)
  assert.equal(local.gainNZD, 22.5)
  closeTo(local.gainPercent, (100 * 22.5) / 102.5)

  const moved = valueHolding(holding, 10, 1.15)
  closeTo(moved.gainNZD, 12.5)
  assert.equal(moved.gainPercentNative, local.gainPercentNative)
  assert.equal(moved.costBasisNZD, local.costBasisNZD)
  assert.equal(valueHolding(holding, 8, 1.15).gainPercentNative, 0)
})

test('CAD weighted price and NZD basis survive a partial sale and reset on re-entry', () => {
  const ca = {
    code: 'B.TO',
    marketCode: 'TSX',
    instrumentCurrency: 'CAD',
    brokerageCurrency: 'CAD',
  }
  const buys = [
    trade({ ...ca, qty: 4, price: 50, value: 260 }),
    trade({ ...ca, qty: 6, price: 60, value: 490, date: saturday }),
  ]
  const sale = trade({ ...ca, date: '2026-01-12', type: 'Sell', qty: 2, price: 75, value: 195 })
  const [remaining] = calculatePortfolioData([...buys, sale]).holdings
  assert.equal(remaining.totalShares, 8)
  assert.equal(remaining.avgPriceInstrument, 56)
  const result = valueHolding(remaining, 63, 1.35)
  assert.equal(result.gainPercentNative, 12.5)
  assert.equal(result.costBasisNZD, 600)
  closeTo(result.gainNZD, 80.4)

  const [reopened] = calculatePortfolioData([
    ...buys,
    { ...sale, qty: 10 },
    trade({ ...ca, price: 70, date: '2026-01-13', value: 900 }),
  ]).holdings
  assert.equal(reopened.avgPriceInstrument, 70)
  assert.equal(reopened.avgPriceNZD, 90)
})

test('settled NZD values take precedence, missing values convert once with the correct fee sign', () => {
  assert.equal(getTradeValueNZD(trade({ value: -109 })), 109)
  assert.equal(getTradeValueNZD(trade({ value: 0 })), 102.5)
  assert.equal(getTradeValueNZD(trade({ value: 0, type: 'Sell' })), 97.5)
  assert.equal(getTradeValueNZD(trade({ value: 0, brokerageCurrency: 'NZD' })), 102)
  const canadian = trade({
    instrumentCurrency: 'CAD',
    brokerageCurrency: 'CAD',
    exchRate: 0.75,
    value: 0,
  })
  closeTo(getTradeValueNZD(canadian), 82 / 0.75)
  assert.throws(() => getTradeValueNZD({ ...canadian, exchRate: 0 }), /Missing NZD/)
  assert.throws(() => getTradeValueNZD({ ...canadian, brokerageCurrency: 'USD' }), /Brokerage/)
})

test('USD price basis remains available and NZD basis includes fees', () => {
  const [us] = calculatePortfolioData([trade({ instrumentCurrency: 'USD', value: 135 })]).holdings
  assert.equal(us.avgPriceUSD, 8)
  assert.equal(us.avgPriceInstrument, 8)
  assert.equal(valueHolding(us, 8, 1.7).gainNative, 0)
  const [nz] = calculatePortfolioData([trade({ instrumentCurrency: 'NZD', value: 82 })]).holdings
  const local = valueHolding(nz, 9, 1)
  assert.equal(local.avgPriceInstrument, 8.2)
  closeTo(local.gainNative, local.gainNZD)
  assert.equal(maskCurrency(0, true, 'AUD'), 'AUD ***')
  assert.equal(maskCurrency(0, true, 'CAD'), 'CAD ***')
})

test('history, daily weights and one-day snapshots use per-currency rates and keep VT in USD', () => {
  const trades = [
    trade(),
    trade({ code: 'B.TO', instrumentCurrency: 'CAD', value: 150 }),
    trade({ code: 'C', instrumentCurrency: 'USD', value: 160 }),
    trade({ code: 'D.NZ', instrumentCurrency: 'NZD', value: 100 }),
  ]
  const daily = (a: number, b: number) =>
    new Map([
      [friday, a],
      [saturday, b],
    ])
  const prices = new Map(trades.map(t => [t.code, daily(10, 10)]))
  const rates = new Map([
    ['AUD', daily(1.25, 1.2)],
    ['CAD', daily(1.5, 1.4)],
    ['USD', daily(1.6, 1.6)],
  ])
  const history = calculateDailyReturns(trades, prices, rates, daily(25, 25), start, end)
  assert.deepEqual(
    history.map(day => day.portfolioValue),
    [535, 520]
  )
  assert.deepEqual(
    history.map(day => day.costBasis),
    [512.5, 512.5]
  )
  assert.deepEqual(
    history.map(day => day.sp500Value),
    [512.5, 512.5]
  )
  const all = calculateDailyCompositions(trades, prices, rates, start, end)
  const snapshot = calculateDailyCompositions(trades, prices, rates, end, end)
  assert.deepEqual(all[saturday], snapshot[saturday])
  closeTo(all[saturday].find(h => h.symbol === 'B.TO')!.percentage, (140 / 520) * 100)
  closeTo(
    all[saturday].reduce((total, h) => total + h.percentage, 0),
    100
  )
})

test('market data uses the Sydney session date, inverts NZD pairs once and carries closes forward', async t => {
  const quotes = new Map([
    ['NZDAUD=X', 0.8],
    ['NZDCAD=X', 0.75],
  ])

  t.mock.method(yahooFinance, 'chart', async (symbol: string) => {
    const australian = symbol === 'A.AX'
    return {
      meta: { exchangeTimezoneName: australian ? 'Australia/Sydney' : 'UTC' },
      quotes: [
        {
          date: new Date(australian ? '2026-01-08T23:00:00Z' : friday),
          close: australian ? 31 : quotes.get(symbol),
        },
        { date: end, close: 0 },
      ],
    }
  })
  const currencies = ['AUD', 'NZD', 'CAD', 'AUD']
  const rates = await getHistoricalRatesToNZD(currencies, [], start, end)
  assert.equal(rates.get('AUD')?.get(friday), 1.25)
  closeTo(rates.get('CAD')!.get(saturday)!, 4 / 3)
  const prices = await getHistoricalPrices('A.AX', new Date('2026-01-08'), end)
  assert.equal(prices.has('2026-01-08'), false)
  assert.equal(prices.get(friday), 31)
  assert.equal(prices.get(saturday), 31)
})

test('an FX outage uses only known rates for that currency and date', async t => {
  let recovered = false
  t.mock.method(yahooFinance, 'chart', async () => ({
    meta: {},
    quotes: recovered ? [{ date: start, close: 0.75 }] : [],
  }))
  const trades = [trade(), trade({ date: saturday, exchRate: 0.85 })]
  const rates = await getHistoricalRatesToNZD(['AUD'], trades, new Date('2026-01-08'), end)
  assert.equal(rates.get('AUD')?.get('2026-01-08'), undefined)
  assert.equal(rates.get('AUD')?.get(friday), 1.25)
  closeTo(rates.get('AUD')!.get(saturday)!, 1 / 0.85)
  recovered = true
  const recoveredRates = await getHistoricalRatesToNZD(['AUD'], trades, new Date('2026-01-08'), end)
  closeTo(recoveredRates.get('AUD')!.get(saturday)!, 4 / 3)
})

test('current and historical portfolio services agree on the same mixed-currency closes', async t => {
  const date = new Date().toISOString().slice(0, 10)
  const closes = new Map([
    ['A.AX', 10],
    ['B.TO', 12],
    ['NZDAUD=X', 0.8],
    ['NZDCAD=X', 0.75],
    ['NZDUSD=X', 0.5],
    ['VT', 50],
  ])
  await cacheManager.clear()
  const live = t.mock.method(
    yahooFinance,
    'quote',
    async (symbols: string[]) =>
      new Map(
        symbols.map(symbol => [
          symbol,
          {
            regularMarketPrice: closes.get(symbol),
            regularMarketTime: new Date(date),
          },
        ])
      )
  )
  t.mock.method(yahooFinance, 'chart', async (ticker: string) => ({
    meta: { exchangeTimezoneName: 'UTC' },
    quotes: [{ date: new Date(date), close: closes.get(ticker) }],
  }))
  const trades = [
    trade({ date }),
    trade({
      date,
      code: 'B.TO',
      marketCode: 'TSX',
      instrumentCurrency: 'CAD',
      brokerageCurrency: 'CAD',
      qty: 5,
      price: 9,
      value: 62.5,
      exchRate: 0.72,
    }),
  ]
  const current = await getCurrentPortfolioForTrades(trades)
  const { history } = await getPortfolioHistoryForTrades(trades)
  assert.equal(live.mock.callCount(), 1)
  assert.deepEqual(live.mock.calls[0].arguments[0], [...closes.keys()].sort())
  assert.equal(current.summary.totalValueNZD, 205)
  assert.equal(current.summary.totalCostBasisNZD, 165)
  assert.equal(current.summary.totalGainNZD, 40)
  assert.deepEqual(history.at(-1), { date, portfolioValue: 205, costBasis: 165, sp500Value: 165 })
  const canadian = current.holdings.find(h => h.symbol === 'B.TO')!
  assert.equal(canadian.avgPriceInstrument, 9)
  assert.equal(canadian.currentValueNZD, 80)
  assert.equal(canadian.gainNative, 15)
  assert.equal(canadian.gainNZD, 17.5)
  closeTo(canadian.gainPercentNative, 100 / 3)
  closeTo(canadian.gainPercent, 28)
})

test('a stale FX quote marks the affected holding and keeps the last valid rate', async t => {
  await cacheManager.clear()
  const { holdings } = calculatePortfolioData([
    trade(),
    trade({ code: 'Z.NZ', instrumentCurrency: 'NZD' }),
  ])
  const fxTime = new Date('2026-01-09T08:00:00Z')
  const quotes = new Map([
    ['A.AX', { regularMarketPrice: 10, regularMarketTime: end }],
    ['Z.NZ', { regularMarketPrice: 10, regularMarketTime: end }],
    ['NZDAUD=X', { regularMarketPrice: 0.8, regularMarketTime: fxTime }],
  ])
  t.mock.method(yahooFinance, 'quote', async () => quotes)
  const fresh = await getCurrentValuations(holdings)
  assert.equal(fresh.values[0].quoteStale, false)
  assert.equal(fresh.values[0].quoteAsOf, fxTime.toISOString())
  quotes.delete('NZDAUD=X')
  const stale = await getCurrentValuations(holdings)
  assert.equal(stale.values[0].quoteStale, true)
  assert.equal(stale.values[0].currentValueNZD, 125)
  assert.equal(stale.values[1].quoteStale, false)
  assert.equal(stale.values[1].currentValueNZD, 100)
})
