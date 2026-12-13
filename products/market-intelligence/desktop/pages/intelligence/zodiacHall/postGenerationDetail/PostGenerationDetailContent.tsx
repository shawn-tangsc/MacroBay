import { useState, type ReactElement, type ReactNode } from 'react'

import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import type { StatusPillTone } from '@platform/ui/components/status-pill'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import { postBodyOfStep, splitPostOf } from '../../../../../contracts/postGenerationPost'
import type { WorkLogDetail } from '../../../../../service/intelligence/store/workLogStore'
import { POST_RUN_TEXT } from '../postRunDetail/postRunDetailText'
import '../postRunDetail/postRunDetail.css'

/**
 * 「生成帖子」的内容页（2026-12-13 用户点头定稿 + 界面设计 6 条不签意见已改）。
 *
 * 只做加法：import 发稿单的现成零件与同一份 CSS（Row 不在缺项场景用——缺项要画「未记录」小牌，
 * 用现成的 `.post-run__unrec` 标记，行为与发稿单一致）；`PostRunDetailBody.tsx` 与
 * `postRunDetail.css` 一行不动（sha256 守卫）。
 *
 * 块序：正文 → 状态条 → 过程 → 开工前 → 产物 → 群与协作 → 发布 → 失败四件（仅失败单）。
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
  prep?: Readonly<Record<string, string>>
  review?: Readonly<{ verdict?: string; reason?: string; rounds?: string }>
  members?: readonly string[]
  handover?: string
  fail?: Readonly<{ code?: string; group?: string; step?: string; last?: string }>
}>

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
const secondsOf = (ms: unknown): string => (typeof ms === 'number' && Number.isFinite(ms) ? `${String(Math.round(ms / 100) / 10)} 秒` : '')

const TONE: Readonly<Record<string, StatusPillTone>> = Object.freeze({ ok: 'ok', failed: 'bad', running: 'info', refused: 'warn' })

/**
 * 本页的分组**默认展开**（用户 2026-12-13「给我完全展开呀」），仍可点击收起。
 * 只在本页用受控 state 实现——不改 CollapsibleGroup 的全局默认，也不碰共享 CSS。
 * 发稿单那页继续默认收起（它有人签过字）。
 */
function ExpandedGroup(props: Readonly<{
  titleKey: string
  metaText?: string
  resolveText: Resolve
  children: ReactNode
}>): ReactElement {
  const [open, setOpen] = useState(true)
  // 两种形态分开写：`metaText` 在联合类型里是可选的，用 spread 传会让 TS 挑不出分支。
  if (props.metaText === undefined) {
    return (
      <CollapsibleGroup titleKey={props.titleKey} resolveText={props.resolveText} open={open} onOpenChange={setOpen}>
        {props.children}
      </CollapsibleGroup>
    )
  }
  return (
    <CollapsibleGroup titleKey={props.titleKey} metaText={props.metaText} resolveText={props.resolveText} open={open} onOpenChange={setOpen}>
      {props.children}
    </CollapsibleGroup>
  )
}

/** 缺项：用发稿单同一枚虚线小牌（`.post-run__unrec`），不写纯文本。 */
function Unrecorded({ resolveText }: Readonly<{ resolveText: Resolve }>): ReactElement {
  return <span className="post-run__unrec">{resolveText(POST_RUN_TEXT.unrecorded)}</span>
}

/** 一行「标签：值」；没有值就走「未记录」小牌（与发稿单同一口径）。 */
function Line({ labelKey, value, resolveText, children }: Readonly<{
  labelKey: string
  value?: string
  resolveText: Resolve
  children?: ReactElement
}>): ReactElement {
  return (
    <div className="post-run__kv">
      <span className="post-run__k">{resolveText(labelKey)}</span>
      <span className="post-run__v">{children ?? (value === undefined || value === '' ? <Unrecorded resolveText={resolveText} /> : value)}</span>
    </div>
  )
}

/** 状态条三段：成稿 · 秒数 · 手机；手机段在「没有投递记录」时**整段不出现**（没有≠没发）。 */
export function postGenerationStatusOf(payload: PostGenerationPayload, status: string | undefined, resolveText: Resolve): Readonly<{ text: string; tone: StatusPillTone }> {
  const seconds = typeof payload.seconds === 'number' && payload.seconds > 0 ? `${String(Math.round(payload.seconds))} 秒` : ''
  const delivery = payload.delivery
  const phone = delivery === undefined
    ? ''
    : delivery.state === 'sent'
      ? resolveText(POST_RUN_TEXT.phone.ok)
      : delivery.state === 'failed'
        ? `${resolveText(POST_RUN_TEXT.send.failed)}${textOf(delivery.reason) === '' ? '' : `（${textOf(delivery.reason)}）`}`
        : delivery.state === 'none' ? resolveText(POST_RUN_TEXT.send.none) : ''
  if (status === 'running') return { text: [resolveText(POST_RUN_TEXT.outcome.run), textOf(payload.detail)].filter((part) => part !== '').join(' · '), tone: TONE.running! }
  if (status === 'refused') return { text: [resolveText(POST_RUN_TEXT.outcome.partial), textOf(payload.detail)].filter((part) => part !== '').join(' · '), tone: TONE.refused! }
  const verdict = status === 'failed'
    ? [resolveText(POST_RUN_TEXT.outcome.fail), textOf(payload.detail)].filter((part) => part !== '').join(' ')
    : resolveText(POST_RUN_TEXT.outcome.ok)
  return {
    text: [verdict, seconds, phone].filter((part) => part !== '').join(' · '),
    tone: status === 'failed' ? TONE.failed! : TONE.ok!
  }
}

export function PostGenerationDetailContent({ detail, resolveText }: Readonly<{
  detail: WorkLogDetail
  resolveText: Resolve
}>): ReactElement | null {
  const latest = detail.items.at(-1)
  if (latest === undefined) return null
  const payload = (latest.payload ?? {}) as PostGenerationPayload
  const status = latest.status
  const timeZone = useShellTimeZone()
  const timeOf = (iso: string): string => (iso === '' ? '' : formatShellClock(iso, { timeZone }) ?? iso)
  const post = splitPostOf(postBodyOfStep(payload.steps?.[1]?.data ?? payload.steps?.at(-1)?.data ?? ''))
  const steps = payload.steps ?? []
  const news = payload.news ?? {}
  const delivery = payload.delivery
  const failed = status === 'failed'
  const statusLine = postGenerationStatusOf(payload, status, resolveText)
  const groupName = textOf((latest.detailRef as Record<string, unknown>).groupName as string)
  const empty = <p className="post-run__empty">{resolveText(POST_RUN_TEXT.emptyGroup)}</p>

  return (
    /**
     * 根容器必须是 `.post-run`（与发稿单同一个）：字号/行高四个变量定义在它上面
     * （`postRunDetail.css:12-15`：正文 13 / 辅助 12 / 标题 17 / 行高 1.62）。
     * 少了它这些变量全落空、整页吃抽屉默认大字号——用户 2026-12-13 三次指出的「字体太大」就是这个。
     */
    <div className="post-run">
      {/* ① 正文块：最终稿件（标题 + 正文）；没有稿只说一句「数据未上报」。 */}
      {post.title === '' && post.body === ''
        ? <p className="post-run__not-reported">{resolveText(POST_RUN_TEXT.notReported)}</p>
        : (
          <section className="post-run__post">
            <div className="post-run__title-row">
              <h2 className="post-run__post-title">{post.title}</h2>
            </div>
            {/*
              正文块不封顶（用户 2026-12-13「不要有滚动条呀」）：抽屉自己那条滚动就够了。
              共享 CSS 里 `.post-run__post-body` 是 320px 内滚（照原型做的），这里只在本页作用域内
              行内覆盖，不改 postRunDetail.css、不改 PostRunDetailBody.tsx（那两份有 sha256 守卫）。
            */}
            <div className="post-run__post-body" style={{ maxHeight: 'none', overflow: 'visible' }}>{post.body}</div>
          </section>
        )}

      {/* ② 状态条：一句话，失败走 danger（data-tone 与发稿单同一套）。 */}
      <p className="post-run__status" data-tone={statusLine.tone}>{statusLine.text}</p>

      {/* ③ 过程：三棒（时刻 · 角色 · 步骤名 · 原文 · 用时）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.narrative.process} metaText={String(steps.length)} resolveText={resolveText}>
        {steps.length === 0 ? empty : (
          <div className="post-run__tl">
            {steps.map((step, index) => (
              <div className="post-run__tl-row" key={`${textOf(step.at)}-${String(index)}`}>
                <span className="post-run__tl-t">{textOf(step.at) === '' ? '—' : timeOf(textOf(step.at))}</span>
                <span className="post-run__tl-who">{textOf(step.actor)}</span>
                <span className="post-run__tl-what">{textOf(step.name)}</span>
                <span className="post-run__tl-res">{textOf(step.data)}</span>
                <span className="post-run__tl-ms">{secondsOf(step.ms) === '' ? '—' : secondsOf(step.ms)}</span>
              </div>
            ))}
          </div>
        )}
      </ExpandedGroup>

      {/* ④ 开工前：各项都画，缺的用「未记录」小牌。素材有真值（payload.news 标题）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.prep} metaText={String(PREP_ITEMS.length)} resolveText={resolveText}>
        <div className="post-run__rows">
          {PREP_ITEMS.map((item) => (
            <Line
              key={item.name}
              labelKey={item.labelKey}
              resolveText={resolveText}
              value={textOf(payload.prep?.[item.name]) !== '' ? textOf(payload.prep?.[item.name]) : (item.name === '素材' ? textOf(news.title) : undefined)}
            />
          ))}
        </div>
      </ExpandedGroup>

      {/* ⑤ 产物：稿件（字数）＋审稿意见与改稿轮次（审稿人原文，缺了写未记录）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.products} resolveText={resolveText}>
        <div className="post-run__rows">
          <Line labelKey={POST_RUN_TEXT.products.review} resolveText={resolveText} value={[textOf(payload.review?.verdict), textOf(payload.review?.reason)].filter((part) => part !== '').join(' · ')} />
          <Line labelKey={POST_RUN_TEXT.products.reviewRound} resolveText={resolveText} value={textOf(payload.review?.rounds)} />
        </div>
      </ExpandedGroup>

      {/* ⑥ 群与协作：群名、成员。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.collab} resolveText={resolveText}>
        <div className="post-run__rows">
          <Line labelKey={POST_RUN_TEXT.collab.group} resolveText={resolveText} value={groupName} />
          <Line labelKey={POST_RUN_TEXT.collab.members} resolveText={resolveText} value={(payload.members ?? []).join('、')} />
          <Line labelKey={POST_RUN_TEXT.collab.handover} resolveText={resolveText} value={textOf(payload.handover)} />
        </div>
      </ExpandedGroup>

      {/* ⑦ 发布：只生成、不真发——渠道走 i18n，时刻按读者时区，结果给手机状态，原因只在失败时出现。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.deliver} resolveText={resolveText}>
        <div className="post-run__rows">
          <Line labelKey={POST_RUN_TEXT.deliver.channel} resolveText={resolveText} value={resolveText(POST_RUN_TEXT.deliver.phoneChannel)} />
          <Line labelKey={POST_RUN_TEXT.deliver.at} resolveText={resolveText} value={delivery?.at === undefined ? '' : timeOf(textOf(delivery.at))} />
          {delivery?.state === 'failed' ? (
            <Line labelKey={POST_RUN_TEXT.fail.last} resolveText={resolveText} value={textOf(delivery.reason)} />
          ) : null}
        </div>
      </ExpandedGroup>

      {/* ⑧ 失败四件：只在失败单出现，四件都画（缺的写未记录）。 */}
      {failed ? (
        <ExpandedGroup titleKey={POST_RUN_TEXT.group.fail} metaText="4" resolveText={resolveText}>
          <div className="post-run__rows">
            <Line labelKey={POST_RUN_TEXT.fail.code} resolveText={resolveText} value={textOf(payload.fail?.code)} />
            <Line labelKey={POST_RUN_TEXT.fail.group} resolveText={resolveText} value={textOf(payload.fail?.group) !== '' ? textOf(payload.fail?.group) : groupName} />
            <Line labelKey={POST_RUN_TEXT.fail.step} resolveText={resolveText} value={textOf(payload.fail?.step) !== '' ? textOf(payload.fail?.step) : textOf(payload.detail)} />
            <Line labelKey={POST_RUN_TEXT.fail.last} resolveText={resolveText} value={textOf(payload.fail?.last) !== '' ? textOf(payload.fail?.last) : textOf(delivery?.reason)} />
          </div>
        </ExpandedGroup>
      ) : null}
    </div>
  )
}
