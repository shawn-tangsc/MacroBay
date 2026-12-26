import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'

import { SideDrawer } from '@platform/ui/components/side-drawer'
import { usePageActive } from '@platform/ui/shell/PageActivationContext'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import { MacroReadDetailContent } from '@capabilities/macro-research/ui'

import dogHeadUrl from './assets/dog-head.png'
import dragonHeroUrl from './assets/dragon-hero.webp'
import dragonUiUrl from './assets/dragon-ui.png'
import goatHeadUrl from './assets/goat-head.png'
import monkeyHeadUrl from './assets/monkey-head.png'
import oxHeadUrl from './assets/ox-head.png'
import ratHeadUrl from './assets/rat-head.png'
import tigerHeadUrl from './assets/tiger-head.png'
import { DragonWorkbenchCrew } from './DragonWorkbenchCrew'
import { DragonWorkbenchMacroReadLive } from './DragonWorkbenchMacroReadLive'
import { DragonWorkbenchMacroLive } from './DragonWorkbenchMacroLive'
import { DragonWorkbenchNowLive } from './DragonWorkbenchNowLive'
import { DragonWorkbenchRecordsLive } from './DragonWorkbenchRecordsLive'
import { DragonWorkbenchQueueLive } from './DragonWorkbenchQueueLive'
import { DragonWorkbenchScenariosLive } from './DragonWorkbenchScenariosLive'
import { DragonWorkbenchStageLive } from './DragonWorkbenchStageLive'
import { DragonWorkbenchTabsSwitch, type DragonWorkbenchTab } from './DragonWorkbenchTabsSwitch'
import { DragonWorkbenchTopActions } from './DragonWorkbenchTopActions'
import { startDragonWorkbenchLiveData } from './dragonWorkbenchLiveData'
import { DRAGON_WORKBENCH_STATIC_HTML } from './dragonWorkbenchStaticHtml'
import {
  mountDragonWorkbenchStaticController,
  type DragonWorkbenchDetail,
  type DragonWorkbenchStaticHandle
} from './dragonWorkbenchStaticController'
import './dragonWorkbench.css'
import './dragonWorkbench.sections.css'
import './dragonWorkbench.layout.css'
import './dragonWorkbench.details.css'
import './dragonWorkbench.part5.css'
import './dragonWorkbench.part6.css'
import './dragonWorkbench.part7.css'
import './dragonWorkbench.topActions.css'
import './dragonWorkbench.macroRead.css'
import './dragonWorkbench.queue.css'

/**
 * 辰龙工作台 · 第一阶段静态版（按 12-24 桌面设计稿 1:1）。
 * 示例内容只作版式占位，不进入接口/快照；后续逐块接真实读口。
 * 抽屉正文保持设计稿不变，外层的遮罩 / 面板 / 标题栏 / 关闭键 / Esc / 回焦用平台 `SideDrawer`。
 */
export type DragonWorkbenchStaticViewProps = Readonly<{
  /** 产品文案解析器：复用来的宏观卡（国债收益率卡等）按它取现成的产品文案。 */
  resolveText?: (key: string) => string
  /** 产品页挂了设置中心宿主后传入：页头右上角的设置齿轮打开辰龙模块设置。 */
  onOpenSettings?: () => void
}>

export function DragonWorkbenchStaticView({ resolveText, onOpenSettings }: DragonWorkbenchStaticViewProps): ReactElement {
  const formatTime = useShellTimeFormat()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const controllerRef = useRef<DragonWorkbenchStaticHandle | null>(null)
  const [macroHost, setMacroHost] = useState<HTMLElement | null>(null)
  const [nowHost, setNowHost] = useState<HTMLElement | null>(null)
  const [nowCountHost, setNowCountHost] = useState<HTMLElement | null>(null)
  const [recordsHost, setRecordsHost] = useState<HTMLElement | null>(null)
  const [recordsCountHost, setRecordsCountHost] = useState<HTMLElement | null>(null)
  const [stageHost, setStageHost] = useState<HTMLElement | null>(null)
  const [scenHost, setScenHost] = useState<HTMLElement | null>(null)
  const [crewHost, setCrewHost] = useState<HTMLElement | null>(null)
  const [queueHost, setQueueHost] = useState<HTMLElement | null>(null)
  const [nowTabsHost, setNowTabsHost] = useState<HTMLElement | null>(null)
  const [recordsTabsHost, setRecordsTabsHost] = useState<HTMLElement | null>(null)
  const [topActionsHost, setTopActionsHost] = useState<HTMLElement | null>(null)
  const [macroReadHost, setMacroReadHost] = useState<HTMLElement | null>(null)
  const [macroReadMetaHost, setMacroReadMetaHost] = useState<HTMLElement | null>(null)
  const [macroReadToken, setMacroReadToken] = useState(0)
  const [macroDetail, setMacroDetail] = useState<Readonly<{
    paragraphs: readonly string[]
    dataGaps?: readonly string[]
    generatedAt?: string
    trigger: HTMLElement | null
  }> | null>(null)
  const [tab, setTab] = useState<DragonWorkbenchTab>('now')
  const active = usePageActive()
  const [detail, setDetail] = useState<DragonWorkbenchDetail | null>(null)
  // 静态壳 DOM 只由 dangerouslySetInnerHTML 写一次；这里把元素本身 memo 住，
  // 避免挂载后状态变化导致 React 重新写入 innerHTML（会冲掉控制器绑上的交互状态）。
  const staticShell = useMemo(
    () => <div className="dragon-wb__static" dangerouslySetInnerHTML={{ __html: DRAGON_WORKBENCH_STATIC_HTML }} />,
    []
  )

  useEffect(() => {
    const node = rootRef.current
    if (node === null) return undefined
    // 静态 HTML 里的相对 assets 路径在应用路由下解析不到；用打包后的资源地址替换头像与立绘。
    const mark = node.querySelector<HTMLImageElement>('img.mark')
    if (mark !== null) mark.src = dragonUiUrl
    const hero = node.querySelector<HTMLImageElement>('img.hero')
    if (hero !== null) hero.src = dragonHeroUrl
    // 事件队列两列用丑牛 / 申猴官方立绘裁出的头部头像（只要一小块，不把整张立绘缩小）。
    const ox = node.querySelector<HTMLImageElement>('img[data-agent-avatar="ox"]')
    if (ox !== null) ox.src = oxHeadUrl
    const monkey = node.querySelector<HTMLImageElement>('img[data-agent-avatar="monkey"]')
    if (monkey !== null) monkey.src = monkeyHeadUrl
    const controller = mountDragonWorkbenchStaticController(node, {
      openDetail: (next) => { setDetail(next) },
      avatarUrl: (key) => ({ rat: ratHeadUrl, dog: dogHeadUrl, tiger: tigerHeadUrl, goat: goatHeadUrl })[key]
    })
    controllerRef.current = controller
    controller.setActive(active)
    setMacroHost(node.querySelector<HTMLElement>('#macroLive'))
    setNowHost(node.querySelector<HTMLElement>('#nowLive'))
    setNowCountHost(node.querySelector<HTMLElement>('#nowCount'))
    setRecordsHost(node.querySelector<HTMLElement>('#recordsLive'))
    setRecordsCountHost(node.querySelector<HTMLElement>('#recordsCount'))
    setStageHost(node.querySelector<HTMLElement>('#stageKpis'))
    setScenHost(node.querySelector<HTMLElement>('#scenLive'))
    setCrewHost(node.querySelector<HTMLElement>('#crewLive'))
    setQueueHost(node.querySelector<HTMLElement>('#queueLive'))
    setNowTabsHost(node.querySelector<HTMLElement>('#nowTabs'))
    setRecordsTabsHost(node.querySelector<HTMLElement>('#recordsTabs'))
    setTopActionsHost(node.querySelector<HTMLElement>('#topActions'))
    setMacroReadHost(node.querySelector<HTMLElement>('#macroReadLive'))
    setMacroReadMetaHost(node.querySelector<HTMLElement>('#macroReadMeta'))
    // 清掉旧版无事件隐藏留下的 hidden / is-no-scen，卡片不再空占网格行。
    const scenSection = node.querySelector<HTMLElement>('#scen')
    if (scenSection !== null) scenSection.hidden = false
    node.classList.remove('is-no-scen')
    const stopLiveData = startDragonWorkbenchLiveData(node)
    return () => {
      stopLiveData()
      controllerRef.current = null
      controller.destroy()
    }
    // The controller owns the static DOM subtree; it mounts once and activity is forwarded by the next effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    controllerRef.current?.setActive(active)
  }, [active])

  useEffect(() => {
    const node = rootRef.current
    if (node === null) return
    const now = node.querySelector<HTMLElement>('#now')
    const records = node.querySelector<HTMLElement>('#records')
    if (now !== null) now.hidden = tab === 'records'
    if (records !== null) records.hidden = tab !== 'records'
  }, [tab, nowHost, recordsHost])

  return (
    <div ref={rootRef} className="dragon-wb" data-dragon-workbench="static">
      {staticShell}
      {/* 宏观读数区块复用现成的国债收益率卡 / 利率数学期望 / 利率路径卡（不再手画曲线与表格）。 */}
      {macroHost === null ? null : createPortal(
        <DragonWorkbenchMacroLive {...(resolveText === undefined ? {} : { resolveText })} />, macroHost)}
      {nowHost === null ? null : createPortal(
        <DragonWorkbenchNowLive
          openDetail={setDetail}
          countHost={nowCountHost}
        />, nowHost)}
      {recordsHost === null ? null : createPortal(
        <DragonWorkbenchRecordsLive openDetail={setDetail} countHost={recordsCountHost} />, recordsHost)}
      {stageHost === null ? null : createPortal(<DragonWorkbenchStageLive />, stageHost)}
      {crewHost === null ? null : createPortal(<DragonWorkbenchCrew />, crewHost)}
      {scenHost === null ? null : createPortal(<DragonWorkbenchScenariosLive />, scenHost)}
      {queueHost === null ? null : createPortal(<DragonWorkbenchQueueLive />, queueHost)}
      {nowTabsHost === null ? null : createPortal(<DragonWorkbenchTabsSwitch value={tab} onChange={setTab} />, nowTabsHost)}
      {recordsTabsHost === null ? null : createPortal(<DragonWorkbenchTabsSwitch value={tab} onChange={setTab} />, recordsTabsHost)}
      {topActionsHost === null ? null : createPortal(
        <DragonWorkbenchTopActions
          {...(onOpenSettings === undefined ? {} : { onOpenSettings })}
          onMacroReadUpdated={() => { setMacroReadToken((value) => value + 1) }}
        />, topActionsHost)}
      {macroReadHost === null ? null : createPortal(
        <DragonWorkbenchMacroReadLive
          refreshToken={macroReadToken}
          metaHost={macroReadMetaHost}
          onOpenDetail={(detail, trigger) => {
            setMacroDetail({
              paragraphs: detail.paragraphs,
              ...(detail.dataGaps === undefined ? {} : { dataGaps: detail.dataGaps }),
              ...(detail.generatedAt === undefined ? {} : { generatedAt: detail.generatedAt }),
              trigger
            })
          }}
        />, macroReadHost)}
      {detail === null ? null : (
        <SideDrawer
          title={detail.title}
          placement="left"
          widthPx={560}
          onClose={() => { setDetail(null) }}
          returnFocusTo={detail.trigger}
          actions={<span className="tag gold">辰龙 · 事件驱动策略师</span>}
        >
          <div className="drawer-body" dangerouslySetInnerHTML={{ __html: detail.bodyHtml }} />
        </SideDrawer>
      )}
      {macroDetail === null ? null : (
        <SideDrawer
          title="宏观解读"
          placement="left"
          widthPx={560}
          onClose={() => { setMacroDetail(null) }}
          returnFocusTo={macroDetail.trigger}
          {...(macroDetail.generatedAt === undefined
            ? {}
            : { meta: <span>{formatTime(macroDetail.generatedAt)}</span> })}
        >
          <MacroReadDetailContent
            paragraphs={macroDetail.paragraphs}
            {...(macroDetail.dataGaps === undefined ? {} : { dataGaps: macroDetail.dataGaps })}
          />
        </SideDrawer>
      )}
    </div>
  )
}
