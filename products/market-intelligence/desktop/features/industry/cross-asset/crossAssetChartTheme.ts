/**
 * 同起点收益率图的**主题**：颜色与字号都从宿主元素的 CSS 变量读，生产代码里不存颜色字面量。
 *
 * 与合并卡那三张图（`market-sentiment/defensivePremiumChartTheme.ts`）同一套做法，只是色板换成
 * 本卡自己的 `--mi-cross-asset-*`：五条线的颜色是**行 id 与线 id 同名**那一套，换主题时由
 * `CrossAssetObservationPanel.css` 的 remap 负责，这里只读名字。
 */

export type CrossAssetChartFonts = Readonly<{ body: number; meta: number }>

/** 拿不到 CSS 变量时用（用例、离屏首帧）：与 `tokens.css` 的两档一致。 */
export const CROSS_ASSET_CHART_FONTS_FALLBACK: CrossAssetChartFonts = { body: 12, meta: 11 }

export type CrossAssetChartPalette = Readonly<{
  text: string
  muted: string
  grid: string
  surface: string
  /** 五条线各自的颜色，键就是行 id / 线 id。 */
  lines: Readonly<Record<'index' | 'btc' | 'eth' | 'dxy' | 'gold', string>>
}>

const LINE_VARS = [
  ['index', '--mi-cross-asset-index'],
  ['btc', '--mi-cross-asset-btc'],
  ['eth', '--mi-cross-asset-eth'],
  ['dxy', '--mi-cross-asset-dxy'],
  ['gold', '--mi-cross-asset-gold']
] as const

const FONT_VARS = [['body', '--font-body'], ['meta', '--font-meta']] as const

/**
 * 读宿主元素的计算样式。**调用时才取全局**：宿主注入或测试替身都在模块加载之后生效，
 * 加载期把它绑死会让替身不生效（合并卡那边踩过）。
 */
function computedStyleOf(element: Element | null): CSSStyleDeclaration | undefined {
  if (element === null) return undefined
  const readStyle = globalThis.getComputedStyle
  return readStyle === undefined ? undefined : readStyle.call(globalThis, element)
}

export function readCrossAssetChartFonts(element: Element | null): CrossAssetChartFonts {
  const style = computedStyleOf(element)
  if (style === undefined) return CROSS_ASSET_CHART_FONTS_FALLBACK
  const read = (name: string, fallback: number): number => {
    const parsed = Number.parseFloat(style.getPropertyValue(name))
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
  }
  return {
    body: read(FONT_VARS[0][1], CROSS_ASSET_CHART_FONTS_FALLBACK.body),
    meta: read(FONT_VARS[1][1], CROSS_ASSET_CHART_FONTS_FALLBACK.meta)
  }
}

/**
 * 色板。读不到就是空串——那种环境只有用例与离屏首帧，不画给人看；真机上五条线各有值。
 * 空串交给 ECharts 就是「不设颜色」，不会画出黑线。
 */
export function readCrossAssetChartPalette(element: Element | null): CrossAssetChartPalette {
  const style = computedStyleOf(element)
  const read = (name: string): string => style?.getPropertyValue(name).trim() ?? ''
  return {
    text: read('--mi-cross-asset-text'),
    muted: read('--mi-cross-asset-muted'),
    grid: read('--mi-cross-asset-line'),
    surface: read('--mi-cross-asset-surface'),
    lines: {
      index: read(LINE_VARS[0][1]),
      btc: read(LINE_VARS[1][1]),
      eth: read(LINE_VARS[2][1]),
      dxy: read(LINE_VARS[3][1]),
      gold: read(LINE_VARS[4][1])
    }
  }
}