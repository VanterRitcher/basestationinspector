-- ============================================================================
-- BaseStation-Inspector 演示场景模板：4G/5G 共模基站静态配置核查与级联拓扑
-- 纯离线静态核查 · 严格遵循模块 A 注释指令协议与模块 B 6 张前端契约视图规范
-- ============================================================================

-- 1. 声明数据源映射规则
-- @source table=raw_bbu_board file_regex=".*(单板|BOARD).*" must_cols="网元ID,网元名称,框号,槽位号,单板ID,支持能力M" optional=false
-- @source table=raw_rf_unit file_regex=".*(射频|RF).*" must_cols="网元ID,射频ID,设备类型,设备名称,支持带宽M" optional=false
-- @source table=raw_fiber_link file_regex=".*(光口|光纤|FIBER).*" must_cols="网元ID,光路ID,源设备ID,宿设备ID,协议类型" optional=false
-- @source table=raw_cell_cfg file_regex=".*(小区|CELL).*" must_cols="网元ID,小区ID,小区名称,配置带宽M,发射射频ID列表,基带引用板ID" optional=false
-- @source table=raw_prru_link file_regex=".*(pRRU|室分).*" must_cols="网元ID,PB设备ID,pRRU设备ID,PB端口" optional=true fallback_cols="网元ID,PB设备ID,PB端口,pRRU设备ID,pRRU端口,协议类型,配置速率,级联跳数"

-- ============================================================================
-- 2. 中间清洗与静态容量核算层（全部在 DuckDB :memory: 中物化）
-- ============================================================================

-- 合并主干光路与可选的室分 PB->pRRU 级联光路
CREATE OR REPLACE TABLE stg_all_fibers AS
SELECT
  "网元ID" AS ne_id,
  "光路ID" AS edge_id,
  "源设备ID" AS source_node,
  "源设备ID" || ':P' || "源光口号" AS source_port,
  "源光口号" AS source_port_no,
  "宿设备ID" AS target_node,
  "宿设备ID" || ':P' || "宿光口号" AS target_port,
  "宿光口号" AS target_port_no,
  TRY_CAST("级联跳数" AS INTEGER) AS hop_no,
  "协议类型" AS protocol,
  "配置速率" AS config_rate,
  "光纤长度m" AS fiber_len_m,
  _source_file,
  _row_num
FROM raw_fiber_link
UNION ALL
SELECT
  "网元ID" AS ne_id,
  'PB_F_' || "PB设备ID" || '_' || "pRRU设备ID" AS edge_id,
  "PB设备ID" AS source_node,
  "PB设备ID" || ':P' || "PB端口" AS source_port,
  "PB端口" AS source_port_no,
  "pRRU设备ID" AS target_node,
  "pRRU设备ID" || ':P' || COALESCE(NULLIF("pRRU端口", ''), '0') AS target_port,
  COALESCE(NULLIF("pRRU端口", ''), '0') AS target_port_no,
  COALESCE(TRY_CAST("级联跳数" AS INTEGER), 2) AS hop_no,
  COALESCE(NULLIF("协议类型", ''), 'eCPRI') AS protocol,
  COALESCE(NULLIF("配置速率", ''), '10G') AS config_rate,
  '室分光电复合缆' AS fiber_len_m,
  _source_file,
  _row_num
FROM raw_prru_link
WHERE COALESCE("PB设备ID", '') <> '' AND COALESCE("pRRU设备ID", '') <> '';

-- 展开小区 -> 射频单元 1:N 映射（兼容单个 AAU/RRU 与多 pRRU 射频合并）
CREATE OR REPLACE TABLE stg_cell_rf_map AS
SELECT
  "网元ID" AS ne_id,
  "小区ID" AS cell_id,
  "小区名称" AS cell_name,
  TRY_CAST("配置带宽M" AS DOUBLE) AS bw_m,
  "基带引用板ID" AS ref_board_id,
  NULLIF("基带引用池ID", '') AS ref_pool_id,
  "物理光口板ID" AS phy_board_id,
  TRIM(rf_item) AS rf_id
FROM raw_cell_cfg,
UNNEST(string_split("发射射频ID列表", '|')) AS t(rf_item)
WHERE TRIM(rf_item) <> '';

-- 单板静态配置容量核算（汇总逻辑引用到该板的全部小区带宽）
CREATE OR REPLACE TABLE stg_board_cap AS
SELECT
  b."网元ID" AS ne_id,
  b."单板ID" AS board_id,
  NULLIF(b."基带池ID", '') AS pool_id,
  NULLIF(b."基带池名称", '') AS pool_name,
  b."框号" || '框-' || b."槽位号" || '槽' AS slot_label,
  b."单板型号" AS board_model,
  COALESCE(TRY_CAST(b."支持能力M" AS DOUBLE), 0) AS cap_m,
  COALESCE(SUM(TRY_CAST(c."配置带宽M" AS DOUBLE)), 0) AS cfg_m,
  CASE
    WHEN COALESCE(TRY_CAST(b."支持能力M" AS DOUBLE), 0) > 0
    THEN ROUND(COALESCE(SUM(TRY_CAST(c."配置带宽M" AS DOUBLE)), 0) / TRY_CAST(b."支持能力M" AS DOUBLE), 4)
    ELSE 0
  END AS cfg_ratio,
  COALESCE(TRY_CAST(b."光口总数" AS INTEGER), 4) AS total_ports,
  b."备注" AS remark,
  b._source_file,
  b._row_num
FROM raw_bbu_board b
LEFT JOIN raw_cell_cfg c
  ON c."网元ID" = b."网元ID" AND c."基带引用板ID" = b."单板ID"
GROUP BY
  b."网元ID", b."单板ID", b."基带池ID", b."基带池名称",
  b."框号", b."槽位号", b."单板型号", b."支持能力M",
  b."光口总数", b."备注", b._source_file, b._row_num;

-- 射频单元静态配置容量核算
CREATE OR REPLACE TABLE stg_rf_cap AS
SELECT
  r."网元ID" AS ne_id,
  r."射频ID" AS rf_id,
  UPPER(r."设备类型") AS unit_type,
  r."设备名称" AS label,
  r."硬件型号" AS hw_model,
  r."频段" AS freq_band,
  r."工作模式" AS work_mode,
  COALESCE(TRY_CAST(r."支持带宽M" AS DOUBLE), 0) AS cap_m,
  r."支持能力描述" AS capability_label,
  COALESCE(SUM(m.bw_m), 0) AS cfg_m,
  CASE
    WHEN COALESCE(TRY_CAST(r."支持带宽M" AS DOUBLE), 0) > 0
    THEN ROUND(COALESCE(SUM(m.bw_m), 0) / TRY_CAST(r."支持带宽M" AS DOUBLE), 4)
    ELSE 0
  END AS cfg_ratio,
  EXISTS (
    SELECT 1 FROM stg_all_fibers f
    WHERE f.ne_id = r."网元ID" AND f.target_node = r."射频ID"
  ) AS has_uplink,
  r._source_file,
  r._row_num
FROM raw_rf_unit r
LEFT JOIN stg_cell_rf_map m
  ON m.ne_id = r."网元ID" AND m.rf_id = r."射频ID"
GROUP BY
  r."网元ID", r."射频ID", r."设备类型", r."设备名称",
  r."硬件型号", r."频段", r."工作模式", r."支持带宽M",
  r."支持能力描述", r._source_file, r._row_num;

-- ============================================================================
-- 3. 声明静态核查规则输出（@check）与定制统计视图（@view）
-- ============================================================================

-- @check id=chk_orphan_rf title="射频单元未匹配到基带板(无上联光纤)" level=ERROR
-- @export sheet="异常-孤立射频单元"
SELECT
  ne_id AS "网元ID",
  rf_id AS "射频ID",
  unit_type AS "设备类型",
  label AS "设备名称",
  freq_band AS "频段",
  'ERROR' AS "核查级别",
  '该射频单元在光口连接表中无任何上联光纤记录，未匹配到基带板' AS "异常说明",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_rf_cap
WHERE NOT has_uplink;

-- @check id=chk_over_capacity title="单板或射频单元静态配置超能力上限" level=ERROR
-- @export sheet="异常-静态容量超配"
SELECT
  ne_id AS "网元ID",
  '基带板' AS "对象类型",
  board_id AS "对象ID",
  slot_label || ' (' || board_model || ')' AS "对象名称",
  CAST(CAST(cap_m AS INTEGER) AS VARCHAR) || 'M' AS "硬件支持上限",
  CAST(CAST(cfg_m AS INTEGER) AS VARCHAR) || 'M' AS "已配置带宽汇总",
  CAST(ROUND(cfg_ratio * 100, 1) AS VARCHAR) || '%' AS "静态占用率",
  'ERROR' AS "核查级别",
  '基带板逻辑引用的小区总配置带宽超出单板静态支持上限' AS "异常说明",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_board_cap
WHERE cfg_ratio > 1.0
UNION ALL
SELECT
  ne_id AS "网元ID",
  unit_type AS "对象类型",
  rf_id AS "对象ID",
  label AS "对象名称",
  CAST(CAST(cap_m AS INTEGER) AS VARCHAR) || 'M' AS "硬件支持上限",
  CAST(CAST(cfg_m AS INTEGER) AS VARCHAR) || 'M' AS "已配置带宽汇总",
  CAST(ROUND(cfg_ratio * 100, 1) AS VARCHAR) || '%' AS "静态占用率",
  'ERROR' AS "核查级别",
  '射频单元下挂小区总配置带宽超出硬件支持上限' AS "异常说明",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_rf_cap
WHERE unit_type <> 'PB' AND cfg_ratio > 1.0;

-- @check id=chk_cross_board_ref title="跨板基带资源引用核查" level=WARN
-- @export sheet="预警-跨板基带引用"
SELECT
  c."网元ID" AS "网元ID",
  c."小区ID" AS "小区ID",
  c."小区名称" AS "小区名称",
  c."配置带宽M" || 'M' AS "配置带宽",
  phy.slot_label || ' (' || CAST(CAST(phy.cap_m AS INTEGER) AS VARCHAR) || 'M)' AS "物理光口归属板",
  ref.slot_label || ' (' || CAST(CAST(ref.cap_m AS INTEGER) AS VARCHAR) || 'M)' AS "逻辑基带引用板",
  'WARN' AS "核查级别",
  '光口连 ' || CAST(CAST(phy.cap_m AS INTEGER) AS VARCHAR) || 'M 板，基带引用 ' || CAST(CAST(ref.cap_m AS INTEGER) AS VARCHAR) || 'M 板（需确认池内跨板资源规划）' AS "核查说明",
  c._source_file AS "来源文件",
  c._row_num AS "原始行号"
FROM raw_cell_cfg c
LEFT JOIN stg_board_cap phy ON phy.ne_id = c."网元ID" AND phy.board_id = c."物理光口板ID"
LEFT JOIN stg_board_cap ref ON ref.ne_id = c."网元ID" AND ref.board_id = c."基带引用板ID"
WHERE c."基带引用板ID" <> c."物理光口板ID";

-- @view id=stat_board_capacity title="基带板静态配置容量统计"
-- @export sheet="基带板容量统计"
SELECT
  ne_id AS "网元ID",
  COALESCE(pool_name, '独立单板') AS "所属基带池",
  slot_label AS "框槽位",
  board_model AS "单板型号",
  CAST(CAST(cap_m AS INTEGER) AS VARCHAR) || 'M' AS "支持能力",
  CAST(CAST(cfg_m AS INTEGER) AS VARCHAR) || 'M' AS "已配置带宽",
  CAST(ROUND(cfg_ratio * 100, 1) AS VARCHAR) || '%' AS "静态占用率",
  CASE
    WHEN cfg_ratio > 1.0 THEN '超配异常'
    WHEN cfg_ratio >= 0.85 THEN '高占用预警'
    ELSE '正常'
  END AS "核查状态",
  _source_file AS "来源文件",
  _row_num AS "原始行号"
FROM stg_board_cap
ORDER BY ne_id, board_id;

-- @view id=stat_ne_summary title="网元级静态配置汇总统计"
-- @export sheet="网元配置汇总"
SELECT
  b."网元ID" AS "网元ID",
  MAX(b."网元名称") AS "网元名称",
  MAX(b."区县") AS "区县",
  MAX(b."制式") AS "制式",
  COUNT(DISTINCT b."单板ID") AS "基带板数",
  (SELECT COUNT(*) FROM raw_rf_unit r WHERE r."网元ID" = b."网元ID") AS "射频单元数",
  (SELECT COUNT(*) FROM raw_cell_cfg c WHERE c."网元ID" = b."网元ID") AS "逻辑小区数",
  (SELECT COUNT(*) FROM raw_cell_cfg c WHERE c."网元ID" = b."网元ID" AND c."基带引用板ID" <> c."物理光口板ID") AS "跨板小区数",
  CAST(CAST(SUM(TRY_CAST(b."支持能力M" AS DOUBLE)) AS INTEGER) AS VARCHAR) || 'M' AS "总基带能力"
FROM raw_bbu_board b
GROUP BY b."网元ID"
ORDER BY b."网元ID";

-- ============================================================================
-- 4. 物化 6 张固定名称的前端展示契约视图（v_ui_*）
-- ============================================================================

-- 4.1 v_ui_ne_list
CREATE OR REPLACE TABLE v_ui_ne_list AS
SELECT
  b."网元ID" AS ne_id,
  json_object(
    '网元名称', MAX(b."网元名称"),
    '区县', MAX(b."区县"),
    '制式', MAX(b."制式"),
    '基带板数', COUNT(DISTINCT b."单板ID"),
    '射频单元数', (SELECT COUNT(*) FROM raw_rf_unit r WHERE r."网元ID" = b."网元ID"),
    '逻辑小区数', (SELECT COUNT(*) FROM raw_cell_cfg c WHERE c."网元ID" = b."网元ID"),
    '核查ERROR数', (
      (SELECT COUNT(*) FROM stg_rf_cap r WHERE r.ne_id = b."网元ID" AND NOT r.has_uplink) +
      (SELECT COUNT(*) FROM stg_board_cap sb WHERE sb.ne_id = b."网元ID" AND sb.cfg_ratio > 1.0) +
      (SELECT COUNT(*) FROM stg_rf_cap sr WHERE sr.ne_id = b."网元ID" AND sr.unit_type <> 'PB' AND sr.cfg_ratio > 1.0)
    ),
    '跨板预警数', (
      SELECT COUNT(*) FROM raw_cell_cfg c
      WHERE c."网元ID" = b."网元ID" AND c."基带引用板ID" <> c."物理光口板ID"
    )
  ) AS ext_json
FROM raw_bbu_board b
GROUP BY b."网元ID"
ORDER BY b."网元ID";

-- 4.2 v_ui_pools
CREATE OR REPLACE TABLE v_ui_pools AS
SELECT
  ne_id,
  pool_id,
  MAX(pool_name) AS pool_name,
  CAST(CAST(SUM(cap_m) AS INTEGER) AS VARCHAR) || 'M' AS total_capacity,
  CAST(CAST(SUM(cfg_m) AS INTEGER) AS VARCHAR) || 'M' AS configured_capacity,
  CASE
    WHEN SUM(cap_m) > 0 THEN ROUND(SUM(cfg_m) / SUM(cap_m), 4)
    ELSE 0
  END AS configured_ratio,
  CASE
    WHEN SUM(cap_m) > 0 AND SUM(cfg_m) / SUM(cap_m) > 1.0
    THEN json_array(json_object('check_id', 'chk_over_capacity', 'level', 'ERROR', 'title', '基带池静态配置超出聚合上限', 'detail', '池内小区配置带宽汇总超出所有基带板聚合支持能力'))
    ELSE json_array()
  END AS alerts_json,
  json_group_array(json_object('file', _source_file, 'row', _row_num)) AS trace_json,
  json_object(
    '成员板数量', COUNT(*),
    '池化模式', '静态资源池化核算'
  ) AS ext_json
FROM stg_board_cap
WHERE pool_id IS NOT NULL
GROUP BY ne_id, pool_id;

-- 4.3 v_ui_boards
CREATE OR REPLACE TABLE v_ui_boards AS
WITH board_ports AS (
  SELECT
    b.ne_id,
    b.board_id,
    to_json(list(
      json_object(
        'port_id', b.board_id || ':P' || CAST(p.port_no AS VARCHAR),
        'port_no', CAST(p.port_no AS VARCHAR),
        'direction', 'OUT',
        'config_status', CASE WHEN f.edge_id IS NOT NULL THEN 'CONNECTED' ELSE 'FREE' END,
        'config_rate', COALESCE(f.config_rate, '')
      ) ORDER BY p.port_no
    )) AS ports_json
  FROM stg_board_cap b
  CROSS JOIN range(0, 6) AS p(port_no)
  LEFT JOIN stg_all_fibers f
    ON f.ne_id = b.ne_id
    AND f.source_node = b.board_id
    AND f.source_port_no = CAST(p.port_no AS VARCHAR)
  WHERE p.port_no < LEAST(b.total_ports, 4) OR f.edge_id IS NOT NULL
  GROUP BY b.ne_id, b.board_id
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
    WHEN b.cfg_ratio > 1.0 THEN json_array(
      json_object(
        'check_id', 'chk_over_capacity',
        'level', 'ERROR',
        'title', '单板静态配置超能力上限',
        'detail', '已配置小区带宽 ' || CAST(CAST(b.cfg_m AS INTEGER) AS VARCHAR) || 'M 超出单板支持上限 ' || CAST(CAST(b.cap_m AS INTEGER) AS VARCHAR) || 'M'
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', b._source_file, 'row', b._row_num)) AS trace_json,
  json_object(
    '光口规格总数', b.total_ports,
    '备注', COALESCE(b.remark, '—')
  ) AS ext_json
FROM stg_board_cap b
LEFT JOIN board_ports bp ON bp.ne_id = b.ne_id AND bp.board_id = b.board_id;

-- 4.4 v_ui_rf_units
CREATE OR REPLACE TABLE v_ui_rf_units AS
WITH rf_in_ports AS (
  SELECT
    r.ne_id,
    r.rf_id,
    'IN' AS direction,
    COALESCE(f.target_port_no, '0') AS port_no,
    r.rf_id || ':P' || COALESCE(f.target_port_no, '0') AS port_id,
    CASE WHEN f.edge_id IS NOT NULL THEN 'CONNECTED' ELSE 'ERROR' END AS config_status,
    COALESCE(f.config_rate, '') AS config_rate
  FROM stg_rf_cap r
  LEFT JOIN stg_all_fibers f
    ON f.ne_id = r.ne_id AND f.target_node = r.rf_id
),
rf_out_ports AS (
  SELECT
    f.ne_id,
    f.source_node AS rf_id,
    'OUT' AS direction,
    f.source_port_no AS port_no,
    f.source_port AS port_id,
    'CONNECTED' AS config_status,
    f.config_rate
  FROM stg_all_fibers f
  INNER JOIN stg_rf_cap r ON r.ne_id = f.ne_id AND r.rf_id = f.source_node
),
all_rf_ports AS (
  SELECT * FROM rf_in_ports
  UNION ALL
  SELECT * FROM rf_out_ports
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
      ) ORDER BY direction, TRY_CAST(port_no AS INTEGER)
    )) AS ports_json
  FROM all_rf_ports
  GROUP BY ne_id, rf_id
)
SELECT
  r.ne_id,
  r.rf_id,
  r.unit_type,
  r.label,
  r.capability_label,
  CAST(CAST(r.cfg_m AS INTEGER) AS VARCHAR) || 'M' AS configured_capacity,
  r.cfg_ratio AS configured_ratio,
  COALESCE(rp.ports_json, json_array()) AS ports_json,
  CASE
    WHEN NOT r.has_uplink THEN json_array(
      json_object(
        'check_id', 'chk_orphan_rf',
        'level', 'ERROR',
        'title', '射频单元未匹配到基带板',
        'detail', '该射频单元缺少上联物理光纤配置记录，请检查网管光口连线表'
      )
    )
    WHEN r.unit_type <> 'PB' AND r.cfg_ratio > 1.0 THEN json_array(
      json_object(
        'check_id', 'chk_over_capacity',
        'level', 'ERROR',
        'title', '射频单元静态配置超配',
        'detail', '下挂小区带宽汇总 ' || CAST(CAST(r.cfg_m AS INTEGER) AS VARCHAR) || 'M 超出硬件上限 ' || CAST(CAST(r.cap_m AS INTEGER) AS VARCHAR) || 'M'
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', r._source_file, 'row', r._row_num)) AS trace_json,
  json_object(
    '硬件型号', r.hw_model,
    '配置频段', r.freq_band,
    '工作模式', r.work_mode
  ) AS ext_json
FROM stg_rf_cap r
LEFT JOIN rf_ports_agg rp ON rp.ne_id = r.ne_id AND rp.rf_id = r.rf_id;

-- 4.5 v_ui_fibers
CREATE OR REPLACE TABLE v_ui_fibers AS
SELECT
  ne_id,
  edge_id,
  source_node,
  source_port,
  target_node,
  target_port,
  hop_no,
  protocol,
  config_rate,
  json_array() AS alerts_json,
  json_array(json_object('file', _source_file, 'row', _row_num)) AS trace_json,
  json_object(
    '标称长度', COALESCE(fiber_len_m, '—'),
    '源光口号', 'P' || source_port_no,
    '宿光口号', 'P' || target_port_no
  ) AS ext_json
FROM stg_all_fibers;

-- 4.6 v_ui_cells
CREATE OR REPLACE TABLE v_ui_cells AS
SELECT
  c."网元ID" AS ne_id,
  c."小区ID" AS cell_id,
  c."小区名称" AS cell_name,
  NULLIF(c."超级小区ID", '') AS super_cell_id,
  NULLIF(c."超级小区名称", '') AS super_cell_name,
  COALESCE(NULLIF(UPPER(c."超级小区角色"), ''), 'NONE') AS super_role,
  to_json(list_filter(list_transform(string_split(c."发射射频ID列表", '|'), lambda x: TRIM(x)), lambda x: x <> '')) AS rf_ids,
  c."基带引用板ID" AS ref_board_id,
  NULLIF(c."基带引用池ID", '') AS ref_pool_id,
  c."物理光口板ID" AS phy_board_id,
  (c."基带引用板ID" <> c."物理光口板ID") AS is_cross_board,
  c."配置带宽M" || 'M' AS configured_bandwidth,
  CASE
    WHEN c."基带引用板ID" <> c."物理光口板ID" THEN json_array(
      json_object(
        'check_id', 'chk_cross_board_ref',
        'level', 'WARN',
        'title', '跨板基带引用',
        'detail', '光口连 ' || COALESCE(CAST(CAST(phy.cap_m AS INTEGER) AS VARCHAR) || 'M 板 (' || phy.slot_label || ')', c."物理光口板ID") || '，基带引用 ' || COALESCE(CAST(CAST(ref.cap_m AS INTEGER) AS VARCHAR) || 'M 板 (' || ref.slot_label || ')', c."基带引用板ID")
      )
    )
    ELSE json_array()
  END AS alerts_json,
  json_array(json_object('file', c._source_file, 'row', c._row_num)) AS trace_json,
  json_object(
    '制式', c."制式",
    '中心频点', c."频点"
  ) AS ext_json
FROM raw_cell_cfg c
LEFT JOIN stg_board_cap phy ON phy.ne_id = c."网元ID" AND phy.board_id = c."物理光口板ID"
LEFT JOIN stg_board_cap ref ON ref.ne_id = c."网元ID" AND ref.board_id = c."基带引用板ID";
