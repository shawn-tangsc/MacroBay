# shared-skills（跨能力共享技能）

`capabilities/shared-skills/` 放**跨能力共享的业务技能**：每个技能一个目录，主体是 `SKILL.md`
技能文本（及必要的静态资产）和一份 `README.md`；`index.ts` 只是纯数据登记清单，给构建期解析与守卫
唯一一份注册表。它不是能力包：不占十二格、没有 lead 智能体、没有 `capability.manifest.ts`、
不参与能力包扫描（`platform/capability-registry/scan.ts` 显式排除）。

## 什么技能放这里

按用户 2026-12-18 认可的三层分法：

| 层 | 放哪 | 判据 |
|---|---|---|
| 平台/框架技能 | `platform/ai/agent/skills/` | 与产品无关、任何框架/角色都能用 |
| 跨能力共享业务技能 | **`capabilities/shared-skills/<id>/`** | 被**两个及以上**能力包引用才提升；公共目录不是垃圾桶，只有一个引用就留包内 |
| 只被一个包用的技能 | 该能力包 `skills/` | 单消费者 |

## 现有技能

| 目录 | 技能 id | 说明 | 被谁引用 |
|---|---|---|---|
| `plain-speech/` | `plain-speech-skill-v1` | 说人话：所有角色共用的说话规则（提示词规则，不是校验器） | `market-intelligence` 的 22 个角色（`agentRoles.ts`）以及 `publish-write`、`publish-review` 两本技能文档 |
| `capability-map/` | `capability-map-skill-v1` | Bot 能力清单：谁取什么、从哪个读口取（14 行索引） | `market-intelligence` 的「苍鳞 · 素材」角色与 `publish-material`、`publish-playbook` 技能文档 |

两个技能目录内各有自己的 `README.md`（写明维护者、为什么是公共的、被哪些包引用），技能正文只有
`SKILL.md` 文本，不含代码，不 import 产品、能力包或任何模块。

## 新增一个共享技能

1. 在 `capabilities/shared-skills/<id>/` 放 `SKILL.md`（正文按技能格式写；如需附件只放静态资产）。
2. 同目录写 `README.md`，必须包含三个字段（守卫按字段非空判）：
   - `维护者：`
   - `为什么是公共的：`
   - `被哪些包引用：`
3. 在 `capabilities/shared-skills/index.ts` 的 `sharedSkills` 里登记一条 `{ id, dir, title, description }`；
   `sharedSkillDirs` 从这份清单派生，不另写第二份。
4. agent 声明与技能文档里只写 **skill id**（不写路径）；能力包 `agents[].skills` 写 id，由构建期/运行期
   注册表解析到本目录或包内 `skills/`。
5. 变更走正常提交，提交说明写清影响哪些包。

## 守卫

- `platform/product-registry/sharedSkillsGuard.test.ts`：每个公共技能必须有 `SKILL.md`、
  `README.md`（且三个字段非空）、已在 `index.ts` 登记、至少被两个消费方引用、产品技能根下不许有
  第二份副本；只有单个引用却放在公共目录同样判红。
- `platform/capability-registry/scan.ts`：`shared-skills` 是显式排除目录，不会被当成能力包扫描。
- `platform/capability-registry/validate.ts`：能力包 `agents[].skills` 的 id 必须解析到包内
  `skills/<id>/SKILL.md` 或 `capabilities/shared-skills/<id>/SKILL.md`，缺失即校验失败。

维护者：各技能目录 README 里的维护者；公共目录规则与守卫由平台/能力层维护。
