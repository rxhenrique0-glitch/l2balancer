'use strict';

// Catálogo de referência Interlude. IDs/nome são identificadores de classe;
// nenhum atributo de combate é presumido neste catálogo.
const CLASSES = [
  [88,'Duelist','Fighter'],[89,'Dreadnought','Fighter'],[90,'Phoenix Knight','Fighter'],[91,'Hell Knight','Fighter'],
  [92,'Sagittarius','Fighter'],[93,'Adventurer','Fighter'],[94,'Archmage','Mystic'],[95,'Soultaker','Mystic'],
  [96,'Arcana Lord','Mystic'],[97,'Cardinal','Mystic'],[98,'Hierophant','Mystic'],[99,'Eva Templar','Fighter'],
  [100,'Sword Muse','Fighter'],[101,'Wind Rider','Fighter'],[102,'Moonlight Sentinel','Fighter'],[103,'Mystic Muse','Mystic'],
  [104,'Elemental Master','Mystic'],[105,"Eva's Saint",'Mystic'],[106,'Shillien Templar','Fighter'],[107,'Spectral Dancer','Fighter'],
  [108,'Ghost Hunter','Fighter'],[109,'Ghost Sentinel','Fighter'],[110,'Storm Screamer','Mystic'],[111,'Spectral Master','Mystic'],
  [112,'Shillien Saint','Mystic'],[113,'Titan','Fighter'],[114,'Grand Khavatari','Fighter'],[115,'Dominator','Mystic'],
  [116,'Doomcryer','Mystic'],[117,'Fortune Seeker','Fighter'],[118,'Maestro','Fighter']
].map(([id,name,archetype])=>Object.freeze({id,name,archetype,thirdProfession:true}));

const ELEMENTS = Object.freeze(['Fire','Water','Wind','Earth','Holy','Dark']);
const MODES = Object.freeze(['Group PvP','Olympiad','X1','PvE comum','Raid Boss','Epic Boss']);
const ATTRIBUTE_GROUPS = Object.freeze({
  offense:['pAtk','mAtk','atkSpeed','castSpeed','critRate','mCritRate','accuracy','skillPower','elementAttack'],
  defense:['pDef','mDef','evasion','shieldDef','shieldRate','debuffResist','stunResist','bleedResist','poisonResist','elementDefense'],
  base:['STR','DEX','CON','INT','WIT','MEN'],
  resources:['maxHp','maxMp','maxCp','hpRegen','mpRegen','runSpeed'],
  skill:['chance','duration','reuse','mpCost','level','power']
});

function numeric(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value.trim())) return null;
  const n = Number(value); return Number.isFinite(n) ? n : null;
}
function inspectReadiness(db) {
  const records = db.entities.flatMap(e => e.variants || []);
  const byType = records.reduce((a,r)=>{a[r.entity]=(a[r.entity]||0)+1;return a;},{});
  const numericFields = new Set();
  for (const r of records) for (const [k,v] of Object.entries(r.attributes||{})) if (numeric(v)!==null) numericFields.add(k);
  const classEvidence = records.filter(r => r.entity==='class');
  const skillEvidence = records.filter(r => r.entity==='skill');
  const npcEvidence = records.filter(r => r.entity==='npc');
  const missing = [];
  if (!classEvidence.length) missing.push('Dados reais de classes/atributos do servidor');
  if (!skillEvidence.length) missing.push('Dados reais de skills e níveis');
  if (!npcEvidence.length) missing.push('Dados de monstros, Raid Bosses e Epic Bosses');
  if (!numericFields.size) missing.push('Atributos numéricos reconhecidos e validados');
  missing.push('Identificação confirmada do pack/emulador e versão');
  missing.push('Fórmulas de dano/mitigação verificadas na implementação do servidor');
  return {
    classes: CLASSES.length, modes: MODES, elements: ELEMENTS,
    importedEntities: db.entities.length, records: records.length,
    byType, numericAttributeKeys: [...numericFields].sort(),
    evidence: {classes:classEvidence.length,skills:skillEvidence.length,npcs:npcEvidence.length},
    canCalculateRealDamage: false,
    status: 'Aguardando fontes reais e identificação do servidor',
    missing: [...new Set(missing)]
  };
}
module.exports = { CLASSES, ELEMENTS, MODES, ATTRIBUTE_GROUPS, inspectReadiness };
