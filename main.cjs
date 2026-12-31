const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const JSZip = require('jszip');
const { CLASSES, ELEMENTS, MODES, ATTRIBUTE_GROUPS, inspectReadiness } = require('./domain.cjs');
const CombatEngine = require('./combat-engine.cjs');
const BalanceConfig = require('./balance-config.cjs');

const MAX_FILES = 50000;
const MAX_ZIP_BYTES = 512 * 1024 * 1024;
const MAX_INSPECT_BYTES = 1024 * 1024;
const TEXT_EXTENSIONS = new Set(['xml','properties','ini','cfg','conf','json','yml','yaml','txt','config','sql','java','log','dat']);

function extensionOf(name) {
  const base = path.posix.basename(String(name).replace(/\\/g, '/'));
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '(sem extensão)';
}
function classify(name) {
  const ext = extensionOf(name);
  if (['xml','properties','ini','cfg','conf','json','yml','yaml','txt','config'].includes(ext)) return 'Configuração/texto — inspecionar conteúdo';
  if (['dat'].includes(ext)) return 'Arquivo DAT — formato/versão ainda precisam ser identificados';
  if (['jar','java','class'].includes(ext)) return 'Indício de implementação Java';
  if (['exe','dll','so','bin'].includes(ext)) return 'Executável/biblioteca/binário';
  if (['sql','db','sqlite'].includes(ext)) return 'Banco de dados ou script SQL';
  if (['htm','html'].includes(ext)) return 'Página HTML/conteúdo';
  if (['utx','usx','ukx','u','unr','ogg','uax','bmp','ukx'].includes(ext)) return 'Recurso do cliente (gráfico/áudio/jogo)';
  if (['pak','dat','pak2'].includes(ext)) return 'Pacote/binário — requer identificação';
  return 'Arquivo ainda não classificado';
}
function makeRow(name, source, size = 0, container = '') {
  return { name, source, ext: extensionOf(name), kind: classify(name), size, container, evidence: [] };
}
function inspectBytes(name, buffer) {
  const evidence = [];
  const records = [];
  const ext = extensionOf(name);
  if (buffer.length >= 4) {
    if (buffer.subarray(0, 2).toString() === 'MZ') evidence.push('Cabeçalho MZ: executável Windows (PE provável)');
    if (buffer.subarray(0, 4).equals(Buffer.from([0x7f,0x45,0x4c,0x46]))) evidence.push('Cabeçalho ELF: binário Linux/Unix');
    if (buffer.subarray(0, 16).toString().startsWith('SQLite format 3')) evidence.push('Banco SQLite identificado');
    if (buffer.subarray(0, 4).toString() === 'PK\u0003\u0004') evidence.push('Cabeçalho ZIP');
  }
  if (ext === 'dat' && buffer.length) {
    const ascii = buffer.toString('latin1').match(/[\x20-\x7E]{5,}/g) || [];
    const utf16 = buffer.toString('utf16le').match(/[\x20-\x7E]{5,}/g) || [];
    const strings = [...new Set([...ascii, ...utf16])].slice(0, 12);
    evidence.push(`DAT/binário: ${buffer.length} bytes; ${ascii.length + utf16.length} sequências de texto imprimível candidatas`);
    if (strings.length) evidence.push(`Amostras de strings: ${strings.slice(0, 8).join(' | ').slice(0, 700)}`);
  }
  if (TEXT_EXTENSIONS.has(ext) && buffer.length) {
    const text = buffer.toString('utf8').replace(/\u0000/g, ' ');
    const patterns = [
      [/org\.l2j|com\.l2j|net\.sf\.l2j/i, 'Referência a pacotes Java L2J'],
      [/gameserver|loginserver|l2jserver/i, 'Referência a componente GameServer/LoginServer'],
      [/<?xml|<list|<skill|<npc|<item/i, 'Estrutura textual/XML compatível com datapack'],
      [/CREATE\s+TABLE|INSERT\s+INTO|CREATE\s+DATABASE/i, 'Comandos SQL encontrados'],
      [/server\.properties|gameserver\.properties|loginserver\.properties/i, 'Configuração típica de servidor Java'],
      [/skill_begin|npc_begin|item_begin|class_begin/i, 'Marcadores de dados do jogo encontrados'],
      [/lineage.?2|l2off|l2j|acis|lucera/i, 'Nome/termo de plataforma Lineage 2 encontrado no conteúdo']
    ];
    for (const [regex, label] of patterns) if (regex.test(text)) evidence.push(label);
    records.push(...extractGameRecords(name, text));
  }
  return { evidence, records };
}

function parseAttributes(source) {
  const attrs = {};
  const re = /([\w:-]+)\s*=\s*(["'])(.*?)\2/g;
  let match;
  while ((match = re.exec(source))) attrs[match[1].toLowerCase()] = match[3];
  return attrs;
}

function extractGameRecords(fileName, text) {
  const records = [];
  const clean = text.replace(/\u0000/g, ' ');
  const patterns = [
    { tag: 'skill', entity: 'skill' },
    { tag: 'npc', entity: 'npc' },
    { tag: 'item', entity: 'item' }
  ];
  for (const spec of patterns) {
    const re = new RegExp(`<${spec.tag}\\b([^>]*)>([\\s\\S]*?)<\\/${spec.tag}\\s*>`, 'gi');
    let match;
    while ((match = re.exec(clean)) && records.length < 10000) {
      const attrs = parseAttributes(match[1]);
      const body = match[2];
      const sets = {};
      const setRe = /<set\b([^>]*)\/?\s*>/gi;
      let set;
      while ((set = setRe.exec(body))) {
        const values = parseAttributes(set[1]);
        if (values.name && values.val !== undefined) sets[values.name] = values.val;
      }
      const id = attrs.id || attrs.npcid || attrs.item_id || null;
      if (!id) continue;
      records.push({
        entity: spec.entity,
        id: String(id),
        name: attrs.name || attrs.name_en || attrs.name_ru || null,
        level: attrs.level || sets.level || null,
        attributes: { ...attrs, ...sets },
        source: fileName,
        format: 'XML/datapack textual',
        confidence: 'extraído de estrutura textual; validar semântica no pack'
      });
    }
  }
  // Alguns datapacks/text dumps usam blocos *_begin em vez de XML.
  const blockRe = /\b(skill|npc|item)_begin\b([\s\S]*?)\b\1_end\b/gi;
  let block;
  while ((block = blockRe.exec(clean)) && records.length < 10000) {
    const kind = block[1].toLowerCase();
    const body = block[2];
    const idMatch = body.match(/\bid\s*=\s*(\d+)/i);
    if (!idMatch) continue;
    const nameMatch = body.match(/\bname\s*=\s*["']?([^;\r\n"']+)/i);
    const levelMatch = body.match(/\blevel\s*=\s*(\d+)/i);
    records.push({
      entity: kind, id: idMatch[1], name: nameMatch ? nameMatch[1].trim() : null,
      level: levelMatch ? levelMatch[1] : null, attributes: {}, source: fileName,
      format: 'bloco *_begin textual', confidence: 'extraído de dump textual; validar estrutura original'
    });
  }
  return records;
}

function buildTechnicalProfile(rows) {
  const evidence = new Map();
  const add = (label, detail) => {
    if (!evidence.has(label)) evidence.set(label, new Set());
    if (detail) evidence.get(label).add(detail);
  };
  for (const row of rows) {
    const pathName = `${row.name} ${row.container || ''}`.replace(/\\/g, '/').toLowerCase();
    if (/\.(jar|java|class)$/.test(pathName)) add('Java', row.name);
    if (/org\/l2j|com\/l2j|net\/sf\/l2j/.test(pathName)) add('Estrutura de pacotes L2J', row.name);
    if (/gameserver|loginserver/.test(pathName)) add('Componentes de servidor', row.name);
    if (/\.(xml|properties|sql)$/.test(pathName)) add('Datapack/configuração textual', row.name);
    if (/\.(utx|usx|ukx|unr|uax|ogg|ukx)$/.test(pathName)) add('Recursos de cliente Unreal', row.name);
    if (/\.(dat|bin|sys|vxd)$/.test(pathName)) add('Arquivos binários/proprietários', row.name);
    for (const item of row.evidence || []) {
      if (/L2J|Java|GameServer|LoginServer|datapack|servidor Java/i.test(item)) add('Indícios de servidor Java/L2J', `${row.name}: ${item}`);
      else add('Assinaturas e conteúdo detectados', `${row.name}: ${item}`);
    }
  }
  const hasJava = evidence.has('Java') || evidence.has('Estrutura de pacotes L2J') || evidence.has('Indícios de servidor Java/L2J');
  const hasClient = evidence.has('Recursos de cliente Unreal');
  const hasTextPack = evidence.has('Datapack/configuração textual');
  let assessment = 'Ainda inconclusivo: a coleta não contém evidências suficientes para identificar a implementação do servidor.';
  if (hasJava && (hasTextPack || evidence.has('Componentes de servidor'))) assessment = 'Forte indício de servidor/datapack Java. A família exata (L2J, aCis, Lucera ou derivado) ainda precisa ser confirmada por arquivos e conteúdo específicos.';
  else if (hasJava) assessment = 'Há arquivos Java, mas isso sozinho não comprova que sejam o servidor Lineage 2.';
  else if (hasClient && !hasTextPack) assessment = 'A coleta parece conter principalmente arquivos do cliente/patch. Não há evidência suficiente do servidor.';
  else if (evidence.has('Arquivos binários/proprietários')) assessment = 'Há arquivos binários/proprietários, mas não é possível afirmar que sejam L2OFF sem identificar o formato e a estrutura do pacote.';
  const extracted = rows.flatMap(row => row.records || []);
  const counts = extracted.reduce((acc, item) => { acc[item.entity] = (acc[item.entity] || 0) + 1; return acc; }, {});
  return { assessment, evidence: [...evidence.entries()].map(([label, details]) => ({ label, count: details.size, samples: [...details].slice(0, 5) })), extractedCounts: counts, extractedTotal: extracted.length };
}

async function scanZip(zipPath, sourceLabel, rows) {
  const stat = await fs.stat(zipPath);
  if (stat.size > MAX_ZIP_BYTES) {
    rows.push(makeRow(path.basename(zipPath), sourceLabel, stat.size, 'ZIP não expandido: acima do limite de 512 MB'));
    return;
  }
  const bytes = await fs.readFile(zipPath);
  const archive = await JSZip.loadAsync(bytes, { checkCRC32: false });
  for (const entry of Object.values(archive.files)) {
    if (entry.dir) continue;
    if (rows.length >= MAX_FILES) throw new Error(`Limite de ${MAX_FILES} arquivos atingido.`);
    const row = makeRow(entry.name, sourceLabel, entry._data && entry._data.uncompressedSize || 0, path.basename(zipPath));
    if (TEXT_EXTENSIONS.has(row.ext) && row.size > 0 && row.size <= MAX_INSPECT_BYTES) {
      try { const inspected = inspectBytes(entry.name, await entry.async('nodebuffer')); row.evidence = inspected.evidence; row.records = inspected.records; } catch { /* mantém somente a classificação por nome */ }
    }
    rows.push(row);
  }
}

async function scanDirectory(root, rows) {
  const queue = [root];
  while (queue.length) {
    const current = queue.pop();
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) queue.push(full);
      else if (entry.isFile()) {
        const rel = path.relative(root, full);
        const stat = await fs.stat(full);
        if (extensionOf(full) === 'zip') await scanZip(full, `Pasta: ${path.basename(root)}`, rows);
        else {
          const row = makeRow(rel, `Pasta: ${path.basename(root)}`, stat.size);
          if (TEXT_EXTENSIONS.has(row.ext) && stat.size > 0 && stat.size <= MAX_INSPECT_BYTES) {
            try { const inspected = inspectBytes(rel, await fs.readFile(full)); row.evidence = inspected.evidence; row.records = inspected.records; } catch { /* arquivo permanece inventariado */ }
          }
          rows.push(row);
        }
        if (rows.length >= MAX_FILES) throw new Error(`Limite de ${MAX_FILES} arquivos atingido.`);
      }
    }
  }
}

ipcMain.handle('l2balancer:select-and-scan', async () => {
  const choice = await dialog.showOpenDialog({
    title: 'Selecione ZIPs ou pastas do Lineage 2',
    properties: ['openFile', 'openDirectory', 'multiSelections'],
    filters: [{ name: 'Pacotes ZIP', extensions: ['zip'] }, { name: 'Todos os arquivos', extensions: ['*'] }]
  });
  if (choice.canceled || !choice.filePaths.length) return { canceled: true, rows: [] };
  const rows = [];
  const errors = [];
  for (const selected of choice.filePaths) {
    try {
      const stat = await fs.stat(selected);
      if (stat.isDirectory()) await scanDirectory(selected, rows);
      else if (extensionOf(selected) === 'zip') await scanZip(selected, `ZIP: ${path.basename(selected)}`, rows);
      else {
        const row = makeRow(path.basename(selected), 'Arquivo selecionado', stat.size);
        if (TEXT_EXTENSIONS.has(row.ext) && stat.size > 0 && stat.size <= MAX_INSPECT_BYTES) { try { const inspected = inspectBytes(selected, await fs.readFile(selected)); row.evidence = inspected.evidence; row.records = inspected.records; } catch {} }
        rows.push(row);
      }
    } catch (error) {
      errors.push(`${path.basename(selected)}: ${error.message}`);
    }
  }
  return { canceled: false, rows, errors, selectedCount: choice.filePaths.length, technicalProfile: buildTechnicalProfile(rows) };
});



// Repositório local versionado: mantém coletas e entidades sem sobrescrever
// silenciosamente valores conflitantes encontrados em fontes diferentes.
const DATABASE_SCHEMA_VERSION = 1;
async function databasePath() {
  const dir = path.join(app.getPath('userData'), 'database');
  await fs.mkdir(dir, { recursive: true });
  return path.join(dir, 'l2balancer-data.json');
}
function emptyDatabase() {
  return { schemaVersion: DATABASE_SCHEMA_VERSION, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), imports: [], entities: [], combatAnalyses: [], balanceChanges: [] };
}
async function readDatabase() {
  const file = await databasePath();
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!parsed || !Array.isArray(parsed.imports) || !Array.isArray(parsed.entities)) throw new Error('Estrutura inválida');
    if (!Array.isArray(parsed.combatAnalyses)) parsed.combatAnalyses = [];
    if (!Array.isArray(parsed.balanceChanges)) parsed.balanceChanges = [];
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return emptyDatabase();
    throw new Error(`A base local existe, mas não pôde ser lida: ${error.message}`);
  }
}
async function writeDatabase(db) {
  const file = await databasePath();
  const temp = `${file}.${process.pid}.tmp`;
  db.updatedAt = new Date().toISOString();
  // Backup rotativo antes da substituição atômica da base principal.
  try {
    const previous = await fs.readFile(file);
    const backupDir = path.join(app.getPath('userData'), 'database', 'backups');
    await fs.mkdir(backupDir, { recursive: true });
    const backup = path.join(backupDir, `l2balancer-${Date.now()}.json.bak`);
    await fs.writeFile(backup, previous);
    const backups = (await fs.readdir(backupDir)).filter(n => n.endsWith('.json.bak')).sort().reverse();
    for (const old of backups.slice(10)) await fs.unlink(path.join(backupDir, old));
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await fs.writeFile(temp, JSON.stringify(db, null, 2), 'utf8');
  await fs.rename(temp, file);
}
function normalizeImportedEntity(record, importId) {
  const entity = String(record.entity || 'unknown').toLowerCase();
  const id = String(record.id || '').trim();
  if (!id) return null;
  const source = String(record.source || 'origem desconhecida');
  const attributes = record.attributes && typeof record.attributes === 'object' ? record.attributes : {};
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ entity, id, name: record.name || null, level: record.level || null, attributes })).digest('hex');
  return { entity, id, name: record.name || null, level: record.level || null, attributes, source, format: record.format || 'não identificado', confidence: record.confidence || 'não avaliada', fingerprint, importId };
}

ipcMain.handle('l2balancer:catalog', async () => ({ classes: CLASSES, elements: ELEMENTS, modes: MODES, attributeGroups: ATTRIBUTE_GROUPS }));
ipcMain.handle('l2balancer:analysis-readiness', async () => { const db = await readDatabase(); return inspectReadiness(db); });
ipcMain.handle('l2balancer:database-summary', async () => {
  const db = await readDatabase();
  return { schemaVersion: db.schemaVersion, imports: db.imports.length, entities: db.entities.length, combatAnalyses: db.combatAnalyses.length, balanceChanges: (db.balanceChanges || []).length, updatedAt: db.updatedAt };
});

ipcMain.handle('l2balancer:analyze-combat', async (_event, payload) => {
  if (!payload || !Array.isArray(payload.events)) throw new Error('Eventos de combate ausentes.');
  const analysis = CombatEngine.analyze(payload.events, payload.options || {});
  const db = await readDatabase();
  const saved = { id: crypto.randomUUID(), ...analysis };
  db.combatAnalyses.push(saved);
  await writeDatabase(db);
  return { id:saved.id, createdAt:saved.createdAt, eventCount:saved.eventCount, metrics:saved.metrics, recommendations:saved.recommendations, limitations:saved.limitations, totalAnalyses:db.combatAnalyses.length };
});
ipcMain.handle('l2balancer:combat-history', async () => {
  const db = await readDatabase();
  return db.combatAnalyses.map(a => ({id:a.id,createdAt:a.createdAt,eventCount:a.eventCount,recommendations:a.recommendations.length})).reverse();
});
ipcMain.handle('l2balancer:export-combat-analysis', async (_event, analysisId) => {
  const db = await readDatabase();
  const analysis = db.combatAnalyses.find(a => a.id === String(analysisId));
  if (!analysis) throw new Error('Análise não encontrada.');
  const choice = await dialog.showSaveDialog({title:'Exportar análise de combate',defaultPath:`L2Balancer-Analise-${analysisId.slice(0,8)}.json`,filters:[{name:'JSON',extensions:['json']}]});
  if (choice.canceled || !choice.filePath) return {canceled:true};
  await fs.writeFile(choice.filePath,JSON.stringify(analysis,null,2),'utf8');
  return {canceled:false,filePath:choice.filePath};
});
ipcMain.handle('l2balancer:save-import', async (_event, payload) => {
  if (!payload || !Array.isArray(payload.rows)) throw new Error('Coleta inválida.');
  if (payload.rows.length > MAX_FILES) throw new Error(`A coleta excede o limite de ${MAX_FILES} arquivos.`);
  const db = await readDatabase();
  const now = new Date().toISOString();
  const importId = crypto.randomUUID();
  const rows = payload.rows.map(row => ({ name: String(row.name || ''), source: String(row.source || ''), ext: String(row.ext || ''), kind: String(row.kind || ''), size: Number(row.size || 0), container: String(row.container || '') }));
  const records = payload.rows.flatMap(row => Array.isArray(row.records) ? row.records : []).map(record => normalizeImportedEntity(record, importId)).filter(Boolean);
  const collection = {
    id: importId, createdAt: now, sourceCount: Number(payload.sourceCount || 0),
    fileCount: rows.length, extractedCount: records.length,
    technicalAssessment: String(payload.technicalAssessment || ''),
    files: rows, recordFingerprints: records.map(item => item.fingerprint)
  };
  db.imports.push(collection);
  for (const item of records) {
    const current = db.entities.find(entity => entity.entity === item.entity && entity.id === item.id);
    if (!current) {
      db.entities.push({ entity: item.entity, id: item.id, variants: [item] });
    } else if (!current.variants.some(variant => variant.fingerprint === item.fingerprint)) {
      current.variants.push(item); // conflitos ficam visíveis, nunca sobrescritos automaticamente
    }
  }
  await writeDatabase(db);
  return { importId, imports: db.imports.length, entities: db.entities.length, variants: records.length, conflicts: db.entities.filter(entity => entity.variants.length > 1).length, updatedAt: db.updatedAt };
});


ipcMain.handle('l2balancer:entity-catalog', async (_event, entityType) => {
  const allowed = new Set(['skill','npc','item']);
  const type = String(entityType || '').toLowerCase();
  if (!allowed.has(type)) throw new Error('Tipo de catálogo inválido.');
  const db = await readDatabase();
  return db.entities.filter(e => e.entity === type).map(e => {
    const variants = (e.variants || []).map(v => ({id:v.id,name:v.name,level:v.level,attributes:v.attributes,source:v.source,format:v.format,confidence:v.confidence,fingerprint:v.fingerprint}));
    return {id:e.id,variants,conflict:variants.length>1};
  }).sort((a,b)=>String(a.id).localeCompare(String(b.id),undefined,{numeric:true}));
});
ipcMain.handle('l2balancer:balance-changes', async () => {
  const db = await readDatabase();
  return (db.balanceChanges || []).map(BalanceConfig.summarize).reverse();
});
ipcMain.handle('l2balancer:create-balance-draft', async (_event, payload) => {
  const db = await readDatabase();
  const draft = BalanceConfig.createDraft(payload, 'Operador local não autenticado');
  db.balanceChanges.push(draft); await writeDatabase(db);
  return BalanceConfig.summarize(draft);
});
ipcMain.handle('l2balancer:decide-balance-change', async (_event, payload) => {
  const db = await readDatabase();
  const index = db.balanceChanges.findIndex(c => c.id === String(payload?.id || ''));
  if (index < 0) throw new Error('Alteração não encontrada.');
  const updated = BalanceConfig.decide(db.balanceChanges[index], payload.decision, 'Operador local não autenticado', payload.note || '');
  db.balanceChanges[index] = updated; await writeDatabase(db);
  return BalanceConfig.summarize(updated);
});
ipcMain.handle('l2balancer:export-balance-package', async () => {
  const db = await readDatabase();
  const approved = db.balanceChanges.filter(c => c.status === 'approved');
  if (!approved.length) throw new Error('Não há alterações aprovadas para exportar.');
  const choice = await dialog.showSaveDialog({title:'Exportar pacote de alterações aprovadas',defaultPath:'L2Balancer-alteracoes-aprovadas.json',filters:[{name:'Pacote JSON',extensions:['json']}]});
  if (choice.canceled || !choice.filePath) return {canceled:true};
  const bundle = {format:'L2Balancer-change-package',version:1,createdAt:new Date().toISOString(),gameApplicationEnabled:false,warning:'Pacote de revisão. Não aplicar no servidor antes de identificar e validar o pack, os parâmetros e as fórmulas.',changes:approved.map(BalanceConfig.summarize)};
  await fs.writeFile(choice.filePath,JSON.stringify(bundle,null,2),'utf8');
  return {canceled:false,filePath:choice.filePath,count:approved.length};
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1050, minHeight: 700,
    title: 'L2Balancer', autoHideMenuBar: true, backgroundColor: '#0b1018',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
