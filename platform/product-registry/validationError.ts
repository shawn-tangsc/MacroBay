/**
 * 产品注册表的校验错误类型（从 `validate.ts` 搬出，2026-12-09）。
 *
 * 搬走的原因不是它变大了，而是 `notificationManifest.ts` 要用它：
 * 留在 `validate.ts` 里会形成 `validate ⇄ notificationManifest` 的循环 import。
 * 原来从 `./validate` 取它的 19 处调用不需要改——那份照旧 re-export。
 */
export class ProductRegistryValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProductRegistryValidationError'
  }
}
