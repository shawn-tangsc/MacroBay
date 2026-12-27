import type { ProviderSiteDefinition } from './providerRegistryTypes'

export const providerSites: readonly ProviderSiteDefinition[] = [
  {
    "providerId": "fed",
    "displayName": "Federal Reserve Board (Fed)",
    "category": "macro",
    "credential": "none"
  },
  {
    "providerId": "bea",
    "displayName": "Bureau of Economic Analysis (BEA)",
    "category": "macro",
    "credential": "none"
  },
  {
    "providerId": "bls",
    "displayName": "Bureau of Labor Statistics (BLS)",
    "category": "macro",
    "credential": "none"
  },
  {
    "providerId": "policy-path",
    "displayName": "Polymarket",
    "category": "macro",
    "credential": "none"
  },
  {
    "providerId": "fred",
    "displayName": "Federal Reserve Economic Data (FRED)",
    "category": "macro",
    "credential": "api-key"
  },
  {
    "providerId": "treasury",
    "displayName": "U.S. Treasury",
    "category": "macro",
    "credential": "none"
  },
  {
    "providerId": "sec",
    "displayName": "SEC",
    "category": "macro",
    "credential": "none"
  },
  {
    "providerId": "cftc",
    "displayName": "CFTC",
    "category": "macro",
    "credential": "none"
  },
  {
    "providerId": "binance",
    "displayName": "Binance",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "okx",
    "displayName": "OKX",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "coingecko",
    "displayName": "CoinGecko",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "defillama",
    "displayName": "DeFiLlama",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "cryptoetf",
    "displayName": "CryptoETF",
    "category": "crypto",
    "credential": "api-key",
    "credentialSourceId": "cryptoetf-etf-flows",
    "credentialStateLine": true
  },
  {
    "providerId": "alternative-me",
    "displayName": "Alternative.me",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "deribit",
    "displayName": "Deribit",
    "category": "crypto",
    "credential": "none",
    "website": "https://www.deribit.com"
  },
  {
    "providerId": "coindesk",
    "displayName": "CoinDesk",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "thedefiant",
    "displayName": "The Defiant",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "cryptobriefing",
    "displayName": "Crypto Briefing",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "panews",
    "displayName": "PANews",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "theblock",
    "displayName": "The Block",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "decrypt",
    "displayName": "Decrypt",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "cointelegraph",
    "displayName": "Cointelegraph",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "ethereum-foundation",
    "displayName": "Ethereum Foundation",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "cryptopanic",
    "displayName": "CryptoPanic",
    "category": "crypto",
    "credential": "api-key"
  },
  {
    "providerId": "coinmarketcal",
    "displayName": "CoinMarketCal",
    "category": "crypto",
    "credential": "api-key"
  },
  {
    "providerId": "0xrouter",
    "displayName": "0xRouter",
    "category": "aggregate",
    "credential": "api-key",
    "credentialSourceId": "0xrouter-aggregate-provider"
  },
  {
    "providerId": "narwhal",
    "displayName": "Narwhal",
    "category": "aggregate",
    "credential": "api-key",
    "website": "https://narwhalapi.com",
    "credentialSourceId": "macro-calendar-narwhal-economic-data"
  },
  {
    "providerId": "realmarketapi",
    "displayName": "RealMarketAPI",
    "category": "aggregate",
    "credential": "api-key"
  },
  {
    "providerId": "twelve-data",
    "displayName": "Twelve Data",
    "category": "aggregate",
    "credential": "api-key"
  },
  {
    "providerId": "coinbase",
    "displayName": "Coinbase",
    "category": "system",
    "credential": "none"
  },
  {
    "providerId": "kraken",
    "displayName": "Kraken",
    "category": "system",
    "credential": "none"
  },
  {
    "providerId": "solana",
    "displayName": "Solana",
    "category": "system",
    "credential": "none"
  },
  {
    "providerId": "github",
    "displayName": "GitHub",
    "category": "system",
    "credential": "none"
  },
  {
    "providerId": "x",
    "displayName": "X (Twitter)",
    "category": "crypto",
    "credential": "none"
  },
  {
    "providerId": "blockbeats",
    "displayName": "BlockBeats",
    "category": "crypto",
    "credential": "api-key"
  }
]
