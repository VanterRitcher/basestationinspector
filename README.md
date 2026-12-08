# BaseStation-Inspector

离线 4G/5G 通信基站数据静态配置核查与级联拓扑可视化桌面应用。

## 核心架构特性
- **纯离线、纯静态核查、零数据落盘（Zero Persistence）**：所有数据处理均运行于内存型 DuckDB（`:memory:`），严禁创建本地 `.duckdb` / `.sqlite` 文件，严禁展示或伪造实时动态监控指标。点击顶部 **「清空数据 / 重置」** 或关闭应用时，彻底销毁内存数据库连接并终止后台工作进程。
- **进程隔离**：CSV/Excel 解析、编码探测、智能表头识别、内存 DuckDB 执行与 ExcelJS 导出全部运行于 Electron 独立 `utilityProcess`（`electron/worker/`），通过强类型 IPC 与主进程和渲染进程通信。
- **SQL 注释指令驱动**：支持 `-- @source`（含 `optional=true` 与 `fallback_cols` 空壳表容错）、`-- @check`、`-- @view`、`-- @export` 协议，自动为每张源表注入 `_source_file` 与 `_row_num` 原表溯源字段。
- **面向演进的插槽化拓扑可视化**：基于 Vue 3 + Pinia + Tailwind CSS + Vue Flow + Dagre（强制从左到右物理级联布局），采用 `BaseNodeCard.vue` 插槽化节点架构，完整支持基带池容器、动态光口锚点、PB 级联折叠、图层切换（硬件端口/光路配置/配置容量）以及四大语义联动高亮（pRRU 射频合并包络圈、超级小区 `[主]/[辅]` 角色区分、跨板基带引用蓝色虚线弧、静态超配红条预警）。

## 快速启动

```bash
# 安装依赖
npm install

# 开发模式（Vite 热更新 + Electron 实时编译启动）
npm run dev

# 构建生产包并启动桌面应用
npm run start

# 类型检查（Renderer + Electron Main/Preload/Worker）
npm run typecheck

# 运行内存 DuckDB 引擎与导出自动化测试
npm run test:engine
```

启动应用后，可在首页点击 **「加载内置 4G/5G 演示样例」** 一键载入 `examples/` 目录下的 4G/5G 共模基站模板与测试 CSV，完整体验预检映射、静态核查、多页签网元对比、级联拓扑联动与带异常标红的 Excel 导出。
