# 安装、更新与恢复

面向已有 New API 的单站部署。默认发布 Linux amd64 两个镜像。浏览器的个人业务仍由 New API 认证并处理；统计服务只读，无数据库迁移和推理请求。两个域名使用同一套官方账号，各自登录。下列操作由部署方完成。

## 1. 准备

取同一版本的 `compose.yaml`、`.env.example`、`bgd-config.example.json` 到独立目录，使用 Docker Compose v2 或更新版本。备份现有入口规则；保留旧站的地址和配置。不要将部署目录放入网页静态目录或 Git。

```sh
cp .env.example .env
cp bgd-config.example.json bgd-config.json
install -d -m 700 secrets
```

编辑 `.env`：

| 键 | 值 |
|---|---|
| `BGD_VERSION` | 两镜像的同一版本，如 `v1.1.0`，不跟随 latest |
| `BGD_PORT` | 宿主机回环端口，默认 8088，仅供现有入口代理访问 |
| `NEW_API_URL` | 统计容器可达的官方实例根地址，不带 `/api`。优先可信 HTTPS，容器内的 localhost 不是宿主机 |
| `NEW_API_ADMIN_USER_ID` | 部署方授权的统计服务账号数字 ID，必须与下述凭据匹配 |
| `EXCLUDE_USER_IDS` | 可选，排除测试号、机器人等，逗号分隔。停用和删除的账号自动排除。默认包含本人 |

在服务器的 `secrets/team_token` 中保存对应管理访问令牌本身，不含 `Bearer ` 前缀。不要用模型密钥，不在终端参数、工单或 Git 中粘贴。文件必须对容器内 node 用户（默认 UID 1000）可读；普通 Docker 主机可在写入后执行 `chown 1000:1000 secrets/team_token && chmod 400 secrets/team_token`。根目录映射或用户命名空间不同的部署需相应调整。只挂到 stats。所需管理范围是 `GET /api/user/`、`GET /api/data/flow` 和 `GET /api/data/`；上游角色可能还拥有写权限，优先使用独立受限账号或受限的内部代理，禁止将管理凭据注入前端、CI 或分享给成员。

`bgd-config.json` 是**完全公开的**，只填 `name`（站名）、`gateway`（模型 Base URL 根地址）、`legacy`（另一主机上的原版控制台 URL）、`links`（以教程名称为键的 HTTPS 链接，可为空）。所有站点均使用 HTTPS；保持现有客户端接入域名不变。额外链接键包括 `DSH`、`AstrLink`、`知屿`、`BGD-NET`、`Clash Verge` 和 `Unhobbling Agent Harnesses`。

## 2. 拉取和验收容器

从 v1.1.0 起，除上文三条接口，还需 `GET /api/log/` 按模型有界读取近期请求样本。rc.53 使用独立非 Root 管理账号，令牌仅勾选 `user:read` 与 `log:read`。

确认只含公开信息的 `bgd-config.json` 对容器内非 root 的 Nginx 可读（如文件模式 `0644`）。若面板把公开文件改成仅 root 可读，访问会返回 403。**不要**把此权限套用到整个目录、`.env` 或 `secrets`。

```sh
docker compose config --quiet
docker compose pull
docker compose run --rm --no-deps stats node src/main.ts --verify-upstream
docker compose up -d --wait
docker compose ps
curl -fsS http://127.0.0.1:8088/healthz
curl -fsS -o /dev/null http://127.0.0.1:8088/bgd-config.json
```

若注册表不可达，可改用同一 Release 的两个离线压缩包。先用 `sha256sum -c web.sha256` 和 `sha256sum -c server.sha256` 验证下载，再以 `docker load -i bgd-llm-web-linux-amd64.tar.gz` 和 `docker load -i bgd-llm-server-linux-amd64.tar.gz` 导入，跳过 `pull`。端口按实际值替换。健康接口仅表明进程在运行；上游权限还需预检和成员实测。

## 3. 接入现有代理

保留原版主机原有的所有路由。**仅在新版主机**把下面五类路径转发到 Web 容器，Hash 路由无需捕获所有路径。不要把 `/api/`、`/v1/`、`/v1beta/`、回调、文件或流式请求转给本项目。若原站配置了跨主机 Cookie、登录可信来源或单点回调限制，按官方文档核对两个精确来源，不扩大到父域或开放通配 CORS。

Apache httpd 示例（已有 HTTPS 虚拟主机中，置于已有兜底 ProxyPass **之前**，需要 proxy 和 proxy_http 模块）：

```apache
ProxyPassMatch "^/(|bgd-config\.json|bgd\.svg|bgd-assets/.*|bgd-api/.*)$" "http://127.0.0.1:8088/$1"
```

Nginx 示例（已有 server 中，与原有的精确 location 合并而非重复声明）：

```nginx
location = / { proxy_pass http://127.0.0.1:8088; }
location = /bgd-config.json { proxy_pass http://127.0.0.1:8088; }
location = /bgd.svg { proxy_pass http://127.0.0.1:8088; }
location ^~ /bgd-assets/ { proxy_pass http://127.0.0.1:8088; }
location ^~ /bgd-api/ { proxy_pass http://127.0.0.1:8088; proxy_read_timeout 40s; }
```

若入口本身也是容器，应将其与 web 接入同一受限网络并使用服务地址，不要把 stats 发布到公网。先做入口语法检查，再平滑重载。验收主站首页、本人登录/刷新/退出、团队榜、个人明细、旧版单独登录与模型目录。检查原有客户端调用配置没有改变。无需为了验收主动产生推理费用。

## 4. 更新与回退

保留前一版本号与镜像摘要，以及服务器本地配置。替换 `BGD_VERSION` 后重新执行第 2 步及成员检查。若通过原子替换更新了单文件挂载，需 `docker compose up -d --force-recreate --wait` 让挂载生效。回退时恢复前一版本号及本地配置，重新应用 Compose。首次接入失败则先恢复入口原配置，检查后平滑重载。不要重启 New API、清缓存或撤销用户已成功提交的业务操作。
