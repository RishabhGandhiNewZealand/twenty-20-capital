import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import cacheManager, { CacheManager } from '../lib/cache-manager'
import { shouldRefreshPortfolioQuotes } from '../lib/portfolio-quote-freshness'
import { getPortfolioQuotes, PortfolioQuoteUnavailableError } from '../lib/portfolio-quotes'
import yahooFinance from '../lib/yahoo-finance'

test('polls during exchange hours across daylight saving changes and skips weekends', () => {
  assert.equal(shouldRefreshPortfolioQuotes(new Date('2026-12-08T15:00:00Z')), true)
  assert.equal(shouldRefreshPortfolioQuotes(new Date('2026-07-07T14:00:00Z')), true)
  assert.equal(shouldRefreshPortfolioQuotes(new Date('2026-12-08T22:00:00Z')), true)
  assert.equal(shouldRefreshPortfolioQuotes(new Date('2026-12-08T05:10:00Z')), true)
  assert.equal(shouldRefreshPortfolioQuotes(new Date('2026-12-12T15:00:00Z')), false)
  assert.equal(shouldRefreshPortfolioQuotes(new Date('2026-12-08T10:00:00Z')), false)
})

test('cache reads and background refreshes preserve the configured expiration', async t => {
  const cache = new CacheManager()
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  await cache.set('quotes', 'first', 300)
  const expiresAt = cache.getTTL('quotes')!
  now += 120_000
  assert.equal((await cache.get('quotes'))?.data, 'first')
  assert.equal(cache.getTTL('quotes'), expiresAt)
  now = expiresAt + 1
  assert.equal(await cache.get('quotes'), undefined)

  cache.registerRefreshCallback('quotes', async () => 'second', 300)
  await cache.bust('quotes')
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal((await cache.get('quotes'))?.data, 'second')
  assert.equal(cache.getTTL('quotes'), now + 300_000)
})

test('missing or regressed quotes use the last valid price and timestamp', async t => {
  await cacheManager.clear()
  const asOf = new Date()
  const quote = { regularMarketPrice: 50, regularMarketTime: asOf, marketState: 'REGULAR' }
  const fetchQuotes = t.mock.method(yahooFinance, 'quote', async () => new Map([['VT', quote]]))
  assert.deepEqual((await getPortfolioQuotes(['VT', 'VT'])).get('VT'), {
    price: 50, asOf: asOf.toISOString(), stale: false,
  })
  assert.deepEqual(fetchQuotes.mock.calls[0].arguments[0], ['VT'])

  quote.regularMarketPrice = 51
  quote.regularMarketTime = new Date(asOf.getTime() - 60_000)
  assert.deepEqual((await getPortfolioQuotes(['VT'])).get('VT'), {
    price: 50, asOf: asOf.toISOString(), stale: true,
  })

  quote.regularMarketPrice = 0
  assert.deepEqual((await getPortfolioQuotes(['VT'])).get('VT'), {
    price: 50, asOf: asOf.toISOString(), stale: true,
  })
})

test('cold cache uses Yahoo chart metadata or reports that the quote is unavailable', async t => {
  await cacheManager.clear()
  const asOf = new Date()
  t.mock.method(yahooFinance, 'quote', async () => new Map())
  t.mock.method(yahooFinance, 'chart', async (symbol: string) => ({
    meta: { regularMarketPrice: symbol === 'VT' ? 49 : 0, regularMarketTime: asOf },
  }))

  assert.deepEqual((await getPortfolioQuotes(['VT'])).get('VT'), {
    price: 49, asOf: asOf.toISOString(), stale: true,
  })
  await assert.rejects(getPortfolioQuotes(['MISSING']), PortfolioQuoteUnavailableError)
})

test('simultaneous refreshes share a Yahoo request and a late quote can use newer chart metadata', async t => {
  await cacheManager.clear()
  const asOf = new Date()
  const fetchQuotes = t.mock.method(yahooFinance, 'quote', async () => new Map([
    ['VT', {
      regularMarketPrice: 47,
      regularMarketTime: new Date(asOf.getTime() - 60 * 60 * 1000),
      marketState: 'REGULAR',
    }],
  ]))
  t.mock.method(yahooFinance, 'chart', async () => ({
    meta: { regularMarketPrice: 53, regularMarketTime: asOf },
  }))

  const [first, second] = await Promise.all([getPortfolioQuotes(['VT']), getPortfolioQuotes(['VT'])])
  assert.equal(fetchQuotes.mock.callCount(), 1)
  assert.deepEqual(first.get('VT'), { price: 53, asOf: asOf.toISOString(), stale: true })
  assert.deepEqual(second, first)
})
