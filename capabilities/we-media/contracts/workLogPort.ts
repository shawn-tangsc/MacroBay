import type { WorkLogEntryInput } from '@platform/agent-hall/contracts/workLog'
import type { WorkLogListItem } from '@platform/agent-hall'

/**
 * 发帖线用到的**工作记录端口**（2026-12-18 W2 端口化）。
 *
 * 落库实现（`workLogStore`）留在产品侧，由装配根注入；能力包只声明自己用的三个动作：
 * 写一版、读一条链、翻一页。入参/行形状全部取自 `@platform/agent-hall`，不在能力包里另立一套。
 *
 * 为什么不是 `Pick<WorkLogStore, …>`：那是产品类型，能力层 import 它会被 G2 判红；
 * 而这三个方法的形状本来就是平台契约，照平台写即可结构匹配。
 */
export type PostWorkLogStorePort = Readonly<{
  /** **唯一写入口**：所有行都从这里进库。 */
  appendWorkLog: (entry: WorkLogEntryInput) => unknown
  /** 整条 revision 链（读不到与读失败由实现区分，能力包不猜）。 */
  detail: (workKey: string) => Readonly<{ items: readonly WorkLogListItem[] }>
  /** 最新一页（启动补叫醒用）。 */
  list: (input?: Readonly<{ limit?: number; reportableOnly?: boolean; includeUnproductive?: boolean }>) => Readonly<{ items: readonly WorkLogListItem[] }>
}>

/** 只写不读的调用方（工作流主路径）用这一半。 */
export type PostWorkLogAppendPort = Pick<PostWorkLogStorePort, 'appendWorkLog'>
