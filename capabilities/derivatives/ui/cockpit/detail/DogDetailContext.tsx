import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'

import type { ModuleSignalAnalysisRead } from '@capabilities/shared-contracts'
import { createCrossAssetObservationClient } from '@capabilities/market-watch/ui'

import type { OpenInterestWindow } from '../../../contracts/openInterestHistory'
import type { DashboardFundingRateHistoryState } from '../../../model/dashboardFundingRateHistoryModel'
import type { DashboardPositioningViewState } from '../../../model/dashboardOpenInterestModel'
import { intelligenceFundingRateHistoryClient } from '../../read/intelligenceFundingRateHistoryClient'
import { intelligenceOpenInterestClient } from '../../read/intelligenceOpenInterestClient'
import { dogDetailSignalClient } from '../../read/dogDetailSignalClient'
import { useDogDetailRuntime, type DogDetailRuntime } from '../../read/dogDetailRuntime'
import { useCockpitExtras } from '../../read/useCockpitExtras'
import { useDashboardFootprint } from '../../read/useDashboardFootprint'
import { useDashboardFundingRateHistory } from '../../read/useDashboardFundingRateHistory'
import { useDashboardLiquidationOverlay } from '../../read/useDashboardLiquidationOverlay'
import { useDashboardOpenInterest } from '../../read/useDashboardOpenInterest'
import { useDashboardRatio } from '../../read/useDashboardRatio'
import type { DogDetailAsset, DogDetailWindow } from './dogDetailModel'
import type { CockpitExtraProps } from '../cockpitExtraData'
import { useCockpitQuote } from '../useCockpitQuote'

/**
 * 戌狗详情页的数据层：同一份（页面与抽屉共用外壳内同一个 Provider）。
 *
 * 宿主给了某份数据就直接用、不再读；没给就自己走本包既有读口。交互状态（asset / window /
 * 清算层开关）同样可注入、缺省自持。能力包不写产品 id：signal 走已登记 method 的薄适配，
 * 运行时状态走平台殿的 statusSummary。
 */
export type DogDetailHostProps = Readonly<{
  asset?: DogDetailAsset
  onAssetChange?: (asset: DogDetailAsset) => void
  window?: DogDetailWindow
  onWindowChange?: (window: DogDetailWindow) => void
  liquidationLayerOn?: boolean
  onLiquidationLayerChange?: (on: boolean) => void
  positioning?: DashboardPositioningViewState
  funding?: DashboardFundingRateHistoryState
  ratio?: ReturnType<typeof useDashboardRatio>
  footprint?: ReturnType<typeof useDashboardFootprint>
  /** 清算参考层：右侧清算地图与左侧成交密集带的清算层叠带共用同一份。 */
  liquidation?: ReturnType<typeof useDashboardLiquidationOverlay>
  extras?: CockpitExtraProps
  /** 宿主自读 extras 时可显式告知首帧仍在读；缺省按「已交付」处理。 */
  extrasLoading?: boolean
  quote?: Readonly<{ price: number }>
  runtime?: DogDetailRuntime
  now?: () => Date
  signalClient?: Readonly<{ query: (input: Readonly<{ asOf: string }>) => Promise<ModuleSignalAnalysisRead> }>
}>

export type DogDetailReadings = Readonly<{
  asset: DogDetailAsset
  setAsset: (asset: DogDetailAsset) => void
  window: DogDetailWindow
  setWindow: (window: DogDetailWindow) => void
  liquidationLayerOn: boolean
  setLiquidationLayerOn: (on: boolean) => void
  positioning: DashboardPositioningViewState
  funding: DashboardFundingRateHistoryState
  ratio: ReturnType<typeof useDashboardRatio>
  footprint: ReturnType<typeof useDashboardFootprint>
  liquidation: ReturnType<typeof useDashboardLiquidationOverlay>
  extras: CockpitExtraProps
  quote: Readonly<{ price: number }> | undefined
  runtime: DogDetailRuntime | undefined
  now: () => Date
  reloadFunding: () => void
  reloadExtras: () => void
  extrasLoading: boolean
}>

const DogDetailContext = createContext<DogDetailReadings | undefined>(undefined)

const systemNow = (): Date => new Date()

export function DogDetailProvider(props: Readonly<{ host: DogDetailHostProps; children: ReactNode }>): React.JSX.Element {
  const host = props.host
  // 跨资产客户端在渲染时再建：模块加载期不调用（`@capabilities/market-watch/ui` 与本包 UI 入口互相转出，
  // 顶层调用会在环里拿到尚未初始化的导出）。
  const crossAssetClient = useMemo(() => createCrossAssetObservationClient(), [])
  const [ownAsset, setOwnAsset] = useState<DogDetailAsset>('btc')
  const [ownWindow, setOwnWindow] = useState<DogDetailWindow>('24h')
  // 2026-12-22 用户：清算层按以前的实现，默认打开；开关仍可切。
  const [ownLiquidationLayerOn, setOwnLiquidationLayerOn] = useState(true)
  const [fundingReloadKey, setFundingReloadKey] = useState(0)
  const asset = host.asset ?? ownAsset
  const setAsset = host.onAssetChange ?? setOwnAsset
  const window = host.window ?? ownWindow
  const setWindow = host.onWindowChange ?? setOwnWindow
  const liquidationLayerOn = host.liquidationLayerOn ?? ownLiquidationLayerOn
  const setLiquidationLayerOn = host.onLiquidationLayerChange ?? setOwnLiquidationLayerOn
  const now = host.now ?? systemNow
  const signalClient = host.signalClient ?? dogDetailSignalClient

  // 宿主没给就自己读；给了就禁用自读，避免同一批数据被读两次。
  const ownPositioning = useDashboardOpenInterest({
    client: intelligenceOpenInterestClient,
    signalClient,
    now,
    window,
    disabled: host.positioning !== undefined
  })
  const ownFunding = useDashboardFundingRateHistory({
    client: intelligenceFundingRateHistoryClient,
    now,
    disabled: host.funding !== undefined,
    reloadKey: fundingReloadKey
  })
  const ownRatio = useDashboardRatio({ enabled: host.ratio === undefined, asset })
  const ownFootprint = useDashboardFootprint({ enabled: host.footprint === undefined, asset })
  // 清算参考层始终读：右侧清算地图要它；左侧开关只决定是否把它叠到成交密集带上。
  const ownLiquidation = useDashboardLiquidationOverlay({ enabled: host.liquidation === undefined, asset })
  const ownExtras = useCockpitExtras({ enabled: host.extras === undefined, asset })
  const ownQuote = useCockpitQuote({
    client: crossAssetClient,
    enabled: host.quote === undefined,
    asset
  })
  const runtime = useDogDetailRuntime(host.runtime)

  const value = useMemo<DogDetailReadings>(() => Object.freeze({
    asset, setAsset, window, setWindow,
    liquidationLayerOn, setLiquidationLayerOn,
    positioning: host.positioning ?? ownPositioning,
    funding: host.funding ?? ownFunding,
    ratio: host.ratio ?? ownRatio,
    footprint: host.footprint ?? ownFootprint,
    liquidation: host.liquidation ?? ownLiquidation,
    extras: host.extras ?? ownExtras.extras,
    quote: host.quote ?? ownQuote,
    runtime,
    now,
    reloadFunding: () => { setFundingReloadKey((value) => value + 1) },
    reloadExtras: ownExtras.reload,
    extrasLoading: host.extras === undefined ? ownExtras.loading : host.extrasLoading === true
  }), [
    asset, setAsset, window, setWindow, liquidationLayerOn, setLiquidationLayerOn,
    host.positioning, ownPositioning, host.funding, ownFunding, host.ratio, ownRatio,
    host.footprint, ownFootprint, host.liquidation, ownLiquidation, host.extras, ownExtras.extras,
    host.quote, ownQuote, runtime, now, fundingReloadKey, ownExtras.reload, host.extrasLoading, host.extras
  ])
  return <DogDetailContext.Provider value={value}>{props.children}</DogDetailContext.Provider>
}

export function useDogDetail(): DogDetailReadings {
  const value = useContext(DogDetailContext)
  if (value === undefined) throw new Error('dog-detail-provider-required')
  return value
}

/** 两个外壳（页面/抽屉）都要用同一组交互 props 时，把宿主可能的 props 原样透传。 */
export type DogDetailContentProps = DogDetailHostProps

/** 窗口类型再导出：宿主给 `window` 时可从能力入口取到同一个别名。 */
export type { OpenInterestWindow }
