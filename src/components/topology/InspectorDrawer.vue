<script setup lang="ts">
import { computed } from 'vue';
import {
  AlertCircle,
  AlertTriangle,
  FileSpreadsheet,
  Gauge,
  Info,
  SlidersHorizontal,
} from 'lucide-vue-next';
import type {
  AlertItem,
  BoardRatCapacity,
  NeTopologyPayload,
  RfCarrierSummaryItem,
  TraceItem,
} from '@shared/types';
import { useTopologyStore } from '@/stores/topology';

const props = defineProps<{
  neId: string;
  topology: NeTopologyPayload;
}>();

const topoStore = useTopologyStore();
const ui = computed(() => topoStore.ensureUi(props.neId));

interface CapacityBar {
  label: string;
  configured: string;
  total: string;
  ratio: number;
}

interface InspectorViewModel {
  badge: string;
  title: string;
  subtitle: string;
  staticParams: Array<{ key: string; value: string }>;
  capacitySectionTitle?: string;
  capacities: CapacityBar[];
  rfCarriers?: RfCarrierSummaryItem[];
  alerts: AlertItem[];
  traces: TraceItem[];
}

const INTERNAL_EXT_KEYS = new Set([
  'ref_board_ids',
  'member_board_ids',
  'rat_capacities',
  'carriers_summary',
  'skip_capacity_check',
]);

function parseExtArray<T>(ext: Record<string, unknown>, key: string): T[] {
  const raw = ext[key];
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function ratCapsToBars(prefix: string, rats: BoardRatCapacity[]): CapacityBar[] {
  return rats.map((r) => ({
    label: `${prefix}${r.label} 制式${r.is_pooled ? ' (池)' : ''}`,
    configured: `${r.cfg_carriers}载 / ${r.cfg_bw_label}`,
    total: r.cap_spec_label,
    ratio: r.is_over ? Math.max(1.01, r.ratio || 1.01) : r.ratio || 0,
  }));
}

function extToRows(ext: Record<string, unknown>): Array<{ key: string; value: string }> {
  return Object.entries(ext)
    .filter(([k]) => !INTERNAL_EXT_KEYS.has(k))
    .map(([k, v]) => ({
      key: k,
      value:
        v === null || v === undefined
          ? '—'
          : typeof v === 'object'
            ? JSON.stringify(v)
            : String(v),
    }));
}

const model = computed<InspectorViewModel>(() => {
  const sel = ui.value.selected;
  const data = props.topology;

  if (!sel) {
    // NE Overview (pure static)
    const totalAlerts = [
      ...data.pools.flatMap((p) => p.alerts),
      ...data.boards.flatMap((b) => b.alerts),
      ...data.rfUnits.flatMap((r) => r.alerts),
      ...data.fibers.flatMap((f) => f.alerts),
      ...data.cells.flatMap((c) => c.alerts),
    ];
    return {
      badge: 'NE 静态概览',
      title: String(data.ne_ext['网元名称'] || data.ne_id),
      subtitle: `网元 ID: ${data.ne_id}`,
      staticParams: [
        { key: '网元 ID', value: data.ne_id },
        { key: '基带池数量', value: `${data.pools.length} 个` },
        { key: '基带单板数量', value: `${data.boards.length} 块` },
        { key: '射频级联单元', value: `${data.rfUnits.length} 个` },
        { key: '物理光路条数', value: `${data.fibers.length} 条` },
        { key: '逻辑小区数量', value: `${data.cells.length} 个` },
        ...extToRows(data.ne_ext),
      ],
      capacities: data.pools.map((p) => ({
        label: `基带池 · ${p.pool_name}`,
        configured: p.configured_capacity,
        total: p.total_capacity,
        ratio: p.configured_ratio,
      })),
      alerts: totalAlerts,
      traces: [],
    };
  }

  if (sel.kind === 'pool') {
    const pool = data.pools.find((p) => p.pool_id === sel.id);
    if (pool) {
      const extIds = Array.isArray(pool.ext['member_board_ids'])
        ? (pool.ext['member_board_ids'] as unknown[]).map(String)
        : [];
      const members =
        extIds.length > 0
          ? data.boards.filter((b) => extIds.includes(b.board_id))
          : data.boards.filter((b) => b.pool_id === pool.pool_id);
      const poolRats = parseExtArray<BoardRatCapacity>(pool.ext, 'rat_capacities');
      return {
        badge: '基带池',
        title: pool.pool_name,
        subtitle: `Pool ID: ${pool.pool_id}`,
        staticParams: [
          { key: '基带池 ID', value: pool.pool_id },
          { key: '成员基带板', value: members.map((b) => `${b.slot_label}(${b.capacity_label})`).join(' + ') || '无' },
          { key: '聚合静态能力', value: pool.total_capacity },
          { key: '已配置小区汇总', value: pool.configured_capacity },
          ...extToRows(pool.ext),
        ],
        capacities:
          poolRats.length > 0
            ? ratCapsToBars('基带池 · ', poolRats)
            : [
                {
                  label: '基带池静态配置占用',
                  configured: pool.configured_capacity,
                  total: pool.total_capacity,
                  ratio: pool.configured_ratio,
                },
                ...members.map((b) => ({
                  label: `成员板 ${b.slot_label}`,
                  configured: b.configured_capacity,
                  total: b.capacity_label,
                  ratio: b.configured_ratio,
                })),
              ],
        alerts: pool.alerts,
        traces: pool.trace,
      };
    }
  }

  if (sel.kind === 'board') {
    const board = data.boards.find((b) => b.board_id === sel.id);
    if (board) {
      const pool = board.pool_id ? data.pools.find((p) => p.pool_id === board.pool_id) : null;
      const boardRats = parseExtArray<BoardRatCapacity>(board.ext, 'rat_capacities');
      const caps: CapacityBar[] =
        boardRats.length > 0
          ? ratCapsToBars(`${board.slot_label} · `, boardRats)
          : [
              {
                label: `单板静态配置带宽 (${board.slot_label})`,
                configured: board.configured_capacity,
                total: board.capacity_label,
                ratio: board.configured_ratio,
              },
            ];
      if (pool && boardRats.length === 0) {
        caps.push({
          label: `所属基带池 (${pool.pool_name})`,
          configured: pool.configured_capacity,
          total: pool.total_capacity,
          ratio: pool.configured_ratio,
        });
      }
      return {
        badge: '基带板',
        title: `${board.slot_label} · ${board.board_model}`,
        subtitle: `Board ID: ${board.board_id}`,
        staticParams: [
          { key: '槽位', value: board.slot_label },
          { key: '单板型号', value: board.board_model },
          { key: '所属基带池', value: pool ? pool.pool_name : '独立单板' },
          { key: '静态支持能力', value: board.capacity_label },
          { key: '光口总数 / 已连', value: `${board.ports.length} / ${board.ports.filter((p) => p.config_status === 'CONNECTED').length}` },
          ...extToRows(board.ext),
        ],
        capacities: caps,
        alerts: board.alerts,
        traces: board.trace,
      };
    }
  }

  if (sel.kind === 'port') {
    const board = data.boards.find((b) => b.board_id === sel.parentNodeId);
    const rf = data.rfUnits.find((r) => r.rf_id === sel.parentNodeId);
    const parentPorts = board?.ports ?? rf?.ports ?? [];
    const port = parentPorts.find((p) => p.port_id === sel.id);
    const linkedFibers = data.fibers.filter(
      (f) => f.source_port === sel.id || f.target_port === sel.id
    );
    return {
      badge: '物理光口',
      title: `光口 P${port?.port_no ?? sel.id}`,
      subtitle: `所属设备: ${board?.slot_label ?? rf?.label ?? sel.parentNodeId}`,
      staticParams: [
        { key: 'Port ID', value: sel.id },
        { key: '端口编号', value: port?.port_no ?? '—' },
        { key: '方向', value: port?.direction ?? '—' },
        { key: '静态配置状态', value: port?.config_status ?? '—' },
        { key: '配置光口速率', value: port?.config_rate || '—' },
        { key: '关联光纤条数', value: `${linkedFibers.length} 条` },
      ],
      capacities: [],
      alerts: linkedFibers.flatMap((f) => f.alerts),
      traces: [
        ...(board?.trace ?? rf?.trace ?? []),
        ...linkedFibers.flatMap((f) => f.trace),
      ],
    };
  }

  if (sel.kind === 'rf') {
    const rf = data.rfUnits.find((r) => r.rf_id === sel.id);
    if (rf) {
      const skipCap =
        rf.ext['skip_capacity_check'] === true || rf.ext['carriers_summary'] !== undefined;
      const rfCarriers = parseExtArray<RfCarrierSummaryItem>(rf.ext, 'carriers_summary');
      return {
        badge: `射频单元 · ${rf.unit_type}`,
        title: rf.label,
        subtitle: `RF ID: ${rf.rf_id}`,
        staticParams: [
          { key: '设备类型', value: rf.unit_type },
          { key: '硬件型号', value: rf.capability_label || '—' },
          { key: '配置光口数', value: `${rf.ports.length} 个` },
          ...extToRows(rf.ext),
        ],
        capacitySectionTitle: skipCap ? '2. 开通载波汇总（不进行容量核查）' : undefined,
        rfCarriers: skipCap ? rfCarriers : undefined,
        capacities:
          !skipCap && rf.unit_type.toUpperCase() !== 'PB'
            ? [
                {
                  label: `${rf.unit_type} 静态配置带宽占比`,
                  configured: rf.configured_capacity,
                  total: rf.capability_label,
                  ratio: rf.configured_ratio,
                },
              ]
            : [],
        alerts: rf.alerts,
        traces: rf.trace,
      };
    }
  }

  if (sel.kind === 'fiber') {
    const fiber = data.fibers.find((f) => f.edge_id === sel.id);
    if (fiber) {
      return {
        badge: '物理光路边',
        title: `${fiber.protocol} · ${fiber.config_rate}`,
        subtitle: `Edge ID: ${fiber.edge_id}`,
        staticParams: [
          { key: '源设备 / 光口', value: `${fiber.source_node} (${fiber.source_port})` },
          { key: '宿设备 / 光口', value: `${fiber.target_node} (${fiber.target_port})` },
          { key: '级联跳数', value: `第 ${fiber.hop_no} 跳 (Hop ${fiber.hop_no})` },
          { key: '传输协议', value: fiber.protocol },
          { key: '静态配置速率', value: fiber.config_rate },
          ...extToRows(fiber.ext),
        ],
        capacities: [],
        alerts: fiber.alerts,
        traces: fiber.trace,
      };
    }
  }

  if (sel.kind === 'cell') {
    const cell = data.cells.find((c) => c.cell_id === sel.id);
    if (cell) {
      const refBoard = data.boards.find((b) => b.board_id === cell.ref_board_id);
      const phyBoard = data.boards.find((b) => b.board_id === cell.phy_board_id);
      const bpKey = String(cell.ext['基带资源(bp_key)'] ?? '');
      const refPool =
        (cell.ref_pool_id && data.pools.find((p) => p.pool_id === cell.ref_pool_id)) ||
        (bpKey && data.pools.find((p) => p.pool_id === bpKey)) ||
        null;

      const caps: CapacityBar[] = [];
      if (refBoard) {
        caps.push({
          label: `基带引用板 (${refBoard.slot_label})`,
          configured: refBoard.configured_capacity,
          total: refBoard.capacity_label,
          ratio: refBoard.configured_ratio,
        });
      }
      if (refPool) {
        caps.push({
          label: `基带池 (${refPool.pool_name})`,
          configured: refPool.configured_capacity,
          total: refPool.total_capacity,
          ratio: refPool.configured_ratio,
        });
      }

      const roleText =
        cell.super_role === 'PRIMARY'
          ? '主小区 (PCell)'
          : cell.super_role === 'SECONDARY'
            ? '辅小区 (SCell)'
            : '独立小区';

      return {
        badge: '逻辑小区',
        title: cell.cell_name,
        subtitle: `Cell ID: ${cell.cell_id}`,
        staticParams: [
          { key: '配置带宽', value: cell.configured_bandwidth },
          { key: '超级小区角色', value: cell.super_cell_name ? `${cell.super_cell_name} · ${roleText}` : roleText },
          { key: '逻辑基带引用板', value: refBoard ? `${refBoard.slot_label} (${refBoard.capacity_label})` : cell.ref_board_id },
          { key: '物理光口归属板', value: phyBoard ? `${phyBoard.slot_label} (${phyBoard.capacity_label})` : cell.phy_board_id },
          { key: '是否跨板引用', value: cell.is_cross_board ? '是（跨板槽位 · 正常配置）' : '否（同板/同池）' },
          { key: '发射射频单元', value: `${cell.rf_ids.join(', ')} (${cell.rf_ids.length} 个)` },
          ...extToRows(cell.ext),
        ],
        capacities: caps,
        alerts: cell.alerts,
        traces: cell.trace,
      };
    }
  }

  if (sel.kind === 'supercell') {
    const members = data.cells.filter((c) => c.super_cell_id === sel.id);
    const first = members[0];
    return {
      badge: '超级小区组',
      title: first?.super_cell_name || sel.id,
      subtitle: `SuperCell ID: ${sel.id}`,
      staticParams: [
        { key: '成员小区数', value: `${members.length} 个` },
        {
          key: '主小区 (PCell)',
          value:
            members
              .filter((m) => m.super_role === 'PRIMARY')
              .map((m) => `${m.cell_name} (${m.configured_bandwidth})`)
              .join(', ') || '—',
        },
        {
          key: '辅小区 (SCell)',
          value:
            members
              .filter((m) => m.super_role === 'SECONDARY')
              .map((m) => `${m.cell_name} (${m.configured_bandwidth})`)
              .join(', ') || '—',
        },
        {
          key: '关联射频单元总数',
          value: `${new Set(members.flatMap((m) => m.rf_ids)).size} 个`,
        },
      ],
      capacities: [],
      alerts: members.flatMap((m) => m.alerts),
      traces: members.flatMap((m) => m.trace),
    };
  }

  return {
    badge: '对象详情',
    title: sel.id,
    subtitle: '',
    staticParams: [],
    capacities: [],
    alerts: [],
    traces: [],
  };
});
</script>

<template>
  <aside
    class="flex h-full flex-col overflow-hidden border-l border-slate-800 bg-slate-900/85"
  >
    <!-- Header -->
    <div class="shrink-0 border-b border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
      <div class="flex items-center justify-between gap-2">
        <span
          class="rounded bg-sky-500/15 border border-sky-500/35 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300"
        >
          {{ model.badge }}
        </span>
        <span class="text-[10px] text-slate-500">纯离线静态属性</span>
      </div>
      <h3 class="mt-1.5 truncate text-sm font-semibold text-slate-100" :title="model.title">
        {{ model.title }}
      </h3>
      <div v-if="model.subtitle" class="truncate text-[11px] font-mono text-slate-400">
        {{ model.subtitle }}
      </div>
    </div>

    <!-- 4 Pure Static Inspector Sections -->
    <div class="flex-1 overflow-y-auto divide-y divide-slate-800/90">
      <!-- 1. 静态配置参数 -->
      <section class="p-3.5">
        <div class="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
          <SlidersHorizontal class="h-3.5 w-3.5 text-sky-400" />
          <span>1. 静态配置参数</span>
        </div>
        <dl class="space-y-1.5 text-xs">
          <div
            v-for="item in model.staticParams"
            :key="item.key"
            class="flex items-start justify-between gap-2 rounded bg-slate-950/60 px-2 py-1"
          >
            <dt class="shrink-0 text-[11px] text-slate-400">{{ item.key }}</dt>
            <dd
              class="text-right text-[11px] font-medium text-slate-200 break-all tabular-nums"
            >
              {{ item.value }}
            </dd>
          </div>
        </dl>
      </section>

      <!-- 2. 配置容量核算 / 射频开通载波汇总 -->
      <section class="p-3.5">
        <div class="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
          <Gauge class="h-3.5 w-3.5 text-emerald-400" />
          <span>{{ model.capacitySectionTitle || '2. 配置容量核算' }}</span>
        </div>

        <template v-if="model.rfCarriers !== undefined">
          <div v-if="model.rfCarriers.length === 0" class="text-[11px] text-slate-500">
            该射频单元当前暂未开通载波
          </div>
          <div v-else class="space-y-1.5">
            <div
              v-for="(item, idx) in model.rfCarriers"
              :key="idx"
              class="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2 text-xs"
            >
              <span class="rounded bg-sky-500/15 border border-sky-500/35 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                {{ item.tech }}
              </span>
              <span class="font-mono text-[11px] text-slate-200 tabular-nums">
                单载波 {{ item.bw_label }} · 共 {{ item.count }} 个载波
              </span>
            </div>
          </div>
        </template>

        <div v-else-if="model.capacities.length === 0" class="text-[11px] text-slate-500">
          当前选中对象无静态容量汇总项
        </div>
        <div v-else class="space-y-2.5">
          <div
            v-for="(cap, idx) in model.capacities"
            :key="idx"
            class="rounded-lg border p-2.5"
            :class="
              cap.ratio > 1
                ? 'border-rose-500/50 bg-rose-500/10'
                : 'border-slate-800 bg-slate-950/60'
            "
          >
            <div class="flex items-center justify-between text-[11px]">
              <span class="truncate text-slate-300">{{ cap.label }}</span>
              <span
                class="shrink-0 font-semibold tabular-nums"
                :class="
                  cap.ratio > 1
                    ? 'text-rose-400'
                    : cap.ratio >= 0.85
                      ? 'text-amber-300'
                      : 'text-emerald-300'
                "
              >
                {{ Math.round(cap.ratio * 100) }}%
              </span>
            </div>
            <div class="mt-1 text-[11px] font-mono text-slate-200 tabular-nums">
              {{ cap.configured }} / {{ cap.total }}
              <span v-if="cap.ratio > 1" class="ml-1 text-[10px] font-sans font-bold text-rose-400">
                (超出能力上限)
              </span>
            </div>
            <div class="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                class="h-full rounded-full"
                :class="
                  cap.ratio > 1
                    ? 'bg-rose-500'
                    : cap.ratio >= 0.85
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                "
                :style="{ width: `${Math.min(100, Math.round(cap.ratio * 100))}%` }"
              />
            </div>
          </div>
        </div>
      </section>

      <!-- 3. 核查告警明细 -->
      <section class="p-3.5">
        <div class="mb-2 flex items-center justify-between text-[11px] font-semibold text-slate-300">
          <span class="flex items-center gap-1.5">
            <AlertTriangle class="h-3.5 w-3.5 text-amber-400" />
            <span>3. 核查告警明细</span>
          </span>
          <span class="rounded bg-slate-800 px-1.5 py-0.2 text-[10px] tabular-nums text-slate-300">
            {{ model.alerts.length }}
          </span>
        </div>

        <div v-if="model.alerts.length === 0" class="text-[11px] text-emerald-400/90">
          ✓ 未命中静态配置核查告警
        </div>
        <div v-else class="space-y-2">
          <div
            v-for="(alert, idx) in model.alerts"
            :key="idx"
            class="rounded-lg border p-2.5 text-xs"
            :class="
              alert.level === 'ERROR'
                ? 'border-rose-500/50 bg-rose-500/12 text-rose-200'
                : alert.level === 'WARN'
                  ? 'border-amber-500/50 bg-amber-500/12 text-amber-200'
                  : 'border-sky-500/40 bg-sky-500/10 text-sky-200'
            "
          >
            <div class="flex items-center gap-1.5 font-semibold">
              <AlertCircle v-if="alert.level === 'ERROR'" class="h-3.5 w-3.5 shrink-0 text-rose-400" />
              <AlertTriangle
                v-else-if="alert.level === 'WARN'"
                class="h-3.5 w-3.5 shrink-0 text-amber-400"
              />
              <Info v-else class="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span>{{ alert.title }}</span>
            </div>
            <p v-if="alert.detail" class="mt-1 text-[11px] opacity-90 leading-relaxed">
              {{ alert.detail }}
            </p>
          </div>
        </div>
      </section>

      <!-- 4. 原表数据溯源 -->
      <section class="p-3.5">
        <div class="mb-2 flex items-center justify-between text-[11px] font-semibold text-slate-300">
          <span class="flex items-center gap-1.5">
            <FileSpreadsheet class="h-3.5 w-3.5 text-indigo-400" />
            <span>4. 原表数据溯源</span>
          </span>
          <span class="rounded bg-slate-800 px-1.5 py-0.2 text-[10px] tabular-nums text-slate-300">
            {{ model.traces.length }}
          </span>
        </div>

        <div v-if="model.traces.length === 0" class="text-[11px] text-slate-500">
          请点选具体硬件节点、光路或小区查看原始导入文件行号溯源
        </div>
        <div v-else class="space-y-1.5">
          <div
            v-for="(tr, idx) in model.traces"
            :key="idx"
            class="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-[11px]"
          >
            <span class="truncate text-slate-300" :title="tr.file">{{ tr.file }}</span>
            <span class="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300 tabular-nums">
              第 {{ tr.row }} 行
            </span>
          </div>
        </div>
      </section>
    </div>
  </aside>
</template>
