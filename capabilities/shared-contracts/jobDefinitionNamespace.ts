/**
 * 作业定义 id 的历史产品命名空间（2026-12-22 定）。
 *
 * 能力 job 的**归属**已改读 `capabilityId`，但既有作业定义 id（`<namespace>.<suffix>`）
 * 字符串保持不变：历史 `job_runs`、排期、通知与外部配置都按它认键。以后若改成
 * `<capabilityId>.*`，要另开一笔并附运行记录/排期迁移，不在这里顺手换。
 */
export const LEGACY_JOB_DEFINITION_NAMESPACE = 'market-intelligence'
