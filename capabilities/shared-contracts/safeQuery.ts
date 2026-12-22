/** 只读查询的安全包装：读失败收敛成 `undefined`，由调用方按「读不到」处理，不把它当「空」。 */
export async function safeQuery<T>(query: () => Promise<T>): Promise<T | undefined> {
  try { return await query() } catch { return undefined }
}
