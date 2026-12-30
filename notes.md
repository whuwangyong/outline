# 分支与发版策略

上游仓库 `outline/outline`（remote `upstream`），个人 fork `whuwangyong/outline`（remote `origin`）。

## 分支约定

- `main`：纯上游镜像，跟踪 `upstream/main`，配置 `branch.main.mergeOptions=--ff-only`，不在其上提交。
  - 同步：`git switch main && git fetch upstream --tags && git merge --ff-only upstream/main`
- `wy-deploy`：自建部署分支，跟踪 `origin/wy-deploy`，存放本地修改补丁；出包在此分支打 tag。
- 发版 tag：`deploy-<上游版本>`，如 `deploy-1.10.0`；构建只基于 tag，使用 annotated tag。

## 升级上游流程

在 `wy-deploy` 上合并上游正式 tag，不合 `upstream/main`，不 rebase（会破坏已有 tag）。

```bash
git switch wy-deploy
git fetch upstream --tags
git merge --no-ff v1.14.1
# 解冲突（通常只在 plugins/search-postgres/server/PostgresSearchProvider.ts）
yarn tsc
git tag -a deploy-1.14.1 -m "Outline v1.14.1 + deploy patches"
git push origin wy-deploy deploy-1.14.1
```

## 本地补丁

- `98daa830b refactor: use PGroonga index for cjk search`
- `6f78a39de chore: add debian mirror for Dockerfile`（阿里云 Debian 源 + `BASE_IMAGE=outline-base:local`）

## 部署依赖

- PGroonga 扩展与索引由部署仓库 `outline-deploy/outline-sql/01-create-documents-index.sql` 初始化。
- 索引名必须与代码一致：`documents_pgroonga_search_idx`，代码查询的是多列表达式索引 `ARRAY["title", "text"]`（权重 [5,1]）。
  - 旧 SQL 的 `text_pgroonga_index` / `title_pgroonga_index` 与代码不匹配，需改为：
    `CREATE INDEX documents_pgroonga_search_idx ON documents USING pgroonga ((ARRAY[title, text]::text[]));`
  - 必须显式写 `::text[]`：`title` 列是 `varchar`，不 cast 时 `ARRAY[title, text]` 会解析成 `varchar[]`，与代码查询的 `text[]` 表达式不匹配，索引不会被使用。
- 升级后需重建基础镜像 `outline-base:local`：上游 Dockerfile 的 Node 已由 26.3.0 升至 26.15.1，且 `package.json` engines 要求 Node >=26.15.1（备选 >=22.23.5 / >=24.22.3）。

## 当前状态（2026-12-29）

- `deploy-1.10.0` 指向 `6f78a39de`（`v1.10.0` + 2 个补丁）。
- 上游最新 tag 为 `v1.14.1`，已合并在 `wy-deploy`（`e1508c75e`）并重新适配 PGroonga 补丁；2026-12-29 已本地构建 `outline-base:26.15.1` / `outline-pgroonga:1.14.1` 部署验证通过并打 `deploy-1.14.1` tag。

## 语义搜索补丁（2026-12-29）

- 新增 `plugins/search-hybrid/`（provider `hybrid`：PGroonga 全文 + pgvector 向量 RRF 融合，内置 chunker、OpenAI 兼容 embedding 客户端（bge-m3，1024 维）、backfill 脚本）
- 新增迁移 `server/migrations/20261229120000-add-document-chunks.js`（创建 `vector(1024)` 的 `document_chunks` 表和 HNSW 索引）
- `plugins/search-postgres/server/PostgresSearchProvider.ts`：`buildWhere` 改为 public 供混合检索复用；修复 `replacements` 索引类型报错的写法（不影响 PGroonga 搜索逻辑）
- 启用与配置：见 `outline-deploy/docker.env` 的 `SEARCH_PROVIDER=hybrid`、`EMBEDDING_*`；PG 镜像需包含 pgvector（见 `outline-deploy/postgres/Dockerfile`）
- RAG 问答（2026-12-30）：新增生成客户端 `LLMClient` 与 `POST /api/documents.ask`（`documents.ask` 插件路由，参数 `{ query }`，返回 `{ data: { answer, citations } }`），复用混合检索结果拼带 [n] 编号的上下文调用 OpenAI 兼容 `/chat/completions`
  - 环境变量：`LLM_BASE_URL`（需含 `/v1`）、`LLM_API_KEY`、`LLM_MODEL`、`LLM_TIMEOUT_MS`、`LLM_MAX_TOKENS`、`LLM_TEMPERATURE`，见 `outline-deploy/docker.env`
  - 非流式生成需将 `REQUEST_TIMEOUT` 调大到大于 `LLM_TIMEOUT_MS`（部署环境已改为 90000，反向代理读超时也需相应放宽）
  - 前端搜索页在搜索框下方展示回答卡片与引用文档链接
