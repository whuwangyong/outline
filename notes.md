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
- 注意：部署 SQL 当前建的是 `text_pgroonga_index` / `title_pgroonga_index`，而代码里 `&@~` 指定的索引名是 `documents_pgroonga_search_idx`，升级或重建库前需核对一致。

## 当前状态（2026-12-28）

- `deploy-1.10.0` 指向 `6f78a39de`（`v1.10.0` + 2 个补丁）。
- 上游最新 tag 为 `v1.14.1`，`wy-deploy` 尚未升级。
