/**
 * Desktop Shell Main 入口。
 *
 * 产品发现规则：
 * - 仅允许 import 生成的 `@products/generated/*` 聚合产物
 * - 禁止直接 import 具体产品实现目录（见 shellProductDiscoveryBoundary.test.ts）
 */
import { installStdioBrokenPipeGuard } from '@platform/desktop/main/stdioBrokenPipeGuard'
import { bootstrapDesktopApp } from '@platform/desktop/main/app'
import { reportDesktopBootstrapFailureOnStartup } from '@platform/desktop/main/desktopBootstrapFailureWiring'
import { productManifests } from '@products/generated/productManifests'
import { productAgentToolRegistrations } from '@products/generated/productAgentToolCatalogs'
import { registerProductServices } from '@products/generated/productServices'

installStdioBrokenPipeGuard()

// 引导链任何一步抛出都要落到「稳定错误码日志 + 启动失败页」。
// 这里曾经是裸的 `void bootstrapDesktopApp(...)`：0.5.1 的安装包就是被一次没人接住的 rejection 黑屏的
// （内置技能同步抛 `SKILL.md not found`，窗口停在 about:blank：没有渲染，也没有失败页）。
void bootstrapDesktopApp({ productManifests, productAgentToolRegistrations, registerProductServices }).catch(
  (error: unknown) => {
    reportDesktopBootstrapFailureOnStartup(error)
  }
)
