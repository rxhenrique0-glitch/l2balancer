'use strict';
const crypto = require('node:crypto');
const { CLASSES, MODES, ELEMENTS } = require('./domain.cjs');
const PARAMETERS = Object.freeze(['pvpDamage','pveDamage','damageTaken','criticalRate','accuracy','evasion',...ELEMENTS.flatMap(e=>[`${e.toLowerCase()}Attack`,`${e.toLowerCase()}Defense`])]);
const LABELS = Object.freeze({pvpDamage:'Dano PvP',pveDamage:'Dano PvE',damageTaken:'Dano recebido',criticalRate:'Taxa de crítico',accuracy:'Precisão',evasion:'Evasão'});
function validateDraft(input){
 if(!input||typeof input!=='object')throw new Error('Alteração inválida.');
 const className=String(input.className||'').trim(); if(!CLASSES.some(c=>c.name===className))throw new Error('Classe Interlude não reconhecida.');
 const mode=String(input.mode||'').trim(); if(!MODES.includes(mode))throw new Error('Modo de combate inválido.');
 const reason=String(input.reason||'').trim(); if(reason.length<10)throw new Error('Informe um motivo com pelo menos 10 caracteres.');
 const parameters=input.parameters; if(!parameters||typeof parameters!=='object'||Array.isArray(parameters))throw new Error('Parâmetros ausentes.');
 const clean={}; for(const [key,raw] of Object.entries(parameters)){if(!PARAMETERS.includes(key))throw new Error(`Parâmetro não permitido: ${key}`);const value=Number(raw);if(!Number.isFinite(value)||value<0||value>300)throw new Error(`${LABELS[key]||key}: informe um multiplicador entre 0 e 300%.`);clean[key]=Math.round(value*100)/100;}
 if(!Object.keys(clean).length)throw new Error('Informe ao menos um parâmetro.'); return {className,mode,reason,parameters:clean};
}
function createDraft(input,operator='Operador local não autenticado'){const c=validateDraft(input),now=new Date().toISOString();return{id:crypto.randomUUID(),status:'draft',...c,operator:String(operator).slice(0,120),createdAt:now,updatedAt:now,decision:null,publication:null,safety:{appliedToGame:false,requiresPackValidation:true}};}
function decide(change,decision,operator,note=''){if(!change||change.status!=='draft')throw new Error('Somente alterações em rascunho podem ser decididas.');if(!['approved','rejected'].includes(decision))throw new Error('Decisão inválida.');const text=String(note||'').trim();if(decision==='rejected'&&text.length<5)throw new Error('Informe o motivo da rejeição.');const now=new Date().toISOString();return{...change,status:decision,updatedAt:now,decision:{result:decision,operator:String(operator||'Operador local não autenticado').slice(0,120),note:text,at:now}};}
function summarize(c){return{id:c.id,status:c.status,className:c.className,mode:c.mode,reason:c.reason,parameters:c.parameters,operator:c.operator,createdAt:c.createdAt,updatedAt:c.updatedAt,decision:c.decision,appliedToGame:false};}
module.exports={PARAMETERS,LABELS,validateDraft,createDraft,decide,summarize};
