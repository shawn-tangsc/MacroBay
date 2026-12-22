import { sentimentCopyEn } from './copy.en'
/**
 * sentiment package copy (en-US) — the sentences the fear-greed settings face needs in S5.
 *
 * Keys follow `settings.intelligenceSources.*` (the keys the shared data-sources row components
 * read), plus the package's own `settings.fearGreed.*` (module title, cell labels, states).
 */
export const sentimentTextEn = {
  settings: {
    intelligenceSources: {
      sourceNames: {
        'alternative-fear-greed': 'Fear and greed index',
        'deribit-options': 'Deribit options'
      },
      openSourceConfig: 'Open the settings for {name}',
      cellEnabled: { disable: 'Stop reading the {cell} cell', enable: 'Read the {cell} cell again' },
      collectionPolicy: {
        collectionPreset: 'Collection Preset',
        frequency: 'Frequency',
        builtinCadence: 'Built-in cadence',
        builtinCadenceNote: 'This source is collected on a cadence built into the product; it cannot be changed here.',
        builtinCadenceNoteAria: 'About the built-in cadence',
        manualPresetNoteAria: 'About the collection preset',
        notConfigurableAria: 'About why this row cannot be changed',
        onDemandValue: 'On demand',
        onDemandNote: 'Read only when the chart draws; there is no collection cadence to set.',
        presets: {
          manual: 'Manual',
          balanced: 'Balanced',
          frequent: 'Frequent'
        },
        durationMinutes: '{count} minutes',
        durationHours: '{count} hours',
        readoutNextAt: 'Every {interval} · about {time}',
        readoutRunning: 'Every {interval} · collecting now',
        readoutNotStarted: 'Every {interval} · not started yet',
        readoutNextUnreadable: 'Every {interval} · next run unreadable',
        readoutManual: 'Manual: no automatic collection',
        readoutDisabled: 'Disabled, not collected',
        readoutUnscheduled: 'Not scheduled',
        readoutScheduleUnreadable: 'The collection schedule could not be read this time, so neither the interval nor the next run is shown.',
        presetIntervalsNote: 'Web pages 30 minutes / RSS 15 minutes / APIs 10 minutes / status pages 2 minutes / macro metrics 6 hours; Frequent is about 1/3 of Balanced, and the fastest is once a minute on status pages.',
        nextIsEstimateNote: '“Next” is derived from the interval and drifts with the job queue; it is not a promised time, and no countdown is shown while a run is in progress.',
        readoutEdgesNote: 'Manual only collects on demand or on an event, so it has no next run; when the schedule cannot be read it says so instead of showing 0 or “never”.'
      }
    },
    fearGreed: {
      moduleTitle: 'Fear & Greed and Downside Premium',
      cells: {
        index: 'Fear & Greed',
        skew: 'Options skew'
      },
      loading: 'Reading…',
      saveFailed: 'Save failed. Try again.',
      saveFailureRetry: 'Retry'
    }
  },
  ...sentimentCopyEn
}
