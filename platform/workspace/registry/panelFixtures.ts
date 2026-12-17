import type { WorkspacePanelRegistration } from '../contracts'
import { WorkspaceRegistrationPolicy } from '../policies'

export const panelFixtureRegistrations: readonly WorkspacePanelRegistration[] = [{
  panelId: 'platform.inspector',
  title: { 'zh-CN': '检查器', 'en-US': 'Inspector' },
  icon: 'file-text',
  module: 'platform.inspector',
  pageIds: ['platform.workspace-fixture'],
  supportedModes: WorkspaceRegistrationPolicy.modes,
  defaultMode: 'embedded',
  allowMultipleInstances: false,
  minSize: WorkspaceRegistrationPolicy.minSize,
  preferredSize: WorkspaceRegistrationPolicy.preferredSize,
  binding: { persistence: 'none', maxKeyBytes: WorkspaceRegistrationPolicy.maxBindingKeyBytes },
  lifecycleEvents: WorkspaceRegistrationPolicy.lifecycleEvents
}]
export const panelFixtureAllowlist = { pageIds: ['platform.workspace-fixture'], moduleIds: ['platform.inspector'] }
