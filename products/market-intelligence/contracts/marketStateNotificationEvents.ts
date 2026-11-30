import type { NotificationEventDeclaration } from '../../../platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from './notificationEventDeclaration'

/**
 * 市场状态的两个通知事件（判据：腿状态 `45d7bc9a4`、相对强弱换人 `38c2d909d`）。
 *
 * 为什么单独成文件：`product.manifest.ts` 已经贴着 500 行门禁，新事件不该再往那里堆
 * （同 `notificationEventDeclaration` 抽出来的理由）。装配端仍从 manifest 读 `notificationEvents`，
 * 这里只是把这两条声明放在一处。
 */
export const marketStateNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  /**
   * 一条腿读不到、后来恢复。两种方向一条事件、三条正文：`legGap` 那一刻没交易、
   * `legFailed` 这次读取失败、`legRecovered` 读数回来了——原因不同，读者要做的事也不同，
   * 所以写成分开的变体，不靠参数拼半句。
   *
   * 申请档位是空数组：批准只批了 `center`（默认面，不写进申请），手机/桌面/提示一概不要——
   * 「我们没读到这条腿」不该叫醒人（产品经理 2026-11-30 签）。
   */
  notificationEvent('market-intelligence.market-state.leg-status', {
    category: 'reminder',
    bodyVariants: ['legGap', 'legFailed', 'legRecovered'],
    requiresUserAction: false,
    requestedDisruptionLevels: [],
    /**
     * 键 = 腿 + 这一状态 + **它开始的那一拍**——不是当前拍（产品经理 2026-11-30 的签署条件）。
     *
     * 按当前拍做键就是「按拍算」：一段中断（比如整个周末）每拍进一条，八条中午就吃光，
     * 而**恢复那条反而推不出来**——恢复恰恰是读者最需要的一条。按「状态 + 起点」做键：
     * 同一状态持续 → 键不变、不再推；状态变了（gap→failed→recovered）→ 变体与起点都变，推一条。
     */
    dedupeKeyTemplate: 'market-state-leg:{leg}:{variant}:{sinceBucket}',
    dedupeUnit: 'occurrence',
    /**
     * 15 = 5 条腿 × 3 种状态（`gap` / `failed` / `recovered`），一次完整来回正好装得下、不截尾
     * （产品经理 2026-11-30 签，撤回原建议的 12：12 在「五条腿各走一遍完整变化」时仍会截掉末尾
     * 那几条恢复，而恢复恰恰是读者最需要看到的）。这条只进中心、不占手机，15 条不算打扰；
     * 真要再高说明判据在抖，该修判据而不是抬上限。
     */
    dailyLimit: 15,
    requestedBypassQuietHours: false
  }),
  /**
   * 相对强弱换人。只判两种交叉，正文分两变体。
   *
   * 申请 `channel`：批准 `center` + `channel`（产品经理 2026-11-30 签），与 `signal.triggered` 同类；
   * 不进桌面——桌面只留给失败／需修正／系统状态。
   */
  notificationEvent('market-intelligence.market-state.relative-strength', {
    category: 'reminder',
    bodyVariants: ['leaderChange', 'btcEth'],
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    // 键 = 对 + 拍桶，与判据自己的 dedupeKey 逐字一致（`对@拍桶`）。
    dedupeKeyTemplate: 'relative-strength:{a}-{b}@{bucket}',
    dedupeUnit: 'occurrence',
    dailyLimit: 12,
    requestedBypassQuietHours: false
  })
])
