import { Fragment, type ReactElement } from 'react'

import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import { postOf } from '../../../../../contracts/postGenerationPost'
import type { WorkLogDetail } from '../../../../../service/intelligence/store/workLogStore'
import { POST_RUN_TEXT } from '../postRunDetail/postRunDetailText'
import {
  ExpandedGroup,
  GroupEmpty,
  Line,
  PREP_LABEL_KEYS,
  PREP_NAMES,
  RawLines,
  Unrecorded,
  actorDisplayOf,
  textOf,
  type Resolve
} from './postGenerationDetailParts'
import { postGenerationStatusSegmentsOf } from './postGenerationStatus'
import '../postRunDetail/postRunDetail.css'

/**
 * 「巳蛇 · 生成帖子」详情页（2026-12-14 界面设计定稿规格，十一棒）。
 *
 * 八块＝阅读顺序，不换位：① 正文（常显）→ 状态条（常显）→ ② 过程 → ③ 判断 → ④ 素材
 * → ⑤ 开工前（12 项定长）→ ⑥ 大纲（六段＋三拍／五段）→ ⑦ 审稿（三次审各一行）→ ⑧ 发布
 * → ⑧附 失败四件（**仅失败单**，语义上不存在就不画）。
 *
 * 规矩：
 * - 组框**始终在**（用户 2026-12-13 拍 A），这一轮没记录就在组内一行「暂无记录」；
 * - 定长项缺了就画「未记录」，行不省；变长项（候选／正文／引句）为空就不画行；
 * - ③④⑥⑦ 批 1 按**棒原文整段**显示，不解析、不改写（契约补齐后再换结构化，规格 §7）；
 * - 本页只读，没有任何动作按钮；角色名只认真名，占位／裸键落「未知角色」（§12.5）。
 */
export type PostGenerationPayload = Readonly<{
  kind?: string
  news?: Readonly<{ itemId?: string; title?: string; url?: string; publishedAt?: string }>
  steps?: readonly Readonly<{ at?: string; actor?: string; name?: string; data?: string; ms?: number; index?: number }>[]
  ok?: boolean
  detail?: string
  seconds?: number
  channel?: string
  delivery?: Readonly<{ state?: string; reason?: string; at?: string }>
  prep?: Readonly<Record<string, string | null>>
  review?: Readonly<{ verdict?: string; reason?: string; rounds?: string }>
  /** 标题独立字段（2026-12-13）：`{title, body}`，详情取这里，不再切正文第一行。 */
  post?: Readonly<{ title?: string; body?: string }>
  members?: readonly string[]
  handover?: string
  judgement?: Readonly<{ state?: string; text?: string; message?: string; fallback?: boolean }>
  fail?: Readonly<{ code?: string; group?: string; step?: string; last?: string }>
}>

/** 审稿三行：第 ⑥／⑧／⑩ 棒（规格 §2 ⑦）。 */
const REVIEW_STAGES = Object.freeze([
  { index: 6, labelKey: POST_RUN_TEXT.reviewStage.card },
  { index: 8, labelKey: POST_RUN_TEXT.reviewStage.draft },
  { index: 10, labelKey: POST_RUN_TEXT.reviewStage.title }
] as const)

const linesOf = (text: string): readonly string[] =>
  text.split('\n').map((line) => line.trim()).filter((line) => line !== '')

/** 原文里以某个词开头的行（行首判据，不猜话里的含义）；没有就给空串。 */
const lineStartingWith = (lines: readonly string[], word: string): string => {
  const hit = lines.find((line) => line.startsWith(word))
  return hit === undefined ? '' : hit.slice(word.length).replace(/^[：:]\s*/u, '').trim() || hit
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
  const msText = (ms: unknown): string => (typeof ms === 'number' && Number.isFinite(ms) ? resolveText(POST_RUN_TEXT.unit.seconds, { count: String(Math.round(ms / 100) / 10) }) : '')
  const secondsText = (seconds: unknown): string => (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? resolveText(POST_RUN_TEXT.unit.seconds, { count: String(Math.round(seconds)) }) : '')
  /** 标题是独立字段：优先读记录里的 `post`，旧记录没有这个键才回落到同一条切法。 */
  const post = payload.post !== undefined
    ? { title: textOf(payload.post.title), body: textOf(payload.post.body) }
    : postOf(payload.steps?.[1]?.data ?? payload.steps?.at(-1)?.data ?? '', payload.steps?.at(-1)?.data ?? '')
  const steps = (payload.steps ?? []).map((step, position) => ({
    ...step,
    /** 老记录没有 `index`：按位置兜底，保证「同一棒改过」那条判据还能用。 */
    i: typeof step.index === 'number' ? step.index : position
  }))
  const news = payload.news ?? {}
  const delivery = payload.delivery
  const failed = status === 'failed'
  const statusLine = postGenerationStatusSegmentsOf(payload, status, resolveText, timeOf)
  const members = payload.members ?? []
  const groupName = textOf((latest.detailRef as Record<string, unknown>).groupName as string)
  const stepDataOf = (index: number): string => textOf(steps.find((step) => step.i === index)?.data)
  const hasStep = (index: number): boolean => steps.some((step) => step.i === index)
  /** 同一棒出现过几次：第二次起行首标「第 N 次」（不新开一组）。 */
  const occurrencesOf = (index: number): number => steps.filter((step) => step.i === index).length
  const outlineLines = linesOf(stepDataOf(5))
  const prepLines = linesOf(textOf(payload.prep?.['逻辑大纲']))
  const outlineSource = outlineLines.length > 0 ? outlineLines : prepLines
  const judgement = payload.judgement
  const prep = payload.prep ?? {}
  const prepValues = PREP_NAMES.map((name) => ({ name, value: textOf(prep[name]) === '' ? (name === '素材' ? textOf(news.title) : '') : textOf(prep[name]) }))
  const anyPrep = prepValues.some((entry) => entry.value !== '')
  const anyReview = hasStep(6) || hasStep(8) || hasStep(10) || payload.review !== undefined
  const anyMaterial = hasStep(1) || textOf(news.title) !== '' || textOf(news.url) !== '' || textOf(news.publishedAt) !== ''
  const anyJudgement = hasStep(0) || textOf(judgement?.text) !== '' || judgement?.state === 'unavailable'

  return (
    /**
     * 根容器必须是 `.post-run`：字号三个变量定义在它上面（`postRunDetail.css:12-15`）。
     * 少了它整页吃抽屉默认大字号——用户 2026-12-13 三次指出的「字体太大」就是这个。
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
            {/* 正文不封顶（用户 2026-12-13「不要有滚动条」）：抽屉自己那条滚动就够了。 */}
            <div className="post-run__post-body" style={{ maxHeight: 'none', overflow: 'visible' }}>{post.body}</div>
          </section>
        )}

      {/* 状态条：三段 span（首词 · 发出时刻 · 手机），失败走 danger。 */}
      <p className="post-run__status" data-tone={statusLine.tone}>
        {statusLine.segments.map((segment, index) => (
          <Fragment key={`${String(index)}-${segment}`}>
            {index === 0 ? null : <span className="post-run__dot" aria-hidden="true">·</span>}
            <span>{segment}</span>
          </Fragment>
        ))}
      </p>

      {/* ② 过程：组头下先三行群信息（群名／成员／交接），再逐棒一行。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.narrative.process} metaText={String(steps.length)} resolveText={resolveText}>
        {steps.length === 0 ? (
          groupName === '' && members.length === 0 && textOf(payload.handover) === ''
            ? <GroupEmpty resolveText={resolveText} />
            : <div className="post-run__rows">
              <Line labelKey={POST_RUN_TEXT.collab.group} resolveText={resolveText} value={groupName} />
              <Line labelKey={POST_RUN_TEXT.collab.members} resolveText={resolveText} value={members.join('、')} />
              <Line labelKey={POST_RUN_TEXT.collab.handover} resolveText={resolveText} value={textOf(payload.handover)} />
            </div>
        ) : (
          <>
            <div className="post-run__rows">
              <Line labelKey={POST_RUN_TEXT.collab.group} resolveText={resolveText} value={groupName} />
              <Line labelKey={POST_RUN_TEXT.collab.members} resolveText={resolveText} value={members.join('、')} />
              <Line labelKey={POST_RUN_TEXT.collab.handover} resolveText={resolveText} value={textOf(payload.handover)} />
            </div>
            <div className="post-run__tl">
              {steps.map((step, position) => {
                const seen = steps.slice(0, position).filter((other) => other.i === step.i).length
                return (
                  <div className="post-run__tl-row" key={`${textOf(step.at)}-${String(position)}`}>
                    {/* 五列与 `.post-run__tl-row` 的网格一一对应（40px 64px 1fr auto 44px）：
                        改稿标记并进步骤名那一格，不再多插一个 span（界面设计 2026-12-14 不签意见 ①）。 */}
                    <span className="post-run__tl-t">{textOf(step.at) === '' ? '' : timeOf(textOf(step.at))}</span>
                    <span className="post-run__tl-who">{actorDisplayOf(textOf(step.actor), members, resolveText)}</span>
                    <span className="post-run__tl-what">
                      {textOf(step.name)}
                      {seen === 0 ? null : ` · ${resolveText(POST_RUN_TEXT.stepAgain, { n: String(seen + 1) })}`}
                    </span>
                    <span className="post-run__tl-res">{textOf(step.data)}</span>
                    <span className="post-run__tl-ms">{msText(step.ms)}</span>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </ExpandedGroup>

      {/* ③ 判断：初判原文（第 ⓪ 棒）＋ 申猴判读（读不到是块级错误＋原因，不放假重试）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.judgement} resolveText={resolveText}>
        {anyJudgement ? (
          <div className="post-run__rows">
            <Line labelKey={POST_RUN_TEXT.judgement.initial} resolveText={resolveText} value={stepDataOf(0)} />
            {judgement?.state === 'unavailable' ? (
              <Line labelKey={POST_RUN_TEXT.judgement.reader} resolveText={resolveText}>
                <>
                  {resolveText(POST_RUN_TEXT.judgement.unavailable)}
                  {textOf(judgement.message) === '' ? null : <span className="post-run__tl-ms">{textOf(judgement.message)}</span>}
                </>
              </Line>
            ) : (
              <Line labelKey={POST_RUN_TEXT.judgement.reader} resolveText={resolveText}>
                <>
                  {textOf(judgement?.text) === '' ? <Unrecorded resolveText={resolveText} /> : textOf(judgement?.text)}
                  {judgement?.fallback === true ? <span className="post-run__tl-ms">{resolveText(POST_RUN_TEXT.judgement.fallback)}</span> : null}
                </>
              </Line>
            )}
          </div>
        ) : <GroupEmpty resolveText={resolveText} />}
      </ExpandedGroup>

      {/* ④ 素材：标题／来源与链接／发布时间三行，明细取苍鳞那一棒原文逐行。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.material} resolveText={resolveText}>
        {anyMaterial ? (
          <div className="post-run__rows">
            <Line labelKey={POST_RUN_TEXT.material.title} resolveText={resolveText} value={textOf(news.title)} />
            {/* 只显示 url：itemId（`item-source:123`）是内部标识，不上屏，也不塞进标题（§12.5）。 */}
            <Line labelKey={POST_RUN_TEXT.material.source} resolveText={resolveText} value={textOf(news.url)} />
            <Line labelKey={POST_RUN_TEXT.material.publishedAt} resolveText={resolveText} value={textOf(news.publishedAt) === '' ? '' : timeOf(textOf(news.publishedAt))} />
            <RawLines text={stepDataOf(1)} />
          </div>
        ) : <GroupEmpty resolveText={resolveText} />}
      </ExpandedGroup>

      {/* ⑤ 开工前：12 行定长、顺序固定，项名走 canonical 名单；缺的逐行「未记录」。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.prep} metaText={String(PREP_NAMES.length)} resolveText={resolveText}>
        {(hasStep(4) || anyPrep) ? (
          <div className="post-run__rows">
            {prepValues.map((entry) => (
              <Line key={entry.name} labelKey={PREP_LABEL_KEYS[entry.name]} resolveText={resolveText} value={entry.value} />
            ))}
          </div>
        ) : <GroupEmpty resolveText={resolveText} />}
      </ExpandedGroup>

      {/* ⑥ 大纲：六段定长（段名由写手原文自带）＋三拍／五段各一行。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.outline} resolveText={resolveText}>
        {hasStep(5) || prepLines.length > 0 ? (
          <div className="post-run__rows">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <Line
                key={`segment-${String(index)}`}
                labelKey={POST_RUN_TEXT.outline.segmentNo}
                labelParams={{ n: String(index + 1) }}
                resolveText={resolveText}
                value={outlineSource[index] ?? ''}
              />
            ))}
            <Line labelKey={POST_RUN_TEXT.outline.beat} resolveText={resolveText} value={lineStartingWith(outlineSource, resolveText(POST_RUN_TEXT.outline.beat))} />
            <Line labelKey={POST_RUN_TEXT.outline.five} resolveText={resolveText} value={lineStartingWith(outlineSource, resolveText(POST_RUN_TEXT.outline.five))} />
          </div>
        ) : <GroupEmpty resolveText={resolveText} />}
      </ExpandedGroup>

      {/* ⑦ 审稿：三次审各一行（审卡与大纲／审正文／审标题），带第几轮。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.review} resolveText={resolveText}>
        {anyReview ? (
          <div className="post-run__rows">
            {REVIEW_STAGES.map((stage) => {
              const text = stepDataOf(stage.index)
              const fallback = stage.index === 10 && text === '' && payload.review !== undefined
                ? [textOf(payload.review.verdict), textOf(payload.review.reason)].filter((part) => part !== '').join(' · ')
                : ''
              const value = text !== '' ? text : fallback
              const round = occurrencesOf(stage.index)
              return (
                <Line key={stage.labelKey} labelKey={stage.labelKey} resolveText={resolveText} value={value}>
                  {value === '' ? undefined : (
                    <>
                      {value}
                      {round > 0 ? <span className="post-run__tl-ms">{resolveText(POST_RUN_TEXT.products.roundN, { n: String(round) })}</span> : null}
                    </>
                  )}
                </Line>
              )
            })}
          </div>
        ) : <GroupEmpty resolveText={resolveText} />}
      </ExpandedGroup>

      {/* ⑧ 发布：渠道／时刻／用时／手机状态（失败原因填进手机那一格）。 */}
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.deliver} resolveText={resolveText}>
        <div className="post-run__rows">
          <Line labelKey={POST_RUN_TEXT.deliver.channel} resolveText={resolveText} value={resolveText(POST_RUN_TEXT.deliver.phoneChannel)} />
          <Line labelKey={POST_RUN_TEXT.deliver.at} resolveText={resolveText} value={delivery?.at === undefined ? '' : timeOf(textOf(delivery.at))} />
          <Line labelKey={POST_RUN_TEXT.deliver.elapsed} resolveText={resolveText} value={secondsText(payload.seconds)} />
          <Line
            labelKey={POST_RUN_TEXT.statusPhone}
            resolveText={resolveText}
            value={delivery?.state === 'sent'
              ? resolveText(POST_RUN_TEXT.phone.ok)
              : delivery?.state === 'failed'
                ? `${resolveText(POST_RUN_TEXT.phoneNotDelivered)}${textOf(delivery.reason) === '' ? '' : `（${textOf(delivery.reason)}）`}`
                : delivery?.state === 'none' ? resolveText(POST_RUN_TEXT.phone.none) : ''}
          />
        </div>
      </ExpandedGroup>

      {/* ⑧附 失败四件：只在失败单出现（语义上不存在就不画，属 A 的例外），四件定长。 */}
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
