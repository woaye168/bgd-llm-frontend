# 安装、更新与恢复

[准备](#quick-start) · [配置](#config) · [镜像](#images) · [启动](#start) · [Nginx](#nginx) · [宝塔](#bt) · [验收](#check) · [更新和卸载](#update) · [排错](#faq)

这套 Compose **只安装成员门户和只读统计服务**，不包含 New API。已有的账号、密钥、计费和模型调用仍由同一个 New API 实例处理。下面以 Linux amd64、宿主机 Nginx、`v1.1.1` 为例。使用其他版本时，镜像、模板和版本号必须来自同一 [Release](https://github.com/woaye168/bgd-llm-frontend/releases)。

<a id="quick-start"></a>
## 1. 部署前确认

- 已有可用的 [New API](https://github.com/QuantumNous/new-api)，适配基线为 `v1.0.0-rc.53`。需启用账号密码登录、用量统计与日志记录，且成员有权查看模型目录。其他版本先检查[接口契约](new-api-contract.md)。
- 仅面向一个受信团队。已登录成员能看到可见模型的团队排行、昵称、掩码账号、近期请求时间及状态。若允许陌生人注册、要求多租户隔离，**不要直接按此方案部署**。
- 使用两个已解析且证书有效的 HTTPS 域名。先确认原版域名可进入控制台、登录和访问 `/api/status`。备份入口配置及面板附加的代理、Lua、重写规则；切换前保持官方站点可用。
- Docker Engine、近期 Docker Compose 插件（`docker compose version`，支持 `--wait`、`--pull never`）、Bash、`curl`、`sha256sum`（coreutils）和 `cmp`（diffutils）。使用 ACL 时需安装 `acl` 包（`setfacl`、`getfacl`）；Debian/Ubuntu 可用 `apt install curl coreutils diffutils acl`。预构建镜像为 `linux/amd64`；非此架构需在对应平台自行构建。默认 `127.0.0.1:8088` 未被占用。下面以有权管理 Docker 和文件权限的 Linux 运维用户执行。

| 位置 | 示例 | 请求流向 |
|---|---|---|
| 成员主站 | `https://llm.example.com` | 只有首页、门户资源及 `/bgd-api/` 进入 `web`；页面使用 `/#models` 等片段路由 |
| 成员主站的 `/api/`、`/v1/`、`/v1beta/` 及其余原路由 | 同上 | 继续进入原来的 New API。原有网关地址、长连接、回调等不改 |
| 原版站点 | `https://legacy.example.com` | 同一 New API，保留完整原版页面与 API，两个域名各自登录 |
| 统计服务上游 | `https://legacy.example.com` | `stats` 容器访问的固定 New API 根地址，不经过 `web` |

**不要将整个站点指向 8088。** `web` 只提供静态页面并在容器网络内把 `/bgd-api/` 转发到 `stats:8080`；它不代理官方 `/api/`。若是新域名，先把两个域名都配为指向同一 New API 的正常站点，再仅在新版域名添加第 5 节规则。

### 取安装模板（两种方式选一种）

**直接下载 Release**：在网页根目录和 Git 之外使用一个全新的独立目录，避免覆盖现有配置。以下示例需 Bash，每节出现错误就停止，解决后再继续。

```bash
mkdir -m 700 /opt/bgd-llm && cd /opt/bgd-llm || exit 1
VERSION=v1.1.1
BASE="https://github.com/woaye168/bgd-llm-frontend/releases/download/$VERSION"
for f in compose.yaml default.env.example bgd-config.example.json; do
  curl -fLsS --retry 3 "$BASE/$f" -o "$f" || exit 1
done
  cp default.env.example .env || exit 1
```

**已有对应标签源码**：将仓库根的 `compose.yaml`、`.env.example`、`bgd-config.example.json` 复制到全新的部署目录，进入该目录，将 `.env.example` 另存为 `.env`；公开配置按 `BGD_RUNTIME_DIR` 放置。注意源码环境模板为 `.env.example`，发布附件名为 `default.env.example`。

<a id="config"></a>
## 2. 配置服务账号、私有文件和公开地址

### 管理访问令牌

1. 由站点管理员在原版后台创建一个独立、启用的非 Root **管理员角色**账号，记录其数字用户 ID。管理员角色与模型调用分组不同；不用换组、充值、绑定套餐或生成模型密钥。
2. 登录这个专用账号，在原版的个人安全设置中创建**管理访问令牌**，按站点要求完成验证。rc.53 仅选 `user:read`（用户读取）与 `log:read`（日志读取）。不要选写权限、不要使用 Root 令牌或客户端模型密钥。记录到期日并在到期前轮换。
3. 服务端需要固定的 `GET /api/user/`、`GET /api/data/flow`、`GET /api/data/` 和 `GET /api/log/`（v1.1.0 起按模型限量读取）。如有入口白名单，同时允许成员本人身份校验使用的 `GET /api/user/self`、`GET /api/user/models`、`GET /api/pricing`。上游的两个授权范围可能覆盖更多接口，预检成功不代表没有多余授权。

### 私有配置

编辑 `.env`，以实际部署值替换示例，尤其是空白的数字 ID。**不把令牌填到此模板中。** 默认 `BGD_RUNTIME_DIR=.` 表示运行时文件位于 Compose 项目目录；生产环境可将其设为独立的持久化目录。

| 键 | 说明 |
|---|---|
| `BGD_VERSION` | 例如 `v1.1.1`，包含前缀 `v`，不追踪 `latest` |
| `BGD_PORT` | 宿主机回环端口，默认 `8088`；改变时同步修改下文代理和检查命令 |
| `BGD_RUNTIME_DIR` | `bgd-config.json` 与 `secrets/team_token` 所在目录；默认 `.`。生产环境示例 `/www/bgd-llm-runtime`，需对 Compose 项目目录外的持久路径使用绝对路径 |
| `NEW_API_URL` | `stats` 能直达、不发生重定向的官方实例根 URL，不含 `/api`、查询参数或凭据。优先 HTTPS。容器内 `localhost` 不是宿主机 |
| `NEW_API_ADMIN_USER_ID` | 上述专用账号的数字 ID，必须与令牌持有人一致 |
| `EXCLUDE_USER_IDS` | 可空；用逗号分隔需从团队统计中排除的正整数 ID，如 `12,34`。停用和删除的用户已排除；这不是访问控制开关 |

`BGD_RUNTIME_DIR` 指向项目外目录时，在该目录创建运行时文件；默认 `.` 时则仍在 Compose 项目目录创建。不要将两种路径混用：

```bash
RUNTIME_DIR="$(grep '^BGD_RUNTIME_DIR=' .env | cut -d= -f2-)"
test -n "$RUNTIME_DIR" || exit 1
install -d -m 700 "$RUNTIME_DIR/secrets"
test -f "$RUNTIME_DIR/bgd-config.json" || cp bgd-config.example.json "$RUNTIME_DIR/bgd-config.json"
test -f "$RUNTIME_DIR/secrets/team_token" || (umask 077; set -C; : > "$RUNTIME_DIR/secrets/team_token")
chmod 600 .env
```

生产环境将 `.env` 的 `BGD_RUNTIME_DIR` 设为 `/www/bgd-llm-runtime`，并将 `bgd-config.json` 和 `secrets/team_token` 放在该目录。宝塔管理的 Compose 项目目录仍保存 Compose 文件和 `.env`；运行时文件路径由 `BGD_RUNTIME_DIR` 指定。容器重建时应继续使用该 `.env` 和同一 Compose 项目目录。

在服务器本地用安全编辑器把管理访问令牌写入 `$RUNTIME_DIR/secrets/team_token`。只写令牌，不带 `Bearer `、引号或变量名。不要用带明文参数的命令、截图、工单或 CI 传递。Compose 只把它以只读文件挂载到 `stats` 的 `/run/secrets/team_token`；公开配置只读挂载到 Web。`docker compose config` 展开后的宿主机源路径应与 `BGD_RUNTIME_DIR` 一致。

普通 rootful Docker（无 UID 重映射），容器内 `node` 默认 UID 1000。优先保留 root 属主并给它单独的只读 ACL：

```bash
chown root:root "$RUNTIME_DIR/secrets/team_token"
chmod 600 "$RUNTIME_DIR/secrets/team_token"
setfacl -m u:1000:r-- "$RUNTIME_DIR/secrets/team_token"
getfacl -n "$RUNTIME_DIR/secrets/team_token"
```

若不支持 ACL，可改用 `chown 1000:1000 "$RUNTIME_DIR/secrets/team_token" && chmod 400 "$RUNTIME_DIR/secrets/team_token"`。两种方式都应保护父目录，不允许无关宿主用户遍历；若 UID 1000 对应无关宿主用户，不要向其开放父目录。rootless、用户命名空间或 SELinux 环境需按实际映射和安全策略授权。不要用全目录递归 `chmod` 或 `777` 解决。

### 公开配置

编辑 `$RUNTIME_DIR/bgd-config.json`。**整个文件可从公网读取，禁止放入任何凭据或内部配置。**

```json
{
  "name": "BGD-LLM",
  "gateway": "https://llm.example.com",
  "legacy": "https://legacy.example.com/console",
  "links": {}
}
```

`gateway` 是成员客户端使用的网关根地址，不加 `/v1` 或 `/v1beta`；可与主站不同。`legacy` 指向另一来源的官方控制台，不要填回新版。`links` 可按标题覆盖公开 HTTPS 链接，支持 `DSH`、`AstrLink`、`知屿`、`BGD-NET`、`Clash Verge` 和 `Unhobbling Agent Harnesses`。确认没有私密内容后，**只**将此文件设为 `chmod 644 "$RUNTIME_DIR/bgd-config.json"`，让非 root Nginx 可读。

```text
/opt/bgd-llm/
├── compose.yaml
└── .env
/www/bgd-llm-runtime/
├── bgd-config.json
└── secrets/
    └── team_token
```

<a id="images"></a>
## 3. 在线拉取或离线导入

在部署目录执行 `docker compose config --quiet` 和 `docker compose config --images`。后者应列出 `ghcr.io/woaye168/bgd-llm-web:v1.1.1` 与 `ghcr.io/woaye168/bgd-llm-server:v1.1.1`（其他版本按实际标签）。若标签不符，请检查当前终端是否导出了覆盖 `.env` 的同名变量。

**在线**：执行 `docker compose pull`。若清单可读但镜像层下载缓慢，先中止本项目的拉取，再走离线路径。

**离线**：在可访问 GitHub 的机器上下载同一个版本的以下四个附件，传到服务器同一独立目录，保留文件名。网络中断后可对未完成的文件使用 `curl -fLsS -C -` 续传。

```bash
VERSION=v1.1.1
BASE="https://github.com/woaye168/bgd-llm-frontend/releases/download/$VERSION"
for f in web.sha256 server.sha256 bgd-llm-web-linux-amd64.tar.gz bgd-llm-server-linux-amd64.tar.gz; do
  curl -fLsS --retry 3 "$BASE/$f" -o "$f" || exit 1
done
```

在服务器附件所在目录将校验文件与官方 Release 来源核对，再执行：

```bash
sha256sum -c web.sha256 && sha256sum -c server.sha256 &&
  docker load -i bgd-llm-web-linux-amd64.tar.gz &&
  docker load -i bgd-llm-server-linux-amd64.tar.gz
```

两个校验均应为 `OK`，两个镜像应保留完整 GHCR 标签。**离线导入后不再执行 pull。**

<a id="start"></a>
## 4. 启动前检查与启动

回到 **Compose 部署目录**，按顺序逐条执行。前一步失败不要切站。

```bash
docker compose config --quiet
docker compose run --rm --no-deps --pull never -T stats node src/main.ts --verify-upstream
docker compose up -d --pull never --wait --wait-timeout 120
docker compose ps
curl -fsS http://127.0.0.1:8088/healthz
curl -fsS http://127.0.0.1:8088/ | grep 'bgd-assets/'
curl -fsS http://127.0.0.1:8088/bgd-config.json | cmp - bgd-config.json
```

预检应输出 `New API: statistics checks passed.`，两服务均为 `healthy`；`/healthz` 返回 `ok`，首页引用 `/bgd-assets/`，`cmp` 无输出且返回成功。健康检查不代表上游授权已通过。宿主只需监听一个回环端口，**不要公开 8088 或单独发布 stats 端口**。

<a id="nginx"></a>
## 5. 接入入口代理

### Nginx

将以下五个 `location` 放到**新版域名已有 HTTPS `server` 块内部**，不改原版域名。若已有相同精确匹配，合并而非重复添加。不要新建第二条 `location /`，不要整体替换面板生成的配置。保留现有官方兜底代理、Lua、证书验证、上传、SSE、WebSocket、回调及请求超时策略。`proxy_pass` **端口后不加斜杠**，否则可能丢失路径前缀。

```nginx
location = / {
    proxy_set_header Cookie "";
    proxy_set_header Authorization "";
    proxy_pass http://127.0.0.1:8088;
}
location = /bgd-config.json {
    proxy_set_header Cookie "";
    proxy_set_header Authorization "";
    proxy_cache off;
    proxy_pass http://127.0.0.1:8088;
}
location = /bgd.svg {
    proxy_set_header Cookie "";
    proxy_set_header Authorization "";
    proxy_pass http://127.0.0.1:8088;
}
location ^~ /bgd-assets/ {
    proxy_set_header Cookie "";
    proxy_set_header Authorization "";
    proxy_pass http://127.0.0.1:8088;
}
location ^~ /bgd-api/ {
    proxy_set_header Cookie "";
    proxy_set_header Authorization $http_authorization;
    proxy_set_header New-Api-User $http_new_api_user;
    proxy_cache off;
    proxy_read_timeout 40s;
    proxy_pass http://127.0.0.1:8088;
}
```

若入口 Nginx 本身运行于容器中，`127.0.0.1` 指向代理容器自身。为 **web** 与入口接入共同的受限 Docker 网络，保留 `web` 和 `stats` 的 Compose 默认网络，并将以上五个上游改为 `http://web:8080`（使用唯一网络别名时同步替换）。不要把 stats 加到公网代理网络。

使用管理该实例的命令运行 `nginx -t`，通过后 `nginx -s reload`；面板托管时使用其配置检查和平滑重载。若证书、可信来源或回调有限制，按官方配置核对两个准确的 HTTPS 来源，不要扩大到整个父域或通配 CORS。

### Apache httpd 备选

启用 `proxy`、`proxy_http`。在新版已有的 TLS 虚拟主机内，放到原有兜底 `ProxyPass` **之前**，确保未额外缓存 `/bgd-api/`：

```apache
ProxyPassMatch "^/(|bgd-config\.json|bgd\.svg|bgd-assets/.*|bgd-api/.*)$" "http://127.0.0.1:8088/$1"
```

执行 `apachectl configtest` 后才能 `apachectl graceful`。入口为其他代理时，也只匹配这五种路径。

<a id="bt"></a>
### 宝塔面板

1. 在 Docker 管理的 Compose/编排页面创建独立 `bgd-llm` 项目，不合并进原有 New API。保留 `web`、`stats` 两个服务名；不要选择安装后立即启动或每次强制拉取。
2. 在面板显示的**实际编排目录**放置第 2 节列出的文件，尤其注意隐藏的 `.env`。面板若将 `compose.yaml` 另存为 `docker-compose.yaml`，保留一份权威配置，并在命令中使用 `docker compose -p bgd-llm -f docker-compose.yaml …`。预检、更新和卸载均需使用同一项目名、目录和文件。
3. 在面板终端完成第 3、4 节。检查编排及文件管理是否将全部文件重置为 `600`，或在保存时替换了挂载文件。**目录必须可遍历，公开 JSON 与私有令牌不能使用同一权限策略。**
4. 在网站配置中备份新版站点的 HTTPS 配置、伪静态和反向代理片段，再按第 5 节添加规则。检查面板附加的 server 级重写和缓存。先做语法检查、再平滑重载；不要改原版站点或覆盖原有反向代理。

<a id="check"></a>
## 6. 确认接入

下面的域名换成你自己的地址。不要使用 `-k` 跳过 HTTPS 验证。

```bash
PORTAL=https://llm.example.com
LEGACY=https://legacy.example.com
curl -fsS "$PORTAL/" | grep 'bgd-assets/'
curl -fsS "$PORTAL/bgd-config.json" | cmp - bgd-config.json
curl -fsS "$PORTAL/bgd.svg" -o /dev/null
curl -fsS "$PORTAL/api/status" | grep -q '"success"' && echo 'official API reached'
curl -fsS "$LEGACY/console" -o /dev/null
```

浏览器确认：门户和旧版分别登录；刷新新版后可继续访问，模型与团队榜按权限返回。以下地址应继续由原版处理：`/api/`、`/v1/`、`/v1beta/` 等。不需要发送实际推理请求。若站点接入异常，先恢复入口备份并平滑重载。

<a id="update"></a>
## 7. 更新、回退和卸载

- **更新**：先记录 `docker compose images`、`docker compose ps`，备份当前 Compose、站点公开配置和入口规则。私有 `.env` 和管理令牌只保存在受控的秘密存储中。看新版本说明，比较新旧模板，合并必要配置，**不要用示例覆盖本地文件**。改 `BGD_VERSION`，按第 3、4、6 节操作。上线稳定前保留旧镜像或离线包。
- **配置或令牌轮换**：先给新令牌同样的最小读取范围，安全更新挂载文件并复查权限，预检通过后用 `docker compose up -d --pull never --no-deps --force-recreate --wait stats` 重建统计服务；验证后撤销旧令牌。替换公开 JSON 时将最后的 `stats` 换为 `web`。只重启容器可能仍引用原文件。
- **回退**：如原先两个容器版本一致，恢复原版本号、清单和配套配置，必要时重新导入旧镜像，执行第 4、6 节。如果曾分别升级过两个服务，按记录分别恢复对应镜像，不能只改一个全局标签。回退不撤销用户在 New API 中已完成的业务写入。
- **卸载**：先还原原站点规则，检查并重载，确认两个入口和原网关正常。仅在核实无误的本项目目录执行 `docker compose down`，再撤销该专用令牌，按需要清理本项目文件。不要执行全局清理、操作 New API 数据库或重启其服务。

<a id="faq"></a>
## 8. 常见问题

| 现象 | 优先检查 |
|---|---|
| 镜像清单可读，但下载很慢 | 清单和镜像层是不同请求。改用同版本两份离线包，检查 SHA-256 后导入，启动时保留 `--pull never`。 |
| `web` 不健康、`/bgd-config.json` 返回 403/503 | 核实实际挂载是普通文件、非 root Nginx 可读。确认无敏感信息后只修正公开 JSON 的权限。`/healthz` 单独返回 200 不能排除该问题。 |
| 权限预检失败、`stats` 退出 | 检查服务账号数字 ID 与令牌是否配对、令牌是否过期、四条 GET 是否可用、原版域名的 DNS/TLS 以及容器网络。令牌文件只填令牌本身。用下方命令仅检查可读性。 |
| 门户打开但登录失败或刷新失效 | 检查 `/api/` 是否仍到官方实例而非静态站，转发是否保留原始 Host、HTTPS、Cookie 和认证头。核对账号登录开关、可信来源、验证挑战与回调域名。 |
| 统计请求 401/403 | 使用有效的成员登录态；代理需原样转发成员的 `Authorization` 和 `New-Api-User`。不要把管理凭据配置到反代请求头。 |
| 统计请求 502/504 | 核实 `web` 和 `stats` 在同一 Compose 网络，`stats:8080` 可达；检查上游响应、预检和代理超时。不要把 `/bgd-api/` 前缀剥掉。 |
| JS/CSS 加载失败或页面还是旧版 | 查看浏览器网络面板，`/bgd-assets/` 应返回真实 JS/CSS，而不是 HTML。核对 CDN、Lua、整站缓存和路径匹配顺序。 |

统计容器无需在线即可验证文件能否被其默认用户读取，不打印内容：

```bash
docker compose run --rm --no-deps --pull never -T stats node -e 'require("node:fs").accessSync("/run/secrets/team_token", 4); console.log("readable")'
```

必要时仅在本机查看 `docker compose logs --tail=50 web stats`。反馈问题时附版本、出错步骤和脱敏状态，切勿发送令牌、密码、完整 Compose 展开结果或原始请求日志。
