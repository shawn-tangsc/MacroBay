import { useEffect } from 'react'

import { useDashboardLiquidationOverlay } from '@capabilities/derivatives/ui'
import type { useDashboardFootprint, useDashboardRatio } from '@capabilities/derivatives/ui'

import { Segmented } from '@platform/ui/components/segmented'
import { CardStatusLight } from '@platform/ui/components/card-status-light'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { MiSideDrawer } from '../../../pages/intelligence/MiSideDrawer'
import { CockpitDrawerSections, COCKPIT_DRAWER_SECTION_COUNT as DRAWER_SECTION_COUNT } from './CockpitDrawerSections'
import { DerivativesUiProvider } from '@capabilities/derivatives/ui'
import type { DashboardPositioningViewState, DerivativesReadRuntime, DerivativesUiRuntime } from '@capabilities/derivatives/ui'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'
import type { DashboardFundingRateHistoryState } from '@capabilities/derivatives/ui'
import type { OpenInterestWindow } from '@capabilities/derivatives/ui'
import type { CockpitDrawerText } from '@capabilities/derivatives/ui'
import { cockpitCardAsOf, type CockpitLiquidationSource } from '@capabilities/derivatives/ui'
import { cockpitVerdictLine } from '@capabilities/derivatives/ui'
import { cockpitDrawerLight, cockpitDrawerLightText, cockpitDrawerSections } from '@capabilities/derivatives/ui'
import dogUrl from './assets/perp-zodiac-dog.jpg?inline'
import { useCockpitExtras } from '../../../pages/intelligence/useCockpitExtras'
import type { PositioningPanelText } from '@capabilities/derivatives/ui'

import './cockpitDrawer.css'

/**
 * 合约驾驶舱抽屉（2026-12-08 第 1 阶段：壳 + 开合）。
 *
 * 三条口径来自技术文档第三版 §4.2，不重新设计：
 * - 走既有侧抽屉壳 `MiSideDrawer`（**inline** 档：有遮罩、遮罩下内容 inert、Esc 与关闭键都能关）；
 * - 宽度是**这一个实例**的事（800），不改壳的默认 520；
 * - 挂在看板布局根（与卡片同级），不挂在卡片里——挂进卡片会把自己也 inert 掉。
 *
 * 这一阶段只有壳与页头：资产、as-of、关闭。内容骨架（关键数字条 + 三张放大图 + 口径与来源）
 * 在第 3 阶段填进 `children`，数据在第 4 阶段接；在那之前正文是空的，不写占位废话。
 */
export type CockpitDrawerProps = Readonly<{
  ui: DerivativesUiRuntime
  readRuntime: DerivativesReadRuntime
  text: CockpitDrawerText
  asset: 'btc' | 'eth'
  /** 资产切换与卡面共用同一份状态：抽屉里切，卡面跟着换。 */
  onAssetChange: (asset: 'btc' | 'eth') => void
  /** 读数时刻（与卡面同一份）；没有就整段不写。 */
  asOf?: string
  /** 关闭后焦点回到哪里（卡片那一行的入口按钮）。 */
  returnFocusTo?: HTMLElement | null
  /** 宿主已读好的两腿数据：抽屉只显示，不再发请求。 */
  positioning?: DashboardPositioningViewState
  funding?: DashboardFundingRateHistoryState
  window: OpenInterestWindow
  onWindowChange: (window: OpenInterestWindow) => void
  /** 页面那三行的文案与结果：抽屉复用同一份组件、同一份数据，不另画一遍。 */
  positioningText?: PositioningPanelText
  ratio?: ReturnType<typeof useDashboardRatio>
  footprint?: ReturnType<typeof useDashboardFootprint>
  liquidation?: CockpitLiquidationSource
  /** 实时现价（与卡面同一份行情）：三只表放大版与卡面必须算同一个价，否则两处读数不一致。 */
  quote?: Readonly<{ price: number }>
  ratioAsset?: 'btc' | 'eth'
  onRatioAssetChange?: (asset: 'btc' | 'eth') => void
  onClose: () => void
  /** 打开时直接落到这一段（卡面「多空比」那行进来的就是 'ratios'）；不传就从头看。 */
  initialSection?: string
}>

export const cockpitDrawerWidthPx = 800

export function CockpitDrawer(props: CockpitDrawerProps): React.JSX.Element {
  const { text } = props
  const assetKey = props.asset === 'eth' ? text.assetEth : text.assetBtc
  const resolveText = useProductTextKey()
  const formatTime = useShellTimeFormat()
  /**
   * 页头的读数时刻（2026-12-09）。优先用调用方给的 `asOf`；没有就从宿主那份投影里取
   * `newestReadingAt`——它是「折叠前的最新一条读数」，比曲线末点准（7 天窗口按小时折叠，
   * 末点最多比真实读数早 45 分钟）。两个都没有就整段不写，不拿别的时刻顶。
   *
   * 时刻走壳的统一格式化（跟读者设置时区），不直接把 ISO 串塞进句子。
   */
  const asOf = props.asOf ?? (props.positioning?.state === 'available' ? cockpitCardAsOf(props.positioning) : undefined)
  /**
   * 三只表放大要的那份清算读数：**抽屉自己按需读一次**（库优先，与卡面同一把合并器，
   * 同一小时同资产不会多发请求）。页面「清算层」开关仍是另一份，只管画不画那层带。
   * 2026-12-09 真机：中表在抽屉里一直「未接」，就是这里拿了默认关的那一份。
   */
  const liquidationRead = useDashboardLiquidationOverlay(derivativesReadRuntime, { enabled: true, asset: props.asset })
  // 从卡面「多空比」那行进来时落到那一段（用户 2026-12-09）：只滚到可见，不改顺序、不加导航条。
  useEffect(() => {
    if (props.initialSection === undefined) return
    const target = document.getElementById(`cockpit-${props.initialSection}`)
    if (target !== null) target.scrollIntoView({ block: 'start' })
  }, [props.initialSection])
  // 第 ⑥–⑧ 段：进抽屉读一次（库读、零网络），切资产再读一次；不轮询、不加定时器。
  const { extras } = useCockpitExtras({ enabled: true, asset: props.asset })
  /**
   * 强平判定那一行（用户 2026-12-10：「单独给他一趴好蠢」，改主意要放页头）：
   * 全页级摘要，放页头第二行 meta 的右端，与「读数 … · N 段」同一行、靠右，
   * 不与右上 BTC/ETH 抢位置（那在标题行）。段里不再重复这一行。
   */
  const verdictLine = cockpitVerdictLine(extras.liquidationOrders, text)
  /**
   * 页头标题后面那颗灯（用户 2026-12-10）：表示**整个抽屉**的联通情况——取九段的最差那档。
   * 与每段标题后面那颗用同一个判据（`cockpitSectionTone`），页头不另算一套。
   */
  const drawerSections = cockpitDrawerSections({
    ...(props.positioning === undefined ? {} : { positioning: props.positioning }),
    ...(props.funding === undefined ? {} : { funding: props.funding }),
    ...(props.ratio === undefined ? {} : { ratio: props.ratio }),
    ...(props.footprint === undefined ? {} : { footprint: props.footprint }),
    ...(props.liquidation === undefined ? {} : { liquidation: props.liquidation }),
    liquidationRead,
    extras
  })
  /**
   * 页头那颗灯按**分级**算（用户 2026-12-10）：只有关键段（三只表 / 持仓与费率）读失败才红；
   * 其它段缺或多段有缺口 → 最多琥珀，并在提示里列清是哪些段——不许一句「都连不上」。
   */
  const drawerLight = cockpitDrawerLight(drawerSections)
  const drawerLightText = cockpitDrawerLightText(text, drawerLight)
  return (
    <DerivativesUiProvider runtime={props.ui}>
    <MiSideDrawer
      title={text.title}
      widthPx={cockpitDrawerWidthPx}
      /*
       * 页头两行（用户 2026-12-09）：第一行大标题，第二行 meta。
       * 去重原则（同一事实全页只出现一次）：
       * - 「合约」小标删掉——标题里已经有了；
       * - 「标的 BTC」删掉——右上 BTC/ETH 切换就是当前标的；
       * - 读数时刻只写一次（原来「读数」与「数据…更新」各一次），段数也并进这一行。
       */
      headerSlot={(
        <div className="mi-cockpit-drawer__header" data-cockpit-drawer-header="1">
          <img className="mi-cockpit-drawer__avatar" src={dogUrl} alt="" data-cockpit-avatar="1" />
          <div className="mi-cockpit-drawer__headlines">
            <div className="mi-cockpit-drawer__title-row">
              <h2 className="mi-cockpit-drawer__title">{text.title}</h2>
              <CardStatusLight tone={drawerLight.tone} text={drawerLightText} />
            </div>
            <p className="mi-cockpit-drawer__meta-line" data-cockpit-meta="1">
              <span className="mi-cockpit-drawer__meta-text">
                {asOf === undefined
                  ? text.headerMetaNoTime.replace('{count}', String(DRAWER_SECTION_COUNT))
                  : text.headerMeta
                    .replace('{time}', formatTime(asOf, 'minute'))
                    .replace('{count}', String(DRAWER_SECTION_COUNT))}
              </span>
              {verdictLine === undefined ? null : (
                <span className="mi-cockpit-drawer__meta-verdict" data-cockpit-verdict="1" role="status">
                  {verdictLine}
                </span>
              )}
            </p>
          </div>
        </div>
      )}
      actions={
        /* 资产切换在页头：与卡面共用同一份状态，关掉再开还是原来那个。 */
        <Segmented
          items={[
            { value: 'btc', labelKey: 'pages.intelligence.portal.dashboard.cockpitDrawer.assetBtc' },
            { value: 'eth', labelKey: 'pages.intelligence.portal.dashboard.cockpitDrawer.assetEth' }
          ]}
          value={props.asset}
          onChange={(next) => { props.onAssetChange(next === 'eth' ? 'eth' : 'btc') }}
          ariaLabelKey="pages.intelligence.portal.dashboard.cockpit.assetGroup"
          resolveText={resolveText}
        />
      }
      onClose={props.onClose}
      {...(props.returnFocusTo === undefined ? {} : { returnFocusTo: props.returnFocusTo })}
    >
      <div className="mi-cockpit-drawer__body" data-cockpit-drawer-body="1">
        <CockpitDrawerSections ui={props.ui} readRuntime={props.readRuntime} text={text} asset={props.asset} window={props.window}
          onWindowChange={props.onWindowChange}
          {...(props.positioningText === undefined ? {} : { positioningText: props.positioningText })}
          {...(props.ratioAsset === undefined ? {} : { ratioAsset: props.ratioAsset })}
          {...(props.onRatioAssetChange === undefined ? {} : { onRatioAssetChange: props.onRatioAssetChange })}
          {...(props.ratio === undefined ? {} : { ratio: props.ratio })}
          {...(props.footprint === undefined ? {} : { footprint: props.footprint })}
          {...(props.liquidation === undefined ? {} : { liquidation: props.liquidation })}
          {...(props.quote === undefined ? {} : { quote: props.quote })}
          liquidationRead={liquidationRead}
          extras={extras}
          {...(props.positioning === undefined ? {} : { positioning: props.positioning })}
          {...(props.funding === undefined ? {} : { funding: props.funding })} />
      </div>
    </MiSideDrawer>
    </DerivativesUiProvider>
  )
}
