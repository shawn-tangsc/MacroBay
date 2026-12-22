/**
 * funds-ledger 能力包按需读用的公开查询方法 id（B1，§4.1.9）。
 *
 * 包内客户端只写方法 id、不写产品 id：实际路由由平台 `invokeRegisteredMethod` 查生成表
 * `products/generated/productServiceRoutes.ts` 完成，能力包不认识产品名。
 */
export const FUNDS_LEDGER_PUBLIC_QUERY_METHODS = {
  queryCapitalConditionsSnapshot: 'intelligence.queryCapitalConditionsSnapshot'
} as const

export type FundsLedgerPublicQueryMethod =
  (typeof FUNDS_LEDGER_PUBLIC_QUERY_METHODS)[keyof typeof FUNDS_LEDGER_PUBLIC_QUERY_METHODS]
