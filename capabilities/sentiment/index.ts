/**
 * sentiment 能力（寅虎 · 情绪交易所）的公开入口。
 *
 * 迁移中（G11-1 阶段 1）：目录先建，公开入口暂转发 data-sources 中的旧实现；
 * G11-4 搬入实际文件后改为直接导出。manifest 与 lead agent 后补。
 */
export { parseAlternativeFearGreedPayload } from '../data-sources/adapters/metricParsers/alternativeFearGreedParser'
