# 数字媒体管理平台 · 规格总稿 v1.6

> 状态：待确认（确认后进入开发）
> 更新日期：2026-11-29
> 本文档为 v0.1 → v1.6 全部讨论结论的合并版，是开发与验收的唯一基线。

---

## 0. 项目目标

一个自托管的数字媒体管理系统：组织内多用户上传图片/视频 → 落临时目录 → 调用 OpenAI 兼容的多模态模型分析出简介/类型/标签 → 按上传时间归档 → 用一句自然语言检索。

P0 核心能力：组织树与权限、用户名登录、分片上传（视频 ≤10GB）、强制转码、AI 分析、按时间存储、语义搜索、媒体库与详情。

---

## 1. 最终决策表

| 维度 | 结论 |
|---|---|
| 运行时 | Node.js 24 LTS |
| 框架 | Next.js 15（App Router）+ TypeScript |
| UI | Tailwind CSS + shadcn/ui，中文单语言 |
| ORM | Drizzle ORM + drizzle-kit |
| 数据库 | PostgreSQL ≥14（外部已有）+ pgvector + pg_trgm + citext |
| 队列 | pg-boss（基于 Postgres，无 Redis） |
| 存储 | 仅本地磁盘，数据卷 `/data` |
| AI | OpenAI 兼容 `/chat/completions`，模型自定义；embedding 可开关 |
| 容器 | 单容器 + supervisord（web + worker 同容器） |
| 部署 | GitHub Actions 构建镜像 → 腾讯云 TCR → 服务器 `docker run`（deploy.sh） |
| 反向代理 | 复用现有 Nginx，只加配置片段 |
| 配置 | `.env` 近乎为空；业务配置在 `/data/config/config.json` |
| 初始化 | 首次启动进 `/setup` 向导，填数据库、建管理员与根组织 |
| 账户体系 | 组织树 + 用户；角色 `admin` / `user` + 权限位 |
| 登录 | 用户名 + 密码；无注册、无找回密码 |

---

## 2. 组织与权限模型

### 2.1 组织树

```
root (admin 所在)
├─ AAA
│   ├─ BBB
│   └─ CCC
└─ EEE
```

- 组织是树，用户归属恰好一个组织
- 可见范围 = 自己组织的整棵子树（自己组织 + 所有下级组织上传的资产）；同级隔离、不能看上级
- `admin` 可见全树、可管理全部
- 路径用物化路径 `path`（`/{id}/{id}/`），子树查询 `path LIKE '/xxx/%'`

### 2.2 角色与权限

| 角色 | 权限 |
|---|---|
| `admin` | 全部，含系统设置；任意组织/用户管理；任意密码重置 |
| `user` | 按 `permissions` 逐项授权 |

用户权限位（`users.permissions` JSONB）：

```json
{
  "canUpload": true,
  "canRenameAsset": true,
  "canDeleteOwnAsset": true,
  "canCreateChildOrg": false,
  "canCreateUser": false,
  "canResetSubPassword": false,
  "maxChildOrgs": 0,
  "maxUsers": 1
}
```

- 防提权：只能授予自己权限的子集（admin 除外），服务端强校验
- 普通用户不能进系统设置，页面不显示入口，接口返回 `2002`
- 密码重置：admin 任意；普通用户需 `canResetSubPassword` 且目标在自己子树内
- 重置/改密后 `token_version++`，旧会话立即失效

---

## 3. 系统架构

```
浏览器
 │ 分片上传 / SSE / REST
 ▼
Nginx（已有） ──┬─ /_media/  internal+alias → /srv/mediahub/data/media
                └─ / 反代 → 127.0.0.1:3000
                              │
                    ┌─────────┴──────────┐
                    │ 容器（单镜像多入口）│
                    │ supervisord        │
                    │  ├ web  (Next.js)  │
                    │  └ worker (queue)  │
                    └─────────┬──────────┘
                              │
                    PostgreSQL（已有，pgvector）
                    /data 数据卷（media/config/logs/tmp）
```

- web 与 worker 同容器、不同进程，supervisord 守护
- 上传临时区与媒体区同卷，归档用 `rename` 零拷贝
- Nginx 零拷贝直出媒体，支持 Range

---

## 4. 代码目录结构

```
media-hub/
├─ app/
│  ├─ (setup)/setup/                  # 初始化向导（三步）
│  ├─ (auth)/login/                   # 仅登录
│  ├─ (app)/
│  │  ├─ dashboard/ library/ library/[id]/ search/ upload/
│  │  ├─ orgs/                        # 组织与用户管理
│  │  └─ settings/                    # 系统设置（仅 admin）
│  └─ api/
│     ├─ setup/{status,test-db,init}/
│     ├─ auth/{login,logout,refresh,change-password}/
│     ├─ orgs/ users/ settings/
│     ├─ uploads/{init,chunk,complete}/
│     ├─ assets/[...]/ jobs/[id]/stream/ search/ stats/ media/[...]/ health/
├─ worker/
│  ├─ index.ts
│  └─ pipelines/{image,video}.ts
├─ lib/
│  ├─ config/{index.ts,schema.ts}
│  ├─ db/{schema.ts,index.ts}
│  ├─ storage/local.ts
│  ├─ ai/openai-compatible.ts
│  ├─ auth/{session.ts,password.ts,scope.ts}
│  ├─ media/{probe,transcode,frames,raw}.ts
│  └─ search/{parse,hybrid}.ts
├─ docker/{Dockerfile,supervisord.conf,entrypoint.sh}
├─ scripts/{migrate.ts,cleanup.ts,backup.sh}
├─ .github/workflows/docker.yml
├─ deploy.sh
├─ config.example.json
└─ README.md
```

---

## 5. 数据模型（完整 DDL）

扩展依赖：`vector`、`pg_trgm`、`citext`（Setup 时自动创建，失败给 DBA 提示）。

```sql
create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  parent_id uuid references organizations(id) on delete restrict,
  path text not null,
  depth int not null default 0,
  status text not null default 'active' check (status in ('active','disabled')),
  storage_quota bigint,
  remark text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint org_name_len check (char_length(name) between 1 and 64)
);
create unique index org_sibling_uniq on organizations (parent_id, lower(name)) where parent_id is not null;
create unique index org_root_name_uniq on organizations (lower(name)) where parent_id is null;
create index org_path_idx on organizations (path text_pattern_ops);
create index org_parent_idx on organizations (parent_id);

create table users (
  id uuid primary key default gen_random_uuid(),
  username citext not null unique,
  password_hash text not null,
  display_name text not null,
  org_id uuid not null references organizations(id) on delete restrict,
  role text not null default 'user' check (role in ('admin','user')),
  permissions jsonb not null default '{}',
  status text not null default 'active' check (status in ('active','disabled')),
  must_change_password boolean not null default true,
  token_version int not null default 0,
  created_by uuid references users(id),
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index users_org_idx on users (org_id);

create table blobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  sha256 char(64) not null,
  kind text not null check (kind in ('image','video')),
  mime text not null,
  size bigint not null,
  width int, height int, duration numeric(10,3),
  storage_key text, display_key text, thumb_key text, poster_key text, proxy_key text,
  status text not null default 'queued' check (status in ('queued','processing','ready','failed')),
  ai_title text, ai_summary text, ai_category text,
  ai_tags text[] not null default '{}',
  ai_meta jsonb not null default '{}',
  embedding vector(1024),
  search_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, sha256)
);
create index blobs_embedding_idx on blobs using hnsw (embedding vector_cosine_ops);
create index blobs_tags_idx on blobs using gin (ai_tags);
create index blobs_search_trgm_idx on blobs using gin (search_text gin_trgm_ops);

create table assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  uploader_id uuid not null references users(id) on delete restrict,
  blob_id uuid not null references blobs(id) on delete restrict,
  original_name text not null,
  kind text not null check (kind in ('image','video')),
  visibility text not null default 'org' check (visibility in ('org','private')),
  captured_at timestamptz,
  uploaded_at timestamptz not null default now(),
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index assets_org_time_idx on assets (org_id, uploaded_at desc) where deleted_at is null;
create index assets_uploader_idx on assets (uploader_id, uploaded_at desc) where deleted_at is null;

create table jobs (
  id uuid primary key default gen_random_uuid(),
  blob_id uuid not null references blobs(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  stage text not null,
  status text not null default 'pending' check (status in ('pending','running','done','failed')),
  progress int not null default 0,
  attempts int not null default 0,
  error text,
  heartbeat_at timestamptz, started_at timestamptz, finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index jobs_blob_idx on jobs (blob_id);
create index jobs_status_idx on jobs (status);

create table search_logs (
  id bigserial primary key,
  org_id uuid not null, user_id uuid not null,
  query text not null, filters jsonb, result_count int, clicked_asset_id uuid,
  created_at timestamptz not null default now()
);
```

说明：
- `blobs` 按组织内 sha256 去重；`assets` 与 `blobs` 拆开，同组织重复上传秒完成、不重复计费
- 删除由应用逻辑控制（软删 30 天后清 blob）
- pg-boss 自建 schema，不占用以上表

---

## 6. 配置体系

### 6.1 环境变量（几乎为空，全可选）

```env
NODE_ENV=production
TZ=Asia/Shanghai
PORT=3000
DATA_DIR=/data
CONFIG_PATH=/data/config/config.json
SETUP_TOKEN=            # 可选，设置后初始化需填
DATABASE_URL=           # 可选，运维覆盖，优先于 config.json
```

### 6.2 config.json（`/data/config/config.json`，chmod 600）

```json
{
  "version": 1,
  "initialized": true,
  "initializedAt": "2026-11-29T10:00:00Z",
  "database": { "host": "host.docker.internal", "port": 5432, "name": "mediahub",
                "user": "mediahub", "password": "<初始化的数据库密码>", "ssl": false, "poolMax": 10 },
  "app":   { "name": "MediaHub", "baseUrl": "https://media.example.com",
             "timezone": "Asia/Shanghai", "logLevel": "info" },
  "auth":  { "jwtAccessSecret": "<48字节随机值>", "jwtRefreshSecret": "<48字节随机值>",
             "accessTtlMinutes": 15, "refreshTtlDays": 7,
             "maxLoginAttempts": 5, "lockMinutes": 10 },
  "upload":{ "chunkSize": 16777216, "maxImageSize": 104857600,
             "maxVideoSize": 10737418240, "freeSpaceFactor": 1.5,
             "freeSpaceReserve": 2147483648, "clientConcurrency": 3 },
  "storage":   { "root": "/data", "trashRetentionDays": 30, "tmpTtlHours": 24 },
  "transcode": { "enabled": true, "targetHeight": 720, "crf": 26,
                 "preset": "veryfast", "audioBitrate": "128k", "hwaccel": "none",
                 "concurrency": 1, "timeoutMinutes": 180, "keepPlaybackProxy": true },
  "analysis":  { "imageMaxEdge": 2048, "jpegQuality": 85, "frameMaxEdge": 1280,
                 "maxFrames": 80, "segmentMinutes": 10, "sceneThreshold": 0.25 },
  "ai":        { "baseUrl": "https://your-gateway/v1", "apiKey": "${AI_API_KEY}",
                 "model": "your-multimodal-model",
                 "embedModel": "your-embed-model",
                 "embedBaseUrl": "", "embedApiKey": "", "embeddingEnabled": true, "embedDim": 1024,
                 "timeoutMs": 120000,
                 "maxRetries": 2, "concurrency": 4, "maxTokens": 8096 },
  "search":    { "vectorTopK": 50, "keywordTopK": 50,
                 "weights": { "vector": 0.7, "keyword": 0.2, "freshness": 0.1 },
                 "minVectorScore": 0.3 },
  "cleanup":   { "cron": "0 3 * * *" }
}
```

- `config.example.json` 随镜像发布，首次启动复制到 `/data/config/` 作参考
- 支持 `${VAR}` 插值；启动时 Zod 校验，失败按字段路径报错
- 权限过宽（非 600）拒绝启动并提示 `chmod 600`
- 系统设置页修改 AI/上传/转码等 → 写回 config.json → 进程内热加载；密钥字段掩码显示

---

## 7. 启动状态机与初始化

```
config 不存在 或 initialized=false
  ├ web   : 监听；除 /setup、/api/setup/*、/api/health 外全部 302 /setup 或 428
  └ worker: 不连库；每 5s 轮询等待初始化

config 存在 且 initialized=true
  ├ entrypoint 先 node scripts/migrate.js（失败即退出）
  └ supervisord 拉起 web + worker
```

- `/api/health` 永远 200：`{status:"setup_required"|"ok"}`
- 初始化判断放在根 layout（服务端组件）+ API 包装器（Next middleware 在 Edge 运行时读不了文件系统）

### 7.1 Setup 向导（三步）

1. 数据库：host/port/db/user/password/ssl → 测试连接；返回 PG 版本、扩展状态、是否有建扩展权限、已有表警告（库不存在时可尝试用同凭据连 `postgres` 库自动创建）
2. 管理员与根组织：用户名（默认 admin）、显示名、根组织名（默认 root）、密码（≥10 位 + 强度）
3. AI（可跳过）：Base URL / 模型 / Key，测试或不填，后续系统设置补

提交后服务端（全程 PG advisory lock）：

```
1 测试连接
2 CREATE EXTENSION IF NOT EXISTS vector / pg_trgm / citext
3 drizzle 迁移建表
4 建根组织 + admin（Argon2id，role=admin，must_change_password=false）
5 生成 jwtAccessSecret / jwtRefreshSecret = randomBytes(48).base64url
6 原子写 config.json（tmp+fsync+rename，chmod 600）
7 reloadConfig → 初始化连接池 → 启动 pg-boss
8 返回成功，前端跳 /login
```

任一步失败：不落盘，向导保留输入可重试。

### 7.2 初始化安全

一次性标记 + advisory lock + `/api/setup/*` 限流 5/min/IP + 可选 `SETUP_TOKEN` + 密码强度 + 原子写 + 0600 权限校验 + 默认只绑 `127.0.0.1`。

---

## 8. 上传与处理流水线

### 8.1 上传

- 分片 16MB，`init` 返回 uploadId + 已传分片（断点续传）
- 分片落 `/data/tmp/uploads/{uploadId}/`
- `complete` 合并 → 流式算 sha256 → 同组织查重
- 磁盘预检：`剩余 ≥ 文件大小 × 1.5 + 2GB`，否则 `3001`
- 限制：图片 ≤100MB，视频 ≤10GB

### 8.2 去重

- 命中同组织 sha256：建 asset 关联已有 blob，秒完成，不调 AI
- 未命中：建 blob(queued) + asset + 投递 pg-boss

### 8.3 产物与生命周期

| 产物 | 用途 | 大小 | 生命周期 |
|---|---|---|---|
| `original` | 存档下载 | ≤10GB | 永久 |
| `display.webp` | 图片网页预览（长边2560） | 0.3~1MB | 永久 |
| `thumb.webp` | 列表缩略图（480） | ~30KB | 永久 |
| `poster.jpg` | 视频封面 | ~100KB | 永久 |
| `proxy.mp4` | 播放（720p H.264） | 原片10~20% | 永久（可配分析后删） |
| `work/analysis.jpg`、`work/frames/*` | 送 AI 副本 | 每帧200~500KB | 分析成功后立即删，失败留24h |
| `tmp/uploads/*` | 上传分片 | ≤10GB | 归档后删 |

### 8.4 图片

- JPEG/HEIC：sharp 应用 EXIF 方向 → display + thumb + analysis(2048,q85)
- RAW（CR2/NEF/ARW/DNG）：`exiftool -b -PreviewImage` 抽内嵌预览，失败 `dcraw`
- 送 AI 的是 2048 版

### 8.5 视频（强制转码）

- `ffprobe` 读元数据 → 强制生成 720p H.264 + AAC + faststart 代理（`-progress pipe:1` 换算进度）
- 用代理抽帧分析（比原片 seek 快）
- 转码并发默认 1，可选硬件加速；任务超时 180 分钟 + 心跳

### 8.6 长视频分段分析

| 时长 | 策略 |
|---|---|
| ≤10min | 均匀 12~20 帧，单次分析 |
| 10~60min | 每 10min 一段，每段 8 帧 → 段摘要 → 合并 |
| >60min | 每 10min 一段，每段 6 帧 + 场景帧（`gt(scene,0.25)`≤4）→ 段摘要 → 全局摘要 |

总帧硬上限 60~80，每帧带时间戳，输出关键时间点。

### 8.7 状态机

```
asset/blob: queued → processing(probe→transcode→thumb→analyze→embed) → ready | failed
```

失败重试 3 次（30s/2m/10m），保留源文件可手动重跑；崩溃后 pg-boss 超时重试，`jobs` 记录进度。

### 8.8 磁盘布局

```
/data
├─ media/{orgId}/{YYYY}/{MM}/{DD}/{blobId}/{original|display|thumb|poster|proxy}
├─ config/{config.json, config.example.json}
├─ logs/{supervisord,web.out,web.err,worker.out,worker.err}.log
└─ tmp/{uploads,transcode,work}/...
```

每天凌晨清理：超 24h 的 tmp/work、软删满 30 天资产。

---

## 9. 搜索设计

```
一句话 → ① LLM 解析 {keywords, kind, from, to, uploader}（失败退正则）
       → ② 混合召回：pgvector 余弦 Top50 + pg_trgm Top50
       → ③ RRF 融合 + org scope 硬过滤（可见组织子树 / 类型/时间/上传人）
       → ④ 结果带命中原因与摘要高亮
```

- 权重 vector 0.7 + keyword 0.2 + 新鲜度 0.1（可配）
- `embeddingEnabled=false` 时自动降级为关键词+标签+筛选，功能不断
- 纯筛选始终可用，不依赖模型

---

## 10. API 契约

统一响应 `{code,message,data}`。

错误码：

| 码 | 含义 |
|---|---|
| 1001 | 参数错误 |
| 1002 | 系统未初始化 |
| 2001 | 未登录 |
| 2002 | 无权限 |
| 2003 | 账号禁用 |
| 2004 | 组织层级不允许 |
| 2005 | 权限不足（越权授予） |
| 2006 | 用户名重复 |
| 3001 | 文件过大 / 空间不足 |
| 3002 | 类型不支持 |
| 3003 | 分片缺失 |
| 4001 | 资源不存在 |
| 5001 | AI 异常 |
| 5002 | 存储异常 |

接口清单：

| 分类 | 接口 |
|---|---|
| Setup | `GET /api/setup/status` · `POST /api/setup/test-db` · `POST /api/setup/init` |
| Auth | `POST /api/auth/login {username,password}` · `logout` · `refresh` · `change-password` · `GET /me` |
| 组织 | `GET /api/orgs`(树) · `POST /api/orgs` · `PATCH /api/orgs/:id` |
| 用户 | `GET/POST /api/users` · `PATCH/DELETE /api/users/:id` · `POST /api/users/:id/reset-password` |
| 系统设置 | `GET/PUT /api/settings`（仅 admin） |
| 上传 | `POST /api/uploads/init` · `PUT /chunk` · `POST /complete` · `DELETE /:uploadId` |
| 资产 | `GET /api/assets` · `GET/PATCH/DELETE /api/assets/:id` · `POST /:id/reanalyze` · `GET /:id/download` |
| 任务 | `GET /api/jobs/:id` · `GET /api/jobs/:id/stream`(SSE) |
| 搜索 | `POST /api/search` |
| 其他 | `GET /api/stats` · `GET /api/media/[...key]`(Range) · `GET /api/health` |

JWT 载荷 `{uid, orgId, role, tv}`；`orgId` / `role` 只从 token 取，不接受前端传。

---

## 11. 页面清单

1. `/setup` 三步向导
2. `/login` 仅用户名+密码
3. `/dashboard` 用量、今日上传、处理中/失败、最近媒体
4. `/upload` 拖拽多选、分片进度、失败重传
5. `/library` 网格/列表、按日分组、筛选、无限滚动
6. `/library/[id]` 预览/播放、AI 结果编辑、EXIF、下载、删除、重分析
7. `/search` 搜索框 + 筛选 chips + 命中高亮
8. `/orgs` 组织树 + 用户列表 + 建子组织/建用户/勾权限/重置密码
9. `/settings` 仅 admin：AI、上传限制、转码参数、默认配额
10. `/me` 个人中心（改密、查看组织与权限）

---

## 12. 部署

### 12.1 镜像与进程

单镜像多入口（web/worker），supervisord 守护，entrypoint 先迁移：

```ini
[program:web]    command=node_modules/.bin/next start -p 3000  priority=10 stopwaitsecs=30
[program:worker] command=node worker/index.js                  priority=20 stopwaitsecs=120 nice=10
```

日志 `/data/logs/{web,worker}.*.log`，50MB × 7 轮转。

### 12.2 GitHub Actions

push → 跑测试 → buildx（linux/amd64）→ 推 `ccr.ccs.tencentyun.com/skilemon/mediahub:{sha}` 与 `:latest`。

### 12.3 服务器（复用现有 Nginx + PG）

```bash
docker run -d --name mediahub --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v /srv/mediahub/data:/data \
  --add-host=host.docker.internal:host-gateway \
  --memory=12g --cpus=7 ccr.ccs.tencentyun.com/skilemon/mediahub:latest
```

`deploy.sh`：pull → 健康检查 → 替换容器 → 失败回滚（tag 记录在 `.current-tag`）。

### 12.4 Nginx 片段

```nginx
location /_media/ { internal; alias /srv/mediahub/data/media/; }
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  client_max_body_size 32m;
  proxy_request_buffering off;
  proxy_buffering off;
  proxy_read_timeout 3600s;
}
```

应用鉴权后返回 `X-Accel-Redirect: /_media/{org}/{yyyy}/...`。

### 12.5 PG（若无法自动创建扩展，交 DBA）

```sql
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;
```

---

## 13. 任务拆分（WBS）

### W1 地基

- T1.1 脚手架
- T1.2 配置加载（zod / 插值 / 原子写 / 热加载）
- T1.3 Drizzle schema + 迁移
- T1.0 Setup 三步骤向导（DB 测试 / 扩展探测 / 迁移 / 建 root+admin / 密钥生成）
- T1.0b 未初始化拦截与跳转
- T1.4 认证（Argon2id / JWT / cookie / token_version）
- T1.5 组织树 + 用户 CRUD + 权限授予防提权 + 重置密码 + org scope
- T1.6 StorageDriver local
- T1.7 分片上传
- T1.8 上传台
- T1.9 登录 / 布局

### W2 处理

- T2.1 pg-boss + job 进度
- T2.2 图片管线（含 RAW/HEIC）
- T2.3 视频抽帧
- T2.4 强制 720p 转码 + 进度
- T2.5 AI Provider（OpenAI 兼容）
- T2.6 embedding
- T2.7 SSE
- T2.8 媒体库 UI
- T2.9 详情页
- T2.10 长视频分段
- T2.11 清理 + 磁盘预检
- T2.12 崩溃恢复

### W3 检索与组织

- T3.1 查询解析
- T3.2 混合召回 + RRF + org scope
- T3.3 搜索页
- T3.4 工作台统计
- T3.5 软删 + 定时清理
- T3.6 组织管理页
- T3.7 系统设置页（admin）

### W4 上线

- T4.1 全局错误 + 重试面板
- T4.2 安全加固（限流 / 魔数 / 路径 / CSP / 初始化安全 / 越权测试）
- T4.3 vitest + Playwright
- T4.4 Nginx 片段
- T4.5 Dockerfile + supervisord + entrypoint + 日志
- T4.6 备份脚本 + 部署文档
- T4.7 GH Actions
- T4.8 deploy.sh

---

## 14. 验收标准（DoD）

1. 首次启动进 `/setup`，填库 + 用户名 + root 组织，初始化成功，config.json 0600 且含随机密钥
2. 登录仅用户名+密码，无注册/找回入口
3. 组织树：下级组织只能看自己子树上传播的资产，看不到上级与兄弟
4. admin 全权限含系统设置；普通用户访问系统设置返回 2002
5. 10GB 视频上传中断可续传，落地 sha256 与源一致
6. 所有视频强制 720p 代理，非 H.264 源在浏览器可播放
7. 上传后按时长在合理时间内产出 AI 标题/摘要/标签
8. 「上个月海边日落视频」能搜到并高亮命中词
9. 同组织重复文件秒完成、不重复计费/占盘
10. 容器重启任务不丢、失败可手动重跑
11. 单容器 `docker run` 拉起，`/api/health` 正常

---

## 15. P0 不做 / 明确假设

不做：分享外链、内容安全审核、以图搜图、相册、人脸聚类、ASR、组织移动、S3、Redis、Docker Compose、注册、找回密码、邮件、多语言。

假设：
- 一个用户属于一个组织
- 用户名全局唯一
- 多根组织仅 admin 可建
- 界面中文
- AI Key / 域名 / TLS 由用户提供
- PG ≥14 且允许装扩展（否则关 embedding）
- 浏览器 Chrome/Edge 最新两版

---

## 16. 主要风险与对策

| 风险 | 对策 |
|---|---|
| 10GB 上传中断 | 分片+续传+sha256 校验 |
| 转码耗时/占 CPU | 强制代理+并发1+nice+3h 超时+心跳 |
| AI 慢/贵/限流 | 队列+并发上限+sha256 缓存+退避+抽帧上限 |
| 中文检索不准 | 向量为主+trgm 兜底+查询改写 |
| 磁盘写满 | 预检 ×1.5+2GB + 配额告警 + 定时清理 |
| 越权/提权 | org scope 强制注入 + 权限子集校验 + 集成测试 |
| 单容器耦合 | 日志分文件 + stopwaitsecs + 崩溃重试；后续可拆 worker |

---

## 17. 里程碑（约 4 周）

W1 地基+初始化+组织权限 → W2 上传处理+媒体库 → W3 检索+组织/设置页 → W4 安全/测试/部署。

> 注：详细排期与工作量估算见 `docs/DEV_PLAN.md`。

---

## 18. 实现说明（v1 落地记录）

以下为开发过程中与 v1.6 文本的差异，均已通过本地验证：

1. **资产列表分页**：使用 `page/pageSize`（默认 24），原 `cursor` 方案延后到 P1；响应仍返回 `items/total`。
2. **新增接口**：`GET /api/health`（永远 200，带 `initialized/db`）、`GET/PUT /api/settings`（仅 admin，密钥掩码）。
3. **查询解析**：v1 使用规则解析（时间词、类型词、关键词清洗），LLM 查询改写列为 P1；混合召回、RRF 权重与降级逻辑已实现。
4. **清理任务**：worker 每 6 小时执行（`config.cleanup.cron` 暂未接入），清理 tmp、转码残留、软删满 30 天资产。
5. **转码**：目标高度取 `min(config.targetHeight, 源高度)`，不做放大；硬件加速失败自动回退 libx264。
6. **认证**：v1 将 access 调整为 60 分钟、refresh 30 天，并增加前端每 10 分钟静默刷新；`apiFetch` 在 401 时也会自动刷新。
7. **媒体库组织树**：`/api/assets` 新增 `orgId`（做子树校验）；`/api/orgs` 返回 `assetCount`（普通用户只统计可见资产）；媒体库左侧组织树可直接筛选；时间筛选新增自定义区间，使用日历范围选择（YYYY/MM/DD 显示、年月下拉、默认最近一年），选定开始日期后超过 366 天的日期不可选，前端与服务端双重限制。
8. **组织重命名**：`admin` 可重命名任意组织；具备 `canCreateChildOrg` 的用户可重命名自己子树内、但非自身所属的组织，且只能改名称。同级重名会被拒绝（`1001`）。
9. **显示名修改**：管理员可修改任意下属用户（不能改自己）；具备 `canCreateUser` 的用户可修改自己子树内普通用户的显示名，用户名本身不可修改。
10. **AI 模型与协议**：分析服务使用 `ai.baseUrl` / `ai.apiKey` / `ai.model`；向量服务使用 `ai.embedBaseUrl` / `ai.embedApiKey` / `ai.embedModel`，向量服务的地址与 Key 留空时复用分析服务。请求固定使用 `response_format: json_object` 与图片 base64（网关默认支持），不再提供开关；旧配置会自动迁移。
11. **本地验证**：Node 24.11、PostgreSQL 18.7 + pgvector 0.8.7；图片与视频（8 秒样例）全链路、分片上传、去重、按时间落盘、搜索、组织隔离、防提权、设置热加载均通过；`npm run build` 通过；单元测试 19/19。
12. **搜索优化**：查询中的组织名（含去掉「融媒体中心」等后缀的简称）会自动识别为组织筛选并提示；中文「的」作为分隔符；无关键词命中且向量相似度低于 `search.minVectorScore`（默认 0.3）的结果会被过滤。
13. **站点名称**：系统设置「站点信息」可修改 `app.name`，浏览器标题、侧边栏与登录页品牌统一读取该值；未初始化时回退为 MediaHub。
14. **未验证项**：真实 AI 网关（本地使用 mock）、10GB 视频压测、Docker 镜像构建与 Nginx 线上部署（当前环境无 Docker）、Playwright E2E。
