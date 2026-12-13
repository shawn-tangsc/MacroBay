import type { ReactElement } from 'react'

/**
 * 「巳蛇 · 生成帖子」新线的详情内容（2026-12-13，用户真机后要求）。
 *
 * 为什么要有它：`zodiac-snake` 那一槽原先无条件挂发稿单的 `PostRunDetailBody`，
 * 它只认 `askbot:` 前缀；新线的 workKey 是 `postgen:`，于是数据在库里、页面上却是
 * 「成稿成功:未投递 · 数据未上报」——全是它的空字段。这里按 workKey 前缀分派，两套互不串。
 *
 * 排版（§12 定的六条）：
 * 1. 结论在最上面：已完成（N 秒）/ 卡住（卡在 X · 第几棒）/ 已结论：不继续 · 理由；
 * 2. 素材：标题 + 来源域名 + 刊发时刻（正文不灌进来，原文在群公告里）；
 * 3. 三棒：时刻 · 角色 · 交了什么（原文分段）· 用时；
 * 4. 手机送达：已送达 / 未送达（原因）；内部标识（itemId / workKey / actorKey）一律不上屏；
 * 5. 分组框始终出现，空组只写一行「暂无记录」；
 * 6. 不新增任何可见元素。
 */
/** 新线的 workKey 前缀（与 `postGenerationWorkflow.ts` 的 `workKeyPrefix` 同一口径）。 */
export const POST_GENERATION_WORK_KEY_PREFIX = 'postgen:'

export type PostGenerationPayload = Readonly<{
  kind?: string
  news?: Readonly<{ itemId?: string; title?: string; url?: string; publishedAt?: string }>
  steps?: readonly Readonly<{ at?: string; actor?: string; data?: string; ms?: number }>[]
  ok?: boolean
  detail?: string
  seconds?: number
  channel?: string
}>

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

const secondsOf = (ms: unknown): string => {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  return `${String(Math.round(ms / 100) / 10)} 秒`
}

/**
 * 顶部结论按**记录的 status** 分四态（2026-12-13 真机：进行中的记录被画成「卡住 · 0 秒」）：
 * ```
 * running   「进行中 · <过程话>」——不给秒数、不给「卡住」（中间版本没有定论）
 * failed    「卡住 · <秒> · 卡在 X（第 N 棒）」
 * succeeded 「已完成 · <秒>」
 * refused   「已结论：不继续 · <理由>」（拒稿是结论不是失败）
 * ```
 * 秒数为 0 或缺失一律不印——「0 秒」是假的精确。
 */
export function postGenerationHeadlineOf(payload: PostGenerationPayload, status?: string): string {
  const seconds = typeof payload.seconds === 'number' && Number.isFinite(payload.seconds) && payload.seconds > 0
    ? `${String(Math.round(payload.seconds))} 秒`
    : ''
  const reason = textOf(payload.detail)
  if (status === 'running') {
    const progress = reason === '' || reason === '通过' ? '' : reason
    return ['进行中', progress].filter((part) => part !== '').join(' · ')
  }
  if (status === 'refused') return ['已结论：不继续', reason].filter((part) => part !== '').join(' · ')
  if (status === 'failed') return ['卡住', seconds, reason].filter((part) => part !== '').join(' · ')
  if (status === 'succeeded') return ['已完成', seconds].filter((part) => part !== '').join(' · ')
  // 不知道状态时不给「卡住/已完成」的定论：只说过程话。
  return reason
}

/**
 * 三棒：每棒一行——标签是「时刻 · 角色 · 用时」，值是这一棒交的原文（多行，按段/分行）。
 * 用户 2026-12-13：点开这条要能看到每一步谁交了什么，不能只是没有标题的几段文字。
 */
export function postGenerationStepsOf(payload: PostGenerationPayload): readonly Readonly<{ head: string; body: string }>[] {
  return (payload.steps ?? []).flatMap((step) => {
    const actor = textOf(step.actor)
    const data = textOf(step.data)
    if (actor === '' && data === '') return []
    const head = [textOf(step.at), actor, secondsOf(step.ms)].filter((part) => part !== '').join(' · ')
    return [{ head, body: data }]
  })
}

/** 来源：只给域名（不上屏完整长链接，也不给内部 id）。 */
export function sourceHostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

export function postGenerationGroupsOf(
  payload: PostGenerationPayload
): readonly Readonly<{ title: string; rows: readonly Readonly<{ label: string; value: string }>[] }>[] {
  const news = payload.news ?? {}
  const title = textOf(news.title)
  const host = sourceHostOf(textOf(news.url))
  const publishedAt = textOf(news.publishedAt)
  const channel = textOf(payload.channel)
  const material = [
    ...(title === '' ? [] : [{ label: '标题', value: title }]),
    ...(host === '' ? [] : [{ label: '来源', value: host }]),
    ...(publishedAt === '' ? [] : [{ label: '刊发时刻', value: publishedAt }])
  ]
  const delivery = channel === '' ? [] : [{ label: '手机', value: channel }]
  const steps = postGenerationStepsOf(payload).map((step) => ({ label: step.head, value: step.body }))
  // 顺序（用户 2026-12-13）：三棒 → 素材 → 手机送达；空组由组件补一行「暂无记录」。
  return [
    { title: '三棒', rows: steps },
    { title: '素材', rows: material },
    { title: '手机送达', rows: delivery }
  ]
}

/** 渲染：结论行 → 三棒（每棒一段）→ 两组「标签：值」；组内空就一行「暂无记录」。 */
export function PostGenerationDetailContent({ payload, emptyLabel, status }: Readonly<{
  payload: PostGenerationPayload
  emptyLabel: string
  /** 记录这一版的 status（running / failed / succeeded / refused）。 */
  status?: string
}>): ReactElement {
  const headline = postGenerationHeadlineOf(payload, status)
  const groups = postGenerationGroupsOf(payload)
  return (
    <div className="zodiac-hall__chief-selftest">
      {headline === '' ? null : <p className="zodiac-hall__chief-selftest-head">{headline}</p>}
      {groups.map((group) => (
        <details key={group.title} className="zodiac-hall__chief-selftest-group">
          <summary>{group.title}</summary>
          {group.rows.length === 0
            ? <p className="zodiac-hall__chief-selftest-empty">{emptyLabel}</p>
            : group.rows.map((row, index) => (
              <p key={`${group.title}-${String(index)}`}>
                <span>{row.label}：</span>
                <span>
                  {row.value.split('\n').map((line, lineIndex) => (
                    <span key={String(lineIndex)}>
                      {lineIndex === 0 ? null : <br />}
                      {line}
                    </span>
                  ))}
                </span>
              </p>
            ))}
        </details>
      ))}
    </div>
  )
}
