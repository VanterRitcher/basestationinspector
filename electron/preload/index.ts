import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC_CHANNELS, type BsiRendererApi } from '@shared/ipc';

const api: BsiRendererApi = {
  getPathForFile(file: File): string {
    return webUtils.getPathForFile(file);
  },
  pickDataFiles(platform?: 'ITBBU' | 'SDR' | 'DICT') {
    return ipcRenderer.invoke(IPC_CHANNELS.PICK_DATA_FILES, platform);
  },
  pickSqlFile() {
    return ipcRenderer.invoke(IPC_CHANNELS.PICK_SQL_FILE);
  },
  pickRulePack() {
    return ipcRenderer.invoke(IPC_CHANNELS.PICK_RULE_PACK);
  },
  getExampleBundle(bundleId?: 'itbbu' | 'legacy') {
    return ipcRenderer.invoke(IPC_CHANNELS.GET_EXAMPLE_BUNDLE, bundleId);
  },
  preflight(params) {
    return ipcRenderer.invoke(IPC_CHANNELS.PREFLIGHT, params);
  },
  executeBuild(params) {
    return ipcRenderer.invoke(IPC_CHANNELS.EXECUTE_BUILD, params);
  },
  executeMoDiscovery(params) {
    return ipcRenderer.invoke(IPC_CHANNELS.EXECUTE_MO_DISCOVERY, params);
  },
  queryDataset(query) {
    return ipcRenderer.invoke(IPC_CHANNELS.QUERY_DATASET, query);
  },
  queryNeList(query) {
    return ipcRenderer.invoke(IPC_CHANNELS.QUERY_NE_LIST, query);
  },
  queryNeTopology(neId) {
    return ipcRenderer.invoke(IPC_CHANNELS.QUERY_NE_TOPOLOGY, neId);
  },
  queryMoCatalog() {
    return ipcRenderer.invoke(IPC_CHANNELS.QUERY_MO_CATALOG);
  },
  queryMoInstances(query) {
    return ipcRenderer.invoke(IPC_CHANNELS.QUERY_MO_INSTANCES, query);
  },
  inspectMoLdn(params) {
    return ipcRenderer.invoke(IPC_CHANNELS.INSPECT_MO_LDN, params);
  },
  exportExcel(req) {
    return ipcRenderer.invoke(IPC_CHANNELS.EXPORT_EXCEL, req);
  },
  resetSession() {
    return ipcRenderer.invoke(IPC_CHANNELS.RESET_SESSION);
  },
  getSessionStatus() {
    return ipcRenderer.invoke(IPC_CHANNELS.GET_SESSION_STATUS);
  },
};

contextBridge.exposeInMainWorld('bsiApi', api);
