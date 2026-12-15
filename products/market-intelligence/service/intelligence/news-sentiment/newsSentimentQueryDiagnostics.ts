/**
 * 「这次为什么读不出列表」的具名留痕（2026-12-02）。
 *
 * 面板那侧只有一个通用的「舆情暂时不可用」，读者和我们都拿不到原因；`app.log` 里当时一条
 * 相关记录都没有。两种原因分开记：`query-invalid-input`（入参不合法）与 `query-threw`
 * （读口没挂上／SQL 失败／依赖缺失，附带异常名）。
 */
export function logQueryUnavailable(reason: 'query-invalid-input' | 'query-threw', detail: Readonly<Record<string, unknown>>): void {
  console.warn(JSON.stringify({ marker: 'MI_NEWS_SENTIMENT_QUERY_UNAVAILABLE', reason, ...detail }))
}
