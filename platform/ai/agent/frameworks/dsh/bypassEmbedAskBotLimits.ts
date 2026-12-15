/**
 * `ask_bot` 的数字常量（2026-12-10 从 `bypassEmbedAskBot.ts` 抽出来）。
 *
 * 为什么单独成文件：失败句表要用 `ASK_BOT_GOAL_LIMIT` / `ASK_BOT_DERIVED_LIMIT`，而失败句表
 * 又被原语文件 import——常量留在原语文件里就成了循环。抽一层数字，两边都只依赖这一处。
 * 原语文件继续原样 re-export，调用方不用改 import。
 */

/** 同步窗口：40 秒内答完就同步返回；超过就把结果交给异步直投。 */
export const ASK_BOT_SYNC_WINDOW_MS = 40_000
/** 内层（目标那一轮）自己的上限：比同步窗口长，否则窗口一到就永远拿不到结果。 */
export const ASK_BOT_INNER_TIMEOUT_MS = 300_000
export const CHANNEL_TURN_TIMEOUT_MS = 300_000
export const CHANNEL_FIRST_RESPONSE_MS = 60_000
export const ASK_BOT_GOAL_LIMIT = 4_000
export const ASK_BOT_IDEMPOTENCY_WINDOW_MS = 10 * 60_000
export const ASK_BOT_TARGET_WINDOW_MS = 60_000
/**
 * 同一目标 60 秒内的派活上限（2026-12-12 用户定「一任务一群」后由 3 放宽到 12）。
 *
 * 放宽的理由不是图方便：一次手动「补今天缺的」可能有 9~10 条，每条各要一次建群请求；
 * 3 会让第 4 条起全部 `quota-exceeded`，「一任务一群」就成了空话。
 * 12 仍能挡住跑飞（正常一天也就手动触发几次），不放成无限。
 * **只改这个数**：窗口（`ASK_BOT_TARGET_WINDOW_MS`）、防环与频道回合配额一个都不动。
 */
export const ASK_BOT_TARGET_LIMIT = 12
export const ASK_BOT_DERIVED_LIMIT = 3
