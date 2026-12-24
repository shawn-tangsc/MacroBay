/**
 * **「发布到点 → 自动解读」的晚期绑定桥**（2026-12-15）。
 *
 * 两条装配线的顺序是死的：播报/提醒作业先建（`wireCalendarReadings`），解读服务后建
 * （`bootstrap` 里那个大调用）。如果把二者直接连起来，就得改 bootstrap 的装配顺序——而它
 * 贴着 661 行门禁。所以照仓库里已有的做法（`registeredEmitter`、`platformAskBotHandle`）
 * 用一个**晚期绑定的单例**：播报那一拍只问「现在有没有解读运行器」，解读装配完就把自己挂进来。
 *
 * 三条边界：
 * 1. **没挂＝没有这条链**（测试与演示装配）：播报照跑，解读不触发，不报错；
 * 2. **跑挂了不影响播报**：异常只记一行具名日志，不向上抛（播报是读者的提醒，不能被解读拖死）；
 * 3. **不做任何节流/去重**：这里只「喊一声」，窗口与去重都在解读侧（45 分钟窗、单飞、同天最多一次）。
 */
type CalendarInterpretationReleaseRunner = (eventKeys?: readonly string[]) => Promise<unknown> | unknown

let runner: CalendarInterpretationReleaseRunner | undefined
let log: ((event: string, fields: Record<string, unknown>) => void) | undefined

/** 解读装配完调一次；传 `undefined` 摘掉（测试收尾用，避免串到下一条用例）。 */
export function setCalendarInterpretationReleaseRunner(
  next: CalendarInterpretationReleaseRunner | undefined,
  logger?: (event: string, fields: Record<string, unknown>) => void
): void {
  runner = next
  log = logger
}

/**
 * 手动跑一次（殿上「解读」那颗测试按钮）：与自动那条**同一个运行器**，只是把结果交回来。
 *
 * 没挂运行器＝这一版没有解读装配（测试/演示）：抛具名码，由按钮回执说出来，不假装跑过了。
 */
export async function runCalendarInterpretationReleaseNow(): Promise<unknown> {
  const current = runner
  if (current === undefined) throw new Error('interpretation-runner-unavailable')
  return await current()
}

/** 播报那一拍「有刚到的发布」时喊一声。没挂就什么也不做。 */
export function runCalendarInterpretationRelease(eventKeys?: readonly string[]): void {
  const current = runner
  if (current === undefined) return
  void Promise.resolve()
    .then(() => current(eventKeys))
    .catch((error: unknown) => {
      log?.('MI_CALENDAR_INTERPRETATION_RELEASE_TRIGGER_FAILED', {
        message: error instanceof Error ? error.message : String(error)
      })
    })
}
