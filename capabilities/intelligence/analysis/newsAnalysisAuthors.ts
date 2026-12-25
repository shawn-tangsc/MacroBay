import { intelligenceAgentRoles } from '../agents/roles'
import {
  INTELLIGENCE_MONKEY_AGENT_ID,
  INTELLIGENCE_MONKEY_DIGEST_AGENT_ID,
  INTELLIGENCE_MONKEY_FETCH_AGENT_ID,
  INTELLIGENCE_MONKEY_NEWS_A_AGENT_ID,
  INTELLIGENCE_MONKEY_NEWS_B_AGENT_ID
} from '../agents/roles'

/**
 * 新闻分析作者池（2026-12-25 产品 §八 / 架构 88bc8d6）：
 * - 申猴不在作者池（保留值班分派/终审/交接/汇总），没有空闲作者时新闻排队等待、不回落申猴；
 * - 白尾/朱尾专职、恒可派；青尾/墨尾主责优先，仅主职责空闲时参与；
 * - 只登记这张显式名单，`ownerAgentId` 不自动把其它小弟拉进作者池；其它触发/模块作者不变。
 */
export type NewsAnalysisAuthorKind = 'dedicated' | 'opportunistic'
export type NewsAnalysisMainDuty = 'none' | 'hot-topics' | 'blogger-posts'
export type NewsAnalysisAuthorRow = Readonly<{
  agentId: string
  zodiacKey: string
  analysisRoleKey: 'news-sentiment'
  kind: NewsAnalysisAuthorKind
  mainDuty: NewsAnalysisMainDuty
}>

export const newsAnalysisAuthors: readonly NewsAnalysisAuthorRow[] = Object.freeze([
  Object.freeze({ agentId: INTELLIGENCE_MONKEY_NEWS_A_AGENT_ID, zodiacKey: 'deputy-monkey-news-a', analysisRoleKey: 'news-sentiment', kind: 'dedicated', mainDuty: 'none' }),
  Object.freeze({ agentId: INTELLIGENCE_MONKEY_NEWS_B_AGENT_ID, zodiacKey: 'deputy-monkey-news-b', analysisRoleKey: 'news-sentiment', kind: 'dedicated', mainDuty: 'none' }),
  Object.freeze({ agentId: INTELLIGENCE_MONKEY_FETCH_AGENT_ID, zodiacKey: 'deputy-monkey-fetch', analysisRoleKey: 'news-sentiment', kind: 'opportunistic', mainDuty: 'hot-topics' }),
  Object.freeze({ agentId: INTELLIGENCE_MONKEY_DIGEST_AGENT_ID, zodiacKey: 'deputy-monkey-digest', analysisRoleKey: 'news-sentiment', kind: 'opportunistic', mainDuty: 'blogger-posts' })
] as const)

export type NewsAnalysisAuthorDescriptor = NewsAnalysisAuthorRow & Readonly<{
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle: Readonly<{ 'zh-CN': string; 'en-US': string }>
}>

function descriptorOfRow(row: NewsAnalysisAuthorRow): NewsAnalysisAuthorDescriptor {
  const role = intelligenceAgentRoles.find((candidate) => candidate.agentId === row.agentId)
  const zhName = role?.zh ?? row.agentId
  const enName = role?.en ?? row.agentId
  const zhTitle = role?.title ?? `${zhName} · 新闻分析`
  const enTitle = `${enName} · News analysis`
  return Object.freeze({
    ...row,
    name: Object.freeze({ 'zh-CN': zhName, 'en-US': enName }),
    roleTitle: Object.freeze({ 'zh-CN': zhTitle, 'en-US': enTitle })
  })
}

export function newsAnalysisAuthorOfAgentId(agentId: string | undefined): NewsAnalysisAuthorDescriptor | undefined {
  if (agentId === undefined || agentId.trim() === '') return undefined
  const row = newsAnalysisAuthors.find((candidate) => candidate.agentId === agentId)
  return row === undefined ? undefined : descriptorOfRow(row)
}

export function newsAnalysisAuthorOfZodiacKey(zodiacKey: string | undefined): NewsAnalysisAuthorDescriptor | undefined {
  if (zodiacKey === undefined || zodiacKey.trim() === '') return undefined
  const row = newsAnalysisAuthors.find((candidate) => candidate.zodiacKey === zodiacKey)
  return row === undefined ? undefined : descriptorOfRow(row)
}

export function isNewsAnalysisAuthor(agentId: string | undefined): boolean {
  return newsAnalysisAuthorOfAgentId(agentId) !== undefined
}

/** 旧新闻 run 回填的申猴绑定：只用于兼容旧队列的署名/工作记录，新 run 绝不选申猴。 */
export function legacyMonkeyNewsSigningAuthor(): NewsAnalysisAuthorDescriptor {
  const role = intelligenceAgentRoles.find((candidate) => candidate.agentId === INTELLIGENCE_MONKEY_AGENT_ID)
  return Object.freeze({
    agentId: INTELLIGENCE_MONKEY_AGENT_ID,
    zodiacKey: 'news-sentiment',
    analysisRoleKey: 'news-sentiment',
    kind: 'dedicated',
    mainDuty: 'none',
    name: Object.freeze({ 'zh-CN': role?.zh ?? '申猴', 'en-US': role?.en ?? 'Monkey' }),
    roleTitle: Object.freeze({ 'zh-CN': role?.title ?? '申猴 · 情报黑市', 'en-US': 'Monkey · Intelligence' })
  })
}

type RunWithAssignment = Readonly<{
  analysisKind?: string
  moduleId?: string | null
  triggerKey?: string
  assignedAuthorAgentId?: string | null
}>

const NEWS_TRIGGER_KEYS = new Set(['news.manual'])
const NEWS_SIGNAL_PREFIX = 'signal.news-sentiment.'

export function isNewsAnalysisRun(run: RunWithAssignment): boolean {
  return run.analysisKind === 'news'
    || run.moduleId === 'news-sentiment'
    || (typeof run.triggerKey === 'string' && (NEWS_TRIGGER_KEYS.has(run.triggerKey) || run.triggerKey.startsWith(NEWS_SIGNAL_PREFIX)))
}

/** 新 run 的派工绑定作者；缺席=旧行（由调用方回退旧逻辑），null/非名单=fail-closed。 */
export function newsAnalysisAuthorOfAssignedRun(run: RunWithAssignment): NewsAnalysisAuthorDescriptor | undefined {
  if (!Object.prototype.hasOwnProperty.call(run, 'assignedAuthorAgentId')) return undefined
  if (typeof run.assignedAuthorAgentId !== 'string') return undefined
  if (run.assignedAuthorAgentId === INTELLIGENCE_MONKEY_AGENT_ID) return legacyMonkeyNewsSigningAuthor()
  return newsAnalysisAuthorOfAgentId(run.assignedAuthorAgentId)
}

/**
 * 署名用的实际作者：run 有绑定且在作者池 → 该小弟；旧行字段缺席 → 申猴（旧逻辑兼容）。
 * 绑定为 null/未知时也返回 undefined（调用方不得把新 run 挂回申猴）。
 */
export function newsAnalysisSigningAuthor(
  run: RunWithAssignment
): Readonly<{ agentId: string; name: Readonly<{ 'zh-CN': string; 'en-US': string }>; roleTitle: Readonly<{ 'zh-CN': string; 'en-US': string }> }> | undefined {
  const assigned = newsAnalysisAuthorOfAssignedRun(run)
  if (assigned !== undefined) return assigned
  if (!Object.prototype.hasOwnProperty.call(run, 'assignedAuthorAgentId')) {
    return legacyMonkeyNewsSigningAuthor()
  }
  return undefined
}

export type NewsAnalysisAssignableRun = Readonly<{
  assignedAuthorAgentId?: string | null
  status?: string
  queuedAt?: string
}>

export type NewsAnalysisAssignment = Readonly<{
  author: NewsAnalysisAuthorDescriptor
  source: 'retry' | 'selected'
}>

/**
 * 分派纯选择（架构 §3.2 的确定性部分）：重试继承原作者；否则专职恒可派、兼职仅主职责空闲；
 * 按 (load=queued+running 升序, 专职优先, 固定名单顺序) 选第一名；全部忙仍选最小 load 者入队。
 * `mainDutyIdle` 未接/抛错按不空闲处理（fail-closed）。
 */
export function assignNewsAnalysisAuthor(input: Readonly<{
  runs: readonly NewsAnalysisAssignableRun[]
  mainDutyIdle?: (agentId: string) => boolean
  retryAuthorAgentId?: string | null
}>): NewsAnalysisAssignment | undefined {
  if (typeof input.retryAuthorAgentId === 'string') {
    const retryAuthor = newsAnalysisAuthorOfAgentId(input.retryAuthorAgentId)
    if (retryAuthor !== undefined) return { author: retryAuthor, source: 'retry' }
  }
  const loadOf = (agentId: string): number =>
    input.runs.filter((run) =>
      run.assignedAuthorAgentId === agentId && (run.status === 'queued' || run.status === 'running')).length
  const idleOf = (agentId: string): boolean => {
    if (input.mainDutyIdle === undefined) return false
    try {
      return input.mainDutyIdle(agentId) === true
    } catch {
      return false
    }
  }
  const candidates = newsAnalysisAuthors.filter((row) =>
    row.kind === 'dedicated' || idleOf(row.agentId))
  if (candidates.length === 0) return undefined
  const ordered = [...candidates].sort((left, right) => {
    const loadDiff = loadOf(left.agentId) - loadOf(right.agentId)
    if (loadDiff !== 0) return loadDiff
    const kindDiff = (left.kind === 'dedicated' ? 0 : 1) - (right.kind === 'dedicated' ? 0 : 1)
    if (kindDiff !== 0) return kindDiff
    return newsAnalysisAuthors.indexOf(left) - newsAnalysisAuthors.indexOf(right)
  })
  return { author: descriptorOfRow(ordered[0]!), source: 'selected' }
}
