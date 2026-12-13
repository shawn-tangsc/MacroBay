import { Button } from 'antd'
import { useEffect, useMemo, useState, type ReactElement } from 'react'

import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { StatusPill, type StatusPillTone } from '@platform/ui/components/status-pill'
import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'

import type { PostRunSource } from '../../../../../contracts/postRunSource'
import type { WorkLogDetail } from '../../../../../service/intelligence/store/workLogStore'
import { createWorkLogClient } from '../../../../shared/ipc/workLogClient'
import { PostRunCopyButton } from './PostRunCopy'
import { buildPostRunDetail, type PostRunDetail, type PostRunOutcome } from './postRunDetailModel'
import { POST_RUN_TEXT } from './postRunDetailText'
import { demoPostRunDetail, postRunDemoState, type PostRunDemoState } from './postRunDemo'
import { Row, SubRow } from './postRunRows'

/**
 * 发稿单的**内容槽**（2026-12-12）：页面级抽屉壳（`TaskDetailDrawer`）负责头像/标题/关闭/Esc，
 * 这里只画这一单的内容——正文、状态条、时间线、四个分组、两种「未记录」。
 *
 * 数据自己取（不在殿的容器里加状态）：`askbot:<requestKey>` 才读帖子库，读不到与没有分开画。
 * 演示数据只在开发构建里（开关决定）；屏幕上**不显示任何演示提示**（用户 2026-12-12），生产里一个字节都不会出现。
 */
type Resolve = (key: string, params?: Record<string, string | number>) => string

export type PostRunBodyProps = Readonly<{
  detail: WorkLogDetail
  resolveText: Resolve
  /** 演示态（测试与开发评审用）；不传就按开发开关判断。 */
  demo?: PostRunDemoState | null
  /**
   * 直接喂一份帖子记录（测试/嵌入方）；不传就按 requestKey 自己读。
   * 传 `null` ＝帖库没有这一单（和「读不到」是两回事）。
   */
  source?: PostRunSource | null
}>

const OUTCOME_TONE: Readonly<Record<PostRunOutcome, StatusPillTone>> = Object.freeze({
  ok: 'ok', fail: 'bad', run: 'info', partial: 'warn'
})


type SourceState = 'loading' | 'ready' | 'empty' | 'unavailable'

export function PostRunDetailBody(props: PostRunBodyProps): ReactElement {
  const text = props.resolveText
  const timeZone = useShellTimeZone()
  const timeOf = useMemo(() => (iso: string): string => {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return iso
    return formatShellClock(iso, { timeZone }) ?? iso
  }, [timeZone])

  const requestKey = props.detail.workKey.startsWith('askbot:') ? props.detail.workKey.slice('askbot:'.length) : null
  const envDemo = props.demo === undefined ? postRunDemoState(globalThis.location?.search, globalThis.localStorage) : props.demo
  const [demo] = useState<PostRunDemoState | null>(envDemo)
  const injected = props.source !== undefined
  const [source, setSource] = useState<PostRunSource | null>(props.source ?? null)
  const [sourceState, setSourceState] = useState<SourceState>(injected
    ? (props.source === null ? 'empty' : 'ready')
    : (requestKey === null ? 'empty' : 'loading'))
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (injected || requestKey === null || demo !== null) return undefined
    let alive = true
    setSourceState('loading')
    createWorkLogClient().postRunSource(requestKey)
      .then((next) => {
        if (!alive) return
        setSource(next)
        setSourceState(next === null ? 'empty' : 'ready')
      })
      .catch(() => { if (alive) { setSource(null); setSourceState('unavailable') } })
    return () => { alive = false }
  }, [requestKey, demo, reload, injected])

  const detail: PostRunDetail = demo === null
    ? buildPostRunDetail(props.detail, source)
    : demoPostRunDetail(demo)
  const tone = OUTCOME_TONE[detail.outcome]
  const channel = detail.deliver.channel
  const at = detail.deliver.at
  const retry = detail.deliver.retry

  // 一条记录都没有就别摆一屏「未记录」：先判断每组有没有可显示的内容，再决定画什么。
  const prep = detail.prep
  const prepAny = [prep.material, prep.question, prep.audience, prep.conduction, prep.readings,
    prep.money, prep.layout, prep.candidates, prep.brief, prep.args, prep.identity, prep.mood, prep.outline]
    .some((value) => value.state === 'recorded')
  const productsAny = detail.products.review.state === 'recorded' || detail.products.quotes.state === 'recorded'
  const collabAny = [detail.collab.group, detail.collab.members, detail.collab.handover]
    .some((value) => value.state === 'recorded')
  const deliverAny = [channel, at, detail.deliver.idem, retry, detail.deliver.messageId]
    .some((value) => value.state === 'recorded')
  const failAny = detail.failure !== null && [detail.failure.code, detail.failure.group, detail.failure.step, detail.failure.last]
    .some((value) => value.state === 'recorded')
  const anyGroup = prepAny || productsAny || collabAny || deliverAny || failAny

  return (
    <div className="post-run" data-demo={demo === null ? 'false' : 'true'}>

      {/* 读不到 = 整块错误态＋重试（不是逐字段画「未记录」：那是「确实没有」的语言）。 */}
      {sourceState === 'unavailable' ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => setReload((value) => value + 1) }}
        />
      ) : null}

      {/* 叙事版 v2（用户 2026-12-12 点头）：判断 → 凭什么 → 传到钱 → 我错 → 钱怎么办 → 这帖 → 过程。
          没有数据的段整段不出现；屏上不出现内部字段名。 */}
      {detail.judgment.state === 'recorded' ? (
        <section className="post-run__story">
          <h3 className="post-run__story-h">{text(POST_RUN_TEXT.narrative.judgment)}</h3>
          <p className="post-run__story-lead">{detail.judgment.value}</p>
        </section>
      ) : null}
      {detail.arguments.state === 'recorded' ? (
        <section className="post-run__story">
          <h3 className="post-run__story-h">{text(POST_RUN_TEXT.narrative.why)}</h3>
          <ol className="post-run__why">
            {detail.arguments.value.map((line) => (
              <li key={line.n}>
                <span className="post-run__why-n">{line.n}</span>
                <span className="post-run__why-t">{line.text}</span>
                {line.basis === '' ? null : <span className="post-run__muted">{line.basis}</span>}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      {detail.prep.conduction.state === 'recorded' ? (
        <section className="post-run__story">
          <h3 className="post-run__story-h">{text(POST_RUN_TEXT.narrative.transmit)}</h3>
          <p className="post-run__story-text">{detail.prep.conduction.value}</p>
        </section>
      ) : null}
      {/*
        「什么情况下这个判断错」这一段：库里还没有对应字段时**整段不渲染**（2026-12-12 用户定，不编）。
        字段落库后在这里加一段即可，别当成漏项。
      */}
      {detail.prep.money.state === 'recorded' ? (
        <section className="post-run__story">
          <h3 className="post-run__story-h">{text(POST_RUN_TEXT.narrative.money)}</h3>
          <p className="post-run__story-text">{detail.prep.money.value}</p>
        </section>
      ) : null}

      {detail.post === null ? null : (
        <section className="post-run__story">
          <h3 className="post-run__story-h">{text(POST_RUN_TEXT.narrative.post)}</h3>
        </section>
      )}
      <section className="post-run__post">
        {detail.post === null ? null : (
          <>
            {/* 标题行最右：发布（动作未接，先禁用）＋复制（2026-12-12 用户定）。 */}
            <div className="post-run__title-row">
              <h2 className="post-run__post-title">{detail.post.title}</h2>
              <span className="post-run__title-actions">
                <Button size="small" autoInsertSpace={false} className="post-run__publish" disabled title={text(POST_RUN_TEXT.action.publishHint)}>
                  {text(POST_RUN_TEXT.action.publish)}
                </Button>
                <PostRunCopyButton post={detail.post} resolveText={text} />
              </span>
            </div>
            <div className="post-run__post-body">{detail.post.text}</div>
          </>
        )}
      </section>

      <p className="post-run__status" data-tone={tone}>
        <span>{text(POST_RUN_TEXT.outcome[detail.outcome])}</span>
        <span className="post-run__dot" aria-hidden="true">·</span>
        <span>{text(POST_RUN_TEXT.send[detail.send])}</span>
        <span className="post-run__dot" aria-hidden="true">·</span>
        <span>{`${text(POST_RUN_TEXT.statusPhone)} ${text(POST_RUN_TEXT.phone[detail.phone])}`}</span>
        {detail.conflict ? (
          <>
            <span className="post-run__dot" aria-hidden="true">·</span>
            <span className="post-run__muted">{text(POST_RUN_TEXT.conflict)}</span>
          </>
        ) : null}
      </p>

      {/* 整单连正文都没有的极端情况：只说一句「数据未上报」，不列一排空组（用户 2026-12-12）。 */}
      {detail.post === null && detail.timeline.length === 0 && !anyGroup ? (
        <p className="post-run__not-reported">{text(POST_RUN_TEXT.notReported)}</p>
      ) : (
        <>
          {/* 过程：折叠框始终在；没记就展开一行「暂无记录」，不许整块消失。 */}
          <CollapsibleGroup titleKey={POST_RUN_TEXT.narrative.process} metaText={String(detail.timeline.length)} resolveText={text}>
            {detail.timeline.length === 0 ? (
              <p className="post-run__empty">{text(POST_RUN_TEXT.emptyGroup)}</p>
            ) : (
              <div className="post-run__tl">
                {detail.timeline.map((row, index) => (
                  <div className="post-run__tl-row" key={`${row.at ?? 'none'}-${index}`}>
                    <span className="post-run__tl-t">{row.at === null ? '—' : timeOf(row.at)}</span>
                    <span className="post-run__tl-who">{row.who}</span>
                    <span className="post-run__tl-what">{row.what}</span>
                    <span className="post-run__tl-res">{row.result ?? '—'}</span>
                    <span className="post-run__tl-ms">{row.ms ?? '—'}</span>
                  </div>
                ))}
              </div>
            )}
          </CollapsibleGroup>

          <CollapsibleGroup titleKey={POST_RUN_TEXT.group.prep} metaText="13" resolveText={text}>
            <div className="post-run__rows">
              {prepAny ? null : <p className="post-run__empty">{text(POST_RUN_TEXT.emptyGroup)}</p>}
              <Row labelKey={POST_RUN_TEXT.prep.material} value={prep.material} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.question} value={prep.question} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.audience} value={prep.audience} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.conduction} value={prep.conduction} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.readings} value={prep.readings.state === 'recorded'
                ? {
                  state: 'recorded',
                  value: prep.readings.value
                    .map((reading) => [reading.metric, `${reading.value}${reading.unit}`, reading.at, reading.source].filter((part) => part !== '').join(' · '))
                    .join('\n')
                }
                : prep.readings} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.money} value={prep.money} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.layout} value={prep.layout} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.candidates} value={prep.candidates} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.brief} value={prep.brief} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.args} value={prep.args} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.identity} value={prep.identity} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.prep.mood} value={prep.mood} resolveText={text} />
              {prep.outline.state === 'recorded' ? (
                <SubRow label={text(POST_RUN_TEXT.prep.outline)}>
                  {prep.outline.value.chainSteps.map((step) => (
                    <span className="post-run__step" key={step.n} data-turn={step.n === 3 ? 'true' : 'false'}>
                      {`${step.n} ${step.step}：${step.text}`}
                    </span>
                  ))}
                  {prep.outline.value.beats === null ? null : (
                    <span className="post-run__muted">{text(POST_RUN_TEXT.outline.beatPointers, prep.outline.value.beats)}</span>
                  )}
                  {prep.outline.value.segments === null ? null : (
                    <span className="post-run__muted">
                      {(['title', 'fact', 'angle', 'outlook', 'hook'] as const)
                        .map((key) => text(POST_RUN_TEXT.outline.segment[key]))
                        .join(' · ')}
                    </span>
                  )}
                </SubRow>
              ) : null}
            </div>
          </CollapsibleGroup>

          <CollapsibleGroup titleKey={POST_RUN_TEXT.group.products} metaText="2" resolveText={text}>
            <div className="post-run__rows">
              {productsAny ? null : <p className="post-run__empty">{text(POST_RUN_TEXT.emptyGroup)}</p>}
              {detail.products.review.state === 'recorded' ? (
                <div className="post-run__kv">
                  <span className="post-run__k">{text(POST_RUN_TEXT.products.review)}</span>
                  <span className="post-run__v">
                    {text(detail.products.review.value.passed ? POST_RUN_TEXT.products.passed : POST_RUN_TEXT.products.rejected)}
                    {detail.products.review.value.conclusion === null ? null : (
                      <><br /><span className="post-run__muted">{detail.products.review.value.conclusion}</span></>
                    )}
                  </span>
                </div>
              ) : null}
              <Row labelKey={POST_RUN_TEXT.products.quotes} value={detail.products.quotes} resolveText={text} />
            </div>
          </CollapsibleGroup>

          <CollapsibleGroup titleKey={POST_RUN_TEXT.group.collab} metaText="3" resolveText={text}>
            <div className="post-run__rows">
              {collabAny ? null : <p className="post-run__empty">{text(POST_RUN_TEXT.emptyGroup)}</p>}
              <Row labelKey={POST_RUN_TEXT.collab.group} value={detail.collab.group} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.collab.members} value={detail.collab.members} resolveText={text} />
              <Row labelKey={POST_RUN_TEXT.collab.handover} value={detail.collab.handover} resolveText={text} />
            </div>
          </CollapsibleGroup>

          <CollapsibleGroup titleKey={POST_RUN_TEXT.group.deliver} metaText="5" resolveText={text}>
            <div className="post-run__rows">
              {deliverAny ? null : <p className="post-run__empty">{text(POST_RUN_TEXT.emptyGroup)}</p>}
              <Row labelKey={POST_RUN_TEXT.deliver.channel} value={channel} resolveText={text} />
              {at.state === 'recorded' ? (
                <div className="post-run__kv">
                  <span className="post-run__k">{text(POST_RUN_TEXT.deliver.at)}</span>
                  <span className="post-run__v">{timeOf(at.value)}</span>
                </div>
              ) : null}
              <Row labelKey={POST_RUN_TEXT.deliver.idem} value={detail.deliver.idem} resolveText={text} />
              {retry.state === 'recorded' ? (
                <div className="post-run__kv">
                  <span className="post-run__k">{text(POST_RUN_TEXT.deliver.retry)}</span>
                  <span className="post-run__v">{String(retry.value)}</span>
                </div>
              ) : null}
              <Row labelKey={POST_RUN_TEXT.deliver.messageId} value={detail.deliver.messageId} resolveText={text} />
            </div>
          </CollapsibleGroup>

          {failAny && detail.failure !== null ? (
            <CollapsibleGroup titleKey={POST_RUN_TEXT.group.fail} metaText="4" resolveText={text}>
              <div className="post-run__rows">
                <Row labelKey={POST_RUN_TEXT.fail.code} value={detail.failure.code} resolveText={text} />
                <Row labelKey={POST_RUN_TEXT.fail.group} value={detail.failure.group} resolveText={text} />
                <Row labelKey={POST_RUN_TEXT.fail.step} value={detail.failure.step} resolveText={text} />
                <Row labelKey={POST_RUN_TEXT.fail.last} value={detail.failure.last} resolveText={text} />
              </div>
            </CollapsibleGroup>
          ) : null}
        </>
      )}
    </div>
  )
}
