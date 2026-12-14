/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 计数器：把「AI 视图空闲 33.6% CPU 到底是谁在转」变成一条可读日志。**只诊断，正式版不留。**
 *
 * 为什么必须有它（2026-12-13 量测）：那块视图看得见但不跑时 33.6%，隐藏时也不停；只看 `ps`
 * 永远分不清那是 rAF 环、定时器轮询、还是长任务重渲染。所以注入一段只读脚本，每 5 秒把
 * 帧数、页面自己的 rAF 请求数、定时器调度次数、DOM 变更条数、长任务、正在跑的动画、节点数打一行。
 *
 * **撤法（写在这里，别靠记）**：
 * 1. 默认就是关的——打包版（`isPackaged`）一律不开；开发期默认开，方便量；
 * 2. 临时关：环境变量 `MACROBAY_BYPASS_PERF_PROBE=0`；
 * 3. 彻底撤：删本文件，并删 `bypassEmbedHost.ts` 里 `perfProbe` 的三处接线
 *    （建视图时的 `perf-probe-enabled` 一行、`did-finish-load` 里的 `injectPerfProbe()`、
 *    `console-message` 里转发 `view-console` 的那一段）。
 *
 * 它**不许改页面行为**：定时器与 rAF 只计数、原样转发原函数与原返回值；不改 DOM、不改样式。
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
 * **2026-12-14 教训：`raf` 会被误读成「每秒 100+ 个 rAF 回调」。** 它其实是我自己这条 vsync
 * 链路的计数：`raf=300/5s` 恰好 60/s，只说明「页面在 60Hz 刷新」，与 CPU 无关；日志间隔被拖长时
 * 会看到 511–772（仍是同一个 60/s，只是窗口变长）。所以字段全部改名，一个字段只回答一个问题：
 *
 * - `frames`：窗口内帧数（我这条链路）→ 60/s 就是 60Hz，掉到 20/s 说明页面在掉帧；
 * - `pageRaf`：**页面自己**请求了多少次 rAF（≈60/s 说明它有个每帧循环；0 说明每帧都是 CSS 驱动）；
 * - `timer`：setTimeout/setInterval 调度次数（轮询扇动），不含我自己的那一条；
 * - `mut`：MutationObserver 记到的变更条数（重渲染强度；节点数不变也可能在重渲染）；
 * - `long` / `ltmax`：>50ms 长任务条数与最长一条（毫秒）；
 * - `anim`：正在跑的 CSS 动画「总数/无限个/首个名字」——无限动画里只有动 non-transform/opacity 的
 *   才会每帧重绘（本仓那次 SMIL 事故就是这么烧起来的）；
 * - `dom`：节点数（长会话会一直涨）。
 */
export const BYPASS_EMBED_PERF_PROBE_JS = `(() => {
  if (window.__macrobayPerfProbe === true) return
  window.__macrobayPerfProbe = true
  const state = { frames: 0, pageRaf: 0, timer: 0, mut: 0, long: 0, ltMax: 0 }
  const nativeRaf = window.requestAnimationFrame
  const frame = () => { state.frames += 1; nativeRaf.call(window, frame) }
  try { nativeRaf.call(window, frame) } catch (error) {}
  // 数页面自己的 rAF 请求：我这条链路直接走 nativeRaf，不经过被包的 window.requestAnimationFrame。
  try {
    window.requestAnimationFrame = function (callback) {
      state.pageRaf += 1
      return nativeRaf.call(window, callback)
    }
  } catch (error) {}
  const originalTimeout = window.setTimeout
  const originalInterval = window.setInterval
  const wrap = (original) => function (...args) { state.timer += 1; return original.apply(this, args) }
  try {
    window.setTimeout = wrap(originalTimeout)
    window.setInterval = wrap(originalInterval)
  } catch (error) {}
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        state.long += 1
        if (entry.duration > state.ltMax) state.ltMax = Math.round(entry.duration)
      }
    }).observe({ entryTypes: ['longtask'] })
  } catch (error) {}
  try {
    new MutationObserver((records) => { state.mut += records.length }).observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true
    })
  } catch (error) {}
  originalInterval.call(
    window,
    () => {
      let animTotal = 0
      let animInfinite = 0
      let animName = '-'
      try {
        const running = document.getAnimations().filter((entry) => entry.playState === 'running')
        animTotal = running.length
        for (const entry of running) {
          const timing = entry.effect && entry.effect.getTiming ? entry.effect.getTiming() : undefined
          const infinite = timing !== undefined && timing.iterations === Infinity
          if (infinite) animInfinite += 1
          if (animName === '-' && entry.animationName !== undefined) animName = entry.animationName
        }
      } catch (error) {}
      const report = ${JSON.stringify(BYPASS_EMBED_PERF_PROBE_PREFIX)}
        + ' frames=' + state.frames
        + ' pageRaf=' + state.pageRaf
        + ' timer=' + state.timer
        + ' mut=' + state.mut
        + ' long=' + state.long
        + ' ltmax=' + state.ltMax
        + ' anim=' + animTotal + '/' + animInfinite + '/' + animName
        + ' dom=' + document.querySelectorAll('*').length
      state.frames = 0
      state.pageRaf = 0
      state.timer = 0
      state.mut = 0
      state.long = 0
      state.ltMax = 0
      console.log(report)
    },
    5000
  )
})()`
