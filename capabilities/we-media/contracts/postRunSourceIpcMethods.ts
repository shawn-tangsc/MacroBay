/**
 * 发帖记录（只读）IPC 方法名（2026-12-20 随读 client 从产品契约迁入）。
 *
 * 能力包只写方法 id，不写产品 id：实际路由由平台 `invokeRegisteredMethod` 查生成表
 * `products/generated/productServiceRoutes.ts` 完成（产品注册接线保留 productId）。
 */
export const POST_RUN_SOURCE_IPC_METHODS = Object.freeze({
  postRunSource: 'intelligence.postRunSource'
} as const)
