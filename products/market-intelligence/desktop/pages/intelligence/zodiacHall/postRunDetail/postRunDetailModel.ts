import { shortOrderId } from '../../../../../contracts/shortOrderId'
import type { PostRunSource } from '../../../../../contracts/postRunSource'
import type { WorkLogDetail } from '../../../../../service/intelligence/store/workLogStore'
import { accountConflictOf, runConclusionOf } from '../postRunOutcome'

/**
 * 抽屉的**数据模型**（2026-12-12）：把「殿里的这一单」（`mi_work_log`）与「帖子库里的这一单」
 * （`publish-board.sqlite`）合成一屏要画的东西。这里只搬运与取缺，不写句子、不排版。
 *
 * **「未记录」有两种，必须分开**（用户 2026-12-12 定）：
 * - `field`：库里没有这个字段（谁也补不出来）；
 * - `run`：字段在、这一单没记（这一单确实没有，不是丢数据）。
 * 两者都不许省略不画——省略会让「这单没有」和「我们没画」变成一件事。
 */
export type MissingKind = 'field' | 'run'

export type Value<T> =
  | Readonly<{ state: 'recorded'; value: T }>
  | Readonly<{ state: 'missing'; missing: MissingKind }>

const MISSING_FIELD: Value<never> = Object.freeze({ state: 'missing', missing: 'field' })
const MISSING_RUN: Value<never> = Object.freeze({ state: 'missing', missing: 'run' })

export function missingField(): Value<never> { return MISSING_FIELD }
export function missingRun(): Value<never> { return MISSING_RUN }

/** 列在、值为空 → `run`；没有这一列 → `field`。 */
function textValue(raw: string | null | undefined, whenAbsent: MissingKind): Value<string> {
  const value = (raw ?? '').trim()
  if (value !== '') return { state: 'recorded', value }
  return whenAbsent === 'field' ? missingField() : missingRun()
}

export type Reading = Readonly<{ metric: string; value: string; unit: string; at: string; source: string }>
/** 论证一条：一句主张 + 它的依据（记录原文，不成句解释）。 */
export type ArgumentLine = Readonly<{ n: number; text: string; basis: string }>
export type ChainStep = Readonly<{ n: number; step: string; text: string }>
export type Outline = Readonly<{
  chainSteps: readonly ChainStep[]
  beats: Readonly<{ luo: number; duan: number; shou: number }> | null
  segments: Readonly<Record<string, readonly [number, number]>> | null
}>
export type TimelineRow = Readonly<{
  at: string | null
  who: string
  what: string
  result: string | null
  ms: string | null
}>
export type PostRunOutcome = 'ok' | 'fail' | 'run' | 'partial'
export type SendState = 'sent' | 'failed' | 'unconfirmed' | 'nochannel' | 'none'
export type PhoneState = 'ok' | 'unconfirmed' | 'none'

export type PostRunDetail = Readonly<{
  requestKey: string
  shortNo: string
  outcome: PostRunOutcome
  /**
   * 两源打架：账上已发布，但工作记录最后一行写 failed／refused／abandoned。
   * 界面照账显示，并在同一行末尾补一句「记录说失败（以账为准）」（界面设计 2026-12-12）。
   */
  conflict: boolean
  send: SendState
  phone: PhoneState
  post: Readonly<{ title: string; text: string }> | null
  publisherKey: string
  /** 叙事版 v2：一句话判断（观点一句）与论证列表；没有就不画那一段。 */
  judgment: Value<string>
  arguments: Value<readonly ArgumentLine[]>
  groupName: Value<string>
  timeline: readonly TimelineRow[]
  prep: Readonly<{
    material: Value<string>
    question: Value<string>
    audience: Value<string>
    conduction: Value<string>
    readings: Value<readonly Reading[]>
    money: Value<string>
    layout: Value<string>
    outline: Value<Outline>
    candidates: Value<string>
    brief: Value<string>
    args: Value<string>
    mood: Value<string>
    identity: Value<string>
  }>
  products: Readonly<{
    review: Value<Readonly<{ passed: boolean; conclusion: string | null }>>
    /** 改稿轮次（0 ＝一次过）。 */
    reviewRounds: Value<number>
    quotes: Value<string>
    /** 各棒原文（并进同一问取回）：初判／选观点／审稿原话。 */
    premises: Value<string>
    choice: Value<string>
    reviewOriginal: Value<string>
  }>
  collab: Readonly<{ group: Value<string>; members: Value<string>; handover: Value<string> }>
  deliver: Readonly<{
    channel: Value<string>
    at: Value<string>
    idem: Value<string>
    retry: Value<number>
    messageId: Value<string>
  }>
  failure: Readonly<{
    code: Value<string>
    group: Value<string>
    step: Value<string>
    last: Value<string>
  }> | null
}>

function objectOf(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' ? value as Readonly<Record<string, unknown>> : {}
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 键在、值为 null ＝ 这一单没记（中性）；键不在 ＝ 库里没这个字段（琥珀）。 */
function keyState(traces: Readonly<Record<string, unknown>>, key: string): 'absent' | 'empty' | 'value' {
  if (!(key in traces)) return 'absent'
  const raw = traces[key]
  return raw === null || raw === undefined ? 'empty' : 'value'
}

function numberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** 群里的行是「发言人 · 摘要」：按第一个 `·` 切。 */
export function splitChatLine(line: string): Readonly<{ who: string; what: string }> {
  const text = line.trim()
  const at = text.indexOf('·')
  if (at <= 0) return { who: '', what: text }
  return { who: text.slice(0, at).trim(), what: text.slice(at + 1).trim() }
}

function timelineOf(source: PostRunSource | null): readonly TimelineRow[] {
  // 优先用工作流落库的 traces.timeline（at／step 中文名／ms／outcome，5606ab28e）；
  // 没有才退回群里逐行摘要。step 名只许用库里那个字符串，界面不另写对照表。
  const stored = source === null ? undefined : source.traces.timeline
  if (Array.isArray(stored) && stored.length > 0) {
    const rows: TimelineRow[] = []
    for (const entry of stored) {
      const item = objectOf(entry)
      const at = numberOf(item.at)
      const step = stringOf(item.step)
      if (step === '') continue
      const ms = numberOf(item.ms)
      rows.push({
        at: at === null ? null : new Date(at).toISOString(),
        who: stringOf(item.who),
        what: step,
        result: stringOf(item.outcome) === '' ? null : stringOf(item.outcome),
        ms: ms === null ? null : `${Math.round(ms)}ms`
      })
    }
    if (rows.length > 0) return rows.slice(-6)
  }
  const chat = source === null ? undefined : source.traces.groupChat
  if (!Array.isArray(chat)) return []
  const rows: TimelineRow[] = []
  for (const entry of chat) {
    const round = objectOf(entry)
    const at = numberOf(round.at)
    const lines = Array.isArray(round.lines) ? round.lines : []
    for (const line of lines) {
      if (typeof line !== 'string' || line.trim() === '') continue
      const split = splitChatLine(line)
      rows.push({ at: at === null ? null : new Date(at).toISOString(), who: split.who, what: split.what, result: null, ms: null })
    }
  }
  // 原型：最多 6 行、不展开；取最后 6 条（读者关心最近走到哪）。
  return rows.slice(-6)
}

function readingsOf(traces: Readonly<Record<string, unknown>>): Value<readonly Reading[]> {
  if (!('readings' in traces)) return missingField()
  const raw = traces.readings
  if (!Array.isArray(raw)) return missingRun()
  const readings: Reading[] = []
  for (const entry of raw) {
    const item = objectOf(entry)
    const metric = stringOf(item.metric)
    if (metric === '') continue
    readings.push({
      metric,
      value: stringOf(item.value),
      unit: stringOf(item.unit),
      at: stringOf(item.at),
      source: stringOf(item.source)
    })
  }
  return readings.length === 0 ? missingRun() : { state: 'recorded', value: readings }
}

function outlineOf(traces: Readonly<Record<string, unknown>>): Value<Outline> {
  if (!('chainSteps' in traces) && !('beats' in traces) && !('segments' in traces)) return missingField()
  const steps: ChainStep[] = []
  for (const entry of Array.isArray(traces.chainSteps) ? traces.chainSteps : []) {
    const item = objectOf(entry)
    const text = stringOf(item.text)
    if (text === '') continue
    steps.push({ n: numberOf(item.n) ?? steps.length + 1, step: stringOf(item.step), text })
  }
  if (steps.length === 0) return missingRun()
  const beatsRaw = objectOf(traces.beats)
  const luo = numberOf(beatsRaw.luo)
  const duan = numberOf(beatsRaw.duan)
  const shou = numberOf(beatsRaw.shou)
  const segmentsRaw = objectOf(traces.segments)
  const segments: Record<string, readonly [number, number]> = {}
  for (const [key, value] of Object.entries(segmentsRaw)) {
    if (!Array.isArray(value) || value.length !== 2) continue
    const start = numberOf(value[0])
    const end = numberOf(value[1])
    if (start === null || end === null) continue
    segments[key] = [start, end]
  }
  return {
    state: 'recorded',
    value: {
      chainSteps: steps,
      beats: luo === null || duan === null || shou === null ? null : { luo, duan, shou },
      segments: Object.keys(segments).length === 0 ? null : segments
    }
  }
}

function reviewOf(traces: Readonly<Record<string, unknown>>): PostRunDetail['products']['review'] {
  if (!('groupReview' in traces)) return missingField()
  const raw = objectOf(traces.groupReview)
  if (raw.passed === undefined) return missingRun()
  const conclusion = stringOf(raw.conclusion)
  return { state: 'recorded', value: { passed: raw.passed === true, conclusion: conclusion === '' ? null : conclusion } }
}

/** 投递四值：`sent`／`failed`／其他算「结果不明」；一次都没试过＝`none`。 */
function sendStateOf(source: PostRunSource | null): SendState {
  const last = source?.attempts.at(-1)
  if (last === undefined) return 'none'
  if (last.result === 'sent') return 'sent'
  if (last.result === 'failed') return 'failed'
  return 'unconfirmed'
}

function phoneStateOf(send: SendState): PhoneState {
  if (send === 'sent') return 'ok'
  if (send === 'unconfirmed') return 'unconfirmed'
  return 'none'
}

/**
 * 结论以**账**为准（2026-12-12 用户与架构师定）：`publish_post.state`＋`attempts` 优先；
 * 没账可读时才退回工作记录。理由：工作记录会晚写、会被超时路径写成相反的终态——
 * 那单账上 21:35 就 `published + sent`，记录 21:43 还写「失败」，照记录画就是假话。
 */
function outcomeOf(detail: WorkLogDetail, source: PostRunSource | null): PostRunOutcome {
  const last = detail.items.at(-1)
  const fromWorkLog: PostRunOutcome = last === undefined
    ? 'run'
    : (last.status === 'running' || last.status === 'queued')
      ? 'run'
      : (last.status === 'failed' || last.status === 'refused' || last.status === 'abandoned')
        ? 'fail'
        : 'ok'
  // 与殿列表行共用同一个投影（postRunOutcome.ts）：两处结论必须由同一函数产出。
  return runConclusionOf({ account: source }) ?? fromWorkLog
}

/** 账上已发布、工作记录却写失败：冲突只在两源都拿到时才判。 */
function conflictOf(detail: WorkLogDetail, source: PostRunSource | null): boolean {
  return accountConflictOf({ account: source, workLogStatus: detail.items.at(-1)?.status ?? null })
}

/** 改稿轮次：0 ＝一次过；键在但 null ＝这一单没记；键不在 ＝缺字段。 */
function roundsOf(traces: Readonly<Record<string, unknown>>): Value<number> {
  const state = keyState(traces, 'reviewRounds')
  if (state === 'absent') return missingField()
  if (state === 'empty') return missingRun()
  const value = numberOf(traces.reviewRounds)
  return value === null ? missingRun() : { state: 'recorded', value: Math.max(0, Math.round(value)) }
}

/** 群成员：数组按顿号连；字符串原样；没有就缺字段。 */
function membersOf(traces: Readonly<Record<string, unknown>>): Value<string> {
  const state = keyState(traces, 'members')
  if (state === 'absent') return missingField()
  if (state === 'empty') return missingRun()
  const raw = traces.members
  if (Array.isArray(raw)) {
    const names = raw.map((entry) => stringOf(entry)).filter((name) => name !== '')
    return names.length === 0 ? missingRun() : { state: 'recorded', value: names.join('、') }
  }
  return textValue(stringOf(raw), 'run')
}

/** 论证：数组 → [{n,text,basis}]；键在但 null ＝ 这一单没记；键不在 ＝ 缺字段。 */
function argumentLinesOf(traces: Readonly<Record<string, unknown>>): Value<readonly ArgumentLine[]> {
  const state = keyState(traces, 'arguments')
  if (state === 'absent') return missingField()
  if (state === 'empty') return missingRun()
  const raw = traces.arguments
  if (!Array.isArray(raw)) return missingRun()
  const lines: ArgumentLine[] = []
  for (const entry of raw) {
    const item = objectOf(entry)
    const text = stringOf(item.text)
    if (text === '') continue
    lines.push({ n: numberOf(item.n) ?? lines.length + 1, text, basis: stringOf(item.basis) })
  }
  return lines.length === 0 ? missingRun() : { state: 'recorded', value: lines }
}

/** 候选／简报：键在但为 null ＝ 这一单没记；自由文本原文照画（不硬拆）。 */
function cardTextOf(traces: Readonly<Record<string, unknown>>, key: 'candidates' | 'brief'): Value<string> {
  const state = keyState(traces, key)
  if (state === 'absent') return missingField()
  if (state === 'empty') return missingRun()
  const raw = traces[key]
  if (Array.isArray(raw)) {
    const items = raw.map((entry) => stringOf(objectOf(entry).text)).filter((text) => text !== '')
    return items.length === 0 ? missingRun() : { state: 'recorded', value: items.join(' · ') }
  }
  return textValue(stringOf(raw), 'run')
}

/** 论证：数组 → `① 一句｜依据`；键在但 null ＝ 这一单没记；键不在 ＝ 缺字段。 */
function argsOf(traces: Readonly<Record<string, unknown>>): Value<string> {
  const state = keyState(traces, 'arguments')
  if (state === 'absent') return missingField()
  if (state === 'empty') return missingRun()
  const raw = traces.arguments
  if (!Array.isArray(raw)) return missingRun()
  const marks = ['①', '②', '③', '④', '⑤']
  const items = raw.map((entry, index) => {
    const item = objectOf(entry)
    const text = stringOf(item.text)
    if (text === '') return ''
    const basis = stringOf(item.basis)
    return `${marks[index] ?? `${index + 1}.`} ${text}${basis === '' ? '' : `｜${basis}`}`
  }).filter((line) => line !== '')
  return items.length === 0 ? missingRun() : { state: 'recorded', value: items.join('　') }
}

/** 频道：`channel:enabled-targets` 这类内部码不上屏；显示名没落库就按「这一单没记」。 */
function channelOf(channelId: string | undefined): Value<string> {
  const value = (channelId ?? '').trim()
  if (value === '') return missingRun()
  if (/^channel:/u.test(value)) return missingRun()
  return { state: 'recorded', value }
}

/**
 * 合成本屏的数据。`source` 为 null（帖库没有这一单 / 读不到）时正文与投递几项画「缺字段」，
 * 其余照常从殿行取——**不许整屏换成一句「没有数据」**。
 */
export function buildPostRunDetail(detail: WorkLogDetail, source: PostRunSource | null): PostRunDetail {
  const requestKey = detail.workKey.startsWith('askbot:') ? detail.workKey.slice('askbot:'.length) : detail.workKey
  const post = source?.post ?? null
  const traces = source?.traces ?? {}
  const send = sendStateOf(source)
  const lastAttempt = source?.attempts.at(-1)
  const postText = post?.version.bodyText ?? ''
  const groupName = textValue(post?.groupName, 'run')
  const lastItem = detail.items.at(-1)
  const material = objectOf(traces.material)
  const audience = objectOf(traces.audience)
  const conduction = objectOf(traces.conduction)
  const emotion = objectOf(traces.emotion)
  const outcome = outcomeOf(detail, source)
  const conflict = conflictOf(detail, source)
  const attemptAt = lastAttempt === undefined ? '' : new Date(lastAttempt.at).toISOString()
  return Object.freeze({
    requestKey,
    shortNo: shortOrderId(requestKey),
    outcome,
    conflict,
    send,
    phone: phoneStateOf(send),
    post: post === null || postText.trim() === '' ? null : { title: post.version.title, text: postText },
    judgment: textValue(post?.version.judgment, 'run'),
    arguments: argumentLinesOf(traces),
    publisherKey: stringOf(post?.version.writer) !== '' ? stringOf(post?.version.writer) : (lastItem?.actorKey ?? 'zodiac-snake'),
    groupName,
    timeline: timelineOf(source),
    prep: {
      material: textValue([stringOf(material.title), stringOf(material.source)].filter((part) => part !== '').join(' · '), 'run'),
      question: textValue(stringOf(traces.question), 'run'),
      audience: textValue([stringOf(audience.circle), stringOf(audience.ticker)].filter((part) => part !== '').join(' · '), 'run'),
      conduction: textValue([stringOf(conduction.kind), stringOf(conduction.basis)].filter((part) => part !== '').join(' · '), 'run'),
      readings: readingsOf(traces),
      money: textValue(stringOf(traces.moneyAnswer), 'run'),
      layout: textValue(stringOf(traces.layout), 'run'),
      outline: outlineOf(traces),
      // 这四项今天卡里是自由文本、没法按行拆（硬拆＝替它编）：库里没有 → 缺字段。
      candidates: cardTextOf(traces, 'candidates'),
      brief: cardTextOf(traces, 'brief'),
      args: argsOf(traces),
      mood: keyState(traces, 'emotion') === 'value'
        ? textValue([stringOf(emotion.reader), stringOf(emotion.author)].filter((part) => part !== '').join(' · '), 'run')
        : (keyState(traces, 'emotion') === 'empty' ? missingRun() : missingField()),
      identity: textValue(post?.version.personaText, 'run')
    },
    products: {
      review: reviewOf(traces),
      reviewRounds: roundsOf(traces),
      // 各棒原文：由「取稿后那一问」贴回（premises／choice／reviewOriginal）。
      quotes: missingField(),
      premises: textValue(stringOf(traces.premises), 'run'),
      choice: textValue(stringOf(traces.choice), 'run'),
      reviewOriginal: textValue(stringOf(traces.reviewOriginal), 'run')
    },
    collab: { group: groupName, members: membersOf(traces), handover: missingField() },
    deliver: {
      channel: channelOf(lastAttempt?.channelId),
      at: textValue(attemptAt, 'run'),
      idem: post === null ? missingRun() : { state: 'recorded' as const, value: `v${post.version.version}` },
      retry: source === null ? missingRun() : { state: 'recorded' as const, value: Math.max(0, source.attempts.length - 1) },
      messageId: textValue(lastAttempt?.externalMessageId, 'run')
    },
    failure: outcome !== 'fail' || lastItem === undefined
      ? null
      : {
        // 原因码与「最后一步」今天没落库：缺字段，不猜。
        code: missingField(),
        group: groupName,
        step: missingField(),
        last: textValue(stringOf((lastItem.detailRef as Record<string, unknown> | undefined)?.summary), 'run')
      }
  })
}
