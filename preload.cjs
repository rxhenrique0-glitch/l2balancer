const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('l2balancer', Object.freeze({
  selectAndScan: () => ipcRenderer.invoke('l2balancer:select-and-scan'),
  databaseSummary: () => ipcRenderer.invoke('l2balancer:database-summary'),
  getCatalog: () => ipcRenderer.invoke('l2balancer:catalog'),
  analysisReadiness: () => ipcRenderer.invoke('l2balancer:analysis-readiness'),
  saveImport: (payload) => ipcRenderer.invoke('l2balancer:save-import', payload),
  analyzeCombat: (payload) => ipcRenderer.invoke('l2balancer:analyze-combat', payload),
  combatHistory: () => ipcRenderer.invoke('l2balancer:combat-history'),
  exportCombatAnalysis: (id) => ipcRenderer.invoke('l2balancer:export-combat-analysis', id),
  entityCatalog: (type) => ipcRenderer.invoke('l2balancer:entity-catalog', type),
  balanceChanges: () => ipcRenderer.invoke('l2balancer:balance-changes'),
  createBalanceDraft: (payload) => ipcRenderer.invoke('l2balancer:create-balance-draft', payload),
  decideBalanceChange: (payload) => ipcRenderer.invoke('l2balancer:decide-balance-change', payload),
  exportBalancePackage: () => ipcRenderer.invoke('l2balancer:export-balance-package')
}));
