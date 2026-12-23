-- ============================================================================
-- 01. 公共宏 & 4 张新版字典清洗层
-- (itbbu_equip_type, sdr_equip_type, itbbu_capacity, sdr_capacity)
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

-- FDD-LTE 系统频域带宽编码映射: 2=5M, 3=10M, 4=15M, 5=20M (兼容直接写 MHz 数值)
CREATE OR REPLACE MACRO map_lte_bw(v) AS
  CASE norm_id(v)
    WHEN '2' THEN 5.0
    WHEN '3' THEN 10.0
    WHEN '4' THEN 15.0
    WHEN '5' THEN 20.0
    WHEN '0' THEN 1.4
    WHEN '1' THEN 3.0
    ELSE COALESCE(TRY_CAST(regexp_extract(TRIM(COALESCE(CAST(v AS VARCHAR), '')), '([0-9]+(?:\.[0-9]+)?)', 1) AS DOUBLE), 0.0)
  END;

CREATE OR REPLACE MACRO map_rf_app_mode(v) AS
  CASE norm_id(v)
    WHEN '0' THEN '普通模式'
    WHEN '1' THEN '并柜模式'
    WHEN '3' THEN '射频合并'
    WHEN '' THEN ''
    ELSE '模式' || norm_id(v)
  END;

CREATE OR REPLACE MACRO parent_ldn(ldn_str) AS
  CASE
    WHEN strpos(TRIM(COALESCE(ldn_str, '')), ',') > 0
      THEN regexp_replace(TRIM(ldn_str), ',[^,]+$', '')
    ELSE ''
  END;

-- SDR 型号归一化规则：单板产品信息_产品名称 为 BPL1 时，按 物理板类型 区分 BPL1(1) 与 BPL1A(32)
CREATE OR REPLACE MACRO norm_sdr_model(raw_model, phy_board_type) AS
  CASE
    WHEN UPPER(TRIM(COALESCE(raw_model, ''))) = 'BPL1' AND norm_id(phy_board_type) = '32'
      THEN 'BPL1A'
    WHEN UPPER(TRIM(COALESCE(raw_model, ''))) = 'BPL1' AND norm_id(phy_board_type) = '1'
      THEN 'BPL1'
    ELSE TRIM(COALESCE(raw_model, ''))
  END;

-- 网元链路状态归一化规则：
--   '断链' -> 网元当前与网管断链（此时硬件运行状态为断链前的历史值，需现场核实）
--   '正常' -> 网元与网管链路正常（硬件运行状态与现场实际一致）
--   ''     -> 旧版导出表未携带该列时的兼容空值
CREATE OR REPLACE MACRO norm_ne_link_status(v) AS
  CASE
    WHEN TRIM(COALESCE(CAST(v AS VARCHAR), '')) LIKE '%断链%' THEN '断链'
    WHEN TRIM(COALESCE(CAST(v AS VARCHAR), '')) LIKE '%正常%' THEN '正常'
    ELSE TRIM(COALESCE(CAST(v AS VARCHAR), ''))
  END;

-- 硬件运行状态归一化规则（适用于 ITBBU.ReplaceableUnit 与 SDR.SdrDeviceGroup 的「运行状态」列）：
--   '0' -> 设备实际安装在基站上（在位）
--   '1' -> 设备实际不在基站上，仅网管留存该配置数据（不在位，SDR退旧计算前需剔除）
--   ''  -> 导出表未携带该列或为空时，默认兼容按在位处理，不误剔除
CREATE OR REPLACE MACRO norm_hw_run_status(v) AS
  CASE
    WHEN norm_id(v) = '0' THEN '0'
    WHEN norm_id(v) = '1' THEN '1'
    ELSE ''
  END;

-- 硬件运行状态可读标签（用于前端属性抽屉与报表展示）
CREATE OR REPLACE MACRO hw_run_status_label(v) AS
  CASE norm_hw_run_status(v)
    WHEN '0' THEN '在位(0)'
    WHEN '1' THEN '不在位(1)'
    ELSE '未上报'
  END;

-- 1.1 统一设备类型与光口数字典 (区分 platform: ITBBU / SDR)
CREATE OR REPLACE TABLE stg_equip_type_dict AS
SELECT
  'ITBBU' AS platform,
  TRIM("设备名称") AS model_name,
  TRIM("设备类型") AS equip_type,
  TRY_CAST(NULLIF(norm_id("光口数"), '') AS INTEGER) AS optical_port_count,
  _source_file,
  _row_num
FROM raw_itbbu_equip_type
WHERE NULLIF(TRIM("设备名称"), '') IS NOT NULL
  AND NULLIF(TRIM("设备类型"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (PARTITION BY TRIM("设备名称") ORDER BY _row_num ASC) = 1
UNION ALL
SELECT
  'SDR' AS platform,
  TRIM("单板产品信息_产品名称") AS model_name,
  TRIM("设备类型") AS equip_type,
  TRY_CAST(NULLIF(norm_id("光口数"), '') AS INTEGER) AS optical_port_count,
  _source_file,
  _row_num
FROM raw_sdr_equip_type
WHERE NULLIF(TRIM("单板产品信息_产品名称"), '') IS NOT NULL
  AND NULLIF(TRIM("设备类型"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (PARTITION BY TRIM("单板产品信息_产品名称") ORDER BY _row_num ASC) = 1;

CREATE INDEX idx_equip_type_dict ON stg_equip_type_dict (platform, model_name);

-- 1.2 统一型号 + 功能模式支持能力字典 (区分 platform: ITBBU / SDR；model_name 为空时作为兼容旧2列表的通配兜底)
CREATE OR REPLACE TABLE stg_capacity_raw AS
SELECT
  'ITBBU' AS platform,
  TRIM(COALESCE("设备名称", '')) AS model_name,
  TRIM("设备功能模式") AS func_mode,
  TRIM("支持能力") AS cap_spec_raw,
  TRUE AS supports_800m,
  _source_file,
  _row_num
FROM raw_itbbu_capacity
WHERE NULLIF(TRIM("设备功能模式"), '') IS NOT NULL
  AND NULLIF(TRIM("支持能力"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (PARTITION BY TRIM(COALESCE("设备名称", '')), TRIM("设备功能模式") ORDER BY _row_num ASC) = 1
UNION ALL
SELECT
  'SDR' AS platform,
  TRIM(COALESCE("单板产品信息_产品名称", '')) AS model_name,
  TRIM("单板功能模式") AS func_mode,
  TRIM("支持能力") AS cap_spec_raw,
  CASE
    WHEN UPPER(TRIM(COALESCE("是否支持800M", ''))) IN ('否', 'N', 'NO', 'FALSE', '0', '不支持')
      THEN FALSE
    ELSE TRUE
  END AS supports_800m,
  _source_file,
  _row_num
FROM raw_sdr_capacity
WHERE NULLIF(TRIM("单板功能模式"), '') IS NOT NULL
  AND NULLIF(TRIM("支持能力"), '') IS NOT NULL
QUALIFY ROW_NUMBER() OVER (PARTITION BY TRIM(COALESCE("单板产品信息_产品名称", '')), TRIM("单板功能模式") ORDER BY _row_num ASC) = 1;

CREATE INDEX idx_stg_cap_raw_v2 ON stg_capacity_raw (platform, model_name, func_mode);

CREATE OR REPLACE TABLE stg_capacity_rat AS
WITH split_tok AS (
  SELECT
    c.platform,
    c.model_name,
    c.func_mode,
    c.cap_spec_raw,
    TRIM(tok) AS tok_str
  FROM stg_capacity_raw c,
  UNNEST(string_split(c.cap_spec_raw, ';')) AS t(tok)
  WHERE NULLIF(TRIM(tok), '') IS NOT NULL
),
parsed AS (
  SELECT
    platform,
    model_name,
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
  platform,
  model_name,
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
GROUP BY platform, model_name, func_mode, tech_group;

CREATE INDEX idx_stg_cap_rat_v2 ON stg_capacity_rat (platform, model_name, func_mode, tech_group);

CREATE OR REPLACE TABLE stg_capacity_totals AS
SELECT
  platform,
  model_name,
  func_mode,
  ROUND(SUM(max_total_bw_m), 4) AS total_cap_m,
  string_agg(
    CASE
      WHEN max_carriers > 0 THEN tech_group || ':' || CAST(max_carriers AS VARCHAR) || '×' || fmt_bw(max_per_bw_m)
      ELSE fmt_bw(max_total_bw_m)
    END,
    ' / ' ORDER BY CASE tech_group WHEN 'NR' THEN 1 WHEN 'FDL' THEN 2 WHEN 'NB' THEN 3 ELSE 9 END, tech_group
  ) AS cap_summary_label
FROM stg_capacity_rat
GROUP BY platform, model_name, func_mode;

CREATE INDEX idx_stg_cap_totals_v2 ON stg_capacity_totals (platform, model_name, func_mode);
