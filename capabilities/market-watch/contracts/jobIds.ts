import { MARKET_WATCH_PRODUCT_ID } from '../macro-market/marketWatchIdentity'

/**
 * market-watch 的能力作业 id（纯数据契约，manifest 与作业实现共用一处）。
 *
 * 迁移期命名空间仍沿用产品前缀，平台生成装配按 manifest.jobs 汇总；A9/B4 收回前缀时只改这里。
 */
export const MARKET_STATE_WEEKLY_JOB_ID = `${MARKET_WATCH_PRODUCT_ID}.marketStateWeekly`
export const MACRO_MARKET_COLLECT_JOB_ID = `${MARKET_WATCH_PRODUCT_ID}.collect-macro-market`
export const REAL_MARKET_API_DXY_COLLECT_JOB_ID = `${MARKET_WATCH_PRODUCT_ID}.collect-realmarketapi-dxy`
export const CROSS_ASSET_INDEX_COLLECT_JOB_ID = `${MARKET_WATCH_PRODUCT_ID}.collect-cross-asset-index`
export const BINANCE_XAU_COLLECT_JOB_ID = `${MARKET_WATCH_PRODUCT_ID}.collect-binance-xau`
export const BINANCE_XAU_SPOT_COLLECT_JOB_ID = `${MARKET_WATCH_PRODUCT_ID}.collect-binance-xau-spot`
export const MARKET_CANDLES_RETENTION_JOB_ID = `${MARKET_WATCH_PRODUCT_ID}.retain-market-candles`
export const MARKET_KLINE_COLLECT_JOB_ID = `${MARKET_WATCH_PRODUCT_ID}.collect-market-kline`
export const MARKET_KLINE_RETENTION_JOB_ID = `${MARKET_WATCH_PRODUCT_ID}.retain-market-kline-candles`
