/**
 * 按目录扫描的门禁根集：唯一清单。
 *
 * 能力包（`capabilities/`）也是界面/样式/状态代码的落点，只要某道门禁按目录扫，就必须把它算进来；
 * 根集放这里而不是各脚本各写一份，守卫（`gate-scan-roots.test.mts`）才能钉住每道都含 `capabilities`。
 */
export const GATE_SCAN_ROOTS = Object.freeze({
  'check-hex-color': Object.freeze(['apps', 'platform', 'products', 'capabilities']),
  'check-danger-color': Object.freeze(['apps', 'platform', 'products', 'capabilities']),
  'check-font-size-literals': Object.freeze(['apps', 'platform', 'products', 'capabilities']),
  'check-font-weight': Object.freeze(['apps', 'platform', 'products', 'capabilities']),
  'check-body-prose': Object.freeze(['apps', 'platform', 'products', 'capabilities']),
  'check-undefined-token': Object.freeze(['apps', 'platform', 'products', 'capabilities']),
  'check-tab-role': Object.freeze(['apps', 'products', 'platform', 'capabilities']),
  'check-role-switch': Object.freeze(['apps', 'products', 'platform', 'capabilities']),
  'check-async-initial-state': Object.freeze(['apps/desktop-shell/src', 'platform', 'products', 'capabilities']),
  'check-state-content-ternary': Object.freeze(['apps/desktop-shell/src', 'products', 'capabilities'])
})
