-- ============================================================================
-- 02. ITBBU 原生 MO -> CDM 适配器
-- 输出标准化中间表: cdm_itbbu_ne, cdm_itbbu_hw, cdm_itbbu_fiber,
--                   cdm_itbbu_bp_map, cdm_itbbu_cell, cdm_itbbu_cell_rf
-- ============================================================================

-- 2.1 ITBBU 网元清单（ManagedElement 优先，兜底从 ReplaceableUnit 补齐）
--     同步提取「网元链路状态」（正常 / 断链），并生成 is_ne_disconnected 布尔标记供下游核查与前端展示
CREATE OR REPLACE TABLE cdm_itbbu_ne AS
WITH from_me AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    norm_id("子网") AS subnet_id,
    norm_id("网元ID") AS meid,
    COALESCE(NULLIF(TRIM("网元名称"), ''), norm_id("网元ID")) AS ne_name,
    COALESCE(NULLIF(TRIM("网元类型"), ''), 'ITBBU') AS ne_type,
    'ITBBU' AS platform,
    norm_ne_link_status("网元链路状态") AS ne_link_status,
    1 AS prio,
    _source_file,
    _row_num
  FROM raw_itbbu_me
  WHERE norm_id("子网") <> '' AND norm_id("网元ID") <> ''
),
from_ru AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    norm_id("子网") AS subnet_id,
    norm_id("网元ID") AS meid,
    COALESCE(NULLIF(TRIM("网元名称"), ''), norm_id("网元ID")) AS ne_name,
    'ITBBU' AS ne_type,
    'ITBBU' AS platform,
    norm_ne_link_status("网元链路状态") AS ne_link_status,
    2 AS prio,
    _source_file,
    _row_num
  FROM raw_itbbu_ru
  WHERE norm_id("子网") <> '' AND norm_id("网元ID") <> ''
),
-- 合并多来源记录，同一网元优先保留 ManagedElement 的基础信息，并从任意非空来源补齐网元链路状态
combined AS (
  SELECT * FROM from_me UNION ALL SELECT * FROM from_ru
),
link_status_by_ne AS (
  SELECT
    ne_id,
    ARG_MIN(ne_link_status, CASE WHEN ne_link_status <> '' THEN prio ELSE 99 END) AS best_link_status
  FROM combined
  GROUP BY ne_id
),
picked AS (
  SELECT ne_id, subnet_id, meid, ne_name, ne_type, platform, _source_file, _row_num
  FROM combined
  QUALIFY ROW_NUMBER() OVER (PARTITION BY ne_id ORDER BY prio ASC, _row_num ASC) = 1
)
SELECT
  p.ne_id,
  p.subnet_id,
  p.meid,
  p.ne_name,
  p.ne_type,
  p.platform,
  COALESCE(ls.best_link_status, '') AS ne_link_status,
  (COALESCE(ls.best_link_status, '') = '断链') AS is_ne_disconnected,
  p._source_file,
  p._row_num
FROM picked p
LEFT JOIN link_status_by_ne ls ON ls.ne_id = p.ne_id;

-- 2.2 ITBBU 物理光路 (RiCable)
CREATE OR REPLACE TABLE cdm_itbbu_fiber AS
SELECT
  norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
  'ITBBU' AS platform,
  TRIM("对象标识") AS cable_id,
  TRIM("LDN") AS ldn,
  'OPTICAL' AS media_type,
  'RiCable' AS protocol,
  TRIM("上级无线接口") AS upper_iface,
  TRIM("下级无线接口") AS lower_iface,
  COALESCE(NULLIF(regexp_extract(TRIM("上级无线接口"), 'ReplaceableUnit=([^,;]+)', 1), ''), '') AS source_node,
  COALESCE(NULLIF(regexp_extract(TRIM("上级无线接口"), 'RiPort=([^,;]+)', 1), ''), 'OF0') AS source_port_no,
  COALESCE(NULLIF(regexp_extract(TRIM("下级无线接口"), 'ReplaceableUnit=([^,;]+)', 1), ''), '') AS target_node,
  COALESCE(NULLIF(regexp_extract(TRIM("下级无线接口"), 'RiPort=([^,;]+)', 1), ''), 'OF0') AS target_port_no,
  _source_file,
  _row_num
FROM raw_itbbu_ri_cable
WHERE norm_id("网元ID") <> '' AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), TRIM("对象标识")
  ORDER BY _row_num ASC
) = 1;

-- 2.3 ITBBU 基带资源与目的设备展开 (BpPoolFunction)
CREATE OR REPLACE TABLE stg_itbbu_bp_raw AS
SELECT
  norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
  TRIM("对象标识") AS bp_key,
  TRIM("LDN") AS ldn,
  TRIM("目的设备") AS target_devices_raw,
  _source_file,
  _row_num
FROM raw_itbbu_bp_pool
WHERE norm_id("网元ID") <> '' AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), TRIM("LDN")
  ORDER BY _row_num ASC
) = 1;

CREATE OR REPLACE TABLE cdm_itbbu_bp_map AS
WITH split_devs AS (
  SELECT
    p.ne_id,
    'ITBBU' AS platform,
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
  FROM stg_itbbu_bp_raw p,
  UNNEST(string_split(COALESCE(p.target_devices_raw, ''), ';')) AS t(dev_item)
  WHERE NULLIF(TRIM(dev_item), '') IS NOT NULL
)
SELECT
  s.*,
  COUNT(*) OVER (PARTITION BY s.ne_id, s.bp_key) AS member_board_count
FROM split_devs s;

-- 2.4 ITBBU 硬件单元表 (ReplaceableUnit + itbbu_equip_type + itbbu_capacity)
--     解析「运行状态」字段：0=实际在基站上(is_hw_present=TRUE)，1=实际不在基站仅网管留存(is_hw_present=FALSE)
CREATE OR REPLACE TABLE cdm_itbbu_hw AS
WITH base_ru AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    TRIM("LDN") AS ldn,
    TRIM("对象标识") AS hw_id,
    TRIM("设备名称") AS model_name,
    COALESCE(NULLIF(TRIM("用户定义信息"), ''), '') AS user_label,
    COALESCE(NULLIF(norm_id("槽位编号"), ''), '') AS slot_no,
    COALESCE(NULLIF(TRIM("硬件功能"), ''), '') AS hw_func,
    COALESCE(NULLIF(TRIM("设备功能模式"), ''), '') AS func_mode,
    norm_hw_run_status("运行状态") AS hw_run_status,
    -- 运行状态为 '1' 表示硬件实际不在基站上；'0' 或未上报(空) 默认视为在位
    (norm_hw_run_status("运行状态") <> '1') AS is_hw_present,
    _source_file,
    _row_num
  FROM raw_itbbu_ru
  WHERE norm_id("网元ID") <> '' AND NULLIF(TRIM("对象标识"), '') IS NOT NULL
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), TRIM("对象标识")
    ORDER BY _row_num ASC
  ) = 1
),
enriched AS (
  SELECT
    r.*,
    'ITBBU' AS platform,
    FALSE AS is_all_in_one,
    FALSE AS is_cfs,
    FALSE AS is_fs,
    COALESCE(et.equip_type, '') AS mapped_equip_type,
    et.optical_port_count AS total_optical_ports,
    COALESCE(ct_exact.total_cap_m, ct_wild.total_cap_m, 0) AS cap_m,
    COALESCE(ct_exact.cap_summary_label, ct_wild.cap_summary_label, '') AS cap_summary_label,
    COALESCE(cr_exact.cap_spec_raw, cr_wild.cap_spec_raw, '') AS cap_spec_raw,
    (ct_exact.func_mode IS NOT NULL OR ct_wild.func_mode IS NOT NULL) AS has_cap_entry,
    CASE
      WHEN ct_exact.func_mode IS NOT NULL THEN r.model_name
      WHEN ct_wild.func_mode IS NOT NULL THEN ''
      ELSE NULL
    END AS cap_match_model,
    COALESCE(cr_exact.supports_800m, cr_wild.supports_800m, TRUE) AS supports_800m,
    EXISTS (SELECT 1 FROM cdm_itbbu_bp_map bm WHERE bm.ne_id = r.ne_id AND bm.board_id = r.hw_id) AS in_bp_pool,
    EXISTS (SELECT 1 FROM cdm_itbbu_fiber f WHERE f.ne_id = r.ne_id AND f.source_node = r.hw_id) AS has_downlink_fiber,
    EXISTS (SELECT 1 FROM cdm_itbbu_fiber f WHERE f.ne_id = r.ne_id AND f.target_node = r.hw_id) AS has_uplink_fiber
  FROM base_ru r
  LEFT JOIN stg_equip_type_dict et
    ON et.platform = 'ITBBU' AND et.model_name = r.model_name
  LEFT JOIN stg_capacity_totals ct_exact
    ON ct_exact.platform = 'ITBBU' AND ct_exact.model_name = r.model_name AND ct_exact.func_mode = r.func_mode AND r.model_name <> '' AND r.func_mode <> ''
  LEFT JOIN stg_capacity_totals ct_wild
    ON ct_wild.platform = 'ITBBU' AND ct_wild.model_name = '' AND ct_wild.func_mode = r.func_mode AND r.func_mode <> ''
  LEFT JOIN stg_capacity_raw cr_exact
    ON cr_exact.platform = 'ITBBU' AND cr_exact.model_name = r.model_name AND cr_exact.func_mode = r.func_mode AND r.model_name <> '' AND r.func_mode <> ''
  LEFT JOIN stg_capacity_raw cr_wild
    ON cr_wild.platform = 'ITBBU' AND cr_wild.model_name = '' AND cr_wild.func_mode = r.func_mode AND r.func_mode <> ''
)
SELECT
  u.*,
  CASE WHEN u.slot_no <> '' THEN '槽位 ' || u.slot_no ELSE u.hw_id END AS slot_label,
  (
    UPPER(u.mapped_equip_type) IN ('BBU', 'VBP', 'BBP', '基带板')
    OR (u.slot_no <> '' AND UPPER(u.mapped_equip_type) NOT IN ('VSW', '主控板', '电源', '风扇', 'FAN', 'PM', '非射频单板') AND (
      u.in_bp_pool
      OR u.has_downlink_fiber
      OR UPPER(u.hw_id) LIKE 'VBP%'
      OR UPPER(u.hw_id) LIKE 'BBP%'
      OR UPPER(u.model_name) LIKE '%VBP%'
      OR UPPER(u.model_name) LIKE '%BBP%'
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
      AND UPPER(u.hw_id) NOT LIKE 'VBP%'
      AND UPPER(u.hw_id) NOT LIKE 'BBP%'
      AND UPPER(u.model_name) NOT LIKE '%VBP%'
      AND UPPER(u.model_name) NOT LIKE '%BBP%'
    )
  ) AS is_non_rf_shelf_card,
  CASE
    WHEN u.mapped_equip_type <> '' THEN
      CASE
        WHEN UPPER(u.mapped_equip_type) IN ('AAU', 'RRU', 'PB', 'PRRU') THEN UPPER(u.mapped_equip_type)
        ELSE u.mapped_equip_type
      END
    WHEN UPPER(u.hw_id) LIKE 'PB%' OR UPPER(u.model_name) LIKE '%PB%' OR UPPER(u.model_name) LIKE '%RHUB%' OR UPPER(u.user_label) LIKE '%PB%'
      THEN 'PB'
    WHEN UPPER(u.hw_id) LIKE 'PRRU%' OR UPPER(u.model_name) LIKE '%PRRU%' OR UPPER(u.model_name) LIKE '%QCELL%' OR UPPER(u.user_label) LIKE '%PRRU%'
      THEN 'PRRU'
    WHEN UPPER(u.hw_id) LIKE 'AAU%' OR UPPER(u.model_name) LIKE '%AAU%' OR UPPER(u.model_name) LIKE '%A96%' OR UPPER(u.user_label) LIKE '%AAU%'
      THEN 'AAU'
    ELSE 'RRU'
  END AS rf_unit_type
FROM enriched u;

-- 2.5 ITBBU 扇区 -> 底层射频硬件 4 路径统一归并 (RfLink / AauTxRxGroup / IrRruTxRxGroup / PrruTxRxGroup)
CREATE OR REPLACE TABLE stg_itbbu_sector_rf AS
WITH sec_rflink AS (
  SELECT
    norm_id(s."子网") || '-' || norm_id(s."网元ID") AS ne_id,
    TRIM(s."LDN") AS sector_ldn,
    TRIM(lnk) AS link_ldn
  FROM raw_itbbu_sector s,
  UNNEST(string_split(
    COALESCE(TRIM(s."发射链路"), '') || ';' || COALESCE(TRIM(s."接收链路"), ''),
    ';'
  )) AS t(lnk)
  WHERE norm_id(s."网元ID") <> '' AND NULLIF(TRIM(lnk), '') IS NOT NULL
),
path_rflink AS (
  SELECT DISTINCT
    sr.ne_id,
    sr.sector_ldn,
    regexp_extract(TRIM(rl."连接的射频口"), 'ReplaceableUnit=([^,;]+)', 1) AS rf_id
  FROM sec_rflink sr
  INNER JOIN raw_itbbu_rf_link rl
    ON (norm_id(rl."子网") || '-' || norm_id(rl."网元ID")) = sr.ne_id
   AND TRIM(rl."LDN") = sr.link_ldn
  WHERE regexp_extract(TRIM(rl."连接的射频口"), 'ReplaceableUnit=([^,;]+)', 1) <> ''
),
path_aau AS (
  SELECT DISTINCT
    norm_id(s."子网") || '-' || norm_id(s."网元ID") AS ne_id,
    TRIM(s."LDN") AS sector_ldn,
    regexp_extract(TRIM(g."AAU设备"), 'ReplaceableUnit=([^,;]+)', 1) AS rf_id
  FROM raw_itbbu_sector s,
  UNNEST(string_split(COALESCE(TRIM(s."AAU发射接收组"), ''), ';')) AS t(grp_ldn)
  INNER JOIN raw_itbbu_aau_grp g
    ON (norm_id(g."子网") || '-' || norm_id(g."网元ID")) = (norm_id(s."子网") || '-' || norm_id(s."网元ID"))
   AND TRIM(g."LDN") = TRIM(grp_ldn)
  WHERE NULLIF(TRIM(grp_ldn), '') IS NOT NULL
    AND regexp_extract(TRIM(g."AAU设备"), 'ReplaceableUnit=([^,;]+)', 1) <> ''
),
path_rru AS (
  SELECT DISTINCT
    norm_id(s."子网") || '-' || norm_id(s."网元ID") AS ne_id,
    TRIM(s."LDN") AS sector_ldn,
    regexp_extract(TRIM(g."RRU(IR)设备"), 'ReplaceableUnit=([^,;]+)', 1) AS rf_id
  FROM raw_itbbu_sector s,
  UNNEST(string_split(COALESCE(TRIM(s."RRU(IR)发射接收组"), ''), ';')) AS t(grp_ldn)
  INNER JOIN raw_itbbu_rru_grp g
    ON (norm_id(g."子网") || '-' || norm_id(g."网元ID")) = (norm_id(s."子网") || '-' || norm_id(s."网元ID"))
   AND TRIM(g."LDN") = TRIM(grp_ldn)
  WHERE NULLIF(TRIM(grp_ldn), '') IS NOT NULL
    AND regexp_extract(TRIM(g."RRU(IR)设备"), 'ReplaceableUnit=([^,;]+)', 1) <> ''
),
path_prru AS (
  SELECT DISTINCT
    norm_id(s."子网") || '-' || norm_id(s."网元ID") AS ne_id,
    TRIM(s."LDN") AS sector_ldn,
    regexp_extract(TRIM(g."PRRU设备"), 'ReplaceableUnit=([^,;]+)', 1) AS rf_id
  FROM raw_itbbu_sector s,
  UNNEST(string_split(COALESCE(TRIM(s."PRRU发射接收组"), ''), ';')) AS t(grp_ldn)
  INNER JOIN raw_itbbu_prru_grp g
    ON (norm_id(g."子网") || '-' || norm_id(g."网元ID")) = (norm_id(s."子网") || '-' || norm_id(s."网元ID"))
   AND TRIM(g."LDN") = TRIM(grp_ldn)
  WHERE NULLIF(TRIM(grp_ldn), '') IS NOT NULL
    AND regexp_extract(TRIM(g."PRRU设备"), 'ReplaceableUnit=([^,;]+)', 1) <> ''
)
SELECT DISTINCT ne_id, sector_ldn, rf_id
FROM (
  SELECT * FROM path_rflink
  UNION ALL SELECT * FROM path_aau
  UNION ALL SELECT * FROM path_rru
  UNION ALL SELECT * FROM path_prru
);

-- 2.6 ITBBU NR 小区链路 (NRCellDU 多PLMN去重 -> CPList -> NRCarrier -> CarrierDL/UL -> NRSectorCarrier)
CREATE OR REPLACE TABLE stg_itbbu_nr_cells AS
WITH nr_du_parsed AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    TRIM("LDN") AS cell_ldn,
    norm_id("小区标识") AS cell_id,
    COALESCE(NULLIF(TRIM("用户标识"), ''), 'NRCell_' || norm_id("小区标识")) AS cell_name,
    TRIM("物理小区描述对象标识") AS phys_cell_ldn,
    regexp_extract(TRIM("LDN"), 'GNBDUFunction=([0-9]+-[0-9]+)_', 1) AS plmn_str,
    regexp_extract(TRIM("LDN"), 'GNBDUFunction=[^_,]+_([^,;]+)', 1) AS gnb_id,
    _source_file,
    _row_num
  FROM raw_itbbu_nr_cell_du
  WHERE norm_id("网元ID") <> '' AND NULLIF(TRIM("物理小区描述对象标识"), '') IS NOT NULL
),
-- 多 PLMN 共享同一物理小区时按 (ne_id, 物理小区描述对象标识) 聚合 PLMN，仅保留 1 个小区入口
nr_du_dedup AS (
  SELECT
    ne_id,
    phys_cell_ldn,
    MIN(cell_id) AS cell_id,
    ARG_MIN(cell_name, _row_num) AS cell_name,
    ARG_MIN(gnb_id, _row_num) AS gnb_id,
    COALESCE(string_agg(DISTINCT NULLIF(plmn_str, ''), '; ' ORDER BY NULLIF(plmn_str, '')), '') AS cell_plmn,
    ARG_MIN(_source_file, _row_num) AS _source_file,
    MIN(_row_num) AS _row_num
  FROM nr_du_parsed
  GROUP BY ne_id, phys_cell_ldn
),
cp_norm AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    TRIM("LDN") AS cp_ldn,
    parent_ldn(TRIM("LDN")) AS phys_cell_ldn,
    norm_id("对象标识") AS cp_obj_id,
    TRY_CAST(norm_id("小区部分标识") AS INTEGER) AS cell_part_id,
    TRIM("载波描述对象标识") AS carrier_ldn,
    norm_id(regexp_extract(TRIM("载波描述对象标识"), 'NRCarrier=([^,;]+)', 1)) AS carrier_id,
    _source_file AS cp_source_file,
    _row_num AS cp_row_num
  FROM raw_itbbu_cp_list
  WHERE norm_id("网元ID") <> '' AND NULLIF(TRIM("LDN"), '') IS NOT NULL
),
carrier_dl_norm AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    parent_ldn(TRIM("LDN")) AS carrier_ldn,
    TRY_CAST(NULLIF(TRIM("载波带宽"), '') AS DOUBLE) AS bw_m,
    TRIM(COALESCE("载波的中心频点", '')) AS freq,
    TRIM(COALESCE("频段列表", '')) AS band
  FROM raw_itbbu_carrier_dl
  WHERE norm_id("网元ID") <> ''
  QUALIFY ROW_NUMBER() OVER (PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), parent_ldn(TRIM("LDN")) ORDER BY _row_num) = 1
),
carrier_ul_norm AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    parent_ldn(TRIM("LDN")) AS carrier_ldn,
    TRY_CAST(NULLIF(TRIM("载波带宽"), '') AS DOUBLE) AS bw_m,
    TRIM(COALESCE("载波的中心频点", '')) AS freq,
    TRIM(COALESCE("频段列表", '')) AS band
  FROM raw_itbbu_carrier_ul
  WHERE norm_id("网元ID") <> ''
  QUALIFY ROW_NUMBER() OVER (PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), parent_ldn(TRIM("LDN")) ORDER BY _row_num) = 1
),
joined AS (
  SELECT
    d.ne_id,
    'ITBBU' AS platform,
    CASE WHEN UPPER(TRIM(COALESCE(nc."载波类型", ''))) LIKE '%FDD%' THEN 'NR-FDD' ELSE 'NR' END AS tech,
    'NR' AS tech_group,
    d.gnb_id AS g_or_enb_id,
    d.cell_id AS phys_cell_id,
    COALESCE(cp.carrier_id, '') AS carrier_id,
    d.cell_name AS cell_user_label,
    COALESCE(cdl.bw_m, cul.bw_m, 0.0) AS bw_m,
    COALESCE(NULLIF(cdl.freq, ''), cul.freq, '') AS cell_frequency,
    COALESCE(NULLIF(cdl.band, ''), cul.band, '') AS freq_band,
    d.cell_plmn,
    cp.cell_part_id,
    cp.cp_ldn,
    cp.cp_source_file,
    cp.cp_row_num,
    TRIM(COALESCE(nsc."基带功能描述对象标识", '')) AS bp_ldn,
    COALESCE(bp.bp_key, regexp_extract(TRIM(COALESCE(nsc."基带功能描述对象标识", '')), 'BpPoolFunction=([^,;]+)', 1)) AS bp_key,
    TRIM(COALESCE(nsc."扇区功能描述对象标识", '')) AS sector_ldn,
    map_rf_app_mode(nsc."射频单元应用模式") AS rf_app_mode,
    COUNT(*) OVER (PARTITION BY d.ne_id, d.phys_cell_ldn) AS cp_cnt,
    BOOL_OR(COALESCE(cp.cell_part_id, 0) > 0) OVER (PARTITION BY d.ne_id, d.phys_cell_ldn) AS has_sec,
    ROW_NUMBER() OVER (
      PARTITION BY d.ne_id, d.phys_cell_ldn
      ORDER BY cp.cell_part_id ASC NULLS LAST, TRY_CAST(cp.carrier_id AS INTEGER) NULLS LAST, cp.cp_row_num
    ) AS seq_no,
    d._source_file,
    d._row_num
  FROM nr_du_dedup d
  INNER JOIN cp_norm cp
    ON cp.ne_id = d.ne_id AND cp.phys_cell_ldn = d.phys_cell_ldn
  LEFT JOIN raw_itbbu_nr_carrier nc
    ON (norm_id(nc."子网") || '-' || norm_id(nc."网元ID")) = cp.ne_id
   AND TRIM(nc."LDN") = cp.carrier_ldn
  LEFT JOIN carrier_dl_norm cdl
    ON cdl.ne_id = cp.ne_id AND cdl.carrier_ldn = cp.carrier_ldn
  LEFT JOIN carrier_ul_norm cul
    ON cul.ne_id = cp.ne_id AND cul.carrier_ldn = cp.carrier_ldn
  LEFT JOIN raw_itbbu_nr_sector_carrier nsc
    ON (norm_id(nsc."子网") || '-' || norm_id(nsc."网元ID")) = cp.ne_id
   AND TRIM(nsc."LDN") = TRIM(nc."扇区载波描述对象标识")
  LEFT JOIN stg_itbbu_bp_raw bp
    ON bp.ne_id = cp.ne_id AND bp.ldn = TRIM(nsc."基带功能描述对象标识")
)
SELECT
  j.*,
  'ITBBU_NR_' || j.phys_cell_id || CASE WHEN j.carrier_id <> '' THEN '_C' || j.carrier_id ELSE '' END || '_' || CAST(j.seq_no AS VARCHAR) AS cell_uid,
  CASE WHEN j.cp_cnt > 1 OR j.has_sec THEN 'NR_SC_' || j.phys_cell_id ELSE NULL END AS super_cell_id,
  CASE WHEN j.cp_cnt > 1 OR j.has_sec THEN j.cell_user_label || ' [NR 超级小区 · ID=' || j.phys_cell_id || ']' ELSE NULL END AS super_cell_name,
  CASE
    WHEN j.cp_cnt > 1 OR j.has_sec THEN
      CASE
        WHEN j.cell_part_id IS NOT NULL THEN CASE WHEN j.cell_part_id = 0 THEN 'PRIMARY' ELSE 'SECONDARY' END
        WHEN j.seq_no = 1 THEN 'PRIMARY'
        ELSE 'SECONDARY'
      END
    ELSE 'NONE'
  END AS super_role
FROM joined j;

-- 2.7 ITBBU FDD-LTE 小区链路 (DUEUtranCellFDDLTE + CUEUtranCellFDDLTE -> ECellEquipFuncFDDLTE)
CREATE OR REPLACE TABLE stg_itbbu_fdl_cells AS
WITH du_split AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    TRIM("LDN") AS du_ldn,
    norm_id("小区标识") AS cell_id,
    TRIM(res_ldn) AS ecell_ldn,
    _source_file,
    _row_num
  FROM raw_itbbu_du_fdl,
  UNNEST(string_split(COALESCE(TRIM("基带资源配置"), ''), ';')) AS t(res_ldn)
  WHERE norm_id("网元ID") <> '' AND NULLIF(TRIM(res_ldn), '') IS NOT NULL
),
cu_norm AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    TRIM("LDN") AS cu_ldn,
    split_part(TRIM("LDN"), ',', 1) AS enb_cucp_ldn,
    norm_id("小区标识") AS cell_id,
    COALESCE(NULLIF(TRIM("用户标识"), ''), 'FDLCell_' || norm_id("小区标识")) AS cell_name,
    TRIM(COALESCE("频段指示", '')) AS freq_band,
    TRIM(COALESCE("下行链路的中心载频", '')) AS dl_freq,
    map_lte_bw("小区下行系统频域带宽(MHz)") AS bw_m
  FROM raw_itbbu_cu_fdl
  WHERE norm_id("网元ID") <> '' AND norm_id("小区标识") <> ''
  QUALIFY ROW_NUMBER() OVER (PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), norm_id("小区标识") ORDER BY _row_num) = 1
),
joined AS (
  SELECT
    d.ne_id,
    'ITBBU' AS platform,
    'FDD-LTE' AS tech,
    'FDL' AS tech_group,
    COALESCE(NULLIF(norm_id(enb."eNodeB标识"), ''), regexp_extract(d.du_ldn, 'ENBDUFunction=[^_,]+_([^,;]+)', 1)) AS g_or_enb_id,
    d.cell_id AS phys_cell_id,
    '' AS carrier_id,
    COALESCE(cu.cell_name, 'FDLCell_' || d.cell_id) AS cell_user_label,
    COALESCE(cu.bw_m, 0.0) AS bw_m,
    COALESCE(cu.dl_freq, '') AS cell_frequency,
    COALESCE(cu.freq_band, '') AS freq_band,
    COALESCE(regexp_extract(d.du_ldn, 'ENBDUFunction=([0-9]+-[0-9]+)_', 1), '') AS cell_plmn,
    CAST(NULL AS INTEGER) AS cell_part_id,
    d.ecell_ldn AS cp_ldn,
    CAST(NULL AS VARCHAR) AS cp_source_file,
    CAST(NULL AS INTEGER) AS cp_row_num,
    TRIM(COALESCE(ec."关联的基带设备", '')) AS bp_ldn,
    COALESCE(bp.bp_key, regexp_extract(TRIM(COALESCE(ec."关联的基带设备", '')), 'BpPoolFunction=([^,;]+)', 1)) AS bp_key,
    TRIM(COALESCE(ec."使用的RRU", '')) AS sector_ldn,
    map_rf_app_mode(ec."射频单元应用模式") AS rf_app_mode,
    COUNT(*) OVER (PARTITION BY d.ne_id, d.cell_id) AS res_cnt,
    ROW_NUMBER() OVER (PARTITION BY d.ne_id, d.cell_id ORDER BY d.ecell_ldn) AS seq_no,
    d._source_file,
    d._row_num
  FROM du_split d
  LEFT JOIN cu_norm cu ON cu.ne_id = d.ne_id AND cu.cell_id = d.cell_id
  LEFT JOIN raw_itbbu_enb_cucp enb
    ON (norm_id(enb."子网") || '-' || norm_id(enb."网元ID")) = d.ne_id
   AND TRIM(enb."LDN") = cu.enb_cucp_ldn
  LEFT JOIN raw_itbbu_ecell_fdl ec
    ON (norm_id(ec."子网") || '-' || norm_id(ec."网元ID")) = d.ne_id
   AND TRIM(ec."LDN") = d.ecell_ldn
  LEFT JOIN stg_itbbu_bp_raw bp
    ON bp.ne_id = d.ne_id AND bp.ldn = TRIM(ec."关联的基带设备")
)
SELECT
  j.*,
  'ITBBU_FDL_' || j.phys_cell_id || '_' || CAST(j.seq_no AS VARCHAR) AS cell_uid,
  -- 原生 MO FDD-LTE 超级小区不区分主辅载波 (super_role = 'NONE')
  CASE WHEN j.res_cnt > 1 THEN 'FDL_SC_' || j.phys_cell_id ELSE NULL END AS super_cell_id,
  CASE WHEN j.res_cnt > 1 THEN j.cell_user_label || ' [FDD-LTE 超级小区 · ID=' || j.phys_cell_id || ']' ELSE NULL END AS super_cell_name,
  'NONE' AS super_role
FROM joined j;

-- 2.8 ITBBU NB-IoT 小区链路 (DUEUtranCellNBIoT + CUEUtranCellNBIoT + DUCarrierNB + CUCarrierNB -> ECellEquipmentFunctionNB)
CREATE OR REPLACE TABLE stg_itbbu_nb_cells AS
WITH cu_nb_norm AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    TRIM("LDN") AS cu_ldn,
    norm_id("小区标识") AS cell_id,
    COALESCE(NULLIF(TRIM("用户标识"), ''), 'NBCell_' || norm_id("小区标识")) AS cell_name
  FROM raw_itbbu_cu_nb
  WHERE norm_id("网元ID") <> '' AND norm_id("小区标识") <> ''
  QUALIFY ROW_NUMBER() OVER (PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), norm_id("小区标识") ORDER BY _row_num) = 1
),
cu_car_nb AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    parent_ldn(TRIM("LDN")) AS cu_ldn,
    TRIM(COALESCE("下行链路的中心载频", '')) AS dl_freq
  FROM raw_itbbu_cu_carrier_nb
  WHERE norm_id("网元ID") <> ''
  QUALIFY ROW_NUMBER() OVER (PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), parent_ldn(TRIM("LDN")) ORDER BY _row_num) = 1
)
SELECT
  norm_id(du."子网") || '-' || norm_id(du."网元ID") AS ne_id,
  'ITBBU' AS platform,
  'NB-IoT' AS tech,
  'NB' AS tech_group,
  COALESCE(regexp_extract(TRIM(du."LDN"), 'ENBDUFunction=[^_,]+_([^,;]+)', 1), '') AS g_or_enb_id,
  norm_id(du."小区ID") AS phys_cell_id,
  '' AS carrier_id,
  COALESCE(cu.cell_name, 'NBCell_' || norm_id(du."小区ID")) AS cell_user_label,
  0.18 AS bw_m,
  COALESCE(cc.dl_freq, '') AS cell_frequency,
  COALESCE(TRIM(sec."频段类型"), '') AS freq_band,
  COALESCE(regexp_extract(TRIM(du."LDN"), 'ENBDUFunction=([0-9]+-[0-9]+)_', 1), '') AS cell_plmn,
  CAST(NULL AS INTEGER) AS cell_part_id,
  TRIM(dc."基带资源配置") AS cp_ldn,
  CAST(NULL AS VARCHAR) AS cp_source_file,
  CAST(NULL AS INTEGER) AS cp_row_num,
  TRIM(COALESCE(ec."关联的基带池", '')) AS bp_ldn,
  COALESCE(bp.bp_key, regexp_extract(TRIM(COALESCE(ec."关联的基带池", '')), 'BpPoolFunction=([^,;]+)', 1)) AS bp_key,
  TRIM(COALESCE(ec."使用的扇区", '')) AS sector_ldn,
  map_rf_app_mode(ec."射频单元应用模式") AS rf_app_mode,
  'ITBBU_NB_' || norm_id(du."小区ID") || '_' || CAST(ROW_NUMBER() OVER (
    PARTITION BY norm_id(du."子网") || '-' || norm_id(du."网元ID"), norm_id(du."小区ID")
    ORDER BY dc._row_num
  ) AS VARCHAR) AS cell_uid,
  CAST(NULL AS VARCHAR) AS super_cell_id,
  CAST(NULL AS VARCHAR) AS super_cell_name,
  'NONE' AS super_role,
  du._source_file,
  du._row_num
FROM raw_itbbu_du_nb du
INNER JOIN raw_itbbu_du_carrier_nb dc
  ON (norm_id(dc."子网") || '-' || norm_id(dc."网元ID")) = (norm_id(du."子网") || '-' || norm_id(du."网元ID"))
 AND parent_ldn(TRIM(dc."LDN")) = TRIM(du."LDN")
LEFT JOIN cu_nb_norm cu
  ON cu.ne_id = (norm_id(du."子网") || '-' || norm_id(du."网元ID"))
 AND cu.cell_id = norm_id(du."小区ID")
LEFT JOIN cu_car_nb cc
  ON cc.ne_id = cu.ne_id AND cc.cu_ldn = cu.cu_ldn
LEFT JOIN raw_itbbu_ecell_nb ec
  ON (norm_id(ec."子网") || '-' || norm_id(ec."网元ID")) = (norm_id(du."子网") || '-' || norm_id(du."网元ID"))
 AND TRIM(ec."LDN") = TRIM(dc."基带资源配置")
LEFT JOIN stg_itbbu_bp_raw bp
  ON bp.ne_id = (norm_id(du."子网") || '-' || norm_id(du."网元ID"))
 AND bp.ldn = TRIM(ec."关联的基带池")
LEFT JOIN raw_itbbu_sector sec
  ON (norm_id(sec."子网") || '-' || norm_id(sec."网元ID")) = (norm_id(du."子网") || '-' || norm_id(du."网元ID"))
 AND TRIM(sec."LDN") = TRIM(ec."使用的扇区")
WHERE norm_id(du."网元ID") <> '';

-- 2.9 汇总 ITBBU 三制式小区与射频桥接
CREATE OR REPLACE TABLE cdm_itbbu_cell AS
SELECT
  ne_id, platform, tech, tech_group, g_or_enb_id, phys_cell_id, carrier_id,
  cell_user_label, bw_m, cell_frequency, freq_band, cell_plmn,
  cell_part_id, cp_ldn, cp_source_file, cp_row_num,
  bp_key, sector_ldn, rf_app_mode, cell_uid, super_cell_id, super_cell_name, super_role,
  _source_file, _row_num
FROM stg_itbbu_nr_cells
UNION ALL
SELECT
  ne_id, platform, tech, tech_group, g_or_enb_id, phys_cell_id, carrier_id,
  cell_user_label, bw_m, cell_frequency, freq_band, cell_plmn,
  cell_part_id, cp_ldn, cp_source_file, cp_row_num,
  bp_key, sector_ldn, rf_app_mode, cell_uid, super_cell_id, super_cell_name, super_role,
  _source_file, _row_num
FROM stg_itbbu_fdl_cells
UNION ALL
SELECT
  ne_id, platform, tech, tech_group, g_or_enb_id, phys_cell_id, carrier_id,
  cell_user_label, bw_m, cell_frequency, freq_band, cell_plmn,
  cell_part_id, cp_ldn, cp_source_file, cp_row_num,
  bp_key, sector_ldn, rf_app_mode, cell_uid, super_cell_id, super_cell_name, super_role,
  _source_file, _row_num
FROM stg_itbbu_nb_cells;

CREATE OR REPLACE TABLE cdm_itbbu_cell_rf AS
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
  sr.rf_id,
  c._source_file,
  c._row_num
FROM cdm_itbbu_cell c
INNER JOIN stg_itbbu_sector_rf sr
  ON sr.ne_id = c.ne_id AND sr.sector_ldn = c.sector_ldn;
