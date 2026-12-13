import { Fragment, useState, type ReactElement, type ReactNode } from 'react'

import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import type { StatusPillTone } from '@platform/ui/components/status-pill'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import { postOf } from '../../../../../contracts/postGenerationPost'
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
  /** 标题独立字段（2026-12-13）：`{title, body}`，详情取这里，不再切正文第一行。 */
  post?: Readonly<{ title?: string; body?: string }>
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

/**
 * 状态条是**三段 span**（界面设计 2026-12-13 不签意见）：首词 · 已发出 HH:MM · 手机 X。
 *
 * 为什么必须是 span：共用 CSS 只给 `.post-run__status > span:first-child` 上色
 * （`postRunDetail.css:111-119`，成功走 accent、`[data-tone='bad']` 走 danger），
 * 纯文本 `{line}` 没有 span，失败也不变红——发稿单那页就是三个 span 加 `post-run__dot` 分隔。
 *
 * 第二段照原型（`演示-大纲已填.html` 状态条：成稿成功 · 已发出 14:33 · 手机已送达）给**发出时刻**，
 * 秒数不进状态条；秒数挪到「发布」组一行「用时」（payload.seconds）。本线没有「发布」动作，
 * 第二段的时刻取手机推送那一刻（`delivery.at`，与「发布」组「时刻」同一时刻），没有就不出现这一段。
 *
 * 第三段带「手机」限定词（`statusPhone` 前缀），否则读者不知道送达的是手机还是频道；
 * 没有投递记录（`delivery` 缺席）时第三段整段不出现——「没有记录」不等于「没发出去」。
 */
export function postGenerationStatusSegmentsOf(
  payload: PostGenerationPayload,
  status: string | undefined,
  resolveText: Resolve,
  timeOf: (iso: string) => string
): Readonly<{ segments: readonly string[]; tone: StatusPillTone }> {
  const detail = textOf(payload.detail)
  if (status === 'running') return { segments: [resolveText(POST_RUN_TEXT.outcome.run), detail].filter((part) => part !== ''), tone: TONE.running! }
  if (status === 'refused') return { segments: [resolveText(POST_RUN_TEXT.outcome.partial), detail].filter((part) => part !== ''), tone: TONE.refused! }
  const failed = status === 'failed'
  const head = failed
    ? [resolveText(POST_RUN_TEXT.outcome.fail), detail].filter((part) => part !== '').join(' ')
    : resolveText(POST_RUN_TEXT.outcome.ok)
  const delivery = payload.delivery
  const sentAt = delivery === undefined ? '' : timeOf(textOf(delivery.at))
  const send = delivery?.state === 'sent'
    ? [resolveText(POST_RUN_TEXT.send.sent), sentAt].filter((part) => part !== '').join(' ')
    : delivery?.state === 'failed'
      ? resolveText(POST_RUN_TEXT.send.failed)
      // `none`＝没接推送，本来就没有「发出」这个动作：第二段不出现，只留第三段「手机 未投递」。
      : ''
  const reason = textOf(delivery?.reason ?? '')
  const phone = delivery === undefined
    ? ''
    : delivery.state === 'sent'
      ? [resolveText(POST_RUN_TEXT.statusPhone), resolveText(POST_RUN_TEXT.phone.ok)].join(' ')
      : delivery.state === 'failed'
        ? `${[resolveText(POST_RUN_TEXT.statusPhone), resolveText(POST_RUN_TEXT.phoneNotDelivered)].join(' ')}${reason === '' ? '' : `（${reason}）`}`
        : delivery.state === 'none' ? [resolveText(POST_RUN_TEXT.statusPhone), resolveText(POST_RUN_TEXT.phone.none)].join(' ') : ''
  return { segments: [head, send, phone].filter((part) => part !== ''), tone: failed ? TONE.failed! : TONE.ok! }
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
  /** 秒数单位走 i18n（可见文案零字面量）；缺值返回空串，交给「未记录」小牌或空着不画。 */
  const msText = (ms: unknown): string => (typeof ms === 'number' && Number.isFinite(ms) ? resolveText(POST_RUN_TEXT.unit.seconds, { count: String(Math.round(ms / 100) / 10) }) : '')
  const secondsText = (seconds: unknown): string => (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? resolveText(POST_RUN_TEXT.unit.seconds, { count: String(Math.round(seconds)) }) : '')
  /**
   * 标题是独立字段（2026-12-13 用户：正文写完再单独起标题）：优先读记录里的 `post`，
   * 旧记录没有这个键才回落到「青鳞正文 + 巳蛇审稿标题」同一条切法。不在页面里再从第一行切。
   */
  const post = payload.post !== undefined
    ? { title: textOf(payload.post.title), body: textOf(payload.post.body) }
    : postOf(payload.steps?.[1]?.data ?? payload.steps?.at(-1)?.data ?? '', payload.steps?.at(-1)?.data ?? '')
  const steps = payload.steps ?? []
  const news = payload.news ?? {}
  const delivery = payload.delivery
  const failed = status === 'failed'
  const statusLine = postGenerationStatusSegmentsOf(payload, status, resolveText, timeOf)
  const groupName = textOf((latest.detailRef as Record<string, unknown>).groupName as string)
  const empty = <p className="post-run__empty">{resolveText(POST_RUN_TEXT.emptyGroup)}</p>

  return (
    /**
     * 根容器必须是 `.post-run`（与发稿单同一个）：字号三个变量定义在它上面
     * （`postRunDetail.css:12-15`：正文 13 / 辅助 12 / 标题 17）。
     * 行高**实际是 1.72**：`.post-run__post-body` 用的是字面量 1.72（逐条抄原型），
     * 而 `.post-run` 上的 `--post-lh-body: 1.62` 没有任何 `var()` 引用，是死变量——改它不生效。
     * 少了 `.post-run` 这些变量全落空、整页吃抽屉默认大字号——用户 2026-12-13 三次指出的「字体太大」就是这个。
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

      {/* ② 状态条：三段落成 span（首词 · 发出时刻 · 手机），失败走 danger（data-tone + 首 span 上色）。 */}
      <p className="post-run__status" data-tone={statusLine.tone}>
        {statusLine.segments.map((segment, index) => (
          <Fragment key={`${String(index)}-${segment}`}>
            {index === 0 ? null : <span className="post-run__dot" aria-hidden="true">·</span>}
            <span>{segment}</span>
          </Fragment>
        ))}
      </p>

      {/* ③ 过程：三棒（时刻 · 角色 · 步骤名 · 原文 · 用时）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.narrative.process} metaText={String(steps.length)} resolveText={resolveText}>
        {steps.length === 0 ? empty : (
          <div className="post-run__tl">
            {steps.map((step, index) => (
              <div className="post-run__tl-row" key={`${textOf(step.at)}-${String(index)}`}>
                <span className="post-run__tl-t">{textOf(step.at) === '' ? '' : timeOf(textOf(step.at))}</span>
                <span className="post-run__tl-who">{textOf(step.actor)}</span>
                <span className="post-run__tl-what">{textOf(step.name)}</span>
                <span className="post-run__tl-res">{textOf(step.data)}</span>
                <span className="post-run__tl-ms">{msText(step.ms)}</span>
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

      {/* ⑦ 发布：只生成、不真发——渠道走 i18n，时刻按读者时区，结果给手机状态，原因只在失败时出现。
          秒数从状态条挪到这里一行「用时」（原型状态条第二段是发出时刻，不是秒数）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.deliver} resolveText={resolveText}>
        <div className="post-run__rows">
          <Line labelKey={POST_RUN_TEXT.deliver.channel} resolveText={resolveText} value={resolveText(POST_RUN_TEXT.deliver.phoneChannel)} />
          <Line labelKey={POST_RUN_TEXT.deliver.at} resolveText={resolveText} value={delivery?.at === undefined ? '' : timeOf(textOf(delivery.at))} />
          <Line labelKey={POST_RUN_TEXT.deliver.elapsed} resolveText={resolveText} value={secondsText(payload.seconds)} />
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
