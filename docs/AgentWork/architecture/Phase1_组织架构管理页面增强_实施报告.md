# Phase 1：组织架构管理页面增强 实施报告

- 实施日期：2026-11-27
- 项目路径：`D:\graduation-system`
- 实施范围：仅前端 `/organizations` 页面与其本地派生逻辑
- 未改动：后端代码、Prisma Schema、Migration、Seed、数据库、RBAC 权限矩阵
- 未执行：Git commit / Git push

---

## 1. 修改文件清单

| 类型 | 文件                                                   | 说明                                                         |
| ---- | ------------------------------------------------------ | ------------------------------------------------------------ |
| 新增 | `frontend/src/lib/organization-tree.ts`                | 组织树扁平化、过滤、关键词高亮切分、本地分页纯函数           |
| 新增 | `frontend/src/lib/__tests__/organization-tree.test.ts` | 上述纯函数的 19 个单元测试（按仓库约定不入库，见下）         |
| 修改 | `frontend/src/views/organizations/index.vue`           | 页面改造为组织管理工作台（工具栏、双视图、详情、筛选、分页） |

> 仓库约定说明：`.gitignore:12-16` 明确「本地编写的单位测试不入库」，并忽略 `*.spec.ts` / `*.test.ts`。因此新增测试文件保留在工作区用于本地验证，不进入版本库；这沿用了项目既有约定，本次未修改 `.gitignore`。

未修改：

- `frontend/src/services/api/organizations.api.ts`
- `frontend/src/composables/use-organization-options.ts`
- `frontend/src/services/types/rbac.type.ts`
- `frontend/src/validators/rbac.schema.ts`
- `frontend/src/constants/rbac-labels.ts`
- 任何后端文件

---

## 2. 当前组织树 API 的实际字段说明

### 2.1 接口

`GET /api/organizations/tree?includeDisabled=true`

- 前端封装：`frontend/src/services/api/organizations.api.ts:10-15`
- 权限：`organization:unit:read`（`backend/src/modules/rbac/organizations/organization.controller.ts:56-57`）
- 返回前已按当前用户 `ORGANIZATION_READ` 的数据范围裁剪（`organization.controller.ts:73-78`）

### 2.2 实际返回字段

前端类型定义：`frontend/src/services/types/rbac.type.ts:27-36`

| 字段        | 类型                                     | 说明      |
| ----------- | ---------------------------------------- | --------- |
| `id`        | string                                   | 节点 ID   |
| `name`      | string                                   | 名称      |
| `code`      | string                                   | 编码      |
| `type`      | `SCHOOL \| DEPARTMENT \| MAJOR \| CLASS` | 节点类型  |
| `status`    | `ACTIVE \| DISABLED`                     | 状态      |
| `sortOrder` | number                                   | 排序值    |
| `parentId`  | string \| null                           | 父节点 ID |
| `children`  | OrganizationNode[]                       | 子节点    |

后端响应结构：`backend/src/modules/rbac/organizations/organization.types.ts:12-22`

### 2.3 字段缺口

**API 不返回 `createdAt` / `updatedAt`。**

- 后端 `ORGANIZATION_SELECT` 只选择了参与建树的 8 个字段。
- 因此本次**没有**在表格和详情中展示"创建时间 / 更新时间"。
- 未新增后端字段，符合"不得为展示字段擅自增加复杂后端聚合逻辑"的要求。
- 后续若需展示，应在后端 `ORGANIZATION_SELECT` 增加时间字段并评估暴露范围，属于独立后端任务。

### 2.4 父节点可能缺失

后端 `buildOrganizationTree` 在数据范围裁剪后允许父节点缺失（`organization.types.ts:64-66,88`）。因此：

- `path` 与面包屑从当前返回数据能拼到的最上层开始；
- `parentName` 在父节点不在授权范围时显示 `—`；
- 前端不请求范围外节点补全路径（符合安全要求）。

---

## 3. 树视图、表格视图实现说明

### 3.1 布局

- 统一切换控件：工具栏右侧「树视图 / 表格视图」。
- 树视图：`lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]`，左树右详情。
- 表格视图：`xl:grid-cols-[minmax(0,1fr)_380px]`，左表格右详情。
- 两种视图共用同一个详情卡片，避免维护两套编辑逻辑。
- 移动端自动堆叠为单列。

### 3.2 树视图

实现位置：`frontend/src/views/organizations/index.vue` 模板树视图区块。

- 全展开缩进渲染（沿用现有扁平化渲染方式），缩进 `8 + depth * 14px`。
- 每个节点展示：
  - 名称（支持关键词高亮）
  - 编码（等宽字体，支持关键词高亮）
  - 类型徽标
  - 停用徽标
- 停用节点：整行 `opacity-60`，视觉弱化。
- 仅作为上下文保留的祖先（未命中筛选）：文字使用 `text-muted-foreground`，与命中节点区分。
- 选中节点：左侧 `border-l-primary` + `bg-muted/70` + `aria-current="true"`。
- 节点操作菜单（hover/聚焦显示）：
  - 查看详情
  - 编辑组织
  - 新建下级（班级节点禁用）
  - 停用组织 / 启用组织

**关于"搜索命中自动展开祖先链"：**

树视图本身是"过滤后的全展开列表"，不是可折叠树。`filterOrganizationTree` 会把命中节点的祖先一并保留在结果中，因此命中节点始终可见且层级完整，无需额外的展开状态。清空搜索后过滤条件恢复，原树完整回归（原始 `tree` 数据从未被修改）。

### 3.3 表格视图

复用项目通用 `DataTable`（`frontend/src/components/data-table/data-table.vue`）。

列定义：

| 列       | key       | 说明                     |
| -------- | --------- | ------------------------ |
| 名称     | `name`    | 支持关键词高亮           |
| 编码     | `code`    | 等宽字体，支持关键词高亮 |
| 类型     | `type`    | 徽标                     |
| 组织路径 | `path`    | 从树数据本地计算         |
| 状态     | `status`  | `StatusBadge`            |
| 操作     | `actions` | 下拉菜单                 |

说明：

- 未增加「更新时间」列，原因见 2.3。
- 行可点击（`clickable`），点击选中后在右侧详情面板展示。
- 操作菜单外层使用 `@click.stop`，避免触发行点击。
- 空态区分"有筛选条件"与"无任何授权节点"两种文案。

---

## 4. 搜索、筛选、分页实现说明

全部逻辑集中在 `frontend/src/lib/organization-tree.ts`，页面仅做状态绑定。

### 4.1 搜索

- 输入框绑定 `keywordInput`，通过 `watch` + `setTimeout` 实现 **300ms 防抖**（`index.vue` 脚本区）。
- 防抖后写入 `keyword`，触发 `filterOrganizationTree`。
- 匹配规则：`name` 或 `code` 包含关键词，大小写不敏感（`organization-tree.ts` 的 `keywordMatches`）。
- 高亮：`splitHighlight(text, keyword)` 返回命中/未命中片段，模板渲染 `<mark>`；名称与编码均高亮。
- 清除按钮：`clearKeyword()` 同时清空输入与过滤词，并取消未触发的定时器。
- 组件卸载时清理定时器，避免内存泄漏。

### 4.2 类型筛选

- 选项：全部 / 院系 DEPARTMENT / 专业 MAJOR / 班级 CLASS。
- 匹配节点保留；**其祖先一并保留**，保证层级可见（`filterOrganizationTree` 的 `if (!matched && childResult.filtered.length === 0) continue`）。
- 祖先在 UI 中以弱化文字区分。

### 4.3 状态筛选

- 选项：全部 / 启用 / 停用。
- **全部**：展示全部节点（停用节点弱化）。
- **启用**：停用节点及其整棵子树整体不参与（`if (statusFilter === 'ACTIVE' && node.status === 'DISABLED') continue`），与"停用子树不可用"的业务语义一致。
- **停用**：只把停用节点标记为命中，其祖先作为上下文保留。
- 停用节点可见性符合需求，且不影响后端授权结果。

### 4.4 本地分页（仅表格视图）

- `page` 默认 1，`pageSize` 默认 20。
- `paginateRows(rows, page, pageSize)`：
  - 页码越界自动收敛到合法范围；
  - `pageSize` 非法时按 1 处理；
  - 空数据时 `pageCount` 至少为 1。
- 表格 `total` 使用命中节点总数（不含仅上下文祖先）。
- 关键词/类型/状态变化时重置到第 1 页。
- 树视图不分页（全展开渲染），符合树结构浏览习惯。

### 4.5 选中项收敛

- 首次加载、搜索或筛选导致当前选中节点不可见时，自动选中第一个可见节点。
- 若选中节点仍在可见结果中，则保持不变，避免打断编辑。
- 详情内容按 `selectedId` 从全量授权节点中查找，不依赖过滤结果。

---

## 5. 数据范围处理方式

| 要求                               | 实现                                                                                                                                                |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 使用后端裁剪后的组织树             | 仅调用 `getOrganizationTree(true)`，未新增任何组织查询                                                                                              |
| 不为补路径请求无权节点             | 路径与父节点名称全部从当前返回树计算；父节点缺失时显示 `—`                                                                                          |
| 本地搜索/筛选/分页只处理已授权数据 | `allRows` / `filtered` 均基于 `tree`，无额外请求                                                                                                    |
| 不通过前端参数绕过范围             | 未向接口传递任何范围参数                                                                                                                            |
| 不修改后端权限                     | 后端零改动                                                                                                                                          |
| 不伪造前端权限                     | 未增加权限判断；按钮可见性沿用现有逻辑（仅按节点类型禁用"新建下级"）                                                                                |
| 403 明确反馈                       | 加载失败展示 `error` 区；写操作失败由 `useSubmitAction` 统一 toast 后端 `ApiError.message`（`frontend/src/composables/use-submit-action.ts:36-40`） |

数据范围相关的后端保障（现状，未改）：

- 树查询下推 `allowedIds`：`organization.controller.ts:73-78`
- 单节点读写 `assertOrgUnitAccess`：`organization.controller.ts:101-105,141-145,186-191`

---

## 6. 新增与编辑

### 6.1 新增

- 入口：顶部「新建组织」、详情面板「新建下级」、树/表格行操作「新建下级」。
- 父节点必须已选中；班级节点不能创建下级（`CHILD_TYPE.CLASS = []`）。
- 类型由父节点自动决定（SCHOOL→DEPARTMENT→MAJOR→CLASS），表单中只读展示，不可选择。
- 字段：名称、编码、排序（可选）。
- 校验：继续使用 `organizationCreateSchema`（`frontend/src/validators/rbac.schema.ts:82-97`）。
- 成功后：关闭弹窗、刷新树、自动选中新节点。
- 取消：仅关闭弹窗，不发起请求。

### 6.2 编辑

- 入口：详情面板表单、行操作「编辑组织」。
- 字段：名称、排序；编码、类型、父节点只读。
- 校验：`organizationUpdateSchema`（`frontend/src/validators/rbac.schema.ts:100-108`）。
- 成功后刷新树并重新同步表单。

### 6.3 启停

- 详情面板 `Switch` 与行操作菜单均可切换。
- 调用现有 `PATCH /organizations/:id` 的 `status` 字段。
- 无物理删除入口。

---

## 7. 测试、类型检查、lint 结果

以下均为**实际执行结果**。

| 检查                  | 命令                                                                                                                          | 结果                               |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 前端类型检查          | `pnpm --filter frontend typecheck`                                                                                            | **通过**（exit 0，无输出错误）     |
| 前端 lint（改动文件） | `pnpm exec oxlint src/views/organizations/index.vue src/lib/organization-tree.ts src/lib/__tests__/organization-tree.test.ts` | **通过**：0 warnings，0 errors     |
| IDE 诊断              | `read_lints`（3 个改动文件）                                                                                                  | **0 条诊断**                       |
| 新增单测              | `pnpm exec vitest run src/lib/__tests__/organization-tree.test.ts`                                                            | **19/19 通过**                     |
| 前端全量测试          | `pnpm exec vitest run`（frontend）                                                                                            | **23 个文件 / 185 个测试全部通过** |
| 后端组织单测          | `organization.service.spec.ts` + `organization-scope.service.spec.ts`                                                         | **2 个文件 / 37 个测试全部通过**   |

### 7.1 新增单测覆盖范围

`frontend/src/lib/__tests__/organization-tree.test.ts`：

- 扁平化：先序顺序、`depth`、`path`、`pathIds`、`childCount`、空树。
- 过滤：无筛选全量、名称搜索保留祖先、编码搜索（大小写不敏感 + 子串匹配）、类型筛选保留祖先、状态=启用剪掉停用子树、状态=停用只命中停用节点、组合筛选、清空恢复、无命中不破坏原树。
- 高亮：空关键词、大小写保留、多次命中、无命中。
- 分页：正常切片、页码越界收敛、空数据、非法 `pageSize`。

### 7.2 未执行的验证（如实说明）

| 项目                           | 状态       | 原因                                                                                                 |
| ------------------------------ | ---------- | ---------------------------------------------------------------------------------------------------- |
| 浏览器端手动点击验收           | **未执行** | 需要登录凭证；本次未获授权使用演示账号密码，未进行浏览器自动化登录                                   |
| 不同角色的真实数据范围页面实测 | **未执行** | 同上；数据范围逻辑由后端现有 e2e 覆盖（`backend/test/rbac-authorization.e2e-spec.ts`），本次未改后端 |
| 页面组件级交互测试             | **未执行** | 项目现有测试体系以纯函数/组合式函数为主，未引入页面组件测试基建                                      |

上述项目不应视为通过。代码层面已通过类型检查与 lint，但"运行时实际渲染与交互"仍需人工验收。

---

## 8. 验收项对照

| #   | 验收项                 | 状态                   | 依据                                               |
| --- | ---------------------- | ---------------------- | -------------------------------------------------- |
| 1   | 组织树正常加载         | 代码实现，未浏览器实测 | 沿用现有 `useOrganizationOptions` 加载逻辑         |
| 2   | 不同角色数据范围正确   | 依赖后端，未改         | 后端 e2e `rbac-authorization.e2e-spec.ts` 既有覆盖 |
| 3   | 按名称搜索             | 单测通过               | `filterOrganizationTree` 名称用例                  |
| 4   | 按编码搜索             | 单测通过               | 编码大小写/子串用例                                |
| 5   | 类型筛选               | 单测通过               | `type: 'MAJOR'` 用例                               |
| 6   | 状态筛选（含停用）     | 单测通过               | ACTIVE / DISABLED 用例                             |
| 7   | 搜索结果展开祖先链     | 单测通过（保留祖先）   | 名称搜索用例断言 `rows` 含祖先                     |
| 8   | 树视图与表格视图切换   | 代码实现，类型检查通过 | `viewMode` 与布局分支                              |
| 9   | 本地分页正确           | 单测通过               | `paginateRows` 4 个用例                            |
| 10  | 选中节点详情展示正确   | 代码实现，未浏览器实测 | `selectedNode` / `selectedPathNodes` 派生          |
| 11  | 新增组织正常工作       | 复用现有 API + 校验    | `createOrganization` + `organizationCreateSchema`  |
| 12  | 编辑组织正常工作       | 复用现有 API + 校验    | `updateOrganization` + `organizationUpdateSchema`  |
| 13  | 停用/启用正常工作      | 复用现有 API           | `PATCH status`                                     |
| 14  | 取消操作不产生意外请求 | 代码实现               | 取消仅 `createOpen = false`                        |
| 15  | 后端 403 正确反馈      | 代码实现               | `useSubmitAction` toast `ApiError.message`         |
| 16  | 原有测试不回归         | 已执行通过             | 前端 185/185；后端组织 37/37                       |

---

## 9. 未完成项目

1. **创建时间 / 更新时间展示**：API 未返回该字段，按任务要求不新增后端聚合逻辑，暂不展示。
2. **学生人数、有效授权人数**：本阶段明确不做。
3. **浏览器端人工验收**：需要演示账号登录，本次未执行。
4. **后端列表接口**：未实现。当前组织规模（演示 11 节点、预估上限约 2000）可由一次性树请求 + 本地计算支撑。
5. **`gradeYear`**：按任务要求留待 Phase 2。
6. **同级名称唯一**：按任务要求留待 Phase 3。
7. **Excel 导入**：按任务要求不在本阶段。
8. **前端按钮级权限**：按任务要求不伪造权限机制，留待 Phase 6。

---

## 10. 遇到的架构问题及后续建议

### 10.1 组织树接口不返回时间字段

- 影响：详情与表格无法展示创建/更新时间。
- 现状处理：不展示，不新增后端聚合。
- 后续建议：若确需展示，在 `ORGANIZATION_SELECT` 增加 `createdAt/updatedAt`，并评估是否对普通管理员暴露；这是一个小的后端改动，应单独排期。

### 10.2 数据范围裁剪导致路径可能不完整

- 现象：院系管理员只能看到本院系子树时，面包屑从该院系开始，父节点显示 `—`。
- 现状处理：如实展示已授权路径，不请求范围外节点。
- 后续建议：若需要"完整路径但不可点击"，可由后端在裁剪后的节点上附带只读祖先名称（需评估信息泄露边界），否则保持现状。

### 10.3 树视图为全展开渲染

- 现状：过滤后仍全展开。演示数据与预估 2000 节点下，DOM 数量可控（单行约 10 个元素）。
- 风险：若单个管理员可见节点数远超 2000，首屏 DOM 与渲染开销会上升。
- 后续建议：超过约 1000 节点时，考虑：(a) 树视图改为可折叠；或 (b) 表格视图作为默认视图；或 (c) 后端分页列表接口。本次不实现。

### 10.4 `OrganizationService.getTree` 的 `allowedIds` 可选

- 现状：前端只调用带范围裁剪的接口，本次未涉及。
- 风险：后端内部调用若不传 `allowedIds` 会退化为全量（fail-open）。
- 后续建议：按《需求冻结与实施设计 v1.0》第 10.1 节，在 Phase 6 引入 `getTreeInScope` 强制显式范围。

### 10.5 前端无统一按钮权限

- 现状：本次按要求未伪造权限，按钮可见性只按节点类型控制（班级不能新建下级）。
- 风险：无权限用户能看到按钮，点击后依赖后端 403。
- 后续建议：Phase 6 引入 `usePermission` + `v-permission`，仅做 UI 优化，不替代后端。

### 10.6 状态筛选与"停用子树"语义

- 现状：状态=启用时前端剪掉停用子树；状态=全部时展示停用节点。
- 说明：这与后端"停用节点及其子树默认不返回"的默认树语义不同，但管理页使用 `includeDisabled=true`，需要能看到停用节点以便恢复，因此采用上述折中。
- 后续建议：在 Phase 3 明确停用规则后，同步调整前端提示文案。

---

## 11. 交付确认

- 未修改后端、Schema、Migration、Seed、数据库。
- 未新增或修改依赖。
- 未删除占位页面。
- 未执行 Git commit / Git push。
- 新增测试文件按 `.gitignore:12-16` 的既有约定本地保留、不入库；`.gitignore` 未修改。
- 所有测试结果均为实际执行结果；未执行的验证已在 7.2 节明确标注。
