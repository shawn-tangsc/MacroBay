/**
 * 群任务运行时的「结算」判定与文案（2026-12-13 真机）。
 *
 * 为什么单独放：运行时只管机制（建群、点名、等、催、收口），「这一单算不算做完」是业务的判断，
 * 从运行时抽出来以后，运行时不再自己编「还没结算」的话术，也不再超过 500 行门禁。
 *
 * 真机现场：21:32 手机推「卡在 写手（第 2 棒：没交稿）」判失败，21:33 写手还在按审稿意见改稿，
 * 21:34 稿其实成了——根因就是运行时按「每个成员说过一次」就收口，而这条线是 审→打回→改→再审 的多轮。
 */
import { CHIEF_NAME } from './bypassEmbedDsBotNames'
import type { GroupTaskLedger, GroupTaskRun } from './bypassEmbedGroupTaskRuntime'

/** 业务判「结算了吗」；没实现 `settled` 的线仍按旧口径（每人说过一次即完成）。 */
export function settlementOf(ledger: GroupTaskLedger, run: GroupTaskRun): Readonly<{ settled: boolean; reason?: string; redo?: number }> {
  return ledger.settled?.(run) ?? { settled: true }
}

/**
 * 「谁正在写」——宿主 `room-progress` 的 `speaking` 一直有，我们过去没用它。
 * 认人同一条口径：先按 botId 查名字，再按完整显示名比对；认不出的**丢掉**（不编是谁）。
 */
export function speakingNamesOf(
  speaking: readonly string[],
  nameById: ReadonlyMap<string, string>,
  order: readonly string[]
): readonly string[] {
  const out: string[] = []
  for (const raw of speaking) {
    const text = raw.trim()
    if (text === '') continue
    const name = nameById.get(text) ?? (order.includes(text) ? text : '')
    if (name !== '' && !out.includes(name)) out.push(name)
  }
  return out
}

/** 中间版本那一句：「还在跑 · 第 N 轮 · <谁> 正在写」（没人在写就只写轮次）。 */
export function runningDetailOf(round: number, speaking: readonly string[]): string {
  const who = speaking.length === 0 ? '' : `${speaking.join('、')} 正在写`
  return [`还在跑 · 第 ${String(Math.max(1, round))} 轮`, who].filter((part) => part !== '').join(' · ')
}

/**
 * 一直没结算就到点判失败时那句话：写清「为什么没结算」与卡在谁（末棒）。
 * 认不出卡点是不许编的——调用方给的 `reason` 就是业务原话，这里只拼位置。
 */
export function unsettledFailureOf(reason: string, order: readonly string[]): Readonly<{
  detail: string
  stuckAt: Readonly<{ who: string; step: string }>
}> {
  const who = order.at(-1) ?? ''
  const step = `第 ${String(order.length)} 棒`
  return { detail: `还没结算：${reason}（卡在 ${who} · ${step}）`, stuckAt: { who, step } }
}

/**
 * 看门狗下一步（2026-12-13 用户：卡住不许当常态，只有「真催不动」才判卡住）。
 *
 * 到点没人开口时按已催次数决定：继续催 → 催满 3 次转管理员一次 → 再催满 3 次才判卡住。
 * 判卡住的理由写全：谁 · 哪一步 · 催了几次 · 它最后一次说了什么。
 */
export type WatchdogAction =
  | Readonly<{ kind: 'nudge'; nudges: number; text: string }>
  | Readonly<{ kind: 'escalate'; nudges: number; text: string }>
  | Readonly<{ kind: 'stuck'; nudges: number; detail: string }>

export function watchdogActionOf(input: Readonly<{
  who: string
  stepLabel: string
  lastSaid: string
  nudges: number
  escalated: boolean
  maxNudges: number
}>): WatchdogAction {
  const { who, stepLabel, lastSaid, maxNudges, nudges, escalated } = input
  if (nudges === 0) return { kind: 'nudge', nudges: 1, text: `@${who} 还在等你这一棒，做完交一声。` }
  if (!escalated && nudges >= maxNudges) {
    return {
      kind: 'escalate',
      nudges: nudges + 1,
      // 名字只从唯一来源取：真机写死过短名，与宿主里的完整显示名对不上，谁都没被唤醒。
      text: `@${CHIEF_NAME} 去问一下 ${who}：${stepLabel} 这一棒还没交（已催 ${String(maxNudges)} 次），别代它做。`
    }
  }
  if (nudges < maxNudges * 2) {
    return {
      kind: 'nudge',
      nudges: nudges + 1,
      text: `@${who} ${stepLabel} 还没交（第 ${String(nudges + 1 - maxNudges)} 次催），再不交就按卡住收口。`
    }
  }
  return {
    kind: 'stuck',
    nudges,
    detail: `卡住：${who} · ${stepLabel} · 催了 ${String(nudges)} 次 · 它最后一次说：${lastSaid === '' ? '一句都没说' : lastSaid.slice(0, 60)}`
  }
}
