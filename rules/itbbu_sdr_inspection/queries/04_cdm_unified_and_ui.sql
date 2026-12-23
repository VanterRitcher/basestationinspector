-- ============================================================================
-- 04. 统一 CDM 合并层、光口空闲核算、分制式/多板池容量核算与前端 6 视图契约
-- ============================================================================

-- 4.1 统一网元、硬件、物理连接、基带池、小区与射频桥接表
CREATE OR REPLACE TABLE cdm_ne AS
SELECT * FROM cdm_itbbu_ne
UNION ALL
SELECT * FROM cdm_sdr_ne;

CREATE INDEX idx_cdm_ne_id ON cdm_ne (ne_id);

CREATE OR REPLACE TABLE cdm_hw AS
SELECT * FROM cdm_itbbu_hw
UNION ALL
SELECT * FROM cdm_sdr_hw;

CREATE INDEX idx_cdm_hw_key ON cdm_hw (ne_id, hw_id);

CREATE OR REPLACE TABLE cdm_fiber AS
SELECT * FROM cdm_itbbu_fiber
UNION ALL
SELECT * FROM cdm_sdr_fiber;

CREATE INDEX idx_cdm_fiber_src ON cdm_fiber (ne_id, source_node);
CREATE INDEX idx_cdm_fiber_tgt ON cdm_fiber (ne_id, target_node);

CREATE OR REPLACE TABLE cdm_bp_map AS
SELECT * FROM cdm_itbbu_bp_map
UNION ALL
SELECT * FROM cdm_sdr_bp_map;

CREATE INDEX idx_cdm_bp_map_key ON cdm_bp_map (ne_id, bp_key);
CREATE INDEX idx_cdm_bp_map_bid ON cdm_bp_map (ne_id, board_id);

CREATE OR REPLACE TABLE cdm_cell AS
SELECT * FROM cdm_itbbu_cell
UNION ALL
SELECT * FROM cdm_sdr_cell;

CREATE INDEX idx_cdm_cell_uid ON cdm_cell (ne_id, cell_uid);

CREATE OR REPLACE TABLE cdm_cell_rf AS
SELECT * FROM cdm_itbbu_cell_rf
UNION ALL
SELECT * FROM cdm_sdr_cell_rf;

CREATE INDEX idx_cdm_cell_rf_rf ON cdm_cell_rf (ne_id, rf_id);
CREATE INDEX idx_cdm_cell_rf_cell ON cdm_cell_rf (ne_id, cell_uid);

-- 4.2 物理光口占用与空闲光口核算（仅统计 media_type='OPTICAL'，不含以太网口 GE）
CREATE OR REPLACE TABLE stg_optical_port_usage AS
WITH optical_endpoints AS (
  SELECT DISTINCT ne_id, source_node AS hw_id, source_port_no AS port_no
  FROM cdm_fiber
  WHERE media_type = 'OPTICAL' AND source_node <> '' AND source_port_no <> ''
  UNION
  SELECT DISTINCT ne_id, target_node AS hw_id, target_port_no AS port_no
  FROM cdm_fiber
  WHERE media_type = 'OPTICAL' AND target_node <> '' AND target_port_no <> ''
),
used_cnt AS (
  SELECT ne_id, hw_id, COUNT(*) AS used_optical_ports
  FROM optical_endpoints
  GROUP BY ne_id, hw_id
)
SELECT
  h.ne_id,
  h.ne_id AS _ne_id,
  n.ne_name AS "网元名称",
  h.platform AS "制式平台",
  h.hw_id AS "对象标识",
  h.ldn AS "LDN",
  h.model_name AS "设备型号",
  COALESCE(NULLIF(h.mapped_equip_type, ''), CASE WHEN h.is_board THEN '基带板' ELSE h.rf_unit_type END) AS "设备类型",
  h.slot_label AS "槽位",
  h.total_optical_ports,
  COALESCE(u.used_optical_ports, 0) AS used_optical_ports,
  CASE
    WHEN h.total_optical_ports IS NOT NULL
      THEN GREATEST(h.total_optical_ports - COALESCE(u.used_optical_ports, 0), 0)
    ELSE NULL
  END AS free_optical_ports,
  CASE
    WHEN h.total_optical_ports IS NOT NULL AND COALESCE(u.used_optical_ports, 0) > h.total_optical_ports
      THEN TRUE
    ELSE FALSE
  END AS is_port_overflow,
  h._source_file,
  h._row_num
FROM cdm_hw h
LEFT JOIN cdm_ne n ON n.ne_id = h.ne_id
LEFT JOIN used_cnt u ON u.ne_id = h.ne_id AND u.hw_id = h.hw_id;

-- 4.3 递归解析物理光路/网线级联跳数 (hop_no)、CFS 端口配对映射(7→1..12→6)、FS 背板交换与最终归属物理基带板 (phy_board_id)
CREATE OR REPLACE TABLE stg_rf_phy_path AS
WITH RECURSIVE walk AS (
  -- 起点 1：基带板下联光口
  SELECT
    f.ne_id,
    f.cable_id,
    f.source_node,
    f.target_node,
    f.target_port_no AS entry_port_no,
    f.source_node AS root_board_id,
    f.cable_id AS root_cable_id,
    FALSE AS via_fs,
    COALESCE(tgt.is_cfs, FALSE) AS via_cfs,
    CASE WHEN COALESCE(tgt.is_cfs, FALSE) THEN f.target_node ELSE '' END AS bridge_node_id,
    COALESCE(tgt.is_cfs, FALSE) AS target_is_cfs,
    1 AS hop_no,
    f.source_node || '->' || f.target_node AS path_guard
  FROM cdm_fiber f
  INNER JOIN cdm_hw b
    ON b.ne_id = f.ne_id AND b.hw_id = f.source_node AND b.is_board
  LEFT JOIN cdm_hw tgt
    ON tgt.ne_id = f.ne_id AND tgt.hw_id = f.target_node

  UNION ALL

  -- 起点 2：SDR FS 光口交换板（通过背板跨板引用任意基带板，不占用基带板物理光口）
  SELECT
    f.ne_id,
    f.cable_id,
    f.source_node,
    f.target_node,
    f.target_port_no AS entry_port_no,
    f.source_node AS root_board_id,
    CAST(NULL AS VARCHAR) AS root_cable_id,
    TRUE AS via_fs,
    FALSE AS via_cfs,
    f.source_node AS bridge_node_id,
    COALESCE(tgt.is_cfs, FALSE) AS target_is_cfs,
    1 AS hop_no,
    f.source_node || '->' || f.target_node AS path_guard
  FROM cdm_fiber f
  INNER JOIN cdm_hw b
    ON b.ne_id = f.ne_id AND b.hw_id = f.source_node AND b.is_fs
  LEFT JOIN cdm_hw tgt
    ON tgt.ne_id = f.ne_id AND tgt.hw_id = f.target_node

  UNION ALL

  -- 递归下探：遇到 CFS 时严格执行 7→1, 8→2, ..., 12→6 端口映射配对
  SELECT
    f.ne_id,
    f.cable_id,
    f.source_node,
    f.target_node,
    f.target_port_no AS entry_port_no,
    w.root_board_id,
    w.root_cable_id,
    w.via_fs,
    (w.via_cfs OR COALESCE(tgt.is_cfs, FALSE)) AS via_cfs,
    CASE
      WHEN w.bridge_node_id <> '' THEN w.bridge_node_id
      WHEN COALESCE(tgt.is_cfs, FALSE) THEN f.target_node
      ELSE ''
    END AS bridge_node_id,
    COALESCE(tgt.is_cfs, FALSE) AS target_is_cfs,
    w.hop_no + 1 AS hop_no,
    w.path_guard || '->' || f.target_node AS path_guard
  FROM cdm_fiber f
  INNER JOIN walk w
    ON w.ne_id = f.ne_id AND w.target_node = f.source_node
  LEFT JOIN cdm_hw tgt
    ON tgt.ne_id = f.ne_id AND tgt.hw_id = f.target_node
  WHERE w.hop_no < 8
    AND strpos(w.path_guard, '->' || f.target_node) = 0
    AND (
      NOT w.target_is_cfs
      OR (
        TRY_CAST(regexp_extract(f.source_port_no, '(\d+)', 1) AS INTEGER) - 6
          = TRY_CAST(regexp_extract(w.entry_port_no, '(\d+)', 1) AS INTEGER)
      )
    )
)
SELECT
  ne_id, cable_id, source_node, target_node, root_board_id, root_cable_id, via_fs, via_cfs, bridge_node_id, hop_no
FROM walk
QUALIFY ROW_NUMBER() OVER (PARTITION BY ne_id, cable_id ORDER BY hop_no ASC, via_fs ASC) = 1;

CREATE OR REPLACE TABLE stg_rf_root_board AS
SELECT
  ne_id,
  target_node AS rf_id,
  MIN(hop_no) AS min_hop_no,
  ARG_MIN(root_board_id, hop_no) AS phy_board_id,
  ARG_MIN(root_cable_id, hop_no) AS root_cable_id,
  ARG_MIN(via_fs, hop_no) AS via_fs,
  ARG_MIN(via_cfs, hop_no) AS via_cfs,
  ARG_MIN(bridge_node_id, hop_no) AS bridge_node_id
FROM stg_rf_phy_path
GROUP BY ne_id, target_node;

-- 二次修正：若射频单元挂在 PB 下且未显式映射类型，则自动归类为 PRRU
CREATE OR REPLACE TABLE stg_rf_units_norm AS
SELECT
  u.ne_id,
  u.ne_id AS _ne_id,
  n.ne_name AS "网元名称",
  u.platform,
  u.ldn,
  u.hw_id AS rf_id,
  u.hw_id AS "对象标识",
  CASE
    WHEN u.mapped_equip_type = '' AND u.rf_unit_type = 'RRU' AND EXISTS (
      SELECT 1
      FROM cdm_fiber f
      INNER JOIN cdm_hw parent_u
        ON parent_u.ne_id = f.ne_id AND parent_u.hw_id = f.source_node AND parent_u.rf_unit_type = 'PB'
      WHERE f.ne_id = u.ne_id AND f.target_node = u.hw_id
    ) THEN 'PRRU'
    ELSE u.rf_unit_type
  END AS unit_type,
  u.model_name AS device_name,
  COALESCE(NULLIF(u.user_label, ''), u.hw_id) AS label,
  u.user_label,
  u.hw_func,
  u.func_mode,
  -- 透传硬件运行状态（0=实际在基站上，1=不在位仅网管留存）及所属网元链路状态（正常 / 断链）
  u.hw_run_status,
  u.is_hw_present,
  COALESCE(n.ne_link_status, '') AS ne_link_status,
  COALESCE(n.is_ne_disconnected, FALSE) AS is_ne_disconnected,
  u.mapped_equip_type,
  u.has_uplink_fiber,
  rb.phy_board_id,
  pu.total_optical_ports,
  COALESCE(pu.used_optical_ports, 0) AS used_optical_ports,
  pu.free_optical_ports,
  COALESCE(pu.is_port_overflow, FALSE) AS is_port_overflow,
  u._source_file,
  u._row_num
FROM cdm_hw u
LEFT JOIN cdm_ne n ON n.ne_id = u.ne_id
LEFT JOIN stg_rf_root_board rb ON rb.ne_id = u.ne_id AND rb.rf_id = u.hw_id
LEFT JOIN stg_optical_port_usage pu ON pu.ne_id = u.ne_id AND pu."对象标识" = u.hw_id
WHERE NOT u.is_board AND NOT u.is_non_rf_shelf_card;

-- 4.4 基带资源(Pool)按制式静态容量核算
CREATE OR REPLACE TABLE stg_bp_pool_rat_cap AS
WITH pool_cap_by_rat AS (
  SELECT
    bm.ne_id,
    bm.bp_key,
    cr.tech_group,
    SUM(cr.max_carriers) AS max_carriers,
    MAX(cr.max_per_bw_m) AS max_per_bw_m,
    ROUND(SUM(cr.max_total_bw_m), 4) AS max_total_bw_m
  FROM cdm_bp_map bm
  INNER JOIN cdm_hw u
    ON u.ne_id = bm.ne_id AND u.hw_id = bm.board_id AND u.is_board
  INNER JOIN stg_capacity_rat cr
    ON cr.platform = u.platform AND cr.model_name = u.cap_match_model AND cr.func_mode = u.func_mode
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
  FROM cdm_cell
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

CREATE OR REPLACE TABLE stg_bp_pool_cap AS
WITH bp_hw_cap AS (
  SELECT
    bm.ne_id,
    MAX(bm.platform) AS platform,
    bm.bp_key,
    MAX(bm.ldn) AS ldn,
    MAX(bm.target_devices_raw) AS target_devices_raw,
    COUNT(DISTINCT bm.board_id) AS member_board_count,
    ROUND(COALESCE(SUM(u.cap_m), 0), 4) AS total_cap_m,
    list(bm.board_id ORDER BY TRY_CAST(u.slot_no AS INTEGER) NULLS LAST, bm.board_id) AS member_board_ids,
    string_agg(
      bm.board_id || COALESCE('(' || NULLIF(u.model_name, '') || CASE WHEN u.cap_m > 0 THEN ' ' || fmt_bw(u.cap_m) ELSE '' END || ')', ''),
      ' + ' ORDER BY TRY_CAST(u.slot_no AS INTEGER) NULLS LAST, bm.board_id
    ) AS member_desc,
    MAX(bm._source_file) AS _source_file,
    MIN(bm._row_num) AS _row_num
  FROM cdm_bp_map bm
  LEFT JOIN cdm_hw u ON u.ne_id = bm.ne_id AND u.hw_id = bm.board_id
  GROUP BY bm.ne_id, bm.bp_key
),
bp_carrier_bw AS (
  SELECT
    ne_id,
    bp_key,
    COUNT(*) AS carrier_cnt,
    ROUND(COALESCE(SUM(bw_m), 0), 4) AS cfg_m
  FROM cdm_cell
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
  h.platform,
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

-- 4.5 单板按制式容量核算
CREATE OR REPLACE TABLE stg_board_rat_cap AS
WITH board_cap_by_rat AS (
  SELECT
    u.ne_id,
    u.hw_id AS board_id,
    cr.tech_group,
    cr.max_carriers,
    cr.max_per_bw_m,
    cr.max_total_bw_m
  FROM cdm_hw u
  INNER JOIN stg_capacity_rat cr
    ON cr.platform = u.platform AND cr.model_name = u.cap_match_model AND cr.func_mode = u.func_mode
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
  FROM cdm_bp_map bm
  INNER JOIN cdm_cell c ON c.ne_id = bm.ne_id AND c.bp_key = bm.bp_key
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
  FROM cdm_bp_map bm
  INNER JOIN stg_bp_pool_rat_cap prc ON prc.ne_id = bm.ne_id AND prc.bp_key = bm.bp_key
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

CREATE OR REPLACE TABLE stg_board_cap AS
WITH board_primary_pool AS (
  SELECT bm.ne_id, bm.board_id, bm.bp_key AS canvas_pool_id
  FROM cdm_bp_map bm
  WHERE bm.member_board_count >= 2
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY bm.ne_id, bm.board_id
    ORDER BY bm.member_board_count DESC, bm.bp_key ASC
  ) = 1
),
board_all_bps AS (
  SELECT bm.ne_id, bm.board_id, string_agg(bm.bp_key, ', ' ORDER BY bm.bp_key) AS bp_keys_text
  FROM cdm_bp_map bm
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
  u.ne_id AS _ne_id,
  n.ne_name AS "网元名称",
  u.platform,
  u.hw_id AS board_id,
  u.hw_id AS "对象标识",
  u.ldn,
  pp.canvas_pool_id AS pool_id,
  COALESCE(ab.bp_keys_text, '未绑定基带资源') AS bp_keys_text,
  u.slot_label,
  u.slot_no,
  u.model_name AS board_model,
  u.user_label,
  u.hw_func,
  u.func_mode,
  -- 透传硬件运行状态（0=实际在基站上，1=不在位仅网管留存）及所属网元链路状态（正常 / 断链）
  u.hw_run_status,
  u.is_hw_present,
  COALESCE(n.ne_link_status, '') AS ne_link_status,
  COALESCE(n.is_ne_disconnected, FALSE) AS is_ne_disconnected,
  u.mapped_equip_type,
  u.is_all_in_one,
  u.cap_spec_raw,
  u.cap_summary_label,
  u.cap_m,
  u.has_cap_entry,
  u.cap_match_model,
  u.supports_800m,
  pu.total_optical_ports,
  COALESCE(pu.used_optical_ports, 0) AS used_optical_ports,
  pu.free_optical_ports,
  COALESCE(pu.is_port_overflow, FALSE) AS is_port_overflow,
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
FROM cdm_hw u
LEFT JOIN cdm_ne n ON n.ne_id = u.ne_id
LEFT JOIN board_primary_pool pp ON pp.ne_id = u.ne_id AND pp.board_id = u.hw_id
LEFT JOIN board_all_bps ab ON ab.ne_id = u.ne_id AND ab.board_id = u.hw_id
LEFT JOIN board_rat_agg ra ON ra.ne_id = u.ne_id AND ra.board_id = u.hw_id
LEFT JOIN stg_optical_port_usage pu ON pu.ne_id = u.ne_id AND pu."对象标识" = u.hw_id
WHERE u.is_board;

-- 4.6 射频单元开通载波统计表（射频单元不进行容量核查）
CREATE OR REPLACE TABLE stg_rf_carriers_summary AS
WITH grouped AS (
  SELECT
    ne_id,
    rf_id,
    tech,
    tech_group,
    ROUND(bw_m, 4) AS bw_m,
    COUNT(DISTINCT cell_uid) AS carrier_cnt
  FROM cdm_cell_rf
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

-- 4.7 载波逻辑基带板 vs 物理光口板交叉判定（含 FS 背板跨板与 CFS 桥接识别）
CREATE OR REPLACE TABLE stg_carrier_resolved AS
WITH carrier_rf_agg AS (
  SELECT
    b.ne_id,
    b.cell_uid,
    to_json(list(b.rf_id ORDER BY b.rf_id)) AS rf_ids_json,
    string_agg(b.rf_id, ';' ORDER BY b.rf_id) AS rf_ids_text,
    COUNT(*) AS rf_cnt,
    MAX(COALESCE(r.phy_board_id, CASE WHEN aio.is_all_in_one THEN aio.hw_id ELSE NULL END)) AS phy_board_id,
    BOOL_OR(COALESCE(r.via_fs, FALSE)) AS via_fs,
    BOOL_OR(COALESCE(r.via_cfs, FALSE)) AS via_cfs,
    MAX(COALESCE(r.bridge_node_id, '')) AS bridge_node_id,
    COUNT(*) FILTER (WHERE ru.rf_id IS NULL AND aio.hw_id IS NULL) AS missing_rf_cnt
  FROM cdm_cell_rf b
  LEFT JOIN stg_rf_root_board r ON r.ne_id = b.ne_id AND r.rf_id = b.rf_id
  LEFT JOIN stg_rf_units_norm ru ON ru.ne_id = b.ne_id AND ru.rf_id = b.rf_id
  LEFT JOIN cdm_hw aio ON aio.ne_id = b.ne_id AND aio.hw_id = b.rf_id AND aio.is_all_in_one
  GROUP BY b.ne_id, b.cell_uid
),
bp_slot_desc AS (
  SELECT
    bm.ne_id,
    bm.bp_key,
    string_agg(COALESCE(NULLIF(u.slot_no, ''), bm.board_id), ';' ORDER BY TRY_CAST(u.slot_no AS INTEGER) NULLS LAST, bm.board_id) AS bp_slot,
    string_agg(COALESCE(NULLIF(u.model_name, ''), bm.board_id), ';' ORDER BY TRY_CAST(u.slot_no AS INTEGER) NULLS LAST, bm.board_id) AS bp_name
  FROM cdm_bp_map bm
  LEFT JOIN cdm_hw u ON u.ne_id = bm.ne_id AND u.hw_id = bm.board_id
  GROUP BY bm.ne_id, bm.bp_key
)
SELECT
  c.*,
  c.ne_id AS _ne_id,
  n.ne_name AS "网元名称",
  COALESCE(ra.rf_ids_json, json_array()) AS rf_ids_json,
  COALESCE(ra.rf_ids_text, '') AS rf_ids_text,
  COALESCE(ra.rf_cnt, 0) AS rf_cnt,
  COALESCE(ra.missing_rf_cnt, 0) AS missing_rf_cnt,
  COALESCE(ra.phy_board_id, '') AS phy_board_id,
  COALESCE(ra.via_fs, FALSE) AS via_fs,
  COALESCE(ra.via_cfs, FALSE) AS via_cfs,
  COALESCE(ra.bridge_node_id, '') AS bridge_node_id,
  pc.member_board_ids AS ref_board_ids,
  COALESCE(pc.member_board_ids[1], '') AS primary_ref_board_id,
  CASE WHEN pc.member_board_count >= 2 THEN c.bp_key ELSE NULL END AS ref_pool_id,
  COALESCE(sd.bp_slot, '') AS bp_slot,
  COALESCE(sd.bp_name, '') AS bp_name,
  (pc.bp_key IS NULL AND c.bp_key <> '') AS is_bp_missing,
  CASE
    WHEN COALESCE(ra.via_fs, FALSE) AND COALESCE(pc.member_board_ids[1], '') <> '' THEN TRUE
    WHEN COALESCE(ra.phy_board_id, '') <> ''
     AND pc.member_board_ids IS NOT NULL
     AND NOT list_contains(pc.member_board_ids, ra.phy_board_id)
    THEN TRUE
    ELSE FALSE
  END AS is_cross_board
FROM cdm_cell c
LEFT JOIN cdm_ne n ON n.ne_id = c.ne_id
LEFT JOIN carrier_rf_agg ra ON ra.ne_id = c.ne_id AND ra.cell_uid = c.cell_uid
LEFT JOIN stg_bp_pool_cap pc ON pc.ne_id = c.ne_id AND pc.bp_key = c.bp_key
LEFT JOIN bp_slot_desc sd ON sd.ne_id = c.ne_id AND sd.bp_key = c.bp_key;

-- ============================================================================
-- 4.8 核心 SQL 核查与统计报表 (@check / @view)
-- ============================================================================

-- @check id=chk_over_capacity title="基带资源按制式核查超支持能力上限" level=ERROR
-- @export sheet="异常-基带容量超配"
SELECT
  p.ne_id AS _ne_id,
  p.ne_id AS "网元键(子网-网元ID)",
  p.platform AS "制式平台",
  p.bp_key AS "基带资源标识",
  p.member_desc AS "设备组成",
  r.tech_group AS "超配制式",
  CAST(r.cfg_carriers AS VARCHAR) || '载 / ' || fmt_bw(r.cfg_bw_m) AS "已配置载波与带宽",
  r.cap_spec_label AS "支持能力上限",
  'ERROR' AS "核查级别",
  '该基带资源在 ' || r.tech_group || ' 制式下的已配置载波数或带宽超出支持上限' AS "异常说明",
  p._source_file AS "来源文件",
  p._row_num AS "原始行号"
FROM stg_bp_pool_rat_cap r
INNER JOIN stg_bp_pool_cap p ON p.ne_id = r.ne_id AND p.bp_key = r.bp_key
WHERE r.is_over;

-- @view id=view_capacity_check title="容量核查"
-- @export sheet="容量核查"
WITH RECURSIVE valid_multi_pools AS (
  SELECT bm.ne_id, bm.bp_key
  FROM cdm_bp_map bm
  INNER JOIN stg_board_cap b ON b.ne_id = bm.ne_id AND b.board_id = bm.board_id
  GROUP BY bm.ne_id, bm.bp_key
  HAVING COUNT(DISTINCT bm.board_id) >= 2
),
multi_pool_edges AS (
  SELECT DISTINCT bm1.ne_id, bm1.board_id AS src_board, bm2.board_id AS dst_board
  FROM valid_multi_pools vp
  INNER JOIN cdm_bp_map bm1 ON bm1.ne_id = vp.ne_id AND bm1.bp_key = vp.bp_key
  INNER JOIN cdm_bp_map bm2 ON bm2.ne_id = vp.ne_id AND bm2.bp_key = vp.bp_key
  INNER JOIN stg_board_cap b1 ON b1.ne_id = bm1.ne_id AND b1.board_id = bm1.board_id
  INNER JOIN stg_board_cap b2 ON b2.ne_id = bm2.ne_id AND b2.board_id = bm2.board_id
),
pool_reach AS (
  SELECT ne_id, src_board AS start_board, dst_board AS cur_board FROM multi_pool_edges
  UNION
  SELECT r.ne_id, r.start_board, e.dst_board
  FROM pool_reach r
  INNER JOIN multi_pool_edges e ON e.ne_id = r.ne_id AND e.src_board = r.cur_board
),
board_pool_comp AS (
  SELECT ne_id, start_board AS board_id, 'POOL:' || MIN(cur_board) AS comp_id
  FROM pool_reach
  GROUP BY ne_id, start_board
),
board_with_group AS (
  SELECT
    b.ne_id,
    b.platform,
    n.meid,
    b.board_id,
    b.board_model,
    b.func_mode,
    b.has_cap_entry,
    b.cap_match_model,
    (pc.comp_id IS NOT NULL) AS is_pool_group,
    COALESCE(pc.comp_id, 'SINGLE:' || b.board_model || '|' || b.func_mode) AS group_key
  FROM stg_board_cap b
  LEFT JOIN cdm_ne n ON n.ne_id = b.ne_id
  LEFT JOIN board_pool_comp pc ON pc.ne_id = b.ne_id AND pc.board_id = b.board_id
),
group_pool_bp_names AS (
  SELECT g.ne_id, g.group_key, string_agg(DISTINCT vp.bp_key, ',' ORDER BY vp.bp_key) AS pool_bp_names
  FROM board_with_group g
  INNER JOIN cdm_bp_map bm ON bm.ne_id = g.ne_id AND bm.board_id = g.board_id
  INNER JOIN valid_multi_pools vp ON vp.ne_id = bm.ne_id AND vp.bp_key = bm.bp_key
  WHERE g.is_pool_group
  GROUP BY g.ne_id, g.group_key
),
group_model_parts AS (
  SELECT ne_id, group_key, board_model, COUNT(*) AS model_cnt
  FROM board_with_group
  GROUP BY ne_id, group_key, board_model
),
group_model_label AS (
  SELECT
    ne_id,
    group_key,
    COUNT(*) AS distinct_model_cnt,
    string_agg(CASE WHEN model_cnt > 1 THEN board_model || '×' || CAST(model_cnt AS VARCHAR) ELSE board_model END, ' + ' ORDER BY board_model) AS multi_model_text,
    MIN(board_model) AS single_model_text
  FROM group_model_parts
  GROUP BY ne_id, group_key
),
board_groups AS (
  SELECT
    g.ne_id,
    MAX(g.platform) AS platform,
    MAX(g.meid) AS meid,
    g.group_key,
    BOOL_OR(g.is_pool_group) AS is_pool_group,
    BOOL_OR(g.has_cap_entry) AS any_has_cap_entry,
    COUNT(*) AS board_cnt,
    COUNT(DISTINCT COALESCE(g.cap_match_model, '') || '|' || g.func_mode) AS distinct_cap_key_cnt,
    MIN(g.cap_match_model) AS single_cap_match_model,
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
    platform,
    model_name,
    func_mode,
    string_agg(
      CASE
        WHEN max_carriers > 0 THEN tech_group || ' ' || fmt_bw(max_per_bw_m) || ' ' || CAST(max_carriers AS VARCHAR)
        ELSE tech_group || ' ' || fmt_bw(max_total_bw_m)
      END,
      '; ' ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech_group
    ) AS cap_text
  FROM stg_capacity_rat
  GROUP BY platform, model_name, func_mode
),
group_member_cap_parts AS (
  SELECT g.ne_id, g.group_key, g.board_model, g.func_mode, COUNT(*) AS cnt, COALESCE(mc.cap_text, '未配置能力') AS cap_text
  FROM board_with_group g
  LEFT JOIN mode_cap_text mc
    ON mc.platform = g.platform AND mc.model_name = g.cap_match_model AND mc.func_mode = g.func_mode AND g.func_mode <> ''
  GROUP BY g.ne_id, g.group_key, g.board_model, g.func_mode, mc.cap_text
),
group_member_cap_agg AS (
  SELECT
    ne_id, group_key,
    string_agg(board_model || CASE WHEN cnt > 1 THEN '×' || CAST(cnt AS VARCHAR) ELSE '' END || '[' || cap_text || ']', ' + ' ORDER BY board_model, func_mode) AS multi_cap_text
  FROM group_member_cap_parts
  GROUP BY ne_id, group_key
),
group_single_cap_text AS (
  SELECT
    bg.ne_id, bg.group_key,
    CASE WHEN NOT bg.is_pool_group OR bg.distinct_cap_key_cnt = 1 THEN mc.cap_text ELSE mca.multi_cap_text END AS single_cap_text
  FROM board_groups bg
  LEFT JOIN mode_cap_text mc
    ON mc.platform = bg.platform AND mc.model_name = bg.single_cap_match_model AND mc.func_mode = bg.single_func_mode AND bg.single_func_mode <> ''
  LEFT JOIN group_member_cap_agg mca ON mca.ne_id = bg.ne_id AND mca.group_key = bg.group_key
),
group_cap_rat AS (
  SELECT
    g.ne_id, g.group_key, cr.tech_group,
    SUM(cr.max_carriers) AS total_carriers,
    MIN(cr.max_per_bw_m) AS min_per_bw_m,
    MAX(cr.max_per_bw_m) AS max_per_bw_m,
    ROUND(SUM(cr.max_total_bw_m), 4) AS total_bw_m
  FROM board_with_group g
  INNER JOIN stg_capacity_rat cr
    ON cr.platform = g.platform AND cr.model_name = g.cap_match_model AND cr.func_mode = g.func_mode AND g.func_mode <> ''
  GROUP BY g.ne_id, g.group_key, cr.tech_group
),
group_total_cap_text AS (
  SELECT
    ne_id, group_key,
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
  SELECT DISTINCT bg.ne_id, bg.group_key, c.cell_uid, c.tech, c.tech_group, ROUND(c.bw_m, 4) AS bw_m
  FROM board_groups bg
  INNER JOIN cdm_bp_map bm ON bm.ne_id = bg.ne_id AND list_contains(bg.group_board_ids, bm.board_id)
  INNER JOIN cdm_cell c ON c.ne_id = bm.ne_id AND c.bp_key = bm.bp_key
),
group_used_text AS (
  SELECT
    ne_id, group_key,
    string_agg(tech || ' ' || fmt_bw(bw_m) || ' ' || CAST(cnt AS VARCHAR), '; ' ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech, bw_m DESC) AS used_text
  FROM (
    SELECT ne_id, group_key, tech, tech_group, bw_m, COUNT(*) AS cnt
    FROM group_used_carriers_dedup
    GROUP BY ne_id, group_key, tech, tech_group, bw_m
  ) sub
  GROUP BY ne_id, group_key
),
group_used_by_rat AS (
  SELECT ne_id, group_key, tech_group, COUNT(*) AS used_carriers, ROUND(SUM(bw_m), 4) AS used_bw_m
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
    k.ne_id, k.group_key,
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
  LEFT JOIN group_cap_rat cap ON cap.ne_id = k.ne_id AND cap.group_key = k.group_key AND cap.tech_group = k.tech_group
  LEFT JOIN group_used_by_rat u ON u.ne_id = k.ne_id AND u.group_key = k.group_key AND u.tech_group = k.tech_group
  GROUP BY k.ne_id, k.group_key
)
SELECT
  bg.ne_id AS _ne_id,
  COALESCE(NULLIF(bg.meid, ''), bg.ne_id) AS "网元id",
  bg.platform AS "制式平台",
  bg.display_model AS "基带板型号",
  COALESCE(sct.single_cap_text, '未配置能力') AS "支持能力",
  bg.board_cnt AS "个数",
  COALESCE(tct.total_cap_text, '未配置能力') AS "总容量",
  COALESCE(ut.used_text, '未开通') AS "已开通",
  CASE WHEN NOT bg.any_has_cap_entry THEN '未配置能力' ELSE COALESCE(rt.rem_text, '未配置能力') END AS "剩余容量"
FROM board_groups bg
LEFT JOIN group_single_cap_text sct ON sct.ne_id = bg.ne_id AND sct.group_key = bg.group_key
LEFT JOIN group_total_cap_text tct ON tct.ne_id = bg.ne_id AND tct.group_key = bg.group_key
LEFT JOIN group_used_text ut ON ut.ne_id = bg.ne_id AND ut.group_key = bg.group_key
LEFT JOIN group_rem_text rt ON rt.ne_id = bg.ne_id AND rt.group_key = bg.group_key
ORDER BY bg.platform, bg.ne_id, bg.is_pool_group DESC, bg.display_model;

-- @view id=stat_mixed_ne_summary title="混网网元多制式配置与光口汇总"
-- @export sheet="网元配置汇总"
SELECT
  n.ne_id AS _ne_id,
  n.subnet_id AS "子网",
  n.meid AS "网元ID",
  n.ne_name AS "网元名称",
  n.ne_type AS "网元类型",
  n.platform AS "制式平台",
  COALESCE(NULLIF(n.ne_link_status, ''), '—') AS "网元链路状态",
  (SELECT COUNT(*) FROM stg_board_cap b WHERE b.ne_id = n.ne_id) AS "基带板数",
  (SELECT COUNT(*) FROM stg_rf_units_norm r WHERE r.ne_id = n.ne_id) AS "射频单元数",
  (SELECT COALESCE(SUM(b.free_optical_ports), 0) FROM stg_board_cap b WHERE b.ne_id = n.ne_id) AS "基带板空闲光口总数",
  (SELECT COUNT(*) FROM cdm_cell c WHERE c.ne_id = n.ne_id AND c.tech_group = 'NR') AS "NR载波数",
  (SELECT COUNT(*) FROM cdm_cell c WHERE c.ne_id = n.ne_id AND c.tech_group = 'FDL') AS "FDD-LTE载波数",
  (SELECT COUNT(*) FROM cdm_cell c WHERE c.ne_id = n.ne_id AND c.tech_group = 'NB') AS "NB-IoT载波数",
  (SELECT COUNT(*) FROM stg_carrier_resolved cr WHERE cr.ne_id = n.ne_id AND cr.is_cross_board) AS "跨板基带载波数"
FROM cdm_ne n
ORDER BY n.platform, n.ne_id;

-- ============================================================================
-- 4.9 物化 6 张固定名称的前端拓扑契约视图 (v_ui_*)
-- ============================================================================

CREATE OR REPLACE TABLE v_ui_ne_list AS
SELECT
  n.ne_id,
  json_object(
    '子网', n.subnet_id,
    '网元ID', n.meid,
    '网元名称', n.ne_name,
    '网元类型', n.ne_type,
    '制式平台', n.platform,
    '网元链路状态', COALESCE(NULLIF(n.ne_link_status, ''), '—'),
    '基带板数', (SELECT COUNT(*) FROM stg_board_cap b WHERE b.ne_id = n.ne_id),
    '基带空闲光口', (
      SELECT CASE
        WHEN COUNT(b.total_optical_ports) > 0
          THEN CAST(COALESCE(SUM(b.free_optical_ports), 0) AS VARCHAR) || '/' || CAST(COALESCE(SUM(b.total_optical_ports), 0) AS VARCHAR)
        ELSE '—'
      END
      FROM stg_board_cap b WHERE b.ne_id = n.ne_id
    ),
    '射频单元数', (SELECT COUNT(*) FROM stg_rf_units_norm r WHERE r.ne_id = n.ne_id),
    '载波总数', (SELECT COUNT(*) FROM cdm_cell c WHERE c.ne_id = n.ne_id),
    '制式分布', COALESCE(
      (SELECT string_agg(tech || ':' || CAST(cnt AS VARCHAR), ' / ' ORDER BY tech)
       FROM (SELECT tech, COUNT(*) AS cnt FROM cdm_cell c WHERE c.ne_id = n.ne_id GROUP BY tech)),
      '无载波'
    ),
    '核查ERROR数', (
      (SELECT COUNT(*) FROM stg_rf_units_norm r WHERE r.ne_id = n.ne_id AND NOT r.has_uplink_fiber) +
      (SELECT COUNT(*) FROM stg_bp_pool_rat_cap pr WHERE pr.ne_id = n.ne_id AND pr.is_over) +
      (SELECT COUNT(*) FROM stg_optical_port_usage pu WHERE pu.ne_id = n.ne_id AND pu.is_port_overflow) +
      (SELECT COUNT(*) FROM stg_carrier_resolved cr WHERE cr.ne_id = n.ne_id AND cr.is_bp_missing)
    ),
    '跨板基带数', (SELECT COUNT(*) FROM stg_carrier_resolved cr WHERE cr.ne_id = n.ne_id AND cr.is_cross_board)
  ) AS ext_json
FROM cdm_ne n
ORDER BY n.platform, n.ne_id;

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
        'detail', COALESCE(NULLIF(p.rat_summary_text, ''), '已配置载波数或带宽超出支持能力上限')
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', p._source_file, 'row', p._row_num)) AS trace_json,
  json_object(
    '制式平台', p.platform,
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
        'config_rate', f.protocol
      ) ORDER BY f.source_port_no
    )) AS ports_json
  FROM (
    SELECT DISTINCT ne_id, source_node, source_port_no, protocol
    FROM cdm_fiber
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
        'detail', '存在制式的已配置载波数或带宽超出功能模式 "' || COALESCE(NULLIF(b.func_mode, ''), b.board_model) || '" 的支持能力'
      )
    )
    WHEN b.is_port_overflow THEN json_array(
      json_object(
        'check_id', 'chk_optical_port_overflow',
        'level', 'ERROR',
        'title', '光口占用超设备光口上限',
        'detail', '已用光口 ' || CAST(b.used_optical_ports AS VARCHAR) || ' 超过字典配置光口数 ' || CAST(b.total_optical_ports AS VARCHAR)
      )
    )
    WHEN NOT b.has_cap_entry THEN json_array(
      json_object(
        'check_id', 'chk_missing_capacity',
        'level', 'WARN',
        'title', '缺少单板支持能力配置',
        'detail', '功能模式 "' || COALESCE(NULLIF(b.func_mode, ''), '空') || '" 未在能力字典中配置'
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', b._source_file, 'row', b._row_num)) AS trace_json,
  json_object(
    '制式平台', b.platform,
    'LDN', b.ldn,
    '对象标识', b.board_id,
    '设备型号', b.board_model,
    '设备类型', COALESCE(NULLIF(b.mapped_equip_type, ''), '基带板'),
    '功能模式', COALESCE(NULLIF(b.func_mode, ''), '—'),
    '运行状态', hw_run_status_label(b.hw_run_status),
    '网元链路状态', COALESCE(NULLIF(b.ne_link_status, ''), '—'),
    '支持能力定义', COALESCE(NULLIF(b.cap_spec_raw, ''), COALESCE(NULLIF(b.cap_summary_label, ''), '—')),
    '用户定义信息', COALESCE(NULLIF(b.user_label, ''), '—'),
    '槽位编号', COALESCE(NULLIF(b.slot_no, ''), '—'),
    '总光口数', COALESCE(CAST(b.total_optical_ports AS VARCHAR), '未配置'),
    '已用光口数', b.used_optical_ports,
    '空闲光口数', COALESCE(CAST(b.free_optical_ports AS VARCHAR), '—'),
    '关联基带资源', b.bp_keys_text,
    'platform', b.platform,
    'hw_run_status', b.hw_run_status,
    'is_hw_present', b.is_hw_present,
    'is_ne_disconnected', b.is_ne_disconnected,
    'total_optical_ports', b.total_optical_ports,
    'used_optical_ports', b.used_optical_ports,
    'free_optical_ports', b.free_optical_ports,
    'rat_capacities', b.rat_capacities_json
  ) AS ext_json
FROM stg_board_cap b
LEFT JOIN board_ports bp ON bp.ne_id = b.ne_id AND bp.board_id = b.board_id;

CREATE OR REPLACE TABLE v_ui_rf_units AS
WITH rf_ports_raw AS (
  SELECT DISTINCT
    f.ne_id,
    f.target_node AS rf_id,
    'IN' AS direction,
    f.target_port_no AS port_no,
    f.target_node || ':' || f.target_port_no AS port_id,
    'CONNECTED' AS config_status,
    f.protocol AS config_rate
  FROM cdm_fiber f
  UNION ALL
  SELECT DISTINCT
    f.ne_id,
    f.source_node AS rf_id,
    'OUT' AS direction,
    f.source_port_no AS port_no,
    f.source_node || ':' || f.source_port_no AS port_id,
    'CONNECTED' AS config_status,
    f.protocol AS config_rate
  FROM cdm_fiber f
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
        'config_rate', config_rate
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
        'title', '孤立射频单元(无上联线缆)',
        'detail', '对象标识 ' || r.rf_id || ' 未找到任何上联物理光口或以太网线连接'
      )
    )
    WHEN r.is_port_overflow THEN json_array(
      json_object(
        'check_id', 'chk_optical_port_overflow',
        'level', 'ERROR',
        'title', '射频单元光口超上限',
        'detail', '已用光口 ' || CAST(r.used_optical_ports AS VARCHAR) || ' 超过字典光口数 ' || CAST(r.total_optical_ports AS VARCHAR)
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', r._source_file, 'row', r._row_num)) AS trace_json,
  json_object(
    '制式平台', r.platform,
    'LDN', r.ldn,
    '对象标识', r.rf_id,
    '设备型号', r.device_name,
    '功能模式', COALESCE(NULLIF(r.func_mode, ''), '—'),
    '运行状态', hw_run_status_label(r.hw_run_status),
    '网元链路状态', COALESCE(NULLIF(r.ne_link_status, ''), '—'),
    '用户定义信息', COALESCE(NULLIF(r.user_label, ''), '—'),
    '总光口数', COALESCE(CAST(r.total_optical_ports AS VARCHAR), '未配置'),
    '已用光口数', r.used_optical_ports,
    '空闲光口数', COALESCE(CAST(r.free_optical_ports AS VARCHAR), '—'),
    '开通载波明细', COALESCE(cs.carriers_text, '未开通载波'),
    '物理光口归属板', COALESCE(r.phy_board_id, '未连接到基带板'),
    'platform', r.platform,
    'hw_run_status', r.hw_run_status,
    'is_hw_present', r.is_hw_present,
    'is_ne_disconnected', r.is_ne_disconnected,
    'total_optical_ports', r.total_optical_ports,
    'used_optical_ports', r.used_optical_ports,
    'free_optical_ports', r.free_optical_ports,
    'carriers_summary', COALESCE(cs.carriers_summary_json, json_array()),
    'skip_capacity_check', TRUE
  ) AS ext_json
FROM stg_rf_units_norm r
LEFT JOIN rf_ports_agg rp ON rp.ne_id = r.ne_id AND rp.rf_id = r.rf_id
LEFT JOIN stg_rf_carriers_summary cs ON cs.ne_id = r.ne_id AND cs.rf_id = r.rf_id;

CREATE OR REPLACE TABLE v_ui_fibers AS
SELECT
  f.ne_id,
  f.cable_id AS edge_id,
  f.source_node,
  f.source_node || ':' || f.source_port_no AS source_port,
  f.target_node,
  f.target_node || ':' || f.target_port_no AS target_port,
  COALESCE(p.hop_no, 1) AS hop_no,
  f.protocol,
  f.source_port_no || '→' || f.target_port_no AS config_rate,
  json_array() AS alerts_json,
  json_array(json_object('file', f._source_file, 'row', f._row_num)) AS trace_json,
  json_object(
    '制式平台', f.platform,
    '介质类型', f.media_type,
    'LDN', f.ldn,
    '对象标识', f.cable_id,
    '上级接口', f.upper_iface,
    '下级接口', f.lower_iface
  ) AS ext_json
FROM cdm_fiber f
LEFT JOIN stg_rf_phy_path p ON p.ne_id = f.ne_id AND p.cable_id = f.cable_id
WHERE f.source_node <> '' AND f.target_node <> '';

CREATE OR REPLACE TABLE v_ui_cells AS
SELECT
  cr.ne_id,
  cr.cell_uid AS cell_id,
  CASE
    WHEN cr.carrier_id <> '' AND cr.carrier_id <> '0'
      THEN cr.cell_user_label || ' [C' || cr.carrier_id || ']'
    WHEN cr.tech_group = 'FDL' AND cr.super_cell_id IS NOT NULL
      THEN cr.cell_user_label || ' [' || cr.bp_key || ']'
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
        'detail', 'bp_key="' || cr.bp_key || '" 未找到对应基带硬件/基带池'
      )
    )
    WHEN cr.missing_rf_cnt > 0 THEN json_array(
      json_object(
        'check_id', 'chk_missing_ref',
        'level', 'ERROR',
        'title', '引用射频单元缺失',
        'detail', '载波关联的射频硬件存在未在硬件表注册的对象'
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
    '制式平台', cr.platform,
    '制式', cr.tech,
    'gNB/eNB ID', cr.g_or_enb_id,
    '小区ID', cr.phys_cell_id,
    '载波ID', COALESCE(NULLIF(cr.carrier_id, ''), '—'),
    '小区部分标识', CASE
      WHEN cr.cell_part_id IS NOT NULL AND cr.super_cell_id IS NOT NULL THEN
        CAST(cr.cell_part_id AS VARCHAR) || CASE WHEN cr.cell_part_id = 0 THEN ' (主载波)' ELSE ' (辅载波)' END
      WHEN cr.cell_part_id IS NOT NULL THEN CAST(cr.cell_part_id AS VARCHAR)
      ELSE '—'
    END,
    'CPList LDN', COALESCE(NULLIF(cr.cp_ldn, ''), '—'),
    'cp_part_id', cr.cell_part_id,
    '射频应用模式', COALESCE(NULLIF(cr.rf_app_mode, ''), '—'),
    '频段', cr.freq_band,
    '频点', cr.cell_frequency,
    'PLMN', cr.cell_plmn,
    '基带资源(bp_key)', cr.bp_key,
    '引用槽位(bp_slot)', cr.bp_slot,
    '引用单板型号(bp_name)', cr.bp_name,
    '引用射频(rru_key)', cr.rf_ids_text,
    'via_fs', cr.via_fs,
    'via_cfs', cr.via_cfs,
    'bridge_node_id', cr.bridge_node_id,
    'ref_board_ids', COALESCE(cr.ref_board_ids, [])
  ) AS ext_json
FROM stg_carrier_resolved cr;
