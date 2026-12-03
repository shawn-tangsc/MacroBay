/**
 * 舆情库打不开时**为什么**打不开——三种原因分开，别再合成一句「暂时不可用」。
 *
 * 用户 2026-12-03 报「每次刚启动都是读取失败」：`catch { store = undefined }` 把原因全吞了，
 * 界面只剩一句通用文案，重试也永远好不了（版本比当前新这一类重试无用）。三种原因读者要做的事
 * 完全不同，所以码必须传到界面：
 *
 * - `version-newer`：这份数据是**更新版本**写的（`storedVersion > schemaVersion`），本构建读它
 *   等于把别人的格式当自己的事实。**重试无用**，要更新应用；
 * - `corrupt-quarantined`：文件已经不是 SQLite 库／已损坏，现场已复制成 `.corrupt-*`，
 *   需要重建（历史可能缺一段）；
 * - `unavailable`：锁、权限、路径之类**打不开**，可以重试。
 *
 * 放在 `contracts/`：渲染层要按它分文案，进不了服务层；服务层与渲染层读同一份。
 */
export const NEWS_SENTIMENT_STORAGE_REASONS = ['version-newer', 'corrupt-quarantined', 'unavailable'] as const

export type NewsSentimentStorageReason = (typeof NEWS_SENTIMENT_STORAGE_REASONS)[number]

/**
 * 从错误消息里认出原因。**按包含匹配，不做精确相等**：IPC 会把错误包一层
 * （`Error invoking remote method … Error: <code>`），精确相等永远不成立。
 */
export function newsSentimentStorageReasonOfMessage(message: string): NewsSentimentStorageReason {
  if (message.includes('news-sentiment-storage-version-newer')) return 'version-newer'
  if (message.includes('news-sentiment-storage-corrupt')) return 'corrupt-quarantined'
  return 'unavailable'
}
