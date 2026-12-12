import { useEffect, useMemo, useState, type ReactElement } from 'react'

import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { StatusPill, type StatusPillTone } from '@platform/ui/components/status-pill'
import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'

import type { PostRunSource } from '../../../../../contracts/postRunSource'
import type { WorkLogDetail } from '../../../../../service/intelligence/store/workLogStore'
import { createWorkLogClient } from '../../../../shared/ipc/workLogClient'
import { PostRunByline } from './PostRunByline'
import { buildPostRunDetail, type PostRunDetail, type PostRunOutcome } from './postRunDetailModel'
import { POST_RUN_TEXT } from './postRunDetailText'
import { demoPostRunDetail, postRunDemoState, type PostRunDemoState } from './postRunDemo'
import { Row, SubRow, Unrecorded } from './postRunRows'

/**
 * 发稿单的**内容槽**（2026-12-12）：页面级抽屉壳（`TaskDetailDrawer`）负责头像/标题/关闭/Esc，
 * 这里只画这一单的内容——正文、状态条、时间线、四个分组、两种「未记录」。
 *
 * 数据自己取（不在殿的容器里加状态）：`askbot:<requestKey>` 才读帖子库，读不到与没有分开画。
 * 演示数据只在开发构建里、且明确标「演示数据」——生产里一个字节都不会出现。
 */
type Resolve = (key: string, params?: Record<string, string | number>) => string

export type PostRunBodyProps = Readonly<{
  detail: WorkLogDetail
  resolveText: Resolve
  /** 演示态（测试与开发评审用）；不传就按开发开关判断。 */
  demo?: PostRunDemoState | null
}>

const OUTCOME_TONE: Readonly<Record<PostRunOutcome, StatusPillTone>> = Object.freeze({
  ok: 'ok', fail: 'bad', run: 'info', partial: 'warn'
})

const DEMO_LABELS: Readonly<Record<PostRunDemoState, string>> = Object.freeze({
  ok: '成功', run: '进行中', fail: '失败', partial: '数据不全'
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
  const demoAvailable = (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true
  const [demo, setDemo] = useState<PostRunDemoState | null>(envDemo)
  const [source, setSource] = useState<PostRunSource | null>(null)
  const [sourceState, setSourceState] = useState<SourceState>(requestKey === null ? 'empty' : 'loading')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (requestKey === null || demo !== null) return undefined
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
  }, [requestKey, demo, reload])

  const detail: PostRunDetail = demo === null
    ? buildPostRunDetail(props.detail, source)
    : demoPostRunDetail(demo)
  const tone = OUTCOME_TONE[detail.outcome]
  const channel = detail.deliver.channel
  const at = detail.deliver.at
  const retry = detail.deliver.retry

  return (
    <div className="post-run" data-demo={demo === null ? 'false' : 'true'}>
      {demoAvailable ? (
        <div className="post-run__demo-bar">
          <span className="post-run__demo">{text(POST_RUN_TEXT.demo)}</span>
          {(['ok', 'run', 'fail', 'partial'] as const).map((state) => (
            <button
              key={state}
              type="button"
              className="post-run__demo-pick"
              data-active={demo === state ? 'true' : 'false'}
              onClick={() => setDemo(state)}
            >{DEMO_LABELS[state]}</button>
          ))}
          <button
            type="button"
            className="post-run__demo-pick"
            data-active={demo === null ? 'true' : 'false'}
            onClick={() => setDemo(null)}
          >真实数据</button>
        </div>
      ) : null}

      {/* 读不到 = 整块错误态＋重试（不是逐字段画「未记录」：那是「确实没有」的语言）。 */}
      {sourceState === 'unavailable' ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => setReload((value) => value + 1) }}
        />
      ) : null}

      <section className="post-run__post">
        <PostRunByline
          publisherKey={detail.publisherKey}
          post={detail.post}
          send={detail.send}
          phone={detail.phone}
          running={detail.outcome === 'run'}
          deliver={{
            channel: channel.state === 'recorded' ? channel.value : null,
            atIso: at.state === 'recorded' ? at.value : null,
            retry: retry.state === 'recorded' ? retry.value : null
          }}
          showAvatar={false}
          resolveText={text}
          timeOf={timeOf}
        />
        {detail.post === null ? null : (
          <>
            <h2 className="post-run__post-title">{detail.post.title}</h2>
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
      </p>

      <div className="post-run__tl">
        {detail.timeline.length === 0
          ? <p className="post-run__tl-empty">{text(POST_RUN_TEXT.timelineEmpty)}</p>
          : detail.timeline.map((row, index) => (
            <div className="post-run__tl-row" key={`${row.at ?? 'none'}-${index}`}>
              <span className="post-run__tl-t">{row.at === null ? '—' : timeOf(row.at)}</span>
              <span className="post-run__tl-who">{row.who}</span>
              <span className="post-run__tl-what">{row.what}</span>
              <span className="post-run__tl-res">{row.result ?? '—'}</span>
              <span className="post-run__tl-ms">{row.ms ?? '—'}</span>
            </div>
          ))}
      </div>

      <CollapsibleGroup titleKey={POST_RUN_TEXT.group.prep} metaText="13" resolveText={text}>
        <div className="post-run__rows">
          <Row labelKey={POST_RUN_TEXT.prep.material} value={detail.prep.material} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.question} value={detail.prep.question} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.audience} value={detail.prep.audience} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.conduction} value={detail.prep.conduction} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.readings} value={detail.prep.readings.state === 'recorded'
            ? {
              state: 'recorded',
              value: detail.prep.readings.value
                .map((reading) => [reading.metric, `${reading.value}${reading.unit}`, reading.at, reading.source].filter((part) => part !== '').join(' · '))
                .join('\n')
            }
            : detail.prep.readings} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.money} value={detail.prep.money} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.layout} value={detail.prep.layout} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.candidates} value={detail.prep.candidates} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.brief} value={detail.prep.brief} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.args} value={detail.prep.args} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.identity} value={detail.prep.identity} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.prep.mood} value={detail.prep.mood} resolveText={text} />
          {detail.prep.outline.state === 'recorded' ? (
            <SubRow label={text(POST_RUN_TEXT.prep.outline)}>
              {detail.prep.outline.value.chainSteps.map((step) => (
                <span className="post-run__step" key={step.n} data-turn={step.n === 3 ? 'true' : 'false'}>
                  {`${step.n} ${step.step}：${step.text}`}
                </span>
              ))}
              {detail.prep.outline.value.beats === null ? null : (
                <span className="post-run__muted">{text(POST_RUN_TEXT.outline.beatPointers, detail.prep.outline.value.beats)}</span>
              )}
              {detail.prep.outline.value.segments === null ? null : (
                /* 段名可以画，偏移没落库就不写数字：现在 `segments` 是 title/body 两段切分，
                   不是五段（架构师／界面设计 2026-12-12 同判）。 */
                <span className="post-run__muted">
                  {(['title', 'fact', 'angle', 'outlook', 'hook'] as const)
                    .map((key) => text(POST_RUN_TEXT.outline.segment[key]))
                    .join(' · ')}
                </span>
              )}
            </SubRow>
          ) : <Row labelKey={POST_RUN_TEXT.prep.outline} value={detail.prep.outline} resolveText={text} />}
        </div>
      </CollapsibleGroup>

      <CollapsibleGroup titleKey={POST_RUN_TEXT.group.products} metaText="2" resolveText={text}>
        <div className="post-run__rows">
          <div className="post-run__kv">
            <span className="post-run__k">{text(POST_RUN_TEXT.products.review)}</span>
            <span className="post-run__v">
              {detail.products.review.state === 'recorded' ? (
                <>
                  {text(detail.products.review.value.passed ? POST_RUN_TEXT.products.passed : POST_RUN_TEXT.products.rejected)}
                  {detail.products.review.value.conclusion === null ? null : (
                    <><br /><span className="post-run__muted">{detail.products.review.value.conclusion}</span></>
                  )}
                </>
              ) : <Unrecorded kind={detail.products.review.missing} resolveText={text} />}
            </span>
          </div>
          <Row labelKey={POST_RUN_TEXT.products.quotes} value={detail.products.quotes} resolveText={text} />
        </div>
      </CollapsibleGroup>

      <CollapsibleGroup titleKey={POST_RUN_TEXT.group.collab} metaText="3" resolveText={text}>
        <div className="post-run__rows">
          <Row labelKey={POST_RUN_TEXT.collab.group} value={detail.collab.group} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.collab.members} value={detail.collab.members} resolveText={text} />
          <Row labelKey={POST_RUN_TEXT.collab.handover} value={detail.collab.handover} resolveText={text} />
        </div>
      </CollapsibleGroup>

      <CollapsibleGroup titleKey={POST_RUN_TEXT.group.deliver} metaText="5" resolveText={text}>
        <div className="post-run__rows">
          <Row labelKey={POST_RUN_TEXT.deliver.channel} value={channel} resolveText={text} />
          <div className="post-run__kv">
            <span className="post-run__k">{text(POST_RUN_TEXT.deliver.at)}</span>
            <span className="post-run__v">
              {at.state === 'recorded' ? timeOf(at.value) : <Unrecorded kind={at.missing} resolveText={text} />}
            </span>
          </div>
          <Row labelKey={POST_RUN_TEXT.deliver.idem} value={detail.deliver.idem} resolveText={text} />
          <div className="post-run__kv">
            <span className="post-run__k">{text(POST_RUN_TEXT.deliver.retry)}</span>
            <span className="post-run__v">
              {retry.state === 'recorded' ? String(retry.value) : <Unrecorded kind={retry.missing} resolveText={text} />}
            </span>
          </div>
          <Row labelKey={POST_RUN_TEXT.deliver.messageId} value={detail.deliver.messageId} resolveText={text} />
        </div>
      </CollapsibleGroup>

      {detail.failure === null ? null : (
        <CollapsibleGroup titleKey={POST_RUN_TEXT.group.fail} metaText="4" resolveText={text}>
          <div className="post-run__rows">
            <Row labelKey={POST_RUN_TEXT.fail.code} value={detail.failure.code} resolveText={text} />
            <Row labelKey={POST_RUN_TEXT.fail.group} value={detail.failure.group} resolveText={text} />
            <Row labelKey={POST_RUN_TEXT.fail.step} value={detail.failure.step} resolveText={text} />
            <Row labelKey={POST_RUN_TEXT.fail.last} value={detail.failure.last} resolveText={text} />
          </div>
        </CollapsibleGroup>
      )}
    </div>
  )
}
