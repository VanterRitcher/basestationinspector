# BaseStation-Inspector 数据表与字段标准说明规范（v2.0.0）

> 本文档定义 **v2.0.0 新架构**下 ITBBU 原生 MO 表、SDR 原生 MO 表以及设备类型/能力映射字典表的**固定格式规范与全量索引契约**。
> 后续新增任意新表（MO 节点表 / 整合宽表 / 字典表）或新增字段时，请直接复制第 0 节的**标准追加模板**补充到对应章节即可，供开发与自动化生成 `mo_schema.yaml` / 适配器直接对齐。

---

## 0. 标准新增模板（后续新增表 / 字段请直接复制此格式）

```markdown
### `<Sheet表名>`
- **制式平台**：`ITBBU` | `SDR` | `DICT` | `EXT`
- **表类型**：`MO_NODE`（原生网管节点）| `META_INDEX`（目录索引）| `DICT`（静态映射字典）| `EXT_TABLE`（专题整合宽表）
- **MOC 路径**：`/ManagedElement/...`（非 MO 表填 `—`）
- **逻辑唯一键**：`(子网, 网元ID, LDN)` 或具体业务主键
- **说明**：一句话描述本表每行代表的物理/逻辑实体及用途

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `字段A` | 是 | `VARCHAR` | `目标表.目标字段`（无填 `—`） | 示例值与业务语义 |

> **关联与特殊规则**：说明多值 `;` 拆分、前缀 `parent_ldn` 关联、去重规则或枚举映射（无则省略）。
```

---

## 1. 全局公共规范与通用枚举

### 1.1 全局主键与同名表路由规则
1. **网元全局唯一键**：`ne_id = norm_id(子网) || '-' || norm_id(网元ID)`（剔除 Excel 数值导出可能附带的 `.0` 后缀）。
2. **MO 实例唯一键**：同一 `ne_id` 下，所有 `MO_NODE` 表的 `LDN` 全局唯一；同网元同 MO 同父路径下 `对象标识` 唯一。
3. **同名表按 `MOC 路径` 精确路由**：ITBBU 与 SDR 存在同名工作表（如 `index`、`ManagedElement`、`ECellEquipmentFunctionNB`）。导入时引擎优先读取每个文件内的 `index` 表，以 **`(制式平台, MOC路径)`** 作为唯一入库身份，严禁仅按 Sheet 名跨制式混并。
4. **原生 MO 通用公共字段**（下文中各 MO 表若无特殊差异，默认包含以下头部定位列）：
   - `子网`（网元子网 ID）、`网元ID`（网元 ID）、`网元名称`（部分表可选）、`网元类型`（部分表可选，如 `ITBBU` / `SDR`）。

### 1.2 全局通用编码映射表
| 编码类型 | 原始值 | 映射含义 | 适用表 |
| :--- | :--- | :--- | :--- |
| **FDD-LTE 系统带宽** | `2` / `3` / `4` / `5` | `5M` / `10M` / `15M` / `20M` | `CUEUtranCellFDDLTE`、`EUtranCellFDD` |
| **NB-IoT 默认带宽** | 未配置（固定） | `0.18M` | `DUEUtranCellNBIoT`、`EUtranCellNBIoT` |
| **射频单元应用模式** | `0` / `1` / `3` | `0=普通模式`、`1=并柜模式`、`3=射频合并`（取值范围 0~4，当前仅用 0/1/3） | `NRSectorCarrier`、`ECellEquipFuncFDDLTE`、`ECellEquipmentFunctionNB`、`ECellEquipmentFunction` |
| **能力规格表达式** | `制式_载波数_单载波带宽` | 多制式用 `;` 分隔，如 `NR_6_20;FDL_6_20;NB_6_0.18`（单位 M） | `itbbu_capacity`、`sdr_capacity` |

---

## 2. 静态映射字典表（共 4 张，原 `equip_type` / `capacity` 废止）

### `itbbu_equip_type`
- **制式平台**：`ITBBU`
- **表类型**：`DICT`
- **MOC 路径**：`—`
- **逻辑唯一键**：`(设备名称)`
- **说明**：ITBBU 设备型号到设备类型及提供光口数的静态映射表。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `设备名称` | 是 | `VARCHAR` | 被 `ReplaceableUnit.设备名称` 引用 | 设备型号，如 `VBPd04` |
| `设备类型` | 是 | `VARCHAR` | — | 设备角色类型，如 `基带板`、`主控板`、`AAU`、`RRU`、`PB`、`PRRU` |
| `光口数` | 否 | `INTEGER` | — | 该设备物理提供的光口总数（用于空闲光口展示与光口占用核查） |

---

### `sdr_equip_type`
- **制式平台**：`SDR`
- **表类型**：`DICT`
- **MOC 路径**：`—`
- **逻辑唯一键**：`(单板产品信息_产品名称)`
- **说明**：SDR 硬件产品名称到设备类型及提供光口数的静态映射表。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `单板产品信息_产品名称` | 是 | `VARCHAR` | 被 `SdrDeviceGroup` 归一化后的产品名称引用 | SDR 硬件型号，如 `BPN0`、`BPL1`、`BPL1A`（人工统计表直接写明 `BPL1` 与 `BPL1A`） |
| `设备类型` | 是 | `VARCHAR` | — | 设备角色类型，如 `基带板`、`主控板`、`RRU`、`PB`、`PRRU`、`CFS`、`FS` |
| `光口数` | 否 | `INTEGER` | — | 该设备物理提供的光口总数 |

---

### `itbbu_capacity`
- **制式平台**：`ITBBU`
- **表类型**：`DICT`
- **MOC 路径**：`—`
- **逻辑唯一键**：`(设备名称, 设备功能模式)`
- **说明**：ITBBU 设备型号 + 设备功能模式到多制式载波支持能力的映射表（同型号不同功能模式支持能力不同）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `设备名称` | 是 | `VARCHAR` | 与 `ReplaceableUnit.设备名称` 联合匹配 | 设备型号，如 `VBPd04`（兼容旧 2 列表时为空则作通配兜底） |
| `设备功能模式` | 是 | `VARCHAR` | 与 `ReplaceableUnit.设备功能模式` 联合匹配 | 功能模式编码 |
| `支持能力` | 是 | `VARCHAR` | — | `载波制式_载波数_载波带宽`，`;` 分隔，如 `NR_3_20;FDL_3_20;NB_6_0.18` |

---

### `sdr_capacity`
- **制式平台**：`SDR`
- **表类型**：`DICT`
- **MOC 路径**：`—`
- **逻辑唯一键**：`(单板产品信息_产品名称, 单板功能模式)`
- **说明**：SDR 单板型号 + 单板功能模式到多制式载波支持能力的映射表（`BPL1` / `BPL1A` 直接分别写明）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `单板产品信息_产品名称` | 是 | `VARCHAR` | 与 `SdrDeviceGroup` 归一化后的型号联合匹配 | SDR 单板型号，如 `BPN0`、`BPL1`、`BPL1A`（兼容旧 2 列表时为空则作通配兜底） |
| `单板功能模式` | 是 | `VARCHAR` | 与 `SdrDeviceGroup.单板功能模式` 联合匹配 | SDR 单板功能模式编码 |
| `支持能力` | 是 | `VARCHAR` | — | `载波制式_载波数_载波带宽`，`;` 分隔，如 `FDL_3_20;NB_3_0.18` |
| `是否支持800M` | 否 | `VARCHAR` | SDR 退旧核查约束 | `是` = 支持 800M 小区（Band 5），`否` = 不支持 800M 小区（缺省/空值按 `是` 兼容） |

---

## 3. ITBBU 原生 MO 数据表（共 22 张：`index` + 21 张 MO 表）

### 3.1 元信息与网元根表

#### `index`（ITBBU）
- **制式平台**：`ITBBU`
- **表类型**：`META_INDEX`
- **MOC 路径**：`—`
- **逻辑唯一键**：`(索引)`
- **说明**：描述当前文件内所有工作表名与官方 MOC 路径的对应关系，每行一张表。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `索引` | 是 | `VARCHAR` | 对应当前工作簿内 Sheet 名 | 如 `RiCable` |
| `MOC路径` | 是 | `VARCHAR` | — | 官方 MOC 树路径，如 `/ManagedElement/Equipment/RiCable` |

---

#### `ManagedElement`（ITBBU）
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement`
- **逻辑唯一键**：`(子网, 网元ID)`
- **说明**：ITBBU 网元列表，每行对应一个网元。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` | 是 | `VARCHAR` | — | 所属子网 ID |
| `网元ID` | 是 | `VARCHAR` | — | 网元 ID（与 `子网` 组合确定唯一网元 `ne_id`） |
| `网元名称` | 是 | `VARCHAR` | — | 网元中文名称 |
| `网元类型` | 否 | `VARCHAR` | — | 如 `ITBBU` |

---

### 3.2 硬件、物理光路、基带池与扇区抽象表

#### `ReplaceableUnit`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/Equipment/ReplaceableUnit`
- **逻辑唯一键**：`(子网, 网元ID, LDN)` / `(子网, 网元ID, 对象标识)`
- **说明**：可替换单元表（全网硬件清单，含单板/AAU/RRU/PB/pRRU），每行一台硬件。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `Equipment=1,ReplaceableUnit=<对象标识>`，如 `Equipment=1,ReplaceableUnit=10` |
| `对象标识` | 是 | `VARCHAR` | — | 同网元下唯一硬件 ID，如 `VBP_1_6`、`10` |
| `设备名称` | 是 | `VARCHAR` | `itbbu_equip_type.设备名称` | 设备型号，如 `VBPd04`（映射设备类型与光口数） |
| `设备功能模式` | 否 | `VARCHAR` | `itbbu_capacity.设备功能模式` | 映射该硬件支持能力 |
| `硬件功能` | 否 | `VARCHAR` | — | 硬件功能属性（保留展示与辅助参考） |
| `槽位编号` | 否 | `VARCHAR` | — | 板件所在机框槽位号；不在槽位上的射频/远端设备为空值 |
| `用户定义信息` | 否 | `VARCHAR` | — | 自定义设备命名，如 `饭堂CCB区-NR-RRU101-5GYBB114514` |

---

#### `RiCable`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/Equipment/RiCable`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：设备物理线路连接表，每行一段光路连接。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `Equipment=1,RiCable=<对象标识>`，如 `Equipment=1,RiCable=12` |
| `对象标识` | 是 | `VARCHAR` | — | 线路对象标识 |
| `上级无线接口` | 是 | `VARCHAR` | 提取 `Equipment=1,ReplaceableUnit=<id>` → `ReplaceableUnit.LDN` | 格式 `Equipment=1,ReplaceableUnit=VBP_1_6,RiPort=OF5`（同时提取端口 `OF5`） |
| `下级无线接口` | 是 | `VARCHAR` | 提取 `Equipment=1,ReplaceableUnit=<id>` → `ReplaceableUnit.LDN` | 格式 `Equipment=1,ReplaceableUnit=2,RiPort=OPT1`（同时提取端口 `OPT1`） |

> **关联与特殊规则**：`RiPort` MO 表暂不导入，端口信息由上下级无线接口字段隐式提取，并与 `itbbu_equip_type.光口数` 结合核查空闲光口。

---

#### `BpPoolFunction`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/SupportFunction/BpPoolFunction`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：基带资源/基带池抽象表，将 1 块或多块基带板抽象为基带资源供载波/小区引用。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `SupportFunction=1,BpPoolFunction=<对象标识>`，如 `SupportFunction=1,BpPoolFunction=BF_3` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `BF_3`、`BF-8` |
| `目的设备` | 是 | `VARCHAR` | 按 `;` 拆分 → `ReplaceableUnit.LDN` | 多板用 `;` 分隔，如 `Equipment=1,ReplaceableUnit=B_1_8;Equipment=1,ReplaceableUnit=VBP_1_4` |

---

#### `RfLink`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/Equipment/RfLink`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：射频链路表，每行对应射频设备的一个射频口（`RfPort`）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `Equipment=1,RfLink=<对象标识>`，如 `Equipment=1,RfLink=3-5` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `3-5` |
| `连接的射频口` | 是 | `VARCHAR` | 提取 `Equipment=1,ReplaceableUnit=<id>` → `ReplaceableUnit.LDN` | 格式 `Equipment=1,ReplaceableUnit=3,RfPort=ANT1`（多条天线口映射到同一射频设备，需去重） |

---

#### `AauTxRxGroup`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/SupportFunction/AauTxRxGroup`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：AAU 收发天线组表，每行对应一台 AAU 的收发组。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `SupportFunction=1,AauTxRxGroup=<对象标识>`，如 `SupportFunction=1,AauTxRxGroup=Group-1` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `Group-1` |
| `AAU设备` | 是 | `VARCHAR` | `ReplaceableUnit.LDN` | 如 `Equipment=1,ReplaceableUnit=3` |

---

#### `IrRruTxRxGroup`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/SupportFunction/IrRruTxRxGroup`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：RRU(IR) 收发天线组表，每行对应一台 RRU 的收发组。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `SupportFunction=1,IrRruTxRxGroup=<对象标识>`，如 `SupportFunction=1,IrRruTxRxGroup=Group-5-1` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `Group-5-1` |
| `RRU(IR)设备` | 是 | `VARCHAR` | `ReplaceableUnit.LDN` | 如 `Equipment=1,ReplaceableUnit=5` |

---

#### `PrruTxRxGroup`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/SupportFunction/PrruTxRxGroup`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：pRRU 收发天线组表，每行对应一台 pRRU 的收发组。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `SupportFunction=1,PrruTxRxGroup=<对象标识>`，如 `SupportFunction=1,PrruTxRxGroup=92` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `92` |
| `PRRU设备` | 是 | `VARCHAR` | `ReplaceableUnit.LDN` | 如 `Equipment=1,ReplaceableUnit=63` |

---

#### `SectorFunction`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/SupportFunction/SectorFunction`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：扇区信息抽象表，将底层 4 类射频设备（RfLink / AAU / RRU / pRRU）统一封装为扇区供载波/小区引用。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `SupportFunction=1,SectorFunction=<对象标识>`，如 `SupportFunction=1,SectorFunction=SF-9` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `SF-9` |
| `发射链路` | 否 | `VARCHAR` | 按 `;` 拆分 → `RfLink.LDN` → `ReplaceableUnit` | 如 `Equipment=1,RfLink=1-4;Equipment=1,RfLink=1-3` |
| `接收链路` | 否 | `VARCHAR` | 按 `;` 拆分 → `RfLink.LDN` → `ReplaceableUnit` | 同 `发射链路`（顺序可能不同），需与发射链路合并去重 |
| `AAU发射接收组` | 否 | `VARCHAR` | 按 `;` 拆分 → `AauTxRxGroup.LDN` → `ReplaceableUnit` | 如 `SupportFunction=1,AauTxRxGroup=Group-3` |
| `RRU(IR)发射接收组` | 否 | `VARCHAR` | 按 `;` 拆分 → `IrRruTxRxGroup.LDN` → `ReplaceableUnit` | 多值如 `...=11;...=12` 表示 **RRU 并柜**（通道叠加） |
| `PRRU发射接收组` | 否 | `VARCHAR` | 按 `;` 拆分 → `PrruTxRxGroup.LDN` → `ReplaceableUnit` | 多值如 `...=120;...=121` 表示 **pRRU 射频合并** |
| `频段类型` | 否 | `VARCHAR` | — | 扇区频段号 |

> **关联与特殊规则**：一个扇区到射频硬件的解析需将以上 4 条路径（`发射/接收链路`、`AAU发射接收组`、`RRU(IR)发射接收组`、`PRRU发射接收组`）`UNION` 后按 `(ne_id, sector_ldn, rf_hw_id)` 去重。

---

### 3.3 ITBBU · NR 小区索引链

#### `NRSectorCarrier`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/NRRadioInfrastructure/NRSectorCarrier`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：NR 扇区载波表，绑定一个扇区（`SectorFunction`）与一个基带资源（`BpPoolFunction`）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `NRRadioInfrastructure=1,NRSectorCarrier=<对象标识>` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `1` |
| `扇区功能描述对象标识` | 是 | `VARCHAR` | `SectorFunction.LDN` | 如 `SupportFunction=1,SectorFunction=SF-4` |
| `基带功能描述对象标识` | 是 | `VARCHAR` | `BpPoolFunction.LDN` | 如 `SupportFunction=1,BpPoolFunction=BF_6` |
| `射频单元应用模式` | 否 | `VARCHAR` | 通用枚举 | `0=普通模式`、`1=并柜模式`、`3=射频合并` |

---

#### `NRCarrier`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/NRRadioInfrastructure/NRCarrier`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：NR 载波主表，引用 `NRSectorCarrier`，下挂 `CarrierDL` 与 `CarrierUL`。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `NRRadioInfrastructure=1,NRCarrier=<对象标识>` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `1` |
| `载波类型` | 否 | `VARCHAR` | — | 制式类型，如 `TDD` |
| `扇区载波描述对象标识` | 是 | `VARCHAR` | `NRSectorCarrier.LDN` | 如 `NRRadioInfrastructure=1,NRSectorCarrier=2` |

---

#### `CarrierDL`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/NRRadioInfrastructure/NRCarrier/CarrierDL`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：NR 载波下行链路参数表（挂在 `NRCarrier` 子节点下）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 截断末段 `parent_ldn` → `NRCarrier.LDN` | `NRRadioInfrastructure=1,NRCarrier=10,CarrierDL=1` |
| `载波的中心频点` | 否 | `DOUBLE` | — | 下行中心频点（单位 M），如 `3350.04` |
| `载波带宽` | 是 | `DOUBLE` | — | 下行载波带宽（单位 M），如 `100` |
| `频段列表` | 否 | `VARCHAR` | — | 下行频段号，如 `78` |

---

#### `CarrierUL`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/NRRadioInfrastructure/NRCarrier/CarrierUL`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：NR 载波上行链路参数表（挂在 `NRCarrier` 子节点下）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 截断末段 `parent_ldn` → `NRCarrier.LDN` | `NRRadioInfrastructure=1,NRCarrier=4,CarrierUL=1` |
| `载波的中心频点` | 否 | `DOUBLE` | — | 上行中心频点（单位 M），如 `3350.04` |
| `载波带宽` | 否 | `DOUBLE` | — | 上行载波带宽（单位 M），如 `100` |
| `频段列表` | 否 | `VARCHAR` | — | 上行频段号，如 `78` |

---

#### `CPList`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/NRRadioInfrastructure/NRPhysicalCellDU/CPList`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：NR 物理小区与载波映射表，同时判定 NR 超级小区及其主/辅载波角色。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | `parent_ldn` 被 `NRCellDU.物理小区描述对象标识` 索引 | `NRRadioInfrastructure=1,NRPhysicalCellDU=13,CPList=4` |
| `对象标识` | 是 | `VARCHAR` | — | 从 `1` 开始，同物理小区下唯一 |
| `小区部分标识` | 是 | `INTEGER` | — | 从 `0` 开始；同物理小区多条时：`0`=主载波，`>0`=辅载波；仅 1 条时不区分主辅 |
| `载波描述对象标识` | 是 | `VARCHAR` | `NRCarrier.LDN` | 如 `NRRadioInfrastructure=1,NRCarrier=18` |

---

#### `NRCellDU`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/GNBDUFunction/NRCellDU`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：ITBBU NR 小区入口表，每行对应一个（PLMN 视角下的）NR 小区。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `GNBDUFunction=<plmn>_<gnbid>,NRCellDU=<对象标识>`，如 `GNBDUFunction=460-01_7670671,NRCellDU=10` |
| `对象标识` | 是 | `VARCHAR` | — | 同 `GNBDUFunction` 下唯一；共享站多 PLMN 下可相同 |
| `用户标识` | 否 | `VARCHAR` | — | NR 小区名称 |
| `物理小区描述对象标识` | 是 | `VARCHAR` | 匹配 `CPList` 的 `parent_ldn` | 格式 `NRRadioInfrastructure=1,NRPhysicalCellDU=1`（索引到多条 `CPList` 即为 NR 超级小区） |
| `小区标识` | 是 | `VARCHAR` | — | NR 小区入口 ID |

> **关联与特殊规则**：多 PLMN 共享同一小区时（如 `GNBDUFunction=460-01_7667713,NRCellDU=3` 与 `GNBDUFunction=460-11_7667713,NRCellDU=3` 指向同一 `物理小区描述对象标识`），提取并聚合所有 PLMN，拓扑展示中仅保留 **1 个小区信息框**（避免容量与小区数重复计算）。

---

### 3.4 ITBBU · FDD-LTE 小区索引链

#### `ENBCUCPFunction`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBCUCPFunction`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：ITBBU 下挂的 4G eNodeB 节点信息表。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 被 `CUEUtranCellFDDLTE` / `CUEUtranCellNBIoT` 的 LDN 前缀关联 | `ENBCUCPFunction=460-11_123456` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `460-11_123456` |
| `eNodeB标识` | 否 | `VARCHAR` | — | 本网元下 eNodeB ID |
| `用户标识` | 否 | `VARCHAR` | — | eNodeB 站点名称 |

---

#### `ECellEquipFuncFDDLTE`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBDUFunction/DULTE/CPResource/ECellEquipFuncFDDLTE`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：ITBBU FDD-LTE 硬件资源引用表（绑定基带池与扇区）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 被 `DUEUtranCellFDDLTE.基带资源配置` 索引 | `ENBDUFunction=460-11_123456,DULTE=1,CPResource=1,ECellEquipFuncFDDLTE=180-0` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `180-0` |
| `射频单元应用模式` | 否 | `VARCHAR` | 通用枚举 | `0=普通模式`、`1=并柜模式`、`3=射频合并` |
| `关联的基带设备` | 是 | `VARCHAR` | `BpPoolFunction.LDN` | 如 `SupportFunction=1,BpPoolFunction=BF_3` |
| `使用的RRU` | 是 | `VARCHAR` | `SectorFunction.LDN` | 如 `SupportFunction=1,SectorFunction=SF_11` |

---

#### `DUEUtranCellFDDLTE`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBDUFunction/DULTE/DUEUtranCellFDDLTE`
- **逻辑唯一键**：`(子网, 网元ID, LDN)` / `(子网, 网元ID, 小区标识)`
- **说明**：ITBBU FDD-LTE 小区 DU 信息表（引用硬件资源，判定 FDD 超级小区）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `ENBDUFunction=460-11_892795,DULTE=1,DUEUtranCellFDDLTE=178` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `178` |
| `小区标识` | 是 | `VARCHAR` | `(ne_id, 小区标识)` ↔ `CUEUtranCellFDDLTE.小区标识` | 同网元下唯一 |
| `基带资源配置` | 是 | `VARCHAR` | 按 `;` 拆分 → `ECellEquipFuncFDDLTE.LDN` | 引用多条（`;` 分隔）即构成 **FDD-LTE 超级小区（不区分主辅载波）** |

---

#### `CUEUtranCellFDDLTE`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBCUCPFunction/CULTE/CUEUtranCellFDDLTE`
- **逻辑唯一键**：`(子网, 网元ID, LDN)` / `(子网, 网元ID, 小区标识)`
- **说明**：ITBBU FDD-LTE 小区 CU 信息表（提供名称、频段、频点与带宽）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 首段前缀 → `ENBCUCPFunction.LDN` | `ENBCUCPFunction=460-11_892795,CULTE=1,CUEUtranCellFDDLTE=178` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `178` |
| `小区标识` | 是 | `VARCHAR` | `(ne_id, 小区标识)` ↔ `DUEUtranCellFDDLTE.小区标识` | 同网元下唯一 |
| `用户标识` | 否 | `VARCHAR` | — | FDD-LTE 小区名称 |
| `频段指示` | 否 | `VARCHAR` | — | 小区频段号 |
| `上行链路的中心载频` | 否 | `DOUBLE` | — | 上行中心频点（单位 M），如 `1775.0` |
| `下行链路的中心载频` | 否 | `DOUBLE` | — | 下行中心频点（单位 M），如 `1870.0` |
| `小区下行系统频域带宽(MHz)` | 是 | `VARCHAR` | 带宽编码映射 | `2:5M`、`3:10M`、`4:15M`、`5:20M` |
| `小区上行系统频域带宽(MHz)` | 否 | `VARCHAR` | 带宽编码映射 | `2:5M`、`3:10M`、`4:15M`、`5:20M` |

---

### 3.5 ITBBU · NB-IoT 小区索引链

#### `ECellEquipmentFunctionNB`（ITBBU）
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBDUFunction/DUNBIOT/CPResourceNB/ECellEquipmentFunctionNB`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：ITBBU NB-IoT 硬件资源引用表（注意与 SDR 同名表按 MOC 路径区分）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 被 `DUCarrierNB.基带资源配置` 索引 | `ENBDUFunction=460-11_123456,DUNBIOT=1,CPResourceNB=1,ECellEquipmentFunctionNB=3` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `3` |
| `射频单元应用模式` | 否 | `VARCHAR` | 通用枚举 | `0=普通模式`、`1=并柜模式`、`3=射频合并` |
| `关联的基带池` | 是 | `VARCHAR` | `BpPoolFunction.LDN` | 如 `SupportFunction=1,BpPoolFunction=BF_3` |
| `使用的扇区` | 是 | `VARCHAR` | `SectorFunction.LDN` | 如 `SupportFunction=1,SectorFunction=SF_4` |

---

#### `DUCarrierNB`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBDUFunction/DUNBIOT/DUEUtranCellNBIoT/DUCarrierNB`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：ITBBU NB-IoT DU 载波表，挂在 `DUEUtranCellNBIoT` 下，引用硬件资源。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 截断末段 `parent_ldn` → `DUEUtranCellNBIoT.LDN` | `ENBDUFunction=460-11_123456,DUNBIOT=1,DUEUtranCellNBIoT=210,DUCarrierNB=0` |
| `基带资源配置` | 是 | `VARCHAR` | `ECellEquipmentFunctionNB(ITBBU).LDN` | 如 `ENBDUFunction=460-11_123456,DUNBIOT=1,CPResourceNB=1,ECellEquipmentFunctionNB=3` |

---

#### `DUEUtranCellNBIoT`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBDUFunction/DUNBIOT/DUEUtranCellNBIoT`
- **逻辑唯一键**：`(子网, 网元ID, LDN)` / `(子网, 网元ID, 小区ID)`
- **说明**：ITBBU NB-IoT 小区 DU 信息表。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 被 `DUCarrierNB` 的 `parent_ldn` 关联 | `ENBDUFunction=460-11_123456,DUNBIOT=1,DUEUtranCellNBIoT=209` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `209` |
| `小区ID` | 是 | `VARCHAR` | `(ne_id, 小区ID)` ↔ `CUEUtranCellNBIoT.小区标识` | NB 小区入口 ID（带宽固定 `0.18M`） |

---

#### `CUEUtranCellNBIoT`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBCUCPFunction/CUNBIOT/CUEUtranCellNBIoT`
- **逻辑唯一键**：`(子网, 网元ID, LDN)` / `(子网, 网元ID, 小区标识)`
- **说明**：ITBBU NB-IoT 小区 CU 信息表（提供小区名称，下挂 `CUCarrierNB`）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 被 `CUCarrierNB` 的 `parent_ldn` 关联 | `ENBCUCPFunction=460-11_123456,CUNBIOT=1,CUEUtranCellNBIoT=208` |
| `小区标识` | 是 | `VARCHAR` | `(ne_id, 小区标识)` ↔ `DUEUtranCellNBIoT.小区ID` | 同网元下唯一 |
| `用户标识` | 否 | `VARCHAR` | — | NB 小区名称 |

---

#### `CUCarrierNB`
- **制式平台**：`ITBBU`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBCUCPFunction/CUNBIOT/CUEUtranCellNBIoT/CUCarrierNB`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：ITBBU NB-IoT 小区 CU 载波频点表。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 截断末段 `parent_ldn` → `CUEUtranCellNBIoT.LDN` | `ENBCUCPFunction=460-11_123456,CUNBIOT=1,CUEUtranCellNBIoT=210,CUCarrierNB=0` |
| `上行链路的中心载频` | 否 | `DOUBLE` | — | 上行中心频点（单位 M），如 `824.3` |
| `下行链路的中心载频` | 否 | `DOUBLE` | — | 下行中心频点（单位 M），如 `869.3` |

---

## 4. SDR 原生 MO 数据表（共 15 张：`index` + 14 张 MO 表）

### 4.1 元信息与网元根表

#### `index`（SDR）
- **制式平台**：`SDR`
- **表类型**：`META_INDEX`
- **MOC 路径**：`—`
- **逻辑唯一键**：`(索引)`
- **说明**：描述当前 SDR 文件内所有工作表名与官方 MOC 路径的对应关系。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `索引` | 是 | `VARCHAR` | 对应当前工作簿内 Sheet 名 | 如 `SubRack` |
| `MOC路径` | 是 | `VARCHAR` | — | 如 `/ManagedElement/Equipment/Rack/SubRack` |

---

#### `ManagedElement`（SDR）
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement`
- **逻辑唯一键**：`(子网, 网元ID)`
- **说明**：SDR 网元列表，每行对应一个网元。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` | 是 | `VARCHAR` | — | 所属子网 ID |
| `网元ID` | 是 | `VARCHAR` | — | 网元 ID |
| `网元名称` | 是 | `VARCHAR` | — | 网元中文名称 |
| `网元类型` | 否 | `VARCHAR` | — | 如 `SDR` |

---

### 4.2 硬件层级与实际硬件主表

#### `Rack` / `Slot` / `PlugInUnit`（路径辅助表，含虚配数据）
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`（路径骨架表，**不直接作为实际硬件清单**）
- **MOC 路径**：
  - `Rack`：`/ManagedElement/Equipment/Rack`（`LDN = Equipment=1,Rack=<r>`）
  - `Slot`：`/ManagedElement/Equipment/Rack/SubRack/Slot`（`LDN = Equipment=1,Rack=<r>,SubRack=<s>,Slot=<sl>`）
  - `PlugInUnit`：`/ManagedElement/Equipment/Rack/SubRack/Slot/PlugInUnit`（`LDN = ...,PlugInUnit=<p>`）
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：前置层级表存在虚配数据，仅用于 MO 树路径展示；实际物理硬件必须以 `SdrDeviceGroup` 为准。

---

#### `SubRack`
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/Equipment/Rack/SubRack`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：子架描述表，提供每个 `Rack` 的机框属性与硬件名称。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` / `网元类型` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 提取 `Rack=<r>` 被 `SdrDeviceGroup` 关联 | `Equipment=1,Rack=51,SubRack=1` |
| `子架类型` | 否 | `VARCHAR` | — | `0` 或 `8` = 机框板件（`Slot` 为槽位号）；`5` = 一体化设备（单网元唯一硬件） |
| `子架描述信息` | 否 | `VARCHAR` | — | 对应硬件设备的自定义名称/描述 |

---

#### `SdrDeviceGroup`（SDR 实际硬件主表）
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/Equipment/Rack/SubRack/Slot/PlugInUnit/SdrDeviceGroup`
- **逻辑唯一键**：`(子网, 网元ID, LDN)` / `(子网, 网元ID, Rack, Slot)`
- **说明**：SDR 实际硬件清单表（等价于 ITBBU 的 `ReplaceableUnit`），同网元下由 `Rack + Slot` 定位唯一硬件。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` / `网元类型` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 提取 `Rack=<r>` → `SubRack`；提取 `(Rack, Slot)` 作为硬件唯一键 | `Equipment=1,Rack=53,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1` |
| `单板产品信息_产品名称` | 是 | `VARCHAR` | 归一化后关联 `sdr_equip_type` 与 `sdr_capacity` | 硬件型号，如 `BPN0`、`BPL1`（当为 `BPL1` 且 `物理板类型=32` 时归一化为 `BPL1A`） |
| `物理板类型` | 否 | `VARCHAR` | 辅助区分 `BPL1` 型号 | 当 `单板产品信息_产品名称 = 'BPL1'` 时：`1` 保留为 `BPL1`，`32` 修改为 `BPL1A` |
| `单板功能模式` | 否 | `VARCHAR` | 与归一化型号联合关联 `sdr_capacity` | 映射单板多制式支持能力 |

> **关联与特殊规则**：
> - **`BPL1` / `BPL1A` 型号归一化**：MO 表中 `BPL1` 与 `BPL1A` 的 `单板产品信息_产品名称` 均为 `BPL1`，适配器按 `物理板类型` 自动区分（`1` → `BPL1`，`32` → `BPL1A`），之后再统一匹配 `sdr_equip_type`、`sdr_capacity` 及退旧分组。
> - 硬件类型统一由归一化后的 `单板产品信息_产品名称 -> sdr_equip_type` 映射（识别基带板/主控板/RRU/PB/pRRU/CFS/FS 并获取 `光口数`）；硬件名称通过 `Rack` 关联 `SubRack.子架描述信息` 获取；`SubRack.子架类型` 为 `0`/`8` 时将 `Slot` 作为板件槽位号展示，为 `5` 时标记为一体化设备。
>
> **特殊非基带光口单板说明（CFS / FS）**：
> - **`CFS`**（12 光口，桥接单板，非基带板）：1–6 口上联基带板，7–12 口下联射频设备，内部严格按 `7↔1、8↔2、9↔3、10↔4、11↔5、12↔6` 一一映射（等价于 7 口下级设备直连至 1 口上级基带板）。
> - **`FS`**（6 光口，背板光口交换单板，非基带板）：无上联 `FiberCable`，通过机框背板互联；SDR 网元仅在射频设备连接到 `FS` 板时允许跨板引用机框内其他基带板的基带资源，且载波改配到其他基带板时**不消耗目标基带板物理光口**。

---

### 4.3 SDR 双介质物理连接表（光纤 + 以太网线）

#### `FiberCable`
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/Equipment/FiberCable`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：SDR 光纤物理连接表，每行一段光纤。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元名称` / `网元类型` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `Equipment=1,FiberCable=3` |
| `拓扑结构中的上级光口` | 是 | `VARCHAR` | 提取 `(Rack, Slot)` → `SdrDeviceGroup`；提取 `FiberDevice=<p>` | 如 `Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=3` |
| `拓扑结构中的下级光口` | 是 | `VARCHAR` | 提取 `(Rack, Slot)` → `SdrDeviceGroup`；提取 `FiberDevice=<p>` | 如 `Equipment=1,Rack=51,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,FiberDeviceSet=1,FiberDevice=1` |

---

#### `EthernetInterfaceCable`
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/Equipment/EthernetInterfaceCable`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：SDR 以太网线物理连接表，每行一段网线连接（常用于 PB → pRRU 级联）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元类型` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `Equipment=1,EthernetInterfaceCable=38` |
| `拓扑结构中的上级以太网口` | 是 | `VARCHAR` | 提取 `(Rack, Slot)` → `SdrDeviceGroup`；提取 `GeDevice=<p>` | 如 `Equipment=1,Rack=97,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,GeDeviceSet=1,GeDevice=6` |
| `拓扑结构中的下级以太网口` | 是 | `VARCHAR` | 提取 `(Rack, Slot)` → `SdrDeviceGroup`；提取 `GeDevice=<p>` | 如 `Equipment=1,Rack=101,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1,GeDeviceSet=1,GeDevice=1` |

---

### 4.4 SDR · FDD-LTE 小区索引链

#### `ECellEquipmentFunction`
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBFunctionFDD/ECellEquipmentFunction`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：SDR FDD-LTE 硬件资源引用表（直接引用基带板与 RRU，无 `SectorFunction` 层）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元类型` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 被 `EUtranCellFDD.基带资源配置` 索引 | `ENBFunctionFDD=885881,ECellEquipmentFunction=7` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `7` |
| `射频单元应用模式` | 否 | `VARCHAR` | 通用枚举 | `0=普通模式`、`3=射频合并`（**值为 `3` 表示 Qcell 小区，SDR 退旧时禁止与非 Qcell 小区混配在同一单板**） |
| `使用的RRU` | 是 | `VARCHAR` | 按 `;` 拆分，提取 `(Rack, Slot)` → `SdrDeviceGroup` | 如 `Equipment=1,Rack=100,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1;...` |
| `关联的基带设备` | 是 | `VARCHAR` | 提取 `(Rack, Slot)` → `SdrDeviceGroup`（忽略 `BpDevice` 编号） | 如 `Equipment=1,Rack=1,SubRack=1,Slot=6,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1` |

---

#### `EUtranCellFDD`
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBFunctionFDD/EUtranCellFDD`
- **逻辑唯一键**：`(子网, 网元ID, LDN)` / `(子网, 网元ID, 小区标识)`
- **说明**：SDR FDD-LTE 小区信息表，每行一个小区。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元类型` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | — | `ENBFunctionFDD=481798,EUtranCellFDD=2` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `2` |
| `用户标识` | 否 | `VARCHAR` | — | 小区名称 |
| `小区标识` | 是 | `VARCHAR` | — | FDD 小区入口 ID |
| `基带资源配置` | 是 | `VARCHAR` | 按 `;` 拆分 → `ECellEquipmentFunction.LDN` | 引用多条（`;` 分隔）即构成 **FDD-LTE 超级小区（不区分主辅载波）** |
| `上行链路的中心载频(MHz)` | 否 | `DOUBLE` | — | 上行中心频点（单位 M） |
| `下行链路的中心载频(MHz)` | 否 | `DOUBLE` | — | 下行中心频点（单位 M） |
| `频段指示` | 否 | `VARCHAR` | — | 频段号（**值为 `5` 表示 800M 小区，SDR 退旧时仅可迁移至 `是否支持800M = 是` 的单板**） |
| `小区下行系统频域带宽(MHz)` | 是 | `VARCHAR` | 带宽编码映射 | `2:5M`、`3:10M`、`4:15M`、`5:20M` |
| `小区上行系统频域带宽(MHz)` | 否 | `VARCHAR` | 带宽编码映射 | `2:5M`、`3:10M`、`4:15M`、`5:20M` |

---

### 4.5 SDR · NB-IoT 小区索引链

#### `ECellEquipmentFunctionNB`（SDR）
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBFunctionNBIoT/ECellEquipmentFunctionNB`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：SDR NB-IoT 硬件资源引用表（注意与 ITBBU 同名表按 MOC 路径区分）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元类型` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 被 `CarrierNB.基带资源配置` 索引 | `ENBFunctionNBIoT=853402,ECellEquipmentFunctionNB=4` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `4` |
| `射频单元应用模式` | 否 | `VARCHAR` | 通用枚举 | 当前仅使用 `0=普通模式` |
| `使用的RRU` | 是 | `VARCHAR` | 按 `;` 拆分，提取 `(Rack, Slot)` → `SdrDeviceGroup` | 如 `Equipment=1,Rack=55,SubRack=1,Slot=1,PlugInUnit=1,SdrDeviceGroup=1` |
| `关联的基带设备` | 是 | `VARCHAR` | 提取 `(Rack, Slot)` → `SdrDeviceGroup`（忽略 `BpDevice` 编号） | 如 `Equipment=1,Rack=1,SubRack=1,Slot=8,PlugInUnit=1,SdrDeviceGroup=1,BpDeviceSet=1,BpDevice=1` |

---

#### `CarrierNB`
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBFunctionNBIoT/EUtranCellNBIoT/CarrierNB`
- **逻辑唯一键**：`(子网, 网元ID, LDN)`
- **说明**：SDR NB-IoT 载波表，挂在 `EUtranCellNBIoT` 下，提供频段频点并引用硬件资源。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元类型` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 截断末段 `parent_ldn` → `EUtranCellNBIoT.LDN` | `ENBFunctionNBIoT=123456,EUtranCellNBIoT=4,CarrierNB=0` |
| `基带资源配置` | 是 | `VARCHAR` | `ECellEquipmentFunctionNB(SDR).LDN` | 如 `ENBFunctionNBIoT=123456,ECellEquipmentFunctionNB=5` |
| `频段指示` | 否 | `VARCHAR` | — | 频段号（**值为 `5` 表示 800M 小区，SDR 退旧时仅可迁移至 `是否支持800M = 是` 的单板**） |
| `上行链路的中心载频(MHz)` | 否 | `DOUBLE` | — | 上行中心频点 |
| `下行链路的中心载频(MHz)` | 否 | `DOUBLE` | — | 下行中心频点 |

---

#### `EUtranCellNBIoT`
- **制式平台**：`SDR`
- **表类型**：`MO_NODE`
- **MOC 路径**：`/ManagedElement/ENBFunctionNBIoT/EUtranCellNBIoT`
- **逻辑唯一键**：`(子网, 网元ID, LDN)` / `(子网, 网元ID, 小区标识)`
- **说明**：SDR NB-IoT 小区主表，每行一个小区（带宽默认 `0.18M`）。

| 字段名 | 必填 | 类型/格式 | 索引目标 / 映射关系 | 说明与示例 |
| :--- | :---: | :--- | :--- | :--- |
| `子网` / `网元ID` / `网元类型` | 是 | `VARCHAR` | `ManagedElement` | 网元定位信息 |
| `LDN` | 是 | `VARCHAR` | 被 `CarrierNB` 的 `parent_ldn` 关联 | `ENBFunctionNBIoT=123456,EUtranCellNBIoT=4` |
| `对象标识` | 是 | `VARCHAR` | — | 如 `4` |
| `用户标识` | 否 | `VARCHAR` | — | 小区名称 |
| `小区标识` | 是 | `VARCHAR` | — | NB 小区入口 ID |
