import { useLayoutEffect, useMemo, useRef } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'
import { CardZodiacMark, CardZodiacName } from '../../../pages/intelligence/CardZodiacMark'
import { CardStatusLight } from '@platform/ui/components/card-status-light'
import { Segmented } from '@platform/ui/components/segmented'
import { Info, Maximize2 } from 'lucide-react'

import { Popover, helpTrigger } from '@platform/ui/components/popover'

import { useProductTextKey } from '../../../shared/i18n/productTextKey'

import type { CockpitCardText } from '@capabilities/derivatives/ui'
import { renderCockpitCard, type CockpitCardRender } from '@capabilities/derivatives/ui'
import { cockpitTracePayload } from '@capabilities/derivatives/ui'

import artworkRaw from './assets/perp-cockpit-v13-artwork.svg?raw'
// 位图用 `?inline` 拿 data URI：构建后不再依赖相对路径，且 RGBA 原样保留（不许转 JPEG）。
import dogUrl from './assets/perp-zodiac-dog.jpg?inline'
import faceUrl from './assets/perp-flow-face.png?inline'
import needleUrl from './assets/perp-needle-cut.png?inline'
import needleGreenUrl from './assets/perp-needle-green.png?inline'
import needleRedUrl from './assets/perp-needle-red.png?inline'
import hubUrl from './assets/perp-hub-cut.png?inline'
import ringUrl from './assets/perp-ring-v3.png?inline'
import baseUrl from './assets/perp-base-cut.png?inline'

import './cockpitCard.css'

/**
 * 合约驾驶舱卡面（2026-12-08）：**原型的 SVG 原样注入**，只把数据写进去。
 *
 * 用户硬要求样式 1:1 还原冻结版 `perp-cockpit-v13-final-2026-12-08.html`：圆心/半径/间距/字号/颜色/透明度
 * 一个都不许改，也不许重画刻度与色带。所以美术层直接是定稿那一张 SVG（`perp-cockpit-v13-artwork.svg`，
 * 从原型逐字节抽出，只把外链切图换成模块引用），组件只做三件事：
 * 1. 注入美术层；
 * 2. 按数据写文字、转指针、画价位尺与三条线（`renderCockpitCard`）；
 * 3. 指针微摆 ±1.5°（双频正弦），`prefers-reduced-motion` 下静止。
 */
export type CockpitCardProps = Readonly<{
  /** 第一阶段：定稿里的冻结值；第二阶段换成 `cockpitCardView` 的真读数。 */
  render: CockpitCardRender
  text: CockpitCardText
  asset: 'btc' | 'eth'
  onAssetChange: (asset: 'btc' | 'eth') => void
  /** 打开抽屉（卡头那一行是唯一入口）。 */
  onOpen?: () => void
  /** 卡头那颗警告灯的状态（闭集，颜色只是提示，读屏靠可访问名）。 */
  tone?: 'ok' | 'warn' | 'bad' | 'muted'
  /** 兜底渲染（没拿到任何宿主数据，用的是定稿样例值）：卡上必须显式标出来。 */
  fallback?: boolean
  /** 入口按钮的 ref：抽屉关闭后把焦点还给它。 */
  entryRef?: React.RefObject<HTMLButtonElement | null>
}>

/**
 * 美术层**没有动效**（2026-12-13，主窗渲染进程烧 CPU 那次的根因）。
 *
 * 冻结版原型里有两条 `animateTransform`（17s / 26s，反向转整圈发光描边组，上千条 `<line>`）。
 * 它是 SMIL 不是 CSS 动画：Chrome 的 SMIL 不走合成器，**每一帧都在主线程重绘整块 SVG
 * 并重新光栅化**。真机实测（dev，仪表盘，同一台机同一手法）：这张卡在屏上时主窗渲染进程 37–42% CPU、
 * GPU 进程 46–52%，物理内存 2.0GB 且 80–300MB/分钟单调上涨（vmmap 里 1.4GB 落在 V8/Blink 的
 * Tag 253/255，不是图形纹理）；把卡滚出视口后同一时刻 GPU 回落到 1.8%、DOM 节点一个没少。
 *
 * 处置（用户 2026-12-13：「去掉左右的 css 动画」「这种耗能的动画都删掉」）：动画元素**删净**，
 * 不是「播一次即停」——进看板还转 17 秒同样是要删的那一类，而且它卡的正是「在屏上就重绘」。
 * 两次旋转都是整圈（360°），终态与无变换同形，所以删掉元素后构图、几何、配色、尺寸 0 改动。
 * 判据：静止 10 秒、间隔 1 秒两张图逐像素差为 0。
 * 守卫：`cockpitArtworkMotion.test.ts`（资产里出现任何 `animate*` 元素即红）。
 */

/** 美术层里的外链切图换成模块 URL：一处替换，避免再拷一份 svg 进仓库。 */
const ARTWORK: string = artworkRaw
  // `replaceAll`：针切图在美术层里出现三次、铬钮两次，只换第一处就是三个破图。
  .replaceAll('{{ASSET:perp-zodiac-dog.jpg}}', dogUrl)
  .replaceAll('{{ASSET:perp-flow-face.png}}', faceUrl)
  .replaceAll('{{ASSET:perp-needle-cut.png}}', needleUrl)
  .replaceAll('{{ASSET:perp-needle-green.png}}', needleGreenUrl)
  .replaceAll('{{ASSET:perp-needle-red.png}}', needleRedUrl)
  .replaceAll('{{ASSET:perp-hub-cut.png}}', hubUrl)
  .replaceAll('{{ASSET:perp-ring-v3.png}}', ringUrl)
  .replaceAll('{{ASSET:perp-base-cut.png}}', baseUrl)

/**
 * `{ __html }` **对象本身**必须是模块级常量。
 *
 * 每帧/每次渲染新建一个 `{ __html: ARTWORK }` 时，React 会把「危险 HTML 变了」当成真事、
 * 重新设置整段 innerHTML——整卡闪一下就是这么来的（2026-12-08 真机：关掉指针动效后仍整卡闪）。
 * 字符串相同不够，对象引用也要相同，React 才会认为这块内容没变。
 */
const ARTWORK_HTML = Object.freeze({ __html: ARTWORK })

/** 内容签名：只有读数真的变了才写 DOM；父级每轮重渲染不再重写美术层的图与尺。 */
function renderSignature(render: CockpitCardRender): string {
  return JSON.stringify(render)
}

export function CockpitCard(props: CockpitCardProps): React.JSX.Element {
  const host = useRef<HTMLDivElement | null>(null)
  const resolveText = useProductTextKey()

  const render = useMemo(() => props.render, [props.render])

  // 写数据：每次读数变了就重写一次（美术层是 innerHTML，React 不接管它的子节点）。
  const signature = useMemo(() => renderSignature(render), [render])
  const applied = useRef<string>('')

  // 用 layout effect：写值发生在**绘制之前**。放在 useEffect 里，空槽位会先被画出来一帧；
  // 一旦写值那一步因为任何原因没跑到，屏幕上就是没有字的一张卡（2026-12-08 真机）。
  useLayoutEffect(() => {
    const element = host.current
    if (element === null) return
    // 内容没变就一个字都不写：父级每轮重渲染不该让图与尺重画（这是「整卡闪」的第二条来源）。
    if (applied.current !== signature) {
      // 失败留痕：真机上「只有表、没有字」时，先看这个属性，再看 data-cockpit-applied。
      try {
        const failed = renderCockpitCard(element, render)
        applied.current = signature
        // 坏掉的步骤名留下来排障；屏上仍按「哪块缺就哪块空着」走，不回退整卡。
        if (failed.length === 0) element.removeAttribute('data-cockpit-apply-failed')
        else element.setAttribute('data-cockpit-apply-failed', failed.join(','))
      } catch (error) {
        element.setAttribute('data-cockpit-apply-failed', String(error).slice(0, 200))
      }
    }
    bindTabs(element, props.text, props.asset, props.onAssetChange)
    // 写值跑完的标记：真机上「只剩表、没有字」时，先看这个属性在不在。
    element.setAttribute('data-cockpit-applied', '1')
    element.closest('.mi-cockpit-card')?.setAttribute('data-cockpit-applied', '1')
  }, [signature, render, props.text, props.asset, props.onAssetChange])

  // 指针**不动**：只在数据变化时写一次读数角。
  //
  // 微摆因真实机上持续闪烁被撤回（2026-12-08，用户两次报「还在闪」）：先改成 CSS 合成层、
  // 又去掉针上的染色滤镜（改预染色切图），真机上仍闪；按用户「不管你用什么方法，反正不能闪」，
  // 直接停掉。**要恢复必须先证明不闪**（同一台机器上连续采集无闪帧），否则不要再加回来。

  return (
    <div className="mi-cockpit-card" role="group" aria-label={props.text.title}
      {...(props.fallback === true ? { 'data-cockpit-fallback': '1' } : {})}
      // 每个上屏数值的取数出处（字段 + 算式 + 时点）：排障与验收用，读者不可见。
      data-cockpit-trace={cockpitTracePayload(render.obsAsOf)}>
      {/* 美术层：`__html` 是模块级常量对象，React 只在首次挂载时写一次（重渲染不会重设）。 */}
      {/*
        * 卡头是**真 DOM**（用户 2026-12-09 两次指出：头像与标题跟别的卡对不上）。
        * 浮在美术层原来那条带上面，卡高与美术层几何一行不动；
        * 美术层里那三样（18px 头像圆 / 11.5px 无字重标题 / 7px OBS）由 CSS 藏掉。
        */}
      <div className="mi-cockpit-card__head" data-card-head>
        {/* 卡名用 `h2` + `data-card-title-with-zodiac`：与「未羊 · 资金面」「子鼠 · 市场状态」同一结构，
            字号/字重/行高由共享的卡名档给，不再自己写一套。
            徽记移出 h2（用户 2026-12-09：灯要排在徽记与卡名之间），h2 里只剩卡名。 */}
        <CardZodiacMark moduleId="open-interest" glyphOnly />
        <h2 data-card-title-with-zodiac>
          <CardZodiacName moduleId="open-interest" /><span className="mi-card-zodiac__card-name mi-cockpit-card__name">{props.text.cardName}</span>
          {props.fallback === true ? (
            // 「这一屏是样例」是说明，按界面通则收进 ⓘ（触发器紧跟卡名右侧，与其它卡的 ⓘ 同一位置）；
            // `data-cockpit-sample` 留着：真机与用例靠它认「这一屏是兜底值」，不靠一段正文。
            <span className="mi-cockpit-card__sample" data-cockpit-sample="1">{helpTrigger({ text: props.text.sampleValuesNote })}</span>
          ) : null}
        </h2>
        {/* 灯在徽记与卡名之间：DOM 写在 h2 之后、靠 order 排第 2 位，读屏先念卡名再念状态词。
            状态词由组件自己按平台词表解析（`ui.cardStatus.*`）：产品词表里没有这几个平台键，
            以前把产品解析器塞进来，读屏读到的是空串。 */}
        {props.tone === undefined ? null : (
          <span data-card-head-light>
            <CardStatusLight tone={props.tone} />
          </span>
        )}
        {/* 卡名后紧跟 ⓘ（4px）：描述性文字默认不可见，悬停/聚焦才出。 */}
        <Popover
          content={<span>{props.text.cardInfo}</span>}
          trigger={(triggerProps) => (
            <IconButton
              {...triggerProps}
              ariaLabelKey="pages.intelligence.portal.dashboard.cockpit.cardInfoAria"
              icon={Info}
              onSelect={() => undefined}
              resolveText={resolveText}
              size="sm"
              variant="plain" />
          )} />
        <span className="mi-cockpit-card__right">
          <Segmented
            items={[
              { value: 'btc', labelKey: 'pages.intelligence.portal.dashboard.cockpit.assetBtc' },
              { value: 'eth', labelKey: 'pages.intelligence.portal.dashboard.cockpit.assetEth' }
            ]}
            value={props.asset}
            onChange={(next) => { props.onAssetChange(next === 'eth' ? 'eth' : 'btc') }}
            ariaLabelKey="pages.intelligence.portal.dashboard.cockpit.assetGroup"
            resolveText={resolveText}
          />
          {props.onOpen === undefined ? null : (
          <span className="mi-cockpit-card__open">
            <IconButton
              ariaLabelKey="pages.intelligence.portal.dashboard.cockpit.openAria"
              icon={Maximize2}
              onSelect={() => { props.onOpen?.() }}
              ref={props.entryRef}
              resolveText={resolveText}
              size="sm"
            />
          </span>
          )}
        </span>
      </div>
      {/* OBS 行改由 DOM 渲染（11/1.5/400 muted），落在美术层原来那行的位置上，不留空。 */}
      <p className="mi-cockpit-card__obs" data-cockpit-obs="1">{props.render.obs}</p>
      <div className="mi-cockpit-card__artwork" ref={host} dangerouslySetInnerHTML={ARTWORK_HTML} />
      {/* 美术层：`__html` 是模块级常量对象，React 只在首次挂载时写一次（重渲染不会重设）。 */}
    </div>
  )
}

/**
 * BTC/ETH 切换：美术层里那两颗药丸就是原型的位置，给它们加上按钮语义与键盘支持
 * （原型只有 onclick，键盘到不了；这里补 role/tabindex/Enter/Space，视觉一格不动）。
 */
function bindTabs(
  root: HTMLElement,
  text: CockpitCardText,
  asset: 'btc' | 'eth',
  onAssetChange: (asset: 'btc' | 'eth') => void
): void {
  const pairs = [
    { id: 'tabB', labelId: 'tabBt', value: 'btc' as const, label: text.assetBtc },
    { id: 'tabE', labelId: 'tabEt', value: 'eth' as const, label: text.assetEth }
  ]
  for (const pair of pairs) {
    const hit = root.querySelector<SVGGElement>(`#${pair.id}`)
    if (hit === null) continue
    const active = pair.value === asset
    hit.setAttribute('role', 'button')
    hit.setAttribute('tabindex', '0')
    hit.setAttribute('aria-pressed', active ? 'true' : 'false')
    hit.setAttribute('aria-label', pair.label)
    hit.style.cursor = 'pointer'
    // 原型用同一个 pick() 改这两颗药丸的描边与填充；颜色收在美术层的类里，源码里不出现色值。
    hit.setAttribute('class', active ? 'ck-tab-on' : 'ck-tab-off')
    const label = root.querySelector<SVGTextElement>(`#${pair.labelId}`)
    if (label !== null) label.setAttribute('class', active ? 'ck-tab-text-on' : 'ck-tab-text-off')
    hit.onclick = () => { onAssetChange(pair.value) }
    hit.onkeydown = (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      onAssetChange(pair.value)
    }
  }
}
