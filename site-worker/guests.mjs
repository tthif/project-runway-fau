import { finaleEligibleGuest, finaleGuestBallot, finaleGuestSettings, finaleScores, finaleUnits } from '../finale.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encode = bytes => {
  let binary='';
  for(let start=0;start<bytes.length;start+=8192)binary+=String.fromCharCode(...bytes.subarray(start,start+8192));
  return btoa(binary);
};
const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));

function fields(doc) {
  const read = field => field.arrayValue ? (field.arrayValue.values || []).map(read)
    : field.integerValue !== undefined ? Number(field.integerValue)
    : field.stringValue ?? field.booleanValue ?? field.doubleValue ?? null;
  return Object.fromEntries(Object.entries(doc.fields || {}).map(([key, field]) => [key, read(field)]));
}

export function guestStore({ project, token, request = fetch }) {
  const documents = `projects/${project}/databases/(default)/documents`;
  async function fetchDocument(path, body, optional) {
    const response = await request(`https://firestore.googleapis.com/v1/${documents}${path}`, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body ? { method:'POST', body:JSON.stringify(body) } : {}),
    });
    if (optional && response.status === 404) return null;
    if (!response.ok) throw fail(response.status === 409 ? 409 : 503, 'Não foi possível confirmar os dados do julgamento. Tente novamente.');
    return response.json();
  }
  const post = (action, body) => fetchDocument(':' + action, body);
  const make = transaction => {
    const doc = async (path, names=[]) => {
      const query = new URLSearchParams();
      if (transaction) query.set('transaction', transaction);
      names.forEach(name=>query.append('mask.fieldPaths',name));
      const result = await fetchDocument('/' + path + '?' + query, null, true);
      return result && fields(result);
    };
    const query = async (collectionId, fieldPath, values, columns) => {
      const condition = values.length===1 ? { op:'EQUAL', value:values[0] }
        : { op:'IN', value:{ arrayValue:{ values } } };
      const snapshots = await post('runQuery', { ...(transaction?{transaction}:{}), structuredQuery:{
        from:[{ collectionId }], select:{ fields:columns.map(fieldPath=>({fieldPath})) },
        where:{fieldFilter:{field:{fieldPath},...condition}},
      } });
      return snapshots.filter(row=>row.document).map(({document})=>({ ...fields(document), id:document.name.split('/').at(-1) }));
    };
    return { doc, query };
  };
  return { ...make(), async write(run) {
    const {transaction}=await post('beginTransaction',{options:{readWrite:{}}});
    let committed=false;
    try {
      const { path, sealed, result } = await run(make(transaction));
      await post('commit',{transaction,writes:[{ update:{name:`${documents}/${path}`,
        fields:{sealed:{stringValue:sealed}}}}]});
      committed=true;
      return result;
    } finally {
      if (!committed) await post('rollback',{transaction}).catch(()=>{});
    }
  } };
}

const roundFilter = round => /^\d+$/.test(round) && String(Number(round))===round
  ? [{stringValue:round},{integerValue:round}] : [{stringValue:round}];
const profileFields = ['role','out','disabled','ate','fotoElenco'];

async function ballotCipher(secret, sealed, path, data) {
  const raw = secret ? decode(secret) : [];
  if (raw.length !== 32) throw fail(503,'O armazenamento privado do Designers’ Jury está indisponível.');
  const key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
  const additionalData = encoder.encode(path);
  if (data) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,encoder.encode(JSON.stringify(data)));
    return encode(iv) + '.' + encode(new Uint8Array(cipher));
  }
  if (!sealed) return null;
  const [iv, cipher] = sealed.split('.').map(decode);
  const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData},key,cipher);
  return JSON.parse(decoder.decode(plain));
}

const encodeId = encodeURIComponent;
const ballotPath = (round,uid) => `finale_guest_private/${encodeId(round)}/ballots/${encodeId(uid)}`;
const designers = (state, round) => {
  if(state?.themeId!=='w_finale'||String(state.rodada)!==round)throw fail(409,'O julgamento pertence à Grande Final.');
  const ids=state.finalistUids;
  if(!Array.isArray(ids)||ids.length!==3||new Set(ids).size!==3||ids.some(id=>typeof id!=='string'||!id||id.includes('/')))
    throw fail(409,'A Direção ainda está confirmando os três finalistas.');
  return ids;
};
const juryLooks=(store,round,full=false)=>store.query('looks','rodada',roundFilter(round),
  ['uid','rodada','slot','url',...(full?['titulo','mem']:[])]);

export async function readGuestPanelData(store, round, secret, state, {includeDrafts=false}={}) {
  const ids=designers(state,round);
  const profiles=await store.query('perfis','role',[{stringValue:'estilista'}],profileFields);
  const candidates=profiles.filter(profile=>finaleEligibleGuest(profile,ids));
  const checks=await Promise.all(candidates.map(profile=>store.doc('admins/'+encodeId(profile.id))));
  const guests=candidates.filter((_,index)=>!checks[index]).map(({id,ate})=>({uid:id,name:ate||id}));
  const records=await Promise.all(guests.map(async guest=>{
    const path=ballotPath(round,guest.uid);
    const stored=await store.doc(path);
    const ballot=await ballotCipher(secret,stored?.sealed,path);
    if(!ballot)return null;
    return [guest.uid,ballot];
  }));
  const ballots=Object.create(null), drafts=Object.create(null);
  for(const [uid,ballot] of records.filter(Boolean)){
    const {submitted,entries}=ballot;
    ballots[uid]=submitted?ballot:{submitted:false,filled:entries.flatMap(entry=>entry.scores).filter(value=>value!==null).length};
    if(includeDrafts&&!submitted)drafts[uid]=entries;
  }
  return { ...finaleGuestSettings(state,round), guests, ballots, ...(includeDrafts?{drafts}:{}) };
}

export async function handleFinaleGuests({ store, uid, round, mode, secret, body }) {
  const actorId=encodeId(uid);
  if (mode==='admin') {
    const [profile, admin, state] = await Promise.all([store.doc('perfis/'+actorId,profileFields),
      store.doc('admins/'+actorId),store.doc('config/estado')]);
    if(profile?.disabled || (!admin && profile?.role!=='admin'))throw fail(403,'Acesso exclusivo da Direção.');
    return readGuestPanelData(store,round,secret,state,{includeDrafts:true});
  }
  const own = async access => {
    const [state,profile,admin]=await Promise.all([access.doc('config/estado'),access.doc('perfis/'+actorId,profileFields),access.doc('admins/'+actorId)]);
    const ids = designers(state,round);
    if(admin||!finaleEligibleGuest(profile&&{...profile,id:uid},ids))throw fail(403,'Esta avaliação é exclusiva dos Designers eliminados elegíveis.');
    return { state, ids, open:finaleGuestSettings(state,round).open };
  };
  const path=ballotPath(round,uid);
  if(mode==='panel') {
    const {state,ids,open}=await own(store);
    const stored=await store.doc(path);
    const ballot=await ballotCipher(secret,stored?.sealed,path);
    if(!open&&!ballot)return {open:false,ballot:null,finalists:[],looks:[]};
    if(!state.liberado)return {open:false,ballot,finalists:[],looks:[]};
    const [profiles,looks]=await Promise.all([Promise.all(ids.map(id=>store.doc('perfis/'+encodeId(id),profileFields))),juryLooks(store,round,true)]);
    return {open,ballot,finalists:ids.map((id,i)=>({uid:id,ate:profiles[i]?.ate||`Finalista ${i+1}`})),
      looks:looks.filter(look=>ids.includes(look.uid))};
  }
  if(!['save','submit'].includes(mode))throw fail(400,'Ação de avaliação desconhecida.');
  return store.write(async access => {
    const {ids,open}=await own(access);
    if(!open)throw fail(409,'As avaliações dos convidados estão fechadas.');
    const [stored,looks]=await Promise.all([access.doc(path),juryLooks(access,round)]);
    const previous=await ballotCipher(secret,stored?.sealed,path);
    if(previous?.submitted)throw fail(409,'Seu boletim definitivo já foi recebido.');
    if((previous?.revision||0)!==body.revision)throw fail(409,'Seu rascunho mudou. Reabra o Voting Room e confira as notas salvas.');
    const units=finaleUnits(ids.map(uid=>({uid})),looks);
    const entries=finaleGuestBallot(body.entries,units);
    if(!entries)throw fail(422,'Confira as notas. O campo The Final Critique é reservado à coleção. Se as criações mudaram, recarregue a página.');
    if(mode==='submit'&&!entries.every(entry=>finaleScores(entry.scores)))throw fail(422,'Preencha os 75 critérios para enviar o boletim definitivo.');
    const result={entries,revision:(previous?.revision||0)+1,submitted:mode==='submit',updatedAt:Date.now()};
    return {path,sealed:await ballotCipher(secret,null,path,result),result};
  });
}
