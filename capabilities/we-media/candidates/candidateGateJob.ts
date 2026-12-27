import { createHash, randomUUID } from 'node:crypto'

import { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'
import type { JobContext } from '@platform/jobs'

import { weMediaLeadRole } from '../agents/roles'
import { SNAKE_STREAM_ACTOR, appendWeMediaStreamLine, shortTitleOf } from './streamLines'
import type { CandidateDetail } from '../contracts/candidate'
import { CANDIDATE_GATE_BATCH_MAX } from '../contracts/candidateJobIds'
import { currentCandidateJobPort, requestCandidateGate, type CandidateJobPort } from './candidateJobPorts'
import { isInternalAnalysisGateCandidate } from './candidatePriority'

type JobLog = Pick<JobContext, 'log'>

/**
 * `we-media.candidate-gate`（manual，串行）：按 §9.37.2 一次原子领取最多 5 条最老 pending_gate，
 * 每条各自 CAS 占用 + 唯一 gate_session_id，一次叫醒列出整批；同一时刻只允许一批在飞。
 * 每条独立 read→decide，结论与逐条完全一致；图片读不到/叫醒失败按逐条等价落 gate_failed。
 */
export type CandidateGateWakeItem = Readonly<{
  candidate: CandidateDetail
  sessionId: string
  attempts: number
}>

export function candidateGateWakeKeyOf(candidateId: string, attempt: number): string {
  return `we-media.candidate-gate:${candidateId}:${String(attempt)}`
}

export function candidateGateBatchWakeKeyOf(items: readonly CandidateGateWakeItem[]): string {
  if (items.length === 1) {
    const item = items[0]!
    return candidateGateWakeKeyOf(item.candidate.id, item.attempts)
  }
  const digest = createHash('sha256')
    .update(items.map((item) => `${item.candidate.id}:${item.sessionId}:${String(item.attempts)}`).join('|'))
    .digest('hex')
    .slice(0, 16)
  return `we-media.candidate-gate:batch:${digest}`
}

function isoOf(ms: number | undefined): string | undefined {
  return ms === undefined ? undefined : new Date(ms).toISOString()
}

/** 叫醒消息全文（唯一一处）：一批候选各列 id/元数据/唯一 gateSessionId，不复制正文；每条独立 read→decide。 */
export function candidateGateWakeTextOf(items: readonly CandidateGateWakeItem[]): string {
  const single = items.length === 1
  const lines: string[] = [
    single ? '有一条候选等你初读（一次只判这一条）：' : `有一批候选等你初读（共 ${String(items.length)} 条，逐条独立处理，互不影响）：`
  ]
  items.forEach((item, index) => {
    const candidate = item.candidate
    if (!single) lines.push(`【候选 ${String(index + 1)}】`)
    lines.push(
      `- candidateId：${candidate.id}`,
      `- 池：${candidate.pool === 'material' ? '候选素材（material）' : '候选观点（view）'}`,
      `- 内容类型：${candidate.contentKind}`,
      `- 提供方：${candidate.providerLabel}`,
      `- 来源：${candidate.sourceLabel ?? candidate.sourceRef ?? candidate.sourceKind}`,
      `- 入池时间：${isoOf(candidate.enteredAt) ?? candidate.enteredAt}`,
      ...(candidate.eventAt === undefined ? [] : [`- 事件时间：${isoOf(candidate.eventAt)}`]),
      ...(candidate.sourcePublishedAt === undefined ? [] : [`- 来源发布时间：${isoOf(candidate.sourcePublishedAt)}`]),
      ...(candidate.userRequest === undefined ? [] : [`- 用户口头要求（原话，照读不改写）：${candidate.userRequest}`]),
      `- 本次初读会话 gateSessionId：${item.sessionId}`,
      ...(isInternalAnalysisGateCandidate(candidate)
        ? ['- 【高优先级 · 内部分析】先读先判（仍按同一六维与硬判据，不因来源放宽）']
        : [])
    )
    if (!single) lines.push('')
  })
  lines.push(
    single
      ? '请只处理这一条：先调 `read_post_candidate({ gateSessionId, candidateId })` 看全文、来源、图片与链接正文；返回里同时带 `context`（池/在编/已发的同题线索 sections + 顶层 `hotTopics` 当前热点榜/势能，同题与热点判断规则见技能）；内部分析候选另带只读 `analysisEvidence`（核数字/口径/冻结证据）。初读只看这一份 context，普通情况不再单独调其它上下文工具。'
      : '请逐条独立处理这 ' + String(items.length) + ' 条：每条都调自己的 `read_post_candidate({ gateSessionId, candidateId })` 看全文、来源、图片与链接正文；返回里同时带 `context`（池/在编/已发的同题线索 sections + 顶层 `hotTopics` 当前热点榜/势能，同题与热点判断规则见技能）；内部分析候选另带只读 `analysisEvidence`（核数字/口径/冻结证据）。每条只看自己的 context，普通情况不再单独调其它上下文工具。',
    '**仅当**返回的 `context.sections` 里有任一区带 `nextCursor` 时，才允许用旧的 `list_post_candidate_context({ gateSessionId, candidateId, section: <该区名>, cursor: <nextCursor> })` 带同一 section+cursor 继续翻那一页；没有 `nextCursor` 不要调旧工具。',
    '看完直接调 `decide_post_candidate({ gateSessionId, candidateId, outcome, canWrite, validityKind, validityHours?, validUntil?, reason, score:{money,figure,drama,timing,evidence,audience}, timingUntil? })` 给出结论、有效期、理由与六维评分；accept 与 reject 都必须给整数六维 score（audience 0-5；money/figure/drama/timing/evidence 各 0-3），failed 不评分。'
      + '「时效·当场」这一维若有时效窗口（正在热/本周见分晓/硬期限/热点势能），同时给可选 timingUntil（这个档位到什么时候为止还成立，ISO 或毫秒，通常不晚于 validUntil）；慢变量/无期限可省略（缺省用有效期终点兜底）。'
      + '酉鸡（zodiac-rooster）内部分析观点是 1 小时短打：在 1 小时窗口内「时效·当场」给满档 3，不因有效期短降分（其余五维按内容正常给、够格可给高分，不设及格线/内容门禁）；过期或超 1h 不收。'
      + '有效期为代码硬上限，accept 时按类别声明 timelinessKind（released-actual｜policy-earnings｜standard，缺省 standard）：① 已公布数据实际值类（宏观数据实际读数、财报已公布实际数字等）公布时刻起 3 小时内才可 accept，并给 timelinessKind:\'released-actual\' 与 timelinessAnchorAt（公布/事件时刻，ISO 或毫秒）；超 3h 或算不出公布时刻不写；只复述实际值无未来预期/炒冷饭也不写；预期/前瞻/政策决议不标此类；② 政策/监管与真正财报预告/指引/前瞻给 timelinessKind:\'policy-earnings\'，最多 7 天；一般公司经营计划、行业/投行/分析师预测、个人观点不标此类，按 standard 12 小时；③ 其它普通素材/普通观点/X 博主帖/热点/丑牛发布前播报素材按 standard 最多 12 小时；不得自选 24/48/72/120h 等更长有效期；普通/政策不要用 validityKind:\'none\'（代码会按上限归一成 duration，超窗会 timeliness-expired 不收）；④ 四家内部分析观点（pool=\'view\'+四家身份+分析运行/日历解读前缀）：酉鸡（zodiac-rooster）开盘定调/盘中复判两档硬上限 1 小时——duration 截到 1h、none 归一成 1h、until_next_release 截到锚点(事件/来源发布/产出时刻)+1h，超 1h 不收；辰龙/戌狗/丑牛豁免 12h/7d、按各自窗口（可 none）；丑牛播报素材 pool=\'material\' 按 standard 12h。accept 必须给真实 reason（为什么留，供高分通知使用）。',
    '每条用自己的 gateSessionId、候选之间互不影响、不混用 session；带【高优先级 · 内部分析】标记的先处理，其余按 FIFO；不要求等前一条判完。读不到/看不了图就用 outcome `failed` 如实记，不猜；不传或传错 gateSessionId 会被拒；已判的不要重复判。'
  )
  return lines.join('\n')
}

export type CandidateGateJobDeps = Readonly<{
  port?: CandidateJobPort
  wake?: typeof wakeDshBotByName
}>

export async function runCandidateGateJob(context: JobLog, deps: CandidateGateJobDeps = {}): Promise<void> {
  const port = deps.port ?? currentCandidateJobPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate gate: port not wired' })
    return
  }
  if (port.hasInFlightGate()) return
  const wake = deps.wake ?? wakeDshBotByName
  for (;;) {
    const sessionIds = Array.from({ length: CANDIDATE_GATE_BATCH_MAX }, () => randomUUID())
    const claimed: readonly CandidateGateWakeItem[] = port.claimNextGates !== undefined
      ? port.claimNextGates(sessionIds).map((item) => ({ candidate: item.candidate, sessionId: item.sessionId, attempts: item.attempts }))
      : (() => {
          const out: CandidateGateWakeItem[] = []
          for (const sessionId of sessionIds) {
            const next = port.claimNextGate(sessionId)
            if (next === null) break
            out.push({ candidate: next.candidate, sessionId, attempts: next.attempts })
          }
          return out
        })()
    if (claimed.length === 0) return

    const live: CandidateGateWakeItem[] = []
    for (const item of claimed) {
      const { candidate, sessionId } = item
      if (candidate.imageState !== 'failed') {
        live.push(item)
        continue
      }
      port.failGate({ candidateId: candidate.id, reason: 'image-unreadable', sessionId })
      appendWeMediaStreamLine({
        actorKey: SNAKE_STREAM_ACTOR, actionKey: 'gate', resultKey: 'gateFailed',
        resultParams: { title: shortTitleOf(candidate.title ?? candidate.text) }, failure: true
      })
      await context.log({
        level: 'info',
        message: 'candidate gate: image unreadable, marked gate_failed',
        metadata: { candidateId: candidate.id, imageError: candidate.imageError ?? 'unknown' }
      })
    }
    if (live.length === 0) continue

    let outcome: Awaited<ReturnType<typeof wakeDshBotByName>>
    try {
      outcome = await wake({
        botName: weMediaLeadRole.title,
        text: candidateGateWakeTextOf(live),
        idempotencyKey: candidateGateBatchWakeKeyOf(live)
      }, {
        log: (event, fields) => {
          void context.log({
            level: fields.state === 'not-started' ? 'warn' : 'info',
            message: event,
            metadata: fields
          })
        }
      })
    } catch (error) {
      outcome = { ok: false, code: `wake-threw:${error instanceof Error ? error.message : String(error)}`, attempts: 0 }
    }
    if (outcome.ok) {
      await context.log({
        level: 'info',
        message: 'candidate gate: woke snake for pending candidates',
        metadata: { candidateIds: live.map((item) => item.candidate.id), count: live.length }
      })
      return
    }
    for (const item of live) {
      port.failGate({ candidateId: item.candidate.id, reason: 'wake-failed', sessionId: item.sessionId })
      appendWeMediaStreamLine({
        actorKey: SNAKE_STREAM_ACTOR, actionKey: 'gate', resultKey: 'gateFailed',
        resultParams: { title: shortTitleOf(item.candidate.title ?? item.candidate.text) }, failure: true
      })
    }
    await context.log({
      level: 'warn',
      message: 'candidate gate: wake failed, marked gate_failed',
      metadata: { candidateIds: live.map((item) => item.candidate.id), count: live.length, code: outcome.code }
    })
    requestCandidateGate()
    return
  }
}

export async function handleCandidateGateJob(_payload: unknown, context: JobContext): Promise<void> {
  await runCandidateGateJob(context)
}
