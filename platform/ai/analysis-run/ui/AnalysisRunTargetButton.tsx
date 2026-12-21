import { Button } from 'antd'
import { ChevronDown, RefreshCw } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'

import { LoadingSpinner } from '@platform/ui/components/loading'
import { ContextMenu, type MenuAnchor, type MenuItem } from '@platform/ui/components/menu'

import { ANALYSIS_RUN_TARGET_KEYS, ANALYSIS_WEEKLY_REGIME_RUN_TARGET, type AnalysisRunTargetKey } from '@platform/ai/analysis-run/contracts/analysisRunTargets'
import { analysisPosterModuleBadges, analysisPosterNonModuleBadges } from './analysisPosterBadges'

/**
 * 「立即分析」那颗按钮 + 它的链路下拉（用户 2026-12-07 09:5x：点立即分析要能选跑哪一档）。
 *
 * 三条口径：
 * 1. **五档，来自契约**（`ANALYSIS_RUN_TARGET_KEYS`）：子鼠、寅虎、未羊、戌狗、酉鸡。辰龙与申猴
 *    故意不在里面——前者要绑一场具体发布，后者按新闻条目触发，空跑都没有意义；守卫钉住。
 * 2. **默认项就是原行为**：选酉鸡（定时盘口）不带模块，与加下拉之前逐字一致。
 * 3. **每一项是「生肖徽记 + 名称」**：徽记从时间轴同一张表取（`analysisPosterBadges`，不新画），
 *    名称走 i18n；菜单本身用平台 `ContextMenu`（键盘、Esc、视口内夹取、焦点归还都是它的）。
 *
 * 焦点：菜单关闭后回到这颗按钮（`ContextMenu` 的约定：调用方卸载并还焦点）。
 */
export type OxCalendarTaskKey = string
export type OxCalendarTaskRunResult =
  | Readonly<{ state: 'completed'; dispatched: number }>
  | Readonly<{ state: 'skipped' }>
  | Readonly<{ state: 'failed'; failureCode: string }>

export type AnalysisRunTargetText = Readonly<{
  /** 菜单自己的可访问名。 */
  aria: string
  /** 五档各自的名称（徽记由组件按同一张徽记表取，不重复写进文案）。 */
  options: Readonly<Record<AnalysisRunTargetKey, string>>
  /**
   * **丑牛四个任务**的名称（用户 2026-12-15 06:1x）。它们不是分析档，与上面六项并排放在同一个
   * 下拉里，靠「丑牛徽记 + 名字」分得清：点一下跑的是那一拍现成的实现，不产出一份分析判断。
   */
  ox: Readonly<Record<string, string>>
  /** 手动那一拍的回执（可判定）：跑完几条 / 已有一条在跑 / 失败具名码。 */
  oxReceipt: Readonly<{ running: string; completed: string; skipped: string; failed: string }>
}>

const LABEL_KEY_PREFIX = 'pages.intelligence.portal.analysisTimeline.runTarget.'
const ARIA_LABEL_KEY = `${LABEL_KEY_PREFIX}aria`

/**
 * 这一档的生肖徽记：模块档查模块表，定时盘口查非模块表——与时间轴行首那枚同一个来源。
 *
 * 子鼠两项（盘中/每周）共用子鼠那一枚：它们标的是**同一个作者**，名字里的括号已经分清是哪一份；
 * 给周档另画一枚徽记会让读者以为多出了第十三个 bot。
 */
function badgeEmojiOf(target: AnalysisRunTargetKey): string {
  if (target === 'scheduledOpen') return analysisPosterNonModuleBadges.scheduledOpen.emoji
  if (target === ANALYSIS_WEEKLY_REGIME_RUN_TARGET) return analysisPosterModuleBadges['market-state'].emoji
  return analysisPosterModuleBadges[target].emoji
}

/** 丑牛那四项的菜单键前缀：与分析档的键分在两个命名空间，`onSelect` 才不会被当成模块 id。 */
const OX_ITEM_PREFIX = 'ox-calendar-task:'

/**
 * 丑牛那一枚徽记：与时间轴上「日历时评/播报」那一行**同一张表**（不新画一枚）。
 * 角色键是 `calendarBroadcast`（`analysisModuleZodiac['macro-calendar']`），不是模块 id。
 */
const OX_BADGE_EMOJI = analysisPosterNonModuleBadges.calendarBroadcast.emoji

export function AnalysisRunTargetButton(props: Readonly<{
  /** 按钮上的字（「立即分析」）：它在时间轴文案里本来就有，不在这份下拉文案里重复一遍。 */
  label: string
  text: AnalysisRunTargetText
  inFlight: boolean
  onRun: (target: AnalysisRunTargetKey) => void
  size?: 'small' | 'middle'
  variant?: 'default' | 'text'
  /** 丑牛四个任务的执行口（默认走 IPC）；只给用例替换。 */
  oxRunner?: (task: string) => Promise<unknown>
}>): React.ReactElement {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  const menuTriggerRef = useRef<HTMLButtonElement | HTMLAnchorElement | null>(null)
  /**
   * 丑牛那一拍自己的运行态与回执（用户 2026-12-15）：与分析运行的 `inFlight` 分开——
   * 跑一条播报不该让「立即分析」那颗按钮转圈，也不该把分析那条链的失败句挤掉。
   */
  const [oxPending, setOxPending] = useState<OxCalendarTaskKey | null>(null)
  const [oxReceipt, setOxReceipt] = useState<string | null>(null)
  const oxRun = props.oxRunner ?? (async (): Promise<unknown> => {
    throw new Error('ox-calendar-task-unavailable')
  })

  const runOxTask = useCallback(async (task: OxCalendarTaskKey): Promise<void> => {
    const name = props.text.ox[task]
    setOxPending(task)
    setOxReceipt(`${name} · ${props.text.oxReceipt.running}`)
    try {
      const raw = await oxRun(task)
      const result = raw as OxCalendarTaskRunResult | null
      if (result === null || typeof result !== 'object' || typeof result.state !== 'string') {
        throw new Error('ox-calendar-task-unavailable')
      }
      setOxReceipt(result.state === 'completed'
        ? `${name} · ${props.text.oxReceipt.completed.replace('{count}', String(result.dispatched))}`
        : result.state === 'skipped'
          ? `${name} · ${props.text.oxReceipt.skipped}`
          : `${name} · ${props.text.oxReceipt.failed.replace('{code}', result.failureCode)}`)
    } catch (error) {
      // 取不到结果也是失败态（不是「跑了 0 条」）：码进回执，原因在日志。
      const code = error instanceof Error && error.message.trim() !== '' ? error.message : 'ox-calendar-task-unavailable'
      setOxReceipt(`${name} · ${props.text.oxReceipt.failed.replace('{code}', code)}`)
    } finally {
      setOxPending(null)
    }
  }, [oxRun, props.text])

  const items: readonly MenuItem[] = [
    ...ANALYSIS_RUN_TARGET_KEYS.map(target => ({ key: target, labelKey: `${LABEL_KEY_PREFIX}${target}` })),
    // 丑牛四项：同一份下拉、同一套 `ContextMenu`，只是键落在另一个命名空间（不是分析档）。
    ...Object.keys(props.text.ox).map(task => ({
      key: `${OX_ITEM_PREFIX}${task}`,
      labelKey: `${OX_ITEM_PREFIX}label:${task}`,
      ...(oxPending === null ? {} : { disabled: true })
    }))
  ]

  const resolveText = useCallback((key: string): string => {
    if (key === ARIA_LABEL_KEY) return props.text.aria
    // `resolveText` 拿到的是**文案键**（不是菜单项 key）：两套键各认各的，不互相猜。
    if (key.startsWith(`${OX_ITEM_PREFIX}label:`)) {
      const task = key.slice(`${OX_ITEM_PREFIX}label:`.length)
      return Object.hasOwn(props.text.ox, task) ? `${OX_BADGE_EMOJI} ${props.text.ox[task]}` : ''
    }
    const target = ANALYSIS_RUN_TARGET_KEYS.find(candidate => `${LABEL_KEY_PREFIX}${candidate}` === key)
    return target === undefined ? '' : `${badgeEmojiOf(target)} ${props.text.options[target]}`
  }, [props.text])

  /** 菜单从按钮**下方**弹出（左下角锚点）；`ContextMenu` 自己按实际尺寸夹进视口。 */
  const openMenu = (): void => {
    const rect = menuTriggerRef.current?.getBoundingClientRect()
    if (rect === undefined) return
    setAnchor({ x: rect.left, y: rect.bottom + 4 })
  }

  const closeMenu = (): void => {
    setAnchor(null)
    menuTriggerRef.current?.focus()
  }

  return <>
    {/*
      **点一下只打开菜单，不跑任何一档**（用户 2026-12-07 11:2x：「无论如何都要用户选的，
      不是默认鸡」）。看起来是下拉，就必须先选；不选就关掉，什么都不跑。
    */}
    <Button
      ref={menuTriggerRef}
      aria-busy={props.inFlight || undefined}
      aria-expanded={anchor !== null}
      aria-haspopup="menu"
      disabled={props.inFlight}
      icon={props.inFlight ? <LoadingSpinner size="sm" /> : <RefreshCw aria-hidden="true" size={14} />}
      onClick={openMenu}
      size={props.size}
      type={props.variant}
    >
      {props.label}
      <ChevronDown aria-hidden="true" size={12} />
    </Button>
    <ContextMenu
      anchor={anchor}
      ariaLabelKey={ARIA_LABEL_KEY}
      items={items}
      onClose={closeMenu}
      onSelect={(key) => {
        if (key.startsWith(OX_ITEM_PREFIX)) {
          const task = key.slice(OX_ITEM_PREFIX.length)
          if (!Object.hasOwn(props.text.ox, task)) return
          if (task !== undefined) void runOxTask(task)
          return
        }
        const target = ANALYSIS_RUN_TARGET_KEYS.find(candidate => candidate === key)
        if (target !== undefined) props.onRun(target)
      }}
      open={anchor !== null}
      resolveText={resolveText}
    />
    {/* 回执（用户 2026-12-15）：点了哪一条、跑完几条、失败码都在这一行；不用打开日志才知道点没点上。 */}
    {oxReceipt === null ? null : <span data-ox-task-receipt="" role="status">{oxReceipt}</span>}
  </>
}
