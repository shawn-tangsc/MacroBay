/**
 * 转发壳（2026-12-19 S2）：舆情卡里的「内容处理」入口行已归 `capabilities/intelligence/settings/`。
 *
 * 旧 `sourcesUiRuntime` 仍从这里取（S10 切换前不改旧容器）；真实实现在能力包，经
 * `@capabilities/intelligence/ui` 转出。
 */
export { ProcessingEntryRow } from '@capabilities/intelligence/ui'
