import { useEffect, useId, useRef, type ReactElement } from 'react'

import {
  applyOxWorkbenchTraitPose,
  OX_WORKBENCH_TRAIT_PERIOD_MS,
  OX_WORKBENCH_TRAIT_SEED
} from './oxWorkbenchTraitMotion'

/** 铁角 / 弯角的丑牛矢量头像（原型 ox.svg 内联，按各自特征动；减少动效或不可见时静止）。 */
const OX_INNER = "<defs><mask id=\"__MASK__\" maskUnits=\"userSpaceOnUse\" x=\"-25\" y=\"-25\" width=\"150\" height=\"150\"><rect x=\"-25\" y=\"-25\" width=\"150\" height=\"150\" fill=\"#fff\"/><path class=\"eye-l\" d=\"M29.23 47.41L29.19 46.39L29.41 45.4L29.88 44.49L30.56 43.74L31.42 43.2L32.39 42.89L33.41 42.85L34.4 43.07L35.31 43.54L36.06 44.22L36.61 45.08L36.91 46.05L38.77 56.59L38.81 57.61L38.59 58.6L38.12 59.51L37.44 60.26L36.58 60.8L35.61 61.11L34.59 61.15L33.6 60.93L32.69 60.46L31.94 59.78L31.39 58.92L31.09 57.95z\" fill=\"#000\"/><path class=\"eye-r\" d=\"M47.45 45.91L47.38 44.97L47.55 44.05L47.95 43.2L48.56 42.48L49.34 41.95L50.22 41.64L51.16 41.56L52.08 41.73L52.93 42.14L53.65 42.75L54.18 43.52L54.49 44.41L56.55 54.09L56.62 55.03L56.45 55.95L56.05 56.8L55.44 57.52L54.66 58.05L53.78 58.36L52.84 58.44L51.92 58.27L51.07 57.86L50.35 57.25L49.82 56.48L49.51 55.59z\" fill=\"#000\"/><ellipse class=\"ring-hole\" cx=\"50\" cy=\"74\" rx=\"9\" ry=\"2.0\" fill=\"#000\"/></mask></defs><g class=\"figure\" mask=\"url(#__MASK__)\"><g class=\"part\" data-role=\"neck\" data-px=\"50\" data-py=\"88\" data-gpx=\"50\" data-gpy=\"52\"><path d=\"M70.0 88.0L69.5 89.6L68.0 91.0L65.6 92.4L62.5 93.5L58.7 94.3L54.5 94.8L50.0 95.0L45.5 94.8L41.3 94.3L37.5 93.5L34.4 92.4L32.0 91.0L30.5 89.6L30.0 88.0L30.5 86.4L32.0 85.0L34.4 83.6L37.5 82.5L41.3 81.7L45.5 81.2L50.0 81.0L54.5 81.2L58.7 81.7L62.5 82.5L65.6 83.6L68.0 85.0L69.5 86.4z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"head\" data-px=\"50\" data-py=\"52\" data-gpx=\"50\" data-gpy=\"52\"><path d=\"M82.0 52.0L81.2 55.6L78.8 58.9L75.0 62.0L70.0 64.5L63.9 66.4L57.1 67.6L50.0 68.0L42.9 67.6L36.1 66.4L30.0 64.5L25.0 62.0L21.2 58.9L18.8 55.6L18.0 52.0L18.8 48.4L21.2 45.1L25.0 42.0L30.0 39.5L36.1 37.6L42.9 36.4L50.0 36.0L57.1 36.4L63.9 37.6L70.0 39.5L75.0 42.0L78.8 45.1L81.2 48.4z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"muzzle\" data-px=\"50\" data-py=\"72\" data-gpx=\"50\" data-gpy=\"52\"><path d=\"M76.0 72.0L75.3 75.1L73.4 78.1L70.3 80.7L66.2 82.9L61.3 84.6L55.8 85.6L50.0 86.0L44.2 85.6L38.7 84.6L33.8 82.9L29.7 80.7L26.6 78.1L24.7 75.1L24.0 72.0L24.7 68.9L26.6 65.9L29.7 63.3L33.8 61.1L38.7 59.4L44.2 58.4L50.0 58.0L55.8 58.4L61.3 59.4L66.2 61.1L70.3 63.3L73.4 65.9L75.3 68.9z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"hornL\" data-px=\"30\" data-py=\"46\" data-gpx=\"50\" data-gpy=\"52\" data-lpx=\"30\" data-lpy=\"46\"><path d=\"M38.0 50.0L30.0 48.0L22.0 46.0L12.0 44.0L5.0 42.0L4.0 36.0L6.0 30.0L12.0 26.0L18.0 28.0L22.0 34.0L26.0 40.0L32.0 46.0L38.0 48.0z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"hornR\" data-px=\"70\" data-py=\"46\" data-gpx=\"50\" data-gpy=\"52\" data-lpx=\"70\" data-lpy=\"46\"><path d=\"M62.0 50.0L70.0 48.0L78.0 46.0L88.0 44.0L95.0 42.0L96.0 36.0L94.0 30.0L88.0 26.0L82.0 28.0L78.0 34.0L74.0 40.0L68.0 46.0L62.0 48.0z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"ring\" data-px=\"50\" data-py=\"74\" data-gpx=\"50\" data-gpy=\"52\"><path d=\"M66.0 74.0L65.6 75.2L64.4 76.4L62.5 77.4L60.0 78.3L56.9 79.0L53.6 79.4L50.0 79.5L46.4 79.4L43.1 79.0L40.0 78.3L37.5 77.4L35.6 76.4L34.4 75.2L34.0 74.0L34.4 72.8L35.6 71.6L37.5 70.6L40.0 69.7L43.1 69.0L46.4 68.6L50.0 68.5L53.6 68.6L56.9 69.0L60.0 69.7L62.5 70.6L64.4 71.6L65.6 72.8z\" fill=\"currentColor\" stroke-width=\"0\"/></g><path d=\"M60.5 74.0L60.2 74.5L59.5 75.0L58.2 75.4L56.5 75.8L54.6 76.1L52.3 76.2L50.0 76.3L47.7 76.2L45.4 76.1L43.5 75.8L41.8 75.4L40.5 75.0L39.8 74.5L39.5 74.0L39.8 73.5L40.5 73.0L41.8 72.6L43.5 72.2L45.4 71.9L47.7 71.8L50.0 71.7L52.3 71.8L54.6 71.9L56.5 72.2L58.2 72.6L59.5 73.0L60.2 73.5z\" fill=\"currentColor\" fill-opacity=\"0.9\" style=\"mix-blend-mode:multiply\" stroke-width=\"0\"/><path d=\"M76.5 76.8L75.0 79.0L72.9 80.8L70.2 82.1L67.1 82.7L63.7 82.7L60.3 82.1L56.9 80.9L53.8 79.1L51.1 76.9L49.0 74.3L47.5 71.5L46.7 68.6L46.7 65.8L47.5 63.2L49.0 61.0L51.1 59.2L53.8 57.9L56.9 57.3L60.3 57.3L63.7 57.9L67.1 59.1L70.2 60.9L72.9 63.1L75.0 65.7L76.5 68.5L77.3 71.4L77.3 74.2z\" fill=\"currentColor\" fill-opacity=\"0.22\" style=\"mix-blend-mode:multiply\" stroke-width=\"0\"/><path d=\"M42.3 38.2L42.8 40.4L42.8 42.7L42.2 44.9L41.1 47.0L39.6 48.8L37.6 50.3L35.4 51.4L33.0 52.0L30.6 52.1L28.2 51.7L26.1 50.8L24.2 49.5L22.7 47.8L21.7 45.8L21.2 43.6L21.2 41.3L21.8 39.1L22.9 37.0L24.4 35.2L26.4 33.7L28.6 32.6L31.0 32.0L33.4 31.9L35.8 32.3L37.9 33.2L39.8 34.5L41.3 36.2z\" fill=\"currentColor\" fill-opacity=\"0.42\" style=\"mix-blend-mode:screen\" stroke-width=\"0\"/></g>" as string

export function OxWorkbenchAvatar(props: Readonly<{
  tone: 'tiejiao' | 'wanjiao'
  animate: boolean
  reducedMotion: boolean
  slot?: number
}>): ReactElement {
  const { tone, animate, reducedMotion, slot = 0 } = props
  const rawId = useId()
  const maskId = 'ox-wb-av-' + tone + '-' + rawId.replace(/[^a-zA-Z0-9_-]/gu, '')
  const svgRef = useRef<SVGSVGElement | null>(null)
  useEffect(() => {
    const svg = svgRef.current
    if (svg === null) return undefined
    if (reducedMotion) {
      applyOxWorkbenchTraitPose(svg, 0, true)
      return undefined
    }
    if (!animate || typeof requestAnimationFrame !== 'function') return undefined
    let frame = 0
    const start = performance.now()
    const tick = (now: number): void => {
      const t = now - start
      const phase = ((t + slot * 420) % OX_WORKBENCH_TRAIT_PERIOD_MS) / OX_WORKBENCH_TRAIT_PERIOD_MS
      applyOxWorkbenchTraitPose(svg, phase, false, OX_WORKBENCH_TRAIT_SEED)
      frame = requestAnimationFrame(tick)
    }
    applyOxWorkbenchTraitPose(svg, 0, false, OX_WORKBENCH_TRAIT_SEED)
    frame = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(frame) }
  }, [animate, reducedMotion, slot])
  return <svg
    ref={svgRef}
    className="av-svg trait-av"
    data-animal="ox"
    data-seed="2"
    viewBox="0 0 100 100"
    fill="currentColor"
    aria-hidden="true"
    focusable="false"
    dangerouslySetInnerHTML={{ __html: OX_INNER.replace('__MASK__', maskId) }} />
}
