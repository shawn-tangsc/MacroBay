import { useEffect, useRef } from 'react'

import type { MarketCalendarEvent, MarketCalendarSource } from '../../../contracts/macro/marketCalendarQueryContracts'
import { CalendarInspector } from '../../features/macro/economic-calendar/CalendarInspector'
import type { EconomicCalendarText } from '../../features/macro/economic-calendar/economicCalendarText'
import { MarketCalendarInspector } from '../../features/macro/economic-calendar/MarketCalendarEvents'
import type { MarketValueWriteClient } from '../../features/macro/economic-calendar/MarketValueRows'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { EventDetailLayer } from './EventDetailLayer'
import { OptionsExpiryDayBlock } from './OptionsExpiryDayBlock'
import { OptionsExpiryTierDetail } from './OptionsExpiryTierDetail'
import { optionsExpiryEventKey, type OptionsExpiryDayCopy, type OptionsExpiryTierCopy } from './optionsExpiryDayCopy'

/**
 * 当日详情**两层，同一只抽屉**：事件详情，与期权到期某一档的详情（Chief 2026-11-26）。
 *
 * 为什么在这里而不在 `MacroIndicatorDrawer.tsx`：那个文件正好卡在 500 行的体积门禁上，
 * 而这段是「挂到 body + 同一只抽屉 + 焦点归还」的一套完整机制——按机制抽出来，抽屉只留调用。
 *
 * 三条机制写在这个文件里，调用点不各写一份：
 * - **挂到 `document.body`**：指标抽屉自身带 transform 动画，`position: fixed` 的子孙会锚到它身上
 *   （第一版详情就弹在抽屉里）。挂到 body 之后它没有 transform 祖先，`inset: 0` 就是整窗；
 * - **同一只抽屉、不叠第二层**：点另一条就换内容（`contentId` / `when` 变），不是再开一层；
 * - **焦点归还**：关闭后焦点回到被点的那一行。档位行由宿主按 `tier` 找回——抽屉不猜锚点。
 */
export function CalendarDayDetailLayers({
  event, expiryCopy, tierCopy, sources, text, onCloseEvent, onCloseTier, returnFocusToTier, valueClient, onValueChanged,
  releaseTimeClient, interpretationClient
}: Readonly<{
  event?: MarketCalendarEvent | undefined
  /** 当天那一块的文案（事件详情里的规模块）；缺席就不画那一块。 */
  expiryCopy?: OptionsExpiryDayCopy | undefined
  /** 点开的那一档；缺席＝没点开档位详情。 */
  tierCopy?: OptionsExpiryTierCopy | undefined
  sources: readonly MarketCalendarSource[]
  text: EconomicCalendarText
  onCloseEvent: () => void
  onCloseTier: () => void
  returnFocusToTier: (tier: string) => HTMLElement | null
  /**
   * 人工填值的写入口。
   *
   * **不传 ≠ 这一面只读**：不传就用产品客户端的单例（`macroEconomicCalendarClient`），与日历页那面
   * 走同一条 IPC，所以这一面**照样有铅笔、照样能存**——「两个入口同一份能力」是用户 2026-11-28 定的
   * （同一事件在任何入口改完都要一致），判据、错误句、`· 人工` 标记都由 `MarketValueRows` 一处实现。
   *
   * 要**关掉**这一面的写入口，改这里不行：得改代码（去掉下面那处单例回退），不是「不传就行」。
   * 写入口可替换只为用例注入假的 client；生产调用点不传是有意的。
   */
  valueClient?: MarketValueWriteClient
  /** 值改过了。宿主若能把这一条重新读一遍，就接上它；不接时这一层只更新自己显示的这份。 */
  onValueChanged?: () => void
  /**
   * 发布时刻的写入口（用户 2026-12-10「这个发布时间要支持修改」）。
   *
   * 与 `valueClient` 同一条政策：**不传不等于只读**——不传就用产品客户端单例，这一面照样有铅笔、
   * 照样能存。读者点的正是这一层（情报页月历下方那天的「议息会议」），只接另一处入口是不够的。
   * 可替换只为用例注入假客户端。
   */
  releaseTimeClient?: Pick<typeof macroEconomicCalendarClient, 'setReleaseTime' | 'clearReleaseTime'>
  /**
   * AI 解读的读/写口。与上面两条同一政策：**不传不等于没有**——不传就用产品客户端单例，
   * 这一面照样能读、能点生成；可替换只为用例注入假客户端。
   */
  interpretationClient?: Pick<typeof macroEconomicCalendarClient, 'readEventInterpretation' | 'requestEventInterpretation'>
}>): React.ReactElement {
  /**
   * 焦点归还**由这一层做**，不交给抽屉自己的关闭回调：点开的这一档一旦清空，整个抽屉（含它那条
   * 「关闭时还焦点」的 effect）就跟着卸载，那个 effect 根本跑不到。所以在这里看「从有到无」那一刻，
   * 记下最后一个 tier、再去宿主那儿把焦点放回那一行。`Esc` 关闭走的是同一条路径。
   */
  const lastTier = useRef<string | undefined>(undefined)
  if (tierCopy !== undefined) lastTier.current = tierCopy.tier
  const tierWasOpen = useRef(tierCopy !== undefined)
  useEffect(() => {
    const closed = tierWasOpen.current && tierCopy === undefined
    tierWasOpen.current = tierCopy !== undefined
    if (!closed) return
    const tier = lastTier.current
    lastTier.current = undefined
    if (tier !== undefined) returnFocusToTier(tier)?.focus()
  }, [tierCopy, returnFocusToTier])
  return <>
    {event === undefined ? null : <EventDetailLayer>
      <CalendarInspector
        contentId={event.eventKey}
        onClose={onCloseEvent}
        open
        when={event.scheduledAt}>
        <MarketCalendarInspector event={event}
          source={sources.find((source) => source.eventType === event.eventType)}
          text={text}
          valueClient={valueClient ?? macroEconomicCalendarClient}
          {...(onValueChanged === undefined ? {} : { onValueChanged })}
          // 发布时刻：存完让宿主重读这一天——不然详情换了、列表那一行还是旧时刻（写对了读不回来）。
          releaseTimeClient={releaseTimeClient ?? macroEconomicCalendarClient}
          interpretationClient={interpretationClient ?? macroEconomicCalendarClient}
          {...(onValueChanged === undefined ? {} : { onReleaseTimeChanged: onValueChanged })}
          // 名义规模只在**详情**里（用户 2026-11-26）；认这一行用**事件自己的事件码**，不是 id：
          // 同一天只有一条到期事件，`eventNameKey` 就是它。
          {...(event.eventNameKey === optionsExpiryEventKey && expiryCopy !== undefined
            ? { expiryBlock: <OptionsExpiryDayBlock copy={expiryCopy} /> } : {})} />
      </CalendarInspector>
    </EventDetailLayer>}
    {tierCopy === undefined ? null : <EventDetailLayer>
      {/* 头部标题＝档位名 + 「仅 Deribit」：这一层不是一条事件，不顶「事件详情」；
          范围只说在这里，正文与 ⓘ 里不再出现交易所名（界面设计 2026-11-26）。 */}
      <CalendarInspector open contentId={tierCopy.tier} when={tierCopy.at} onClose={onCloseTier}
        title={tierCopy.title}>
        <OptionsExpiryTierDetail copy={tierCopy} />
      </CalendarInspector>
    </EventDetailLayer>}
  </>
}