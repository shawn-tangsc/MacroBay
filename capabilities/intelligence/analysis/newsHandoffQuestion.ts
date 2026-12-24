import { NEWS_SENTIMENT_EVENT_KINDS, type NewsSentimentEventKind } from '../schema/newsSentiment'
import { NEWS_ANALYSIS_BODY_BUDGET, sampleNewsBody } from './newsBodySampling'

/**
 * 突发交接判定题面（A7 / S2，2026-12-24）：只对候选新闻跑，一条最多 +1 次调用。
 *
 * 申猴只答 5 项：① `type`（5 类闭集）② `subject` / `fact` ③ `confirmation`（3 选 1）+ 依据来源
 * ④ 池内 `affectedInstruments` ⑤ `gaps`。代码补 `confirmedAt` / `firstSeenAt` / `dataCutoff` /
 * `eventKey`、剔池外、校验闭集、按门槛出门槛结论；**本文件只拼题面、只解析形状**。
 *
 * 两条红线：
 * - 不按措辞拦截：`fact` / `subject` 写什么就收什么，只在 `|` 后收一句依据；缺项就是缺项，
 *   不拿假值顶上。`type` / `confirmation` / 标的必须落闭集，越界 = 这一项没答。
 * - 池内标的清单由调用方传入（`MONKEY_HANDOFF_INSTRUMENT_POOL` 的唯一来源在契约），
 *   这里不抄第二份；模型写出的池外代码由代码剔出来、写进 `gaps`。
 */
export const NEWS_HANDOFF_TYPES = Object.freeze([
  'personnel',
  'corporate-action',
  'policy',
  'geopolitical',
  'other'
] as const)
export type NewsHandoffType = (typeof NEWS_HANDOFF_TYPES)[number]

export const NEWS_HANDOFF_CONFIRMATIONS = Object.freeze(['official', 'multi-source', 'rumor'] as const)
export type NewsHandoffConfirmation = (typeof NEWS_HANDOFF_CONFIRMATIONS)[number]

/**
 * 候选筛（A6 / S4）：只有这些 13 类事件可能成为给辰龙的突发交接候选。
 * 缺 `eventKind` 或不在集合里 = 不进候选（不猜）；日程宏观 `macro-release`、常规新闻
 * （`exploit` / `halt` / `listing` / `delisting` / `market-move` / `etf-flow` / `capital-flow`）
 * 不收——它们走既有去向，不变成辰龙事件。
 */
const NEWS_HANDOFF_CANDIDATE_KINDS: ReadonlySet<NewsSentimentEventKind> = new Set<NewsSentimentEventKind>([
  'corporate',
  'policy',
  'enforcement',
  'etf-approval',
  'other'
])

export function isNewsHandoffCandidate(eventKind: string | undefined): boolean {
  if (eventKind === undefined) return false
  const kind = eventKind.trim().toLowerCase()
  if (kind.length === 0) return false
  return (NEWS_SENTIMENT_EVENT_KINDS as readonly string[]).includes(kind)
    && NEWS_HANDOFF_CANDIDATE_KINDS.has(kind as NewsSentimentEventKind)
}

export type NewsHandoffPeerSource = Readonly<{
  sourceId: string
  title: string
  publishedAt?: string
  url?: string
}>

/** 丑牛 event-watch 的宏观发布候选（跨源同题，2026-12-24 晚定）：只含 eligible 场次，优先有精确时刻的。 */
export type NewsHandoffReleaseCandidate = Readonly<{
  releaseKey: string
  title: string
  scheduledAt?: string
  scheduledDate?: string
  isFomc?: boolean
}>

/** 题面：纯文本、按行给键，不要 JSON；模型不写时刻、不写 `eventKey`、不写交易结论。 */
export function newsHandoffQuestion(input: Readonly<{
  title: string
  itemId?: string
  publishedAt?: string
  articleText?: string
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
  /** 同一事件簇里的其他来源（判 `multi-source` 是否互相独立用；转载同一篇不算）。 */
  peerSources?: readonly NewsHandoffPeerSource[]
  /** 池内标的闭集（唯一来源由调用方从契约常量传入；这里不另存一份）。 */
  pool: readonly string[]
  /** 丑牛宏观发布候选（新闻时刻附近的 eligible 场次）；没有或拿不到就传空数组，题面要求留空。 */
  releaseCandidates?: readonly NewsHandoffReleaseCandidate[]
}>): string {
  const peers = input.peerSources ?? []
  const releaseCandidates = input.releaseCandidates ?? []
  return [
    '只判这一条新闻的「突发交接」信息。按下面 7 行回答，每行一个键；不要 JSON、不要标题、不要解释段落。',
    'type=personnel|corporate-action|policy|geopolitical|other | 一句依据（只能选一个）',
    'subject=事件主体（公司 / 人物 / 机构）',
    'fact=一句话事实：谁、做了什么、金额、时间；数字要能在原文找到，原文没有的数字不要写',
    'confirmation=official|multi-source|rumor | 依据（哪条来源；或为什么这些来源互相独立）',
    `instruments=池内标的代码，逗号分隔，只能从这个闭集里选：${input.pool.join(', ')}；没有就留空`,
    'gaps=缺什么（原文拿不到、单一来源、池外标的…）；没有就写「无」',
    'relatedReleaseKey=相关宏观发布（只能从下面的候选里选一个 releaseKey；没有合适的或不确定就留空，不要自造键）',
    '',
    '【type 的五个值】personnel＝CEO/高管离任、复职、任命；corporate-action＝公司融资/并购/裁员/财报等其余公司动作；policy＝政策表态/立法/监管规则；geopolitical＝地缘/选举/制裁/灾害；other＝以上都不是。',
    '【confirmation 的三个值】official＝官方原文或官方账号发布（公司公告、监管发布、交易所公告、政府网站、官方 X 账号）；multi-source＝两个及以上互相独立的来源各自报道同一事实（转载同一篇不算）；rumor＝单一来源、匿名信源、爆料、转述未证实。',
    '不确定时取保守档：confirmation 写 rumor、type 写 other、不选标的；不要猜确认状态，不要写「已确认」。',
    '只回答事实与标签：不要写方向、点位、仓位、止损或交易建议；不要写确认时刻、事件键或任何你自己的编号。',
    `标题：${input.title}`,
    ...(input.itemId === undefined || input.itemId.trim().length === 0 ? [] : [`条目 id（itemId）：${input.itemId.trim()}`]),
    ...(input.publishedAt === undefined ? [] : [`发布时间（UTC）：${input.publishedAt}`]),
    ...(input.factSummary === undefined ? [] : [
      `已知事实：${input.factSummary.facts}`,
      ...(input.factSummary.quotes.length === 0 ? [] : [`原文引句：${input.factSummary.quotes.join(' / ')}`])
    ]),
    ...(input.articleText === undefined || input.articleText.trim().length === 0
      ? []
      : [`新闻正文：\n${sampleNewsBody(input.articleText, NEWS_ANALYSIS_BODY_BUDGET)}`]),
    ...(peers.length === 0
      ? []
      : [
          '同一事件的其他来源（只用来判 confirmation 是否 multi-source；只有一条或全是转载同一篇时只能算 rumor）：',
          ...peers.map(peer => `- ${peer.sourceId}：${peer.title}${peer.publishedAt === undefined ? '' : `（${peer.publishedAt}）`}${peer.url === undefined ? '' : ` ${peer.url}`}`)
        ]),
    ...(releaseCandidates.length === 0
      ? ['可关联的宏观发布：无（relatedReleaseKey 必须留空）']
      : [
          '可关联的宏观发布（只能从下列 releaseKey 里选一个；没有合适的就留空，不要自造键；只按时间附近性选，不按标题猜）：',
          ...releaseCandidates.map(candidate =>
            `- ${candidate.releaseKey}：${candidate.title}${candidate.scheduledAt === undefined
              ? (candidate.scheduledDate === undefined ? '' : `（${candidate.scheduledDate}，仅日期）`)
              : `（${candidate.scheduledAt} UTC）`}${candidate.isFomc === true ? '（FOMC）' : ''}`)
        ])
  ].join('\n')
}

export type NewsHandoffAnswer = Readonly<{
  type: NewsHandoffType
  subject?: string
  fact?: string
  confirmation: NewsHandoffConfirmation
  confirmationBasis?: string
  /** 池内标的（已按池白名单过滤）。 */
  affectedSymbols: readonly string[]
  /** 模型写了但不在池内的代码——由代码剔出来（不进 `affectedSymbols`，写进 `gaps`）。 */
  outOfPoolSymbols: readonly string[]
  gaps: readonly string[]
  /** 经候选集合校验的丑牛 releaseKey；不在候选集合/没答/答非候选 → 缺席。 */
  relatedReleaseKey?: string
}>

function textOfLines(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const rawLine of text.replace(/<\|[^>]*\|>/g, '').replace(/```[a-zA-Z]*/gu, '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0) continue
    const match = line.match(/^([A-Za-z][A-Za-z_-]*)\s*[=:：]\s*(.+)$/)
    if (match === null) continue
    const key = match[1]!.toLowerCase().replace(/_/g, '')
    if (!out.has(key)) out.set(key, match[2]!.trim())
  }
  return out
}

function headOf(value: string): string {
  return value.split(/[|｜]/)[0]!.trim()
}

function tailOf(value: string): string | undefined {
  const parts = value.split(/[|｜]/).slice(1)
  const joined = parts.join('|').trim()
  return joined.length === 0 ? undefined : joined
}

function stripQuotes(value: string): string {
  return value.replace(/^["“”'‘’]+|["“”'‘’]+$/gu, '').trim()
}

function splitSymbols(value: string, pool: readonly string[]): Readonly<{
  inPool: readonly string[]
  outOfPool: readonly string[]
}> {
  const allowed = new Set(pool.map(symbol => symbol.trim().toUpperCase()).filter(symbol => symbol.length > 0))
  const inPool: string[] = []
  const outOfPool: string[] = []
  for (const raw of headOf(value).split(/[,，、;；\s]+/)) {
    const token = raw.replace(/[.。]+$/u, '').trim()
    if (token.length === 0 || /^(无|none|null|n\/a)$/i.test(token)) continue
    const symbol = token.toUpperCase()
    if (allowed.has(symbol)) {
      if (!inPool.includes(symbol)) inPool.push(symbol)
    } else if (!/^[A-Z0-9.\-]{1,12}$/.test(symbol)) {
      // 不是代码形态的词（例如「没有」「无相关标的」）不是池外标的，不收。
      continue
    } else if (!outOfPool.includes(symbol)) {
      outOfPool.push(symbol)
    }
  }
  return { inPool, outOfPool }
}

function splitGaps(value: string): readonly string[] {
  return value
    .split(/[;；\n]/)
    .map(item => stripQuotes(item))
    .filter(item => item.length > 0 && !/^(无|none|null|n\/a)$/i.test(item))
}

/**
 * 解析交接判定回答。**形状不合格就返回 `undefined`**（`type` / `confirmation` 缺或越界、
 * 或一行键都没解析出来）——那是「这次没拿到交接判定」，调用方不写 `not-handoff`、不替它猜。
 * 其它字段缺项只缺那项，不判整条失败。
 */
export function parseNewsHandoffAnswer(
  text: string,
  pool: readonly string[],
  allowedReleaseKeys?: readonly string[]
): NewsHandoffAnswer | undefined {
  const lines = textOfLines(text)
  const typeRaw = headOf(lines.get('type') ?? '').toLowerCase()
  const confirmationRaw = headOf(lines.get('confirmation') ?? '').toLowerCase()
  if (!(NEWS_HANDOFF_TYPES as readonly string[]).includes(typeRaw)) return undefined
  if (!(NEWS_HANDOFF_CONFIRMATIONS as readonly string[]).includes(confirmationRaw)) return undefined
  const subjectRaw = lines.get('subject')
  const factRaw = lines.get('fact')
  const subject = subjectRaw === undefined ? undefined : stripQuotes(headOf(subjectRaw))
  const fact = factRaw === undefined ? undefined : stripQuotes(factRaw)
  const confirmationBasis = lines.get('confirmation') === undefined ? undefined : tailOf(lines.get('confirmation')!)
  const rawInstruments = lines.get('instruments') ?? lines.get('symbols') ?? lines.get('affectedinstruments') ?? lines.get('affected') ?? ''
  const { inPool, outOfPool } = splitSymbols(rawInstruments, pool)
  const rawGaps = lines.get('gaps') ?? ''
  const rawRelated = lines.get('relatedreleasekey')
  // releaseKey 形如 `us-cpi|2026-12`，里面本身带 `|`：整行取，不能按 `|` 切（那是给「依据」用的）。
  const relatedHead = rawRelated === undefined ? undefined : stripQuotes(rawRelated.trim())
  const relatedReleaseKey = relatedHead !== undefined
    && relatedHead.length > 0
    && !/^(无|none|null|n\/a|留空)$/i.test(relatedHead)
    && (allowedReleaseKeys ?? []).includes(relatedHead)
    ? relatedHead
    : undefined
  const gaps = [
    ...splitGaps(rawGaps),
    ...outOfPool.map(symbol => `池外标的：${symbol}`)
  ]
  return {
    type: typeRaw as NewsHandoffType,
    ...(subject === undefined || subject.length === 0 ? {} : { subject }),
    ...(fact === undefined || fact.length === 0 ? {} : { fact }),
    confirmation: confirmationRaw as NewsHandoffConfirmation,
    ...(confirmationBasis === undefined ? {} : { confirmationBasis }),
    affectedSymbols: inPool,
    outOfPoolSymbols: outOfPool,
    gaps,
    ...(relatedReleaseKey === undefined ? {} : { relatedReleaseKey })
  }
}
