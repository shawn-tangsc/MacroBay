/**
 * 引用判据的通用部分已迁入平台 `validation/referenceRules`；
 * 产品只保留该入口的兼容转出。（日历事件键判据走 event-watch 的 `contentChecks` 槽位。）
 */
export { hasKnownReferences, type ReferenceBearingOutput } from '@platform/ai/analysis-run/validation/referenceRules'
