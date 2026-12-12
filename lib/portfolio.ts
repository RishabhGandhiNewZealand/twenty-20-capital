import type {
  TradeRecord,
  PortfolioHolding,
  CurrentPortfolioHolding,
  ExitedPosition,
} from '@/types/portfolio'
import { getTradeValueNZD } from './portfolio-cash'

export function calculatePortfolioData(
  trades: TradeRecord[],
  minimumShares = 0.01
): { holdings: PortfolioHolding[]; exitedPositions: ExitedPosition[] } {
  const holdings = new Map<
    string,
    {
      symbol: string
      name: string
      totalShares: number
      totalCostNZD: number
      totalCostInstrument: number
      instrumentCurrency: string
      marketCode: string
      firstPurchaseDate: string
      trades: TradeRecord[]
    }
  >()

  // Sort trades by date to process chronologically
  const sortedTrades = [...trades].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  )

  // Process each trade
  for (const trade of sortedTrades) {
    const key = trade.code

    if (!holdings.has(key)) {
      holdings.set(key, {
        symbol: trade.code,
        name: trade.name,
        totalShares: 0,
        totalCostNZD: 0,
        totalCostInstrument: 0,
        instrumentCurrency: trade.instrumentCurrency,
        marketCode: trade.marketCode,
        firstPurchaseDate: trade.date,
        trades: [],
      })
    }

    const holding = holdings.get(key)!
    holding.trades.push(trade)

    if (trade.type === 'Buy' || trade.type === 'Reinvestment') {
      holding.totalShares += trade.qty

      // NZD settlement includes fees. Foreign price returns compare trade fills
      // with local quotes, independently of brokerage and currency movements.
      const costNZD = getTradeValueNZD(trade)
      holding.totalCostNZD += costNZD
      holding.totalCostInstrument +=
        trade.instrumentCurrency === 'NZD' ? costNZD : trade.qty * trade.price
    } else if (trade.type === 'Sell') {
      // For sells, we need to reduce shares proportionally
      const sharesBeforeSale = holding.totalShares
      const sharesSold = Math.abs(trade.qty)
      const remainingShares = sharesBeforeSale - sharesSold

      if (remainingShares > 0) {
        // Proportionally reduce costs
        const remainingRatio = remainingShares / sharesBeforeSale
        holding.totalCostNZD *= remainingRatio
        holding.totalCostInstrument *= remainingRatio
        holding.totalShares = remainingShares
      } else {
        // Sold all shares
        holding.totalShares = 0
        holding.totalCostNZD = 0
        holding.totalCostInstrument = 0
      }
    }
  }

  // Convert to PortfolioHolding array and separate current vs exited positions
  const currentHoldings: PortfolioHolding[] = []
  const exitedPositions: ExitedPosition[] = []

  for (const holding of holdings.values()) {
    if (holding.totalShares > minimumShares) {
      const avgPriceInstrument = holding.totalCostInstrument / holding.totalShares
      const portfolioHolding: PortfolioHolding = {
        symbol: holding.symbol,
        name: holding.name,
        totalShares: holding.totalShares,
        avgPriceNZD: holding.totalCostNZD / holding.totalShares,
        avgPriceInstrument,
        avgPriceUSD: holding.instrumentCurrency === 'USD' ? avgPriceInstrument : undefined,
        allocation: 0, // Will be calculated after we get current values
        instrumentCurrency: holding.instrumentCurrency,
        marketCode: holding.marketCode,
        firstPurchaseDate: holding.firstPurchaseDate,
      }

      currentHoldings.push(portfolioHolding)
    } else {
      // This is a completely exited position
      const buyTrades = holding.trades.filter(t => t.type === 'Buy' || t.type === 'Reinvestment')
      const sellTrades = holding.trades.filter(t => t.type === 'Sell')

      if (buyTrades.length > 0 && sellTrades.length > 0) {
        const totalInvestedNZD = buyTrades.reduce((sum, t) => sum + getTradeValueNZD(t), 0)
        const totalReturnNZD = sellTrades.reduce((sum, t) => sum + getTradeValueNZD(t), 0)
        const profitLossNZD = totalReturnNZD - totalInvestedNZD
        const profitLossPercentage = (profitLossNZD / totalInvestedNZD) * 100

        const entryDate = buyTrades[0].date
        const exitDate = sellTrades[sellTrades.length - 1].date

        exitedPositions.push({
          symbol: holding.symbol,
          name: holding.name,
          instrumentCurrency: holding.instrumentCurrency,
          marketCode: holding.marketCode,
          entryDate,
          exitDate,
          totalInvestedNZD,
          totalReturnNZD,
          profitLossNZD,
          profitLossPercentage,
        })
      }
    }
  }

  return { holdings: currentHoldings, exitedPositions }
}

export function valueHolding(
  holding: PortfolioHolding,
  currentPrice: number,
  rateToNZD: number
): Omit<CurrentPortfolioHolding, 'quoteAsOf' | 'quoteStale'> {
  const {
    symbol,
    name,
    totalShares: shares,
    instrumentCurrency: currency,
    avgPriceInstrument,
  } = holding
  const currentValueNZD = shares * currentPrice * rateToNZD
  const costBasisNZD = shares * holding.avgPriceNZD
  const gainNZD = currentValueNZD - costBasisNZD
  const priceChange = currentPrice - avgPriceInstrument

  return {
    symbol,
    name,
    currency,
    shares,
    currentPrice,
    currentValueNZD,
    costBasisNZD,
    gainNZD,
    gainPercent: costBasisNZD > 0 ? (gainNZD / costBasisNZD) * 100 : 0,
    avgPriceInstrument,
    avgPriceUSD: holding.avgPriceUSD,
    gainNative: shares * priceChange,
    gainPercentNative: avgPriceInstrument > 0 ? (priceChange / avgPriceInstrument) * 100 : 0,
    allocation: 0,
    isCash: false,
  }
}
