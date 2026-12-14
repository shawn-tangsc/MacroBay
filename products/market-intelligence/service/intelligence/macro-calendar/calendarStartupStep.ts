/**
 * **一步失败不许把后面的步骤一起带停**（2026-12-15）。
 *
 * 启动链上那十来步都是幂等补齐（跨源合并、事件国家修正、期次归一、国家码归一…），
 * 它们原来全包在**同一个 try** 里：任何一步抛错（真库实测是跨源合并撞主键、归档表列数不对）
 * 后面几步一条都不跑，而异常被同一句「官方历史回放失败（已忽略）」吞掉——日志既说不清是哪一步、
 * 也看不出后面七步没跑过。
 *
 * 这条只做一件事：接住这一步的错误、报一行**带步骤名**的话、让调用方继续下一步。
 * 它不吞成功路径，也不改任何一步的返回值语义。
 */
export function runCalendarStartupStep<T>(
  label: string,
  step: () => T,
  report: (message: string) => void
): T | undefined {
  try {
    return step()
  } catch (error) {
    report(`[macro-calendar] ${label}失败（已跳过这一步，后面的步骤照跑）：${(error as Error)?.message ?? 'unknown'}`)
    return undefined
  }
}
