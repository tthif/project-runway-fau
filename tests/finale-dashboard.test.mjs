import test from 'node:test';
import assert from 'node:assert/strict';
import { acts, finaleUnits, calculateFinalJudgment, finaleControlSummary, collectionKind } from '../finale.mjs';

function fixture({guestsVoted = true, officialVoted = true, tie = false, noteClosed = false, minimum = 1} = {}) {
  const round = 'grand-finale', finalists = ['a','b','c'].map(uid => ({uid, ate:uid.toUpperCase()}));
  const looks = finalists.flatMap(({uid}) => acts.map(({slot}) => ({uid, id:uid+'-'+slot, slot, rodada:round, url:'mock'})));
  const jury = [{uid:'j',name:'Official'}], guests = [{uid:'g',name:'Guest'},{uid:'pending',name:'Pending Guest'}];
  const evaluations = officialVoted ? finalists.flatMap(({uid}, index) => {
    const notes = {alvo:uid, jurado:'j', rodada:round, nota:Array(5).fill(tie?8:8-index), t:1};
    return [...looks.filter(look=>look.uid===uid).map(look=>({...notes,look:look.id})), {...notes,kind:collectionKind,comentAdmin:'Final critique'}];
  }) : [];
  const entries = finaleUnits(finalists,looks).map(unit => ({...unit,scores:Array(5).fill(tie?8:unit.uid==='a'?6.2:unit.uid==='b'?10:5),comment:''}));
  const ballots = guestsVoted ? {g:{entries,submitted:true}} : {};
  const state = {notasEncerradas:noteClosed, rankingLiberado:false};
  const report=calculateFinalJudgment({round,finalists,jury,looks,evaluations,guests,ballots,minimum});
  return {report,looks,state};
}

test('placar de controle usa a mesma nota, ordem e empate da apuração oficial',()=>{
  const {report,looks,state}=fixture({noteClosed:true});
  const summary=finaleControlSummary(report,looks,state);
  assert.equal(summary.status,'ready');
  assert.deepEqual(summary.podium.map(row=>[row.uid,row.score]),report.rows.map(row=>[row.uid,row.total]));
  assert.equal(summary.delivered,12);
  assert.equal(summary.officialCount,1);
  assert.equal(summary.guestCount,1);
  assert.equal(summary.ready,true);
  assert.equal(summary.blockers.length,0);
  assert.equal(summary.standings.official[0].uid,'a');
  assert.equal(summary.standings.guests[0].uid,'b');
  assert.equal(summary.podium.at(0).position,1);
});

test('sem boletim válido de uma bancada não inventa ranking ponderado e mostra a outra bancada',()=>{
  const {report,looks,state}=fixture({guestsVoted:false});
  const overall=finaleControlSummary(report,looks,state);
  assert.ok(overall.podium.every(row=>row.position===null&&row.score===null));
  assert.equal(overall.officialCount,1);
  assert.equal(overall.ready,false);
  assert.equal(overall.missingGuests,1);
  assert.ok(overall.blockers.some(blocker=>blocker.view==='jury'));
  const official=finaleControlSummary(report,looks,state,'official');
  assert.equal(official.selected[0].uid,'a');
  assert.equal(official.trajectory[0].rows[0].score,40);
  assert.equal(official.trajectory.at(-1).rows[0].score,200);
  assert.ok(official.podium.every(row=>row.score===null));
});

test('empates preservam a liderança compartilhada e impedem prontidão',()=>{
  const {report,looks,state}=fixture({tie:true,noteClosed:true});
  const summary=finaleControlSummary(report,looks,state);
  assert.equal(summary.ready,false);
  assert.equal(summary.leaders.length,3);
  assert.ok(summary.leaders.every(row=>row.tiedLead&&row.position===1));
  assert.ok(summary.blockers.some(blocker=>blocker.text.includes('Empate')));
});

test('notas abertas, avaliações pendentes e mínimo não atingido são sinalizados sem projeção fictícia',()=>{
  const {report,looks,state}=fixture({officialVoted:false,minimum:2});
  const summary=finaleControlSummary(report,looks,state);
  assert.equal(summary.pendingCritiques,3);
  assert.equal(summary.missingGuests,1);
  assert.equal(summary.ready,false);
  assert.equal(summary.status,'pending');
  assert.ok(summary.blockers.some(blocker=>blocker.view==='critiques'));
  assert.ok(summary.blockers.some(blocker=>blocker.text.includes('Notas ainda abertas')));
});

test('renderiza todas as cinco telas com dados incompletos, sem vazamento de notas inválidas ou texto não escapado', async()=>{
  const {readFile}=await import('node:fs/promises');
  const finale=await import('../finale.mjs');
  const src=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const gallery=src.slice(src.indexOf('    const fauFinaleGallery='),src.indexOf('    const fauFinaleValueValid='));
  const functions=src.slice(src.indexOf('        const fauFinaleFormat='),src.indexOf('        const fauFinalePreview='));
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const render=new Function('esc',gallery+'\n'+functions+'\nreturn fauFinaleAdminMarkup')(esc);
  for(const options of [{guestsVoted:false},{officialVoted:false},{noteClosed:true},{tie:true,noteClosed:true}]){
    const data=fixture(options);
    const finalists=['a','b','c'].map(uid=>({uid,ate:uid==='a'?'<Designer>':uid.toUpperCase()}));
    const input={...data,finale,finalists,settings:{open:!data.state.notasEncerradas},guestReviews:[]};
    for(const view of ['overview','acts','collections','jury','critiques']){
      const html=render(input,'official',view);
      assert.match(html,/Grand Finale Control Room/);
      assert.match(html,/data-finale-view="overview"/);
      assert.match(html,new RegExp('data-finale-view="'+view+'" aria-pressed="true"'));
      assert.doesNotMatch(html,/NaN|undefined/);
      assert.doesNotMatch(html,/<Designer>/);
    }
  }
});
