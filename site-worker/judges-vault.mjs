// Read-only, allowlisted projection of published results. Never return private
// ballots, drafts, critiques, profile documents, image data or operational state.
const fail = (status,message) => Object.assign(new Error(message),{status});
const decode = value => {
  if (!value || typeof value !== 'object') return null;
  if ('mapValue' in value) return fields(value.mapValue);
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decode);
  if ('integerValue' in value) return Number(value.integerValue);
  return value.stringValue ?? value.doubleValue ?? value.booleanValue ?? null;
};
const fields = document => Object.fromEntries(Object.entries(document?.fields || {}).map(([k,v])=>[k,decode(v)]));
const row = document => ({...fields(document),id:document.name.split('/').at(-1)});
const string = value => typeof value === 'string' ? value : '';
const scores = value => Array.isArray(value) && value.length === 5 && value.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=10);

export async function readPublishedVault({project,token,request=fetch}) {
  const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  const headers = {Authorization:`Bearer ${token}`,'Content-Type':'application/json'};
  const query = async (collectionId,columns,condition) => {
    const response=await request(base+':runQuery',{method:'POST',headers,body:JSON.stringify({structuredQuery:{
      from:[{collectionId}],select:{fields:columns.map(fieldPath=>({fieldPath}))},...(condition?{where:{fieldFilter:condition}}:{})
    }})});
    if (!response.ok) throw fail(503,'Não foi possível consultar as notas publicadas.');
    return (await response.json()).filter(x=>x.document).map(x=>row(x.document));
  };
  const doc = async (collection,id) => {
    const response=await request(base+'/'+collection+'/'+encodeURIComponent(id),{headers});
    if(response.status===404)return null;
    if(!response.ok)throw fail(503,'Não foi possível confirmar o resultado publicado.');
    return fields(await response.json());
  };
  const episodes = (await query('ranking_historico_publico',['rodada','rows','themeId','weekNumber','finalScores']))
    .filter(h=>Array.isArray(h.rows)&&h.rows.length>0&&h.rows.every(r=>typeof r.uid==='string'));
  // Authorization is limited to named members of the official jury and the
  // Executive Direction. Eliminated designers' votes are never queried.
  const byRound=new Map(episodes.map(h=>[String(h.rodada??h.id),h]));
  if(!byRound.size)return {assessments:[],looks:[],finalAssessments:[]};
  const finalRounds=new Set(episodes.filter(h=>Array.isArray(h.finalScores)&&h.finalScores.length).map(h=>String(h.rodada??h.id)));
  for(const [r,h] of byRound)if(h.themeId==='w_finale'&&!finalRounds.has(r))byRound.delete(r);
  if(!byRound.size)return {assessments:[],looks:[],finalAssessments:[]};
  const official = (await query('perfis',['role','nomeJurado','ate'],{
    field:{fieldPath:'role'},op:'IN',value:{arrayValue:{values:[{stringValue:'jurado'},{stringValue:'admin'}]}}
  })).filter(p=>p.role==='jurado'||p.role==='admin').sort((a,b)=>a.id.localeCompare(b.id));
  const jury=new Map(official.map((p,i)=>[p.id,{
    key:'jury-'+(i+1),name:p.role==='admin'?'Direção Executiva':string(p.nomeJurado)||string(p.ate)||'Jurado '+(i+1)
  }]));
  const values=[...byRound.keys()].flatMap(r=>/^\d+$/.test(r)&&String(Number(r))===r?[{stringValue:r},{integerValue:r}]:[{stringValue:r}]);
  const batches=Array.from({length:Math.ceil(values.length/30)},(_,i)=>values.slice(i*30,i*30+30));
  const get=async(collection,columns)=>(await Promise.all(batches.map(values=>query(collection,columns,{
    field:{fieldPath:'rodada'},op:'IN',value:{arrayValue:{values}}
  })))).flat();
  const [allLooks,allAssessments]=await Promise.all([
    get('looks',['uid','rodada','slot','themeId','titulo','ate']),
    get('avaliacoes',['rodada','look','alvo','jurado','nota','notas','t','kind'])
  ]);
  const supremeRounds=[...new Set(allLooks.filter(l=>l.themeId==='theme_next_supreme'||byRound.get(String(l.rodada))?.themeId==='theme_next_supreme').map(l=>String(l.rodada)))];
  const supreme=new Map(await Promise.all(supremeRounds.map(async round=>{
    const state=await doc('supreme_etapas',round);
    return [round,new Map(state?.phase==='selected'&&Array.isArray(state.winners)?state.winners.map(w=>[w.uid,Number(w.slot)]):[])];
  })));
  const eligibleLooks=new Map(allLooks.filter(l=>{
    const round=String(l.rodada),history=byRound.get(round);
    return history?.rows.some(r=>r.uid===l.uid)&&(!supreme.has(round)||supreme.get(round).get(l.uid)===Number(l.slot));
  }).map(l=>[l.id,l]));
  const assessments=[],finalAssessments=[];
  const latest=new Map();
  for(const a of allAssessments){
    const round=String(a.rodada),history=byRound.get(round),judge=jury.get(a.jurado);
    if(!history||!judge)continue;
    const raw=a.nota??a.notas;
    if(!Array.isArray(raw)||raw.some(n=>typeof n!=='number'&&!(typeof n==='string'&&n.trim())))continue;
    const nota=raw.map(Number);
    if(!scores(nota))continue;
    const final=finalRounds.has(round),collection=final&&a.kind==='final_collection';
    const look=collection?null:eligibleLooks.get(a.look);
    if(!collection&&(!look||String(look.rodada)!==round||(a.alvo&&a.alvo!==look.uid)))continue;
    const uid=collection?a.alvo:look.uid;
    const designer=history.rows.find(r=>r.uid===uid);
    if(!designer||uid===a.jurado)continue;
    const slot=collection?5:Number(look.slot||1);
    if(final&&(!history.finalScores.some(s=>s.uid===uid)||!Number.isInteger(slot)||slot<1||slot>5||(!collection&&slot===5)))continue;
    const entry={rodada:round,alvo:uid,alvoAte:string(designer.ate),jurado:judge.key,juradoNome:judge.name,
      nota,t:Number(a.t)||0,slot,...(!collection?{look:look.id}:{}),themeId:history.themeId||look?.themeId};
    const key=JSON.stringify([round,uid,judge.key,collection?'collection':a.look]);
    const previous=latest.get(key);
    if(!previous||entry.t>=previous.t)latest.set(key,entry);
  }
  for(const entry of latest.values()) {
    // IDs are deliberately generated, rather than exposing private auth/document identifiers.
    const target=finalRounds.has(entry.rodada)?finalAssessments:assessments;
    target.push({id:'mark-'+target.length,...entry});
  }
  const ids=new Set(assessments.map(a=>a.look));
  return {assessments,finalAssessments,looks:[...eligibleLooks.values()].filter(l=>ids.has(l.id)).map(l=>({
    id:l.id,uid:l.uid,rodada:l.rodada,slot:l.slot,themeId:l.themeId,titulo:string(l.titulo),ate:string(l.ate)
  }))};
}
