/**
 * 百分比数字串（不含 `%` 与符号）：用户 2026-12-26 定「就保留 5 位」——**固定 5 位小数**，
 * 四舍五入到第 5 位（不再按源值多留位数，也不让浮点尾巴带出 12 位）。
 *
 * 调用方负责加 `+` / `−`（或 `-`）与 `%`；四舍五入成 `0.00000` 时由调用方去掉负号。
 */
export function percentFixedFive(value: number): string {
  return Math.abs(value).toFixed(5)
}
