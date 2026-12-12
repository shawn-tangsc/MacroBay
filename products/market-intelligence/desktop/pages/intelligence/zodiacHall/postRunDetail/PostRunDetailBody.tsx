import { Send } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import type { PostRunSource } from '../../../../../contracts/postRunSource'
import type { WorkLogDetail } from '../../../../../service/intelligence/store/workLogStore'
import { createWorkLogClient } from '../../../../shared/ipc/workLogClient'
import { PostRunCopyButton } from './PostRunCopy'
import { buildPostRunDetail, type PostRunDetail, type PostRunOutcome, type Value } from './postRunDetailModel'
import { POST_RUN_TEXT } from './postRunDetailText'
import { demoPostRunDetail, postRunDemoState, type PostRunDemoState } from './postRunDemo'

import './postRunDetail.css'

/**
 * 发稿单的**内容槽**（2026-12-12）：页面级抽屉壳（`TaskDetailDrawer`）负责头、关闭、Esc，
 * 这里只画内容。
 *
 * **DOM 与 CSS 照抄用户桌面那份 `演示-大纲已填.html`**（用户 2026-12-12：静态页已经做好了，
 * 实现只做一件事——把假数据换成真数据）。class 名与层级同原型：`.post`／`.status`／`.tl2s`／
 * `.grp`／`.kv2`；研判段用原型 `.teaser` 的形状。允许的偏差只有三类，逐处标注在 CSS 里：
 * 颜色走平台 token、标题字重 600→500、研判段是原型没有的（用 teaser 形状拼）。
 *
 * 数据自己取（不在殿容器里加状态）：`askbot:<requestKey>` 才读帖子库；读不到与没有分开画。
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

const OUTCOME_TONE: Readonly<Record<PostRunOutcome, string>> = Object.freeze({
  ok: 'ok', fail: 'bad', run: 'info', partial: 'warn'
})

type SourceState = 'loading' | 'ready' | 'empty' | 'unavailable'

function isRecorded(value: Readonly<{ state: 'recorded' | 'missing' }>): boolean {
  return value.state === 'recorded'
}

/** 原型 `.fold` 的头 + 体：整块是按钮，展开只看 data-open（DOM 与原型一致）。 */
function Grp(input: Readonly<{ title: string; count: number; children: ReactNode }>): ReactElement {
  const [open, setOpen] = useState(false)
  return (
    <div className="grp" data-open={open ? 'true' : 'false'}>
      <button type="button" className="grp__h" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span>{input.title}</span>
        {/* 数字＝组里实际有内容的条数；一条都没有就不显示（用户 2026-12-12）。 */}
        {input.count === 0 ? null : <span className="grp__n">{input.count}</span>}
        <span className="grp__chev" aria-hidden="true">›</span>
      </button>
      <div className="grp__b">{input.children}</div>
    </div>
  )
}

/** 一行「标签：值」（原型 .kv2）；没有值就整行不画（用户 2026-12-12）。 */
function Kv(input: Readonly<{ label: string; value: Value<string>; resolveText: Resolve }>): ReactElement | null {
  if (input.value.state !== 'recorded') return null
  return (
    <div className="kv2">
      <span>{input.label}</span>
      <span>{input.value.value}</span>
    </div>
  )
}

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
  const prep = detail.prep
  const prepAny = [prep.material, prep.question, prep.audience, prep.conduction, prep.readings,
    prep.money, prep.layout, prep.candidates, prep.brief, prep.args, prep.identity, prep.mood, prep.outline].some(isRecorded)
  const productsAny = [detail.products.review, detail.products.reviewRounds, detail.products.quotes,
    detail.products.premises, detail.products.choice, detail.products.reviewOriginal].some(isRecorded)
  const collabAny = [detail.collab.group, detail.collab.members, detail.collab.handover].some(isRecorded)
  const deliverAny = [detail.deliver.channel, detail.deliver.at, detail.deliver.idem, detail.deliver.retry, detail.deliver.messageId].some(isRecorded)
  const failAny = detail.failure !== null && [detail.failure.code, detail.failure.group, detail.failure.step, detail.failure.last].some(isRecorded)
  const anyGroup = prepAny || productsAny || collabAny || deliverAny || failAny
  const readingsText: Value<string> = prep.readings.state === 'recorded'
    ? {
      state: 'recorded',
      value: prep.readings.value
        .map((reading) => [reading.metric, `${reading.value}${reading.unit}`, reading.at, reading.source].filter((part) => part !== '').join(' · '))
        .join('\n')
    }
    : prep.readings
  // 分组头数字＝**实际有内容的条数**，不是固定字段数；0 不显示（用户 2026-12-12）。
  const prepCount = [prep.material, prep.question, prep.audience, prep.conduction, prep.readings,
    prep.money, prep.layout, prep.candidates, prep.brief, prep.args, prep.identity, prep.mood, prep.outline].filter(isRecorded).length
  const productsCount = [detail.products.review, detail.products.reviewRounds, detail.products.quotes,
    detail.products.premises, detail.products.choice, detail.products.reviewOriginal].filter(isRecorded).length
  const collabCount = [detail.collab.group, detail.collab.members, detail.collab.handover].filter(isRecorded).length
  const deliverCount = [detail.deliver.channel, detail.deliver.at, detail.deliver.idem, detail.deliver.retry, detail.deliver.messageId].filter(isRecorded).length
  const failCount = detail.failure === null ? 0 : [detail.failure.code, detail.failure.group, detail.failure.step, detail.failure.last].filter(isRecorded).length
  const emptyNote = <p className="empty">{text(POST_RUN_TEXT.emptyGroup)}</p>

  return (
    <>
      {sourceState === 'unavailable' ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => setReload((value) => value + 1) }}
        />
      ) : null}

      {/* 研判段（内容顺序按用户：判断 → 凭什么 → 传到钱 → 钱怎么办）；没有数据整段不画。 */}
      {detail.judgment.state === 'recorded' ? (
        <section className="blk">
          <h3 className="blk__h">{text(POST_RUN_TEXT.narrative.judgment)}</h3>
          <p className="blk__lead">{detail.judgment.value}</p>
        </section>
      ) : null}
      {detail.arguments.state === 'recorded' ? (
        <section className="blk">
          <h3 className="blk__h">{text(POST_RUN_TEXT.narrative.why)}</h3>
          {detail.arguments.value.map((line) => (
            <div className="arg" key={line.n}>
              <span className="arg__n">{line.n}</span>
              <span>{line.text}</span>
              {line.basis === '' ? null : <span className="arg__b">{line.basis}</span>}
            </div>
          ))}
        </section>
      ) : null}
      {prep.conduction.state === 'recorded' ? (
        <section className="blk">
          <h3 className="blk__h">{text(POST_RUN_TEXT.narrative.transmit)}</h3>
          <p className="blk__p">{prep.conduction.value}</p>
        </section>
      ) : null}
      {/* 「什么情况下这个判断错」：库里还没有对应字段时整段不渲染（2026-12-12 用户定，不编）。 */}
      {prep.money.state === 'recorded' ? (
        <section className="blk">
          <h3 className="blk__h">{text(POST_RUN_TEXT.narrative.money)}</h3>
          <p className="blk__p">{prep.money.value}</p>
        </section>
      ) : null}

      {/* 帖子块（原型 .post）：标题行最右＝发布（禁用，动作未接）＋复制。 */}
      {detail.post === null ? null : (
        <div className="post">
          <div className="post__title-row">
            <h2 className="post__title">{detail.post.title}</h2>
            <span className="post__actions">
              <IconButton
                icon={Send}
                size="sm"
                ariaLabelKey={POST_RUN_TEXT.action.publish}
                resolveText={text}
                disabled
                onSelect={() => undefined}
              />
              <PostRunCopyButton post={detail.post} resolveText={text} />
            </span>
          </div>
          <div className="post__body">{detail.post.text}</div>
        </div>
      )}

      {/* 状态条（原型 .status）：首词 accent 600；附注 muted。 */}
      {/* 状态条：进行中只说「进行中」——还没走到投递，「手机 未投递」这种判断在跑时没有意义（2026-12-13）。 */}
      <div className="status" data-tone={OUTCOME_TONE[detail.outcome]}>
        <span className="status__st">{text(POST_RUN_TEXT.outcome[detail.outcome])}</span>
        {detail.outcome === 'run' ? null : (
          <>
            <span className="status__dot">·</span>
            <span>{text(POST_RUN_TEXT.send[detail.send])}</span>
            <span className="status__dot">·</span>
            <span>{`${text(POST_RUN_TEXT.statusPhone)} ${text(POST_RUN_TEXT.phone[detail.phone])}`}</span>
            {detail.conflict ? (
              <>
                <span className="status__dot">·</span>
                <span className="muted">{text(POST_RUN_TEXT.conflict)}</span>
              </>
            ) : null}
          </>
        )}
      </div>

      {/* 时间线（原型 .tl2s / .tl2）：正文下、分组上；没有记录就不画。 */}
      {detail.timeline.length === 0 ? null : (
        <div className="tl2s">
          {detail.timeline.map((row, index) => (
            <div className="tl2" key={`${row.at ?? 'none'}-${index}`}>
              <span className="tl2__t">{row.at === null ? '—' : timeOf(row.at)}</span>
              <span className="tl2__w">{row.who === '' ? '—' : row.who}</span>
              <span className="tl2__s">{row.what}</span>
              <span className="tl2__r">{row.result ?? '—'}</span>
              <span className="tl2__ms">{row.ms ?? '—'}</span>
            </div>
          ))}
        </div>
      )}

      {/* 进行中且还没有任何步骤/开工卡：中性说一句「还在跑」，绝不说「数据未上报」。
          发布与投递那组的幂等键在跑时没有意义，这一屏先不画它。 */}
      {detail.outcome === 'run' && detail.timeline.length === 0 && !prepAny && !productsAny ? (
        <p className="not-reported">{text(POST_RUN_TEXT.runningNoSteps)}</p>
      ) : detail.post === null && detail.timeline.length === 0 && !anyGroup ? (
        <p className="not-reported">{text(POST_RUN_TEXT.notReported)}</p>
      ) : (
        <>
          <Grp title={text(POST_RUN_TEXT.group.prep)} count={prepCount}>
            {prepAny ? null : emptyNote}
            <Kv label={text(POST_RUN_TEXT.prep.material)} value={prep.material} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.question)} value={prep.question} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.audience)} value={prep.audience} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.conduction)} value={prep.conduction} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.readings)} value={readingsText} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.money)} value={prep.money} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.layout)} value={prep.layout} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.candidates)} value={prep.candidates} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.brief)} value={prep.brief} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.args)} value={prep.args} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.identity)} value={prep.identity} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.prep.mood)} value={prep.mood} resolveText={text} />
            {prep.outline.state === 'recorded' ? (
              <div className="kv2">
                <span>{text(POST_RUN_TEXT.prep.outline)}</span>
                <span>
                  {prep.outline.value.chainSteps.map((step) => (
                    <span key={step.n} style={{ display: 'block' }} data-turn={step.n === 3 ? 'true' : undefined}>
                      {`${step.n} ${step.step}：${step.text}`}
                    </span>
                  ))}
                  {prep.outline.value.beats === null ? null : (
                    <span className="muted" style={{ display: 'block' }}>
                      {text(POST_RUN_TEXT.outline.beatPointers, prep.outline.value.beats)}
                    </span>
                  )}
                </span>
              </div>
            ) : null}
          </Grp>

          <Grp title={text(POST_RUN_TEXT.group.products)} count={productsCount}>
            {productsAny ? null : emptyNote}
            {detail.products.review.state === 'recorded' ? (
              <div className="kv2">
                <span>{text(POST_RUN_TEXT.products.review)}</span>
                <span>
                  {text(detail.products.review.value.passed ? POST_RUN_TEXT.products.passed : POST_RUN_TEXT.products.rejected)}
                  {detail.products.review.value.conclusion === null ? null : (
                    <><br /><span className="muted">{detail.products.review.value.conclusion}</span></>
                  )}
                </span>
              </div>
            ) : null}
            {detail.products.reviewRounds.state === 'recorded' ? (
              <div className="kv2">
                <span>{text(POST_RUN_TEXT.products.reviewRound)}</span>
                <span>
                  {detail.products.reviewRounds.value === 0
                    ? text(POST_RUN_TEXT.products.oncePassed)
                    : text(POST_RUN_TEXT.products.roundN, { n: detail.products.reviewRounds.value })}
                  {detail.products.review.state === 'recorded' && detail.products.review.value.conclusion !== null
                    ? ` · ${detail.products.review.value.conclusion}`
                    : null}
                </span>
              </div>
            ) : null}
            <Kv label={text(POST_RUN_TEXT.products.premise)} value={detail.products.premises} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.products.choice)} value={detail.products.choice} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.products.reviewOriginal)} value={detail.products.reviewOriginal} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.products.quotes)} value={detail.products.quotes} resolveText={text} />
          </Grp>

          <Grp title={text(POST_RUN_TEXT.group.collab)} count={collabCount}>
            {collabAny ? null : emptyNote}
            <Kv label={text(POST_RUN_TEXT.collab.group)} value={detail.collab.group} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.collab.members)} value={detail.collab.members} resolveText={text} />
            <Kv label={text(POST_RUN_TEXT.collab.handover)} value={detail.collab.handover} resolveText={text} />
          </Grp>

          <Grp title={text(POST_RUN_TEXT.group.deliver)} count={deliverCount}>
            {deliverAny ? null : emptyNote}
            <Kv label={text(POST_RUN_TEXT.deliver.channel)} value={detail.deliver.channel} resolveText={text} />
            {detail.deliver.at.state === 'recorded' ? (
              <div className="kv2">
                <span>{text(POST_RUN_TEXT.deliver.at)}</span>
                <span>{timeOf(detail.deliver.at.value)}</span>
              </div>
            ) : null}
            <Kv label={text(POST_RUN_TEXT.deliver.idem)} value={detail.deliver.idem} resolveText={text} />
            {detail.deliver.retry.state === 'recorded' ? (
              <div className="kv2">
                <span>{text(POST_RUN_TEXT.deliver.retry)}</span>
                <span>{String(detail.deliver.retry.value)}</span>
              </div>
            ) : null}
            <Kv label={text(POST_RUN_TEXT.deliver.messageId)} value={detail.deliver.messageId} resolveText={text} />
          </Grp>

          {failAny && detail.failure !== null ? (
            <Grp title={text(POST_RUN_TEXT.group.fail)} count={failCount}>
              <Kv label={text(POST_RUN_TEXT.fail.code)} value={detail.failure.code} resolveText={text} />
              <Kv label={text(POST_RUN_TEXT.fail.group)} value={detail.failure.group} resolveText={text} />
              <Kv label={text(POST_RUN_TEXT.fail.step)} value={detail.failure.step} resolveText={text} />
              <Kv label={text(POST_RUN_TEXT.fail.last)} value={detail.failure.last} resolveText={text} />
            </Grp>
          ) : null}
        </>
      )}
    </>
  )
}
