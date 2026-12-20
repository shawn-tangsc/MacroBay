/**
 * 多轮问答开始前，这次运行自己带的「触发输入」（2026-12-07 从编排器抽出来）。
 *
 * 三种互相排斥的来源，判据只在这里：
 * - **自动信号**（`signal.ust-rates.*`）：读这次运行自己的 `queued` 账本行；读不到就要求这两问写具名缺口。
 * - **手动宏观解读**（`manual.refresh` + `ust-rates`）：没有账本行、没有越线事件，给「当前读数与门槛」对照，
 *   并标明未越线、不是触发证据。
 * - **其余档**：什么都不带。
 *
 * 抽出来的理由不是「编排器太长」：这三种输入各自有出处（账本 / 快照 / 无），放在一起读，
 * 谁在什么条件下注入就是一处判据；散在调用处写会变成两三种写法。
 */
/** 触发证据账本行：平台只认这几格，领域仓储由调用方传入。 */
export type TriggerLedgerEvidenceRow = Readonly<{
  analysisRunId?: string | null
  decision: string
  evidenceJson?: string | null
}>

export type TriggerLedgerReadable = Readonly<{
  listTriggerLedger?: (eventGroupId: string) => readonly TriggerLedgerEvidenceRow[] | undefined
}>

/** 触发证据的解析由调用方注入：证据形状与模块闭集归共享契约/产品，平台不 import 能力或产品。 */
export type SignalEvidenceParser<TEvidence> = (
  decision: string,
  raw: string | null | undefined
) => TEvidence | null

export type DialogueTriggerInputs<TEvidence = unknown> = Readonly<{
  triggerEvidence?: TEvidence
  triggerBriefRequired?: true
  manualRatesBrief?: true
  /**
   * 这次运行是怎么被叫醒的（「刚刚发生了什么」按它分三种写法，用户 2026-12-07）。
   *
   * 放在这里而不是编排器：编排器是体积基线文件，而这三类输入本来就同源（账本 / 手动 / 盘口）。
   */
  triggerKind?: 'signal' | 'manual' | 'schedule'
  triggerSlotName?: string
}>

/** 手动宏观解读：没有信号、但读者主动要了一份解读。 */
export function isManualMacroRun(run: Readonly<{ triggerKey?: string; moduleId?: string | null }>): boolean {
  return run.triggerKey === 'manual.refresh' && run.moduleId === 'ust-rates'
}

/**
 * 这次运行该带哪些触发输入。`calendarEvent` 是档位判据（只有辰龙那档才有阈值这一说）。
 */
/** 触发种类与盘口槽名：一处推导，正文按它分三种写法。 */
function kindOf(triggerKey: string): Readonly<{ triggerKind: 'signal' | 'manual' | 'schedule'; triggerSlotName?: string }> {
  if (triggerKey.startsWith('signal.')) return { triggerKind: 'signal' }
  if (triggerKey.startsWith('schedule.')) {
    const slot = triggerKey.split('.')[1]
    return { triggerKind: 'schedule', triggerSlotName: slot === 'asia' ? '亚洲盘开盘' : slot === 'europe' ? '欧洲盘开盘' : '美洲盘开盘' }
  }
  return { triggerKind: 'manual' }
}

export function dialogueTriggerInputsOf<TEvidence>(
  repository: TriggerLedgerReadable,
  run: Readonly<{ id: string; eventGroupId: string; triggerKey?: string; moduleId?: string | null }>,
  calendarEvent: boolean,
  parseEvidence: SignalEvidenceParser<TEvidence>,
  /**
   * 这一档要不要账本触发读数（`SessionProfile.triggerBrief`）。
   *
   * 辰龙（发布解读）从它自己的分支走；寅虎要它进第一问（「刚刚发生了什么」）。
   *
   * 读者手动发起时**什么都不带**：没有账本行就没有「刚刚发生了什么」，正文直接写现状；
   * 「这次是你手动发起的」这类内部过程话一个字都不进正文（判据行已经写了谁触发，用户 2026-12-07）。
   */
  wantsTriggerBrief = false
): DialogueTriggerInputs<TEvidence> {
  const kind = kindOf(run.triggerKey ?? '')
  if (calendarEvent) {
    if (isManualMacroRun(run)) return { manualRatesBrief: true, ...kind }
    if ((run.triggerKey ?? '').startsWith('signal.ust-rates.')) {
      const evidence = readRunTriggerEvidence(repository, run, parseEvidence)
      return evidence === null ? { triggerBriefRequired: true, ...kind } : { triggerEvidence: evidence, ...kind }
    }
    return { ...kind }
  }
  if (!wantsTriggerBrief) return { ...kind }
  // 手动发起（含读者重跑这一档）：没有账本行，什么都不带——不给读数。
  if ((run.triggerKey ?? '').startsWith('manual.')) return { ...kind }
  const evidence = readRunTriggerEvidence(repository, run, parseEvidence)
  return evidence === null ? { triggerBriefRequired: true, ...kind } : { triggerEvidence: evidence, ...kind }
}

/**
 * 这次运行自己的触发证据（账本那一行）：`queued` 行的 `evidence_json` 里就有规则 id、
 * 触发值与阈值、观测时刻。读不到返回 `null`——调用方据此写具名缺口，**不重算、不补默认值**。
 */
export function readRunTriggerEvidence<TEvidence>(
  repository: TriggerLedgerReadable,
  run: Readonly<{ id: string; eventGroupId: string }>,
  parseEvidence: SignalEvidenceParser<TEvidence>
): TEvidence | null {
  const rows = repository.listTriggerLedger?.(run.eventGroupId)
  const row = rows?.find(candidate => candidate.analysisRunId === run.id && candidate.decision === 'queued')
  if (row === undefined) return null
  return parseEvidence('queued', row.evidenceJson ?? null)
}

/**
 * 这次运行是怎么被叫醒的（「刚刚发生了什么」按它分三种写法，用户 2026-12-07）。
 *
 * 手动没有触发事件，**不许编一个「刚刚发生了」**；盘口是到点自动跑，不是「刚刚发生了什么」；
 * 只有信号才有读数与阈值。放在这里而不是编排器：编排器是体积基线文件，且这本来就是「触发输入」。
 */
export function triggerKindOf(triggerKey: string): Readonly<{
  triggerKind: 'signal' | 'manual' | 'schedule'
  triggerSlotName?: string
}> {
  if (triggerKey.startsWith('signal.')) return { triggerKind: 'signal' }
  if (triggerKey.startsWith('schedule.')) {
    const slot = triggerKey.split('.')[1]
    return {
      triggerKind: 'schedule',
      triggerSlotName: slot === 'asia' ? '亚洲盘开盘' : slot === 'europe' ? '欧洲盘开盘' : '美洲盘开盘'
    }
  }
  return { triggerKind: 'manual' }
}
