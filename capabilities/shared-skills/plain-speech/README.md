# plain-speech（说人话）

- 维护者：情报产品能力线（`products/market-intelligence/contracts/agentSkills.ts` 与本文档同批维护）。
- 为什么是公共的：说话规则被全部十二生肖角色与发帖／审稿技能共用，任何能力包都不应各自复制一份。
- 被哪些包引用：当前 `market-intelligence` 的 22 个角色（`agentRoles.ts` 的 `plain-speech-skill-v1`）以及 `publish-write`、`publish-review` 两本技能文档；后续能力包只写 skill id，由构建期注册表解析到本目录。
- 内容：只有 `SKILL.md` 文本，不含代码。
