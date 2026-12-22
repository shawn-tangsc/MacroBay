import { describe, expect, it } from 'vitest'

import {
  getDisposeChannelMaintenanceJobs,
  getDisposeJobRunRetention,
  getInstalledProductManifestIds,
  getJobRuntimeForDisposal,
  getPanelWorkspaceForDisposal,
  getProductIpcRegistryForDisposal,
  setDisposeChannelMaintenanceJobs,
  setDisposeJobRunRetention,
  setInstalledProductManifestIds,
  setJobRuntimeForDisposal,
  setPanelWorkspaceForDisposal,
  setProductIpcRegistryForDisposal
} from './slots'

describe('composition slots', () => {
  it('round-trips every mutable slot: the same reference comes back out', () => {
    const jobRuntime = { id: 'job-runtime' } as never
    const registry = { id: 'product-ipc' } as never
    const workspace = { id: 'workspace' } as never
    const retentionDispose = () => undefined
    const channelDispose = () => undefined

    setJobRuntimeForDisposal(jobRuntime)
    setProductIpcRegistryForDisposal(registry)
    setPanelWorkspaceForDisposal(workspace)
    setDisposeJobRunRetention(retentionDispose)
    setDisposeChannelMaintenanceJobs(channelDispose)
    setInstalledProductManifestIds(['manifest-1'])

    expect(getJobRuntimeForDisposal()).toBe(jobRuntime)
    expect(getProductIpcRegistryForDisposal()).toBe(registry)
    expect(getPanelWorkspaceForDisposal()).toBe(workspace)
    expect(getDisposeJobRunRetention()).toBe(retentionDispose)
    expect(getDisposeChannelMaintenanceJobs()).toBe(channelDispose)
    expect(getInstalledProductManifestIds()).toEqual(['manifest-1'])
  })
})
