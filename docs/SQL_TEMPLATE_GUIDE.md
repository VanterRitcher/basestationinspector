# BaseStation-Inspector SQL 模板编写与演进指南

> 本文档面向需要**人工编写、修改或扩展 `.sql` 核查模板**的开发人员，基于当前 `v1.0.2` 内置模板 [template_itbbu_inspection.sql](../examples/itbbu_inspection/template_itbbu_inspection.sql) 与内存型 **DuckDB 2.0** 引擎规范编写。

---

## 1. 引擎执行原理与注释指令协议

应用在后台隔离进程（`utilityProcess`）中以纯内存模式（`:memory:`）运行 DuckDB，按以下流水线执行 `.sql` 模板：

1. **解析注释指令**：扫描 `-- @template`、`-- @source`、`-- @check`、`-- @view`、`-- @export`。
2. **智能工作表匹配与入库**：遍历用户导入的所有 Excel 工作表 / CSV 文件，按指令匹配到原始表，并自动为每张原始表追加两列溯源字段：
   - `_source_file` (`VARCHAR`)：来源文件名（Excel 为 `文件名 [工作表名]`，CSV 为 `文件名`）
   - `_row_num` (`INTEGER`)：原始文件中的 1-based 行号（保留真实表头跳过偏移）
3. **缺省容错建表**：若 `optional=true` 且本次未导入对应表，引擎自动按 `fallback_cols` 创建 **0 行空壳表**；若某张导入表缺少 `fallback_cols` 中的部分可选列，引擎也会自动补齐空字符串列，确保下游 SQL 永不报列不存在错误。
4. **顺序执行 SQL 语句**：
   - 普通 DDL / DML（`CREATE MACRO`、`CREATE TABLE`、`CREATE INDEX` 等）按书写顺序执行；
   - 带 `-- @check` 的 `SELECT` 语句会被自动物化为内部表 `__chk_<id>`，在工作台渲染为核查页签；
   - 带 `-- @view` 的 `SELECT` 语句会被自动物化为内部表 `__view_<id>`，在工作台渲染为报表页签；
   - 脚本末尾必须物化出 **6 张固定名称的前端展示契约表（`v_ui_*`）**，供「网元列表」与「网元拓扑详情」消费。

### 1.1 指令语法速查

```sql
-- 1) 声明模板显示名称（可选，默认使用文件名）
-- @template name="itbbu信息核查"

-- 2) 声明输入源表（推荐优先使用 sheet="工作表名" 索引，不限制 Excel 文件名）
-- @source table=raw_managed_element sheet="ManagedElement" must_cols="子网,网元ID,网元名称" optional=false fallback_cols="子网,网元ID,网元名称,网元类型"

-- 支持的 @source 属性：
--   table          [必需] 入库后的 DuckDB 原始表名
--   sheet          [推荐] 精确匹配 Excel 工作表名（大小写不敏感；对 CSV 匹配去扩展名的文件名）
--                         若多个导入文件包含同名工作表，引擎会自动合并入同一张原始表！
--   sheet_regex    [可选] 正则匹配工作表名
--   file_regex     [可选] 兼容按文件名正则匹配（未配置 sheet 时生效）
--   must_cols      [可选] 逗号分隔的必需列名，用于智能识别前 10 行中的真实表头行
--   optional       [可选] true/false（默认 false）。为 true 时未匹配会自动建 0 行空壳表
--   fallback_cols  [强烈建议] 逗号分隔的兜底列清单：既用于空壳表建表，也用于补齐导入文件中缺失的可选列

-- 3) 声明核查规则输出（自动生成带级别徽标的核查页签，并支持 Excel 标红导出）
-- @check id=chk_orphan_rf title="射频单元无 RiCable 上联光纤" level=ERROR
-- @export sheet="异常-孤立射频单元"
SELECT ...;
--   level 取值：ERROR（红底标红）/ WARN（黄底预警）/ INFO（蓝色提示，不标红）

-- 4) 声明统计报表输出（自动生成报表页签，表头自带排序与列筛选，支持 Excel 导出）
-- @view id=view_capacity_check title="容量核查"
-- @export sheet="容量核查"
SELECT ...;
```

---

## 2. 当前 `itbbu信息核查` 模板分层剖析

[template_itbbu_inspection.sql](../examples/itbbu_inspection/template_itbbu_inspection.sql) 共分为 5 个清晰阶段，人工修改或新增规则时建议严格沿用相同分层：

### 阶段 1：`@source` 源表声明（共 11 张工作表）

| 原始表名 | 索引工作表 `sheet` | 是否必需 | 用途与关键字段 |
| --- | --- | --- | --- |
| `raw_managed_element` | `ManagedElement` | 必需 | 网元信息：`子网` + `网元ID` 唯一确定网元，`网元名称`、`网元类型` |
| `raw_replaceable_unit` | `ReplaceableUnit` | 必需 | 全网硬件：`LDN`、`对象标识`、`设备名称`、`用户定义信息`、`槽位编号`、`硬件功能`、`设备功能模式` |
| `raw_ri_cable` | `RiCable` | 必需 | 物理光纤连接：`上级无线接口`、`下级无线接口`（格式 `Equipment=1,ReplaceableUnit=...,RiPort=...`） |
| `raw_bp_pool_function` | `BpPoolFunction` | 必需 | 基带资源/基带池：`对象标识`、`目的设备`（单板或 `;` 分隔的多板 `Equipment=1,ReplaceableUnit=...`） |
| `raw_sector_function` | `SectorFunction` | 可选 | 扇区信息：`LDN`、`对象标识` |
| `raw_nr_cell` | `nrCell` | 可选 | NR 载波表：`NRPhysicalCellDUId`、`NRCarrierId`、`rru_key`、`bp_key`、`bw`、`cellPlmn` 等 |
| `raw_fdd_lte_cp` | `fdd_lte_cp` | 可选 | FDD-LTE 小区表：使用 `cid` 作为小区 ID，`NRPhysicalCellDUId`/`NRCarrierId` 为空；支持 `cpId`（从 `0` 开始，`0`=超级小区主小区，`>0`=辅小区），同网元下相同 `cid` 存在多条记录（或 `cpId > 0`）即判定为 FDD-LTE 超级小区 |
| `raw_nb_cp` | `nb_cp` | 可选 | NB-IoT 小区表：使用 `cid` 作为小区 ID，支持 `0.18` 等小数带宽 |
| `raw_cp_list` | `CPList` | 可选 | NR 超级小区主辅载波关系：`LDN` 含 `NRPhysicalCellDU=`、`载波描述对象标识` 含 `NRCarrier=`、`小区部分标识`（`0`=主，`>0`=辅） |
| `raw_capacity` | `capacity` | 可选 | `设备功能模式 -> 支持能力`，格式 `制式_支持载波数_单载波带宽`（多制式用 `;` 分隔，如 `NR_10_100;FDL_4_20;NB_3_0.18`） |
| `raw_equip_type` | `equip_type` | 可选 | `硬件功能 -> 设备类型` 映射（如 `BBU`、`主控板`、`AAU`、`RRU`、`PB`、`PRRU` 或任意自定义类型） |

### 阶段 2：公共工具宏与标准清洗层（`stg_*`）

模板顶部定义了 3 个高频复用的 DuckDB 标量宏（人工写新模板时建议直接复用）：
- **`norm_id(v)`**：去首尾空格并剔除 Excel 数值导出可能附带的 `.0` 后缀（如 `'123456.0'` → `'123456'`）。
- **`fmt_bw(v)`**：格式化带宽字符串，整数省略小数位（`100` → `'100M'`），小数精确保留（`0.18` → `'0.18M'`），避免 `CAST(... AS INTEGER)` 截断 NB 带宽。
- **`norm_tech_group(v, fallback)`**：把各厂商/表内不同写法归一为标准制式组，用于与 `capacity` 匹配：
  - `TNR` / `NR` / `5G` → `'NR'`
  - `FDL` / `FDD` / `FDD-LTE` / `LTE` / `4G` → `'FDL'`
  - `NB` / `NB-IoT` → `'NB'`

核心中间表链路：
1. **`stg_ne`**：构造全局唯一键 `ne_id = norm_id("子网") || '-' || norm_id("网元ID")`，解决不同子网下存在相同 `网元ID` 的冲突。
2. **`stg_capacity_rat`**：用 `UNNEST(string_split(cap_spec_raw, ';'))` 拆解多制式组合能力，再按 `_` 提取 `tech_group`、`max_carriers`、`max_per_bw_m` 与 `max_total_bw_m`。
3. **`stg_cp_list`**：从 `CPList.LDN` 提取 `NRPhysicalCellDU=`，从 `载波描述对象标识` 提取 `NRCarrier=`，按 `小区部分标识 = 0` 认定主载波、`> 0` 认定辅载波。
4. **`stg_units`**：关联 `equip_type` 与 `capacity` 判定 `is_board`（基带板）、`is_non_rf_shelf_card`（主控/电源/风扇，不干扰射频拓扑）与 `rf_unit_type`。
5. **`stg_rf_phy_path` & `stg_rf_root_board`**：使用 **`WITH RECURSIVE`** 从基带板出发沿 `stg_ri_cable` 递归向下遍历（带 `path_guard` 防环），自动算出每条光纤的级联跳数 `hop_no` 与每个射频终端最终归属的物理光口板 `phy_board_id`。
6. **`stg_all_carriers` & `stg_carrier_rf_bridge`**：
   - 使用**显式列投影** `UNION ALL` 合并三张载波表（避免列序差异）；
   - `fdd_lte_cp` / `nb_cp` 优先取 `cid`，`nrCell` 优先取 `NRPhysicalCellDUId` 并左关联 `stg_cp_list` 确定 NR 超级小区主辅角色；`fdd_lte_cp` 直接按同网元相同 `cid` 归组超级小区，并以 `cpId = 0` 为主小区（`PRIMARY`）、`cpId > 0` 为辅小区（`SECONDARY`）；
   - `UNNEST(string_split(rru_key, ';'))` 拆分多 RRU/pRRU 形成载波与射频的 M:N 桥接表。

### 阶段 3：静态容量核算层（仅核查 BBU 基带资源，射频不核查容量）

- **`stg_bp_pool_rat_cap` / `stg_bp_pool_cap`**：按 `(ne_id, bp_key, tech_group)` 对比基带资源聚合能力与已配载波数/带宽；任何制式超出载波数上限、总带宽上限、单载波上限或配置了不支持的制式，均置 `is_over = TRUE`。
- **`stg_board_rat_cap` / `stg_board_cap`**：为每块 BBU 单板生成分制式对比数组 `rat_capacities_json`；归属多板基带池的单板以**基带池聚合能力**判断是否超配，避免池化承载时误报单板超配。
- **`stg_rf_carriers_summary`**：射频单元仅按 `(tech, bw_m)` 聚合开通的载波数量生成 `carriers_summary_json`，不做超配核查。

### 阶段 4：核查规则（`@check`）与报表视图（`@view`）

- 5 项 `@check`：
  - `chk_orphan_rf` (`ERROR`)：无 `RiCable` 上联的孤立射频
  - `chk_over_capacity` (`ERROR`)：BBU 基带资源分制式超 `capacity` 上限
  - `chk_cross_board_ref` (`INFO`)：跨板基带槽位引用提示（正常配置，不标黄/标红）
  - `chk_missing_ref` (`ERROR`)：载波引用的 `bp_key` 或 `rru_key` 不存在
  - `chk_missing_capacity` (`WARN`)：BBU 单板功能模式未在 `capacity` 表配置
- 4 个 `@view`：
  - `view_capacity_check`（**`容量核查`**）：输出 `_ne_id`（隐藏跳转列）+ 7 个业务列（`网元id`、`基带板型号`、`支持能力`、`个数`、`总容量`、`已开通`、`剩余容量`）；独立单板按 `(网元, 型号, 功能模式)` 合并，多板基带池按连通算力池整体合并为一行累加总容量并去重扣减已开通载波，避免异构多板池拆行后每板被重复扣减整池载波
  - `stat_itbbu_ne_summary`、`stat_itbbu_bp_pool`、`stat_itbbu_carrier_detail`

> **报表交互约定（写新 `@check` / `@view` 时可直接利用）**：
> 1. **隐藏精准跳转列 `_ne_id`**：如果报表中想展示简短的 `网元id`（不含子网），同时保证点击能精准跳到 `子网-网元ID` 对应的网元，可在 `SELECT` 中加入 `ne_id AS _ne_id`。前端表格与 Excel 导出会自动隐藏 `_ne_id`，点击 `网元id` 或整行时优先按 `_ne_id` 跳转。
> 2. **多制式文本框分隔渲染**：列名为 `已开通`、`支持能力`、`总容量`、`剩余容量` 时，前端会自动按英文分号 `;` 拆分并渲染为独立边框文本框（含 `超配` 标红、`NR`/`FDL`/`NB` 分色）。

---

## 3. 前端 6 张固定契约表规范（`v_ui_*`）

前端界面**不依赖任何具体厂商表名**，只消费以下 6 张固定名称的表/视图。人工编写新模板（例如适配 SDR 或其他厂商网管）时，只要在脚本末尾物化出这 6 张表，所有界面即可直接驱动：

### 3.1 `v_ui_ne_list`（网元列表）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `ne_id` | `VARCHAR` | 网元全局唯一键（界面不直接显示该列，仅内部索引与页签跳转用） |
| `ext_json` | `JSON` | 动态键值对，前端按 JSON 键顺序自动生成所有可排序、可筛选的列表列 |

### 3.2 `v_ui_pools`（基带池 / 基带资源）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `ne_id`, `pool_id`, `pool_name` | `VARCHAR` | 网元键、资源 ID、展示名称 |
| `total_capacity`, `configured_capacity` | `VARCHAR` | 总能力文本、已配文本 |
| `configured_ratio` | `DOUBLE` | 占用比例（`> 1` 时触发红色超配标记） |
| `alerts_json` | `JSON` | `[{ "check_id", "level": "ERROR|WARN|INFO", "title", "detail" }]` |
| `trace_json` | `JSON` | `[{ "file": "来源文件名", "row": 12 }]` |
| `ext_json` | `JSON` | 抽屉静态参数；支持内部增强键 `member_board_ids`（数组）、`rat_capacities`（分制式数组） |

### 3.3 `v_ui_boards`（BBU 基带板）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `ne_id`, `board_id`, `pool_id` | `VARCHAR` | `pool_id` 非空且对应 `v_ui_pools` 时，画布用虚线基带池框包裹同池单板；单板资源置 `NULL` |
| `slot_label`, `board_model` | `VARCHAR` | 槽位标签（如 `槽位 8`）、单板型号（如 `VBPc5`） |
| `capacity_label`, `configured_capacity`, `configured_ratio` | `VARCHAR`/`DOUBLE` | 兼容单条进度条与超配判定 |
| `ports_json` | `JSON` | `[{ "port_id": "VBP_1_8:OF1", "port_no": "OF1", "direction": "OUT", "config_status": "CONNECTED|FREE|ERROR", "config_rate": "" }]` |
| `alerts_json`, `trace_json`, `ext_json` | `JSON` | `ext_json` 中放入 **`rat_capacities`** 数组后，BBU 卡片自动切换为**按制式逐行对比显示** |

`rat_capacities` 单项结构：
```json
{
  "tech": "FDL",
  "label": "FDL",
  "cfg_carriers": 3,
  "cfg_bw_m": 60,
  "cfg_bw_label": "60M",
  "max_carriers": 2,
  "max_per_bw_m": 20,
  "max_total_bw_m": 40,
  "cap_spec_label": "2×20M",
  "is_over": true,
  "ratio": 1.5,
  "is_pooled": false
}
```

### 3.4 `v_ui_rf_units`（射频级联设备：AAU / RRU / PB / PRRU 或自定义类型）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `ne_id`, `rf_id`, `unit_type`, `label` | `VARCHAR` | `unit_type` 显示在卡片左上角（值为 `PB` 且有下挂子节点时自动启用折叠按钮） |
| `capability_label`, `configured_capacity`, `configured_ratio` | `VARCHAR`/`DOUBLE` | 射频不做容量核查时置 `configured_ratio = 0.0` |
| `ports_json`, `alerts_json`, `trace_json`, `ext_json` | `JSON` | `ext_json` 放入 **`skip_capacity_check: true`** 与 **`carriers_summary`** 后，卡片展示开通载波制式/带宽/数量 |

`carriers_summary` 单项结构：
```json
{ "tech": "FDL", "bw_m": 20, "bw_label": "20M", "count": 3 }
```

### 3.5 `v_ui_fibers`（物理光路边）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `ne_id`, `edge_id` | `VARCHAR` | 网元键与光纤唯一 ID |
| `source_node`, `source_port`, `target_node`, `target_port` | `VARCHAR` | 源/宿节点 ID 及端口 ID（需与 `ports_json[].port_id` 完全一致才能精准连到对应光口点） |
| `hop_no`, `protocol`, `config_rate` | `INT`/`VARCHAR` | 级联跳数、协议名、速率或端口对说明 |
| `alerts_json`, `trace_json`, `ext_json` | `JSON` | 告警、原表溯源与抽屉扩展参数 |

### 3.6 `v_ui_cells`（逻辑小区与载波）
| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `ne_id`, `cell_id`, `cell_name` | `VARCHAR` | 网元键、唯一载波/小区 ID、展示名称 |
| `super_cell_id`, `super_cell_name`, `super_role` | `VARCHAR` | 超级小区组 ID/名称，角色取 `'PRIMARY'` / `'SECONDARY'` / `'NONE'` |
| `rf_ids` | `JSON` | 射频 `rf_id` 字符串数组（长度 `> 1` 时画布自动绘制「pRRU射频合并 / 射频合并」包络框） |
| `ref_board_id`, `ref_pool_id`, `phy_board_id`, `is_cross_board` | `VARCHAR`/`BOOLEAN` | 逻辑引用基带板/池、物理光口板、是否跨板槽位（`true` 时显示淡蓝「跨板槽位」提示与蓝色虚线弧） |
| `configured_bandwidth` | `VARCHAR` | 如 `'100M'`、`'0.18M'` |
| `alerts_json`, `trace_json`, `ext_json` | `JSON` | 常用展示键：`制式`（驱动左栏制式筛选）、`频段`、`频点`、`PLMN`、`基带资源(bp_key)`、`引用槽位(bp_slot)`；内部键：`ref_board_ids`（多板池高亮）、`cp_part_id`（超级小区排序与 `[主·0]` 角标） |

---

## 4. 人工编写与 DuckDB 2.0 避坑清单

1. **必须使用 DuckDB 2.0 Lambda 语法**：写 `lambda x: TRIM(x)`，**禁止**写旧版 `x -> TRIM(x)`（DuckDB 2.0 会直接报 Binder Error）。
2. **有序 JSON 数组聚合写法**：**禁止**写 `json_group_array(expr ORDER BY ...)`（DuckDB 中它是宏函数，不支持 `ORDER BY`），必须改用：
   ```sql
   to_json(list(json_object('k', v) ORDER BY sort_col))
   ```
3. **跨表 `UNION ALL` 务必显式列投影**：不要用 `SELECT * FROM a UNION ALL SELECT * FROM b`，因为不同 Excel 工作表的列顺序或附加列可能不一致。
4. **善用 `QUALIFY ROW_NUMBER() ... = 1` 去重**：在原始表清洗阶段（`stg_*`）先按主键去重，避免脏数据导致下游 `JOIN` 行数膨胀或带宽被重复累加。
5. **1:N / M:N 关联先建桥接表再聚合**：多板池（`stg_bp_board_map`）、多射频（`stg_carrier_rf_bridge`）在汇总带宽前必须先对 `(分组键, cell_uid)` 去重（`SELECT DISTINCT`），防止同一载波跨多板/多射频被重复统计。
6. **保留 `_source_file` 和 `_row_num`**：所有原始表入库时都会自动注入这两列，中间表清洗时尽量一路透传，最终写入 `trace_json` 即可在右栏抽屉实现精准的原表行号溯源。
7. **本地快速验证命令**：修改完 `.sql` 后无需打包，在项目根目录可直接运行：
   ```powershell
   npm run test:itbbu   # 验证 SQL 语法、全部契约视图与报表导出（耗时 < 1 秒）
   npm run dev          # 启动开发窗口实测界面交互
   ```
