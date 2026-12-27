/**
 * 巳蛇 · 新闻编辑部 — 视图模型（S1 真实数据接入）。
 *
 * 只做「一条判据只写一处」的派生：固定 8 棒（§9.47.3，标题并入正文棒）、短 id、群名隐藏、运行态投影。
 * 读口与数据来源在 `ui/read/newsroomReadClient.ts`；本文件不读 IPC。
 */
import type { PostBoardListCounts, PostBoardListRow } from '../../contracts/postBoardList'
import type { PostRunSource } from '../../contracts/postRunSource'
import { writerDisplayName } from '../../agents/writerNames'
import type { CandidateBoardCounts, CandidateBoardRow, CandidateDetail } from '../../contracts/candidate'

export const NEWSROOM_KEY_BASE = 'pages.weMedia.newsroom'

export type NewsroomResolveText = (
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string

export function newsroomKey(path: string): string {
  return `${NEWSROOM_KEY_BASE}.${path}`
}

export type NewsroomStepWho = 'snake' | 'cang' | 'mo'
export type NewsroomFlow = 'three-step' | 'legacy-8' | 'legacy-9' | 'legacy-11'

export type NewsroomStep = Readonly<{
  key: string
  who: NewsroomStepWho
  /** 8 棒圆点/交接卡用的角色类名：si / cang / mo。 */
  whoClass: 'si' | 'cang' | 'mo'
}>

/** 固定 8 棒（§9.47.3）：顺序、负责人、类名固定，步骤名与动作句走文案键。 */
export const NEWSROOM_STEPS: readonly NewsroomStep[] = Object.freeze([
  Object.freeze({ key: 'initial', who: 'snake' as const, whoClass: 'si' as const }),
  Object.freeze({ key: 'material', who: 'cang' as const, whoClass: 'cang' as const }),
  Object.freeze({ key: 'candidates', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'pickView', who: 'snake' as const, whoClass: 'si' as const }),
  Object.freeze({ key: 'kickoff', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'outline', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'body', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'finalReview', who: 'snake' as const, whoClass: 'si' as const })
])

/** §9.60 三棒：初判 → 正文 → 终审（沿用旧 8 棒里的这三个步名/负责人）。 */
export const NEWSROOM_THREE_STEPS: readonly NewsroomStep[] = Object.freeze([
  Object.freeze({ key: 'initial', who: 'snake' as const, whoClass: 'si' as const }),
  Object.freeze({ key: 'body', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'finalReview', who: 'snake' as const, whoClass: 'si' as const })
])

/** 旧 9 棒只读兼容：8 棒表在正文与终审之间加「标题（墨鳞）」。 */
export const NEWSROOM_STEPS_9: readonly NewsroomStep[] = Object.freeze([
  ...NEWSROOM_STEPS.slice(0, 7),
  Object.freeze({ key: 'title', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'finalReview', who: 'snake' as const, whoClass: 'si' as const })
])

/** 旧 11 棒只读兼容：初判/素材单/三候选/选观点/开工卡/逻辑大纲/正文/标题/审卡与大纲/审正文/审标题。 */
export const NEWSROOM_STEPS_11: readonly NewsroomStep[] = Object.freeze([
  ...NEWSROOM_STEPS.slice(0, 7),
  Object.freeze({ key: 'title', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'reviewCard', who: 'snake' as const, whoClass: 'si' as const }),
  Object.freeze({ key: 'reviewBody', who: 'snake' as const, whoClass: 'si' as const }),
  Object.freeze({ key: 'reviewTitle', who: 'snake' as const, whoClass: 'si' as const })
])

export const NEWSROOM_STEPS_BY_FLOW: Readonly<Record<NewsroomFlow, readonly NewsroomStep[]>> = Object.freeze({
  'three-step': NEWSROOM_THREE_STEPS,
  'legacy-8': NEWSROOM_STEPS,
  'legacy-9': NEWSROOM_STEPS_9,
  'legacy-11': NEWSROOM_STEPS_11
})

/** schema → 流程表唯一映射：5 三棒 3；4 旧 8；3 旧 9；≤2/缺 旧 11。不按步名猜新旧。 */
export function newsroomFlowOfSchema(schema: number | undefined): NewsroomFlow {
  if (typeof schema === 'number' && schema >= 5) return 'three-step'
  if (schema === 4) return 'legacy-8'
  if (schema === 3) return 'legacy-9'
  return 'legacy-11'
}

export function stepsOfFlow(flow: NewsroomFlow = 'legacy-8'): readonly NewsroomStep[] {
  return NEWSROOM_STEPS_BY_FLOW[flow] ?? NEWSROOM_STEPS
}

export function stepCountOf(flow: NewsroomFlow = 'legacy-8'): number {
  return stepsOfFlow(flow).length
}

export function stepOf(index: number, flow: NewsroomFlow = 'legacy-8'): NewsroomStep {
  const steps = stepsOfFlow(flow)
  return steps[((index % steps.length) + steps.length) % steps.length] as NewsroomStep
}

export function stepNameOf(step: NewsroomStep, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(`steps.${step.key}.name`))
}

export function stepActionOf(step: NewsroomStep, resolveText: NewsroomResolveText, flow: NewsroomFlow = 'legacy-8'): string {
  return resolveText(newsroomKey(flow === 'three-step' ? `steps3.${step.key}.action` : `steps.${step.key}.action`))
}

export function whoTextOf(who: NewsroomStepWho | 'bai' | 'qing' | 'jin' | 'yin', resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(`role.${who}`))
}

export function stepNoText(index: number, resolveText: NewsroomResolveText, flow: NewsroomFlow = 'legacy-8'): string {
  return resolveText(newsroomKey('stepNo'), { n: index + 1, total: stepCountOf(flow) })
}

/** 列表行（读口形状，界面只读不改）：在编只 drafting；成稿与已发混排 ready / published。 */
export type NewsroomBoardRow = PostBoardListRow

export type NewsroomSelection =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'writing'; id: string }>
  | Readonly<{ kind: 'published'; id: string }>
  | Readonly<{ kind: 'candidate'; pool: NewsroomPoolKind; index: number; id: string }>

export type NewsroomPoolKind = 'material' | 'view'

export type NewsroomCurrentStep = Readonly<{ index: number; name: string }>

export type NewsroomRunningOrder = Readonly<{
  workKey: string
  occurredAt: string
  title?: string
  currentStep?: NewsroomCurrentStep
  /** postgen 记录的 payload.schema（5 三棒/4 旧 8/3 旧 9/≤2 或缺旧 11）；读口原样带出。 */
  schema?: number
  payloadUnavailable?: true
}>

export type NewsroomRuntimeRead =
  | Readonly<{ state: 'available'; orders: readonly NewsroomRunningOrder[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

/** 最近工作记录行（真实 `agentHall.list` 投影；title 已按 hall copy 解析或回落 summary，不印键名）。 */
export type NewsroomWorkLogEntry = Readonly<{
  seq: number
  workKey: string
  occurredAt: string
  actorKey: string
  /** post-generation 记录：running 为当前棒负责人，终态为最后实际经手人（显示名）；无则回落 actorKey。 */
  executor?: string
  /** running 但 currentStep 缺失/非法：明确标记走「未记录角色」，不回落最后一棒/actorKey。 */
  executorUnknown?: true
  status: string
  title?: string
}>

export type NewsroomWorkLogRead =
  | Readonly<{ state: 'available'; items: readonly NewsroomWorkLogEntry[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type NewsroomWorkLogState =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'error' }>
  | Readonly<{ state: 'ready'; rows: readonly NewsroomWorkLogEntry[]; refreshStale?: true }>

/** 单帖详情的视图（服务侧已映射写手名/算好字数/给 ISO 时刻）。 */
export type NewsroomPostDetail = Readonly<{
  id: string
  /** 主内容候选 id（候选起单才有）；无关联/旧单不显示评分依据。 */
  primaryCandidateId?: string
  boardState: 'drafting' | 'ready' | 'published'
  title: string
  bodyText: string
  bodyChars: number
  groupName?: string
  writerName?: string
  updatedAt: string
  currentVersion: number
}>

export type PostDetailView =
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'board-unavailable' }>
  | Readonly<{ state: 'error' }>
  | Readonly<{ state: 'post'; post: NewsroomPostDetail; refreshStale?: true }>

/**
 * 帖子读口快照 → 详情视图（页面与殿 `postgen` 宿主共用一份）：
 * 只接受 drafting/published；写手按角色表映射；字数用服务侧给的值；拿不到返回 undefined。
 */
export function postDetailFromSource(source: PostRunSource, fallbackUpdatedAt = ''): NewsroomPostDetail | undefined {
  const post = source.post
  const boardState = post.boardState
  if (boardState !== 'drafting' && boardState !== 'ready' && boardState !== 'published') return undefined
  const bodyText = post.version.bodyText
  const writerName = writerDisplayName(post.version.writer)
  return {
    id: post.postId,
    ...(post.primaryCandidateId === undefined ? {} : { primaryCandidateId: post.primaryCandidateId }),
    boardState,
    title: post.version.title,
    bodyText,
    bodyChars: post.bodyChars,
    ...(post.groupName === undefined ? {} : { groupName: post.groupName }),
    ...(writerName === undefined ? {} : { writerName }),
    updatedAt: typeof post.updatedAt === 'number' ? new Date(post.updatedAt).toISOString() : fallbackUpdatedAt,
    currentVersion: post.currentVersion
  }
}

export type NewsroomListState =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'error' }>
  | Readonly<{ state: 'ready'; rows: readonly NewsroomBoardRow[]; refreshStale?: true }>

export type NewsroomBoardState =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'error' }>
  | Readonly<{ state: 'ready'; rows: readonly NewsroomBoardRow[]; counts: PostBoardListCounts; refreshStale?: true }>

export type NewsroomRuntimeView =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'idle' }>
  | Readonly<{ state: 'running'; count: number; latest: NewsroomRunningOrder }>
  | Readonly<{ state: 'unavailable' }>

export type CandidatePoolState =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'error' }>
  | Readonly<{ state: 'real'; items: readonly CandidateBoardRow[]; counts: CandidateBoardCounts; refreshStale?: true }>

export type CandidateDetailState =
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'error' }>
  | Readonly<{ state: 'real'; candidate: CandidateDetail; refreshStale?: true }>

/**
 * 只隐藏申猴自己的群（按群名前缀：发稿·申猴重点舆情 / 写帖·申猴重点舆情），
 * 不因话题里出现「申猴」二字隐藏巳蛇生成群（数据保留原值）。
 */
const HIDDEN_GROUP_NAME_PREFIXES = ['发稿·申猴重点舆情', '写帖·申猴重点舆情'] as const

export function showGroupName(groupName: string | null | undefined): boolean {
  if (groupName === null || groupName === undefined) return false
  const name = groupName.trim()
  if (name === '') return false
  return !HIDDEN_GROUP_NAME_PREFIXES.some((prefix) => name.startsWith(prefix))
}

/** 短 id：超过 28 字符取前 14 + … + 后 8。 */
export function shortId(id: string): string {
  if (id === '') return '—'
  if (id.length <= 28) return id
  return `${id.slice(0, 14)}…${id.slice(-8)}`
}

/** 默认选中：成稿与已发里最新一篇（rows 已按更新时间倒序）；都没有就不自动选中。 */
export function defaultSelectionOf(rows: readonly NewsroomBoardRow[]): NewsroomSelection {
  const latest = rows.find((row) => row.boardState === 'published' || row.boardState === 'ready')
  return latest === undefined ? { kind: 'none' } : { kind: 'published', id: latest.postId }
}

/** 交接卡顶部步号：`【初判】1/11`。 */
export function handoffStepText(
  stepIndex: number,
  resolveText: NewsroomResolveText,
  flow: NewsroomFlow = 'legacy-8',
  currentName?: string
): string {
  const fallback = stepNameOf(stepOf(stepIndex, flow), resolveText)
  return resolveText(newsroomKey('handoff.step'), {
    step: currentName !== undefined && currentName.trim() !== '' ? currentName.trim() : fallback,
    n: stepNoText(stepIndex, resolveText, flow)
  })
}

/** 交接卡底部：下一棒（含负责人）或收口。 */
export function handoffArrowText(stepIndex: number, resolveText: NewsroomResolveText, flow: NewsroomFlow = 'legacy-8'): string {
  const nextIndex = stepIndex + 1
  if (nextIndex >= stepCountOf(flow)) return resolveText(newsroomKey('handoff.done'))
  const next = stepOf(nextIndex, flow)
  return resolveText(newsroomKey('handoff.next'), {
    who: whoTextOf(next.who, resolveText),
    step: stepNameOf(next, resolveText)
  })
}

export type NewsroomSnakeStatusParts = Readonly<{
  prefix: string
  bold: string
  suffix: string
}>

/** 巳蛇状态行：按当前棒负责人给「正在审拍 / 盯单」两套句式（只在真实当前棒有值时用）。 */
export function snakeStatusParts(
  stepIndex: number,
  resolveText: NewsroomResolveText,
  flow: NewsroomFlow = 'legacy-8',
  currentName?: string
): NewsroomSnakeStatusParts {
  const step = stepOf(stepIndex, flow)
  const name = currentName !== undefined && currentName.trim() !== '' ? currentName.trim() : stepNameOf(step, resolveText)
  const n = stepNoText(stepIndex, resolveText, flow)
  const action = stepActionOf(step, resolveText, flow)
  if (step.who === 'snake') {
    return {
      prefix: resolveText(newsroomKey('editor.snakePrefix')),
      bold: resolveText(newsroomKey('flow.sid'), { step: name }),
      suffix: resolveText(newsroomKey('editor.snakeSuffix'), { n, action })
    }
  }
  return {
    prefix: resolveText(newsroomKey('editor.watchPrefix')),
    bold: resolveText(newsroomKey('editor.watchBold'), {
      who: whoTextOf(step.who, resolveText), step: name
    }),
    suffix: resolveText(newsroomKey('editor.watchSuffix'), { n, action })
  }
}

/** 小道童调度行：随真实当前棒切换（只在有当前棒时用）。 */
export function dispatchLineText(
  stepIndex: number,
  resolveText: NewsroomResolveText,
  flow: NewsroomFlow = 'legacy-8',
  currentName?: string
): string {
  if (flow === 'three-step') {
    const total = stepCountOf(flow)
    if (stepIndex + 1 >= total) return resolveText(newsroomKey('dispatch.wrapUp'))
    const step = stepOf(stepIndex, flow)
    const next = stepOf(stepIndex + 1, flow)
    if (step.who === 'snake') {
      return resolveText(newsroomKey('dispatch.snakeCall'), {
        who: whoTextOf(next.who, resolveText),
        step: stepNameOf(next, resolveText)
      })
    }
    return resolveText(newsroomKey('dispatch.handoff'), {
      who: whoTextOf(step.who, resolveText),
      step: currentName !== undefined && currentName.trim() !== '' ? currentName.trim() : stepNameOf(step, resolveText),
      next: stepNameOf(next, resolveText)
    })
  }
  if (stepIndex === 0) return resolveText(newsroomKey('dispatch.groupOpening'))
  if (stepIndex === 1) return resolveText(newsroomKey('dispatch.materialRunning'))
  const nextIndex = stepIndex + 1
  if (nextIndex >= stepCountOf(flow)) return resolveText(newsroomKey('dispatch.wrapUp'))
  const step = stepOf(stepIndex, flow)
  const next = stepOf(nextIndex, flow)
  if (step.who === 'snake') {
    return resolveText(newsroomKey('dispatch.snakeCall'), {
      who: whoTextOf(next.who, resolveText),
      step: stepNameOf(next, resolveText)
    })
  }
  return resolveText(newsroomKey('dispatch.handoff'), {
    who: whoTextOf(step.who, resolveText),
    step: currentName !== undefined && currentName.trim() !== '' ? currentName.trim() : stepNameOf(step, resolveText),
    next: stepNameOf(next, resolveText)
  })
}
