-- ============================================================================
-- 03. SDR 原生 MO -> CDM 适配器
-- 以 SdrDeviceGroup 为实际硬件主表，SubRack 补充名称与机框/一体化属性，
-- 融合 FiberCable(光口) + EthernetInterfaceCable(以太网口) 双介质物理拓扑
-- ============================================================================

CREATE OR REPLACE MACRO sdr_hw_key(ldn_str) AS
  CASE
    WHEN regexp_extract(TRIM(COALESCE(ldn_str, '')), 'Rack=([^,;]+)', 1) <> ''
     AND regexp_extract(TRIM(COALESCE(ldn_str, '')), 'Slot=([^,;]+)', 1) <> ''
      THEN 'R' || norm_id(regexp_extract(TRIM(ldn_str), 'Rack=([^,;]+)', 1))
           || '_S' || norm_id(regexp_extract(TRIM(ldn_str), 'Slot=([^,;]+)', 1))
    ELSE ''
  END;

-- 3.1 SDR 网元清单（ManagedElement 优先，兜底从 SdrDeviceGroup 补齐）
--     同步提取「网元链路状态」（正常 / 断链）；网元断链时，下属单板的运行状态仅代表断链前快照，后续退旧需给出核实提示
CREATE OR REPLACE TABLE cdm_sdr_ne AS
WITH from_me AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    norm_id("子网") AS subnet_id,
    norm_id("网元ID") AS meid,
    COALESCE(NULLIF(TRIM("网元名称"), ''), norm_id("网元ID")) AS ne_name,
    COALESCE(NULLIF(TRIM("网元类型"), ''), 'SDR') AS ne_type,
    'SDR' AS platform,
    norm_ne_link_status("网元链路状态") AS ne_link_status,
    1 AS prio,
    _source_file,
    _row_num
  FROM raw_sdr_me
  WHERE norm_id("子网") <> '' AND norm_id("网元ID") <> ''
),
from_dg AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    norm_id("子网") AS subnet_id,
    norm_id("网元ID") AS meid,
    COALESCE(NULLIF(TRIM("网元名称"), ''), norm_id("网元ID")) AS ne_name,
    COALESCE(NULLIF(TRIM("网元类型"), ''), 'SDR') AS ne_type,
    'SDR' AS platform,
    norm_ne_link_status("网元链路状态") AS ne_link_status,
    2 AS prio,
    _source_file,
    _row_num
  FROM raw_sdr_device_group
  WHERE norm_id("子网") <> '' AND norm_id("网元ID") <> ''
),
-- 合并多来源记录，优先使用 ManagedElement 的网元元数据，并兼容仅 SdrDeviceGroup 携带网元链路状态的导出表
combined AS (
  SELECT * FROM from_me UNION ALL SELECT * FROM from_dg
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

-- 3.2 SDR 双介质物理连接表 (FiberCable 光纤 + EthernetInterfaceCable 以太网线)
CREATE OR REPLACE TABLE cdm_sdr_fiber AS
SELECT
  norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
  'SDR' AS platform,
  'FC_' || COALESCE(NULLIF(regexp_extract(TRIM("LDN"), 'FiberCable=([^,;]+)', 1), ''), CAST(_row_num AS VARCHAR)) AS cable_id,
  TRIM("LDN") AS ldn,
  'OPTICAL' AS media_type,
  'FiberCable' AS protocol,
  TRIM("拓扑结构中的上级光口") AS upper_iface,
  TRIM("拓扑结构中的下级光口") AS lower_iface,
  sdr_hw_key("拓扑结构中的上级光口") AS source_node,
  'OPT' || COALESCE(NULLIF(regexp_extract(TRIM("拓扑结构中的上级光口"), 'FiberDevice=([^,;]+)', 1), ''), '0') AS source_port_no,
  sdr_hw_key("拓扑结构中的下级光口") AS target_node,
  'OPT' || COALESCE(NULLIF(regexp_extract(TRIM("拓扑结构中的下级光口"), 'FiberDevice=([^,;]+)', 1), ''), '0') AS target_port_no,
  _source_file,
  _row_num
FROM raw_sdr_fiber_cable
WHERE norm_id("网元ID") <> ''
  AND sdr_hw_key("拓扑结构中的上级光口") <> ''
  AND sdr_hw_key("拓扑结构中的下级光口") <> ''
UNION ALL
SELECT
  norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
  'SDR' AS platform,
  'ETH_' || COALESCE(NULLIF(regexp_extract(TRIM("LDN"), 'EthernetInterfaceCable=([^,;]+)', 1), ''), CAST(_row_num AS VARCHAR)) AS cable_id,
  TRIM("LDN") AS ldn,
  'ETHERNET' AS media_type,
  'Ethernet' AS protocol,
  TRIM("拓扑结构中的上级以太网口") AS upper_iface,
  TRIM("拓扑结构中的下级以太网口") AS lower_iface,
  sdr_hw_key("拓扑结构中的上级以太网口") AS source_node,
  'GE' || COALESCE(NULLIF(regexp_extract(TRIM("拓扑结构中的上级以太网口"), 'GeDevice=([^,;]+)', 1), ''), '0') AS source_port_no,
  sdr_hw_key("拓扑结构中的下级以太网口") AS target_node,
  'GE' || COALESCE(NULLIF(regexp_extract(TRIM("拓扑结构中的下级以太网口"), 'GeDevice=([^,;]+)', 1), ''), '0') AS target_port_no,
  _source_file,
  _row_num
FROM raw_sdr_eth_cable
WHERE norm_id("网元ID") <> ''
  AND sdr_hw_key("拓扑结构中的上级以太网口") <> ''
  AND sdr_hw_key("拓扑结构中的下级以太网口") <> '';

-- 3.3 SDR 逻辑基带引用提取（哪些硬件被用作基带设备）
CREATE OR REPLACE TABLE stg_sdr_used_as_bp AS
SELECT DISTINCT
  norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
  sdr_hw_key("关联的基带设备") AS board_id
FROM raw_sdr_ecell_fdd
WHERE norm_id("网元ID") <> '' AND sdr_hw_key("关联的基带设备") <> ''
UNION
SELECT DISTINCT
  norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
  sdr_hw_key("关联的基带设备") AS board_id
FROM raw_sdr_ecell_nb
WHERE norm_id("网元ID") <> '' AND sdr_hw_key("关联的基带设备") <> '';

-- 3.4 SDR 实际硬件主表 (SdrDeviceGroup + SubRack + sdr_equip_type + sdr_capacity)
CREATE OR REPLACE TABLE cdm_sdr_hw AS
WITH subrack_norm AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    norm_id(regexp_extract(TRIM("LDN"), 'Rack=([^,;]+)', 1)) AS rack_no,
    norm_id("子架类型") AS subrack_type,
    TRIM(COALESCE("子架描述信息", '')) AS subrack_desc
  FROM raw_sdr_subrack
  WHERE norm_id("网元ID") <> ''
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"),
                 norm_id(regexp_extract(TRIM("LDN"), 'Rack=([^,;]+)', 1))
    ORDER BY _row_num ASC
  ) = 1
),
base_dg AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    TRIM("LDN") AS ldn,
    sdr_hw_key("LDN") AS hw_id,
    norm_id(regexp_extract(TRIM("LDN"), 'Rack=([^,;]+)', 1)) AS rack_no,
    norm_id(regexp_extract(TRIM("LDN"), 'Slot=([^,;]+)', 1)) AS slot_no,
    norm_sdr_model("单板产品信息_产品名称", "物理板类型") AS model_name,
    COALESCE(NULLIF(TRIM("单板功能模式"), ''), '') AS func_mode,
    -- 解析 SdrDeviceGroup.运行状态：0=实际安装在基站(is_hw_present=TRUE)，1=实际不在基站仅网管存数据(is_hw_present=FALSE)
    norm_hw_run_status("运行状态") AS hw_run_status,
    (norm_hw_run_status("运行状态") <> '1') AS is_hw_present,
    _source_file,
    _row_num
  FROM raw_sdr_device_group
  WHERE norm_id("网元ID") <> '' AND sdr_hw_key("LDN") <> ''
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY norm_id("子网") || '-' || norm_id("网元ID"), sdr_hw_key("LDN")
    ORDER BY _row_num ASC
  ) = 1
),
enriched AS (
  SELECT
    d.ne_id,
    d.ldn,
    d.hw_id,
    d.model_name,
    COALESCE(NULLIF(sr.subrack_desc, ''), d.model_name || ' (' || d.hw_id || ')') AS user_label,
    CASE WHEN sr.subrack_type IN ('0', '8') THEN d.slot_no ELSE '' END AS slot_no,
    CASE
      WHEN sr.subrack_type = '5' THEN '一体化设备'
      WHEN UPPER(TRIM(d.model_name)) = 'CFS' OR UPPER(TRIM(d.model_name)) LIKE 'CFS%' OR UPPER(COALESCE(et.equip_type, '')) = 'CFS' THEN 'CFS 光口桥接板(1-6↔7-12)'
      WHEN UPPER(TRIM(d.model_name)) = 'FS' OR UPPER(TRIM(d.model_name)) LIKE 'FS%' OR UPPER(COALESCE(et.equip_type, '')) = 'FS' THEN 'FS 光口交换板(支持跨板引用)'
      WHEN sr.subrack_type IN ('0', '8') THEN '机框单板(SubRack=' || sr.subrack_type || ')'
      ELSE ''
    END AS hw_func,
    d.func_mode,
    d.hw_run_status,
    d.is_hw_present,
    d._source_file,
    d._row_num,
    'SDR' AS platform,
    (sr.subrack_type = '5') AS is_all_in_one,
    (UPPER(TRIM(d.model_name)) = 'CFS' OR UPPER(TRIM(d.model_name)) LIKE 'CFS%' OR UPPER(COALESCE(et.equip_type, '')) = 'CFS') AS is_cfs,
    (UPPER(TRIM(d.model_name)) = 'FS' OR UPPER(TRIM(d.model_name)) LIKE 'FS%' OR UPPER(COALESCE(et.equip_type, '')) = 'FS') AS is_fs,
    COALESCE(et.equip_type, '') AS mapped_equip_type,
    COALESCE(
      et.optical_port_count,
      CASE
        WHEN UPPER(TRIM(d.model_name)) = 'CFS' OR UPPER(TRIM(d.model_name)) LIKE 'CFS%' THEN 12
        WHEN UPPER(TRIM(d.model_name)) = 'FS' OR UPPER(TRIM(d.model_name)) LIKE 'FS%' THEN 6
        ELSE NULL
      END
    ) AS total_optical_ports,
    COALESCE(ct_exact.total_cap_m, ct_wild.total_cap_m, 0) AS cap_m,
    COALESCE(ct_exact.cap_summary_label, ct_wild.cap_summary_label, '') AS cap_summary_label,
    COALESCE(cr_exact.cap_spec_raw, cr_wild.cap_spec_raw, '') AS cap_spec_raw,
    (ct_exact.func_mode IS NOT NULL OR ct_wild.func_mode IS NOT NULL) AS has_cap_entry,
    CASE
      WHEN ct_exact.func_mode IS NOT NULL THEN d.model_name
      WHEN ct_wild.func_mode IS NOT NULL THEN ''
      ELSE NULL
    END AS cap_match_model,
    COALESCE(cr_exact.supports_800m, cr_wild.supports_800m, TRUE) AS supports_800m,
    EXISTS (SELECT 1 FROM stg_sdr_used_as_bp ub WHERE ub.ne_id = d.ne_id AND ub.board_id = d.hw_id) AS in_bp_pool,
    EXISTS (SELECT 1 FROM cdm_sdr_fiber f WHERE f.ne_id = d.ne_id AND f.source_node = d.hw_id) AS has_downlink_fiber,
    -- FS 通过机框背板与所有基带板互联，无需上联光纤，视作有上联连接以避免误报孤立硬件
    (
      EXISTS (SELECT 1 FROM cdm_sdr_fiber f WHERE f.ne_id = d.ne_id AND f.target_node = d.hw_id)
      OR (UPPER(TRIM(d.model_name)) = 'FS' OR UPPER(TRIM(d.model_name)) LIKE 'FS%' OR UPPER(COALESCE(et.equip_type, '')) = 'FS')
    ) AS has_uplink_fiber
  FROM base_dg d
  LEFT JOIN subrack_norm sr ON sr.ne_id = d.ne_id AND sr.rack_no = d.rack_no
  LEFT JOIN stg_equip_type_dict et ON et.platform = 'SDR' AND et.model_name = d.model_name
  LEFT JOIN stg_capacity_totals ct_exact
    ON ct_exact.platform = 'SDR' AND ct_exact.model_name = d.model_name AND ct_exact.func_mode = d.func_mode AND d.model_name <> '' AND d.func_mode <> ''
  LEFT JOIN stg_capacity_totals ct_wild
    ON ct_wild.platform = 'SDR' AND ct_wild.model_name = '' AND ct_wild.func_mode = d.func_mode AND d.func_mode <> ''
  LEFT JOIN stg_capacity_raw cr_exact
    ON cr_exact.platform = 'SDR' AND cr_exact.model_name = d.model_name AND cr_exact.func_mode = d.func_mode AND d.model_name <> '' AND d.func_mode <> ''
  LEFT JOIN stg_capacity_raw cr_wild
    ON cr_wild.platform = 'SDR' AND cr_wild.model_name = '' AND cr_wild.func_mode = d.func_mode AND d.func_mode <> ''
)
SELECT
  u.*,
  CASE
    WHEN u.is_all_in_one THEN '一体化设备'
    WHEN u.slot_no <> '' THEN '槽位 ' || u.slot_no
    ELSE u.hw_id
  END AS slot_label,
  -- CFS 与 FS 均不是基带板，强制排除出 is_board
  (
    NOT u.is_cfs
    AND NOT u.is_fs
    AND (
      UPPER(u.mapped_equip_type) IN ('BBU', 'BPN', 'BBP', '基带板', '一体化设备')
      OR u.is_all_in_one
      OR (u.slot_no <> '' AND UPPER(u.mapped_equip_type) NOT IN ('CC', '主控板', '电源', '风扇', 'FAN', 'PM', '非射频单板', 'CFS', 'FS') AND (
        u.in_bp_pool
        OR u.has_downlink_fiber
        OR UPPER(u.model_name) LIKE 'BP%'
      ))
      OR (u.in_bp_pool AND NOT u.has_uplink_fiber)
    )
  ) AS is_board,
  -- CFS 与 FS 保留在拓扑视图中，不按普通非射频机框单板隐藏
  (
    NOT u.is_cfs
    AND NOT u.is_fs
    AND (
      UPPER(u.mapped_equip_type) IN ('CC', '主控板', '电源', '风扇', 'FAN', 'PM', '非射频单板')
      OR (
        u.slot_no <> ''
        AND NOT u.is_all_in_one
        AND UPPER(u.mapped_equip_type) NOT IN ('BBU', 'BPN', 'BBP', '基带板', 'RRU', 'PB', 'PRRU', 'AAU')
        AND NOT u.in_bp_pool
        AND NOT u.has_downlink_fiber
        AND NOT u.has_uplink_fiber
      )
    )
  ) AS is_non_rf_shelf_card,
  CASE
    WHEN u.is_cfs THEN 'CFS'
    WHEN u.is_fs THEN 'FS'
    WHEN u.mapped_equip_type <> '' THEN
      CASE
        WHEN UPPER(u.mapped_equip_type) IN ('AAU', 'RRU', 'PB', 'PRRU', 'CFS', 'FS') THEN UPPER(u.mapped_equip_type)
        ELSE u.mapped_equip_type
      END
    WHEN UPPER(u.model_name) LIKE '%PB%' OR UPPER(u.model_name) LIKE '%RHUB%' OR UPPER(u.user_label) LIKE '%PB%'
      THEN 'PB'
    WHEN UPPER(u.model_name) LIKE '%PRRU%' OR UPPER(u.model_name) LIKE '%QCELL%' OR UPPER(u.user_label) LIKE '%PRRU%'
      THEN 'PRRU'
    ELSE 'RRU'
  END AS rf_unit_type
FROM enriched u;

-- 3.5 SDR 单板即独立基带资源（无跨板基带池）
CREATE OR REPLACE TABLE cdm_sdr_bp_map AS
SELECT
  h.ne_id,
  'SDR' AS platform,
  h.hw_id AS bp_key,
  h.ldn,
  h.ldn AS target_devices_raw,
  h.ldn AS dev_ldn,
  h.hw_id AS board_id,
  h._source_file,
  h._row_num,
  1 AS member_board_count
FROM cdm_sdr_hw h
WHERE h.is_board;

-- 3.6 SDR FDD-LTE 小区链路 (EUtranCellFDD -> ECellEquipmentFunction)
CREATE OR REPLACE TABLE stg_sdr_fdl_cells AS
WITH cell_split AS (
  SELECT
    norm_id("子网") || '-' || norm_id("网元ID") AS ne_id,
    TRIM("LDN") AS cell_ldn,
    norm_id("小区标识") AS cell_id,
    COALESCE(NULLIF(TRIM("用户标识"), ''), 'SDR_FDL_' || norm_id("小区标识")) AS cell_name,
    COALESCE(regexp_extract(TRIM("LDN"), 'ENBFunctionFDD=([^,;]+)', 1), '') AS enb_id,
    TRIM(COALESCE("频段指示", '')) AS freq_band,
    TRIM(COALESCE("下行链路的中心载频(MHz)", '')) AS dl_freq,
    map_lte_bw("小区下行系统频域带宽(MHz)") AS bw_m,
    TRIM(res_ldn) AS ecell_ldn,
    _source_file,
    _row_num
  FROM raw_sdr_eu_cell_fdd,
  UNNEST(string_split(COALESCE(TRIM("基带资源配置"), ''), ';')) AS t(res_ldn)
  WHERE norm_id("网元ID") <> '' AND NULLIF(TRIM(res_ldn), '') IS NOT NULL
),
joined AS (
  SELECT
    c.ne_id,
    'SDR' AS platform,
    'FDD-LTE' AS tech,
    'FDL' AS tech_group,
    c.enb_id AS g_or_enb_id,
    c.cell_id AS phys_cell_id,
    '' AS carrier_id,
    c.cell_name AS cell_user_label,
    c.bw_m,
    c.dl_freq AS cell_frequency,
    c.freq_band,
    '' AS cell_plmn,
    CAST(NULL AS INTEGER) AS cell_part_id,
    c.ecell_ldn AS cp_ldn,
    CAST(NULL AS VARCHAR) AS cp_source_file,
    CAST(NULL AS INTEGER) AS cp_row_num,
    sdr_hw_key(ec."关联的基带设备") AS bp_key,
    TRIM(COALESCE(ec."使用的RRU", '')) AS raw_rru_ldns,
    map_rf_app_mode(ec."射频单元应用模式") AS rf_app_mode,
    COUNT(*) OVER (PARTITION BY c.ne_id, c.cell_id) AS res_cnt,
    ROW_NUMBER() OVER (PARTITION BY c.ne_id, c.cell_id ORDER BY c.ecell_ldn) AS seq_no,
    c._source_file,
    c._row_num
  FROM cell_split c
  LEFT JOIN raw_sdr_ecell_fdd ec
    ON (norm_id(ec."子网") || '-' || norm_id(ec."网元ID")) = c.ne_id
   AND TRIM(ec."LDN") = c.ecell_ldn
)
SELECT
  j.*,
  'SDR_FDL_' || j.phys_cell_id || '_' || CAST(j.seq_no AS VARCHAR) AS cell_uid,
  CASE WHEN j.res_cnt > 1 THEN 'FDL_SC_' || j.phys_cell_id ELSE NULL END AS super_cell_id,
  CASE WHEN j.res_cnt > 1 THEN j.cell_user_label || ' [FDD-LTE 超级小区 · ID=' || j.phys_cell_id || ']' ELSE NULL END AS super_cell_name,
  'NONE' AS super_role
FROM joined j;

-- 3.7 SDR NB-IoT 小区链路 (EUtranCellNBIoT + CarrierNB -> ECellEquipmentFunctionNB)
CREATE OR REPLACE TABLE stg_sdr_nb_cells AS
SELECT
  norm_id(c."子网") || '-' || norm_id(c."网元ID") AS ne_id,
  'SDR' AS platform,
  'NB-IoT' AS tech,
  'NB' AS tech_group,
  COALESCE(regexp_extract(TRIM(c."LDN"), 'ENBFunctionNBIoT=([^,;]+)', 1), '') AS g_or_enb_id,
  norm_id(c."小区标识") AS phys_cell_id,
  '' AS carrier_id,
  COALESCE(NULLIF(TRIM(c."用户标识"), ''), 'SDR_NB_' || norm_id(c."小区标识")) AS cell_user_label,
  0.18 AS bw_m,
  TRIM(COALESCE(car."下行链路的中心载频(MHz)", '')) AS cell_frequency,
  TRIM(COALESCE(car."频段指示", '')) AS freq_band,
  '' AS cell_plmn,
  CAST(NULL AS INTEGER) AS cell_part_id,
  TRIM(car."基带资源配置") AS cp_ldn,
  CAST(NULL AS VARCHAR) AS cp_source_file,
  CAST(NULL AS INTEGER) AS cp_row_num,
  sdr_hw_key(ec."关联的基带设备") AS bp_key,
  TRIM(COALESCE(ec."使用的RRU", '')) AS raw_rru_ldns,
  map_rf_app_mode(ec."射频单元应用模式") AS rf_app_mode,
  'SDR_NB_' || norm_id(c."小区标识") || '_' || CAST(ROW_NUMBER() OVER (
    PARTITION BY norm_id(c."子网") || '-' || norm_id(c."网元ID"), norm_id(c."小区标识")
    ORDER BY car._row_num
  ) AS VARCHAR) AS cell_uid,
  CAST(NULL AS VARCHAR) AS super_cell_id,
  CAST(NULL AS VARCHAR) AS super_cell_name,
  'NONE' AS super_role,
  c._source_file,
  c._row_num
FROM raw_sdr_eu_cell_nb c
INNER JOIN raw_sdr_carrier_nb car
  ON (norm_id(car."子网") || '-' || norm_id(car."网元ID")) = (norm_id(c."子网") || '-' || norm_id(c."网元ID"))
 AND parent_ldn(TRIM(car."LDN")) = TRIM(c."LDN")
LEFT JOIN raw_sdr_ecell_nb ec
  ON (norm_id(ec."子网") || '-' || norm_id(ec."网元ID")) = (norm_id(c."子网") || '-' || norm_id(c."网元ID"))
 AND TRIM(ec."LDN") = TRIM(car."基带资源配置")
WHERE norm_id(c."网元ID") <> '';

-- 3.8 汇总 SDR 小区与射频桥接 (按 ; 拆分 使用的RRU 提取 (Rack, Slot))
CREATE OR REPLACE TABLE cdm_sdr_cell AS
SELECT
  ne_id, platform, tech, tech_group, g_or_enb_id, phys_cell_id, carrier_id,
  cell_user_label, bw_m, cell_frequency, freq_band, cell_plmn,
  cell_part_id, cp_ldn, cp_source_file, cp_row_num,
  bp_key, raw_rru_ldns AS sector_ldn, rf_app_mode, cell_uid, super_cell_id, super_cell_name, super_role,
  _source_file, _row_num
FROM stg_sdr_fdl_cells
UNION ALL
SELECT
  ne_id, platform, tech, tech_group, g_or_enb_id, phys_cell_id, carrier_id,
  cell_user_label, bw_m, cell_frequency, freq_band, cell_plmn,
  cell_part_id, cp_ldn, cp_source_file, cp_row_num,
  bp_key, raw_rru_ldns AS sector_ldn, rf_app_mode, cell_uid, super_cell_id, super_cell_name, super_role,
  _source_file, _row_num
FROM stg_sdr_nb_cells;

CREATE OR REPLACE TABLE cdm_sdr_cell_rf AS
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
  sdr_hw_key(rru_ldn) AS rf_id,
  c._source_file,
  c._row_num
FROM cdm_sdr_cell c,
UNNEST(string_split(COALESCE(c.sector_ldn, ''), ';')) AS t(rru_ldn)
WHERE sdr_hw_key(rru_ldn) <> '';
