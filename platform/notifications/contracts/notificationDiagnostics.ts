/**
 * 诊断出口的**条目形状**（runtime §2）。
 *
 * 从 `notificationContracts.ts` 拆出来：那个文件已经顶到 500 行硬线，而诊断条目增长的理由
 * （「哪种事实没人看就会变成黑箱」）与记录/设置契约完全不同。类型原样搬，行为零改动。
 */
import type { NotificationSubmitRejectionReason } from './notificationSubmitRejection'

/** 诊断出口：五类「没人看就会变成黑箱」的事实（runtime §2）。 */
export type NotificationDiagnosticsEntry = {
  code:
    | 'delegated'
    | 'unclaimed-producer'
    | 'claim-never-registered'
    /**
     * **产品自有、平台照发**（2026-12-08）：这个 producerId 由产品登记归属，但投递仍由平台做。
     *
     * 它不是问题，是**事实**：读者要能从日志里读出「这条事件没被让渡、平台仍然代发」，
     * 而不是看到一条含糊的 `unclaimed-producer` 就去补 claim——补了会把真实失败通知吞掉。
     */
    | 'platform-delivers-for-product'
    /**
     * 这一侧**只剩一种文案失败**（契约 v2.56 收窄）：按挑选顺序挑不出可发的成品——
     * 两份都没有、或选中的那一段里有裸键 / 花括号 / 内部 id / 指向本条通知的动作词（平台**只拦不改**）。
     *
     * **不建 `copy-action-withheld`**（Chief 2026-11-06 裁定）：源头没提交的那段平台根本看不见，
     * 建一个永远没有实例的码比没有更糟；产品侧的留痕由产品自己打日志。
     */
    | 'copy-unresolved'
    /**
     * **推送体到底拿了哪一份文案**（2026-12-07）：自动推送在手机上显示成「有一条新通知」，
     * 而库里 `rendered` 是完整的（用户第三次报同一症状）。`copy-unresolved` 只说「降级了」，
     * 说不了「降级前挑到了哪一版、被哪条规矩拦下」——这行把两者补齐。
     *
     * 只在**这一条会走手机**（`appliedLevels` 含 `channel`）时记：中心/桌面读到同一份内容，
     * 每条记录都记会把真故障淹掉。`titlePreview` / `bodyPreview` 各截 40 字，只为对账，
     * 不是读者文案，也不含凭据与路径。
     */
    | 'push-payload'
    /**
     * 动作标签解析不到，这条动作因此**不渲染**（v2.58）。带记录 id、动作 id 与键名，**不带句子**。
     *
     * 为什么必须记：标签是按钮的**名字**，名字没了按钮就凭空消失——读者只会以为「本来就没有」
     * 或「点过了」，而生产者那边一切正常。和 `copy-unresolved` 同一类：少一句话可以查，
     * 少一个入口不查就永远不知道。
     */
    | 'action-label-unresolved'
    | 'persist-failed'
    /** 提交**抛出**（读回坏了 / 规划器炸了 / 目录实现抛错）：与 `persist-failed` 互斥，同一失败只记一条。 */
    | 'submit-failed'
    /**
     * 推送**根本没有钩子**（`deliveryHooks.push` 缺席）：装配漏了出站端口。读者侧仍只有
     * `push-unavailable` 一个码，这四个是**诊断**码，不进读者可见闭集。
     */
    | 'push-hook-missing'
    /** 推送**没有派生入口**（`resolvePushChannel` 缺席）：装配漏了这根线（2026-11-08 事故的形态）。 */
    | 'push-resolver-missing'
    /**
     * 手机这一跳的**逐通道结果**（2026-12-08）：成功也要有一行。
     *
     * 由来：一次分析结论投递成功、库里 `delivery.push` 有回执，但日志里一个字都没有，
     * 排障只能靠翻库——「发出去了」和「根本没发」在终端的观感是一样的。
     * 每次推送**每个目标通道一行**；没发出去的（事件关、无目标、退避中）也各一行并带原因。
     */
    | 'push-delivery'
    /** 0 条通道：`channels.list()` 里就一条都没有——配置事实，不是瞬时失败。 */
    | 'push-target-none'
    /** 有通道、但没有一条是 `runtime-ready`：带状态直方图，说清「卡在哪种状态」。 */
    | 'push-target-not-ready'
    /**
     * 同一键的第二次提交想比**首次定档**更宽：按第一次（合并不升级），并记这一条。
     * 不记的话，生产者会遇到「我传了全档为什么只进中心」而毫无线索。
     */
    | 'narrowing-widened'
    /**
     * 读者点「推送到手机」在**判定阶段**被拒（记录不存在 / 版次不符 / 没通道 / 熔断中 / 表面非法）。
     * 这一支**不写记录**：`delivery.push` 只回答「推过没有」，没调用过通道就不该写。
     * 日志回答的是另一个问题——「这次操作发生了什么」，所以它必须是可查的一行。
     */
    | 'redeliver-rejected'
    /**
     * 同一组的两条通知，存量表面选择**不一致**（历史数据或半次写入）：读的时候按「都关」处理。
     * 记这一行是因为「都关」看起来跟读者自己关掉一模一样——不记，就没人知道少了什么。
     */
    | 'surface-selection-conflict'
    /**
     * 变更队列堵住了（2026-12-01）：一条操作跑过上限，或后来的调用等到期仍未轮到。
     * 它与 `submit-failed` 是两个码：那是「某次提交走不完」，这是「整条队列不再前进」——
     * 补救动作也不同（前者看那次提交，后者只能重启）。
     */
    | 'mutation-queue-stuck'
    /**
     * 提交**成功但没有发任何东西**（2026-12-09）：`merged`＝去重键命中已有记录（不新建、不重推），
     * `collapsed`＝当日写入额度用完（原文不落库，只更新聚合）。两条按契约都不重推，
     * 但「按设计不发」必须可查——否则读者问「为什么没收到」时手里只有一句「提交成功了」。
     */
    /**
     * 从属报警被根源压住、**只压上送**（2026-12-11 遥信模型）：记录仍进中心列表，
     * 读者能看到全貌；只是不推手机/桌面。`reason` 里带根源报警 id，便于回答「为什么没上手机」。
     */
    | 'alarm-suppressed'
    | 'submit-merged'
    | 'submit-collapsed'
    /** 提交被拒（`rejected`）**沿用拒绝码本身**，不发明第二个码：原因就是这行痕要回答的问题。 */
    | NotificationSubmitRejectionReason
  eventTypeId?: string
  producerId?: string
  /**
   * `copy-unresolved` 用：哪一条记录、哪个键、哪种语言解析不出来。
   * 用途是回答「这条为什么显示成兜底句」，**不是给读者看的**——它只进日志与开发工具。
   */
  recordId?: string
  key?: string
  /** `copy-param-missing` 用：消失的是哪一格参数（`taskName` 这类名字）。 */
  param?: string
  /** `redeliver-rejected` 用：拒绝码与**哪一步**拒的；`submit-failed` 用：错误类型名（不带 message）。 */
  reason?: string
  step?: 'surface' | 'target' | 'edition' | 'channel'
  language?: 'zh-CN' | 'en-US'
  /** 条数（这几种伤病都用它，不含通道名与凭据）。 */
  count?: number
  /** `push-delivery` 用：哪条通道、这一跳的结局（`sent-accepted` / `failed` / `queued`）。 */
  channelId?: string
  state?: string
  /** `push-delivery` 用：通道给的上游受理凭据（与记录里 `channels[].attemptId` 同一份）。 */
  attemptId?: string
  /**
   * `mutation-queue-stuck` 用：**哪一条操作**。`queue-watchdog` 记卡住的那条（队头）；
   * `queued-operation-timeout` 记被拒的那个调用方。
   */
  operation?: string
  /** `queued-operation-timeout` 用：队头那条是谁——只记名字，不带它的载荷。 */
  headOperation?: string
  /** `mutation-queue-stuck` 用：队头已经跑了多少毫秒。 */
  elapsedMs?: number
  /** `queued-operation-timeout` 用：这个调用方等了多久才被判超时。 */
  waitedMs?: number
  /** `push-target-not-ready` 用：**按状态**的通道条数（`{ 'runtime-ready': 0, 'credential-missing': 1 }`）。 */
  states?: Readonly<Record<string, number>>
  /** `push-payload` 用：这份推送体取自记录自己的成品（`rendered`）还是兜底句。 */
  source?: 'rendered' | 'fallback'
  /** `push-payload` 用：实际挑中的是哪一版；没挑中任何一版时不写。 */
  pickedLanguage?: 'zh-CN' | 'en-US'
  /** `push-payload` 用：成品被哪条规矩判成不可发（`undefined`＝没被拦）。 */
  /**
   * 这条推送体的**可疑点**（`empty` / `placeholder` / `key-only` / `action-directive`）。
   *
   * **只作诊断，不改变发送**（Chief 2026-12-07「投递层零审查」）：命中也照样原文发出，
   * 检查与 fail-fast 在组装端（构建器产出后立即校验），投递层只负责把这份字交到读者手里。
   * 有它，上游才知道自己的文案病在哪；没有它，就只能看到「读者收到一句话」。
   */
  blockedBy?: 'empty' | 'placeholder' | 'key-only' | 'action-directive'
  /** `push-payload` 用：标题前 40 字（对账用，不是读者文案）。 */
  titlePreview?: string
  /** `push-payload` 用：正文前 40 字（同上）。 */
  bodyPreview?: string
  /** 只有「提交被拒」这一支自带档位（同一出口要记 `error` 与 `info`，规则见 `rejectionTraceLevel`）；其它码由装配层定。 */
  level?: 'info' | 'warn' | 'error'
  at: string
}
export type NotificationDiagnosticsSink = (entry: NotificationDiagnosticsEntry) => void
