/**
 * 测试环境的源注册表数据：应用启动时由产品/平台注入生成的源注册表（生产在
 * `intelligenceModuleStores.ts` 装配），单测没有启动链，统一在这里注入同一份生成物，
 * 避免每个用例各自 import 生成物。采集端口绑定由各测试按需调用各能力的公开 installer
 * （不在全局 setup 里 import 能力入口：那会把被 `vi.mock` 的平台模块提前实例化）。
 */
import { configureSourceRegistry } from '@capabilities/data-sources/browser'
import { providerSourceItems, sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'

configureSourceRegistry({ sourceCatalogEntries, providerSourceItems })
