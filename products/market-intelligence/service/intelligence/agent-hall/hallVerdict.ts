/**
 * 殿行结论 / 两源打架的**产品真数据**（B2b-2a，§11.1.2 ④）：
 * 主进程装配期注册 `HallRecordVerdictPort`，平台把它并进 `agentHall.list` / `detail` 的行上，
 * 壳只认通用的 `statusChip` / `statusConflict`（键 + 色调闭集）。
 *
 * 判据与迁移前殿卡片同一份（`askbot/postRunOutcome`）：
 *  - 发帖单（`askbot:`）：结论以账为准（`runConclusionOf` → 状态词），账上已发布但工作记录
 *    写失败/拒绝/中止 → 冲突（`accountConflictOf`）；帖库里没有这一单 / 还没读到 → 不给结论。
 *  - 生成帖子（`postgen:`）：稿这条轴的结论（`postConclusionOf`），判「不能出」是合格结论，不并进失败。
 *  - 其余工作（12 格常态记录）→ 没有产品账，返回 `undefined`，壳退回该行自己的状态词。
 *
 * 读不到（帖子库读口没装配 / 抛错）→ 不编结论、不抛到 IPC 层；行仍按记录自己的状态显示。
 */
import type { HallRecordVerdict, HallRecordVerdictPort, HallStatusChip, HallStatusChipTone, HallStatusLine } from '@platform/agent-hall/contracts/verdict'

import type { PostRunSource } from '../../../contracts/postRunSource'
import {
  accountConflictOf,
  concludedStatusOf,
  postConclusionOf,
  runConclusionOf,
  type PostConclusion,
  type RunConclusion
} from '../askbot/postRunOutcome'

const STATUS_KEY_BASE = 'pages.intelligence.portal.dashboard.workLog.status'
const POST_OUTCOME_KEY_BASE = 'pages.intelligence.portal.dashboard.workLog.hall.postRun.outcome'
const ACCOUNT_CONFLICT_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.accountConflict'
const ACCOUNT_SENT_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.accountSent'

/** 发帖单与生成帖子单的 workKey 前缀（产品账的键形状，只有产品自己认）。 */
export const HALL_VERDICT_WORK_KEY_PREFIX = Object.freeze({ post: 'askbot:', generation: 'postgen:' })

export type HallVerdictLatestItem = Readonly<{
  status: string
  payload?: Readonly<Record<string, unknown>>
}>

export type HallVerdictSources = Readonly<{
  /** 帖子库读口（可能还没装配）；返回 null 是「帖库里没有这一单」，抛错是读不到。 */
  readPostSource: () => ((requestKey: string) => PostRunSource | null) | undefined
  /** 这一单的最新一行（工作记录）；查不到/读不到就 undefined。 */
  latestItemOf: (workKey: string) => HallVerdictLatestItem | undefined
}>

function toneOfStatus(status: string): HallStatusChipTone {
  if (status === 'succeeded') return 'ok'
  if (status === 'running' || status === 'queued') return 'info'
  if (status === 'failed' || status === 'refused') return 'bad'
  if (status === 'abandoned' || status === 'stopped') return 'warn'
  return 'muted'
}

function statusChipOf(status: string): HallStatusChip {
  return Object.freeze({ labelKey: `${STATUS_KEY_BASE}.${status}`, tone: toneOfStatus(status) })
}

/** 账结论 → 与迁移前药丸同一个状态词（`concludedStatusOf`）与色调。 */
function conclusionChipOf(conclusion: RunConclusion, workLogStatus: string): HallStatusChip {
  return statusChipOf(concludedStatusOf(workLogStatus, conclusion))
}

/** 稿这条轴的结论 → 迁移前那四颗药丸（成稿成功 / 进行中 / 本次不写 / 成稿未成）。 */
function postConclusionChipOf(conclusion: PostConclusion): HallStatusChip {
  if (conclusion === 'ok') return Object.freeze({ labelKey: `${POST_OUTCOME_KEY_BASE}.ok`, tone: 'ok' })
  if (conclusion === 'run') return Object.freeze({ labelKey: `${POST_OUTCOME_KEY_BASE}.run`, tone: 'info' })
  if (conclusion === 'refused') return Object.freeze({ labelKey: `${POST_OUTCOME_KEY_BASE}.refused`, tone: 'warn' })
  return Object.freeze({ labelKey: `${POST_OUTCOME_KEY_BASE}.fail`, tone: 'bad' })
}

/** 一单的结论与冲突；没有可算的账时 `undefined`（不编一个空药丸）。 */
export function hallVerdictOf(workKey: string, sources: HallVerdictSources): HallRecordVerdict | undefined {
  if (workKey.startsWith(HALL_VERDICT_WORK_KEY_PREFIX.post)) {
    const read = sources.readPostSource()
    if (read === undefined) return undefined
    let account: PostRunSource | null
    try {
      account = read(workKey.slice(HALL_VERDICT_WORK_KEY_PREFIX.post.length))
    } catch {
      return undefined
    }
    if (account === null) return undefined
    const latest = sources.latestItemOf(workKey)
    const conclusion = runConclusionOf({ account })
    const conflict = accountConflictOf({ account, workLogStatus: latest?.status ?? null })
    const verdict: { conclusion?: HallStatusChip; conflict?: HallStatusChip; statusLine?: HallStatusLine } = {}
    if (conclusion !== null) {
      verdict.conclusion = conclusionChipOf(conclusion, latest?.status ?? 'queued')
      // 旧卡面那一行独立文字：账说「已发出」时出现（conclusion ok / partial）；两源打架时以 ` · ` 接在后头。
      if (conclusion === 'ok' || conclusion === 'partial') {
        verdict.statusLine = Object.freeze({
          prefixLabelKey: ACCOUNT_SENT_KEY,
          ...(conflict ? { detailLabelKey: ACCOUNT_CONFLICT_KEY } : {})
        })
      }
    }
    if (conflict) verdict.conflict = Object.freeze({ labelKey: ACCOUNT_CONFLICT_KEY, tone: 'warn' })
    return Object.keys(verdict).length === 0 ? undefined : Object.freeze(verdict)
  }
  if (workKey.startsWith(HALL_VERDICT_WORK_KEY_PREFIX.generation)) {
    const latest = sources.latestItemOf(workKey)
    if (latest === undefined) return undefined
    return Object.freeze({
      conclusion: postConclusionChipOf(postConclusionOf({ payload: latest.payload, status: latest.status }))
    })
  }
  return undefined
}

export function createHallRecordVerdictPort(sources: HallVerdictSources): HallRecordVerdictPort {
  return Object.freeze({ verdictOf: (workKey: string) => hallVerdictOf(workKey, sources) })
}
