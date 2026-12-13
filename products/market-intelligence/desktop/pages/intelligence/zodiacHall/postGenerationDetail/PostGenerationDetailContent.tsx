import type { ReactElement } from 'react'

import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'

import { postBodyOfStep, splitPostOf } from '../../../../../contracts/postGenerationPost'
import type { WorkLogDetail } from '../../../../../service/intelligence/store/workLogStore'
import { Row } from '../postRunDetail/postRunRows'
import { POST_RUN_TEXT } from '../postRunDetail/postRunDetailText'
import '../postRunDetail/postRunDetail.css'

/**
 * 「生成帖子」的内容页（2026-12-13 用户点头定稿）。
 *
 * 只做加法：**import 发稿单现成的零件与同一份 CSS**（Row / CollapsibleGroup / post-run__* 类），
 * 不复制样式、不新建类、不改 `PostRunDetailBody.tsx` 与 `postRunDetail.css`（那两份有 sha256 守卫）。
 *
 * 块序（定稿，一项不多一项不少）：
 * ```
 * 正文块 → 状态条 → 过程（折叠，三棒）→ 开工前（折叠）→ 产物（折叠）
 *        → 群与协作（折叠）→ 发布（折叠）→ 失败四件（只在失败单）
 * ```
 * 组框始终出现，空则一行「暂无记录」；缺项写「未记录」，不从三棒原文里抽、不编。
 */
type Resolve = (key: string, params?: Record<string, string | number>) => string

export type PostGenerationPayload = Readonly<{
  kind?: string
  news?: Readonly<{ itemId?: string; title?: string; url?: string; publishedAt?: string }>
  steps?: readonly Readonly<{ at?: string; actor?: string; name?: string; data?: string; ms?: number }>[]
  ok?: boolean
  detail?: string
  seconds?: number
  channel?: string
  delivery?: Readonly<{ state?: string; reason?: string; at?: string }>
}>

/** 开工前要画的项（与任务卡逐字一致）：缺的写「未记录」。 */
const PREP_ITEMS: readonly Readonly<{ labelKey: string; name: string }>[] = Object.freeze([
  { labelKey: POST_RUN_TEXT.prep.material, name: '素材' },
  { labelKey: POST_RUN_TEXT.prep.question, name: '要答的问题' },
  { labelKey: POST_RUN_TEXT.prep.audience, name: '受众' },
  { labelKey: POST_RUN_TEXT.prep.conduction, name: '传导' },
  { labelKey: POST_RUN_TEXT.prep.readings, name: '关键读数' },
  { labelKey: POST_RUN_TEXT.prep.args, name: '观点' },
  { labelKey: POST_RUN_TEXT.prep.brief, name: '论证' },
  { labelKey: POST_RUN_TEXT.prep.outline, name: '逻辑大纲' },
  { labelKey: POST_RUN_TEXT.prep.money, name: '读者的钱怎么办' },
  { labelKey: POST_RUN_TEXT.prep.identity, name: '身份' },
  { labelKey: POST_RUN_TEXT.prep.mood, name: '心情' },
  { labelKey: POST_RUN_TEXT.prep.layout, name: '版面' }
])

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

const clockOf = (iso: string): string => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return iso.slice(11, 16)
}

const secondsOf = (ms: unknown): string => (typeof ms === 'number' && Number.isFinite(ms)
  ? `${String(Math.round(ms / 100) / 10)} 秒`
  : '')

const postOf = (payload: PostGenerationPayload): Readonly<{ title: string; body: string }> => {
  const draft = payload.steps?.[1]?.data ?? payload.steps?.at(-1)?.data ?? ''
  return splitPostOf(postBodyOfStep(draft))
}

/** 状态条那一句话：进行中不给秒数、不下失败定论；失败写卡点；成功写送达。 */
export function postGenerationStatusOf(payload: PostGenerationPayload, status: string | undefined, resolveText: Resolve): string {
  const seconds = typeof payload.seconds === 'number' && payload.seconds > 0 ? `${String(Math.round(payload.seconds))} 秒` : ''
  const delivery = payload.delivery ?? {}
  const delivered = delivery.state === 'sent'
  const phone = delivered
    ? resolveText(POST_RUN_TEXT.phone.ok)
    : delivery.state === 'failed'
      ? `${resolveText(POST_RUN_TEXT.phone.unconfirmed)}${textOf(delivery.reason) === '' ? '' : `（${textOf(delivery.reason)}）`}`
      : resolveText(POST_RUN_TEXT.phone.none)
  if (status === 'running') return [resolveText(POST_RUN_TEXT.outcome.run), textOf(payload.detail)].filter((part) => part !== '').join(' · ')
  if (status === 'refused') return [resolveText(POST_RUN_TEXT.outcome.partial), textOf(payload.detail)].filter((part) => part !== '').join(' · ')
  const verdict = status === 'failed'
    ? [resolveText(POST_RUN_TEXT.outcome.fail), textOf(payload.detail)].filter((part) => part !== '').join(' ')
    : resolveText(POST_RUN_TEXT.outcome.ok)
  return [verdict, seconds, phone].filter((part) => part !== '').join(' · ')
}

export function PostGenerationDetailContent({ detail, resolveText }: Readonly<{
  detail: WorkLogDetail
  resolveText: Resolve
}>): ReactElement | null {
  const latest = detail.items.at(-1)
  if (latest === undefined) return null
  const payload = (latest.payload ?? {}) as PostGenerationPayload
  const status = latest.status
  const post = postOf(payload)
  const steps = payload.steps ?? []
  const news = payload.news ?? {}
  const delivery = payload.delivery ?? {}
  const failed = status === 'failed'
  const unrecorded = { state: 'recorded' as const, value: resolveText(POST_RUN_TEXT.unrecorded) }
  /** 「素材」这一项我们有真值（payload.news 里的新闻标题）；其它项没交就写「未记录」，不编。 */
  const prepValueOf = (name: string): Readonly<{ state: 'recorded'; value: string }> =>
    (name === '素材' && textOf(news.title) !== '' ? { state: 'recorded', value: textOf(news.title) } : unrecorded)
  const empty = <p className="post-run__empty">{resolveText(POST_RUN_TEXT.emptyGroup)}</p>

  return (
    <>
      {/* ① 正文块：标题 + 正文（切干净那版）；没有稿只说一句「数据未上报」。 */}
      {post.title === '' && post.body === ''
        ? <p className="post-run__not-reported">{resolveText(POST_RUN_TEXT.notReported)}</p>
        : (
          <section className="post-run__post">
            <div className="post-run__title-row">
              <h2 className="post-run__post-title">{post.title}</h2>
            </div>
            <div className="post-run__post-body">{post.body}</div>
          </section>
        )}

      {/* ② 状态条：一句话，点分隔。 */}
      <p className="post-run__status">
        <span>{postGenerationStatusOf(payload, status, resolveText)}</span>
      </p>

      {/* ③ 过程：三棒（时刻 · 角色 · 步骤名 · 原文 · 用时）。 */}
      <CollapsibleGroup titleKey={POST_RUN_TEXT.narrative.process} metaText={String(steps.length)} resolveText={resolveText}>
        {steps.length === 0 ? empty : (
          <div className="post-run__tl">
            {steps.map((step, index) => (
              <div className="post-run__tl-row" key={`${textOf(step.at)}-${String(index)}`}>
                <span className="post-run__tl-t">{textOf(step.at) === '' ? '—' : clockOf(textOf(step.at))}</span>
                <span className="post-run__tl-who">{textOf(step.actor)}</span>
                <span className="post-run__tl-what">{textOf(step.name)}</span>
                <span className="post-run__tl-res">{textOf(step.data)}</span>
                <span className="post-run__tl-ms">{secondsOf(step.ms) === '' ? '—' : secondsOf(step.ms)}</span>
              </div>
            ))}
          </div>
        )}
      </CollapsibleGroup>

      {/* ④ 开工前：12 项都画，缺的写「未记录」。 */}
      <CollapsibleGroup titleKey={POST_RUN_TEXT.group.prep} metaText={String(PREP_ITEMS.length)} resolveText={resolveText}>
        <div className="post-run__rows">
          {PREP_ITEMS.map((item) => (
            <Row key={item.name} labelKey={item.labelKey} value={prepValueOf(item.name)} resolveText={resolveText} />
          ))}
        </div>
      </CollapsibleGroup>

      {/* ⑤ 产物：稿件、审稿意见（原文在过程里，这里给有无与字数）。 */}
      <CollapsibleGroup titleKey={POST_RUN_TEXT.group.products} resolveText={resolveText}>
        <div className="post-run__rows">
          <Row labelKey={POST_RUN_TEXT.products.review} value={post.body === '' ? unrecorded : { state: 'recorded', value: `${String(post.body.length)} 字` }} resolveText={resolveText} />
        </div>
      </CollapsibleGroup>

      {/* ⑥ 群与协作：群名、成员。 */}
      <CollapsibleGroup titleKey={POST_RUN_TEXT.group.collab} resolveText={resolveText}>
        <div className="post-run__rows">
          <Row labelKey={POST_RUN_TEXT.collab.group} value={{ state: 'recorded', value: textOf((latest.detailRef as Record<string, unknown>).groupName as string) === '' ? resolveText(POST_RUN_TEXT.unrecorded) : textOf((latest.detailRef as Record<string, unknown>).groupName as string) }} resolveText={resolveText} />
          <Row labelKey={POST_RUN_TEXT.collab.members} value={steps.length === 0 ? unrecorded : { state: 'recorded', value: steps.map((step) => textOf(step.actor)).join('、') }} resolveText={resolveText} />
        </div>
      </CollapsibleGroup>

      {/* ⑦ 发布：这条线只生成、不真发，如实写。 */}
      <CollapsibleGroup titleKey={POST_RUN_TEXT.group.deliver} resolveText={resolveText}>
        <div className="post-run__rows">
          <Row labelKey={POST_RUN_TEXT.deliver.channel} value={{ state: 'recorded', value: '手机（测试链路）' }} resolveText={resolveText} />
          <Row labelKey={POST_RUN_TEXT.deliver.at} value={textOf(delivery.at) === '' ? unrecorded : { state: 'recorded', value: clockOf(textOf(delivery.at)) }} resolveText={resolveText} />
          <Row labelKey={POST_RUN_TEXT.deliver.retry} value={{ state: 'recorded', value: delivery.state === 'failed' ? textOf(delivery.reason) === '' ? resolveText(POST_RUN_TEXT.unrecorded) : textOf(delivery.reason) : '—' }} resolveText={resolveText} />
        </div>
      </CollapsibleGroup>

      {/* ⑧ 失败四件：只在失败单出现。 */}
      {failed ? (
        <CollapsibleGroup titleKey={POST_RUN_TEXT.group.fail} resolveText={resolveText}>
          <div className="post-run__rows">
            <Row labelKey={POST_RUN_TEXT.fail.step} value={{ state: 'recorded', value: textOf(payload.detail) === '' ? resolveText(POST_RUN_TEXT.unrecorded) : textOf(payload.detail) }} resolveText={resolveText} />
            <Row labelKey={POST_RUN_TEXT.fail.last} value={{ state: 'recorded', value: textOf(delivery.reason) === '' ? resolveText(POST_RUN_TEXT.unrecorded) : textOf(delivery.reason) }} resolveText={resolveText} />
          </div>
        </CollapsibleGroup>
      ) : null}
    </>
  )
}
