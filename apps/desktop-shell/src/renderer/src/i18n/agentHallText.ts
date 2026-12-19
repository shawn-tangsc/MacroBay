/**
 * 壳层殿的静态家具文案（B2b）：产品按 `HallOutlet` 传入的 `resolveText` 只解析**数据键**
 * （记录标题、声明字段标签、产品结论的 labelKey）；殿自己的按钮/标题/状态词/提示由这份壳内
 * 平台文案提供——壳不认识产品文案表。
 *
 * 词句与迁移前产品文案逐字相同（DOM 快照要逐项相等）；`status` 是生命周期状态词，
 * 与平台契约 `workLogLifecycleStatuses` 对齐。
 */
export const agentHallText = {
  'zh-CN': {
    title: '十二生肖殿',
    subtitle: '谁、什么时候、干了什么、成没成',
    subject: '「{object}」',
    objectMissing: '对象未提供',
    actorUnknown: '未知角色',
    retry: '重试',
    newRecords: '{count} 条新记录',
    unreadable: '有新记录没拉到',
    stalled: '疑似卡住，已 {minutes} 分钟无进展',
    monitorStalled: '停住了',
    lastProgress: '最后进展：{time}',
    disabled: '未启用',
    ruleTrigger: '触发规则：{rule}',
    usage: '今日用量 {amount}',
    dutyUnreadable: '祖师爷值班 · 值班数据读不到',
    filterOnly: '只看 {name}（点一下取消）',
    detailNoContent: '这类任务还没有详情内容',
    transferredDeepReview: '已转深评',
    handoffTo: '已交给 {name}',
    acceptedFrom: '从 {name} 接手',
    bodyExpired: '正文已按保留期清理',
    bodyUnknown: '正文在别的库，本库证不了',
    bodyUnsupported: '这一块结构未知',
    collapsedSummary: '今日 {today} 条 · 正在干 {running} · 今日用量 {usage}',
    collapse: '收起',
    expand: '展开',
    duty: '祖师爷值班：今日 {today} 条，最近 {last}，失败 {failed} 条',
    records: '{count} 条记录',
    reconciled: '补记',
    accountSent: '已发出',
    accountConflict: '记录说失败（以账为准）',
    booleanYes: '是',
    booleanNo: '否',
    close: '关闭',
    loadEarlier: '加载更早的记录',
    activityTitle: '正在干活',
    activityEmpty: '现在没有角色在干活',
    activityUnreadable: '状态未知（读不到）',
    cursorReset: '记录已清理，已重新载入',
    openDetail: '打开详情',
    surfaceMenu: '能力入口',
    failedReasonUnrecorded: '未记录原因',
    stepQueued: '排队中',
    stepPreparing: '准备中',
    stepAnalyzing: '分析中',
    stepPersisting: '写入中',
    stepNotifying: '通知中',
    stepRecovering: '补记中',
    usageLine: '{value} tok',
    usageInput: '输入',
    usageOutput: '输出',
    usageCalls: '调用',
    usageCached: '缓存命中',
    usageTokens: '{value} tok',
    usageCallCount: '{count} 次',
    status: {
      queued: '已排队',
      skipped: '已跳过',
      recorded: '只记事件',
      running: '进行中',
      succeeded: '已完成',
      failed: '失败',
      refused: '已拒绝',
      abandoned: '已中止',
      stopped: '已中止'
    }
  },
  'en-US': {
    title: 'Zodiac hall',
    subtitle: 'Who did what, when, and whether it worked',
    subject: '“{object}”',
    objectMissing: 'Object not provided',
    actorUnknown: 'Unknown role',
    retry: 'Retry',
    newRecords: '{count} new records',
    unreadable: 'New records could not be fetched',
    stalled: 'Possibly stuck, no progress for {minutes} minutes',
    monitorStalled: 'Stalled',
    lastProgress: 'Last progress: {time}',
    disabled: 'Not enabled',
    ruleTrigger: 'Triggered by {rule}',
    usage: 'Today {amount}',
    dutyUnreadable: 'On duty · figures unavailable',
    filterOnly: 'Only {name} (tap to clear)',
    detailNoContent: 'No detail content for this kind of task yet',
    transferredDeepReview: 'Sent for deep review',
    handoffTo: 'Handed to {name}',
    acceptedFrom: 'Accepted from {name}',
    bodyExpired: 'Body was cleared by the retention window',
    bodyUnknown: 'Body lives in another store; cannot verify here',
    bodyUnsupported: 'This part has an unknown shape',
    collapsedSummary: 'Today {today} · {running} running · used {usage}',
    collapse: 'Collapse',
    expand: 'Expand',
    duty: 'Channel master on duty: {today} today, last {last}, {failed} failed',
    records: '{count} records',
    reconciled: 'backfilled',
    accountSent: 'Sent',
    accountConflict: 'Record says failed (account wins)',
    booleanYes: 'Yes',
    booleanNo: 'No',
    close: 'Close',
    loadEarlier: 'Load earlier records',
    activityTitle: 'Working now',
    activityEmpty: 'No role is working right now',
    activityUnreadable: 'Status unknown (unreadable)',
    cursorReset: 'Records were cleaned up; reloaded',
    openDetail: 'Open details',
    surfaceMenu: 'Capability entries',
    failedReasonUnrecorded: 'Reason not recorded',
    stepQueued: 'Queued',
    stepPreparing: 'Preparing',
    stepAnalyzing: 'Analyzing',
    stepPersisting: 'Saving',
    stepNotifying: 'Notifying',
    stepRecovering: 'Backfilling',
    usageLine: '{value} tok',
    usageInput: 'Input',
    usageOutput: 'Output',
    usageCalls: 'Calls',
    usageCached: 'Cached',
    usageTokens: '{value} tok',
    usageCallCount: '{count} calls',
    status: {
      queued: 'Queued',
      skipped: 'Skipped',
      recorded: 'Recorded only',
      running: 'Running',
      succeeded: 'Succeeded',
      failed: 'Failed',
      refused: 'Refused',
      abandoned: 'Abandoned',
      stopped: 'Abandoned'
    }
  }
} as const

type CopyShape<T> = { [K in keyof T]: T[K] extends string ? string : CopyShape<T[K]> }

export type AgentHallText = CopyShape<(typeof agentHallText)['zh-CN']>

/**
 * 被 `StatusPill` / `IconButton` 当**字面键**用的那些键（组件只收键 + 解析器）。
 * 取值直接引用文案表（不另抄句子）；这份对象让源码扫描守卫能按属性路径看到 `agentHall.*` 键已声明。
 */
export const agentHallTextKeyDeclarations = {
  agentHall: {
    close: agentHallText['zh-CN'].close,
    disabled: agentHallText['zh-CN'].disabled,
    monitorStalled: agentHallText['zh-CN'].monitorStalled,
    status: {
      queued: agentHallText['zh-CN'].status.queued,
      skipped: agentHallText['zh-CN'].status.skipped,
      recorded: agentHallText['zh-CN'].status.recorded,
      running: agentHallText['zh-CN'].status.running,
      succeeded: agentHallText['zh-CN'].status.succeeded,
      failed: agentHallText['zh-CN'].status.failed,
      refused: agentHallText['zh-CN'].status.refused,
      abandoned: agentHallText['zh-CN'].status.abandoned,
      stopped: agentHallText['zh-CN'].status.stopped
    }
  }
} as const
