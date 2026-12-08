-- ============================================================================
-- @template name="itbbu信息核查"
-- 中兴 IT-BBU 离线静态配置核查与级联拓扑场景模板
-- 通过工作表名称索引（不限制导入文件名，自动忽略无关工作表，支持多文件同名表合并）
-- ============================================================================

-- 1. 声明所需工作表映射规则（按 sheet 名称精确索引）
-- @source table=raw_managed_element  sheet="ManagedElement"  must_cols="子网,网元ID,网元名称" optional=false
-- @source table=raw_replaceable_unit sheet="ReplaceableUnit" must_cols="子网,网元ID,LDN,对象标识,设备名称" optional=false
-- @source table=raw_ri_cable         sheet="RiCable"         must_cols="子网,网元ID,LDN,对象标识,上级无线接口,下级无线接口" optional=false
-- @source table=raw_bp_pool_function sheet="BpPoolFunction"  must_cols="子网,网元ID,LDN,对象标识,目的设备" optional=false
-- @source table=raw_sector_function  sheet="SectorFunction"  must_cols="子网,网元ID,LDN,对象标识" optional=true fallback_cols="子网,网元ID,网元名称,LDN,对象标识"
-- @source table=raw_nr_cell          sheet="nrCell"          must_cols="subnet_id,meid,tech,bw,NRPhysicalCellDUId,NRCarrierId,rru_key,bp_key" optional=true fallback_cols="subnet_id,meid,g_or_eNBId,tech,bw,cell_frequency,cell_frequencyBandList,cell_userLabel,NRPhysicalCellDUId,NRCarrierId,rru_key,bp_key,bp_slot,bp_name,cellPlmn"
-- @source table=raw_fdd_lte_cp       sheet="fdd_lte_cp"      must_cols="subnet_id,meid,tech,bw,NRPhysicalCellDUId,NRCarrierId,rru_key,bp_key" optional=true fallback_cols="subnet_id,meid,g_or_eNBId,tech,bw,cell_frequency,cell_frequencyBandList,cell_userLabel,NRPhysicalCellDUId,NRCarrierId,rru_key,bp_key,bp_slot,bp_name,cellPlmn"
-- @source table=raw_nb_cp            sheet="nb_cp"           must_cols="subnet_id,meid,tech,bw,NRPhysicalCellDUId,NRCarrierId,rru_key,bp_key" optional=true fallback_cols="subnet_id,meid,g_or_eNBId,tech,bw,cell_frequency,cell_frequencyBandList,cell_userLabel,NRPhysicalCellDUId,NRCarrierId,rru_key,bp_key,bp_slot,bp_name,cellPlmn"
-- @source table=raw_bp_cap           sheet="bp_cap"          must_cols="设备名称,支持能力" optional=true fallback_cols="设备名称,支持能力"

-- ============================================================================
-- 2. 基础层清洗与复合唯一键构建（子网 + 网元ID 唯一确定网元）
-- ============================================================================

-- 2.1 网元主表 (ne_id = 子网-网元ID)
CREATE OR REPLACE TABLE stg_ne AS
SELECT
  TRIM("子网") || '-' || TRIM("网元ID") AS ne_id,
  TRIM("子网") AS subnet_id,
  TRIM("网元ID") AS meid,
  COALESCE(NULLIF(TRIM("网元名称"), ''), TRIM("网元ID")) AS ne_name,
  _source_file,
  _row_num
FROM raw_managed_element
WHERE NULLIF(TRIM("子网"), '') IS NOT NULL
  AND NULLIF(TRIM("网元ID"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY TRIM("子网"), TRIM("网元ID")
  ORDER BY _row_num ASC
) = 1;

CREATE INDEX idx_stg_ne_id ON stg_ne (ne_id);

-- 2.2 设备支持能力字典表 (bp_cap)
CREATE OR REPLACE TABLE stg_bp_cap AS
SELECT
  TRIM("设备名称") AS device_name,
  COALESCE(
    TRY_CAST(regexp_extract(TRIM("支持能力"), '([0-9]+(?:\.[0-9]+)?)', 1) AS DOUBLE),
    0
  ) AS cap_m,
  _source_file,
  _row_num
FROM raw_bp_cap
WHERE NULLIF(TRIM("设备名称"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (PARTITION BY TRIM("设备名称") ORDER BY _row_num ASC) = 1;

CREATE INDEX idx_stg_bp_cap_name ON stg_bp_cap (device_name);

-- 2.3 扇区信息清洗表 (SectorFunction)
CREATE OR REPLACE TABLE stg_sectors AS
SELECT
  TRIM("子网") || '-' || TRIM("网元ID") AS ne_id,
  TRIM("对象标识") AS sector_id,
  TRIM("LDN") AS ldn,
  _source_file,
  _row_num
FROM raw_sector_function
WHERE NULLIF(TRIM("网元ID"), '') IS NOT NULL
  AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY TRIM("子网") || '-' || TRIM("网元ID"), TRIM("对象标识")
  ORDER BY _row_num ASC
) = 1;

-- 2.4 基带资源与目的设备展开表 (BpPoolFunction，支持单板及分号分隔的多板池)
CREATE OR REPLACE TABLE stg_bp_pool_raw AS
SELECT
  TRIM("子网") || '-' || TRIM("网元ID") AS ne_id,
  TRIM("对象标识") AS bp_key,
  TRIM("LDN") AS ldn,
  TRIM("目的设备") AS target_devices_raw,
  _source_file,
  _row_num
FROM raw_bp_pool_function
WHERE NULLIF(TRIM("网元ID"), '') IS NOT NULL
  AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY TRIM("子网") || '-' || TRIM("网元ID"), TRIM("对象标识")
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

-- 2.5 物理光路解析表 (RiCable: 解析 上级无线接口 / 下级无线接口 的 ReplaceableUnit 与 RiPort)
CREATE OR REPLACE TABLE stg_ri_cable AS
SELECT
  TRIM("子网") || '-' || TRIM("网元ID") AS ne_id,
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
WHERE NULLIF(TRIM("网元ID"), '') IS NOT NULL
  AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY TRIM("子网") || '-' || TRIM("网元ID"), TRIM("对象标识")
  ORDER BY _row_num ASC
) = 1;

CREATE INDEX idx_ri_cable_src ON stg_ri_cable (ne_id, source_node);
CREATE INDEX idx_ri_cable_tgt ON stg_ri_cable (ne_id, target_node);

-- 2.6 可替换单元清洗与硬件角色分类表 (ReplaceableUnit)
CREATE OR REPLACE TABLE stg_units AS
WITH base_ru AS (
  SELECT
    TRIM("子网") || '-' || TRIM("网元ID") AS ne_id,
    TRIM("子网") AS subnet_id,
    TRIM("网元ID") AS meid,
    TRIM("LDN") AS ldn,
    TRIM("对象标识") AS obj_id,
    TRIM("设备名称") AS device_name,
    COALESCE(NULLIF(TRIM("用户定义信息"), ''), '') AS user_label,
    COALESCE(NULLIF(TRIM("槽位编号"), ''), '') AS slot_no,
    _source_file,
    _row_num
  FROM raw_replaceable_unit
  WHERE NULLIF(TRIM("网元ID"), '') IS NOT NULL
    AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY TRIM("子网") || '-' || TRIM("网元ID"), TRIM("对象标识")
    ORDER BY _row_num ASC
  ) = 1
),
unit_flags AS (
  SELECT
    r.*,
    COALESCE(c.cap_m, 0) AS cap_m,
    (c.device_name IS NOT NULL) AS has_cap_entry,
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
  LEFT JOIN stg_bp_cap c ON c.device_name = r.device_name
)
SELECT
  u.*,
  -- 机框单板判定：含槽位编号且属于基带板/参与基带池/具备光口下联
  (
    (u.slot_no <> '' AND (
      u.in_bp_pool
      OR u.has_downlink_fiber
      OR UPPER(u.obj_id) LIKE 'VBP%'
      OR UPPER(u.obj_id) LIKE 'BBP%'
      OR UPPER(u.device_name) LIKE '%VBP%'
      OR UPPER(u.device_name) LIKE '%BBP%'
    ))
    OR (u.in_bp_pool AND NOT u.has_uplink_fiber)
  ) AS is_board,
  -- 其他非基带机框单板（如主控/电源/风扇，不干扰射频拓扑）
  (
    u.slot_no <> ''
    AND NOT u.in_bp_pool
    AND NOT u.has_downlink_fiber
    AND NOT u.has_uplink_fiber
    AND UPPER(u.obj_id) NOT LIKE 'VBP%'
    AND UPPER(u.obj_id) NOT LIKE 'BBP%'
    AND UPPER(u.device_name) NOT LIKE '%VBP%'
    AND UPPER(u.device_name) NOT LIKE '%BBP%'
  ) AS is_non_rf_shelf_card,
  CASE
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

-- 2.7 递归解析物理光路级联跳数 (hop_no) 与每个射频单元最终归属的物理基带板 (phy_board_id)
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

-- 二次修正：若某个节点挂在 PB 下面且未被标记为 PB，则归类为 PRRU
CREATE OR REPLACE TABLE stg_rf_units_norm AS
SELECT
  u.ne_id,
  u.ldn,
  u.obj_id AS rf_id,
  CASE
    WHEN u.rf_unit_type = 'RRU' AND EXISTS (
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
  u.cap_m,
  u.has_cap_entry,
  u.has_uplink_fiber,
  rb.phy_board_id,
  u._source_file,
  u._row_num
FROM stg_units u
LEFT JOIN stg_rf_root_board rb
  ON rb.ne_id = u.ne_id AND rb.rf_id = u.obj_id
WHERE NOT u.is_board AND NOT u.is_non_rf_shelf_card;

CREATE INDEX idx_rf_units_norm ON stg_rf_units_norm (ne_id, rf_id);

-- 2.8 合并三制式载波表 (nrCell + fdd_lte_cp + nb_cp)
CREATE OR REPLACE TABLE stg_all_carriers AS
WITH union_raw AS (
  SELECT 'NR' AS default_tech, * FROM raw_nr_cell
  UNION ALL
  SELECT 'FDD-LTE' AS default_tech, * FROM raw_fdd_lte_cp
  UNION ALL
  SELECT 'NB-IoT' AS default_tech, * FROM raw_nb_cp
),
cleaned AS (
  SELECT
    TRIM(subnet_id) || '-' || TRIM(meid) AS ne_id,
    TRIM(subnet_id) AS subnet_id,
    TRIM(meid) AS meid,
    TRIM(COALESCE(g_or_eNBId, '')) AS g_or_enb_id,
    COALESCE(NULLIF(TRIM(tech), ''), default_tech) AS tech,
    COALESCE(
      TRY_CAST(regexp_extract(TRIM(COALESCE(bw, '')), '([0-9]+(?:\.[0-9]+)?)', 1) AS DOUBLE),
      0
    ) AS bw_m,
    TRIM(COALESCE(cell_frequency, '')) AS cell_frequency,
    TRIM(COALESCE(cell_frequencyBandList, '')) AS freq_band,
    COALESCE(NULLIF(TRIM(cell_userLabel), ''), TRIM(NRPhysicalCellDUId)) AS cell_user_label,
    TRIM(COALESCE(NRPhysicalCellDUId, '')) AS phys_cell_id,
    TRIM(COALESCE(NRCarrierId, '0')) AS carrier_id,
    TRIM(COALESCE(rru_key, '')) AS rru_key_raw,
    TRIM(COALESCE(bp_key, '')) AS bp_key,
    TRIM(COALESCE(bp_slot, '')) AS bp_slot,
    TRIM(COALESCE(bp_name, '')) AS bp_name,
    TRIM(COALESCE(cellPlmn, '')) AS cell_plmn,
    _source_file,
    _row_num
  FROM union_raw
  WHERE NULLIF(TRIM(meid), '') IS NOT NULL
    AND NULLIF(TRIM(NRPhysicalCellDUId), '') IS NOT NULL
),
ranked AS (
  SELECT
    c.*,
    COUNT(*) OVER (PARTITION BY c.ne_id, c.tech, c.phys_cell_id) AS carrier_cnt_in_cell,
    ROW_NUMBER() OVER (
      PARTITION BY c.ne_id, c.tech, c.phys_cell_id
      ORDER BY TRY_CAST(c.carrier_id AS INTEGER) NULLS LAST, c.carrier_id, c._row_num
    ) AS carrier_seq
  FROM cleaned c
)
SELECT
  r.*,
  r.tech || '_' || r.phys_cell_id || '_C' || r.carrier_id || '_' || CAST(r.carrier_seq AS VARCHAR) AS cell_uid,
  CASE
    WHEN r.carrier_cnt_in_cell > 1 THEN r.tech || '_SC_' || r.phys_cell_id
    ELSE NULL
  END AS super_cell_id,
  CASE
    WHEN r.carrier_cnt_in_cell > 1
      THEN r.cell_user_label || ' [' || r.tech || ' 超级小区 · ID=' || r.phys_cell_id || ']'
    ELSE NULL
  END AS super_cell_name,
  CASE
    WHEN r.carrier_cnt_in_cell > 1 AND r.carrier_seq = 1 THEN 'PRIMARY'
    WHEN r.carrier_cnt_in_cell > 1 THEN 'SECONDARY'
    ELSE 'NONE'
  END AS super_role
FROM ranked r;

CREATE INDEX idx_carriers_ne ON stg_all_carriers (ne_id, cell_uid);

-- 2.9 展开载波 -> 射频单元 M:N 桥接表 (拆分 rru_key 如 "206;211;216")
CREATE OR REPLACE TABLE stg_carrier_rf_bridge AS
SELECT DISTINCT
  c.ne_id,
  c.cell_uid,
  c.bw_m,
  c.tech,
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
-- 3. 静态容量核算层（基于 bp_cap：区分单板资源与多板基带池）
-- ============================================================================

-- 3.1 每个 BpPoolFunction 的聚合支持能力与已配置载波总带宽
CREATE OR REPLACE TABLE stg_bp_pool_cap AS
WITH bp_hw_cap AS (
  SELECT
    bm.ne_id,
    bm.bp_key,
    MAX(bm.ldn) AS ldn,
    MAX(bm.target_devices_raw) AS target_devices_raw,
    COUNT(DISTINCT bm.board_id) AS member_board_count,
    COALESCE(SUM(u.cap_m), 0) AS total_cap_m,
    list(bm.board_id ORDER BY TRY_CAST(u.slot_no AS INTEGER) NULLS LAST, bm.board_id) AS member_board_ids,
    string_agg(
      bm.board_id || COALESCE('(' || NULLIF(u.device_name, '') || ' ' || CAST(CAST(u.cap_m AS INTEGER) AS VARCHAR) || 'M)', ''),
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
    COALESCE(SUM(bw_m), 0) AS cfg_m
  FROM stg_all_carriers
  WHERE bp_key <> ''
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
    WHEN h.total_cap_m > 0 THEN ROUND(COALESCE(cb.cfg_m, 0) / h.total_cap_m, 4)
    ELSE 0
  END AS cfg_ratio,
  h._source_file,
  h._row_num
FROM bp_hw_cap h
LEFT JOIN bp_carrier_bw cb
  ON cb.ne_id = h.ne_id AND cb.bp_key = h.bp_key;

-- 3.2 单板归属主池（优先归属多板基带池，以便画布渲染虚线池容器）与按能力分摊核算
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
board_load_share AS (
  -- 单板资源 100% 计入该板；多板基带池按成员板能力占比分摊，避免同一载波带宽在池内被重复加倍
  SELECT
    bm.ne_id,
    bm.board_id,
    COALESCE(SUM(
      CASE
        WHEN pc.total_cap_m > 0 AND u.cap_m > 0
          THEN pc.cfg_m * (u.cap_m / pc.total_cap_m)
        WHEN pc.member_board_count > 0
          THEN pc.cfg_m / pc.member_board_count
        ELSE 0
      END
    ), 0) AS allocated_cfg_m
  FROM stg_bp_board_map bm
  INNER JOIN stg_bp_pool_cap pc
    ON pc.ne_id = bm.ne_id AND pc.bp_key = bm.bp_key
  LEFT JOIN stg_units u
    ON u.ne_id = bm.ne_id AND u.obj_id = bm.board_id
  GROUP BY bm.ne_id, bm.board_id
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
  u.cap_m,
  u.has_cap_entry,
  ROUND(COALESCE(ls.allocated_cfg_m, 0), 1) AS cfg_m,
  CASE
    WHEN u.cap_m > 0 THEN ROUND(COALESCE(ls.allocated_cfg_m, 0) / u.cap_m, 4)
    ELSE 0
  END AS cfg_ratio,
  u._source_file,
  u._row_num
FROM stg_units u
LEFT JOIN board_primary_pool pp ON pp.ne_id = u.ne_id AND pp.board_id = u.obj_id
LEFT JOIN board_all_bps ab ON ab.ne_id = u.ne_id AND ab.board_id = u.obj_id
LEFT JOIN board_load_share ls ON ls.ne_id = u.ne_id AND ls.board_id = u.obj_id
WHERE u.is_board;

-- 3.3 射频单元静态容量核算
CREATE OR REPLACE TABLE stg_rf_cap AS
SELECT
  r.ne_id,
  r.rf_id,
  r.ldn,
  r.unit_type,
  r.device_name,
  r.label,
  r.user_label,
  r.cap_m,
  r.has_cap_entry,
  r.has_uplink_fiber,
  r.phy_board_id,
  COUNT(DISTINCT b.cell_uid) AS carrier_cnt,
  COALESCE(SUM(b.bw_m), 0) AS cfg_m,
  CASE
    WHEN r.cap_m > 0 THEN ROUND(COALESCE(SUM(b.bw_m), 0) / r.cap_m, 4)
    ELSE 0
  END AS cfg_ratio,
  r._source_file,
  r._row_num
FROM stg_rf_units_norm r
LEFT JOIN stg_carrier_rf_bridge b
  ON b.ne_id = r.ne_id AND b.rf_id = r.rf_id
GROUP BY
  r.ne_id, r.rf_id, r.ldn, r.unit_type, r.device_name,
  r.label, r.user_label, r.cap_m, r.has_cap_entry,
  r.has_uplink_fiber, r.phy_board_id, r._source_file, r._row_num;

-- 3.4 载波逻辑基带板 vs 物理光口板交叉判定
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
FROM stg_rf_cap
WHERE NOT has_uplink_fiber;

-- @check id=chk_over_capacity title="基带资源或射频单元静态带宽超 bp_cap 上限" level=ERROR
-- @export sheet="异常-静态带宽超配"
SELECT
  ne_id AS "网元键(子网-网元ID)",
  '基带资源(BpPoolFunction)' AS "对象类别",
  bp_key AS "对象标识",
  member_desc AS "设备组成",
  CAST(CAST(total_cap_m AS INTEGER) AS VARCHAR) || 'M' AS "支持能力上限",
  CAST(CAST(cfg_m AS INTEGER) AS VARCHAR) || 'M' AS "已配置载波总带宽",
  CAST(ROUND(cfg_ratio * 100, 1) AS VARCHAR) || '%' AS "静态占用率",
  'ERROR' AS "核查级别",
  '引用该基带资源的载波总带宽超出成员基带板在 bp_cap 中的聚合支持上限' AS "异常说明",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_bp_pool_cap
WHERE total_cap_m > 0 AND cfg_ratio > 1.0
UNION ALL
SELECT
  ne_id AS "网元键(子网-网元ID)",
  '射频单元(' || unit_type || ')' AS "对象类别",
  rf_id AS "对象标识",
  label || ' [' || device_name || ']' AS "设备组成",
  CAST(CAST(cap_m AS INTEGER) AS VARCHAR) || 'M' AS "支持能力上限",
  CAST(CAST(cfg_m AS INTEGER) AS VARCHAR) || 'M' AS "已配置载波总带宽",
  CAST(ROUND(cfg_ratio * 100, 1) AS VARCHAR) || '%' AS "静态占用率",
  'ERROR' AS "核查级别",
  '该射频单元承载的多制式载波总带宽超出 bp_cap 设备支持上限' AS "异常说明",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_rf_cap
WHERE unit_type <> 'PB' AND cap_m > 0 AND cfg_ratio > 1.0;

-- @check id=chk_cross_board_ref title="跨板基带资源引用核查(光口板不在 bp_key 目的设备内)" level=WARN
-- @export sheet="预警-跨板基带引用"
SELECT
  cr.ne_id AS "网元键(子网-网元ID)",
  cr.tech AS "制式",
  cr.phys_cell_id AS "小区ID",
  cr.carrier_id AS "载波ID",
  cr.cell_user_label AS "小区名称",
  CAST(CAST(cr.bw_m AS INTEGER) AS VARCHAR) || 'M' AS "带宽",
  cr.bp_key AS "引用基带资源(bp_key)",
  cr.bp_slot AS "引用槽位(bp_slot)",
  cr.phy_board_id AS "物理光口归属板",
  'WARN' AS "核查级别",
  '射频物理光口连在 ' || cr.phy_board_id || '，但载波逻辑引用的基带资源 ' || cr.bp_key || ' 不包含该板' AS "核查说明",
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

-- @check id=chk_missing_bp_cap title="设备型号未在 bp_cap 表配置支持能力" level=WARN
-- @export sheet="预警-设备能力缺失"
SELECT
  device_name AS "设备名称(型号)",
  COUNT(*) AS "涉及硬件数量",
  string_agg(DISTINCT ne_id, ', ') AS "涉及网元",
  'WARN' AS "核查级别",
  '该设备型号未在 bp_cap 工作表中配置支持能力(M)，静态容量核算按 0M 处理' AS "核查说明"
FROM stg_units
WHERE NOT is_non_rf_shelf_card
  AND rf_unit_type <> 'PB'
  AND NOT has_cap_entry
  AND device_name <> ''
GROUP BY device_name;

-- @view id=stat_itbbu_ne_summary title="IT-BBU 网元多制式配置汇总"
-- @export sheet="网元配置汇总"
SELECT
  n.ne_id AS "网元键(子网-网元ID)",
  n.subnet_id AS "子网",
  n.meid AS "网元ID",
  n.ne_name AS "网元名称",
  (SELECT COUNT(*) FROM stg_board_cap b WHERE b.ne_id = n.ne_id) AS "基带板数",
  (SELECT COUNT(*) FROM stg_bp_pool_cap p WHERE p.ne_id = n.ne_id) AS "基带资源数",
  (SELECT COUNT(*) FROM stg_sectors s WHERE s.ne_id = n.ne_id) AS "扇区数(SectorFunction)",
  (SELECT COUNT(*) FROM stg_rf_cap r WHERE r.ne_id = n.ne_id) AS "射频单元数",
  (SELECT COUNT(*) FROM stg_all_carriers c WHERE c.ne_id = n.ne_id AND UPPER(c.tech) LIKE '%NR%') AS "NR载波数",
  (SELECT COUNT(*) FROM stg_all_carriers c WHERE c.ne_id = n.ne_id AND UPPER(c.tech) LIKE '%FDD%') AS "FDD-LTE载波数",
  (SELECT COUNT(*) FROM stg_all_carriers c WHERE c.ne_id = n.ne_id AND UPPER(c.tech) LIKE '%NB%') AS "NB-IoT载波数",
  (SELECT COUNT(*) FROM stg_carrier_resolved cr WHERE cr.ne_id = n.ne_id AND cr.is_cross_board) AS "跨板载波数"
FROM stg_ne n
ORDER BY n.ne_id;

-- @view id=stat_itbbu_bp_pool title="基带资源(BpPoolFunction)静态容量核算"
-- @export sheet="基带资源容量核算"
SELECT
  ne_id AS "网元键(子网-网元ID)",
  bp_key AS "基带资源标识",
  CASE WHEN member_board_count >= 2 THEN '多板基带池' ELSE '单板基带资源' END AS "资源形态",
  member_desc AS "目的设备组成",
  carrier_cnt AS "承载载波数",
  CAST(CAST(total_cap_m AS INTEGER) AS VARCHAR) || 'M' AS "聚合支持能力",
  CAST(CAST(cfg_m AS INTEGER) AS VARCHAR) || 'M' AS "已配载波总带宽",
  CAST(ROUND(cfg_ratio * 100, 1) AS VARCHAR) || '%' AS "静态占用率",
  CASE
    WHEN total_cap_m = 0 THEN '缺少bp_cap'
    WHEN cfg_ratio > 1.0 THEN '超配异常'
    WHEN cfg_ratio >= 0.85 THEN '高占用预警'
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
  carrier_id AS "载波ID",
  cell_user_label AS "小区名称",
  CASE WHEN super_cell_id IS NOT NULL THEN '超级小区(' || super_role || ')' ELSE '单载波小区' END AS "超级小区形态",
  CAST(CAST(bw_m AS INTEGER) AS VARCHAR) || 'M' AS "带宽",
  freq_band AS "频段",
  cell_frequency AS "频点",
  bp_key AS "基带资源(bp_key)",
  bp_slot AS "引用槽位",
  bp_name AS "引用单板型号",
  phy_board_id AS "物理光口板",
  CASE WHEN is_cross_board THEN '跨板引用' ELSE '同板/同池' END AS "跨板状态",
  rru_key_raw AS "引用射频(rru_key)",
  cell_plmn AS "PLMN",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_carrier_resolved
ORDER BY ne_id, tech, phys_cell_id, carrier_id;

-- ============================================================================
-- 5. 物化 6 张固定名称的前端展示契约视图（v_ui_*）
-- ============================================================================

-- 5.1 v_ui_ne_list
CREATE OR REPLACE TABLE v_ui_ne_list AS
SELECT
  n.ne_id,
  json_object(
    '子网', n.subnet_id,
    '网元ID', n.meid,
    '网元名称', n.ne_name,
    '基带板数', (SELECT COUNT(*) FROM stg_board_cap b WHERE b.ne_id = n.ne_id),
    '基带资源数', (SELECT COUNT(*) FROM stg_bp_pool_cap p WHERE p.ne_id = n.ne_id),
    '扇区数', (SELECT COUNT(*) FROM stg_sectors s WHERE s.ne_id = n.ne_id),
    '射频单元数', (SELECT COUNT(*) FROM stg_rf_cap r WHERE r.ne_id = n.ne_id),
    '载波总数', (SELECT COUNT(*) FROM stg_all_carriers c WHERE c.ne_id = n.ne_id),
    '制式分布', COALESCE(
      (SELECT string_agg(tech || ':' || CAST(cnt AS VARCHAR), ' / ' ORDER BY tech)
       FROM (SELECT tech, COUNT(*) AS cnt FROM stg_all_carriers c WHERE c.ne_id = n.ne_id GROUP BY tech)),
      '无载波'
    ),
    '核查ERROR数', (
      (SELECT COUNT(*) FROM stg_rf_cap r WHERE r.ne_id = n.ne_id AND NOT r.has_uplink_fiber) +
      (SELECT COUNT(*) FROM stg_bp_pool_cap p WHERE p.ne_id = n.ne_id AND p.total_cap_m > 0 AND p.cfg_ratio > 1.0) +
      (SELECT COUNT(*) FROM stg_rf_cap r WHERE r.ne_id = n.ne_id AND r.unit_type <> 'PB' AND r.cap_m > 0 AND r.cfg_ratio > 1.0) +
      (SELECT COUNT(*) FROM stg_carrier_resolved cr WHERE cr.ne_id = n.ne_id AND cr.is_bp_missing)
    ),
    '跨板预警数', (SELECT COUNT(*) FROM stg_carrier_resolved cr WHERE cr.ne_id = n.ne_id AND cr.is_cross_board),
    '扇区对象列表', COALESCE(
      (SELECT string_agg(sector_id, ', ' ORDER BY sector_id) FROM stg_sectors s WHERE s.ne_id = n.ne_id),
      '—'
    )
  ) AS ext_json
FROM stg_ne n
ORDER BY n.ne_id;

-- 5.2 v_ui_pools (包含全部 BpPoolFunction：多板池在画布渲染虚线容器，单板资源在左栏基带池页签展示)
CREATE OR REPLACE TABLE v_ui_pools AS
SELECT
  p.ne_id,
  p.bp_key AS pool_id,
  p.bp_key || CASE WHEN p.member_board_count >= 2 THEN ' (多板基带池)' ELSE ' (单板基带资源)' END AS pool_name,
  CAST(CAST(p.total_cap_m AS INTEGER) AS VARCHAR) || 'M' AS total_capacity,
  CAST(CAST(p.cfg_m AS INTEGER) AS VARCHAR) || 'M' AS configured_capacity,
  p.cfg_ratio AS configured_ratio,
  CASE
    WHEN p.total_cap_m > 0 AND p.cfg_ratio > 1.0 THEN json_array(
      json_object(
        'check_id', 'chk_over_capacity',
        'level', 'ERROR',
        'title', '基带资源静态配置超配',
        'detail', '承载载波总带宽 ' || CAST(CAST(p.cfg_m AS INTEGER) AS VARCHAR) || 'M 超出聚合支持能力 ' || CAST(CAST(p.total_cap_m AS INTEGER) AS VARCHAR) || 'M'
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
    'member_board_ids', p.member_board_ids
  ) AS ext_json
FROM stg_bp_pool_cap p;

-- 5.3 v_ui_boards (光口严格从 RiCable 已有连接动态生成)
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
  CAST(CAST(b.cap_m AS INTEGER) AS VARCHAR) || 'M' AS capacity_label,
  CAST(CAST(b.cfg_m AS INTEGER) AS VARCHAR) || 'M' AS configured_capacity,
  b.cfg_ratio AS configured_ratio,
  COALESCE(bp.ports_json, json_array()) AS ports_json,
  CASE
    WHEN b.cap_m > 0 AND b.cfg_ratio > 1.0 THEN json_array(
      json_object(
        'check_id', 'chk_over_capacity',
        'level', 'ERROR',
        'title', '单板静态带宽超配',
        'detail', '静态分摊配置带宽 ' || CAST(b.cfg_m AS VARCHAR) || 'M 超出 bp_cap 上限 ' || CAST(CAST(b.cap_m AS INTEGER) AS VARCHAR) || 'M'
      )
    )
    WHEN NOT b.has_cap_entry THEN json_array(
      json_object(
        'check_id', 'chk_missing_bp_cap',
        'level', 'WARN',
        'title', 'bp_cap 缺少该单板型号能力',
        'detail', '设备名称 "' || b.board_model || '" 未在 bp_cap 工作表中定义支持能力'
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', b._source_file, 'row', b._row_num)) AS trace_json,
  json_object(
    'LDN', b.ldn,
    '对象标识', b.board_id,
    '设备名称', b.board_model,
    '用户定义信息', COALESCE(NULLIF(b.user_label, ''), '—'),
    '槽位编号', COALESCE(NULLIF(b.slot_no, ''), '—'),
    '关联基带资源(BpPoolFunction)', b.bp_keys_text
  ) AS ext_json
FROM stg_board_cap b
LEFT JOIN board_ports bp ON bp.ne_id = b.ne_id AND bp.board_id = b.board_id;

-- 5.4 v_ui_rf_units (光口根据 RiCable 上联/下联记录动态合成)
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
  INNER JOIN stg_rf_cap r ON r.ne_id = f.ne_id AND r.rf_id = f.source_node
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
  r.device_name || CASE WHEN r.cap_m > 0 THEN ' · ' || CAST(CAST(r.cap_m AS INTEGER) AS VARCHAR) || 'M' ELSE '' END AS capability_label,
  CAST(CAST(r.cfg_m AS INTEGER) AS VARCHAR) || 'M' AS configured_capacity,
  r.cfg_ratio AS configured_ratio,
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
    WHEN r.unit_type <> 'PB' AND r.cap_m > 0 AND r.cfg_ratio > 1.0 THEN json_array(
      json_object(
        'check_id', 'chk_over_capacity',
        'level', 'ERROR',
        'title', '射频单元静态带宽超配',
        'detail', '承载载波带宽汇总 ' || CAST(CAST(r.cfg_m AS INTEGER) AS VARCHAR) || 'M 超出 ' || r.device_name || ' 支持上限 ' || CAST(CAST(r.cap_m AS INTEGER) AS VARCHAR) || 'M'
      )
    )
    WHEN r.unit_type <> 'PB' AND NOT r.has_cap_entry THEN json_array(
      json_object(
        'check_id', 'chk_missing_bp_cap',
        'level', 'WARN',
        'title', 'bp_cap 缺少该射频型号能力',
        'detail', '设备名称 "' || r.device_name || '" 未配置在 bp_cap 工作表中'
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', r._source_file, 'row', r._row_num)) AS trace_json,
  json_object(
    'LDN', r.ldn,
    '对象标识', r.rf_id,
    '设备名称(型号)', r.device_name,
    '用户定义信息', COALESCE(NULLIF(r.user_label, ''), '—'),
    '承载载波数', r.carrier_cnt,
    '物理光口归属板', COALESCE(r.phy_board_id, '未连接到基带板')
  ) AS ext_json
FROM stg_rf_cap r
LEFT JOIN rf_ports_agg rp ON rp.ne_id = r.ne_id AND rp.rf_id = r.rf_id;

-- 5.5 v_ui_fibers (来源于 RiCable 表)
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

-- 5.6 v_ui_cells (统一三制式载波 nrCell / fdd_lte_cp / nb_cp，含多载波超级小区与多 RRU 拆分)
CREATE OR REPLACE TABLE v_ui_cells AS
SELECT
  cr.ne_id,
  cr.cell_uid AS cell_id,
  cr.cell_user_label || ' [C' || cr.carrier_id || ']' AS cell_name,
  cr.super_cell_id,
  cr.super_cell_name,
  cr.super_role,
  cr.rf_ids_json AS rf_ids,
  cr.primary_ref_board_id AS ref_board_id,
  cr.ref_pool_id,
  cr.phy_board_id,
  cr.is_cross_board,
  CAST(CAST(cr.bw_m AS INTEGER) AS VARCHAR) || 'M' AS configured_bandwidth,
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
        'level', 'WARN',
        'title', '跨板基带引用',
        'detail', '物理光口归属 ' || cr.phy_board_id || '，而逻辑引用的基带资源 ' || cr.bp_key || ' 使用板槽 [' || COALESCE(NULLIF(cr.bp_slot, ''), cr.primary_ref_board_id) || ']'
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', cr._source_file, 'row', cr._row_num)) AS trace_json,
  json_object(
    '制式', cr.tech,
    'gNB/eNB ID', cr.g_or_enb_id,
    '小区ID', cr.phys_cell_id,
    '载波ID', cr.carrier_id,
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
