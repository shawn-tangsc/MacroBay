import type { AgentTextProcess } from './agentTextProcessTypes'

/** Process flow copy (English). Every reader-visible sentence on this screen lives here. */
export const agentTextEnProcess: AgentTextProcess = {
  processFlow: {
    title: 'Process',
    open: 'Process',
    loading: 'Reading this turn’s steps…',
    beforeLedger: 'This session predates process recording, so nothing was captured then.',
    detailPrompt: 'Pick a step on the left to see what it did.',
    epochSelectLabel: 'Segment',
    epochCount: (current, total) => `Segment ${current} of ${total}`,
    epochBreak: 'The runtime restarted — a new segment begins here',
    stepCount: (count) => `${count} step${count === 1 ? '' : 's'}`,
    unknownSummary: (count, types) => types === '' ? `${count} step(s) not recognised` : `${count} step(s) not recognised (${types})`,
    folded: (count) => `Folded · ${count} steps`,
    expand: 'Expand',
    collapse: 'Collapse',
    expandFailed: 'This range could not be read, so it cannot be expanded.',
    callWithoutResult: 'This step has no result (the turn stopped part-way)',
    unavailable: {
      ledgerUnavailable: 'The process ledger has not been set up, so this screen cannot read it.',
      ledgerFuture: 'This database is newer than this build, which cannot read its shape.',
      ledgerVersionUnreadable: 'The ledger version cannot be read, so this build cannot tell what it may read.',
      readFailed: 'Reading this screen failed.',
      sessionNotFound: 'This session is not in the database.',
      invalidInput: 'This request was not shaped correctly.',
      upgradeApp: 'Upgrade the app'
    },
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
    approval: {
      waiting: 'Waiting for you',
      approved: 'Approved',
      denied: 'Denied',
      timedOut: 'Timed out, never handled',
      byReader: 'Reader',
      byChannel: 'Phone channel, by policy',
      bySessionStop: 'Closed when the session stopped',
      byRuntimeDispose: 'Closed when the runtime exited',
      waited: (duration) => `waited ${duration}`,
      waitedMs: (count) => `${count} ms`,
      waitedSeconds: (count) => `${count} s`,
      waitedMinutes: (count) => `${count} min`,
      who: 'Decided by'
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
      separator: ': ',
      truncatedTail: (count) => `Truncated, ${count} chars in total`
    },
    source: {
      runtime: 'Runtime tool',
      product: 'Product tool'
    }
  }
}
