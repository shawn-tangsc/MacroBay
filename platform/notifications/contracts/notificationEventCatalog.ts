/**
 * 通知事件目录（契约 §2–§4）：产品与平台**声明**事件，平台**批准**档位，读者只看到目录里有的。
 *
 * 边界：`platform/**` 不许 import 产品代码。所以目录只接受**注入**的声明列表——装配层把平台
 * 事件表与各产品 manifest 里的声明一起传进来，目录本身不认识任何产品。
 *
 * **生效值只读批准表**（契约 §4）：产品写了申请，平台没批，行为不变。登记时校验
 * 「申请 ⊆ 批准」（`channel` 例外：没批按未批准处理，不报错——否则产品要改一版 manifest 才能上架）。
 */

/** 三个本机落点。center 恒在，不可申请、不可关闭。 */
export type NotificationDisruptionLevel = 'toast' | 'popup' | 'desktop'
/** 申请侧：三个本机落点 + 一条出站通道。 */
export type NotificationRequestedLevel = NotificationDisruptionLevel | 'channel'
/** 生效侧：多一个恒在的 center（批准表可以写它，申请侧不行）。 */
export type NotificationApprovedLevel = NotificationRequestedLevel | 'center'

/** 声明（产品 manifest 与平台事件表同形，只是声明者不同）。 */
/** 类型标签的四值闭集（中文译法只认界面规范 §3：失败 / 要你处理 / 完成 / 提醒）。 */
export type NotificationCategory = 'failure' | 'needs-action' | 'completed' | 'reminder'

export type NotificationEventDeclaration = {
  /** 必须 `<productId>.` 前缀；id 的唯一出处是 `notification-event-ownership.md`。 */
  id: string
  /** 标题/正文的 i18n 键；句子由注入的解析端口按读者语言产出。 */
  titleKey: string
  bodyKey?: string
  bodyKeyByVariant?: Readonly<Record<string, string>>
  /**
   * 标题与理由的**变体**（契约 §3.2，2026-11-07 与 `bodyKeyByVariant` 同形补齐）。
   *
   * 为什么标题也需要变体：同一个事件在不同情形下标题的**语法**就不一样，不是填个参数能解决的。
   * 例如「美国 密歇根消费者信心初值 高于预期」在没有预期值时根本不成句——参数只有方向词的三个值，
   * 没有「不适用」这一档，硬塞就印出一句自相矛盾的话。理由同理：按重要性推送却写「达到意外阈值」，
   * 是一句假话。
   *
   * **不是 `rendered`**：那会把成品句子冻结进记录，以后改文案永远追不到历史。变体解析出的仍是
   * **键 + 参数**，措辞照旧由文案表给，历史跟着一起变好。
   */
  titleKeyByVariant?: Readonly<Record<string, string>>
  reasonKeyByVariant?: Readonly<Record<string, string>>
  /**
   * 声明者在源码里给这条事件起的**常量名**（如 `sampleEventLanded`）。
   *
   * 生产者门禁要靠它把源码里的 `SOME_TABLE.sampleEventLanded` 解析成事件 id。这份映射以前由平台
   * 去读产品的常量表文件获得——那等于平台认识产品的文件结构，产品挪一个文件平台就红。
   * 名字随声明走之后，平台只读声明，不读任何产品源码。
   */
  constantName?: string
  /** 「为什么推了」那一句，必填：没有收据就没法解释。 */
  reasonKey: string
  /** 读者要不要动手：决定提交期 `actions` 能不能是空数组，不是「一定有动作」。 */
  requiresUserAction: boolean
  /**
   * **诊断事件**：读者亲手点出来的那一下（今天只有通知链路自检）。
   *
   * 它是「可以批免打扰穿透」的**唯一**资格。判据不能靠 id、来源或提交请求上的 `namespace: 'test'`
   * ——那些都不说明「这是读者主动要的一次测试」。批准里写了穿透、声明却没这个标记，装配期就红。
   */
  diagnostic?: boolean
  /**
   * **关键事实**：真事件，发生即说，不看钟点（2026-11-27 架构师定形，Chief 拍板）。
   *
   * 今天只有「一级指标偏离预期」有资格拿它。与 `diagnostic` 互斥；`criticalFact === true` 必须同时
   * `category === 'reminder'`、`requiresUserAction === false`、`dedupeUnit === 'occurrence'`——
   * 语义就是「发生了、你不用动手、一次发生」，失败类、要人处理、持续状况不许拿它（装配期红）。
   * 额度**不写在声明里**：按类算，见 `notificationBypassQualification.criticalFactBypassPolicy`。
   */
  criticalFact?: boolean
  /**
   * 读者面向的类型标签（契约 v2.38）：**只能声明、不许推导**。
   *
   * 判据只有一条：**一次性（failure）还是一直不对劲（needs-action）**；`completed` 是"好了/做完了"，
   * `reminder` 是"发生了但你不用动手"。**「错误对读者可见、能重试」只是 `failure` 的典型样子，
   * 是说明、不参与判定**——只要它还叫"必要条件"，就仍在参与判定，N6 那类事件上能得出相反结论。
   *
   * 不许从 `severity`/`actions`/`requiresUserAction`/文案键反推：`severity` 在计划器里两处写死 `info`，
   * 推出来所有事件同一个标签——比推错更难发现。
   */
  category: NotificationCategory
  requestedDisruptionLevels: readonly NotificationRequestedLevel[]
  dedupeKeyTemplate?: string
  dedupeKeyBuilder?: 'moduleSignal' | 'sourceIssue'
  /** 键的粒度：一次发生（occurrence）还是一个持续状况（condition）。 */
  dedupeUnit: 'occurrence' | 'condition'
  conditionWindowMs?: number
  requestedBypassQuietHours?: boolean
  /**
   * 每天最多发几条，按 **UTC 自然日**分桶。缺省＝不限。
   *
   * 判在提交计划器**一处**，计数由平台从通知记录本身数（`sameEventToday`），生产者不许自己数：
   * 再数一遍就是第二套阈值，两边一漂，读到的条数和实际发出去的对不上。
   * 用 UTC 日而不是读者的「今天」，否则改一下时区就能多拿额度。
   */
  dailyLimit?: number
  /**
   * 相邻两条之间至少隔多久（毫秒），与 `dailyLimit` 配套，缺省＝不限。
   *
   * 「6 小时冷却」这类要求走这里，不写进生产者的判断——同一条规矩只允许有一个执行者。
   */
  minimumGapMs?: number
  /**
   * **手机这一档**每天最多打扰几个**去重故事**（同日同键只占一格），按 UTC 自然日。
   *
   * 与 `dailyLimit` 分开，因为两者管的事不同：那个是「这条事件今天不许再发」（整条拒收），
   * 这个是「今天已经打扰过读者几次」——超了照写通知中心，只是不再推手机。
   * 单独一套计数（2026-12-01：中心噪声把手机额度吃光，手机被折叠）。
   */
  channelDailyLimit?: number
  /**
   * 恢复事件清哪条报警（2026-12-11 遥信模型）：`{ eventTypeId, sameVar }`，写在声明里，
   * 是「谁清谁」的唯一出处。装配期校验：目标必须存在，`sameVar` 必须在目标的去重键模板里。
   */
  clears?: { readonly eventTypeId: string; readonly sameVar: string }
  deprecated?: boolean
}

/** 声明 + 批准值 + 归属：界面与运行时读的是这一份（一处合并，别处只引用）。 */
export type NotificationEventCatalogEntry = NotificationEventDeclaration & {
  /** 声明者：平台事件是 `platform`，产品事件是它的 productId（从 id 前缀取，不由声明自带）。 */
  productId: string
  approvedDisruptionLevels: readonly NotificationApprovedLevel[]
  approvedBypassQuietHours: boolean
  /**
   * 事件级表面选择的**组键**（契约 §5.5）：同一件事的两条通知共用一个键、共用一份选择。
   * 只有一条成员时它等同于自己；两条时可用面取两条批准表的**交集**。
   */
  surfaceGroup?: string
}

export type NotificationEventCatalog = {
  has: (id: string) => boolean
  get: (id: string) => NotificationEventCatalogEntry | undefined
  list: () => readonly NotificationEventCatalogEntry[]
  /**
   * 这类事件是不是**报警**（＝某条恢复事件 `clears` 的目标）。
   *
   * 报警走遥信状态机：进入报一次、恢复清一次，所以**时间窗对报警不成立**——窗口只会把
   * 一条长期没恢复的报警劈成两条，与「同一对象同一问题只有一条」直接打架（2026-12-12 产品口径）。
   * 判据从声明里派生，不新增字段：`clears.eventTypeId` 的集合就是报警全集。
   */
  isAlarmTarget: (id: string) => boolean
}

export type NotificationEventDeclarationSource = {
  /** `platform` 或产品的 productId（必须等于声明 id 的前缀）。 */
  productId: string
  events: readonly NotificationEventDeclaration[]
  /**
   * 这份来源自己的批准值（契约 §7.1b，2026-11-08）：**批准随声明走**，同一个 `productId` 只写一处。
   *
   * 迁移期它可以是 `undefined`——那样每条声明都会被 `notificationApprovalCoverage` 报成 `missing`，
   * 报数降到 0 之后才允许删平台表里的兜底。之后它改为必填（漏写编译期红）。
   */
  approval?: Readonly<Record<string, NotificationEventPolicyEntry>>
}

export type NotificationEventPolicyEntry = {
  approvedDisruptionLevels: readonly NotificationApprovedLevel[]
  approvedBypassQuietHours: boolean
  /**
   * 事件级表面选择的组键（契约 §5.5）：同一件事的两条通知写**同一个值**，读者的选择就只有一份。
   * 写在这里而不是另立一张组表：批准行是上限的唯一来源，组也属于上限，两处记必然漂移。
   */
  surfaceGroup?: string
}

export type NotificationEventPolicy = Readonly<Record<string, NotificationEventPolicyEntry>>

const REQUESTED_LEVELS: readonly NotificationRequestedLevel[] = ['toast', 'popup', 'desktop', 'channel']

/**
 * 建目录。校验在**登记时**做（不是提交时）：一份坏声明不该等到某天有人提交才发现。
 *
 * 校验四件：
 *  1. id 必须带 `<productId>.` 前缀（否则归属判不出，键也拼不对）；
 *  2. id 唯一（两个人登记同一个 id，合并时就没人说得清这是谁的事）；
 *  3. 申请档位都在闭集里、且不含 `center`；
 *  4. 申请 ⊆ 批准（`channel` 例外，见契约 §4）。
 */
/**
 * 谁允许省略 center（方案 §4）：一条属性判据，不靠人记、不看事件 id。
 *
 * 三项同时满足才算：提醒类、不需要读者动手、一次发生。额度/安全/连接类都在别的档里，天然被挡住。
 * 新增一条 reminder 事件会自动获得资格，但一旦它改成 `requiresUserAction` 就当场红。
 */
/**
 * 「发生了、你不用动手、一次发生」——**两条规矩共用这一份谓词**：
 * ① 批准档里可以省掉 `center`；② `criticalFact` 才能穿免打扰。
 *
 * 名字按**语义**取，不按某一条用途取：以前叫 `isNonActionableOccurrence`，改名是因为它一旦只为
 * 「省 center」放宽（比如允许 `completed`），**夜里能响的集合会跟着一起变大**，而改的人不会知道。
 * 要动这个函数，先想清楚两处都在用它。
 */
export function isNonActionableOccurrence(declaration: Pick<NotificationEventDeclaration, 'category' | 'requiresUserAction' | 'dedupeUnit'>): boolean {
  return declaration.category === 'reminder' &&
    declaration.requiresUserAction === false &&
    declaration.dedupeUnit === 'occurrence'
}

export function createNotificationEventCatalog(input: {
  sources: readonly NotificationEventDeclarationSource[]
}): NotificationEventCatalog {
  const entries: NotificationEventCatalogEntry[] = []
  const byId = new Map<string, NotificationEventCatalogEntry>()

  for (const source of input.sources) {
    for (const declaration of source.events) {
      if (!declaration.id.startsWith(`${source.productId}.`)) {
        throw new Error(`notification-event-prefix-mismatch:${source.productId}:${declaration.id}`)
      }
      if (byId.has(declaration.id)) {
        throw new Error(`notification-event-duplicate-id:${declaration.id}`)
      }
      // 数与冷却只接受正整数：0 会把「每天 0 条」变成永远静默，负数更没有意义。
      // 校验放在登记时，坏声明不该等到某天有人提交才发现。
      if (declaration.dailyLimit !== undefined &&
        (!Number.isSafeInteger(declaration.dailyLimit) || declaration.dailyLimit < 1)) {
        throw new Error(`notification-event-invalid-daily-limit:${declaration.id}:${String(declaration.dailyLimit)}`)
      }
      if (declaration.channelDailyLimit !== undefined &&
        (!Number.isSafeInteger(declaration.channelDailyLimit) || declaration.channelDailyLimit < 1)) {
        throw new Error(`notification-event-invalid-channel-daily-limit:${declaration.id}:${String(declaration.channelDailyLimit)}`)
      }
      if (declaration.minimumGapMs !== undefined &&
        (!Number.isSafeInteger(declaration.minimumGapMs) || declaration.minimumGapMs < 1)) {
        throw new Error(`notification-event-invalid-minimum-gap:${declaration.id}:${String(declaration.minimumGapMs)}`)
      }
      for (const level of declaration.requestedDisruptionLevels) {
        if (!REQUESTED_LEVELS.includes(level)) {
          throw new Error(`notification-event-invalid-requested-level:${declaration.id}:${String(level)}`)
        }
      }
      // 生效值只来自**这条声明所属来源自己的 `approval`**（契约 §7.1b）：
      // 平台一份、每个产品各一份，装配时不设兜底——没有第二个地方能批一条事件。
      const approval = source.approval?.[declaration.id]
      // 没有批准记录 = 只进中心（契约 §4 第二句）：**不报错**，因为「还没批」是合法状态。
      // 只有「有批准行、却和申请对不上」才是签过的表和声明打架，必须红。
      const approvedDisruptionLevels = approval?.approvedDisruptionLevels ?? ['center']
      if (approval !== undefined) assertRequestedWithinApproved(declaration, approvedDisruptionLevels)
      // center 是批准档之一，可以省略——但**只给这一种事件**：提醒类（reminder）、不需要读者动手、
      // 一次发生（occurrence）。失败、要读者处理、持续状况必须留在中心，否则读者会丢事实。
      // 违反就**装配期拒收**：静默按 required 补上，会让一张写错的批准表永远发现不了。
      if (!approvedDisruptionLevels.includes('center') && !isNonActionableOccurrence(declaration)) {
        throw new Error(`notification-event-center-omission-not-allowed:${declaration.id}`)
      }
      // 免打扰穿透只有两种资格，且互斥：诊断（读者亲手点的那一下）与关键事实（真事件、发生即说）。
      // 装配期挡三种写错，否则「谁能穿透」就退化成批准文件里的一行字，没有代码依据。
      // 旧码 `notification-event-bypass-not-diagnostic` 已改名成 `…-unqualified`：它现在会说出假话
      // （关键事实也能穿），旧码留在提交说明里方便查历史日志。
      if (declaration.diagnostic === true && declaration.criticalFact === true) {
        throw new Error(`notification-event-bypass-ambiguous:${declaration.id}`)
      }
      if (approval?.approvedBypassQuietHours === true
        && declaration.diagnostic !== true
        && declaration.criticalFact !== true) {
        throw new Error(`notification-event-bypass-unqualified:${declaration.id}`)
      }
      // 关键事实的语义就是「发生了、不用动手、一次发生」——与「可以省略 center」同一组条件，
      // 直接复用那一份判断，不在这里复制第二套。
      if (declaration.criticalFact === true && !isNonActionableOccurrence(declaration)) {
        throw new Error(`notification-event-critical-fact-not-a-fact:${declaration.id}`)
      }
      const entry: NotificationEventCatalogEntry = Object.freeze({
        ...declaration,
        productId: source.productId,
        approvedDisruptionLevels: Object.freeze([...approvedDisruptionLevels]),
        approvedBypassQuietHours: approval?.approvedBypassQuietHours === true,
        ...(approval?.surfaceGroup === undefined ? {} : { surfaceGroup: approval.surfaceGroup })
      })
      entries.push(entry)
      byId.set(entry.id, entry)
    }
  }

  // `clears` 的装配期校验：目标存在、且 sameVar 真的出现在目标的去重键模板里。
  // 写错的映射比没有映射更糟——它会让一条恢复事件静默地什么也不清。
  for (const entry of entries) {
    if (entry.clears === undefined) continue
    const target = byId.get(entry.clears.eventTypeId)
    if (target === undefined) {
      throw new Error(`notification-event-clears-unknown:${entry.id}:${entry.clears.eventTypeId}`)
    }
    const template = target.dedupeKeyTemplate ?? ''
    if (!template.includes(`{${entry.clears.sameVar}}`)) {
      throw new Error(`notification-event-clears-var-missing:${entry.id}:${entry.clears.sameVar}`)
    }
  }

  // 报警全集＝所有被 `clears` 指向的事件 id。派生而不是另立字段：`clears` 已经是「谁清谁」的
  // 唯一出处，再写一个 `isAlarm: true` 就是第二个出处，两边迟早漂。
  const alarmTargetIds = new Set(
    entries.map((entry) => entry.clears?.eventTypeId).filter((id): id is string => id !== undefined)
  )

  return Object.freeze({
    has: (id: string) => byId.has(id),
    get: (id: string) => byId.get(id),
    list: () => entries,
    isAlarmTarget: (id: string) => alarmTargetIds.has(id)
  })
}

function assertRequestedWithinApproved(
  declaration: NotificationEventDeclaration,
  approved: readonly NotificationApprovedLevel[]
): void {
  const approvedSet = new Set<NotificationApprovedLevel>(approved)
  for (const level of declaration.requestedDisruptionLevels) {
    // `channel` 的唯一例外：产品申请了、平台没批 → 按未批准处理，不报错（契约 §4）。
    if (level === 'channel') continue
    if (!approvedSet.has(level)) {
      throw new Error(`notification-event-requested-not-approved:${declaration.id}:${level}`)
    }
  }
}
