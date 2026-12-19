/**
 * 转发壳（2026-12-19 S2）：内容处理屏的实现已归 `capabilities/intelligence/settings/`。
 *
 * 旧配置抽屉与旧看板仍从这里取（S10 切换前不改调用点）；真实实现在能力包，经
 * `@capabilities/intelligence/ui` 转出。S10 切入口时这个壳与旧抽屉一起删。
 */
export { ProcessingSettingsPanel, type ProcessingSection } from '@capabilities/intelligence/ui'
