/**
 * 作业定义 id 的唯一拼装/校验机制。平台不认识具体 namespace 或业务 id；拥有 handler 的包
 * 用自己声明的 namespace/suffix 拼出 id，并把这个 id 写进 manifest.jobs[].id。
 */
export function jobDefinitionIdOf(namespace: string, suffix: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(namespace)) {
    throw new Error(`job-definition-namespace-invalid:${namespace}`)
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(suffix)) {
    throw new Error(`job-definition-suffix-invalid:${suffix}`)
  }
  return `${namespace}.${suffix}`
}
