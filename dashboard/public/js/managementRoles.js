(function(){
'use strict';
// The endpoint is intentionally absent until the server-wide OAuth migration is complete.
const $=id=>document.getElementById(id);let data=null,generation=0;
async function request(url,options){const r=await fetch(url,options),d=await r.json();if(!r.ok)throw Object.assign(new Error(d.error||'Request failed'),{status:r.status});return d;}
function wipe(){generation++;data=null;$('managementRolesCard').hidden=true;$('managementRolesSelect').innerHTML='';$('managementRolesDeveloper').textContent='';$('managementRolesStatus').textContent='';}
function render(d){const esc=window.Orchard.escapeHtml,ids=new Set(d.managementRoleIds),found=new Set();
 $('managementRolesDeveloper').textContent=`Developer Role: ${(d.roles.find(r=>r.id===d.developerRoleId)||{}).name||d.developerRoleId}`;
 const opts=d.roles.filter(r=>r.id!==d.developerRoleId).map(r=>{found.add(r.id);return `<option value="${esc(r.id)}" ${ids.has(r.id)?'selected':''}>${esc(r.name)} (${esc(r.id)})</option>`;});
 for(const id of ids)if(id!==d.developerRoleId&&!found.has(id))opts.push(`<option value="${esc(id)}" selected>${esc(id)} (role unavailable; remove before saving)</option>`);
 $('managementRolesSelect').innerHTML=opts.join('');$('managementRolesSelect').disabled=!d.isDeveloper;$('managementRolesSave').hidden=!d.isDeveloper;$('managementRolesCard').hidden=false;}
async function load(){const gen=generation;try{const result=await request('/api/management-roles');if(gen!==generation)return;data=result;render(result);}catch(e){if(gen===generation)wipe();}}
async function save(){if(!data||!data.isDeveloper)return;const gen=generation,btn=$('managementRolesSave');btn.disabled=true;try{const ids=[...$('managementRolesSelect').selectedOptions].map(o=>o.value);if(data.managementRoleIds.includes(data.developerRoleId))ids.push(data.developerRoleId);const result=await request('/api/management-roles',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({guildId:data.guildId,revision:data.revision,managementRoleIds:[...new Set(ids)]})});if(gen!==generation)return;data={...data,...result};render(data);$('managementRolesStatus').textContent='Management Roles saved.';}catch(e){if(gen===generation)$('managementRolesStatus').textContent=e.message;}finally{btn.disabled=false;}}
document.addEventListener('DOMContentLoaded',()=>{document.addEventListener('management-session-changed',e=>{if(e.detail.signedIn)load();else wipe();});$('managementRolesSave').addEventListener('click',save);});
})();
