/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 观潮的波形标记，给旁路页的品牌覆盖用（左上角品牌块与空态欢迎块同一枚）。
 *
 * **为什么内联一份源文本，而不是引用文件或读盘**
 *  - 注入的那一页是**另一个源**（`127.0.0.1:<port>`）：样式里的 `url('.../mark.svg')`
 *    在那里解不出来。它不报错，只是**静默不显示**——用户看到的是「观潮」两个字旁边空一块。
 *  - 主进程运行时也读不到：渲染层那份由 Vite 打进 renderer 包，产物里没有同名文件。
 *  - 用 `resources/icon.png` 更不行：1024×1024 内联约 40KB，缩到 18px 也是糊的。
 *
 * **唯一来源**仍是 `apps/desktop-shell/src/renderer/src/assets/brand/mark.svg`。
 * 这里是它的逐字拷贝，由 `brandMark.test.ts` 与源文件比对：改了一处不改另一处当场红，
 * 同步不靠记忆。
 */
export const BRAND_MARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" role="img" aria-label="MacroBay mark">
  <path d="M11 36h9l4-12 7 22 5-15 3 5h14" fill="none" stroke="#E8B45A" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="32" cy="32" r="2.8" fill="#E8B45A"/>
</svg>`

/**
 * 编成样式里能用的 data URL。
 *
 * 必须整段 `encodeURIComponent`：裸 `#` 在 CSS 里是颜色起始，`stroke="#E8B45A"` 会被截断，
 * 结果是图标缺一半——而且同样不报错。
 */
export const BRAND_MARK_DATA_URL = `data:image/svg+xml,${encodeURIComponent(BRAND_MARK_SVG)}`
