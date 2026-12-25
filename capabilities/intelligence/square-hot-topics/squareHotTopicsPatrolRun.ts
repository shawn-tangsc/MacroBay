import type { SquareHotTopicTopicState } from './squareHotTopicsStore'
import {
  dailySummarySlotOf,
  deservesPostingOf,
  isRisingTopic,
  patrolNeeded,
  summarizeBoardChange,
  worthyTopics
} from './squareHotTopicsPatrol'
import type { SquareHotTopicsAskPort } from './squareHotTopicsProcessing'

type PatrolStore = Readonly<{
  listTopicStates: () => readonly SquareHotTopicTopicState[]
  previousTopicUrls: () => readonly string[]
  applyPatrolResult: (input: {
    slug: string
    interpretation?: string
    postWorthy?: boolean
    postReason?: string
    deepReadAt?: string
  }) => void
  writePatrolRound: (input: {
    at: string
    change: unknown
    agentCalled: boolean
    interpretation?: string
    postWorthySnapshot?: readonly Readonly<{
      slug: string
      topicTag: string
      reason?: string
      importance?: number
      marketImpact?: boolean
      rising?: boolean
    }>[]
    failureCode?: string
  }) => void
  writeDailySummary: (input: { slotKey: string; summary: string; at: string }) => void
  hasDailySummary: (slotKey: string) => boolean
}>

type LogPort = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void

type ParsedTopic = Readonly<{ tag: string; paragraphs: string[]; reason?: string }>

function localDateOf(now: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(now))
}

/** 巡榜题面：一轮只问一次，给出一句话的榜单变化 + 值得深读的话题清单。 */
export function buildPatrolMessages(
  change: ReturnType<typeof summarizeBoardChange>,
  worthy: readonly SquareHotTopicTopicState[]
): readonly Readonly<{ role: 'system' | 'user'; content: string }>[] {
  const needsSupplementOf = (state: SquareHotTopicTopicState): boolean =>
    (state.interpretation ?? '').trim() === '' && state.interpretedState !== 'done'
  const anySupplement = worthy.some(needsSupplementOf)
  const system = anySupplement
    ? [
        '你是热点巡榜判读。只根据给出的榜单事实，对「值得深读」的话题产出：',
        '已有的三段解读不再重写；对标注「需补解读」的话题补三段：「在争什么」（不超过 80 字）、「凭什么这么热」（不超过 100 字）、「什么情况凉了」（不超过 60 字）。',
        '每个话题以「## #话题名」单独开头（照抄给出的 topic 标签）；标注「需补解读」的话题先写三行「在争什么：」「凭什么这么热：」「什么情况凉了：」，',
        '所有话题都写一行「发帖理由：」用一句话说明（不超过 30 字）；如果这条不值得发帖，写「发帖理由：无」。',
        '只写这些，不要 JSON、不要解释、不要编造榜单里没有的数字。'
      ].join('')
    : [
        '你是热点巡榜判读。只根据给出的榜单事实，为每个「值得深读」的话题写一条发帖理由。',
        '每个话题以「## #话题名」单独开头（照抄给出的 topic 标签），下一行写「发帖理由：」用一句话说明（不超过 30 字）；如果这条不值得发帖，写「发帖理由：无」。',
        '已有三段解读不再重写，只写这些，不要 JSON、不要解释、不要编造榜单里没有的数字。'
      ].join('')
  const user = [
    `榜单变化：新进 ${change.newTopics.length} 条、掉榜 ${change.dropped.length} 条、浏览数跃升 ${change.surges.length} 条。`,
    `值得深读的话题（共 ${worthy.length} 条）：`,
    ...worthy.map((state) => [
      `## ${state.topicTag}`,
      `排名 ${state.rank}，浏览数 ${state.discussingCount ?? '未给'}，重要性 ${state.importance ?? '未判'}，` +
        `市场影响 ${state.classificationJson?.includes('"marketImpact":true') ? '是' : '否'}，` +
        `较上一轮 ${isRisingTopic(state) ? '在上升' : '未上升'}。` +
        (needsSupplementOf(state) ? '本题需补解读（三段）并发帖理由。' : '本题已有解读，只需写发帖理由。')
    ].join('\n'))
  ].join('\n')
  return [{ role: 'system', content: system }, { role: 'user', content: user }]
}

/** 剥掉模型可能加的粗体/引号，只做形状处理，不判内容。 */
function cleanLine(text: string): string {
  return text.replace(/^[\s*#>`"']+|[\s*`"']+$/g, '').trim()
}

/** 一轮巡榜的整段返回按「## 话题」切块；缺段只是缺段（形状），不判失败。 */
export function parsePatrolOutput(raw: string): readonly ParsedTopic[] {
  const parsed: ParsedTopic[] = []
  for (const block of raw.split(/^## /m).slice(1)) {
    const [head, ...rest] = block.split('\n')
    // 话题标签本身以 `#` 开头，只去空白，不能把 `#` 当 markdown 前缀剥掉。
    const tag = (head ?? '').trim().replace(/[\s*`"']+$/, '')
    const paragraphs: string[] = []
    let reason: string | undefined
    for (const line of rest) {
      const trimmed = line.trim()
      if (trimmed.startsWith('在争什么')) paragraphs[0] = cleanLine(trimmed.replace(/^在争什么[：:]\s*/, ''))
      else if (trimmed.startsWith('凭什么这么热')) paragraphs[1] = cleanLine(trimmed.replace(/^凭什么这么热[：:]\s*/, ''))
      else if (trimmed.startsWith('什么情况凉了')) paragraphs[2] = cleanLine(trimmed.replace(/^什么情况凉了[：:]\s*/, ''))
      else if (trimmed.startsWith('发帖理由')) reason = cleanLine(trimmed.replace(/^发帖理由[：:]\s*/, ''))
    }
    if (tag !== '') parsed.push({ tag, paragraphs: paragraphs.filter((text) => text !== undefined && text !== ''), ...(reason === undefined ? {} : { reason }) })
  }
  return parsed
}

/** 这一轮当时的「值得发帖」清单与判定依据（按轮次存，不拿今天的话题状态冒充历史）。 */
function postWorthySnapshotOf(
  states: readonly SquareHotTopicTopicState[],
  reasonOf: (state: SquareHotTopicTopicState) => string | undefined
): readonly Readonly<{
  slug: string
  topicTag: string
  reason?: string
  importance?: number
  marketImpact?: boolean
  rising?: boolean
}>[] {
  return states.filter((state) => deservesPostingOf(state)).map((state) => {
    const reason = reasonOf(state)
    let marketImpact = false
    try {
      marketImpact = (JSON.parse(state.classificationJson ?? '{}') as { marketImpact?: unknown }).marketImpact === true
    } catch {
      marketImpact = false
    }
    return {
      slug: state.slug,
      topicTag: state.topicTag,
      ...(reason === undefined ? {} : { reason }),
      ...(state.importance === undefined ? {} : { importance: state.importance }),
      marketImpact,
      rising: isRisingTopic(state)
    }
  })
}

export type SquareHotTopicsPatrolResult = Readonly<{
  change: ReturnType<typeof summarizeBoardChange>
  worthy: number
  called: boolean
}>

/**
 * 每 30 分钟一轮：先算榜单变化摘要；无变化且无值得深读话题 → 只落摘要、零模型调用。
 * 有变化/有值得深读 → **一轮只调一次申猴**（不是每话题一次），把三段解读与发帖标记写回。
 */
export async function runSquareHotTopicsPatrol(input: {
  store: PatrolStore
  askAgent: SquareHotTopicsAskPort
  now: () => string
  log?: LogPort
  /**
   * 这一轮本地分类模型不可用（处理层收的失败码）。这时榜单的重要性字段全缺席，
   * 判不出值得深读的话题——不能把「没判」写成「没变化」，落 failure_code 让读者看得见。
   */
  localModelFailure?: 'model-off' | 'model-unavailable'
}): Promise<SquareHotTopicsPatrolResult> {
  const at = input.now()
  const states = input.store.listTopicStates()
  const change = summarizeBoardChange(states, input.store.previousTopicUrls())
  const worthy = worthyTopics(states)
  if (!patrolNeeded(change, worthy)) {
    const degraded = input.localModelFailure
    input.store.writePatrolRound({
      at,
      change,
      agentCalled: false,
      postWorthySnapshot: postWorthySnapshotOf(states, (state) => state.postReason),
      ...(degraded === undefined ? {} : { failureCode: degraded })
    })
    input.log?.(degraded === undefined ? 'info' : 'warn', 'Square hot topics patrol', {
      marker: 'mi.square-hot-topics.patrol',
      state: degraded === undefined ? 'no-change' : 'degraded',
      changed: false,
      worthy: worthy.length,
      called: false,
      ...(degraded === undefined ? {} : { code: degraded })
    })
    return { change, worthy: worthy.length, called: false }
  }

  const result = await input.askAgent(buildPatrolMessages(change, worthy))
  const parsed = result.ok ? parsePatrolOutput(result.text) : []
  if (result.ok) {
    for (const state of worthy) {
      const topic = parsed.find((entry) => entry.tag === state.topicTag)
      const paragraphs = topic?.paragraphs ?? []
      const interpretation = paragraphs.length === 0
        ? undefined
        : [`${state.topicTag} · ${state.topicUrl}`, '', ...paragraphs].join('\n')
      input.store.applyPatrolResult({
        slug: state.slug,
        ...(interpretation === undefined ? {} : { interpretation }),
        postWorthy: deservesPostingOf(state),
        ...(topic?.reason === undefined ? {} : { postReason: topic.reason }),
        deepReadAt: at
      })
    }
  }
  const reasonByTag = new Map(parsed.map((entry) => [entry.tag, entry.reason]))
  input.store.writePatrolRound({
    at,
    change,
    agentCalled: true,
    ...(result.ok ? { interpretation: result.text } : {}),
    postWorthySnapshot: postWorthySnapshotOf(states, (state) => {
      const fromThisRound = reasonByTag.get(state.topicTag)
      return fromThisRound === undefined ? state.postReason : fromThisRound
    }),
    ...(result.ok ? {} : { failureCode: result.code })
  })
  input.log?.(result.ok ? 'info' : 'warn', 'Square hot topics patrol', {
    marker: 'mi.square-hot-topics.patrol',
    state: result.ok ? 'judged' : 'failed',
    changed: change.changed,
    worthy: worthy.length,
    called: true,
    ...(result.ok ? {} : { code: result.code })
  })
  return { change, worthy: worthy.length, called: true }
}

/**
 * 每日三次综述（8/12/18，读者时区）：每个时段一次、落库可读、不推送。
 * 30 分钟作业每轮都调它，靠「本地日期+时段」的库键去重。
 */
export async function runSquareHotTopicsDailySummary(input: {
  store: PatrolStore
  askAgent: SquareHotTopicsAskPort
  now: () => string
  timeZone: string
  log?: LogPort
}): Promise<Readonly<{ called: boolean; slot?: string }>> {
  const at = input.now()
  const slot = dailySummarySlotOf(at, input.timeZone)
  if (slot === undefined) return { called: false }
  const slotKey = `${localDateOf(at, input.timeZone)}T${slot}`
  if (input.store.hasDailySummary(slotKey)) return { called: false, slot }

  const states = input.store.listTopicStates()
  const postWorthy = states.filter((state) => deservesPostingOf(state))
  const messages = [
    {
      role: 'system' as const,
      content: '你是热点综述判读。用一段不超过 200 字的中文写这份综述：热点整体在往哪个方向走、哪几条值得发帖（点名话题）、哪些已经凉了。只写这一段，不要 JSON。'
    },
    {
      role: 'user' as const,
      content: [
        `当前榜单 ${states.length} 条；值得发帖 ${postWorthy.length} 条${postWorthy.length === 0 ? '' : `：${postWorthy.map((state) => state.topicTag).join('、')}`}。`,
        ...states.map((state) => `${state.topicTag}（排名 ${state.rank}，浏览 ${state.discussingCount ?? '未给'}，重要性 ${state.importance ?? '未判'}）`)
      ].join('\n')
    }
  ]
  const result = await input.askAgent(messages)
  if (!result.ok) {
    input.log?.('warn', 'Square hot topics daily summary', {
      marker: 'mi.square-hot-topics.daily-summary', state: 'failed', slot, code: result.code
    })
    return { called: true, slot }
  }
  input.store.writeDailySummary({ slotKey, summary: result.text, at })
  input.log?.('info', 'Square hot topics daily summary', {
    marker: 'mi.square-hot-topics.daily-summary', state: 'done', slot, postWorthy: postWorthy.length
  })
  return { called: true, slot }
}
