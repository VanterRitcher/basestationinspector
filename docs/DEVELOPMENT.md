# BaseStation-Inspector 开发文档

> 本文档面向参与 **BaseStation-Inspector**（离线 4G/5G 通信基站静态配置核查与级联拓扑可视化桌面应用）二次开发、功能扩展、问题排查与构建发布的工程师。
> 如需编写或修改业务 SQL 核查模板，请配合阅读 [SQL 模板编写详细说明](SQL_TEMPLATE_GUIDE.md)。

---

## 1. 项目定位与核心设计原则

BaseStation-Inspector 是一款面向无线网络规划与运维工程师的**纯离线桌面工程工具**，通过“**网管导出表（CSV/Excel） + 可编程 SQL 场景模板**”的方式，在内存型分析引擎中完成多表关联、容量核算、规则校验与硬件级联拓扑可视化。

所有功能开发必须严格遵守以下三条底层红线：

1. **纯离线运行（Offline Only）**：应用不得依赖任何外部网络服务、云端 API 或遥测上报。
2. **纯静态配置核查（Static Inspection）**：只分析导入的静态配置数据，严禁展示或伪造任何实时动态指标（如实时 PRB 利用率、实时流量、实时告警流、硬件温度/光功率实时值等）。
3. **零数据落盘（Zero Persistence）**：DuckDB 始终以 `:memory:` 模式运行，严禁在本地磁盘创建 `.duckdb` / `.sqlite` 数据库文件或缓存业务表；用户点击重置或退出应用时，立即关闭内存连接并销毁独立工作进程，由操作系统彻底回收内存（唯一允许写盘的场景为用户主动触发的 Excel 报表导出）。

---

## 2. 技术栈与版本基线

基于当前 `v1.0.2`（参见 `package.json`）：

| 层级 | 技术 / 依赖 | 版本 | 用途 |
| :--- | :--- | :--- | :--- |
| 桌面容器 | Electron | `^35.1.5` | 主进程、窗口管理、文件对话框、`utilityProcess` 进程隔离 |
| 前端框架 | Vue 3 + TypeScript | `^3.5.47` / `^5.8.3` | `<script setup lang="ts">` 组合式 API |
| 状态管理 | Pinia | `^3.0.3` | 多页签工作区状态与网元拓扑 UI 状态 |
| 样式体系 | Tailwind CSS v4 + `@tailwindcss/vite` | `^4.3.5` | 深色工程工作台 UI |
| 图标库 | `lucide-vue-next` | `^1.0.0` | 矢量图标 |
| 拓扑可视化 | `@vue-flow/core` + `@dagrejs/dagre` | `^1.48.2` / `^3.1.4` | 物理级联画布、自动分层 LR 布局、动态端口锚点与自定义边 |
| 内存分析引擎 | `@duckdb/node-api` | `^2.0.1-r.1` | 内存型 OLAP 引擎（DuckDB 2.0，含原生 `duckdb.dll` / `duckdb.node`） |
| 数据解析 | `xlsx` + `papaparse` + `iconv-lite` | `^0.18.5` / `^5.7.1` / `^0.7.3` | Excel / CSV 读取与 UTF-8/UTF-16/GB18030 编码自动探测 |
| 报表导出 | `exceljs` | `^4.4.0` | 多 Sheet Excel 报表生成（冻结首行、自动列宽、异常行标红） |
| 构建与打包 | Vite + esbuild + `electron-builder` | `^7.1.5` / `^0.28.2` / `^26.18.0` | 渲染端打包、Electron 三入口编译、Windows 安装版/便携版打包 |

---

## 3. 项目目录结构

```text
d:\code\analysis_platform\
├── build/                          # 打包图标资源 (icon.ico / icon.png)
├── docs/                           # 项目技术文档
│   ├── DEVELOPMENT.md              # 本文档：架构与二次开发指南
│   └── SQL_TEMPLATE_GUIDE.md       # SQL 模板指令、表结构与视图契约编写指南
├── electron/                       # Electron 后端源码（经 esbuild 编译到 dist/electron/）
│   ├── main/
│   │   ├── index.ts                # 应用生命周期、BrowserWindow 创建、退出时销毁 Worker
│   │   ├── ipcHandlers.ts          # 注册 ipcMain.handle 路由与文件/保存对话框
│   │   └── workerManager.ts        # utilityProcess 进程管理、RPC 超时控制与硬销毁
│   ├── preload/
│   │   └── index.ts                # contextBridge 安全暴露 window.bsiApi（sandbox: true）
│   └── worker/                     # 独立 utilityProcess 后台计算进程
│       ├── index.ts                # Worker 消息循环分发
│       ├── sqlParser.ts            # .sql 注释指令解析 (@template/@source/@check/@view/@export)
│       ├── fileLoader.ts           # CSV/Excel 扫描、编码探测、智能表头识别、多文件同名 Sheet 合并
│       ├── duckdbEngine.ts         # :memory: DuckDB 建表、SQL 执行、6 张 UI 契约视图与动态筛选排序
│       └── excelExporter.ts        # ExcelJS 多 Sheet 报表导出（过滤内部隐藏列 _ne_id）
├── shared/                         # 主进程 / Preload / Worker / 渲染进程共享强类型契约
│   ├── ipc.ts                      # IPC 通道常量、WorkerMethod 联合类型、BsiRendererApi 定义
│   └── types.ts                    # 领域模型、预检结果、6 张 UI 契约视图、分页筛选类型
├── src/                            # Vue 3 渲染进程源码（经 Vite 构建到 dist/renderer/）
│   ├── App.vue                     # 单窗口多页签壳、全局错误/忙碌/Toast、开发者快捷键监听
│   ├── main.ts                     # Vue + Pinia 启动入口
│   ├── assets/main.css             # Tailwind CSS v4 与 Vue Flow 主题样式
│   ├── stores/
│   │   ├── workspace.ts            # 工作区页签、导入文件、预检/构建/导出/重置与开发者页签
│   │   └── topology.ts             # 按网元隔离的拓扑缓存、图层、PB 折叠状态与四大语义高亮计算
│   └── components/
│       ├── common/
│       │   └── ColumnFilterPopover.vue     # Excel 风格表头筛选浮层（关键字 + 多选枚举值）
│       ├── layout/
│       │   └── WorkspaceTabBar.vue         # 顶部页签栏、全局重置按钮与隐藏开发者模式连击入口
│       ├── workbench/
│       │   ├── WorkbenchView.vue           # 数据导入拖放区 + 核查/统计结果容器
│       │   ├── PreflightModal.vue          # 数据源映射确认、多文件合并与表头行手动校准弹窗
│       │   └── ResultTablePanel.vue        # 核查问题 / 报表分页表（支持排序、筛选、已开通多文本框、点击跳转网元）
│       ├── ne/
│       │   └── NeListView.vue              # 网元清单表（动态列、排序、筛选、双击/点击打开拓扑页签）
│       ├── topology/
│       │   ├── NeDetailView.vue            # 单网元三栏详情页（左侧逻辑树 + 中间画布 + 右侧检查器）
│       │   ├── LogicalResourceTree.vue     # 左侧“小区/超级小区”与“基带资源池”树
│       │   ├── TopologyCanvas.vue          # Vue Flow + Dagre LR 级联布局、图层切换与 PB 折叠
│       │   ├── InspectorDrawer.vue         # 右侧实体属性、溯源信息与告警抽屉
│       │   ├── nodes/
│       │   │   ├── BaseNodeCard.vue        # 插槽化硬件卡片基座（动态左右光口 Handle、告警角标）
│       │   │   ├── BoardNode.vue           # BBU 基带板卡片（按制式拆分容量进度条）
│       │   │   ├── RfUnitNode.vue          # AAU/RRU/PB/pRRU 射频卡片（开通载波汇总、PB 折叠按钮）
│       │   │   ├── PoolGroupNode.vue       # 基带资源池容器节点
│       │   │   └── CombineHullNode.vue     # pRRU 射频合并 / 射频合并虚线包络层
│       │   └── edges/
│       │       ├── FiberEdge.vue           # 物理光纤连线（直角/平滑避让光口标签）
│       │       └── ComputeLinkEdge.vue     # 跨板基带槽位引用蓝色虚线弧
│       └── dev/
│           └── DeveloperView.vue           # 隐藏开发者模式页面（会话诊断 + 预留扩展插槽）
├── examples/
│   └── itbbu_inspection/           # ITBBU 核查 SQL 模板及配套测试 Excel（打包时打入 resources/examples/）
├── scripts/
│   ├── build-electron.mjs          # esbuild 编译 main.cjs / preload.cjs / worker.cjs（支持 --watch）
│   ├── dev.mjs                     # 开发启动器（先编译 Electron → 启动 Vite → 启动 Electron Watch → 拉起桌面窗）
│   ├── generate-icon.mjs           # 应用图标生成脚本
│   └── generate-itbbu-examples.mjs # 自动化生成 ITBBU 测试数据集脚本
├── tests/
│   ├── engine.test.ts              # 通用内存 DuckDB 引擎与 Excel 导出回归测试
│   └── itbbu.test.ts               # ITBBU 模板全链路端到端验证（含 CPList / 容量核查 / 筛选排序）
├── electron-builder.yml            # Windows NSIS / Portable / Green ZIP 打包配置
├── vite.config.ts                  # Vite 构建配置（别名 @ -> src, @shared -> shared）
├── tsconfig.json                   # 渲染进程 TypeScript 配置
└── tsconfig.node.json              # Electron 主进程 / Preload / Worker TypeScript 配置
```

---

## 4. 整体架构与进程隔离模型

应用采用严格的 **Electron 三进程架构**，所有高耗时、重内存的数据解析与 DuckDB 计算均运行于独立 `utilityProcess` 中，彻底避免阻塞 UI 渲染线程，并保证重置会话时可通过终止子进程 100% 释放内存。

```mermaid
flowchart LR
    subgraph Renderer["渲染进程 (Vue 3 + Pinia + Vue Flow)"]
        UI["Workbench / NeList / NeDetail / DeveloperView"]
        Store["useWorkspaceStore / useTopologyStore"]
        UI <--> Store
    end

    subgraph Preload["Preload (sandbox: true, contextIsolation: true)"]
        Bridge["window.bsiApi (ipcRenderer.invoke)"]
    end

    subgraph Main["主进程 (electron/main/)"]
        IPC["ipcHandlers.ts (对话框 + 路由转发)"]
        WM["WorkerManager (RPC 超时/生命周期/硬销毁)"]
        IPC <--> WM
    end

    subgraph Worker["独立 utilityProcess (bsi-duckdb-worker)"]
        Loop["worker/index.ts"]
        Parser["sqlParser.ts"]
        Loader["fileLoader.ts (xlsx/papaparse/iconv)"]
        Engine["duckdbEngine.ts (DuckDB :memory:)"]
        Export["excelExporter.ts (ExcelJS)"]
        Loop --> Parser
        Loop --> Loader
        Loop --> Engine
        Loop --> Export
    end

    Store -- "Plain JS Objects" --> Bridge
    Bridge -- "IPC Invoke" --> IPC
    WM <-- "parentPort.postMessage (UUID RPC)" --> Loop
```

### 数据构建与查询主流程

```mermaid
sequenceDiagram
    participant U as 用户 / 渲染进程
    participant M as Main (ipcHandlers)
    participant W as Worker (DuckDBEngine)

    U->>M: bsi:preflight { sqlPath, dataFilePaths }
    M->>W: RPC preflight
    W-->>W: sqlParser 解析 @source + fileLoader 扫描文件/Sheet/编码/表头
    W-->>M: PreflightResult (候选 Sheet + 自动匹配建议)
    M-->>U: 打开 PreflightModal 确认/调整映射

    U->>M: bsi:execute-build { sqlPath, plainMappings }
    M->>W: RPC executeBuild
    W-->>W: 重建 :memory: DuckDB → 注入 _source_file/_row_num → 执行 DDL/DML → 物化 @check/@view → 校验 6 张 UI 视图
    W-->>M: BuildSummary (loadedTables, checks, views, neCount)
    M-->>U: 刷新工作台核查结果与网元清单

    U->>M: bsi:query-ne-topology (neId)
    M->>W: RPC queryNeTopology
    W-->>W: 从 v_ui_pools/boards/rf_units/fibers/cells 聚合单网元载荷
    W-->>M: NeTopologyPayload
    M-->>U: Dagre LR 布局 + Vue Flow 渲染
```

---

## 5. 本地开发与常用命令

### 5.1 环境准备
- **操作系统**：Windows 10/11 x64（当前原生依赖 `@duckdb/node-bindings-win32-x64` 与打包目标为 Windows x64）。
- **Node.js**：推荐 Node 20 / 22 LTS（在 Node 26 环境下也能正常开发，打包细节见第 10 节说明）。
- **安装依赖**：
  ```bash
  npm install
  ```
  > 若某些环境中 Electron 的 postinstall 脚本被拦截导致 `node_modules/electron/dist/electron.exe` 缺失，需确保对应版本的 Electron 二进制已解压到 `node_modules/electron/dist` 且 `node_modules/electron/path.txt` 内容为 `electron.exe`。

### 5.2 核心脚本命令（`package.json`）

| 命令 | 说明 |
| :--- | :--- |
| `npm run dev` | **推荐日常开发模式**：先通过 esbuild 编译 Electron 三入口 → 启动 Vite 热更新服务 (`http://localhost:5173`) → 启动 Electron 文件监听编译 → 拉起桌面窗口。修改 `src/` 页面实时热更新；修改 `electron/` 后重启进程即可生效。 |
| `npm run build` | 依次执行 `build:electron`（输出到 `dist/electron/`）与 `build:renderer`（输出到 `dist/renderer/`）。 |
| `npm run start` | 执行完整生产构建并以生产模式启动 Electron 窗口（不依赖 Vite Dev Server）。 |
| `npm run typecheck` | 同时对渲染进程（`vue-tsc --noEmit`）和 Node/Electron 端（`tsc -p tsconfig.node.json --noEmit`）执行严格类型检查。 |
| `npm run test:itbbu` | 运行 ITBBU 模板端到端自动化测试（`tests/itbbu.test.ts`），验证多文件同名 Sheet 合并、`CPList` 超级小区、`capacity` 多制式容量、`view_capacity_check` 报表与排序/筛选。 |
| `npm run test:engine` | 运行基础引擎与 Excel 导出测试（`tests/engine.test.ts`）。 |
| `npm run release` | 构建生产包并调用 `electron-builder` 生成 Windows 安装版、单文件便携版与绿色免安装压缩包。 |

---

## 6. 进程通信与接口契约（`shared/`）

所有跨进程接口统一收口于 `shared/ipc.ts` 与 `shared/types.ts`，保持单一事实来源（Single Source of Truth）。

### 6.1 IPC 通道清单（`IPC_CHANNELS`）

| IPC 通道 | `window.bsiApi` 方法 | Worker RPC | 说明 |
| :--- | :--- | :--- | :--- |
| `bsi:pick-data-files` | `pickDataFiles()` | —（主进程） | 打开多选文件框（`.csv/.xlsx/.xls`） |
| `bsi:pick-sql-file` | `pickSqlFile()` | —（主进程） | 打开单选文件框（`.sql`） |
| `bsi:get-example-bundle` | `getExampleBundle(id?)` | —（主进程） | 读取内置样例路径（保留于 IPC/测试侧，UI 已简化不展示按钮） |
| `bsi:preflight` | `preflight(params)` | `preflight` | 解析 SQL `@source` 并扫描数据文件，生成候选 Sheet 与自动匹配结果 |
| `bsi:execute-build` | `executeBuild(params)` | `executeBuild` | 创建全新 `:memory:` 会话、入库源表并执行完整 SQL 模板 |
| `bsi:query-dataset` | `queryDataset(query)` | `queryDataset` | 分页查询任意物化的 `@check` 或 `@view` 数据集（支持全局搜索、列排序、列筛选） |
| `bsi:query-ne-list` | `queryNeList(query)` | `queryNeList` | 分页查询 `v_ui_ne_list`（支持动态列排序、列筛选及枚举值下发） |
| `bsi:query-ne-topology` | `queryNeTopology(neId)` | `queryNeTopology` | 查询单网元 5 张拓扑视图并封装为 `NeTopologyPayload` |
| `bsi:export-excel` | `exportExcel(req)` | `exportExcel` | 弹出保存框并由 Worker 生成多 Sheet Excel 报表 |
| `bsi:reset-session` | `resetSession()` | `destroySession` + `kill()` | 销毁内存库并强制结束 `utilityProcess` |
| `bsi:get-session-status` | `getSessionStatus()` | —（主进程） | 查询当前 `sessionId` 与 `workerPid` |

> Preload 还额外暴露了同步工具方法 `window.bsiApi.getPathForFile(file: File)`（基于 Electron `webUtils.getPathForFile`），用于在 `sandbox: true` 环境下安全获取拖拽文件的本地绝对路径。

### 6.2 6 张前端固定 UI 契约视图

渲染进程与具体网管厂商数据完全解耦，只依赖 SQL 模板最终产出的 6 张标准视图（由 `duckdbEngine.ts` 在 `executeBuild` 阶段校验并读取）：

- `v_ui_ne_list` → `UiNeListRow`（`ne_id` + 其余全部动态列装入 `ext`）
- `v_ui_pools` → `UiPool`
- `v_ui_boards` → `UiBoard`（扩展字段 `ext.rat_capacities` 驱动按制式分行容量条）
- `v_ui_rf_units` → `UiRfUnit`（扩展字段 `ext.carriers_summary` 驱动射频已开通载波展示）
- `v_ui_fibers` → `UiFiber`
- `v_ui_cells` → `UiCell`（支持 `super_role: PRIMARY | SECONDARY | NONE`、`rf_ids[]`、`is_cross_board`、`ext.ref_board_ids`）

各视图的详细 SQL 列定义与 JSON 结构请查阅 [SQL_TEMPLATE_GUIDE.md](SQL_TEMPLATE_GUIDE.md)。

---

## 7. 后台引擎核心实现（`electron/worker/`）

### 7.1 SQL 指令解析器（`sqlParser.ts`）
- 扫描 `.sql` 文件中的注释指令：
  - `-- @template name="..."`
  - `-- @source table=... sheet="..." sheet_regex="..." file_regex="..." must_cols="..." optional=true fallback_cols="..."`
  - `-- @check id=... title="..." level=ERROR|WARN|INFO`
  - `-- @view id=... title="..."`
  - `-- @export sheet="..."`
- 按分号切分可执行语句（正确跳过单/双引号字符串与 `--`/`/* */` 注释），将紧邻 `-- @check` / `-- @view` 后的 `SELECT` 语句包装为物化表（`CREATE OR REPLACE TABLE __bsi_ds_<id> AS ...`），供后续高频分页、排序、筛选与导出复用。

### 7.2 文件扫描与源表加载器（`fileLoader.ts`）
- **编码自动探测**（`decodeBufferWithDetection`）：依次识别 UTF-8 BOM → UTF-16LE/BE BOM → 严格 UTF-8 → 回退 `GB18030 / GBK`。
- **智能表头识别**：默认扫描前 10 行（`MAX_HEADER_SCAN_ROWS = 10`），自动跳过单列标题/导出时间横幅，并结合 `@source` 的 `must_cols` 对每一行打分，找到匹配度最高的行作为 `headerRowIndex`；用户仍可在 `PreflightModal` 中对任意候选表手动切换表头行。
- **多文件同名 Sheet 合并**：当用户同时导入多个 Excel 文件且都包含同名工作表（如多个子网分别导出的 `ReplaceableUnit`）时，`matchDirectivesToCandidates` 会通过 `matchedCandidateIds` 自动汇总全部匹配候选，并在建表时自动对齐列并集（`UNION` 语义）合并入库。
- **原表溯源注入**：每条入库记录均自动附加 `_source_file`（来源文件/Sheet 显示名）与 `_row_num`（1-based 原始行号），支撑右侧检查器中的溯源展示。

### 7.3 内存 DuckDB 引擎（`duckdbEngine.ts`）
- **重建与零落盘**：每次 `executeBuild` 都会关闭旧连接、创建全新的 `DuckDBInstance.create(':memory:')` 实例，彻底隔离会话状态。
- **空壳表容错**：对 `optional=true` 且未匹配到数据源的表，依据 `fallback_cols`（及 `must_cols`）自动建 0 行 `VARCHAR` 空表（包含 `_source_file`, `_row_num`），防止下游 SQL 报错。
- **内部隐藏列机制**：常量 `INTERNAL_HIDDEN_COLUMNS = new Set(['_ne_id'])` 用于隐藏仅供程序跳转的辅助列：
  - `queryDataset` 返回的 `columns` 自动过滤掉 `_ne_id`，但 `rows` 中仍保留 `_ne_id` 值，前端点击行或“网元id”单元格时可直接精准跳转对应网元拓扑页签。
  - `excelExporter.ts` 在写表头与单元格时同样过滤 `_ne_id`，保证导出文件与界面列完全一致。
- **统一排序与表头筛选**：`queryNeList` 与 `queryDataset` 均在 Worker 内完成筛选（支持关键字模糊匹配 + 枚举值多选，单列最多下发 `MAX_DISTINCT_FILTER_VALUES = 200` 个去重候选值）与智能排序（空值/占位符 `—` 置底，带 `%` / `M` 单位的数字按数值比较，其余按 `zh-CN` `numeric: true` 排序）。

### 7.4 Excel 报表导出（`excelExporter.ts`）
- 支持按 `datasetIds` 导出指定页签或全部核查/报表数据集。
- 自动清洗 Sheet 名（规避 Excel 31 字符及 `: \ / ? * [ ]` 限制，防重名）。
- 自动冻结首行、配置深色表头、按内容估算列宽，并对 `ERROR` 级别核查行、含超配/异常关键字或占用率 `> 100%` 的行自动标红/标黄。

---

## 8. 前端架构与核心模块（`src/`）

### 8.1 单窗口多页签状态（`src/stores/workspace.ts`）
- 固定页签：`workbench`（数据导入与核查）、`ne-list`（网元列表）。
- 动态可关闭页签：
  - `ne-detail:<neId>`（支持同时打开多个网元页签横向对比；`App.vue` 中使用 `v-show` 保活，切换页签不丢失画布缩放与选中态；关闭页签时调用 `topoStore.evictNe(neId)` 释放内存）。
  - `developer`（隐藏开发者模式页签）。
- **IPC 数据清洗**：在 `confirmAndBuild` / `exportExcel` 等调用 `window.bsiApi` 之前，必须将 Vue 3 的 `reactive()` / `ref()` 代理对象显式转换为普通 JS 对象与数组，防止 Structured Clone 报错。

### 8.2 拓扑状态与四大语义联动（`src/stores/topology.ts`）
按 `neId` 隔离存储 `dataByNeId[neId]` 和 `uiByNeId[neId]`（`activeLayer`、`leftTab`、`selected`、`collapsedPbIds`）。核心方法 `getHighlights(neId)` 根据当前选中实体实时计算：

1. **物理光路溯源**：从选中小区/射频单元沿 `fibers` 反向 BFS 至所属物理 BBU 单板，高亮路径上所有节点与光纤边，非相关节点自动降透明。
2. **超级小区主/辅角色光环**：基于 `UiCell.super_role`（源自 `CPList` 的 `小区部分标识 = 0` → `PRIMARY`，`> 0` → `SECONDARY`），给射频卡片渲染主/辅标识，`PRIMARY` 在共享射频时优先展示。
3. **多射频 / pRRU 合并包络（`combineHulls`）**：当小区 `rf_ids.length > 1` 时，自动计算包围盒生成虚线包络层（标题为“pRRU射频合并”或“射频合并”）。
4. **跨板槽位引用连线（`computeLinks`）**：当 `is_cross_board = true` 时，从锚点射频单元向逻辑基带板绘制蓝色虚线弧（`ComputeLinkEdge.vue`），标注为提示性的“跨板槽位”。
5. **PB 自动展开与无重置折叠**：点击 PB 卡片折叠/展开下游 pRRU 时仅更新 `collapsedPbIds` 重新计算节点显隐，**不触发 `fitView()`**，保持用户当前视口位置；当用户在左侧树中选中被折叠在 PB 下的小区/超级小区时，`autoExpandPbsForRfIds` 会自动展开对应祖先 PB。

### 8.3 拓扑画布与插槽化卡片（`src/components/topology/`）
- **Dagre 自动布局**（`TopologyCanvas.vue`）：
  - 强制从左到右（`rankdir: 'LR'`），`ranksep: 160` 给光口徽章与连线留出充足间距。
  - 层级层次：`CombineHullNode`（底层背景） < `PoolGroupNode`（基带池容器） < `FiberEdge`（`zIndex: 2`，高亮 `6`） < `BoardNode` / `RfUnitNode`（`zIndex: 10`，确保节点光口文本框不被光纤连线遮挡） < `ComputeLinkEdge`。
  - 根据板卡 `rat_capacities` 条数与射频 `carriers_summary` 条数动态估算卡片高度（`estimateBoardHeight` / `estimateRfHeight`），防止多制式卡片溢出重叠。
- **插槽化基座（`BaseNodeCard.vue`）**：
  - 统一承载标题栏（设备类型徽章 + 告警状态）、左右动态光口 `Handle`（垂直分布在 `22% ~ 62%` 区间，避免与顶部标题栏或底部状态栏重叠），并开放默认插槽与 footer 插槽给 `BoardNode.vue`（按制式容量条）与 `RfUnitNode.vue`（已开通载波列表与 PB 折叠按钮）。

### 8.4 列表、报表与表头筛选（`NeListView.vue` / `ResultTablePanel.vue` / `ColumnFilterPopover.vue`）
- 列表页与报表页共用 `ColumnFilterPopover.vue`，通过 `anchorRect` 浮层定位实现排序 + 关键字/枚举值多选筛选，并将筛选状态回传给 Worker 内存引擎执行。
- `ResultTablePanel.vue` 对 `已开通` 列支持按分隔符拆分为多个独立带边框的文本框展示（按制式/带宽分隔），并支持点击问题行或 `网元id` 直接调用 `workspace.openNeTab()` 跳转至对应网元拓扑详情。

### 8.5 隐藏开发者模式（`DeveloperView.vue`）
- **隐蔽触发方式**（不占普通用户界面按钮）：
  1. 快捷键：`Ctrl + Shift + Alt + D`（在 `src/App.vue` 全局监听）。
  2. 隐蔽手势：2 秒内连续点击左上角应用图标 5 次（在 `src/components/layout/WorkspaceTabBar.vue` 实现）。
- **现有能力**：展示 Worker PID、Session ID、模板名称、构建耗时、网元数、已入库源表行数（含空壳表标记）以及已物化的 `@check`/`@view` 数据集明细。
- **预留扩展插槽**：已预留“SQL 调试控制台”、“模板语法与契约校验”、“布局与渲染调试参数”三个模块区域，可直接在此处挂载新的开发者工具。

---

## 9. 常见二次开发指南

### 9.1 新增一个 IPC / Worker 接口（标准 5 步）
当需要从前端向内存 DuckDB 发起新的只读查询或分析动作（例如开发者模式中的 SQL 调试查询）时：

1. **定义类型**（`shared/types.ts`）：新增请求/响应 TypeScript 接口。
2. **注册通道与方法**（`shared/ipc.ts`）：
   - 在 `IPC_CHANNELS` 中新增通道常量（命名规范 `bsi:<kebab-case>`）；
   - 在 `WorkerMethod` 中新增方法名；
   - 在 `BsiRendererApi` 中声明前端方法签名。
3. **暴露 Preload**（`electron/preload/index.ts`）：在 `api` 对象中绑定 `ipcRenderer.invoke(IPC_CHANNELS.XXX, ...)`。
4. **转发主进程**（`electron/main/ipcHandlers.ts`）：通过 `ipcMain.handle` 转发到 `workerManager.call(...)`。
5. **实现 Worker 逻辑**（`electron/worker/duckdbEngine.ts` & `electron/worker/index.ts`）：在 `InMemoryDuckDBEngine` 中实现方法并在 `handleRequest` 的 `switch` 中分发。

### 9.2 扩展新硬件/新网元类型（如 SDR 适配）
由于前端仅消费 6 张固定 UI 契约视图，新增网元类型（如 SDR 或新型 BBU/RRU 导出表结构）**优先通过独立或兼容的 SQL 模板完成**：
- 在 SQL 模板中声明新源表的 `@source` 指令；
- 将其物理连接、设备型号、功能模式与小区关系标准化并投影到 `v_ui_ne_list` / `v_ui_pools` / `v_ui_boards` / `v_ui_rf_units` / `v_ui_fibers` / `v_ui_cells`；
- 只有当界面需要新增全新的视觉元素或交互维度时，才在对应节点的 `ext` JSON 中约定字段，并在 `BoardNode.vue` / `RfUnitNode.vue` / `InspectorDrawer.vue` 中做向后兼容的渲染扩展。

### 9.3 新增自定义核查规则或报表页签
- 无需修改任何前端或 Electron 代码：只需在 `.sql` 模板中追加 `-- @check id=... title="..." level=...` 或 `-- @view id=... title="..."` + `SELECT` 语句。
- 若希望该报表支持点击跳转到对应网元拓扑详情，只需在 `SELECT` 中包含隐藏列 `_ne_id`（对应 `v_ui_ne_list.ne_id`），或使用标准的 `网元id` / `网元ID` 列名。

---

## 10. 工程规范与已知踩坑清单

开发中务必注意以下已验证过的关键问题，避免重复踩坑：

1. **Electron IPC 严禁传递 Vue 3 `reactive()` / `ref()` 代理对象**
   - **现象**：调用 `window.bsiApi.*` 时抛出 `An object could not be cloned`。
   - **原因**：`contextBridge` 底层使用 Structured Clone 算法，无法克隆 Vue 3 的 `Proxy` 对象或嵌套响应式数组。
   - **规范**：传参前务必通过 `Array.from(...)`、展开运算符或结构化映射剥离为纯 JS 原始对象（参考 `src/stores/workspace.ts` 中的 `plainMappings` 以及 `NeListView.vue` / `ResultTablePanel.vue` 中的 `filters` 序列化）。

2. **DuckDB 2.0 SQL 语法差异**
   - **Lambda 语法**：必须使用 `lambda x: ...`，**禁止**使用已弃用/报错的 `x -> ...`。
   - **有序 JSON 数组聚合**：必须使用 `to_json(list(expr ORDER BY ...))`，不要使用 `json_group_array(expr ORDER BY ...)`（DuckDB 2.0 宏展开会报错）。

3. **ESBuild 外置原生与大体积依赖（`scripts/build-electron.mjs`）**
   - `@duckdb/node-api`、`@duckdb/node-bindings`、`exceljs`、`xlsx`、`papaparse`、`iconv-lite`、`electron` 必须保持在 `externalPackages` 中，由运行时从 `node_modules` 加载。
   - `electron-builder.yml` 中必须保留 `asarUnpack` 对 `node_modules/@duckdb/**`、`**/*.node`、`**/*.dll` 的解包规则，否则打包后 Worker 无法加载 59MB 的 `duckdb.dll` 与 `duckdb.node`。

4. **Windows PowerShell 5.1 打包注意事项**
   - **Node 26 + `extract-zip` 偶发卡顿**：在 Node 26 环境下 `electron-builder` 解压 Electron 压缩包可能出现长时间挂起。打包时可复用已解压的本地 Electron 目录以大幅提速并规避卡顿：
     ```powershell
     $env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
     npx electron-builder --config electron-builder.yml --win --x64 --publish never "-c.electronDist=node_modules/electron/dist"
     ```
     > 注意 PowerShell 中必须用双引号包裹 `"-c.electronDist=..."`，避免 `.` 被拆参。
   - **Windows Defender 锁定 NSIS 输出文件**：若 `makensis.exe` 偶发报错 `Can't open output file`，通常是杀软瞬时扫描锁定了新建的 `Setup.exe`。无需重编整个 `win-unpacked`，只需清理残留的 `Setup.exe` / `.__uninstaller.exe` / `.nsis.7z` 后直接复用预打包目录重新生成安装包即可：
     ```powershell
     npx electron-builder --win nsis portable --x64 --prepackaged release/win-unpacked --publish never
     ```

---

## 11. 测试、构建与发布流程

### 11.1 提交前必做验证
每次功能开发完成、准备提交或打包前，依次执行：

```bash
# 1. 全量 TypeScript 类型检查（0 error）
npm run typecheck

# 2. ITBBU 全链路引擎与契约视图自动化测试
npm run test:itbbu

# 3. 完整生产构建（验证 esbuild + Vite 无报错）
npm run build
```

如需重新生成 `examples/itbbu_inspection/` 下的标准化测试 Excel 数据，可运行：
```bash
node scripts/generate-itbbu-examples.mjs
```

### 11.2 打包产物清单（`release/`）
配置位于 [electron-builder.yml](../electron-builder.yml)，构建版本号取自 `package.json` 的 `version` 字段，产物包括：
- `BaseStation-Inspector-<version>-Setup.exe`：Windows NSIS 安装版（支持自定义安装路径、创建桌面与开始菜单快捷方式）。
- `BaseStation-Inspector-<version>-Portable.exe`：Windows 单文件免安装便携版。
- `BaseStation-Inspector-<version>-win-x64-Green.zip`：Windows 解压即用绿色版压缩包。
- `release/win-unpacked/resources/examples/`：随应用附带的参考模板目录（由 `extraResources` 复制）。

### 11.3 Git 分支与版本管理建议
- `main`：稳定发布分支，仅接收经过完整验证的版本合并。
- `dev-<x.y.z>`：按迭代版本切分开发分支（如 `dev-1.0.1`、`dev-1.0.2`），在开发分支上完成功能实现、测试、文档同步与版本打包确认后，再合并回 `main` 并打 Tag。
- 忽略规则（`.gitignore`）：`node_modules/`、`dist/`、`release/`、本地临时导出 `.xlsx` 与日志均已忽略，严禁将打包产物或敏感现网业务数据提交到代码仓库。
