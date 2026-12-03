import './agentProcess.css'

/**
 * 过程流里**平台码表达不了**的两句话之一。
 *
 * 登记「组件表达不了」（2026-12-03）：
 *
 * - 要说的两句：①「这个会话早于过程记录上线，当时没有记录」——`StateView` 的 `empty` 闭集里
 *   没有这个原因码（`older-than-window` 的句子是「有数据但都在范围外」，而且强行动作 `widen-time-window`
 *   在这一屏是假按钮）；②「这个库比当前版本新，读不懂它的形状」——`error` 的 `needs-restart` 会给出
 *   「重启应用」的动作，而重启不会让它变好（要升级），给了就是假动作。
 * - 换它会怎样：这两处改用 `StateView` 时，要么动作是假的（读者点了没用），要么句子是错的
 *   （把「没记」说成「丢了」）。两条都比多一个局部状态块更糟。
 * - 撤销条件：`StateView` 的 `empty` 增加「早于记录上线」码、`error` 增加「库比本版本新」码
 *   （且不带动作）时，本组件删除，两处改为 `StateView`。
 *
 * 它只画一句陈述，**没有动作**：这两种处境里读者做任何操作都不会变好。
 */
export default function AgentProcessNotice({ sentence }: { sentence: string }): React.ReactElement {
  return (
    <p className="agent-process__notice" data-process-notice="">
      {sentence}
    </p>
  )
}
