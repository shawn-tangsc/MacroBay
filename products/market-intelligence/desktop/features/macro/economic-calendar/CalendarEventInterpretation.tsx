import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { Sparkles } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import type { MacroCalendarInterpretationView } from '../../../../contracts/macro/economicCalendarQueryContracts'
import type { EconomicCalendarText } from './economicCalendarText'

/**
 * 事件详情里的「AI 解读」：**一行状态 + 一颗行尾触发**（用户 2026-12-13；Chief 定形态 A）。
 *
 * 以前的形态只有「打开就自动生成一次」这一条路：没稿时整块不出现，读者既看不到「还没生成」，
 * 也点不了；失败时又冒出一个与别处不同形的按钮。现在拆成两层：
 *
 * - **那一行**（与「市场预期」「公布值」同一套标签/值排版）：标签「AI 解读」+ 状态值
 *   （未生成 / 生成中 / 已出稿 / 失败原因人话），行尾一颗 `IconButton` sm 22，与那两行同槽同尺寸；
 * - **正文**仍由出稿块渲染（`data-interpretation-text` + 生成时刻/依据），那一行不重复正文。
 *
 * 三条不改的既有口径：
 * - 打开只**读**，不自动生成（自动生成会在后台反复烧模型调用，用户 2026-11-24 定）；
 * - 生成失败只给一句原因，点同一颗按钮重试；读失败是本地读取（不花钱），重试只重读；
 * - `not-applicable`（这一档本来不该有解读）整行不出现。
 */
export type CalendarInterpretationClient = Readonly<{
  readEventInterpretation: (input: { eventKey: string; locale: 'zh-CN' | 'en-US' }) => Promise<MacroCalendarInterpretationView>
  requestEventInterpretation: (input: { eventKey: string; locale: 'zh-CN' | 'en-US' }) => Promise<MacroCalendarInterpretationView>
}>

type State =
  | MacroCalendarInterpretationView
  | { state: 'loading' }
  | { state: 'generating' }
  /**
   * 点过、服务回「没生成」。与打开时读到的 `absent`（=**还没生成过**）是两件事：
   * 一个是「你现在看到的是未生成」，一个是「我刚试过、它说没生成，原因是 X」。
   */
  | { state: 'skipped'; failureCode?: string }

/**
 * **StrictMode 单飞**：渲染器就是 `React.StrictMode`，effect 挂载双跑；`active` 只挡 setState、
 * 不挡请求。按 (eventKey, locale) 记住在飞的那一次，第二个 effect 直接复用它——成本红线。
 */
const inFlightRequests = new Map<string, Promise<MacroCalendarInterpretationView>>()

function requestOnce(
  key: string,
  run: () => Promise<MacroCalendarInterpretationView>
): Promise<MacroCalendarInterpretationView> {
  const pending = inFlightRequests.get(key)
  if (pending !== undefined) return pending
  const started = run().finally(() => { inFlightRequests.delete(key) })
  inFlightRequests.set(key, started)
  return started
}

export function CalendarEventInterpretation({ eventKey, text, client, resolveText }: {
  eventKey: string
  text: EconomicCalendarText
  client: CalendarInterpretationClient
  /** 读屏名解析（图标按钮只收键）：与详情里其它行尾触发同一份解析器。 */
  resolveText: (key: string) => string
}): ReactElement | null {
  const language = useShellLanguage()
  const formatTime = useShellTimeFormat()
  const [state, setState] = useState<State>({ state: 'loading' })
  /** 这一面看到的份数：首次出稿是第 1 版，之后每手动重生成一次 +1（行内据此看出「这是新的一份」）。 */
  const [version, setVersion] = useState(1)
  const { readEventInterpretation, requestEventInterpretation } = client
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  /** 打开只**读**：一次本地读取，不花模型调用；读回来是什么就显示什么。 */
  const read = useCallback(async (alive: () => boolean): Promise<void> => {
    try {
      const view = await readEventInterpretation({ eventKey, locale: language })
      if (!alive()) return
      setVersion(1)
      /**
       * **请求带回的原因不许被后续读覆盖**（用户 2026-12-13 真机）：点过之后组件还会再读一次，
       * 读路径对「还没有稿」回的是**无码** `absent`；直接 setState 就把 `skipped` 降级成
       * 「原因未记录」，把唯一线索吃掉。所以无码 absent 遇到已带原因的 skipped 时保持原样。
       */
      setState((current) => (current.state === 'skipped' && view.state === 'absent' ? current : view))
    } catch {
      if (alive()) setState({ state: 'failed', failureCode: 'read-failed' })
    }
  }, [eventKey, language, readEventInterpretation])

  useEffect(() => {
    let active = true
    // 重读前不把「刚试过、带原因」的那一格清掉：清了就会闪回「未生成」，正好把原因吃掉。
    setState((current) => (current.state === 'skipped' ? current : { state: 'loading' }))
    void read(() => active)
    return () => { active = false }
  }, [read])

  /** 行尾那一颗：未生成→生成一次；生成失败→再生成一次；读失败→只重读（本地，不花钱）。 */
  const act = (from: State): void => {
    if (from.state === 'failed' && from.failureCode === 'read-failed') {
      setState({ state: 'loading' })
      void read(() => mounted.current)
      return
    }
    const fromReady = from.state === 'ready'
    setState({ state: 'generating' })
    void requestOnce(`${eventKey}|${language}`, () => requestEventInterpretation({ eventKey, locale: language }))
      .then((requested) => {
        if (!mounted.current) return
        // 已出稿再生成 = 新的一份：版本加一，行内时间随新 `generatedAt` 一起变。
        if (fromReady) setVersion((current) => current + 1)
        // 服务回「没生成」：把原因码带进行内（值会被人话替换），不再停在「未生成」装作没发生。
        setState(requested.state === 'absent'
          ? { state: 'skipped', ...(requested.failureCode === undefined ? {} : { failureCode: requested.failureCode }) }
          : requested)
      })
      .catch(() => { if (mounted.current) setState({ state: 'failed', failureCode: 'provider-error' }) })
  }

  // 这一档本来不该有解读：整行不出现（不是「未生成」——那会让读者以为我们的漏了）。
  if (state.state === 'not-applicable') return null

  const pending = state.state === 'loading' || state.state === 'generating'
  const failed = state.state === 'failed'
  /**
   * 值四档：未生成 / 生成中 / 已出稿（带份数）/ 失败或跳过的人话。
   * `absent` 分两种：带原因码（服务侧说清了为什么没生成）照它说人话；
   * 没有码（旧服务）也不能装成「未生成」——写「这次没有生成 · 原因未记录」。
   */
  const skipReason = state.state === 'skipped'
    ? (state.failureCode === undefined ? undefined
        : (text.interpretation.requestFailure as Record<string, string>)[state.failureCode])
    : undefined
  const value = state.state === 'ready'
    ? text.interpretation.status.readyVersion.replace('{version}', String(version))
    : pending ? text.interpretation.status.generating
      : failed
        ? (text.interpretation.failure as Record<string, string>)[state.failureCode] ?? text.interpretation.unavailable
        : state.state === 'skipped'
          ? state.failureCode === undefined
            ? text.interpretation.status.absentNoReason
            : skipReason ?? text.interpretation.status.absentWithCode.replace('{code}', state.failureCode)

          : text.interpretation.status.absent
  const actionAria = failed ? 'pages.intelligence.portal.calendar.details.interpretation.retryAria'
    : 'pages.intelligence.portal.calendar.details.interpretation.generateAria'

  return <>
    <div className="mi-economic-calendar__values" data-calendar-interpretation-row
      data-interpretation-state={state.state}>
      <div>
        <span>{text.interpretation.title}</span>
        {/* 值 + 行尾动作同一个右侧子项：与「市场预期」「公布值」那两行同槽同尺寸、同一位置规则。 */}
        <span className="mi-calendar-value">
          <strong>{value}</strong>
          <IconButton
            ariaLabelKey={actionAria}
            disabled={pending}
            icon={Sparkles}
            loading={pending}
            onSelect={() => act(state)}
            resolveText={resolveText}
            size="sm" />
        </span>
      </div>
    </div>
    {state.state === 'ready'
      ? <section className="mi-calendar-interpretation" data-calendar-interpretation aria-live="off">
        <p data-interpretation-text>{state.text}</p>
        {/* 生成时刻与依据范围是这段文字的一部分：没有它们，模型文字与固定说明就分不开了。 */}
        <p className="mi-calendar-interpretation__meta" data-interpretation-meta>
          {metaLine(text, state.evidenceScope, formatTime(state.generatedAt, 'minute'))}
        </p>
      </section>
      : null}
  </>
}

/**
 * 时刻那一行。三态各说各的：
 * - 空依据（`[]`）**仍留时刻**、不画「依据」——时刻正是读者判断这段新旧、区分模型文字与固定说明的凭据；
 * - 认识的项 join 起来；服务端多给了新 scope 就丢掉，不把原样字符串糊给读者；
 * - 一项都不认识写兜底句。空数组不许拿兜底句顶：那是「没有」，替它编一个依据就成了「读不懂」。
 */
function metaLine(text: EconomicCalendarText, scope: readonly string[], time: string): string {
  if (scope.length === 0) return text.interpretation.metaTime.replace('{time}', time)
  const labels = text.interpretation.scope as Record<string, string>
  const known = scope
    .filter((entry) => Object.prototype.hasOwnProperty.call(labels, entry))
    .map((entry) => labels[entry]!)
  return text.interpretation.meta.replace('{time}', time)
    .replace('{scope}', known.length === 0 ? text.interpretation.basisFallback : known.join(text.details.hierarchySeparator))
}
