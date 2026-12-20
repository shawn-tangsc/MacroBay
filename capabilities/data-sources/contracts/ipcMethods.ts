/**
 * data-sources 渲染层传输用的 IPC 方法 id（§4.1.10）。
 *
 * 能力包客户端只写方法 id、不写产品 id：实际路由由平台 `invokeRegisteredMethod`
 * 查生成的 `productServiceRoutes` 表完成。
 */
export const DATA_SOURCES_IPC_METHODS = Object.freeze({
  readCellEnabled: 'intelligence.readCellEnabled',
  setCellEnabled: 'intelligence.setCellEnabled',
  readCellSelection: 'intelligence.readCellSelection',
  setCellSelection: 'intelligence.setCellSelection',
  listDefinitions: 'intelligenceSources.listDefinitions',
  listProfiles: 'intelligenceSources.listProfiles',
  getSettingsView: 'intelligenceSources.getSettingsView',
  getAgentView: 'intelligenceSources.getAgentView',
  getPanelView: 'intelligenceSources.getPanelView',
  revealCredential: 'intelligenceSources.revealCredential',
  setCalendarEnabled: 'intelligenceSources.setCalendarEnabled',
  getPageState: 'intelligenceSources.getPageState',
  saveProfile: 'intelligenceSources.saveProfile',
  setEnabled: 'intelligenceSources.setEnabled',
  testCredentials: 'intelligenceSources.testCredentials',
  runNow: 'intelligenceSources.runNow',
  replayWindow: 'intelligenceSources.replayWindow',
  getHealth: 'intelligenceSources.getHealth',
  testConnection: 'intelligenceSources.testConnection',
  dashboardSourceConnectionTest: 'intelligence.dashboardSourceConnection.test',
  translationGetSettings: 'intelligenceTranslation.getSettings',
  translationSaveSettings: 'intelligenceTranslation.saveSettings',
  translationQueueMissing: 'intelligenceTranslation.queueMissing',
  translationRetryFailed: 'intelligenceTranslation.retryFailed',
  translationGetStatus: 'intelligenceTranslation.getStatus',
  translationGetModuleStatus: 'intelligenceTranslation.getModuleStatus'
} as const)
