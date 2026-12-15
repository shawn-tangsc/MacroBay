import type { ClockCenterFace } from './clockCenterFace'
import { shortMonthDay, displayText } from './clockCardTextFormat'
import type { ClockCardText } from './ClockCard'

/**
 * 中心表盘那几张面：利率路径（平时）、指标面（发布 ±24 小时内）、以及它们的降级形态。
 *
 * 从 `ClockCard.tsx` 搬出来（那个文件撞到 500 行门禁，2026-11-30）：这里只有排版与取值，
 * 没有环、没有角度、没有让位。两条口径写在这里就别再搬：
 * - **每一格先过 `displayText`**：真机上出现过「共识 [object Object]」，把对象打印到界面是最糟的降级；
 * - **三行小字同一档**（`--font-meta` / `--line-meta`，标签弱色、值正文色），放不下就省略，绝不折行。
 */
export function ClockFace({ center, text, policyState, notice }: Readonly<{
  center: ClockCenterFace
  text: ClockCardText
  policyState?: 'disabled' | 'unreadable'
  notice?: Readonly<{ sentence: string; actionLabel?: string; onAction?: () => void }>
}>): React.ReactElement {
  return center.kind === 'metric'
    ? <MetricFace face={center} text={text} />
    : <PolicyFace face={center} text={text}
        {...(policyState === undefined ? {} : { policyState })}
        {...(notice === undefined ? {} : { notice })} />
}

/** 平时的利率路径面（版本一）：档名 + 概率大字 + 会议日 · 天数。 */
function PolicyFace({ face, text, policyState, notice }: Readonly<{
  face: Extract<ClockCenterFace, { kind: 'policy' }>
  text: ClockCardText
  policyState?: 'disabled' | 'unreadable'
  notice?: Readonly<{ sentence: string; actionLabel?: string; onAction?: () => void }>
}>): React.ReactElement {
  const head = <span className="mi-clock__row1"><span className="mi-clock__name">{text.facePath}</span></span>
  if (policyState === 'disabled') {
    return <>{head}
      <p className="mi-clock__sentence">{text.pathDisabled}</p>
      {faceAction(notice?.actionLabel ?? text.enableSource, notice?.onAction)}
    </>
  }
  if (policyState === 'unreadable') {
    // 原因句由宿主给（哪一格没开 / 源自己关着 / 读失败）；没有就不写，不编一句。
    return <>{head}
      <p className="mi-clock__sentence">{text.pathUnreadable}</p>
      {notice === undefined ? null : <span className="mi-clock__sub">{notice.sentence}</span>}
      {faceAction(notice?.actionLabel ?? text.retry, notice?.onAction)}
    </>
  }
  const outcomeName = face.outcome === undefined ? undefined : text.policyOutcomeNames[face.outcome]
  // 档名按主推档生成：hike-25 → 「12 月加息 25bp」。取不到档位就不写这一行，不编一个。
  const lead = outcomeName === undefined || face.meetingDate === undefined ? undefined
    : text.policyOutcomeLead
      .replace('{month}', String(Number(face.meetingDate.slice(5, 7))))
      .replace('{outcome}', outcomeName)
  return <>{head}
    {lead === undefined ? null : <span className="mi-clock__label">{lead}</span>}
    {face.probability === undefined
      ? <p className="mi-clock__sentence">{text.probabilityMissing}</p>
      : <p className="mi-clock__value">{face.probability}</p>}
    {face.meetingDate === undefined || face.daysUntil === undefined ? null : <span className="mi-clock__sub">
      {text.meetingLine.replace('{date}', shortMonthDay(face.meetingDate)).replace('{days}', String(face.daysUntil))}
    </span>}
  </>
}

/** 窗口内的指标面：四态按 42 号文件 §四——有结果 / 未到发布 / 已过时刻无结果 / 该指标读不到。 */
function MetricFace({ face, text }: Readonly<{
  face: Extract<ClockCenterFace, { kind: 'metric' }>
  text: ClockCardText
}>): React.ReactElement {
  const name = text.names[face.nameKey] ?? face.nameKey
  const hours = Math.max(1, Math.round(Math.abs(face.hoursFromNow)))
  const pill = face.phase === 'upcoming' ? text.pillReleasesIn.replace('{hours}', String(hours))
    : face.phase === 'released' ? text.pillHoursAgo.replace('{hours}', String(hours))
      : text.pillOverdue.replace('{hours}', String(hours))
  const head = <span className="mi-clock__row1">
    <span className="mi-clock__name">{name}</span>
    <span className="mi-clock__badge">{pill}</span>
  </span>
  /**
   * 中心每一格都先过 `displayText`（用户 2026-12-04：真机上出现过「共识 [object Object]」）。
   * 取不到显示串就**不画那一行**——把对象打印到界面比不显示糟得多。
   */
  const expected = displayText(face.expected)
  const survey = displayText(face.surveyExpected)
  const previous = displayText(face.previous)
  const result = displayText(face.result)
  const consensus = displayText(face.consensus)
  const delta = displayText(face.delta)
  // 预期、前值、结果全取不到：说这条暂时读不到，不拿别的数顶。
  if (expected === undefined && previous === undefined && result === undefined) {
    return <>{head}<p className="mi-clock__sentence">{text.metricUnreadable.replace('{name}', name)}</p></>
  }
  if (face.phase === 'upcoming') {
    // 两个来源都没有：主句四个字、原因进副行，**不用中心大数字那档字号**（它会把整块撑满）。
    if (expected === undefined) {
      return <>{head}
        <p className="mi-clock__sentence">{text.expectationEmpty}</p>
        <span className="mi-clock__sub">{text.expectationEmptyReason}</span>
      </>
    }
    // 主行标来源（盘口 / 日历源共识）；第四行把共识与前值**合并成一行**（中心固定四行）。
    const label = face.expectedFrom === 'survey' ? text.expectation : text.expectationMarket
    const facts = centerFactsLine({ consensus: survey, previous }, text)
    return <>{head}
      <span className="mi-clock__label">{label}</span>
      <CentreValue value={expected} />
      {facts === undefined ? null : <span className="mi-clock__facts" title={facts}>{facts}</span>}
    </>
  }
  if (face.phase === 'overdue') {
    const facts = centerFactsLine({ previous }, text)
    return <>{head}
      <p className="mi-clock__sentence">{text.waitingResult}</p>
      {facts === undefined ? null : <span className="mi-clock__facts" title={facts}>{facts}</span>}
    </>
  }
  // 已发布：大字是实际值；「高于/低于预期」只在两个值都齐时才写。
  const deltaLine = delta === undefined ? undefined
    : (face.deltaDirection === 'below' ? text.deltaBelow : text.deltaAbove).replace('{delta}', delta)
  const facts = centerFactsLine({ consensus, previous }, text)
  const tail = [deltaLine, facts].filter((part): part is string => part !== undefined).join(' · ')
  return <>{head}
    <span className="mi-clock__label">{text.actualLabel}</span>
    <CentreValue value={result ?? text.waitingResult} />
    {tail === '' ? null : <span className="mi-clock__facts" title={tail}>{tail}</span>}
  </>
}

/**
 * 中心第三行（大数字）：超过 6 个字符就降一档到 `--font-metric-sm`，再长就省略号 + `title`
 * （界面设计 2026-12-04 给的让位规则；不许自造中间档字号）。
 */
function CentreValue({ value }: Readonly<{ value: string }>): React.ReactElement {
  const long = value.length > 6
  return <p className={long ? 'mi-clock__value mi-clock__value--long' : 'mi-clock__value'} title={value}>{value}</p>
}

/** 第四行：共识与前值**合并一行**（只有一部分就只写那一部分；都没有就不画这一行）。 */
function centerFactsLine(input: Readonly<{ consensus?: string | undefined; previous?: string | undefined }>,
  text: ClockCardText): string | undefined {
  if (input.consensus !== undefined && input.previous !== undefined) {
    return text.centerFactsBoth.replace('{consensus}', input.consensus).replace('{previous}', input.previous)
  }
  if (input.consensus !== undefined) return text.centerConsensusOnly.replace('{consensus}', input.consensus)
  if (input.previous !== undefined) return text.centerPrevOnly.replace('{previous}', input.previous)
  return undefined
}


/** 一格只给一个主动作：再试 或 去启用。没有动作通道就不画按钮（不画一个点不动的）。 */
function faceAction(label: string | undefined, onAction: (() => void) | undefined): React.ReactElement | null {
  if (label === undefined || onAction === undefined) return null
  return <button type="button" className="mi-clock__face-action" onClick={onAction}>{label}</button>
}

/** `2026-12-09` → `12–09`：会议日来自政策读数的日期串，不做时区换算（它是「哪一天开会」）。 */
