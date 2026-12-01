# MediaHub

自托管的数字媒体管理系统：组织内多用户上传图片/视频，自动转码与 AI 分析，按上传时间归档，并用一句话检索。

- Next.js 15（前端 + API）+ TypeScript
- PostgreSQL 18 + pgvector + pg_trgm + citext
- pg-boss（基于 Postgres 的任务队列，无 Redis）
- 本地磁盘存储，单容器（web + worker 由 supervisord 守护）
- OpenAI 兼容的 `/chat/completions` 与 `/embeddings`

## 目录

```
app/                Next.js 页面与 API
components/         UI 组件
lib/                配置、数据库、认证、媒体、AI、搜索、存储
worker/             队列消费者与清理任务
drizzle/            数据库迁移
docker/             Dockerfile、supervisord、入口脚本
deploy/             Nginx 配置片段
scripts/            迁移、备份、本地 mock AI
docs/               规格与开发计划
```

## 本地开发

### 1. 依赖

- Node.js 24
- npm 11（随 Node 24 自带）
- PostgreSQL ≥ 14（需要 `vector`、`pg_trgm`、`citext`）
- ffmpeg、exiftool、libraw（HEIF 由 sharp 内置的 libheif 处理，无需额外安装）

Debian/Ubuntu：

```bash
sudo apt-get install -y ffmpeg libimage-exiftool-perl libraw-bin
```

### 2. 数据库

```sql
CREATE ROLE mediahub LOGIN PASSWORD 'change-me';
CREATE DATABASE mediahub OWNER mediahub;
\c mediahub
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;
```

> 普通数据库用户通常没有 `CREATE EXTENSION` 权限，需由超级用户执行以上扩展语句。

### 3. 启动

```bash
npm install
cp .env.example .env.local      # 可选，默认 DATA_DIR=./.data
npm run dev                     # http://localhost:3000
npm run worker                  # 另一个终端：任务消费者
```

首次访问会跳转 `/setup`：

1. 填写 PostgreSQL 连接信息并测试
2. 设置根组织名称（默认 `root`）与管理员用户名/密码
3. 可选填写 AI 网关，跳过也可以稍后在「系统设置」补充

初始化会创建表结构、写入 `/data/config/config.json`（权限 600）并生成 JWT 密钥。

### 4. 本地 mock AI（仅开发）

没有真实 AI Key 时，可用内置的 mock 服务跑通链路：

```bash
node scripts/mock-ai.mjs        # http://127.0.0.1:4010/v1
```

然后在「系统设置」中填写：

```
Base URL:      http://127.0.0.1:4010/v1
默认模型:      mock-vision
向量模型:      mock-embed
```

## 常用脚本

| 命令 | 说明 |
|---|---|
| `npm run dev` | 开发服务器 |
| `npm run worker` | 开发模式 worker（watch） |
| `npm run build` | 生产构建 |
| `npm run start` | 启动生产构建 |
| `npm run typecheck` | TypeScript 检查 |
| `npm test` | 单元测试 |
| `npm run db:generate` | 修改 schema 后生成迁移 |
| `npm run db:migrate` | 执行迁移（读取 config 或 DATABASE_URL） |

## 配置

环境变量全部可选：

| 变量 | 默认值 |
|---|---|
| `DATA_DIR` | `/data` |
| `CONFIG_PATH` | `$DATA_DIR/config/config.json` |
| `PORT` | `3000` |
| `TZ` | `Asia/Shanghai` |
| `DATABASE_URL` | 无（覆盖 config.json 中的连接，便于排障） |
| `USE_X_ACCEL` | 无（设为 `1` 时媒体走 Nginx `X-Accel-Redirect`） |

业务配置全部在 `/data/config/config.json`，可在「系统设置」中修改并热加载。参考 `config.example.json`。

## 部署（复用已有 Nginx + PostgreSQL）

### 1. 构建与推送

推送到 `main` 或打 `v*` tag，GitHub Actions 会执行检查并推送镜像到腾讯云 TCR（个人版）：

```
ccr.ccs.tencentyun.com/skilemon/mediahub:latest
ccr.ccs.tencentyun.com/skilemon/mediahub:{sha}
```

首次使用需先在 TCR 控制台创建命名空间与镜像仓库（TCR 不会自动建仓），再在仓库 Settings → Secrets and variables → Actions 配置：

| 类型 | 名称 | 说明 |
|---|---|---|
| Secret | `TCR_USERNAME` | 腾讯云账号 ID（UIN） |
| Secret | `TCR_PASSWORD` | 个人版实例的固定登录密码 |
| Variable | `TCR_NAMESPACE` | 命名空间，缺省 `skilemon` |
| Variable | `TCR_REPO` | 镜像仓库名，缺省 `mediahub` |

仓库为私有时，拉取前需先登录：

```bash
docker login ccr.ccs.tencentyun.com -u <腾讯云账号ID>
```

### 2. 服务器准备

```bash
sudo mkdir -p /srv/mediahub/data/{config,media,tmp,logs}
sudo chown -R 1000:1000 /srv/mediahub/data
```

### 3. 运行

```bash
docker run -d --name mediahub --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v /srv/mediahub/data:/data \
  --add-host=host.docker.internal:host-gateway \
  -e USE_X_ACCEL=1 \
  --memory=12g --cpus=7 \
  ccr.ccs.tencentyun.com/skilemon/mediahub:latest
```

或使用发布脚本（带健康检查与回滚）：

```bash
./deploy.sh ccr.ccs.tencentyun.com/skilemon/mediahub:v0.1.0
```

### 4. Nginx

把 `deploy/nginx.conf.snippet` 的内容加入现有 server 块，并设置：

```bash
export USE_X_ACCEL=1   # 通过 docker run -e 传入
```

`/_media/` 为 `internal`，只能由应用鉴权后内部重定向，外部无法直接访问。

### 5. 数据卷

```
/data
├─ media/     原始文件、缩略图、播放代理
├─ config/    config.json（含密钥，权限 600）
├─ logs/      supervisord / web / worker 日志（50MB × 7）
└─ tmp/       上传分片、转码与分析临时文件
```

`media/` 与 `tmp/` 在同一卷，归档使用 `rename`，大文件不复制。

## 运维

- 健康检查：`curl http://127.0.0.1:3000/api/health`
- 日志：`/data/logs/{web,worker,supervisord}.log`
- 备份：`DATABASE_URL=... ./scripts/backup.sh`（数据库 + config + 媒体）
- 清理：worker 每 6 小时清理过期临时文件；软删资产 30 天后物理删除
- 升级：`./deploy.sh <新 tag>`，健康检查失败自动回滚上一版本

## 安全说明

- 登录仅用户名 + 密码，无注册与找回密码入口
- 用户由管理员或具备权限的上级创建；首次登录强制改密
- 组织树可见性：只能看到自己组织及下级组织的资产
- 权限授予防提权：只能授予自己拥有的权限子集
- 配置文件含数据库密码与 JWT 密钥，备份时请按密钥对待

## 当前范围（P0）

已实现：初始化向导、组织与用户、权限、登录/改密、分片上传与续传、图片/视频转码、AI 分析、向量+关键词搜索、媒体库/详情、系统设置、单容器部署。

暂不包含：分享外链、内容审核、以图搜图、相册、人脸聚类、ASR、组织移动、S3、Redis、注册与找回密码。
