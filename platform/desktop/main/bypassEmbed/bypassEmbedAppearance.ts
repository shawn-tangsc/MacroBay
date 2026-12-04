/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 旁路页的两件外观要求（用户 2026-12-04）：跟着观潮的主题走、把它的品牌换成观潮。
 *
 * 主题（选 B：跟随标准信号，不注入）
 *  - 它自己有正式配置项：`dsh-client-ui-theme` 的 `ui-theme.preference = light | dark | system`，
 *    **默认 `system`**（`DEFAULT_PREFERENCE`），也就是跟随 `prefers-color-scheme`。
 *  - 所以只要让这一层的 `prefers-color-scheme` 与观潮一致就行：主进程把 `nativeTheme.themeSource`
 *    同步成观潮的 `themeMode`（观潮的设置项：`appSettings.themeMode`，`system` 时跟随系统）。
 *  - 好处：不碰它的界面，也不怕它升级；用户在观潮切深浅色，`nativeTheme` 一变，
 *    它那边的 media query 自然重算——**实时，不需要重载**。
 *  - 前提：用户没在它自己的设置里把 preference 改成 light/dark（那是他的选择，我们不强改）。
 *
 * 品牌（选 C：CSS 注入，最后手段）
 *  - 它那行品牌是 CSS Modules 的 DOM（`brandIdentity` / `brandMark` / `brandName`），
 *    profile、cordis.patch.yml、启动参数里都**没有**换名字/换 logo 的开关（已逐个查过）。
 *  - 所以只能盖掉。**这是覆盖它自己的界面**：它一升级，类名结构变了就会失效，
 *    失效时的表现是——**品牌字样又变回 `deepseek HARNESS`**，其它功能不受影响。
 *  - 找不到元素时什么都不发生（选择器不命中即无副作用），不会把页面弄坏。
 */

export type BypassEmbedThemeMode = 'light' | 'dark' | 'system'

/** 观潮的 `themeMode` → `nativeTheme.themeSource`。三个值一一对应，`system` 原样传。 */
export function nativeThemeSourceFor(mode: BypassEmbedThemeMode): BypassEmbedThemeMode {
  return mode === 'light' || mode === 'dark' ? mode : 'system'
}

/**
 * 品牌覆盖：把它的品牌行换成观潮的字样。
 *
 * 只做两件事：藏掉它那一行里的标识与文字，补一个「观潮」。颜色/字号走 `currentColor` 与它自己的
 * 版式基准，避免在别人的页面上再引一套 token。
 */
export const BYPASS_EMBED_BRAND_CSS = `
/* 旁路：观潮的品牌覆盖（见 platform/desktop/main/bypassEmbed/bypassEmbedAppearance.ts） */
[class*="brandMark"] { display: none !important; }
[class*="brandName"] { display: none !important; }
[class*="brandIdentity"]::after {
  content: "观潮";
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
  letter-spacing: 0.04em;
  color: currentColor;
  white-space: nowrap;
}
`

/** 主题同步：把观潮的 themeMode 落到 `nativeTheme.themeSource`（幂等，重复调用无副作用）。 */
export function createBypassEmbedThemeSync(input: {
  getThemeMode: () => Promise<BypassEmbedThemeMode>
  setThemeSource: (source: BypassEmbedThemeMode) => void
}): { sync: () => Promise<void> } {
  return {
    async sync() {
      let mode: BypassEmbedThemeMode
      try {
        mode = await input.getThemeMode()
      } catch {
        // 读不到设置就别动它：`system` 是它自己的默认，行为与没有这一层一样。
        return
      }
      input.setThemeSource(nativeThemeSourceFor(mode))
    }
  }
}
