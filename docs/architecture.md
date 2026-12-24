# 工程与部署决策

v1.1.1 · 单实例、两域名、两个独立部署的容器。Compose 项目配置与持久化运行时文件可分目录部署；安装步骤见[部署指南](install.md)。

## 已确认

New API 独立运行和升级，不改其源码或内置前端。模型维护和所有管理操作留在官方后台。浏览器通过同源 API 访问自己的数据；只有跨成员统计由独立服务裁剪。门户故障时可以只撤回入口规则，不回滚官方业务数据。

## 技术选型与状态

| 层 | 实现 | 取舍 |
|---|---|---|
| Web（已定） | React 19 + TypeScript + Vite | 自有组件和样式，按需选用查询与交互工具。站点、原版入口及模型网关地址由部署配置提供，不能把服务端配置整体注入浏览器。 |
| 统计服务（已定） | TypeScript、Node.js 24 内置 HTTP 和 fetch | 官方汇总覆盖主要数据，服务只做有界查询、按成员权限裁剪和短缓存。不维护后台同步任务，不引入第二种语言。 |
| 存储 | 服务端内存短缓存，浏览器用 TanStack Query 管理查询 | 不建库、不镜像原始日志，不持久化统计。复用聚合结果不省略本次身份和模型范围校验。 |

上游 [前端依赖](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/web/package.json) 和 [许可证](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/LICENSE) 可供核对。上游采用 AGPLv3；本项目通过 HTTP 对接并独立实现，原创部分选用 [MITNC-1.0](https://github.com/the-shop/mitnc)。不把上游代码或第三方素材改标为本项目许可，发布前核查依赖、授权兼容性和署名。

## 两域名，同一 New API 实例，分别登录

入口代理把门户流量转到环回端口上的 Web Nginx。它提供静态站，并把 `/bgd-api/` 转给 Compose 内网的 `stats:8080`，不转发 Cookie。stats 使用固定 New API 地址，不连业务库。两个容器都不是模型请求的必经节点。

| 浏览器访问位置 | 上游 |
|---|---|
| 门户主机的页面与专用静态资源前缀 | web |
| 门户主机的 `/bgd-api/` | web → stats，先验证官方身份和授权范围，再返回允许的统计字段 |
| 门户主机的 `/api/` | 现有 New API，浏览器使用相对地址，官方执行权限校验 |
| 门户主机的全部已有推理、流式、文件和回调路由 | 原有上游和原有传输策略不变，优先于页面兜底 |
| 旧版主机的官方页面、资源和 API | 同一 New API 的原版入口，不重定向回门户 |

首次切换建议从原路由出发，只覆盖明确的新页面和专用资源前缀；核对现有回调、WebSocket、长连接、旧书签和错误响应。不可把未匹配 API 返回为前端 HTML。两个主机都由浏览器请求各自同源的 API，不要求放宽 CORS。

**身份**：双域各自登录，退出只针对当前会话。不做跨域单点登录，不用 URL 传递登录令牌，不扩大到父域共享 Cookie。按上游 [会话配置](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/common/session_cookie.go) 和 [认证路由](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/router/api-router.go#L75-L102) 核对 HTTPS、受信来源、挑战和二次验证，不能假定现网已配好。

## 登录和缓存生命周期

`web/src/auth/session.ts` 将成员访问令牌留在内存，刷新依赖官方 HttpOnly Cookie。会话代次拦截换号前的迟到响应，支持 BroadcastChannel 的浏览器还会通知同源标签页；`App.tsx` 在会话失效时清查询缓存。主题偏好可保存在本地。服务端不接受浏览器传入上游地址，不向前端发放统计账号授权。
