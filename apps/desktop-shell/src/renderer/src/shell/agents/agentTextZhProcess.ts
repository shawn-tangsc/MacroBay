import type { AgentTextProcess } from './agentTextProcessTypes'

/** 过程流的中文句子。这一屏所有读者可见的字都在这里，组件不拼人话。 */
export const agentTextZhProcess: AgentTextProcess = {
  processFlow: {
    title: '过程',
    open: '过程',
    loading: '正在读这一轮的过程…',
    beforeLedger: '这个会话早于过程记录上线，当时没有记录。',
    detailPrompt: '从左边选一步，看它做了什么。',
    epochSelectLabel: '时段',
    epochCount: (current, total) => `第 ${current} / ${total} 段`,
    epochBreak: '运行时重启过，以下是新的一段',
    stepCount: (count) => `${count} 步`,
    unknownSummary: (count, types) => types === '' ? `有 ${count} 步不认识` : `有 ${count} 步不认识（${types}）`,
    folded: (count) => `已折起 · ${count} 步`,
    expand: '展开',
    collapse: '收起',
    expandFailed: '这一段读不到，没法展开。',
    callWithoutResult: '这一步没有结果（这一轮中途停了）',
    unavailable: {
      ledgerUnavailable: '账本还没建好，这一屏读不到。',
      ledgerFuture: '这个库比当前版本新，这个版本读不懂它的形状。',
      ledgerVersionUnreadable: '账本版本读不出来，没法判断这一屏能不能读。',
      readFailed: '读这一屏时出错了。',
      sessionNotFound: '这个会话不在库里。',
      invalidInput: '这次请求的参数不成形。',
      upgradeApp: '升级应用'
    },
    detail: {
      what: '做了什么',
      got: '拿到什么',
      state: '状态'
    },
    kind: {
      turnStart: '轮次开始',
      turnEnd: '轮次结束',
      assistantText: '结论正文',
      toolCall: '调用工具',
      toolResult: '工具结果',
      approvalRequest: '请求审批',
      approvalDecision: '审批裁决',
      runtimeDiagnostic: '运行时诊断',
      unknown: '不认识的一步',
      other: '一步过程'
    },
    cause: {
      reader: '读者发起',
      channel: '手机通道',
      scheduled: '定时任务'
    },
    status: {
      ok: '拿到',
      error: '出错',
      denied: '被拒绝',
      timeout: '超时',
      cancelled: '已取消',
      success: '成功',
      paused: '已中断',
      failed: '失败'
    },
    approval: {
      waiting: '等待你确认',
      approved: '已批准',
      denied: '已拒绝',
      timedOut: '超时未处理',
      byReader: '读者',
      byChannel: '手机通道按策略处理',
      bySessionStop: '会话停止时收口',
      byRuntimeDispose: '运行时退出时收口',
      waited: (duration) => `等了 ${duration}`,
      waitedMs: (count) => `${count} 毫秒`,
      waitedSeconds: (count) => `${count} 秒`,
      waitedMinutes: (count) => `${count} 分钟`,
      who: '谁裁决的'
    },
    fields: {
      tool: '工具',
      product: '产品',
      callId: '调用编号',
      duration: '耗时',
      errorCode: '错误码',
      model: '模型',
      outcome: '终态',
      subtype: '诊断',
      approval: '裁决',
      noOutput: '这一步没有输出内容',
      separator: '：',
      truncatedTail: (count) => `已截断，共 ${count} 字`
    },
    source: {
      runtime: '运行时工具',
      product: '产品工具'
    }
  }
}
