/**
 * 任务前换段的整体回滚开关（用户 2026-12-24 定：默认开，环境变量只作回滚）。
 *
 * 旧的「写完一单后换段」实验（`MACROBAY_FRESH_PART_AFTER_WRITE`）已随任务前换段统一机制
 * 清理：它会在同一任务链中途再切一次段，与「任务第一问前换一次、链内不换」冲突。
 * 现在只保留开关判定，不再有「投递成功后延时 new-part」的第二条换段路径。
 */

/**
 * 旧新闻线换段开关（2026-12-13 加的）：现在只作兼容别名，见 `FRESH_PART_BEFORE_TASK_ENV`。
 * 旧部署若还设着 `MACROBAY_FRESH_PART_AFTER_NEWS=0`，仍能整体回滚。
 */
export const FRESH_PART_NEWS_EXPERIMENT_ENV = 'MACROBAY_FRESH_PART_AFTER_NEWS'

/** 所有分析/DSH 作者的换段回滚开关（用户 2026-12-24 定：默认开，环境变量只作回滚）。 */
export const FRESH_PART_BEFORE_TASK_ENV = 'MACROBAY_FRESH_PART_BEFORE_TASK'

const FRESH_PART_OFF_VALUES = new Set(['0', 'false', 'no', 'off'])

/**
 * 分析任务换段开关：**所有智能体任务默认开**（用户 2026-12-24：每次任务开始前先开一段干净 part，没有特例）。
 * 环境变量只作回滚开关：显式 `0/false/no/off` 才关闭；未设置时照常换段。
 * 换段时机仍由 `dshNewsRunContext` 守住：只在上一单整条任务链结束、下一单第一问前换一次，链中途不换。
 */
export function freshPartBeforeRunEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  for (const key of [FRESH_PART_BEFORE_TASK_ENV, FRESH_PART_NEWS_EXPERIMENT_ENV]) {
    const raw = env[key]
    if (raw !== undefined && FRESH_PART_OFF_VALUES.has(raw.trim().toLowerCase())) return false
  }
  return true
}

/** 旧名兼容（新闻线）：现在等价于全作者默认开。 */
export function newsFreshPartEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return freshPartBeforeRunEnabled(env)
}
