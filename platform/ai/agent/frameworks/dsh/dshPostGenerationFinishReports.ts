/**
 * 「本单结束」上报处（用户 2026-12-14）：结束由**群里的人**判、由它上报，不再由业务盯着发布回执判。
 *
 * 真机那单稿早定稿了，业务还在等「发布成功」这个回执 → 一直 running → 殿上永远「进行中」。
 * 现在巳蛇调 `report_finished`，运行时收到就 finish：停轮询、写终态、按内容推一条。
 * 业务侧的「稿齐自动收口」仍保留，作为没上报时的兜底（来源记 `auto`）。
 */
export type ReportedFinishStatus = 'succeeded' | 'failed' | 'refused'

export type ReportedFinish = Readonly<{
  status: ReportedFinishStatus
  /** 一句人话结论；驳回／失败时这句就是推给读者的正文（成功时正文从记录的 payload.post 取）。 */
  detail: string
  /**
   * 上报方**自己写好的成品**（用户 2026-12-14：「小道童的兜底收口，只要自己总结好，发出去就行了」）。
   * 传了就按它发：不再去记录/群消息里找正文，也不改写——原文逐字进推送与记录。
   */
  post?: Readonly<{ title: string; body: string }>
  /** §9.42：谁报的（角色名）；平台 MCP 拿不到调用者身份，由 report_finished 的 reportedBy 如实声明。 */
  reportedBy?: string
  at: number
}>

const reports = new Map<string, ReportedFinish>()

/** 第一次上报为准（重复上报不改写结论，只记一条）。 */
export function reportGroupTaskFinished(workKey: string, report: Omit<ReportedFinish, 'at'> & { at?: number }): boolean {
  if (reports.has(workKey)) return false
  reports.set(workKey, Object.freeze({ ...report, at: report.at ?? Date.now() }))
  return true
}

/** 业务每轮读一次：有上报就按它收口。 */
export function reportedFinishOf(workKey: string): ReportedFinish | undefined {
  return reports.get(workKey)
}

/**
 * §9.50：redo pending 时丢弃已经登记的 failed 上报（保留 redo）。
 * 返回被丢弃的 detail（没有 failed 上报返回 undefined）。
 */
export function discardReportedFinishForRedo(workKey: string): string | undefined {
  const reported = reports.get(workKey)
  if (reported === undefined || reported.status !== 'failed') return undefined
  reports.delete(workKey)
  return reported.detail
}

/**
 * 兜底收口（用户 2026-12-14：「report_finished 小道童也要兜底，如果前面业务调用没成功，
 * 小道童就要兜底调用」）：
 *
 * 业务侧没上报、这一单在运行时台账里根本查不到（进程重启、记录没挂上）时，允许**小道童**用自己的
 * `report_finished` 把这单结束掉——只代劳「上报」这一步：稿子取群里最后一版原文，记录仍挂业务线属主，
 * 不改稿、不换署名（`fallback.by` 只是记下是谁代报的）。
 */
export type FallbackFinishRequest = Readonly<{
  /** 群名（原样）：兜底定位与幂等键都用它。 */
  roomName: string
  /**
   * §102：roomName 是平台合成的兜底标识（不是真实群名）；最后兜底才置 true。
   * 记录侧不得把它当成可删的真实群名（应留明确标记 / 空群名，删群只认真实群名）。
   */
  syntheticGroup?: true
  status: ReportedFinishStatus
  /** 一句人话结论（失败／驳回时就是推给读者的正文）。 */
  detail: string
  /** 正文**原文**（逐字，不清洗）；显式传入优先，其次产品记录，再次群消息。 */
  body: string
  /** 标题：显式传入优先；没有就由记录侧按群名/素材取。 */
  title?: string
  /** 正文从哪来：显式传入 / 产品记录 / 群消息 / 未取到（写进记录，便于回查）。 */
  bodySource?: 'explicit' | 'record' | 'group' | 'none'
  /**
   * 群里的真人发言（**原始消息，从旧到新**）：正文没显式给时，由产品侧按交付标记从这里取
   * `【正文】` 那一棒（2026-12-14 真机：拿「最后一条消息」当正文，把【标题】的候选推了出去）。
   * 平台只负责取消息，不解析内容（11 个标记的语义在产品侧）。
   */
  groupMessages?: readonly string[]
  /** 群消息里那条正文的时刻（来源于群消息时记下）。 */
  bodyAt?: string
  roomId?: string
  /** 为什么兜底（写进记录，回查用）：如「无记录（业务侧未上报）」「业务侧 12 分钟未上报」。 */
  reason?: string
  at: number
}>

export type FallbackFinishResult =
  | Readonly<{ ok: true; order: string; duplicate: boolean }>
  | Readonly<{ ok: false; reason: string }>

export type FallbackFinishPort = (request: FallbackFinishRequest) => FallbackFinishResult

let fallbackPort: FallbackFinishPort | null = null
/** 已经兜底收口过的群名 → 单号（幂等：同一单只补一条记录）。 */
const closedRooms = new Map<string, string>()

/**
 * 兜底之前先看业务做没做（用户 2026-12-14：「这个是兜底的，业务自己做了，小道童就不做了」）：
 * 业务已经收口／稿已发出／兜底已经补过一次 —— 都**什么都不做**，只回一句让模型别再试。
 * 只有「记录还在跑」或「根本没有记录」才允许接手。
 */
export type ExistingFinishState = 'business-done' | 'fallback-done' | 'delivered' | 'running' | 'restart-orphaned' | 'none'

export type FinishStateProbe = (input: Readonly<{ roomName: string }>) => ExistingFinishState

let stateProbe: FinishStateProbe | null = null

/** 产品启动时注册（查询归产品：记录与投递状态都在产品库）。不注册＝不知道，按「没有记录」处理。 */
export function setFinishStateProbe(next: FinishStateProbe | null): void {
  stateProbe = next
}

export function finishStateOf(input: Readonly<{ roomName: string }>): ExistingFinishState {
  return stateProbe === null ? 'none' : stateProbe(input)
}

/** 产品启动时注册一次（记录写入归产品）；不注册时工具如实回「未接线」，不假装收下。 */
export function setFallbackFinishPort(next: FallbackFinishPort | null): void {
  fallbackPort = next
}

export function fallbackFinishOf(request: FallbackFinishRequest): FallbackFinishResult {
  const room = request.roomName.trim()
  if (room === '') return { ok: false, reason: 'no-room' }
  const done = closedRooms.get(room)
  if (done !== undefined) return { ok: true, order: done, duplicate: true }
  if (fallbackPort === null) return { ok: false, reason: 'not-wired' }
  const result = fallbackPort(request)
  if (result.ok) closedRooms.set(room, result.order)
  return result
}

/** 用例用：清空（含兜底幂等表与端口）。 */
export function forgetReportedFinishesForTest(): void {
  reports.clear()
  closedRooms.clear()
  fallbackPort = null
}
