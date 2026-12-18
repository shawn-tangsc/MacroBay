/**
 * derivatives 能力（戌狗 · 合约赌坊）的公开入口。
 *
 * 迁移中：公开入口暂转发旧实现，已搬入的文件改为直接导出。
 * G11-4 已搬入持仓/费率源项解析器（`sources/`）。manifest 与 lead agent 后补。
 */
export { parseBinanceFundingRatePayload } from './sources/binanceFuturesPositioningParser'
