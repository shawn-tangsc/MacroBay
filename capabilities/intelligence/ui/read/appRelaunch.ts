/**
 * 重启应用的平台出口（与市场观察/持仓面板同一个 `window.platform.app.relaunch()`）。
 *
 * 放在 ui/read 而不是 bazaar 里：bazaar 目录的静态阶段守卫禁止直接引用平台桥；
 * 这里只做一次存在性检查后调用，没有平台桥（测试/非桌面）时安静跳过。
 */
export function relaunchApp(): void {
  const host = globalThis as unknown as {
    window?: { platform?: { app?: { relaunch?: () => unknown } } }
  }
  const relaunch = host.window?.platform?.app?.relaunch
  if (typeof relaunch === 'function') {
    void relaunch()
  }
}
