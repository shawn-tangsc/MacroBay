/**
 * 写库失败的**错误原文**（诊断用）：一行、最多 200 字符。
 *
 * 为什么单独一处：`firstErrorCode` 只说「standard-write-failed」，五天 222 次报错里没人看得出是
 * 唯一索引撞了、还是值形状被拒——码是给机器的，原文是给人查的。两个地方用它：
 * 写入端取第一条错误原文、日志口再兜一次（调用方自己拼的长句子也进不了日志）。
 *
 * 不含凭据：SQLite 的约束错误只有表名与列名；这里也不做任何拼接，只截断与压行。
 */
const LIMIT = 200

export function describeCalendarWriteError(errorOrMessage: unknown): string {
  const raw = errorOrMessage instanceof Error
    ? errorOrMessage.message
    : typeof errorOrMessage === 'string' ? errorOrMessage : String(errorOrMessage ?? 'unknown')
  const oneLine = raw.replace(/\s+/gu, ' ').trim()
  return oneLine.length <= LIMIT ? oneLine : `${oneLine.slice(0, LIMIT - 1)}…`
}
