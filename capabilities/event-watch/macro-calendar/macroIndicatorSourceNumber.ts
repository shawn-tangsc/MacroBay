/**
 * 来源原文里的数：`"165"`、`"3.7%"`、`"+29K"`、`"-18"`。
 *
 * 解析不出就返回 `undefined`——**不把看不懂的字符串读成 0**。
 *
 * 从 `macroIndicatorReadService` 抽出来：卡片装配与「借备源预期」的比对都要它，留在其中一侧
 * 会变成第二个实现（两边口径一分叉，实际值比对就永远对不上）。
 */
export function parseSourceNumber(display: string | undefined): number | undefined {
  if (display === undefined) return undefined
  const cleaned = display.replace(/[\s,%＋+]/g, '').replace(/[Kk]$/, '')
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return undefined
  const value = Number(cleaned)
  return Number.isFinite(value) ? value : undefined
}
