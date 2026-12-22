# 官方数据能力与缺口

核对基线：[New API v1.0.0-rc.53](https://github.com/QuantumNous/new-api/tree/v1.0.0-rc.53)，2026-12-22。以下为该版本源码和已有抽样依据，不代表任何部署均启用，也不替代普通成员实测。查询跨度、可见字段、入库延迟、保留期分别验证。

## 页面取数顺序

| 需求 | 首选官方接口 | 能力边界 |
|---|---|---|
| 站点、账号、可用组 | `/api/status`、`/api/user/self`、`/api/user/self/groups` | 读开关和跨度，运行时按当前用户校验；站点公开地址未必是模型网关。 |
| 模型目录 | `/api/pricing` 与 `/api/user/models`、按组模型 | 按原始模型 ID 对齐，使用 `vendors`、`vendor_id`、`icon`、`tags`、`model_order`、`supported_endpoint_types`、顶层 `supported_endpoint`。按授权组和密钥限制收窄；不手写发布清单。 |
| 模型健康 | `/api/perf-metrics/summary?hours=24`，可见卡片再取 `/api/perf-metrics?model=…&hours=24` | 使用官方采样，不发探测推理。成功率已是百分比；多组首字延迟无权重不平均。历史筛选不改变健康时窗。 |
| 当前订阅 | `/api/subscription/self`、`/api/subscription/plans` | 已拥有的订阅与可选计划分开。七日消耗须有真实实例归属；不得按模型推断。 |
| 本人密钥 | `/api/token/`、`/api/token/auto-groups` | 仅本人掩码。复制才申请单条明文，不缓存或记录；创建不假定返回 ID，非启停编辑必须保留其他设置。 |
| 请求明细 | `/api/log/self?type=2` 分页 | 有时间、`token_id`、输入输出及角色可见的 `other`。查询按 `token_name` 而非 ID，同名或改名须对账。每页 100 条不代表全窗口。 |
| 个人小时与日趋势 | `/api/data/self` | 按用户、模型、小时汇总请求、总 Token、额度和缓存量；没有密钥维度，没有命中率所需的完整输入分母。 |
| 按密钥、模型排行 | `/api/data/flow/self` | 按 `token_id × use_group × model_name` 汇总窗口。跨组按 ID 合并，允许已删密钥缺名称。没有逐小时序列。 |
| 团队排行、人数与分布 | 服务端 `/api/data/flow`，必要时关联 `/api/user/` | 管理范围。按用户 ID 与模型合并 `Σcount` 和 `Σtoken_used`，不是行数。服务端裁剪并脱敏，浏览器不接收原始响应。 |
| 团队日历 | 服务端 `/api/data/` 或带 `username` 分段查询 | 所有人和所有模型均可见时直接用全站小时汇总；仅需成员范围且不筛模型时可评估 `/api/data/users`。需要同时限人和模型时按批准范围聚合，不向浏览器开放管理 API。 |

**模型描述**：结构化字段优先。缺少的展示信息只在原版 `description` 内使用可选纯文本行 `用途：`、`特点：`、`说明：`。旧文本原样显示，空字段不编造；文本不能改变权限、定价或启用协议。结构化协议与描述冲突时不扩权，在原版校正后重新读取。

## 必须验证的统计差异

- 上游记录先归到整小时，按配置周期写入。个人趋势没有密钥，密钥汇总没有时间轴，不能把两份合计拼成按密钥的时序。`flow` 还会排除空 `use_group`。用同一批已落库的完整小时对账，避免把未落库或历史缺口填零。
- `/api/log/self/stat` 的 `quota` 是查询区间消耗，但 `rpm`、`tpm` 取最近一分钟，不是区间总量。成员扣减、密钥分组、工作室成本分开处理。
- 个人 5 分钟图、起止非整小时、带密钥的历史趋势、有效缓存命中率及套餐归属，先验证小窗口授权明细。命中率为有上报样本的命中输入总数除以同批输入总数；缺分母显示未知。禁止用小时平均拆分、用一页记录替代全区间或整年扫日志。
- **本人日志的 `id` 是返回时重编的显示序号**，不能用它作增量游标。优先按完整小时间窗重算覆盖，重叠回看处理迟到数据；确认读全且对账通过后才替换、推进水位。明细覆盖的区间不再叠加官方小时总数。无法取得完整窗口时标未知。批量同步授权待另定，不能保存个人会话做后台采集。
- 若需持久化，先测每类有效桶每日增量（含索引、事务和备份空间）。优先保留 365 天日汇总，先缩短细粒度桶，必要时降为 180／90 天。只清理本服务派生数据，不修改官方保留策略。未覆盖、确实为零、无权和失败分别展示。
- 团队功能对所有获准成员开放，只返回昵称、脱敏账号、模型、请求与 Token 等约定聚合；不展示他人的密钥、消费明细、时间线和订阅。人员纳入和可见模型规则须统一用于日历、排行、人数和详情。若上游没有足够窄的只读授权，需评估隔离方案，不能默认要求 Root 凭据。

## 验收依据

使用普通成员、受控管理员分别验证。覆盖时间边界、相同名称与改名、换组、已删除密钥、缺缓存上报、无样本、跨日、统计写入延迟、换号清缓存。记录版本与脱敏差异，不提交真实响应。

[官方路由](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/router/api-router.go#L332-L368) · [小时聚合](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/model/usedata.go#L84-L193) · [区间与角色](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/model/usedata_flow.go#L25-L92) · [日志显示序号](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/model/log.go#L109-L121) · [统计口径](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/model/log.go#L718-L750) · [模型目录](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/controller/pricing.go#L42-L69)
