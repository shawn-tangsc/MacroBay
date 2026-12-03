import type { AgentTextProcess } from './agentTextProcessTypes'

/** Process flow copy (English). Keys are the only source of sentences; components never compose them. */
export const agentTextEnProcess: AgentTextProcess = {
  processFlow: {
    title: 'Process',
    open: 'Process',
    loading: 'Reading this turn’s steps…',
    neverRecorded: 'This session has no process record yet.',
    turnNotStarted: 'This turn has no process events yet.',
    emptyIndex: 'There are no steps to show in this segment.',
    detailPrompt: 'Pick a step on the left to see what it did.',
    detail: {
      what: 'What it did',
      got: 'What it got',
      state: 'Status'
    },
    kind: {
      turnStart: 'Turn started',
      turnEnd: 'Turn ended',
      assistantText: 'Answer text',
      toolCall: 'Tool call',
      toolResult: 'Tool result',
      approvalRequest: 'Approval asked',
      approvalDecision: 'Approval decided',
      runtimeDiagnostic: 'Runtime diagnostic',
      unknown: 'Unrecognised step',
      other: 'Process step'
    },
    cause: {
      reader: 'Started by the reader',
      channel: 'From a phone channel',
      scheduled: 'Scheduled task'
    },
    status: {
      ok: 'Got it',
      error: 'Failed',
      denied: 'Denied',
      timeout: 'Timed out',
      cancelled: 'Cancelled',
      success: 'Succeeded',
      paused: 'Interrupted',
      failed: 'Failed'
    },
    fields: {
      tool: 'Tool',
      product: 'Product',
      callId: 'Call id',
      duration: 'Duration',
      errorCode: 'Error code',
      model: 'Model',
      outcome: 'Outcome',
      subtype: 'Diagnostic',
      approval: 'Decision',
      noOutput: 'This step produced no output content',
      truncatedTail: (count) => `Truncated, ${count} chars in total`
    },
    source: {
      runtime: 'Runtime tool',
      product: 'Product tool'
    }
  }
}
