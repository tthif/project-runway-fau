import test from 'node:test';
import assert from 'node:assert/strict';
import { handleFinaleGuests } from '../site-worker/guests.mjs';
import { finaleUnits, acts } from '../finale.mjs';

function fixture() {
  const round='final';
  const state={rodada:round,themeId:'w_finale',liberado:true,workflowStage:'judging',notasEncerradas:false,
    finaleGuestRound:round,finaleGuestOpen:false,finaleGuestMinimum:1,finalistUids:['a','b','c']};
  const profiles=new Map([
    ...state.finalistUids.map(id=>[id,{role:'estilista',out:id==='a',ate:id}]),
    ['guest',{role:'estilista',out:true,ate:'Eliminado'}],
    ['other',{role:'estilista',out:true,ate:'Outro eliminado'}],
    ['disabled',{role:'estilista',out:true,disabled:true}],
    ['active',{role:'estilista',out:false}],
    ['juror',{role:'jurado',out:true}],
    ['director',{role:'admin'}],
    ['dual',{role:'estilista',out:true}],
  ]);
  const looks=state.finalistUids.flatMap(uid=>acts.map(({slot})=>({uid,slot,id:`${uid}-${slot}`,rodada:round,url:'data:image/png;base64,fake'})));
  const stored=new Map();
  const store={
    doc:async path=>{
      if(path==='config/estado')return state;
      if(path.startsWith('perfis/'))return profiles.get(path.split('/').at(-1))||null;
      if(path.startsWith('admins/'))return path.endsWith('/dual')?{}:null;
      return stored.get(path)||null;
    },
    query:async collection=> collection==='looks'?looks:[...profiles].map(([id,profile])=>({...profile,id})),
    async write(run){const {path,sealed,result}=await run(store);stored.set(path,{sealed});return result;},
  };
  const secret=btoa('0123456789abcdef'.repeat(2));
  const act=(uid,mode,body)=>handleFinaleGuests({store,uid,round,mode,secret,body});
  const entries=finaleUnits(state.finalistUids.map(uid=>({uid})),looks).map(unit=>({
    ...unit,scores:Array(5).fill(7.1),comment:unit.slot===5?'Comentário privado':'',
  }));
  return {state,act,entries,stored:()=>stored.get('finale_guest_private/final/ballots/guest')};
}

test('verifica no backend identidade, eliminação e período em cada operação',async()=>{
  const {state,act,entries}=fixture();
  for(const uid of ['a','active','disabled','juror','director','dual']){
    await assert.rejects(act(uid,'panel'),{status:403});
    await assert.rejects(act(uid,'submit',{entries,revision:0}),{status:403});
  }
  for(const uid of ['guest','juror','active'])await assert.rejects(act(uid,'admin'),{status:403});
  const admin=await act('director','admin');
  assert.deepEqual(admin.guests.map(guest=>guest.uid),['guest','other']);
  state.notasEncerradas=true;
  await assert.rejects(act('guest','save',{entries,revision:0}),{status:409});
  assert.deepEqual(await act('guest','panel'),{open:false,ballot:null,finalists:[],looks:[]});
  state.notasEncerradas=false;
  state.liberado=false;
  await assert.rejects(act('guest','submit',{entries,revision:0}),{status:409});
  state.themeId='other';
  await assert.rejects(act('guest','panel'),{status:409});
});

test('eliminados abrem e fecham junto com a bancada, mesmo com o controle antigo gravado',async()=>{
  const {state,act,entries}=fixture();
  for(const override of [
    {workflowStage:'runway'}, {workflowStageRound:'outra-rodada'}, {liberado:false},
    {prazo:Date.now()+60_000}, {notasEncerradas:true}, {rankingLiberado:true},
  ]){
    const original={...state};
    Object.assign(state,{finaleGuestOpen:true,...override});
    assert.equal((await act('guest','panel')).open,false);
    await assert.rejects(act('guest','save',{entries,revision:0}),{status:409});
    for(const key of Object.keys(override)){
      if(Object.hasOwn(original,key))state[key]=original[key];else delete state[key];
    }
  }
  state.finaleGuestOpen=false;
  assert.equal((await act('guest','panel')).open,true);
  await act('guest','save',{entries,revision:0});
  state.notasEncerradas=true;
  const closed=await act('guest','panel');
  assert.equal(closed.open,false);
  assert.equal(closed.ballot.entries.length,15);
  state.notasEncerradas=false;
  const reopened=await act('guest','panel');
  assert.equal(reopened.open,true);
  assert.equal(reopened.ballot.revision,1);
});

test('rascunho não conta, só o próprio boletim é visível e o envio definitivo é único',async()=>{
  const {state,act,entries,stored}=fixture();
  const draft=structuredClone(entries);
  draft[14].scores[1]=null;
  const first=await act('guest','save',{entries:draft,revision:0});
  assert.equal(first.revision,1);
  assert.equal(first.submitted,false);
  assert.equal(first.entries[14].scores[1],null);
  assert.ok(stored().sealed);
  assert.ok(!JSON.stringify(stored()).includes('Comentário privado'));
  assert.equal((await act('guest','panel')).ballot.entries[0].scores[0],7.1);
  assert.equal((await act('other','panel')).ballot,null);
  const adminDraft=await act('director','admin');
  assert.deepEqual(adminDraft.ballots.guest,{submitted:false,filled:74});
  assert.equal(adminDraft.drafts.guest[4].comment,'Comentário privado');
  assert.equal(adminDraft.drafts.guest[14].scores[1],null);
  await assert.rejects(act('other','admin'),{status:403});
  await assert.rejects(act('guest','submit',{entries:draft,revision:1}),{status:422});
  await assert.rejects(act('guest','submit',{entries,revision:0}),{status:409});
  const tampered=structuredClone(entries);
  tampered[0].look=entries[1].look;
  await assert.rejects(act('guest','submit',{entries:tampered,revision:1}),{status:422});
  tampered[0].look=entries[0].look;
  tampered[0].scores[1]=7.15;
  await assert.rejects(act('guest','submit',{entries:tampered,revision:1}),{status:422});
  state.notasEncerradas=true;
  await assert.rejects(act('guest','submit',{entries,revision:1}),{status:409});
  state.notasEncerradas=false;
  const submitted=await act('guest','submit',{entries,revision:1});
  assert.equal(submitted.submitted,true);
  assert.equal(submitted.revision,2);
  await assert.rejects(act('guest','submit',{entries,revision:2}),{status:409});
  await assert.rejects(act('guest','save',{entries,revision:2}),{status:409});
  assert.equal((await act('director','admin')).ballots.guest.submitted,true);
  assert.equal((await act('director','admin')).drafts.guest,undefined);
});

test('convidado finaliza sem crítica e a API rejeita comentários individuais', async()=>{
  const {act,entries}=fixture();
  entries.forEach(entry=>{entry.comment='';});
  entries[0].comment='Crítica individual indevida';
  await assert.rejects(act('guest','save',{entries,revision:0}),{status:422});
  entries[0].comment='';
  entries[4].comment='a'.repeat(1501);
  await assert.rejects(act('guest','submit',{entries,revision:0}),{status:422});
  entries[4].comment='   ';
  const ballot=await act('guest','submit',{entries,revision:0});
  assert.equal(ballot.submitted,true);
  assert.ok(ballot.entries.every(entry=>entry.comment===''));
});
