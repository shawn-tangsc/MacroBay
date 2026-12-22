import { useEffect, useId, useRef, type ReactElement } from 'react'

import { applyBazaarTraitPose, bazaarTraitStagger, BAZAAR_TRAIT_PERIOD_MS, BAZAAR_TRAIT_SEED } from './bazaarTraitMotion'

/**
 * 青尾 / 墨尾的内联 SVG 小人头像（2026-12-22 23:54 设计稿、index.html 2026-12-23 00:15 几何原样）。
 *
 * viewBox 100×100、fill: currentColor（青尾由 .dep.qing .badge 取 --cyan，墨尾取 --vio）、
 * 眼睛用 mask（-25 -25 150 150）挖空；六段分组逐字节照原稿，仅 mask id 用 React useId 唯一化。
 */
export function DeputyBadge(props: Readonly<{
  tone: 'qing' | 'mo'
  animate?: boolean
  reducedMotion?: boolean
  slot?: number
}>): ReactElement {
  const { tone, animate = true, reducedMotion = false, slot = 0 } = props
  const rawId = useId()
  const maskId = `bz-eye-${tone}-${rawId.replace(/[^a-zA-Z0-9_-]/gu, '')}`
  const svgRef = useRef<SVGSVGElement | null>(null)
  useEffect(() => {
    const svg = svgRef.current
    if (svg === null) return undefined
    if (reducedMotion) {
      applyBazaarTraitPose(svg, 0, true, BAZAAR_TRAIT_SEED)
      return undefined
    }
    if (!animate || typeof requestAnimationFrame !== 'function') return undefined
    let frame = 0
    const start = performance.now()
    const tick = (now: number): void => {
      const t = now - start
      const phase = ((t + bazaarTraitStagger(slot)) % BAZAAR_TRAIT_PERIOD_MS) / BAZAAR_TRAIT_PERIOD_MS
      applyBazaarTraitPose(svg, phase, false, BAZAAR_TRAIT_SEED)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(frame) }
  }, [animate, reducedMotion, slot])
  return (
    <svg ref={svgRef} className="badge trait-av" data-animal="monkey" data-seed="9" viewBox="0 0 100 100" fill="currentColor" aria-hidden="true" focusable="false"><defs><mask id={maskId} maskUnits="userSpaceOnUse" x="-25" y="-25" width="150" height="150"><rect x="-25" y="-25" width="150" height="150" fill="#fff"/><path className="eye-l" d="M33.32 41.56L33.26 40.58L33.45 39.63L33.89 38.75L34.54 38.02L35.35 37.48L36.28 37.17L37.26 37.11L38.22 37.3L39.1 37.74L39.83 38.39L40.37 39.2L40.68 40.13L42.68 50.44L42.74 51.42L42.55 52.37L42.11 53.25L41.46 53.98L40.65 54.52L39.72 54.83L38.74 54.89L37.78 54.7L36.9 54.26L36.17 53.61L35.63 52.8L35.32 51.87z" fill="#000"/><path className="eye-r" d="M47.62 39.97L47.55 39.08L47.71 38.19L48.1 37.38L48.68 36.69L49.43 36.18L50.27 35.88L51.17 35.81L52.06 35.97L52.87 36.36L53.56 36.95L54.07 37.69L54.37 38.54L56.38 48.03L56.45 48.92L56.29 49.81L55.9 50.62L55.32 51.31L54.57 51.82L53.73 52.12L52.83 52.19L51.94 52.03L51.13 51.64L50.44 51.05L49.93 50.31L49.63 49.46z" fill="#000"/></mask></defs><g className="figure" mask={`url(#${maskId})`}><g className="part" data-role="body" data-px="48" data-py="72"><path d="M62.0 72.0L61.6 74.7L60.6 77.2L58.9 79.5L56.7 81.4L54.1 82.8L51.1 83.7L48.0 84.0L44.9 83.7L41.9 82.8L39.3 81.4L37.1 79.5L35.4 77.2L34.4 74.7L34.0 72.0L34.4 69.3L35.4 66.8L37.1 64.5L39.3 62.6L41.9 61.2L44.9 60.3L48.0 60.0L51.1 60.3L54.1 61.2L56.7 62.6L58.9 64.5L60.6 66.8L61.6 69.3z" fill="currentColor" strokeWidth="0"/></g><g className="part" data-role="head" data-px="48" data-py="44"><path d="M64.0 44.0L63.6 47.1L62.4 50.1L60.5 52.7L58.0 54.9L54.9 56.6L51.6 57.6L48.0 58.0L44.4 57.6L41.1 56.6L38.0 54.9L35.5 52.7L33.6 50.1L32.4 47.1L32.0 44.0L32.4 40.9L33.6 37.9L35.5 35.3L38.0 33.1L41.1 31.4L44.4 30.4L48.0 30.0L51.6 30.4L54.9 31.4L58.0 33.1L60.5 35.3L62.4 37.9L63.6 40.9z" fill="currentColor" strokeWidth="0"/></g><g className="part" data-role="face" data-px="52" data-py="52"><path d="M63.9 53.7L63.2 56.1L62.0 58.2L60.3 60.1L58.2 61.6L55.8 62.5L53.2 63.0L50.5 62.9L47.9 62.2L45.5 61.1L43.4 59.5L41.8 57.5L40.6 55.2L40.1 52.8L40.1 50.3L40.8 47.9L42.0 45.8L43.7 43.9L45.8 42.4L48.2 41.5L50.8 41.0L53.5 41.1L56.1 41.8L58.5 42.9L60.6 44.5L62.2 46.5L63.4 48.8L63.9 51.2z" fill="currentColor" strokeWidth="0"/></g><g className="part" data-role="earL" data-px="28" data-py="46"><path d="M29.0 46.0L28.7 48.3L27.8 50.5L26.4 52.4L24.5 53.8L22.3 54.7L20.0 55.0L17.7 54.7L15.5 53.8L13.6 52.4L12.2 50.5L11.3 48.3L11.0 46.0L11.3 43.7L12.2 41.5L13.6 39.6L15.5 38.2L17.7 37.3L20.0 37.0L22.3 37.3L24.5 38.2L26.4 39.6L27.8 41.5L28.7 43.7z" fill="currentColor" strokeWidth="0"/></g><g className="part" data-role="earR" data-px="68" data-py="44"><path d="M85.0 44.0L84.7 46.3L83.8 48.5L82.4 50.4L80.5 51.8L78.3 52.7L76.0 53.0L73.7 52.7L71.5 51.8L69.6 50.4L68.2 48.5L67.3 46.3L67.0 44.0L67.3 41.7L68.2 39.5L69.6 37.6L71.5 36.2L73.7 35.3L76.0 35.0L78.3 35.3L80.5 36.2L82.4 37.6L83.8 39.5L84.7 41.7z" fill="currentColor" strokeWidth="0"/></g><g className="part" data-role="tail" data-px="56" data-py="72"><path d="M68.8 81.3L68.9 81.6L69.0 82.1L69.0 82.5L68.9 83.0L68.8 83.5L68.5 84.0L68.2 84.5L67.8 85.0L67.3 85.5L66.7 85.9L66.0 86.2L65.3 86.5L64.5 86.6L63.6 86.7L62.7 86.6L61.8 86.4L60.9 86.1L59.9 85.7L59.1 85.1L58.3 84.3L57.5 83.5L56.9 82.5L56.3 81.4L55.9 80.3L55.7 79.0L55.6 77.7L55.7 76.3L55.9 75.0L56.3 73.6L57.0 72.3L57.8 71.0L58.8 69.8L59.9 68.7L61.3 67.8L62.7 67.0L64.3 66.4L66.0 66.0L67.7 65.8L69.5 65.8L71.4 66.1L73.2 66.6L75.0 67.3L77.0 68.6L80.3 63.1L78.3 61.8L75.8 60.7L73.3 59.8L70.7 59.3L68.0 59.2L65.4 59.3L62.9 59.8L60.5 60.6L58.2 61.7L56.1 63.0L54.2 64.6L52.6 66.4L51.2 68.3L50.1 70.4L49.2 72.5L48.7 74.8L48.4 77.0L48.4 79.2L48.7 81.4L49.3 83.5L50.1 85.5L51.1 87.3L52.4 89.0L53.8 90.4L55.4 91.7L57.1 92.7L58.9 93.5L60.7 94.1L62.6 94.4L64.5 94.4L66.3 94.2L68.1 93.8L69.7 93.2L71.3 92.4L72.7 91.4L73.9 90.2L75.0 89.0L75.8 87.6L76.5 86.1L77.0 84.6L77.2 83.1L77.3 81.6L77.1 80.1z" fill="currentColor" strokeWidth="0"/></g><path d="M66.4 72.6L64.6 75.2L62.3 77.3L59.6 78.8L56.6 79.8L53.4 80.0L50.3 79.5L47.4 78.4L44.8 76.6L42.7 74.3L41.2 71.6L40.2 68.6L40.0 65.4L40.5 62.3L41.6 59.4L43.4 56.8L45.7 54.7L48.4 53.2L51.4 52.2L54.6 52.0L57.7 52.5L60.6 53.6L63.2 55.4L65.3 57.7L66.8 60.4L67.8 63.4L68.0 66.6L67.5 69.7z" fill="currentColor" fillOpacity="0.22" style={{ mixBlendMode: 'multiply' }} strokeWidth="0"/><path d="M44.2 31.9L44.8 34.0L44.8 36.3L44.3 38.6L43.3 40.7L41.8 42.6L39.9 44.1L37.7 45.3L35.4 46.0L32.9 46.1L30.6 45.8L28.4 45.0L26.4 43.7L24.9 42.1L23.8 40.1L23.2 38.0L23.2 35.7L23.7 33.4L24.7 31.3L26.2 29.4L28.1 27.9L30.3 26.7L32.6 26.0L35.1 25.9L37.4 26.2L39.6 27.0L41.6 28.3L43.1 29.9z" fill="currentColor" fillOpacity="0.42" style={{ mixBlendMode: 'screen' }} strokeWidth="0"/></g></svg>
  )
}
