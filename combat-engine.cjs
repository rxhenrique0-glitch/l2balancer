'use strict';

// Motor estatístico de telemetria observada. Não substitui as fórmulas internas
// do emulador: mede eventos reais normalizados, sem fabricar dano ou atributos.
const MODES = new Set(['Group PvP','Olympiad','X1','PvE comum','Raid Boss','Epic Boss']);
const ELEMENTS = new Set(['Fire','Water','Wind','Earth','Holy','Dark']);
const MAX_EVENTS = 250000;

function finite(value, label, min = 0) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) throw new Error(`${label} inválido.`);
  return n;
}
function normalizeEvent(raw, index) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Evento ${index + 1}: formato inválido.`);
  const mode = String(raw.mode || '').trim();
  if (!MODES.has(mode)) throw new Error(`Evento ${index + 1}: modo não reconhecido (${mode || 'vazio'}).`);
  const attackerClass = String(raw.attackerClass || '').trim();
  const defenderClass = String(raw.defenderClass || raw.targetType || '').trim();
  if (!attackerClass || !defenderClass) throw new Error(`Evento ${index + 1}: atacante/classe e defensor/alvo são obrigatórios.`);
  const timestamp = Date.parse(raw.timestamp);
  if (!Number.isFinite(timestamp)) throw new Error(`Evento ${index + 1}: timestamp ISO/data inválido.`);
  const outcome = String(raw.outcome || 'hit').toLowerCase();
  if (!['hit','miss','crit','kill','death'].includes(outcome)) throw new Error(`Evento ${index + 1}: outcome inválido.`);
  const element = raw.element ? String(raw.element) : null;
  if (element && !ELEMENTS.has(element)) throw new Error(`Evento ${index + 1}: elemento não reconhecido.`);
  const damage = raw.damage === undefined ? 0 : finite(raw.damage, `Evento ${index + 1}: dano`);
  if (outcome === 'miss' && damage !== 0) throw new Error(`Evento ${index + 1}: miss deve ter dano zero.`);
  return {
    timestamp: new Date(timestamp).toISOString(), mode, attackerClass, defenderClass,
    attackerId: String(raw.attackerId || attackerClass), defenderId: String(raw.defenderId || defenderClass),
    damage, outcome, element, skillId: raw.skillId == null ? null : String(raw.skillId),
    source: String(raw.source || 'importação manual/telemetria'),
    sampleId: String(raw.sampleId || `${timestamp}-${index}`)
  };
}
function normalizeEvents(input) {
  if (!Array.isArray(input) || !input.length) throw new Error('Informe uma lista JSON de eventos de combate.');
  if (input.length > MAX_EVENTS) throw new Error(`Limite de ${MAX_EVENTS} eventos por importação.`);
  return input.map(normalizeEvent);
}
function aggregate(events) {
  const groups = new Map();
  for (const e of events) {
    const key = `${e.mode}\u0000${e.attackerClass}`;
    if (!groups.has(key)) groups.set(key, {mode:e.mode,className:e.attackerClass,events:0,hits:0,misses:0,crits:0,kills:0,deaths:0,damageDealt:0,damageReceived:0,participants:new Set(),targets:new Set(),elements:{}});
    const g = groups.get(key); g.events++; g.participants.add(e.attackerId); g.targets.add(e.defenderId);
    if (e.outcome === 'miss') g.misses++; else { g.hits++; g.damageDealt += e.damage; }
    if (e.outcome === 'crit') g.crits++;
    if (e.outcome === 'kill') g.kills++;
    if (e.outcome === 'death') g.deaths++;
    if (e.element) { if (!g.elements[e.element]) g.elements[e.element] = {events:0,damage:0}; g.elements[e.element].events++; g.elements[e.element].damage += e.damage; }
  }
  return [...groups.values()].map(g => ({...g, participants:g.participants.size, targets:g.targets.size, hitRate:g.events ? g.hits/g.events : null, critRate:g.hits ? g.crits/g.hits : null, avgDamage:g.hits ? g.damageDealt/g.hits : null, kdr:g.deaths ? g.kills/g.deaths : (g.kills ? null : 0)}));
}
function recommend(metrics, options = {}) {
  const minEvents = Number.isInteger(options.minEvents) ? options.minEvents : 30;
  const minParticipants = Number.isInteger(options.minParticipants) ? options.minParticipants : 3;
  const grouped = new Map();
  for (const m of metrics) { if (!grouped.has(m.mode)) grouped.set(m.mode, []); grouped.get(m.mode).push(m); }
  const result = [];
  for (const [mode, rows] of grouped) {
    const eligible = rows.filter(r => r.events >= minEvents && r.participants >= minParticipants && r.avgDamage !== null);
    if (eligible.length < 3) continue;
    const mean = eligible.reduce((s,r)=>s+r.avgDamage,0)/eligible.length;
    if (!(mean > 0)) continue;
    for (const r of eligible) {
      const delta = (r.avgDamage/mean)-1;
      if (Math.abs(delta) < 0.2) continue;
      result.push({mode,className:r.className,metric:'avgDamage',observed:r.avgDamage,cohortMean:mean,deltaPercent:delta*100,confidence:'exploratória',sampleEvents:r.events,participants:r.participants,proposal:delta>0?'Investigar possível dano acima da média':'Investigar possível dano abaixo da média',action:'Não aplicar automaticamente; revisar composição, equipamento, buffs, alvo e exposição.'});
    }
  }
  return result;
}
function analyze(input, options) {
  const events = normalizeEvents(input);
  const metrics = aggregate(events);
  return {schemaVersion:1,createdAt:new Date().toISOString(),eventCount:events.length,metrics,recommendations:recommend(metrics,options),limitations:['Métricas observacionais não controlam equipamento, buffs, nível, composição, duração ou seleção de alvos.','Comparações são exploratórias e não provam desequilíbrio de classe.','Nenhum multiplicador é calculado ou aplicado automaticamente.'],events};
}
module.exports = { normalizeEvents, aggregate, recommend, analyze, MAX_EVENTS };
