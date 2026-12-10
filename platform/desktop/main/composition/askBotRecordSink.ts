/**
 * `ask_bot` 的记录端口（2026-12-10 §12，两问版）：**平台只定义形状，不写产品库**。
 *
 * 为什么是注入端口：`ask_bot` 在主进程装配里，而 `mi_work_log` 的写点在产品模块内；
 * 平台 import 产品违反分层规矩，所以只在这里定义形状。
 * 形状与投递 sink 一样：产品侧注册实现，平台侧只调它。
 *
 * 两问的形状决定了一件事：`deliverable` 与 `processText` 来自**两次不同的提问**
 * （`post` 类：Q1 派活 → Q1 正文即交付；Q2 追问过程 → Q2 正文即记录）。
 * 所以这里没有任何标记、解析或切分——哪段是成稿由「问了哪一句」决定，不由正文内容决定。
 *
 * 边界：
 *  - **交付不等记录**：Q1 回来先交付；Q2 空或失败 → `processText: null`，记录照写（`deliverable` 还在），
 *    殿里能看到「这次干过、过程没拿到」，而不是整条消失；
 *  - **未注入 → no-op + 一条具名日志，交付照发**（记录是观测，不能把已经拿到的成稿变失败）；
 *  - 记录抛错同样只记日志，不改交付结果；
 *  - 同一 `requestKey` 只落一条记录由实现方保证（`work_key = askbot:<requestKey>` 天然唯一）。
 */
export type AskBotRecordEntry = Readonly<{
  kind: 'post' | 'lookup' | 'analysis'
  /**
   * `post`：Q2 的正文（第二问要来的判断过程）；没拿到是 `null`，不是空串——
   * 「拿不到」与「拿到了但为空」是两种状态，不许合并。
   * `lookup` / `analysis`：只问一次，过程与答案是同一段，这里给 `null`，记录侧不重复存。
   */
  processText: string | null
  /** 交付给读者的正文：`post` 是 Q1 正文，`lookup` / `analysis` 是整段。原样，不裁剪。 */
  deliverable: string
  botName: string
  requestKey: string
  at: number
}>

export type AskBotRecordSink = (entry: AskBotRecordEntry) => void | Promise<void>

let sink: AskBotRecordSink | null = null

/** 产品侧注册一次；传 null 撤销（测试用）。 */
export function setAskBotRecordSink(next: AskBotRecordSink | null): void {
  sink = next
}

export function getAskBotRecordSink(): AskBotRecordSink | null {
  return sink
}

/**
 * 记一条。返回这次到底写没写：
 *  - `'written'`：注入的实现在跑（它自己抛错也会被吞掉，见下）；
 *  - `'no-sink'`：没人注册——只落一条日志，交付照发；
 *  - `'failed'`：实现抛错——只落日志，交付照发。
 */
export async function recordAskBotRun(
  entry: AskBotRecordEntry,
  log: (event: string, fields: Record<string, unknown>) => void
): Promise<'written' | 'no-sink' | 'failed'> {
  if (sink === null) {
    log('ask-bot-record-skipped', { reason: 'no-sink', requestKey: entry.requestKey, kind: entry.kind })
    return 'no-sink'
  }
  try {
    await sink(entry)
    return 'written'
  } catch (error) {
    log('ask-bot-record-failed', {
      requestKey: entry.requestKey,
      kind: entry.kind,
      message: error instanceof Error ? error.message : String(error)
    })
    return 'failed'
  }
}
