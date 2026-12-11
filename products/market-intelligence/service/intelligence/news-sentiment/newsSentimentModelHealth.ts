/**
 * 「打分模型不可用」的跨轮健康状态（用户 2026-12-11：静默了 9 小时才被发现）。
 *
 * 单轮只能看到「这一轮 2 条没评」，看不出「已经连续 N 轮全失败」——后者才是「该报警」与
 * 「偶发」的分界。这里只数轮数与起点，不做任何决定：报不报警由上层按阈值判。
 */
/**
 * 两种「停下」必须两句话（页面 12-08 定）：自己关的别说成坏了。
 * `model-off` = 读者自己在设置里关掉了打分；`model-unavailable` = 模型真连不上。
 */
export type ModelPauseCause = 'model-off' | 'model-unavailable'

export type ModelHealthSnapshot = Readonly<{
  consecutiveUnavailableRounds: number
  unavailableSince?: string
  /** 最近一整轮全停的原因（只看最近一轮，不需要历史）。 */
  cause?: ModelPauseCause
}>

export function createModelHealthTracker() {
  let unavailableRounds = 0
  let since: string | undefined
  let cause: ModelPauseCause | undefined
  return {
    /** 每轮结束时喂一次：这一轮是不是「有候选、一条没评、原因只有模型不可用/没开」。 */
    observe(input: Readonly<{
      scored: number
      candidates: number
      unscored: Readonly<Record<string, number>>
      now: string
    }>): void {
      const unavailableOnly = input.scored === 0 && input.candidates > 0
        && Object.keys(input.unscored).length > 0
        && Object.keys(input.unscored).every((reason) => reason === 'model-unavailable' || reason === 'model-off')
      if (unavailableOnly) {
        // 原因只两种：这一轮全是「没开」就是 off，否则「不可用」。
        cause = Object.keys(input.unscored).every((reason) => reason === 'model-off') ? 'model-off' : 'model-unavailable'
        unavailableRounds += 1
        // 起点是**第一次**失败那一刻，不是最近一次——否则「持续多久」永远是一轮。
        since ??= input.now
        return
      }
      // 真评出来就清零：状态自己消失，不引入任何需要读者点的东西。
      if (input.scored > 0) {
        unavailableRounds = 0
        since = undefined
        cause = undefined
      }
    },

    snapshot(): ModelHealthSnapshot {
      return {
        consecutiveUnavailableRounds: unavailableRounds,
        ...(since === undefined ? {} : { unavailableSince: since }),
        ...(cause === undefined ? {} : { cause })
      }
    }
  }
}

export type ModelHealthTracker = ReturnType<typeof createModelHealthTracker>
