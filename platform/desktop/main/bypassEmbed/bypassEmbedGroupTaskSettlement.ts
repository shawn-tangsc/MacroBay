/**
 * 群任务运行时的「结算」判定与文案（2026-12-13 真机）。
 *
 * 为什么单独放：运行时只管机制（建群、点名、等、催、收口），「这一单算不算做完」是业务的判断，
 * 从运行时抽出来以后，运行时不再自己编「还没结算」的话术，也不再超过 500 行门禁。
 *
 * 真机现场：21:32 手机推「卡在 青鳞（第 2 棒：没交稿）」判失败，21:33 青鳞还在按巳蛇打回的三处改稿，
 * 21:34 稿其实成了——根因就是运行时按「每个成员说过一次」就收口，而这条线是 审→打回→改→再审 的多轮。
 */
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

/** 中间版本那一句：「还在跑 · 第 N 轮 · 青鳞 正在写」（没人在写就只写轮次）。 */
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
