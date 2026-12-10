-- ============================================================================
-- @template name="itbbu信息核查"
-- 中兴 IT-BBU 离线静态配置核查与级联拓扑场景模板
-- 通过工作表名称索引（不限制导入文件名，自动忽略无关工作表，支持多文件同名表合并）
-- ============================================================================

-- 1. 声明所需工作表映射规则（按 sheet 名称精确索引）
-- @source table=raw_managed_element  sheet="ManagedElement"  must_cols="子网,网元ID,网元名称" optional=false fallback_cols="子网,网元ID,网元名称,网元类型"
-- @source table=raw_replaceable_unit sheet="ReplaceableUnit" must_cols="子网,网元ID,LDN,对象标识,设备名称" optional=false fallback_cols="子网,网元ID,网元名称,LDN,对象标识,设备名称,用户定义信息,槽位编号,硬件功能,设备功能模式"
-- @source table=raw_ri_cable         sheet="RiCable"         must_cols="子网,网元ID,LDN,对象标识,上级无线接口,下级无线接口" optional=false
-- @source table=raw_bp_pool_function sheet="BpPoolFunction"  must_cols="子网,网元ID,LDN,对象标识,目的设备" optional=false
-- @source table=raw_sector_function  sheet="SectorFunction"  must_cols="子网,网元ID,LDN,对象标识" optional=true fallback_cols="子网,网元ID,网元名称,LDN,对象标识"
-- @source table=raw_nr_cell          sheet="nrCell"          must_cols="meid,bw,rru_key,bp_key" optional=true fallback_cols="subnet_id,meid,g_or_eNBId,tech,bw,cell_frequency,cell_frequencyBandList,cell_userLabel,NRPhysicalCellDUId,NRCarrierId,cid,cpId,EUtranCellFDDId,cellLocalId,cellId,cell_id,rru_key,bp_key,bp_slot,bp_name,cellPlmn"
-- @source table=raw_fdd_lte_cp       sheet="fdd_lte_cp"      must_cols="meid,bw,rru_key,bp_key" optional=true fallback_cols="subnet_id,meid,g_or_eNBId,tech,bw,cell_frequency,cell_frequencyBandList,cell_userLabel,NRPhysicalCellDUId,NRCarrierId,cid,cpId,EUtranCellFDDId,cellLocalId,cellId,cell_id,rru_key,bp_key,bp_slot,bp_name,cellPlmn"
-- @source table=raw_nb_cp            sheet="nb_cp"           must_cols="meid,bw,rru_key,bp_key" optional=true fallback_cols="subnet_id,meid,g_or_eNBId,tech,bw,cell_frequency,cell_frequencyBandList,cell_userLabel,NRPhysicalCellDUId,NRCarrierId,cid,cpId,EUtranCellFDDId,cellLocalId,cellId,cell_id,rru_key,bp_key,bp_slot,bp_name,cellPlmn"
-- @source table=raw_cp_list          sheet="CPList"          must_cols="子网,网元ID,LDN,载波描述对象标识,小区部分标识" optional=true fallback_cols="网元名称,网元类型,子网,网元ID,LDN,载波描述对象标识,小区部分标识"
-- @source table=raw_capacity         sheet="capacity"        must_cols="设备功能模式,支持能力" optional=true fallback_cols="设备功能模式,支持能力"
-- @source table=raw_equip_type       sheet="equip_type"      must_cols="硬件功能,设备类型" optional=true fallback_cols="硬件功能,设备类型"

-- ============================================================================
-- 2. 工具宏 & 基础层清洗（规范化数值型ID后缀 .0，保留小数带宽如 0.18M）
-- ============================================================================

CREATE OR REPLACE MACRO norm_id(v) AS
  regexp_replace(TRIM(COALESCE(CAST(v AS VARCHAR), '')), '\.0+$', '');

CREATE OR REPLACE MACRO fmt_bw(v) AS
  CASE
    WHEN v IS NULL THEN '0M'
    WHEN ROUND(CAST(v AS DOUBLE), 3) = FLOOR(ROUND(CAST(v AS DOUBLE), 3))
      THEN CAST(CAST(ROUND(CAST(v AS DOUBLE), 3) AS BIGINT) AS VARCHAR) || 'M'
    ELSE TRIM(TRAILING '0' FROM TRIM(TRAILING '.' FROM CAST(ROUND(CAST(v AS DOUBLE), 3) AS VARCHAR))) || 'M'
  END;

CREATE OR REPLACE MACRO norm_tech_group(v, fallback_tech) AS
  CASE
    WHEN UPPER(TRIM(COALESCE(v, ''))) LIKE '%NR%' OR UPPER(TRIM(COALESCE(v, ''))) LIKE '%5G%' THEN 'NR'
    WHEN UPPER(TRIM(COALESCE(v, ''))) LIKE '%FDL%'
      OR UPPER(TRIM(COALESCE(v, ''))) LIKE '%FDD%'
      OR UPPER(TRIM(COALESCE(v, ''))) LIKE '%LTE%'
      OR UPPER(TRIM(COALESCE(v, ''))) LIKE '%4G%' THEN 'FDL'
    WHEN UPPER(TRIM(COALESCE(v, ''))) LIKE '%NB%' THEN 'NB'
    WHEN TRIM(COALESCE(v, '')) <> '' THEN UPPER(TRIM(v))
    ELSE fallback_tech
  END;

-- 2.1 网元主表 (ne_id = 子网-网元ID，含网元类型)
CREATE OR REPLACE TABLE stg_ne AS
SELECT
  norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
  norm_id("子网") AS subnet_id,
  norm_id("网元ID") AS meid,
  COALESCE(NULLIF(TRIM("网元名称"), ''), norm_id("网元ID")) AS ne_name,
  COALESCE(NULLIF(TRIM("网元类型"), ''), '—') AS ne_type,
  _source_file,
  _row_num
FROM raw_managed_element
WHERE norm_id("子网") <> ''
  AND norm_id("网元ID") <> ''
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY norm_id("子网"), norm_id("网元ID")
  ORDER BY _row_num ASC
) = 1;

CREATE INDEX idx_stg_ne_id ON stg_ne (ne_id);
CREATE INDEX idx_stg_ne_meid ON stg_ne (meid);

-- 2.2 设备类型映射表 (equip_type: 硬件功能 -> 设备类型)
CREATE OR REPLACE TABLE stg_equip_type AS
SELECT
  TRIM("硬件功能") AS hw_func,
  TRIM("设备类型") AS equip_type,
  _source_file,
  _row_num
FROM raw_equip_type
WHERE NULLIF(TRIM("硬件功能"), '') IS NOT NULL
  AND NULLIF(TRIM("设备类型"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (PARTITION BY TRIM("硬件功能") ORDER BY _row_num ASC) = 1;

CREATE INDEX idx_stg_equip_type_func ON stg_equip_type (hw_func);

-- 2.3 设备功能模式多制式支持能力表 (capacity: 支持能力格式如 NR_10_100;FDL_4_20;NB_3_0.18)
CREATE OR REPLACE TABLE stg_capacity_raw AS
SELECT
  TRIM("设备功能模式") AS func_mode,
  TRIM("支持能力") AS cap_spec_raw,
  _source_file,
  _row_num
FROM raw_capacity
WHERE NULLIF(TRIM("设备功能模式"), '') IS NOT NULL
  AND NULLIF(TRIM("支持能力"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (PARTITION BY TRIM("设备功能模式") ORDER BY _row_num ASC) = 1;

CREATE OR REPLACE TABLE stg_capacity_rat AS
WITH split_tok AS (
  SELECT
    c.func_mode,
    c.cap_spec_raw,
    TRIM(tok) AS tok_str
  FROM stg_capacity_raw c,
  UNNEST(string_split(c.cap_spec_raw, ';')) AS t(tok)
  WHERE NULLIF(TRIM(tok), '') IS NOT NULL
),
parsed AS (
  SELECT
    func_mode,
    cap_spec_raw,
    tok_str,
    CASE
      WHEN strpos(tok_str, '_') > 0 THEN norm_tech_group(split_part(tok_str, '_', 1), 'ALL')
      ELSE 'ALL'
    END AS tech_group,
    CASE
      WHEN strpos(tok_str, '_') > 0
        THEN COALESCE(TRY_CAST(TRIM(split_part(tok_str, '_', 2)) AS INTEGER), 0)
      ELSE 0
    END AS max_carriers,
    CASE
      WHEN strpos(tok_str, '_') > 0
        THEN COALESCE(TRY_CAST(regexp_extract(TRIM(split_part(tok_str, '_', 3)), '([0-9]+(?:\.[0-9]+)?)', 1) AS DOUBLE), 0)
      ELSE COALESCE(TRY_CAST(regexp_extract(tok_str, '([0-9]+(?:\.[0-9]+)?)', 1) AS DOUBLE), 0)
    END AS max_per_bw_m
  FROM split_tok
)
SELECT
  func_mode,
  tech_group,
  SUM(max_carriers) AS max_carriers,
  MAX(max_per_bw_m) AS max_per_bw_m,
  ROUND(SUM(
    CASE
      WHEN max_carriers > 0 THEN max_carriers * max_per_bw_m
      ELSE max_per_bw_m
    END
  ), 4) AS max_total_bw_m
FROM parsed
GROUP BY func_mode, tech_group;

CREATE INDEX idx_stg_capacity_rat ON stg_capacity_rat (func_mode, tech_group);

-- 2.3.1 超级小区载波关系表 (CPList)
-- LDN: NRRadioInfrastructure=1,NRPhysicalCellDU=小区id,CPList=对象标识
-- 载波描述对象标识: NRRadioInfrastructure=1,NRCarrier=载波id
-- 小区部分标识: 0=主载波(PRIMARY), 其余=辅载波(SECONDARY)
CREATE OR REPLACE TABLE stg_cp_list AS
WITH base_cp AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    norm_id("子网") AS subnet_id,
    norm_id("网元ID") AS meid,
    TRIM("LDN") AS cp_ldn,
    TRIM("载波描述对象标识") AS carrier_desc_ldn,
    norm_id(regexp_extract(TRIM("LDN"), 'NRPhysicalCellDU=([^,;]+)', 1)) AS cp_cell_id,
    norm_id(regexp_extract(TRIM("LDN"), 'CPList=([^,;]+)', 1)) AS cp_obj_id,
    norm_id(regexp_extract(TRIM("载波描述对象标识"), 'NRCarrier=([^,;]+)', 1)) AS cp_carrier_id,
    TRY_CAST(norm_id("小区部分标识") AS INTEGER) AS cell_part_id,
    _source_file,
    _row_num
  FROM raw_cp_list
  WHERE norm_id("网元ID") <> ''
    AND NULLIF(TRIM("LDN"), '') IS NOT NULL
),
dedup_cp AS (
  SELECT *
  FROM base_cp
  WHERE cp_cell_id <> '' AND cp_carrier_id <> ''
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY ne_id, cp_cell_id, cp_carrier_id
    ORDER BY cell_part_id ASC NULLS LAST, _row_num ASC
  ) = 1
)
SELECT
  d.*,
  COUNT(*) OVER (PARTITION BY d.ne_id, d.cp_cell_id) AS cp_count_in_cell,
  BOOL_OR(COALESCE(d.cell_part_id, 0) > 0) OVER (PARTITION BY d.ne_id, d.cp_cell_id) AS has_secondary_part
FROM dedup_cp d;

CREATE INDEX idx_stg_cp_list_key ON stg_cp_list (ne_id, cp_cell_id, cp_carrier_id);

-- 2.4 扇区信息清洗表 (SectorFunction)
CREATE OR REPLACE TABLE stg_sectors AS
SELECT
  norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
  TRIM("对象标识") AS sector_id,
  TRIM("LDN") AS ldn,
  _source_file,
  _row_num
FROM raw_sector_function
WHERE norm_id("网元ID") <> ''
  AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), TRIM("对象标识")
  ORDER BY _row_num ASC
) = 1;

-- 2.5 基带资源与目的设备展开表 (BpPoolFunction)
CREATE OR REPLACE TABLE stg_bp_pool_raw AS
SELECT
  norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
  TRIM("对象标识") AS bp_key,
  TRIM("LDN") AS ldn,
  TRIM("目的设备") AS target_devices_raw,
  _source_file,
  _row_num
FROM raw_bp_pool_function
WHERE norm_id("网元ID") <> ''
  AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), TRIM("对象标识")
  ORDER BY _row_num ASC
) = 1;

CREATE OR REPLACE TABLE stg_bp_board_map AS
WITH split_devs AS (
  SELECT
    p.ne_id,
    p.bp_key,
    p.ldn,
    p.target_devices_raw,
    TRIM(dev_item) AS dev_ldn,
    COALESCE(
      NULLIF(regexp_extract(TRIM(dev_item), 'ReplaceableUnit=([^,;]+)', 1), ''),
      TRIM(dev_item)
    ) AS board_id,
    p._source_file,
    p._row_num
  FROM stg_bp_pool_raw p,
  UNNEST(string_split(COALESCE(p.target_devices_raw, ''), ';')) AS t(dev_item)
  WHERE NULLIF(TRIM(dev_item), '') IS NOT NULL
)
SELECT
  s.*,
  COUNT(*) OVER (PARTITION BY s.ne_id, s.bp_key) AS member_board_count
FROM split_devs s;

CREATE INDEX idx_bp_board_map_key ON stg_bp_board_map (ne_id, bp_key);
CREATE INDEX idx_bp_board_map_bid ON stg_bp_board_map (ne_id, board_id);

-- 2.6 物理光路解析表 (RiCable)
CREATE OR REPLACE TABLE stg_ri_cable AS
SELECT
  norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
  TRIM("对象标识") AS cable_id,
  TRIM("LDN") AS ldn,
  TRIM("上级无线接口") AS upper_iface,
  TRIM("下级无线接口") AS lower_iface,
  COALESCE(
    NULLIF(regexp_extract(TRIM("上级无线接口"), 'ReplaceableUnit=([^,;]+)', 1), ''),
    ''
  ) AS source_node,
  COALESCE(
    NULLIF(regexp_extract(TRIM("上级无线接口"), 'RiPort=([^,;]+)', 1), ''),
    'OF0'
  ) AS source_port_no,
  COALESCE(
    NULLIF(regexp_extract(TRIM("下级无线接口"), 'ReplaceableUnit=([^,;]+)', 1), ''),
    ''
  ) AS target_node,
  COALESCE(
    NULLIF(regexp_extract(TRIM("下级无线接口"), 'RiPort=([^,;]+)', 1), ''),
    'OF0'
  ) AS target_port_no,
  _source_file,
  _row_num
FROM raw_ri_cable
WHERE norm_id("网元ID") <> ''
  AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), TRIM("对象标识")
  ORDER BY _row_num ASC
) = 1;

CREATE INDEX idx_ri_cable_src ON stg_ri_cable (ne_id, source_node);
CREATE INDEX idx_ri_cable_tgt ON stg_ri_cable (ne_id, target_node);

-- 2.7 可替换单元清洗与硬件角色分类表 (ReplaceableUnit)
CREATE OR REPLACE TABLE stg_units AS
WITH base_ru AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    norm_id("子网") AS subnet_id,
    norm_id("网元ID") AS meid,
    TRIM("LDN") AS ldn,
    TRIM("对象标识") AS obj_id,
    TRIM("设备名称") AS device_name,
    COALESCE(NULLIF(TRIM("用户定义信息"), ''), '') AS user_label,
    COALESCE(NULLIF(TRIM("槽位编号"), ''), '') AS slot_no,
    COALESCE(NULLIF(TRIM("硬件功能"), ''), '') AS hw_func,
    COALESCE(NULLIF(TRIM("设备功能模式"), ''), '') AS func_mode,
    _source_file,
    _row_num
  FROM raw_replaceable_unit
  WHERE norm_id("网元ID") <> ''
    AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), TRIM("对象标识")
    ORDER BY _row_num ASC
  ) = 1
),
cap_totals AS (
  SELECT
    func_mode,
    ROUND(SUM(max_total_bw_m), 4) AS total_cap_m,
    string_agg(
      CASE
        WHEN max_carriers > 0 THEN tech_group || ':' || CAST(max_carriers AS VARCHAR) || '×' || fmt_bw(max_per_bw_m)
        ELSE fmt_bw(max_total_bw_m)
      END,
      ' / ' ORDER BY tech_group
    ) AS cap_summary_label
  FROM stg_capacity_rat
  GROUP BY func_mode
),
unit_flags AS (
  SELECT
    r.*,
    COALESCE(ct.total_cap_m, 0) AS cap_m,
    COALESCE(ct.cap_summary_label, '') AS cap_summary_label,
    COALESCE(cr.cap_spec_raw, '') AS cap_spec_raw,
    (ct.func_mode IS NOT NULL) AS has_capacity_mode,
    (ct.func_mode IS NOT NULL) AS has_cap_entry,
    COALESCE(et.equip_type, '') AS mapped_equip_type,
    EXISTS (
      SELECT 1 FROM stg_bp_board_map bm
      WHERE bm.ne_id = r.ne_id AND bm.board_id = r.obj_id
    ) AS in_bp_pool,
    EXISTS (
      SELECT 1 FROM stg_ri_cable f
      WHERE f.ne_id = r.ne_id AND f.source_node = r.obj_id
    ) AS has_downlink_fiber,
    EXISTS (
      SELECT 1 FROM stg_ri_cable f
      WHERE f.ne_id = r.ne_id AND f.target_node = r.obj_id
    ) AS has_uplink_fiber
  FROM base_ru r
  LEFT JOIN cap_totals ct ON ct.func_mode = r.func_mode AND r.func_mode <> ''
  LEFT JOIN stg_capacity_raw cr ON cr.func_mode = r.func_mode AND r.func_mode <> ''
  LEFT JOIN stg_equip_type et ON et.hw_func = r.hw_func AND r.hw_func <> ''
)
SELECT
  u.*,
  (
    UPPER(u.mapped_equip_type) IN ('BBU', 'VBP', 'BBP', '基带板')
    OR (u.slot_no <> '' AND UPPER(u.mapped_equip_type) NOT IN ('VSW', '主控板', '电源', '风扇', 'FAN', 'PM', '非射频单板') AND (
      u.in_bp_pool
      OR u.has_downlink_fiber
      OR UPPER(u.obj_id) LIKE 'VBP%'
      OR UPPER(u.obj_id) LIKE 'BBP%'
      OR UPPER(u.device_name) LIKE '%VBP%'
      OR UPPER(u.device_name) LIKE '%BBP%'
    ))
    OR (u.in_bp_pool AND NOT u.has_uplink_fiber)
  ) AS is_board,
  (
    UPPER(u.mapped_equip_type) IN ('VSW', '主控板', '电源', '风扇', 'FAN', 'PM', '非射频单板')
    OR (
      u.slot_no <> ''
      AND UPPER(u.mapped_equip_type) NOT IN ('BBU', 'VBP', 'BBP', '基带板')
      AND NOT u.in_bp_pool
      AND NOT u.has_downlink_fiber
      AND NOT u.has_uplink_fiber
      AND UPPER(u.obj_id) NOT LIKE 'VBP%'
      AND UPPER(u.obj_id) NOT LIKE 'BBP%'
      AND UPPER(u.device_name) NOT LIKE '%VBP%'
      AND UPPER(u.device_name) NOT LIKE '%BBP%'
    )
  ) AS is_non_rf_shelf_card,
  CASE
    WHEN u.mapped_equip_type <> '' THEN
      CASE
        WHEN UPPER(u.mapped_equip_type) IN ('AAU', 'RRU', 'PB', 'PRRU') THEN UPPER(u.mapped_equip_type)
        ELSE u.mapped_equip_type
      END
    WHEN UPPER(u.obj_id) LIKE 'PB%' OR UPPER(u.device_name) LIKE '%PB%' OR UPPER(u.device_name) LIKE '%RHUB%' OR UPPER(u.user_label) LIKE '%PB%'
      THEN 'PB'
    WHEN UPPER(u.obj_id) LIKE 'PRRU%' OR UPPER(u.device_name) LIKE '%PRRU%' OR UPPER(u.device_name) LIKE '%QCELL%' OR UPPER(u.user_label) LIKE '%PRRU%' OR UPPER(u.user_label) LIKE '%室分头端%'
      THEN 'PRRU'
    WHEN UPPER(u.obj_id) LIKE 'AAU%' OR UPPER(u.device_name) LIKE '%AAU%' OR UPPER(u.device_name) LIKE '%A96%' OR UPPER(u.user_label) LIKE '%AAU%'
      THEN 'AAU'
    ELSE 'RRU'
  END AS rf_unit_type
FROM unit_flags u;

CREATE INDEX idx_stg_units_key ON stg_units (ne_id, obj_id);

-- 2.8 递归解析物理光路级联跳数 (hop_no) 与每个射频单元最终归属的物理基带板 (phy_board_id)
CREATE OR REPLACE TABLE stg_rf_phy_path AS
WITH RECURSIVE walk AS (
  SELECT
    f.ne_id,
    f.cable_id,
    f.source_node,
    f.target_node,
    f.source_node AS root_board_id,
    1 AS hop_no,
    f.source_node || '->' || f.target_node AS path_guard
  FROM stg_ri_cable f
  INNER JOIN stg_units b
    ON b.ne_id = f.ne_id AND b.obj_id = f.source_node AND b.is_board
  UNION ALL
  SELECT
    f.ne_id,
    f.cable_id,
    f.source_node,
    f.target_node,
    w.root_board_id,
    w.hop_no + 1 AS hop_no,
    w.path_guard || '->' || f.target_node AS path_guard
  FROM stg_ri_cable f
  INNER JOIN walk w
    ON w.ne_id = f.ne_id AND w.target_node = f.source_node
  WHERE w.hop_no < 8
    AND strpos(w.path_guard, '->' || f.target_node) = 0
)
SELECT
  ne_id,
  cable_id,
  source_node,
  target_node,
  root_board_id,
  hop_no
FROM walk
QUALIFY ROW_NUMBER() OVER (PARTITION BY ne_id, cable_id ORDER BY hop_no ASC) = 1;

CREATE OR REPLACE TABLE stg_rf_root_board AS
SELECT
  ne_id,
  target_node AS rf_id,
  MIN(hop_no) AS min_hop_no,
  ARG_MIN(root_board_id, hop_no) AS phy_board_id
FROM stg_rf_phy_path
GROUP BY ne_id, target_node;

CREATE INDEX idx_rf_root_board ON stg_rf_root_board (ne_id, rf_id);

-- 二次修正：若某个节点未通过 equip_type 显式映射且挂在 PB 下面，则归类为 PRRU
CREATE OR REPLACE TABLE stg_rf_units_norm AS
SELECT
  u.ne_id,
  u.ldn,
  u.obj_id AS rf_id,
  CASE
    WHEN u.mapped_equip_type = '' AND u.rf_unit_type = 'RRU' AND EXISTS (
      SELECT 1
      FROM stg_ri_cable f
      INNER JOIN stg_units parent_u
        ON parent_u.ne_id = f.ne_id AND parent_u.obj_id = f.source_node AND parent_u.rf_unit_type = 'PB'
      WHERE f.ne_id = u.ne_id AND f.target_node = u.obj_id
    ) THEN 'PRRU'
    ELSE u.rf_unit_type
  END AS unit_type,
  u.device_name,
  COALESCE(NULLIF(u.user_label, ''), u.obj_id) AS label,
  u.user_label,
  u.hw_func,
  u.func_mode,
  u.has_uplink_fiber,
  rb.phy_board_id,
  u._source_file,
  u._row_num
FROM stg_units u
LEFT JOIN stg_rf_root_board rb
  ON rb.ne_id = u.ne_id AND rb.rf_id = u.obj_id
WHERE NOT u.is_board AND NOT u.is_non_rf_shelf_card;

CREATE INDEX idx_rf_units_norm ON stg_rf_units_norm (ne_id, rf_id);

-- ============================================================================
-- 2.9 合并三制式载波表 (nrCell + fdd_lte_cp + nb_cp)
-- nrCell 使用 NRPhysicalCellDUId / NRCarrierId + CPList；fdd_lte_cp 使用 cid + cpId（同网元相同 cid 判定超级小区，cpId=0 为主小区）；nb_cp 使用 cid
-- ============================================================================
CREATE OR REPLACE TABLE stg_all_carriers AS
WITH union_raw AS (
  SELECT
    'NR' AS default_tech,
    subnet_id, meid, g_or_eNBId, tech, bw, cell_frequency, cell_frequencyBandList,
    cell_userLabel, NRPhysicalCellDUId, NRCarrierId, cid, cpId,
    EUtranCellFDDId, cellLocalId, cellId, cell_id,
    rru_key, bp_key, bp_slot, bp_name, cellPlmn, _source_file, _row_num
  FROM raw_nr_cell
  UNION ALL
  SELECT
    'FDL' AS default_tech,
    subnet_id, meid, g_or_eNBId, tech, bw, cell_frequency, cell_frequencyBandList,
    cell_userLabel, NRPhysicalCellDUId, NRCarrierId, cid, cpId,
    EUtranCellFDDId, cellLocalId, cellId, cell_id,
    rru_key, bp_key, bp_slot, bp_name, cellPlmn, _source_file, _row_num
  FROM raw_fdd_lte_cp
  UNION ALL
  SELECT
    'NB' AS default_tech,
    subnet_id, meid, g_or_eNBId, tech, bw, cell_frequency, cell_frequencyBandList,
    cell_userLabel, NRPhysicalCellDUId, NRCarrierId, cid, cpId,
    EUtranCellFDDId, cellLocalId, cellId, cell_id,
    rru_key, bp_key, bp_slot, bp_name, cellPlmn, _source_file, _row_num
  FROM raw_nb_cp
),
ne_fallback AS (
  -- 若某些载波表缺少 subnet_id，则在 meid 唯一时自动补齐所属子网
  SELECT meid, MIN(subnet_id) AS fallback_subnet_id
  FROM stg_ne
  GROUP BY meid
  HAVING COUNT(*) = 1
),
cleaned AS (
  SELECT
    COALESCE(NULLIF(norm_id(u.subnet_id), ''), nf.fallback_subnet_id, '') || '-' || norm_id(u.meid) AS ne_id,
    COALESCE(NULLIF(norm_id(u.subnet_id), ''), nf.fallback_subnet_id, '') AS subnet_id,
    norm_id(u.meid) AS meid,
    TRIM(COALESCE(u.g_or_eNBId, '')) AS g_or_enb_id,
    COALESCE(NULLIF(TRIM(u.tech), ''), u.default_tech) AS tech,
    norm_tech_group(u.tech, u.default_tech) AS tech_group,
    COALESCE(
      TRY_CAST(regexp_extract(TRIM(COALESCE(u.bw, '')), '([0-9]+(?:\.[0-9]+)?)', 1) AS DOUBLE),
      0
    ) AS bw_m,
    TRIM(COALESCE(u.cell_frequency, '')) AS cell_frequency,
    TRIM(COALESCE(u.cell_frequencyBandList, '')) AS freq_band,
    COALESCE(
      NULLIF(TRIM(u.cell_userLabel), ''),
      NULLIF(norm_id(u.cid), ''),
      NULLIF(norm_id(u.NRPhysicalCellDUId), ''),
      NULLIF(norm_id(u.EUtranCellFDDId), ''),
      NULLIF(norm_id(u.cellLocalId), ''),
      NULLIF(norm_id(u.cellId), ''),
      NULLIF(norm_id(u.cell_id), ''),
      u.default_tech || '_ROW_' || CAST(u._row_num AS VARCHAR)
    ) AS cell_user_label,
    -- FDD-LTE / NB 优先使用 cid；NR 优先使用 NRPhysicalCellDUId
    CASE
      WHEN u.default_tech IN ('FDL', 'NB') THEN
        COALESCE(
          NULLIF(norm_id(u.cid), ''),
          NULLIF(norm_id(u.NRPhysicalCellDUId), ''),
          NULLIF(norm_id(u.EUtranCellFDDId), ''),
          NULLIF(norm_id(u.cellLocalId), ''),
          NULLIF(norm_id(u.cellId), ''),
          NULLIF(norm_id(u.cell_id), ''),
          'ROW_' || CAST(u._row_num AS VARCHAR)
        )
      ELSE
        COALESCE(
          NULLIF(norm_id(u.NRPhysicalCellDUId), ''),
          NULLIF(norm_id(u.cid), ''),
          NULLIF(norm_id(u.EUtranCellFDDId), ''),
          NULLIF(norm_id(u.cellLocalId), ''),
          NULLIF(norm_id(u.cellId), ''),
          NULLIF(norm_id(u.cell_id), ''),
          'ROW_' || CAST(u._row_num AS VARCHAR)
        )
    END AS phys_cell_id,
    -- NR 通过 NRPhysicalCellDUId 归组超级小区；FDD-LTE 通过同网元下相同 cid 归组超级小区
    CASE
      WHEN u.default_tech = 'NR' AND NULLIF(norm_id(u.NRPhysicalCellDUId), '') IS NOT NULL
        THEN norm_id(u.NRPhysicalCellDUId)
      WHEN u.default_tech = 'FDL' AND NULLIF(norm_id(u.cid), '') IS NOT NULL
        THEN norm_id(u.cid)
      ELSE NULL
    END AS cell_super_key,
    -- fdd_lte_cp.cpId：从 0 开始，0 表示超级小区主小区，>0 表示辅小区
    CASE
      WHEN u.default_tech = 'FDL'
        THEN TRY_CAST(NULLIF(norm_id(u.cpId), '') AS INTEGER)
      ELSE NULL
    END AS fdl_cp_id,
    CASE
      WHEN u.default_tech IN ('FDL', 'NB') THEN ''
      ELSE NULLIF(norm_id(u.NRCarrierId), '')
    END AS carrier_id_nullable,
    TRIM(COALESCE(u.rru_key, '')) AS rru_key_raw,
    TRIM(COALESCE(u.bp_key, '')) AS bp_key,
    TRIM(COALESCE(u.bp_slot, '')) AS bp_slot,
    TRIM(COALESCE(u.bp_name, '')) AS bp_name,
    TRIM(COALESCE(u.cellPlmn, '')) AS cell_plmn,
    u._source_file,
    u._row_num
  FROM union_raw u
  LEFT JOIN ne_fallback nf ON nf.meid = norm_id(u.meid)
  WHERE norm_id(u.meid) <> ''
),
with_cp AS (
  SELECT
    c.*,
    COALESCE(c.carrier_id_nullable, '') AS carrier_id,
    cp.cp_cell_id,
    cp.cp_ldn,
    CASE
      WHEN c.tech_group = 'NR' THEN cp.cell_part_id
      WHEN c.tech_group = 'FDL' THEN c.fdl_cp_id
      ELSE NULL
    END AS cell_part_id,
    cp.cp_count_in_cell,
    cp.has_secondary_part AS nr_has_secondary_part,
    cp._source_file AS cp_source_file,
    cp._row_num AS cp_row_num
  FROM cleaned c
  LEFT JOIN stg_cp_list cp
    ON c.tech_group = 'NR'
   AND cp.ne_id = c.ne_id
   AND cp.cp_carrier_id = COALESCE(c.carrier_id_nullable, '')
   AND (cp.cp_cell_id = c.phys_cell_id OR c.cell_super_key IS NULL)
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY c.ne_id, c.tech_group, c._source_file, c._row_num
    ORDER BY CASE WHEN cp.cp_cell_id = c.phys_cell_id THEN 0 ELSE 1 END, cp.cell_part_id ASC NULLS LAST
  ) = 1
),
ranked AS (
  SELECT
    w.*,
    COALESCE(w.cp_cell_id, w.cell_super_key) AS eff_super_key,
    CASE
      WHEN COALESCE(w.cp_cell_id, w.cell_super_key) IS NOT NULL
        THEN GREATEST(
          COALESCE(w.cp_count_in_cell, 0),
          COUNT(*) OVER (PARTITION BY w.ne_id, w.tech_group, COALESCE(w.cp_cell_id, w.cell_super_key))
        )
      ELSE 1
    END AS carrier_cnt_in_cell,
    CASE
      WHEN w.tech_group = 'NR' THEN COALESCE(w.nr_has_secondary_part, FALSE)
      WHEN w.tech_group = 'FDL' AND w.cell_super_key IS NOT NULL
        THEN BOOL_OR(COALESCE(w.fdl_cp_id, 0) > 0) OVER (PARTITION BY w.ne_id, w.tech_group, w.cell_super_key)
      ELSE FALSE
    END AS has_secondary_part,
    FIRST_VALUE(w.cell_user_label) OVER (
      PARTITION BY w.ne_id, w.tech_group, COALESCE(w.cp_cell_id, w.cell_super_key, w.phys_cell_id)
      ORDER BY w.cell_part_id ASC NULLS LAST, TRY_CAST(w.carrier_id_nullable AS INTEGER) NULLS LAST, w.carrier_id_nullable, w._row_num
    ) AS super_base_label,
    ROW_NUMBER() OVER (
      PARTITION BY w.ne_id, w.tech_group, COALESCE(w.cp_cell_id, w.phys_cell_id)
      ORDER BY w.cell_part_id ASC NULLS LAST, TRY_CAST(w.carrier_id_nullable AS INTEGER) NULLS LAST, w.carrier_id_nullable, w._row_num
    ) AS carrier_seq
  FROM with_cp w
)
SELECT
  r.*,
  r.tech_group || '_' || COALESCE(r.cp_cell_id, r.phys_cell_id) || CASE WHEN r.carrier_id <> '' THEN '_C' || r.carrier_id ELSE '' END || '_' || CAST(r.carrier_seq AS VARCHAR) || '_' || CAST(r._row_num AS VARCHAR) AS cell_uid,
  CASE
    WHEN r.eff_super_key IS NOT NULL AND (r.carrier_cnt_in_cell > 1 OR COALESCE(r.has_secondary_part, FALSE))
      THEN r.tech_group || '_SC_' || r.eff_super_key
    ELSE NULL
  END AS super_cell_id,
  CASE
    WHEN r.eff_super_key IS NOT NULL AND (r.carrier_cnt_in_cell > 1 OR COALESCE(r.has_secondary_part, FALSE))
      THEN r.super_base_label || ' [' || r.tech || ' 超级小区 · ID=' || r.eff_super_key || ']'
    ELSE NULL
  END AS super_cell_name,
  CASE
    WHEN r.eff_super_key IS NOT NULL AND (r.carrier_cnt_in_cell > 1 OR COALESCE(r.has_secondary_part, FALSE)) THEN
      CASE
        WHEN r.cell_part_id IS NOT NULL THEN
          CASE WHEN r.cell_part_id = 0 THEN 'PRIMARY' ELSE 'SECONDARY' END
        WHEN r.carrier_seq = 1 THEN 'PRIMARY'
        ELSE 'SECONDARY'
      END
    ELSE 'NONE'
  END AS super_role
FROM ranked r;

CREATE INDEX idx_carriers_ne ON stg_all_carriers (ne_id, cell_uid);

-- 2.10 展开载波 -> 射频单元 M:N 桥接表 (拆分 rru_key 如 "206;211;216")
CREATE OR REPLACE TABLE stg_carrier_rf_bridge AS
SELECT DISTINCT
  c.ne_id,
  c.cell_uid,
  c.bw_m,
  c.tech,
  c.tech_group,
  c.phys_cell_id,
  c.carrier_id,
  c.cell_user_label,
  c.bp_key,
  COALESCE(
    NULLIF(regexp_extract(TRIM(rf_part), 'ReplaceableUnit=([^,;]+)', 1), ''),
    TRIM(rf_part)
  ) AS rf_id,
  c._source_file,
  c._row_num
FROM stg_all_carriers c,
UNNEST(string_split(COALESCE(c.rru_key_raw, ''), ';')) AS t(rf_part)
WHERE NULLIF(TRIM(rf_part), '') IS NOT NULL;

CREATE INDEX idx_carrier_rf_bridge_rf ON stg_carrier_rf_bridge (ne_id, rf_id);
CREATE INDEX idx_carrier_rf_bridge_cell ON stg_carrier_rf_bridge (ne_id, cell_uid);

-- ============================================================================
-- 3. BBU 单板与基带池按制式静态容量核算层（射频单元不做容量核查）
-- ============================================================================

-- 3.1 每个 BpPoolFunction 按制式的聚合支持能力 vs 已配置载波数与总带宽
CREATE OR REPLACE TABLE stg_bp_pool_rat_cap AS
WITH pool_cap_by_rat AS (
  SELECT
    bm.ne_id,
    bm.bp_key,
    cr.tech_group,
    SUM(cr.max_carriers) AS max_carriers,
    MAX(cr.max_per_bw_m) AS max_per_bw_m,
    ROUND(SUM(cr.max_total_bw_m), 4) AS max_total_bw_m
  FROM stg_bp_board_map bm
  INNER JOIN stg_units u
    ON u.ne_id = bm.ne_id AND u.obj_id = bm.board_id AND u.is_board
  INNER JOIN stg_capacity_rat cr
    ON cr.func_mode = u.func_mode
  GROUP BY bm.ne_id, bm.bp_key, cr.tech_group
),
pool_cfg_by_rat AS (
  SELECT
    ne_id,
    bp_key,
    tech_group,
    COUNT(*) AS cfg_carriers,
    ROUND(SUM(bw_m), 4) AS cfg_bw_m,
    MAX(bw_m) AS max_cfg_single_bw_m
  FROM stg_all_carriers
  WHERE bp_key <> ''
  GROUP BY ne_id, bp_key, tech_group
),
all_keys AS (
  SELECT ne_id, bp_key, tech_group FROM pool_cap_by_rat
  UNION
  SELECT ne_id, bp_key, tech_group FROM pool_cfg_by_rat
),
pool_has_mode_cap AS (
  SELECT DISTINCT ne_id, bp_key
  FROM pool_cap_by_rat
  WHERE tech_group <> 'ALL'
)
SELECT
  k.ne_id,
  k.bp_key,
  k.tech_group,
  COALESCE(cfg.cfg_carriers, 0) AS cfg_carriers,
  COALESCE(cfg.cfg_bw_m, 0) AS cfg_bw_m,
  COALESCE(cfg.max_cfg_single_bw_m, 0) AS max_cfg_single_bw_m,
  cap.max_carriers,
  cap.max_per_bw_m,
  cap.max_total_bw_m,
  CASE
    WHEN cap.max_carriers IS NOT NULL AND cap.max_carriers > 0
      THEN CAST(cap.max_carriers AS VARCHAR) || '×' || fmt_bw(cap.max_per_bw_m)
    WHEN cap.max_total_bw_m IS NOT NULL AND cap.max_total_bw_m > 0
      THEN fmt_bw(cap.max_total_bw_m)
    WHEN pmc.bp_key IS NOT NULL THEN '不支持'
    ELSE '未配置能力'
  END AS cap_spec_label,
  CASE
    WHEN pmc.bp_key IS NOT NULL AND COALESCE(cfg.cfg_carriers, 0) > 0 AND cap.tech_group IS NULL THEN TRUE
    WHEN cap.max_carriers IS NOT NULL AND cap.max_carriers > 0 AND COALESCE(cfg.cfg_carriers, 0) > cap.max_carriers THEN TRUE
    WHEN cap.max_total_bw_m IS NOT NULL AND cap.max_total_bw_m > 0 AND COALESCE(cfg.cfg_bw_m, 0) > cap.max_total_bw_m + 0.001 THEN TRUE
    WHEN cap.max_per_bw_m IS NOT NULL AND cap.max_per_bw_m > 0 AND COALESCE(cfg.max_cfg_single_bw_m, 0) > cap.max_per_bw_m + 0.001 THEN TRUE
    ELSE FALSE
  END AS is_over,
  CASE
    WHEN pmc.bp_key IS NOT NULL AND COALESCE(cfg.cfg_carriers, 0) > 0 AND cap.tech_group IS NULL THEN 1.5
    ELSE GREATEST(
      CASE WHEN cap.max_carriers IS NOT NULL AND cap.max_carriers > 0 THEN ROUND(COALESCE(cfg.cfg_carriers, 0) * 1.0 / cap.max_carriers, 4) ELSE 0 END,
      CASE WHEN cap.max_total_bw_m IS NOT NULL AND cap.max_total_bw_m > 0 THEN ROUND(COALESCE(cfg.cfg_bw_m, 0) / cap.max_total_bw_m, 4) ELSE 0 END
    )
  END AS ratio
FROM all_keys k
LEFT JOIN pool_cap_by_rat cap ON cap.ne_id = k.ne_id AND cap.bp_key = k.bp_key AND cap.tech_group = k.tech_group
LEFT JOIN pool_cfg_by_rat cfg ON cfg.ne_id = k.ne_id AND cfg.bp_key = k.bp_key AND cfg.tech_group = k.tech_group
LEFT JOIN pool_has_mode_cap pmc ON pmc.ne_id = k.ne_id AND pmc.bp_key = k.bp_key;

-- 3.2 每个 BpPoolFunction 汇总核算
CREATE OR REPLACE TABLE stg_bp_pool_cap AS
WITH bp_hw_cap AS (
  SELECT
    bm.ne_id,
    bm.bp_key,
    MAX(bm.ldn) AS ldn,
    MAX(bm.target_devices_raw) AS target_devices_raw,
    COUNT(DISTINCT bm.board_id) AS member_board_count,
    ROUND(COALESCE(SUM(u.cap_m), 0), 4) AS total_cap_m,
    list(bm.board_id ORDER BY TRY_CAST(u.slot_no AS INTEGER) NULLS LAST, bm.board_id) AS member_board_ids,
    string_agg(
      bm.board_id || COALESCE('(' || NULLIF(u.device_name, '') || CASE WHEN u.cap_m > 0 THEN ' ' || fmt_bw(u.cap_m) ELSE '' END || ')', ''),
      ' + ' ORDER BY TRY_CAST(u.slot_no AS INTEGER) NULLS LAST, bm.board_id
    ) AS member_desc,
    MAX(bm._source_file) AS _source_file,
    MIN(bm._row_num) AS _row_num
  FROM stg_bp_board_map bm
  LEFT JOIN stg_units u
    ON u.ne_id = bm.ne_id AND u.obj_id = bm.board_id
  GROUP BY bm.ne_id, bm.bp_key
),
bp_carrier_bw AS (
  SELECT
    ne_id,
    bp_key,
    COUNT(*) AS carrier_cnt,
    ROUND(COALESCE(SUM(bw_m), 0), 4) AS cfg_m
  FROM stg_all_carriers
  WHERE bp_key <> ''
  GROUP BY ne_id, bp_key
),
bp_rat_agg AS (
  SELECT
    ne_id,
    bp_key,
    BOOL_OR(is_over) AS any_rat_over,
    MAX(ratio) AS max_rat_ratio,
    string_agg(
      tech_group || ':' || CAST(cfg_carriers AS VARCHAR) || '载/' || fmt_bw(cfg_bw_m) || ' (限' || cap_spec_label || ')',
      ' ; ' ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech_group
    ) AS rat_summary_text,
    to_json(list(
      json_object(
        'tech', tech_group,
        'label', tech_group,
        'cfg_carriers', cfg_carriers,
        'cfg_bw_m', cfg_bw_m,
        'cfg_bw_label', fmt_bw(cfg_bw_m),
        'max_carriers', max_carriers,
        'max_per_bw_m', max_per_bw_m,
        'max_total_bw_m', max_total_bw_m,
        'cap_spec_label', cap_spec_label,
        'is_over', is_over,
        'ratio', ratio
      ) ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech_group
    )) AS rat_capacities_json
  FROM stg_bp_pool_rat_cap
  GROUP BY ne_id, bp_key
)
SELECT
  h.ne_id,
  h.bp_key,
  h.ldn,
  h.target_devices_raw,
  h.member_board_count,
  h.member_board_ids,
  h.member_desc,
  h.total_cap_m,
  COALESCE(cb.carrier_cnt, 0) AS carrier_cnt,
  COALESCE(cb.cfg_m, 0) AS cfg_m,
  CASE
    WHEN COALESCE(ra.any_rat_over, FALSE) THEN GREATEST(COALESCE(ra.max_rat_ratio, 1.01), 1.01)
    WHEN h.total_cap_m > 0 THEN ROUND(COALESCE(cb.cfg_m, 0) / h.total_cap_m, 4)
    ELSE COALESCE(ra.max_rat_ratio, 0)
  END AS cfg_ratio,
  COALESCE(ra.any_rat_over, h.total_cap_m > 0 AND COALESCE(cb.cfg_m, 0) > h.total_cap_m + 0.001) AS is_over,
  COALESCE(ra.rat_summary_text, '') AS rat_summary_text,
  COALESCE(ra.rat_capacities_json, json_array()) AS rat_capacities_json,
  h._source_file,
  h._row_num
FROM bp_hw_cap h
LEFT JOIN bp_carrier_bw cb ON cb.ne_id = h.ne_id AND cb.bp_key = h.bp_key
LEFT JOIN bp_rat_agg ra ON ra.ne_id = h.ne_id AND ra.bp_key = h.bp_key;

-- 3.3 每块 BBU 单板按制式的当前配置载波数/带宽 vs 单板支持能力
CREATE OR REPLACE TABLE stg_board_rat_cap AS
WITH board_cap_by_rat AS (
  SELECT
    u.ne_id,
    u.obj_id AS board_id,
    cr.tech_group,
    cr.max_carriers,
    cr.max_per_bw_m,
    cr.max_total_bw_m
  FROM stg_units u
  INNER JOIN stg_capacity_rat cr ON cr.func_mode = u.func_mode
  WHERE u.is_board
),
board_carriers_dedup AS (
  SELECT DISTINCT
    bm.ne_id,
    bm.board_id,
    c.cell_uid,
    c.tech_group,
    c.bw_m,
    (bm.member_board_count >= 2) AS is_pooled_carrier
  FROM stg_bp_board_map bm
  INNER JOIN stg_all_carriers c
    ON c.ne_id = bm.ne_id AND c.bp_key = bm.bp_key
),
board_cfg_by_rat AS (
  SELECT
    ne_id,
    board_id,
    tech_group,
    COUNT(*) AS cfg_carriers,
    ROUND(SUM(bw_m), 4) AS cfg_bw_m,
    MAX(bw_m) AS max_cfg_single_bw_m,
    BOOL_OR(is_pooled_carrier) AS is_pooled
  FROM board_carriers_dedup
  GROUP BY ne_id, board_id, tech_group
),
board_pool_rat_over AS (
  SELECT
    bm.ne_id,
    bm.board_id,
    prc.tech_group,
    BOOL_OR(prc.is_over) AS pool_rat_over,
    MAX(prc.ratio) AS pool_rat_ratio
  FROM stg_bp_board_map bm
  INNER JOIN stg_bp_pool_rat_cap prc
    ON prc.ne_id = bm.ne_id AND prc.bp_key = bm.bp_key
  GROUP BY bm.ne_id, bm.board_id, prc.tech_group
),
all_keys AS (
  SELECT ne_id, board_id, tech_group FROM board_cap_by_rat
  UNION
  SELECT ne_id, board_id, tech_group FROM board_cfg_by_rat
),
board_has_mode_cap AS (
  SELECT DISTINCT ne_id, board_id
  FROM board_cap_by_rat
  WHERE tech_group <> 'ALL'
)
SELECT
  k.ne_id,
  k.board_id,
  k.tech_group,
  COALESCE(cfg.cfg_carriers, 0) AS cfg_carriers,
  COALESCE(cfg.cfg_bw_m, 0) AS cfg_bw_m,
  cap.max_carriers,
  cap.max_per_bw_m,
  cap.max_total_bw_m,
  COALESCE(cfg.is_pooled, FALSE) AS is_pooled,
  CASE
    WHEN cap.max_carriers IS NOT NULL AND cap.max_carriers > 0
      THEN CAST(cap.max_carriers AS VARCHAR) || '×' || fmt_bw(cap.max_per_bw_m)
    WHEN cap.max_total_bw_m IS NOT NULL AND cap.max_total_bw_m > 0
      THEN fmt_bw(cap.max_total_bw_m)
    WHEN bmc.board_id IS NOT NULL THEN '不支持'
    ELSE '未配置能力'
  END AS cap_spec_label,
  -- 若为多板池承载，按基带池聚合能力判断是否超配；若为单板独立承载，按单板自身能力判断
  CASE
    WHEN COALESCE(cfg.is_pooled, FALSE) THEN COALESCE(pro.pool_rat_over, FALSE)
    WHEN bmc.board_id IS NOT NULL AND COALESCE(cfg.cfg_carriers, 0) > 0 AND cap.tech_group IS NULL THEN TRUE
    WHEN cap.max_carriers IS NOT NULL AND cap.max_carriers > 0 AND COALESCE(cfg.cfg_carriers, 0) > cap.max_carriers THEN TRUE
    WHEN cap.max_total_bw_m IS NOT NULL AND cap.max_total_bw_m > 0 AND COALESCE(cfg.cfg_bw_m, 0) > cap.max_total_bw_m + 0.001 THEN TRUE
    WHEN cap.max_per_bw_m IS NOT NULL AND cap.max_per_bw_m > 0 AND COALESCE(cfg.max_cfg_single_bw_m, 0) > cap.max_per_bw_m + 0.001 THEN TRUE
    ELSE FALSE
  END AS is_over,
  CASE
    WHEN COALESCE(cfg.is_pooled, FALSE) THEN COALESCE(pro.pool_rat_ratio, 0)
    WHEN bmc.board_id IS NOT NULL AND COALESCE(cfg.cfg_carriers, 0) > 0 AND cap.tech_group IS NULL THEN 1.5
    ELSE GREATEST(
      CASE WHEN cap.max_carriers IS NOT NULL AND cap.max_carriers > 0 THEN ROUND(COALESCE(cfg.cfg_carriers, 0) * 1.0 / cap.max_carriers, 4) ELSE 0 END,
      CASE WHEN cap.max_total_bw_m IS NOT NULL AND cap.max_total_bw_m > 0 THEN ROUND(COALESCE(cfg.cfg_bw_m, 0) / cap.max_total_bw_m, 4) ELSE 0 END
    )
  END AS ratio
FROM all_keys k
LEFT JOIN board_cap_by_rat cap ON cap.ne_id = k.ne_id AND cap.board_id = k.board_id AND cap.tech_group = k.tech_group
LEFT JOIN board_cfg_by_rat cfg ON cfg.ne_id = k.ne_id AND cfg.board_id = k.board_id AND cfg.tech_group = k.tech_group
LEFT JOIN board_pool_rat_over pro ON pro.ne_id = k.ne_id AND pro.board_id = k.board_id AND pro.tech_group = k.tech_group
LEFT JOIN board_has_mode_cap bmc ON bmc.ne_id = k.ne_id AND bmc.board_id = k.board_id;

-- 3.4 BBU 单板汇总表
CREATE OR REPLACE TABLE stg_board_cap AS
WITH board_primary_pool AS (
  SELECT
    bm.ne_id,
    bm.board_id,
    bm.bp_key AS canvas_pool_id
  FROM stg_bp_board_map bm
  WHERE bm.member_board_count >= 2
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY bm.ne_id, bm.board_id
    ORDER BY bm.member_board_count DESC, bm.bp_key ASC
  ) = 1
),
board_all_bps AS (
  SELECT
    bm.ne_id,
    bm.board_id,
    string_agg(bm.bp_key, ', ' ORDER BY bm.bp_key) AS bp_keys_text
  FROM stg_bp_board_map bm
  GROUP BY bm.ne_id, bm.board_id
),
board_rat_agg AS (
  SELECT
    ne_id,
    board_id,
    SUM(cfg_carriers) AS total_cfg_carriers,
    ROUND(SUM(cfg_bw_m), 4) AS total_cfg_bw_m,
    BOOL_OR(is_over) AS any_rat_over,
    MAX(ratio) AS max_rat_ratio,
    to_json(list(
      json_object(
        'tech', tech_group,
        'label', tech_group,
        'cfg_carriers', cfg_carriers,
        'cfg_bw_m', cfg_bw_m,
        'cfg_bw_label', fmt_bw(cfg_bw_m),
        'max_carriers', max_carriers,
        'max_per_bw_m', max_per_bw_m,
        'max_total_bw_m', max_total_bw_m,
        'cap_spec_label', cap_spec_label,
        'is_over', is_over,
        'ratio', ratio,
        'is_pooled', is_pooled
      ) ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech_group
    )) AS rat_capacities_json
  FROM stg_board_rat_cap
  GROUP BY ne_id, board_id
)
SELECT
  u.ne_id,
  u.obj_id AS board_id,
  u.ldn,
  pp.canvas_pool_id AS pool_id,
  COALESCE(ab.bp_keys_text, '未绑定基带资源') AS bp_keys_text,
  CASE WHEN u.slot_no <> '' THEN '槽位 ' || u.slot_no ELSE u.obj_id END AS slot_label,
  u.slot_no,
  u.device_name AS board_model,
  u.user_label,
  u.hw_func,
  u.func_mode,
  u.cap_spec_raw,
  u.cap_summary_label,
  u.cap_m,
  u.has_cap_entry,
  COALESCE(ra.total_cfg_carriers, 0) AS total_cfg_carriers,
  COALESCE(ra.total_cfg_bw_m, 0) AS cfg_m,
  CASE
    WHEN COALESCE(ra.any_rat_over, FALSE) THEN GREATEST(COALESCE(ra.max_rat_ratio, 1.01), 1.01)
    WHEN COALESCE(ra.max_rat_ratio, 0) > 0 THEN ra.max_rat_ratio
    WHEN u.cap_m > 0 THEN ROUND(COALESCE(ra.total_cfg_bw_m, 0) / u.cap_m, 4)
    ELSE 0
  END AS cfg_ratio,
  COALESCE(ra.any_rat_over, FALSE) AS is_over,
  COALESCE(ra.rat_capacities_json, json_array()) AS rat_capacities_json,
  u._source_file,
  u._row_num
FROM stg_units u
LEFT JOIN board_primary_pool pp ON pp.ne_id = u.ne_id AND pp.board_id = u.obj_id
LEFT JOIN board_all_bps ab ON ab.ne_id = u.ne_id AND ab.board_id = u.obj_id
LEFT JOIN board_rat_agg ra ON ra.ne_id = u.ne_id AND ra.board_id = u.obj_id
WHERE u.is_board;

-- 3.5 射频单元开通载波统计表（不进行容量核查，仅汇总开通的载波制式、带宽与数量）
CREATE OR REPLACE TABLE stg_rf_carriers_summary AS
WITH grouped AS (
  SELECT
    ne_id,
    rf_id,
    tech,
    tech_group,
    ROUND(bw_m, 4) AS bw_m,
    COUNT(DISTINCT cell_uid) AS carrier_cnt
  FROM stg_carrier_rf_bridge
  GROUP BY ne_id, rf_id, tech, tech_group, ROUND(bw_m, 4)
)
SELECT
  ne_id,
  rf_id,
  SUM(carrier_cnt) AS total_carriers,
  string_agg(
    tech || ' ' || fmt_bw(bw_m) || '×' || CAST(carrier_cnt AS VARCHAR),
    ' / ' ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech, bw_m DESC
  ) AS carriers_text,
  to_json(list(
    json_object(
      'tech', tech,
      'bw_m', bw_m,
      'bw_label', fmt_bw(bw_m),
      'count', carrier_cnt
    ) ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech, bw_m DESC
  )) AS carriers_summary_json
FROM grouped
GROUP BY ne_id, rf_id;

-- 3.6 载波逻辑基带板 vs 物理光口板交叉判定
CREATE OR REPLACE TABLE stg_carrier_resolved AS
WITH carrier_rf_agg AS (
  SELECT
    b.ne_id,
    b.cell_uid,
    to_json(list(b.rf_id ORDER BY b.rf_id)) AS rf_ids_json,
    COUNT(*) AS rf_cnt,
    MAX(r.phy_board_id) AS phy_board_id,
    COUNT(*) FILTER (WHERE ru.rf_id IS NULL) AS missing_rf_cnt
  FROM stg_carrier_rf_bridge b
  LEFT JOIN stg_rf_root_board r
    ON r.ne_id = b.ne_id AND r.rf_id = b.rf_id
  LEFT JOIN stg_rf_units_norm ru
    ON ru.ne_id = b.ne_id AND ru.rf_id = b.rf_id
  GROUP BY b.ne_id, b.cell_uid
)
SELECT
  c.*,
  COALESCE(ra.rf_ids_json, json_array()) AS rf_ids_json,
  COALESCE(ra.rf_cnt, 0) AS rf_cnt,
  COALESCE(ra.missing_rf_cnt, 0) AS missing_rf_cnt,
  COALESCE(ra.phy_board_id, '') AS phy_board_id,
  pc.member_board_ids AS ref_board_ids,
  COALESCE(pc.member_board_ids[1], '') AS primary_ref_board_id,
  CASE WHEN pc.member_board_count >= 2 THEN c.bp_key ELSE NULL END AS ref_pool_id,
  (pc.bp_key IS NULL AND c.bp_key <> '') AS is_bp_missing,
  CASE
    WHEN COALESCE(ra.phy_board_id, '') <> ''
     AND pc.member_board_ids IS NOT NULL
     AND NOT list_contains(pc.member_board_ids, ra.phy_board_id)
    THEN TRUE
    ELSE FALSE
  END AS is_cross_board
FROM stg_all_carriers c
LEFT JOIN carrier_rf_agg ra ON ra.ne_id = c.ne_id AND ra.cell_uid = c.cell_uid
LEFT JOIN stg_bp_pool_cap pc ON pc.ne_id = c.ne_id AND pc.bp_key = c.bp_key;

-- ============================================================================
-- 4. 静态核查规则 (@check) 与统计视图 (@view)
-- ============================================================================

-- @check id=chk_orphan_rf title="射频单元无 RiCable 上联光纤(孤立硬件)" level=ERROR
-- @export sheet="异常-孤立射频单元"
SELECT
  ne_id AS "网元键(子网-网元ID)",
  rf_id AS "对象标识",
  unit_type AS "识别类型",
  device_name AS "设备名称(型号)",
  label AS "用户定义信息",
  ldn AS "LDN",
  'ERROR' AS "核查级别",
  '在 RiCable 表中未找到该硬件的上联物理光口连接记录' AS "异常说明",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_rf_units_norm
WHERE NOT has_uplink_fiber;

-- @check id=chk_over_capacity title="BBU 基带资源按制式核查超支持能力上限" level=ERROR
-- @export sheet="异常-基带容量超配"
SELECT
  p.ne_id AS "网元键(子网-网元ID)",
  '基带资源(BpPoolFunction)' AS "对象类别",
  p.bp_key AS "对象标识",
  p.member_desc AS "设备组成",
  r.tech_group AS "超配制式",
  CAST(r.cfg_carriers AS VARCHAR) || '载 / ' || fmt_bw(r.cfg_bw_m) AS "已配置载波与带宽",
  r.cap_spec_label AS "支持能力上限",
  'ERROR' AS "核查级别",
  '该基带资源在 ' || r.tech_group || ' 制式下的已配置载波数或带宽超出 capacity 支持上限' AS "异常说明",
  p._source_file AS "来源文件",
  p._row_num AS "原始行号"
FROM stg_bp_pool_rat_cap r
INNER JOIN stg_bp_pool_cap p ON p.ne_id = r.ne_id AND p.bp_key = r.bp_key
WHERE r.is_over;

-- @check id=chk_cross_board_ref title="跨板基带槽位引用提示(正常配置)" level=INFO
-- @export sheet="提示-跨板基带引用"
SELECT
  cr.ne_id AS "网元键(子网-网元ID)",
  cr.tech AS "制式",
  cr.phys_cell_id AS "小区ID",
  cr.carrier_id AS "载波ID",
  cr.cell_user_label AS "小区名称",
  fmt_bw(cr.bw_m) AS "带宽",
  cr.bp_key AS "引用基带资源(bp_key)",
  cr.bp_slot AS "引用槽位(bp_slot)",
  cr.phy_board_id AS "物理光口归属板",
  'INFO' AS "核查级别",
  '物理光口连在 ' || cr.phy_board_id || '，逻辑基带跨板引用槽位 [' || COALESCE(NULLIF(cr.bp_slot, ''), cr.primary_ref_board_id) || '] (' || cr.bp_key || ')，属正常配置' AS "配置说明",
  cr._source_file AS "来源文件",
  cr._row_num AS "原始行号"
FROM stg_carrier_resolved cr
WHERE cr.is_cross_board;

-- @check id=chk_missing_ref title="载波或基带池引用对象在 ReplaceableUnit 中缺失" level=ERROR
-- @export sheet="异常-引用对象缺失"
SELECT
  cr.ne_id AS "网元键(子网-网元ID)",
  '载波->BpPoolFunction' AS "引用关系",
  cr.cell_user_label || ' (C' || cr.carrier_id || ')' AS "源对象",
  cr.bp_key AS "缺失目标标识",
  'ERROR' AS "核查级别",
  '载波 bp_key 在 BpPoolFunction 表中未找到匹配对象' AS "异常说明",
  cr._source_file AS "来源文件",
  cr._row_num AS "原始行号"
FROM stg_carrier_resolved cr
WHERE cr.is_bp_missing
UNION ALL
SELECT
  b.ne_id AS "网元键(子网-网元ID)",
  '载波->ReplaceableUnit(RRU)' AS "引用关系",
  b.cell_user_label || ' (C' || b.carrier_id || ')' AS "源对象",
  b.rf_id AS "缺失目标标识",
  'ERROR' AS "核查级别",
  '载波 rru_key 拆分后的对象标识在 ReplaceableUnit 中不存在' AS "异常说明",
  b._source_file AS "来源文件",
  b._row_num AS "原始行号"
FROM stg_carrier_rf_bridge b
LEFT JOIN stg_units u ON u.ne_id = b.ne_id AND u.obj_id = b.rf_id
WHERE u.obj_id IS NULL;

-- @check id=chk_missing_capacity title="BBU基带板未在 capacity 表配置支持能力" level=WARN
-- @export sheet="预警-基带能力缺失"
SELECT
  ne_id AS "网元键(子网-网元ID)",
  board_id AS "对象标识",
  board_model AS "设备名称(型号)",
  COALESCE(NULLIF(func_mode, ''), '—') AS "设备功能模式",
  'WARN' AS "核查级别",
  '该基带板的设备功能模式未在 capacity 表中配置支持能力' AS "核查说明",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_board_cap
WHERE NOT has_cap_entry;

-- @view id=view_capacity_check title="容量核查"
-- @export sheet="容量核查"
WITH RECURSIVE valid_multi_pools AS (
  -- 仅将包含 2 块及以上有效基带板的 BpPoolFunction 视为多板基带池
  SELECT bm.ne_id, bm.bp_key
  FROM stg_bp_board_map bm
  INNER JOIN stg_board_cap b
    ON b.ne_id = bm.ne_id AND b.board_id = bm.board_id
  GROUP BY bm.ne_id, bm.bp_key
  HAVING COUNT(DISTINCT bm.board_id) >= 2
),
multi_pool_edges AS (
  -- 同一个多板基带池内任意两块基带板建立算力共享连通边
  SELECT DISTINCT
    bm1.ne_id,
    bm1.board_id AS src_board,
    bm2.board_id AS dst_board
  FROM valid_multi_pools vp
  INNER JOIN stg_bp_board_map bm1
    ON bm1.ne_id = vp.ne_id AND bm1.bp_key = vp.bp_key
  INNER JOIN stg_bp_board_map bm2
    ON bm2.ne_id = vp.ne_id AND bm2.bp_key = vp.bp_key
  INNER JOIN stg_board_cap b1
    ON b1.ne_id = bm1.ne_id AND b1.board_id = bm1.board_id
  INNER JOIN stg_board_cap b2
    ON b2.ne_id = bm2.ne_id AND b2.board_id = bm2.board_id
),
pool_reach AS (
  SELECT ne_id, src_board AS start_board, dst_board AS cur_board
  FROM multi_pool_edges
  UNION
  SELECT r.ne_id, r.start_board, e.dst_board
  FROM pool_reach r
  INNER JOIN multi_pool_edges e
    ON e.ne_id = r.ne_id AND e.src_board = r.cur_board
),
board_pool_comp AS (
  -- 参与多板基带池的基带板按连通分量合并为同一算力组（异构多板池不再拆散重复扣减）
  SELECT
    ne_id,
    start_board AS board_id,
    'POOL:' || MIN(cur_board) AS comp_id
  FROM pool_reach
  GROUP BY ne_id, start_board
),
board_with_group AS (
  -- 独立单板按 (网元, 型号, 功能模式) 合并；多板基带池按连通算力池整体聚合
  SELECT
    b.ne_id,
    n.meid,
    b.board_id,
    b.board_model,
    b.func_mode,
    b.has_cap_entry,
    (pc.comp_id IS NOT NULL) AS is_pool_group,
    COALESCE(pc.comp_id, 'SINGLE:' || b.board_model || '|' || b.func_mode) AS group_key
  FROM stg_board_cap b
  LEFT JOIN stg_ne n ON n.ne_id = b.ne_id
  LEFT JOIN board_pool_comp pc
    ON pc.ne_id = b.ne_id AND pc.board_id = b.board_id
),
group_pool_bp_names AS (
  SELECT
    g.ne_id,
    g.group_key,
    string_agg(DISTINCT vp.bp_key, ',' ORDER BY vp.bp_key) AS pool_bp_names
  FROM board_with_group g
  INNER JOIN stg_bp_board_map bm
    ON bm.ne_id = g.ne_id AND bm.board_id = g.board_id
  INNER JOIN valid_multi_pools vp
    ON vp.ne_id = bm.ne_id AND vp.bp_key = bm.bp_key
  WHERE g.is_pool_group
  GROUP BY g.ne_id, g.group_key
),
group_model_parts AS (
  SELECT
    ne_id,
    group_key,
    board_model,
    COUNT(*) AS model_cnt
  FROM board_with_group
  GROUP BY ne_id, group_key, board_model
),
group_model_label AS (
  SELECT
    ne_id,
    group_key,
    COUNT(*) AS distinct_model_cnt,
    string_agg(
      CASE
        WHEN model_cnt > 1 THEN board_model || '×' || CAST(model_cnt AS VARCHAR)
        ELSE board_model
      END,
      ' + ' ORDER BY board_model
    ) AS multi_model_text,
    MIN(board_model) AS single_model_text
  FROM group_model_parts
  GROUP BY ne_id, group_key
),
board_groups AS (
  SELECT
    g.ne_id,
    MAX(g.meid) AS meid,
    g.group_key,
    BOOL_OR(g.is_pool_group) AS is_pool_group,
    BOOL_OR(g.has_cap_entry) AS any_has_cap_entry,
    COUNT(*) AS board_cnt,
    COUNT(DISTINCT g.func_mode) AS distinct_mode_cnt,
    MIN(g.func_mode) AS single_func_mode,
    list(g.board_id ORDER BY g.board_id) AS group_board_ids,
    CASE
      WHEN BOOL_OR(g.is_pool_group) THEN
        (CASE WHEN MAX(ml.distinct_model_cnt) = 1 THEN MAX(ml.single_model_text) ELSE MAX(ml.multi_model_text) END)
        || COALESCE(' (基带池 ' || NULLIF(MAX(pn.pool_bp_names), '') || ')', ' (多板基带池)')
      ELSE MAX(ml.single_model_text)
    END AS display_model
  FROM board_with_group g
  LEFT JOIN group_model_label ml ON ml.ne_id = g.ne_id AND ml.group_key = g.group_key
  LEFT JOIN group_pool_bp_names pn ON pn.ne_id = g.ne_id AND pn.group_key = g.group_key
  GROUP BY g.ne_id, g.group_key
),
mode_cap_text AS (
  SELECT
    func_mode,
    string_agg(
      CASE
        WHEN max_carriers > 0
          THEN tech_group || ' ' || fmt_bw(max_per_bw_m) || ' ' || CAST(max_carriers AS VARCHAR)
        ELSE tech_group || ' ' || fmt_bw(max_total_bw_m)
      END,
      '; ' ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech_group
    ) AS cap_text
  FROM stg_capacity_rat
  GROUP BY func_mode
),
group_member_cap_parts AS (
  SELECT
    g.ne_id,
    g.group_key,
    g.board_model,
    g.func_mode,
    COUNT(*) AS cnt,
    COALESCE(mc.cap_text, '未配置能力') AS cap_text
  FROM board_with_group g
  LEFT JOIN mode_cap_text mc ON mc.func_mode = g.func_mode AND g.func_mode <> ''
  GROUP BY g.ne_id, g.group_key, g.board_model, g.func_mode, mc.cap_text
),
group_member_cap_agg AS (
  SELECT
    ne_id,
    group_key,
    string_agg(
      board_model || CASE WHEN cnt > 1 THEN '×' || CAST(cnt AS VARCHAR) ELSE '' END || '[' || cap_text || ']',
      ' + ' ORDER BY board_model, func_mode
    ) AS multi_cap_text
  FROM group_member_cap_parts
  GROUP BY ne_id, group_key
),
group_single_cap_text AS (
  SELECT
    bg.ne_id,
    bg.group_key,
    CASE
      WHEN NOT bg.is_pool_group OR bg.distinct_mode_cnt = 1 THEN mc.cap_text
      ELSE mca.multi_cap_text
    END AS single_cap_text
  FROM board_groups bg
  LEFT JOIN mode_cap_text mc
    ON mc.func_mode = bg.single_func_mode AND bg.single_func_mode <> ''
  LEFT JOIN group_member_cap_agg mca
    ON mca.ne_id = bg.ne_id AND mca.group_key = bg.group_key
),
group_cap_rat AS (
  -- 组内所有基带板按制式逐板累加，多板异构基带池总容量等于池内各板能力之和
  SELECT
    g.ne_id,
    g.group_key,
    cr.tech_group,
    SUM(cr.max_carriers) AS total_carriers,
    MIN(cr.max_per_bw_m) AS min_per_bw_m,
    MAX(cr.max_per_bw_m) AS max_per_bw_m,
    ROUND(SUM(cr.max_total_bw_m), 4) AS total_bw_m
  FROM board_with_group g
  INNER JOIN stg_capacity_rat cr
    ON cr.func_mode = g.func_mode AND g.func_mode <> ''
  GROUP BY g.ne_id, g.group_key, cr.tech_group
),
group_total_cap_text AS (
  SELECT
    ne_id,
    group_key,
    string_agg(
      CASE
        WHEN total_carriers > 0 AND ABS(max_per_bw_m - min_per_bw_m) < 0.001
          THEN tech_group || ' ' || fmt_bw(max_per_bw_m) || ' ' || CAST(total_carriers AS VARCHAR)
        WHEN total_carriers > 0
          THEN tech_group || ' ' || fmt_bw(total_bw_m) || ' (' || CAST(total_carriers AS VARCHAR) || '载)'
        ELSE tech_group || ' ' || fmt_bw(total_bw_m)
      END,
      '; ' ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech_group
    ) AS total_cap_text
  FROM group_cap_rat
  GROUP BY ne_id, group_key
),
group_used_carriers_dedup AS (
  -- 按 (ne_id, group_key, cell_uid) 去重，多板基带池载波仅计入该池一行一次
  SELECT DISTINCT
    bg.ne_id,
    bg.group_key,
    c.cell_uid,
    c.tech,
    c.tech_group,
    ROUND(c.bw_m, 4) AS bw_m
  FROM board_groups bg
  INNER JOIN stg_bp_board_map bm
    ON bm.ne_id = bg.ne_id AND list_contains(bg.group_board_ids, bm.board_id)
  INNER JOIN stg_all_carriers c
    ON c.ne_id = bm.ne_id AND c.bp_key = bm.bp_key
),
group_used_text AS (
  SELECT
    ne_id,
    group_key,
    string_agg(
      tech || ' ' || fmt_bw(bw_m) || ' ' || CAST(cnt AS VARCHAR),
      '; ' ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech, bw_m DESC
    ) AS used_text
  FROM (
    SELECT
      ne_id, group_key, tech, tech_group, bw_m,
      COUNT(*) AS cnt
    FROM group_used_carriers_dedup
    GROUP BY ne_id, group_key, tech, tech_group, bw_m
  ) sub
  GROUP BY ne_id, group_key
),
group_used_by_rat AS (
  SELECT
    ne_id,
    group_key,
    tech_group,
    COUNT(*) AS used_carriers,
    ROUND(SUM(bw_m), 4) AS used_bw_m
  FROM group_used_carriers_dedup
  GROUP BY ne_id, group_key, tech_group
),
group_rem_keys AS (
  SELECT ne_id, group_key, tech_group FROM group_cap_rat
  UNION
  SELECT ne_id, group_key, tech_group FROM group_used_by_rat
),
group_rem_text AS (
  SELECT
    k.ne_id,
    k.group_key,
    string_agg(
      CASE
        WHEN cap.tech_group IS NULL THEN
          k.tech_group || ' 超配 -' || CAST(COALESCE(u.used_carriers, 0) AS VARCHAR) || '载/-' || fmt_bw(COALESCE(u.used_bw_m, 0))
        WHEN cap.total_carriers > 0 AND (cap.total_carriers - COALESCE(u.used_carriers, 0) < 0 OR cap.total_bw_m - COALESCE(u.used_bw_m, 0) < -0.001) THEN
          k.tech_group || ' 超配 ' || CAST(cap.total_carriers - COALESCE(u.used_carriers, 0) AS VARCHAR) || '载/' || fmt_bw(ROUND(cap.total_bw_m - COALESCE(u.used_bw_m, 0), 4))
        WHEN cap.total_carriers = 0 AND cap.total_bw_m - COALESCE(u.used_bw_m, 0) < -0.001 THEN
          k.tech_group || ' 超配 ' || fmt_bw(ROUND(cap.total_bw_m - COALESCE(u.used_bw_m, 0), 4))
        WHEN cap.total_carriers > 0 AND ABS(cap.max_per_bw_m - cap.min_per_bw_m) < 0.001 THEN
          k.tech_group || ' ' || fmt_bw(cap.max_per_bw_m) || ' 剩' || CAST(cap.total_carriers - COALESCE(u.used_carriers, 0) AS VARCHAR) || ' (' || fmt_bw(ROUND(cap.total_bw_m - COALESCE(u.used_bw_m, 0), 4)) || ')'
        WHEN cap.total_carriers > 0 THEN
          k.tech_group || ' 剩' || CAST(cap.total_carriers - COALESCE(u.used_carriers, 0) AS VARCHAR) || '载 (' || fmt_bw(ROUND(cap.total_bw_m - COALESCE(u.used_bw_m, 0), 4)) || ')'
        ELSE
          k.tech_group || ' 剩' || fmt_bw(ROUND(cap.total_bw_m - COALESCE(u.used_bw_m, 0), 4))
      END,
      '; ' ORDER BY CASE k.tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, k.tech_group
    ) AS rem_text
  FROM group_rem_keys k
  LEFT JOIN group_cap_rat cap
    ON cap.ne_id = k.ne_id AND cap.group_key = k.group_key AND cap.tech_group = k.tech_group
  LEFT JOIN group_used_by_rat u
    ON u.ne_id = k.ne_id AND u.group_key = k.group_key AND u.tech_group = k.tech_group
  GROUP BY k.ne_id, k.group_key
)
SELECT
  bg.ne_id AS _ne_id,
  COALESCE(NULLIF(bg.meid, ''), bg.ne_id) AS "网元id",
  bg.display_model AS "基带板型号",
  COALESCE(sct.single_cap_text, '未配置能力') AS "支持能力",
  bg.board_cnt AS "个数",
  COALESCE(tct.total_cap_text, '未配置能力') AS "总容量",
  COALESCE(ut.used_text, '未开通') AS "已开通",
  CASE
    WHEN NOT bg.any_has_cap_entry THEN '未配置能力'
    ELSE COALESCE(rt.rem_text, '未配置能力')
  END AS "剩余容量"
FROM board_groups bg
LEFT JOIN group_single_cap_text sct
  ON sct.ne_id = bg.ne_id AND sct.group_key = bg.group_key
LEFT JOIN group_total_cap_text tct
  ON tct.ne_id = bg.ne_id AND tct.group_key = bg.group_key
LEFT JOIN group_used_text ut
  ON ut.ne_id = bg.ne_id AND ut.group_key = bg.group_key
LEFT JOIN group_rem_text rt
  ON rt.ne_id = bg.ne_id AND rt.group_key = bg.group_key
ORDER BY bg.ne_id, bg.is_pool_group DESC, bg.display_model;

-- @view id=stat_itbbu_ne_summary title="IT-BBU 网元多制式配置汇总"
-- @export sheet="网元配置汇总"
SELECT
  n.ne_id AS "网元键(子网-网元ID)",
  n.subnet_id AS "子网",
  n.meid AS "网元ID",
  n.ne_name AS "网元名称",
  n.ne_type AS "网元类型",
  (SELECT COUNT(*) FROM stg_board_cap b WHERE b.ne_id = n.ne_id) AS "基带板数",
  (SELECT COUNT(*) FROM stg_bp_pool_cap p WHERE p.ne_id = n.ne_id) AS "基带资源数",
  (SELECT COUNT(*) FROM stg_sectors s WHERE s.ne_id = n.ne_id) AS "扇区数",
  (SELECT COUNT(*) FROM stg_rf_units_norm r WHERE r.ne_id = n.ne_id) AS "射频单元数",
  (SELECT COUNT(*) FROM stg_all_carriers c WHERE c.ne_id = n.ne_id AND c.tech_group = 'NR') AS "NR载波数",
  (SELECT COUNT(*) FROM stg_all_carriers c WHERE c.ne_id = n.ne_id AND c.tech_group = 'FDL') AS "FDD-LTE载波数",
  (SELECT COUNT(*) FROM stg_all_carriers c WHERE c.ne_id = n.ne_id AND c.tech_group = 'NB') AS "NB-IoT载波数",
  (SELECT COUNT(*) FROM stg_carrier_resolved cr WHERE cr.ne_id = n.ne_id AND cr.is_cross_board) AS "跨板基带载波数"
FROM stg_ne n
ORDER BY n.ne_id;

-- @view id=stat_itbbu_bp_pool title="基带资源(BpPoolFunction)按制式静态容量核算"
-- @export sheet="基带资源容量核算"
SELECT
  ne_id AS "网元键(子网-网元ID)",
  bp_key AS "基带资源标识",
  CASE WHEN member_board_count >= 2 THEN '多板基带池' ELSE '单板基带资源' END AS "资源形态",
  member_desc AS "目的设备组成",
  carrier_cnt AS "承载载波数",
  rat_summary_text AS "分制式载波与能力对比",
  CASE
    WHEN is_over THEN '超配异常'
    WHEN cfg_ratio >= 0.85 THEN '高占用'
    ELSE '正常'
  END AS "核查状态",
  ldn AS "LDN",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_bp_pool_cap
ORDER BY ne_id, bp_key;

-- @view id=stat_itbbu_carrier_detail title="多制式载波与硬件映射明细"
-- @export sheet="载波硬件映射明细"
SELECT
  ne_id AS "网元键(子网-网元ID)",
  tech AS "制式",
  g_or_enb_id AS "gNB/eNB ID",
  phys_cell_id AS "小区ID",
  COALESCE(NULLIF(carrier_id, ''), '—') AS "载波ID",
  CASE
    WHEN cell_part_id IS NOT NULL AND super_cell_id IS NOT NULL
      THEN CAST(cell_part_id AS VARCHAR) || CASE WHEN cell_part_id = 0 THEN ' (主)' ELSE ' (辅)' END
    WHEN cell_part_id IS NOT NULL
      THEN CAST(cell_part_id AS VARCHAR)
    ELSE '—'
  END AS "小区部分标识",
  cell_user_label AS "小区名称",
  CASE WHEN super_cell_id IS NOT NULL THEN '超级小区(' || super_role || ')' ELSE '普通小区' END AS "超级小区形态",
  fmt_bw(bw_m) AS "带宽",
  freq_band AS "频段",
  cell_frequency AS "频点",
  bp_key AS "基带资源(bp_key)",
  bp_slot AS "引用槽位",
  bp_name AS "引用单板型号",
  phy_board_id AS "物理光口板",
  CASE WHEN is_cross_board THEN '跨板槽位' ELSE '同板/同池' END AS "基带槽位关系",
  rru_key_raw AS "引用射频(rru_key)",
  cell_plmn AS "PLMN",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_carrier_resolved
ORDER BY ne_id, tech_group, phys_cell_id, carrier_id;

-- ============================================================================
-- 5. 物化 6 张固定名称的前端展示契约视图（v_ui_*）
-- ============================================================================

-- 5.1 v_ui_ne_list（含网元类型，移除扇区对象列表列）
CREATE OR REPLACE TABLE v_ui_ne_list AS
SELECT
  n.ne_id,
  json_object(
    '子网', n.subnet_id,
    '网元ID', n.meid,
    '网元名称', n.ne_name,
    '网元类型', n.ne_type,
    '基带板数', (SELECT COUNT(*) FROM stg_board_cap b WHERE b.ne_id = n.ne_id),
    '基带资源数', (SELECT COUNT(*) FROM stg_bp_pool_cap p WHERE p.ne_id = n.ne_id),
    '扇区数', (SELECT COUNT(*) FROM stg_sectors s WHERE s.ne_id = n.ne_id),
    '射频单元数', (SELECT COUNT(*) FROM stg_rf_units_norm r WHERE r.ne_id = n.ne_id),
    '载波总数', (SELECT COUNT(*) FROM stg_all_carriers c WHERE c.ne_id = n.ne_id),
    '制式分布', COALESCE(
      (SELECT string_agg(tech || ':' || CAST(cnt AS VARCHAR), ' / ' ORDER BY tech)
       FROM (SELECT tech, COUNT(*) AS cnt FROM stg_all_carriers c WHERE c.ne_id = n.ne_id GROUP BY tech)),
      '无载波'
    ),
    '核查ERROR数', (
      (SELECT COUNT(*) FROM stg_rf_units_norm r WHERE r.ne_id = n.ne_id AND NOT r.has_uplink_fiber) +
      (SELECT COUNT(*) FROM stg_bp_pool_rat_cap pr WHERE pr.ne_id = n.ne_id AND pr.is_over) +
      (SELECT COUNT(*) FROM stg_carrier_resolved cr WHERE cr.ne_id = n.ne_id AND cr.is_bp_missing)
    ),
    '跨板基带数', (SELECT COUNT(*) FROM stg_carrier_resolved cr WHERE cr.ne_id = n.ne_id AND cr.is_cross_board)
  ) AS ext_json
FROM stg_ne n
ORDER BY n.ne_id;

-- 5.2 v_ui_pools
CREATE OR REPLACE TABLE v_ui_pools AS
SELECT
  p.ne_id,
  p.bp_key AS pool_id,
  p.bp_key || CASE WHEN p.member_board_count >= 2 THEN ' (多板基带池)' ELSE ' (单板基带资源)' END AS pool_name,
  fmt_bw(p.total_cap_m) AS total_capacity,
  fmt_bw(p.cfg_m) AS configured_capacity,
  p.cfg_ratio AS configured_ratio,
  CASE
    WHEN p.is_over THEN json_array(
      json_object(
        'check_id', 'chk_over_capacity',
        'level', 'ERROR',
        'title', '基带资源按制式核查超配',
        'detail', COALESCE(NULLIF(p.rat_summary_text, ''), '已配置载波数或带宽超出聚合支持能力上限')
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', p._source_file, 'row', p._row_num)) AS trace_json,
  json_object(
    'LDN', p.ldn,
    '资源形态', CASE WHEN p.member_board_count >= 2 THEN '多板基带池' ELSE '单板基带资源' END,
    '目的设备', p.target_devices_raw,
    '成员板明细', p.member_desc,
    '承载载波数', p.carrier_cnt,
    '分制式容量对比', COALESCE(NULLIF(p.rat_summary_text, ''), '—'),
    'member_board_ids', p.member_board_ids,
    'rat_capacities', p.rat_capacities_json
  ) AS ext_json
FROM stg_bp_pool_cap p;

-- 5.3 v_ui_boards
CREATE OR REPLACE TABLE v_ui_boards AS
WITH board_ports AS (
  SELECT
    f.ne_id,
    f.source_node AS board_id,
    to_json(list(
      json_object(
        'port_id', f.source_node || ':' || f.source_port_no,
        'port_no', f.source_port_no,
        'direction', 'OUT',
        'config_status', 'CONNECTED',
        'config_rate', ''
      ) ORDER BY f.source_port_no
    )) AS ports_json
  FROM (
    SELECT DISTINCT ne_id, source_node, source_port_no
    FROM stg_ri_cable
  ) f
  GROUP BY f.ne_id, f.source_node
)
SELECT
  b.ne_id,
  b.board_id,
  b.pool_id,
  b.slot_label,
  b.board_model,
  COALESCE(NULLIF(b.cap_summary_label, ''), fmt_bw(b.cap_m)) AS capacity_label,
  CAST(b.total_cfg_carriers AS VARCHAR) || '载/' || fmt_bw(b.cfg_m) AS configured_capacity,
  b.cfg_ratio AS configured_ratio,
  COALESCE(bp.ports_json, json_array()) AS ports_json,
  CASE
    WHEN b.is_over THEN json_array(
      json_object(
        'check_id', 'chk_over_capacity',
        'level', 'ERROR',
        'title', '单板按制式核查超能力上限',
        'detail', '存在制式的已配置载波数或带宽超出设备功能模式 "' || COALESCE(NULLIF(b.func_mode, ''), b.board_model) || '" 的支持能力'
      )
    )
    WHEN NOT b.has_cap_entry THEN json_array(
      json_object(
        'check_id', 'chk_missing_capacity',
        'level', 'WARN',
        'title', '缺少单板支持能力配置',
        'detail', '设备功能模式 "' || COALESCE(NULLIF(b.func_mode, ''), '空') || '" 未在 capacity 表中配置支持能力'
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', b._source_file, 'row', b._row_num)) AS trace_json,
  json_object(
    'LDN', b.ldn,
    '对象标识', b.board_id,
    '设备名称', b.board_model,
    '硬件功能', COALESCE(NULLIF(b.hw_func, ''), '—'),
    '设备功能模式', COALESCE(NULLIF(b.func_mode, ''), '—'),
    '支持能力定义', COALESCE(NULLIF(b.cap_spec_raw, ''), COALESCE(NULLIF(b.cap_summary_label, ''), '—')),
    '用户定义信息', COALESCE(NULLIF(b.user_label, ''), '—'),
    '槽位编号', COALESCE(NULLIF(b.slot_no, ''), '—'),
    '关联基带资源(BpPoolFunction)', b.bp_keys_text,
    'rat_capacities', b.rat_capacities_json
  ) AS ext_json
FROM stg_board_cap b
LEFT JOIN board_ports bp ON bp.ne_id = b.ne_id AND bp.board_id = b.board_id;

-- 5.4 v_ui_rf_units（射频单元不进行容量核查，仅展示开通载波制式、带宽与数量）
CREATE OR REPLACE TABLE v_ui_rf_units AS
WITH rf_ports_raw AS (
  SELECT DISTINCT
    f.ne_id,
    f.target_node AS rf_id,
    'IN' AS direction,
    f.target_port_no AS port_no,
    f.target_node || ':' || f.target_port_no AS port_id,
    'CONNECTED' AS config_status
  FROM stg_ri_cable f
  UNION ALL
  SELECT DISTINCT
    f.ne_id,
    f.source_node AS rf_id,
    'OUT' AS direction,
    f.source_port_no AS port_no,
    f.source_node || ':' || f.source_port_no AS port_id,
    'CONNECTED' AS config_status
  FROM stg_ri_cable f
  INNER JOIN stg_rf_units_norm r ON r.ne_id = f.ne_id AND r.rf_id = f.source_node
),
rf_ports_agg AS (
  SELECT
    ne_id,
    rf_id,
    to_json(list(
      json_object(
        'port_id', port_id,
        'port_no', port_no,
        'direction', direction,
        'config_status', config_status,
        'config_rate', ''
      ) ORDER BY direction, port_no
    )) AS ports_json
  FROM rf_ports_raw
  GROUP BY ne_id, rf_id
)
SELECT
  r.ne_id,
  r.rf_id,
  r.unit_type,
  r.label,
  r.device_name AS capability_label,
  COALESCE(cs.carriers_text, '未开通载波') AS configured_capacity,
  0.0 AS configured_ratio,
  COALESCE(rp.ports_json, json_array()) AS ports_json,
  CASE
    WHEN NOT r.has_uplink_fiber THEN json_array(
      json_object(
        'check_id', 'chk_orphan_rf',
        'level', 'ERROR',
        'title', '孤立射频单元(无 RiCable 上联)',
        'detail', '对象标识 ' || r.rf_id || ' 在 RiCable 表中无任何上联物理光口连接'
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', r._source_file, 'row', r._row_num)) AS trace_json,
  json_object(
    'LDN', r.ldn,
    '对象标识', r.rf_id,
    '设备名称(型号)', r.device_name,
    '硬件功能', COALESCE(NULLIF(r.hw_func, ''), '—'),
    '设备功能模式', COALESCE(NULLIF(r.func_mode, ''), '—'),
    '用户定义信息', COALESCE(NULLIF(r.user_label, ''), '—'),
    '开通载波明细', COALESCE(cs.carriers_text, '未开通载波'),
    '物理光口归属板', COALESCE(r.phy_board_id, '未连接到基带板'),
    'carriers_summary', COALESCE(cs.carriers_summary_json, json_array()),
    'skip_capacity_check', TRUE
  ) AS ext_json
FROM stg_rf_units_norm r
LEFT JOIN rf_ports_agg rp ON rp.ne_id = r.ne_id AND rp.rf_id = r.rf_id
LEFT JOIN stg_rf_carriers_summary cs ON cs.ne_id = r.ne_id AND cs.rf_id = r.rf_id;

-- 5.5 v_ui_fibers
CREATE OR REPLACE TABLE v_ui_fibers AS
SELECT
  f.ne_id,
  f.cable_id AS edge_id,
  f.source_node,
  f.source_node || ':' || f.source_port_no AS source_port,
  f.target_node,
  f.target_node || ':' || f.target_port_no AS target_port,
  COALESCE(p.hop_no, 1) AS hop_no,
  'RiCable' AS protocol,
  f.source_port_no || '→' || f.target_port_no AS config_rate,
  json_array() AS alerts_json,
  json_array(json_object('file', f._source_file, 'row', f._row_num)) AS trace_json,
  json_object(
    'LDN', f.ldn,
    '对象标识', f.cable_id,
    '上级无线接口', f.upper_iface,
    '下级无线接口', f.lower_iface
  ) AS ext_json
FROM stg_ri_cable f
LEFT JOIN stg_rf_phy_path p ON p.ne_id = f.ne_id AND p.cable_id = f.cable_id
WHERE f.source_node <> '' AND f.target_node <> '';

-- 5.6 v_ui_cells
CREATE OR REPLACE TABLE v_ui_cells AS
SELECT
  cr.ne_id,
  cr.cell_uid AS cell_id,
  CASE
    WHEN cr.carrier_id <> '' AND cr.carrier_id <> '0'
      THEN cr.cell_user_label || ' [C' || cr.carrier_id || ']'
    WHEN cr.tech_group = 'FDL' AND cr.super_cell_id IS NOT NULL AND cr.cell_part_id IS NOT NULL
      THEN cr.cell_user_label || ' [cpId=' || CAST(cr.cell_part_id AS VARCHAR) || ']'
    ELSE cr.cell_user_label
  END AS cell_name,
  cr.super_cell_id,
  cr.super_cell_name,
  cr.super_role,
  cr.rf_ids_json AS rf_ids,
  cr.primary_ref_board_id AS ref_board_id,
  cr.ref_pool_id,
  cr.phy_board_id,
  cr.is_cross_board,
  fmt_bw(cr.bw_m) AS configured_bandwidth,
  CASE
    WHEN cr.is_bp_missing THEN json_array(
      json_object(
        'check_id', 'chk_missing_ref',
        'level', 'ERROR',
        'title', '引用基带资源不存在',
        'detail', 'bp_key="' || cr.bp_key || '" 在 BpPoolFunction 表中未找到对应记录'
      )
    )
    WHEN cr.missing_rf_cnt > 0 THEN json_array(
      json_object(
        'check_id', 'chk_missing_ref',
        'level', 'ERROR',
        'title', '引用射频单元缺失',
        'detail', 'rru_key="' || cr.rru_key_raw || '" 中存在未在 ReplaceableUnit 注册的对象标识'
      )
    )
    WHEN cr.is_cross_board THEN json_array(
      json_object(
        'check_id', 'chk_cross_board_ref',
        'level', 'INFO',
        'title', '跨板槽位引用提示',
        'detail', '正常跨板基带配置：物理光口归属 ' || cr.phy_board_id || '，逻辑基带跨板引用 ' || cr.bp_key || ' [槽位 ' || COALESCE(NULLIF(cr.bp_slot, ''), cr.primary_ref_board_id) || ']'
      )
    )
    ELSE json_array()
  END AS alerts_json,
  CASE
    WHEN cr.cp_source_file IS NOT NULL THEN json_array(
      json_object('file', cr._source_file, 'row', cr._row_num),
      json_object('file', cr.cp_source_file, 'row', cr.cp_row_num)
    )
    ELSE json_array(json_object('file', cr._source_file, 'row', cr._row_num))
  END AS trace_json,
  json_object(
    '制式', cr.tech,
    'gNB/eNB ID', cr.g_or_enb_id,
    '小区ID', COALESCE(cr.cp_cell_id, cr.phys_cell_id),
    '载波ID', COALESCE(NULLIF(cr.carrier_id, ''), '—'),
    '小区部分标识', CASE
      WHEN cr.cell_part_id IS NOT NULL AND cr.super_cell_id IS NOT NULL THEN
        CAST(cr.cell_part_id AS VARCHAR) || CASE
          WHEN cr.tech_group = 'FDL' THEN CASE WHEN cr.cell_part_id = 0 THEN ' (主小区)' ELSE ' (辅小区)' END
          ELSE CASE WHEN cr.cell_part_id = 0 THEN ' (主载波)' ELSE ' (辅载波)' END
        END
      WHEN cr.cell_part_id IS NOT NULL THEN CAST(cr.cell_part_id AS VARCHAR)
      ELSE '—'
    END,
    'CPList LDN', COALESCE(cr.cp_ldn, '—'),
    'cp_part_id', cr.cell_part_id,
    '频段', cr.freq_band,
    '频点', cr.cell_frequency,
    'PLMN', cr.cell_plmn,
    '基带资源(bp_key)', cr.bp_key,
    '引用槽位(bp_slot)', cr.bp_slot,
    '引用单板型号(bp_name)', cr.bp_name,
    '引用射频(rru_key)', cr.rru_key_raw,
    'ref_board_ids', COALESCE(cr.ref_board_ids, [])
  ) AS ext_json
FROM stg_carrier_resolved cr;
