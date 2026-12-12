export interface TradeRecord {
  id?: number // Optional for new trades that haven't been saved yet
  code: string
  marketCode: string
  name: string
  date: string
  type: 'Buy' | 'Sell' | 'Reinvestment'
  qty: number
  price: number
  instrumentCurrency: string
  brokerage: number
  brokerageCurrency: string
  exchRate: number
  value: number
  user_id?: string
  deleted_flag?: boolean
  deleted_at?: string
  created_at?: string
  updated_at?: string
}

export interface PortfolioHolding {
  symbol: string
  name: string
  totalShares: number
  avgPriceNZD: number
  avgPriceInstrument: number
  avgPriceUSD?: number // Only for USD stocks
  allocation: number
  currentValueNZD?: number // Calculated with current prices
  instrumentCurrency: string
  marketCode: string
  firstPurchaseDate: string
}

export interface ExitedPosition {
  symbol: string
  name: string
  instrumentCurrency: string
  marketCode: string
  entryDate: string
  exitDate: string
  totalInvestedNZD: number
  totalReturnNZD: number
  profitLossNZD: number
  profitLossPercentage: number
}

export interface PortfolioSummary {
  holdings: PortfolioHolding[]
  exitedPositions: ExitedPosition[]
  totalValueNZD: number
  lastUpdated: string
}

export interface CurrentPortfolioHolding {
  symbol: string
  name: string
  shares: number
  currentPrice: number
  currentValueNZD: number
  costBasisNZD: number
  gainNZD: number
  gainPercent: number
  allocation: number
  currency: string
  avgPriceUSD?: number
  avgPriceInstrument: number
  gainNative: number
  gainPercentNative: number
  isCash: boolean
  quoteAsOf: string | null
  quoteStale: boolean
}

export interface CurrentPortfolioData {
  holdings: CurrentPortfolioHolding[]
  exitedPositions: ExitedPosition[]
  summary: {
    totalValueNZD: number
    totalCostBasisNZD: number
    totalGainNZD: number
    totalGainPercent: number
    cashPositionNZD: number
    sp500Value: number
    sp500GainNZD: number
    sp500GainPercent: number
    exchangeRate: number
  }
  firstTransactionDate: string | null
  lastUpdated: string
  quotesAsOf: string | null
  quotesStale: boolean
}
