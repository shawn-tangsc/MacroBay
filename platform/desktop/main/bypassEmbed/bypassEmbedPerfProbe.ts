/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 计数器：把「AI 视图空闲 33.6% CPU 到底是谁在转」变成一条可读日志。**只诊断，正式版不留。**
 *
 * 为什么必须有它（2026-12-13 量测）：那块视图看得见但不跑时 33.6%，隐藏时也不停；只看 `ps`
 * 永远分不清那是 rAF 环、定时器轮询、还是长任务重渲染。所以注入一段只读脚本，每 5 秒把
 * 三样东西打一行：本周期 rAF 次数、定时器调度次数、长任务条数（外加 DOM 节点数）。
 *
 * **撤法（写在这里，别靠记）**：
 * 1. 默认就是关的——打包版（`isPackaged`）一律不开；开发期默认开，方便量；
 * 2. 临时关：环境变量 `MACROBAY_BYPASS_PERF_PROBE=0`；
 * 3. 彻底撤：删本文件，并删 `bypassEmbedHost.ts` 里 `perfProbe` 的三处接线
 *    （建视图时的 `perf-probe-enabled` 一行、`did-finish-load` 里的 `injectPerfProbe()`、
 *    `console-message` 里转发 `view-console` 的那一段）。
 *
 * 它**不许改页面行为**：定时器只数调用次数、原样转发原函数与原返回值；不改 DOM、不改样式。
 */

/** 页面侧打的每一行都以它开头；主进程按前缀识别，不看自然语言。 */
export const BYPASS_EMBED_PERF_PROBE_PREFIX = '[perf-probe]'

/**
 * 开关三档：env=0 强关、env=1 强开（打包版排障时用）、否则开发期开、打包版关。
 * 默认关打包版是硬要求：这段脚本不该出现在读者手里的版本里。
 */
export function perfProbeEnabled(
  env: Readonly<Record<string, string | undefined>>,
  isPackaged: boolean
): boolean {
  if (env.MACROBAY_BYPASS_PERF_PROBE === '0') return false
  if (env.MACROBAY_BYPASS_PERF_PROBE === '1') return true
  return !isPackaged
}

/**
 * 注入脚本。幂等（`__macrobayPerfProbe` 守着，SPA 内导航重复注入不会叠两份）。
 *
 * `timer` 数的是 setTimeout/setInterval 的**调度次数**，不是回调里干了多少活——它要回答的是
 * 「是不是有个轮询在空转」；`long` 是长任务条数（>50ms），回答「是不是每次唤醒都在重渲染」。
 */
export const BYPASS_EMBED_PERF_PROBE_JS = `(() => {
  if (window.__macrobayPerfProbe === true) return
  window.__macrobayPerfProbe = true
  const state = { raf: 0, timer: 0, long: 0 }
  const tick = () => { state.raf += 1; window.requestAnimationFrame(tick) }
  try { window.requestAnimationFrame(tick) } catch (error) {}
  const originalTimeout = window.setTimeout
  const originalInterval = window.setInterval
  const wrap = (original) => function (...args) { state.timer += 1; return original.apply(this, args) }
  try {
    window.setTimeout = wrap(originalTimeout)
    window.setInterval = wrap(originalInterval)
  } catch (error) {}
  try {
    new PerformanceObserver((list) => { state.long += list.getEntries().length }).observe({ entryTypes: ['longtask'] })
  } catch (error) {}
  originalInterval.call(
    window,
    () => {
      const report = ${JSON.stringify(BYPASS_EMBED_PERF_PROBE_PREFIX)} + ' raf=' + state.raf + ' timer=' + state.timer + ' long=' + state.long + ' dom=' + document.querySelectorAll('*').length
      state.raf = 0
      state.timer = 0
      state.long = 0
      console.log(report)
    },
    5000
  )
})()`
