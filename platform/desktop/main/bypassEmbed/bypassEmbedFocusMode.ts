/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * **聚焦模式**：把 ds-bot 的左侧栏（`.bt-side`）藏掉，只留会话区。抽屉承载这一页时用。
 *
 * ## 当前状态：**未使用**（2026-12-05 用户改形态）
 *
 * 用户定：抽屉里直接给**整页**（左栏、角色列表都在，自己点），不做「只显示会话」。
 * 所以 `bypassEmbed:focus` 通道与这里的内核**保留不删**（已验证、将来若要「只显示会话」还用得上），
 * 但**当前没有调用者**：前端组件已把抽屉开关处那两处 `focus(...)` 去掉。
 *
 * 要恢复：前端在抽屉真正打开后调 `focus(true)`、关闭路径先调 `focus(false)` 再报 0×0、最后收面板。
 * 这里**刻意不打任何「未使用」的启动日志**——没人用时保持安静，不制造噪音。
 *
 * ## 这是什么性质
 *
 * 盖它界面。它升级若改了结构/类名 → 侧栏又出来，**看得见**（不是静默变坏）。
 * 类名选的是它手写的稳定类名 `bt-side`（客户端 bundle 里是字面量），**不用 CSS Modules 哈希**——
 * 那些 `[class*="_xxx"]` 会随版本变。
 *
 * ## 三条纪律
 *
 * 1. **只注入一份**：同一时刻最多一张聚焦样式表；重复打开不叠加（key 只有一个）。
 * 2. **撤销必须是关闭路径的一部分**：「关闭后侧栏没回来」比「一开始就不藏」更糟——
 *    页签那边会一直少一栏。撤销失败要留具名日志。
 * 3. **页签不受影响**：抽屉关掉就撤，页签那边始终是完整界面。
 *
 * ## 一条未核（别当已知）
 *
 * 藏了侧栏 ≠ 一定停在小道童的会话上：它可能恢复上次打开的那条会话。真机确认后再决定
 * 要不要「打开时点一下主 Bot」——那属于注入，得单独判。
 */

/** 聚焦模式样式：只藏侧栏；会话区在它自己的 flex 里会撑满，不额外设宽度。 */
export const BYPASS_EMBED_FOCUS_CSS = `
.bt-side { display: none !important; }
`.trim()

export type FocusModeController = {
  /** 打开聚焦模式（幂等：已开就是 no-op）。 */
  enable: () => Promise<'enabled' | 'already' | `failed: ${string}`>
  /** 撤销聚焦模式（幂等；撤销失败要能被调用方记日志）。 */
  disable: () => Promise<'disabled' | 'already' | `failed: ${string}`>
  /** 当前是否处于聚焦模式（诊断用）。 */
  isEnabled: () => boolean
}

export type FocusModeHost = {
  insertCSS: (css: string) => Promise<string>
  removeInsertedCSS: (key: string) => Promise<void>
}

export function createFocusModeController(input: {
  host: () => FocusModeHost | null
  log?: (event: string, fields?: Record<string, unknown>) => void
}): FocusModeController {
  let cssKey: string | null = null

  return {
    enable: async () => {
      if (cssKey !== null) return 'already'
      const host = input.host()
      if (host === null) return 'failed: web-contents-unavailable'
      try {
        cssKey = await host.insertCSS(BYPASS_EMBED_FOCUS_CSS)
        return 'enabled'
      } catch (error) {
        cssKey = null
        return `failed: insert ${error instanceof Error ? error.message : String(error)}`
      }
    },
    disable: async () => {
      const key = cssKey
      if (key === null) return 'already'
      // 先把 key 清掉再撤：撤销失败时也不要把 key 留成一个「以为还开着」的状态。
      cssKey = null
      const host = input.host()
      if (host === null) {
        input.log?.('bypass-embed.focus-revoke-failed', { reason: 'web-contents-unavailable' })
        return 'failed: web-contents-unavailable'
      }
      try {
        await host.removeInsertedCSS(key)
        return 'disabled'
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        // 页签那边会一直少一栏，必须留痕（不许静默）。
        input.log?.('bypass-embed.focus-revoke-failed', { reason })
        return `failed: revoke ${reason}`
      }
    },
    isEnabled: () => cssKey !== null
  }
}
