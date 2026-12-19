/**
 * 利率路径读口的 IPC 方法 id（C7-2）。
 *
 * 方法名是能力包与产品服务之间的稳定契约：产品注册它、能力包的 surface 入口经
 * `invokeRegisteredMethod` 调它（产品 id 由生成的 method→product 路由表给出，包内不写产品 id）。
 */
export const POLICY_PATH_IPC_METHODS = Object.freeze({
  read: 'intelligence.macro.policyPath.read'
} as const)
