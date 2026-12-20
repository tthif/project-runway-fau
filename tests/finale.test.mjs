import test from 'node:test';
import assert from 'node:assert/strict';
import { acts, collectionKind, calculateFinale, finaleScores, finaleUnits, nextFinaleEvaluation, calculateFinalJudgment, finaleCategoryBattle, finalePresentation, finalePublishedScores } from '../finale.mjs';
import { readOfficialFinale } from '../site-worker/finale.mjs';

function fixture(jurySize = 2) {
  const round = 'the-four-acts-of-a-legend';
  const finalists = ['a', 'b', 'c'].map(uid => ({ uid, ate: uid.toUpperCase() }));
  const jury = Array.from({ length: jurySize }, (_, index) => ({ uid: `j${index}`, name: `Jurado ${index + 1}` }));
  const looks = finalists.flatMap(({ uid }) => acts.map(({ slot }) =>
    ({ id: `${uid}-${slot}`, slot, uid, rodada: round, url: 'data:image/png;base64,mock' })));
  const evaluations = finalists.flatMap(({ uid }, designer) => jury.flatMap(({ uid: jurado }) => {
    const base = Array(5).fill(10 - designer);
    const note = { alvo: uid, jurado, rodada: round, nota: base, total: 0, t: 1 };
    const individual = looks.filter(look => look.uid === uid).map(look => ({ ...note, look: look.id }));
    return [...individual, { ...note, kind: collectionKind, comentAdmin: 'Crítica geral' }];
  }));
  return { round, finalists, jury, looks, evaluations };
}

test('retoma a primeira avaliação pendente, passa pela coleção e avança ao próximo Designer', () => {
  const { finalists, looks } = fixture();
  const units = finaleUnits(finalists, looks);
  const saved = new Set([0, 1, 2, 3]);
  const complete = (_, index) => saved.has(index);
  assert.equal(nextFinaleEvaluation(units, complete), 4);
  saved.add(4);
  assert.equal(nextFinaleEvaluation(units, complete, 4), 5);
  for (let index = 5; index < units.length; index++) saved.add(index);
  assert.equal(nextFinaleEvaluation(units, complete, 14), -1);
  saved.delete(1);
  assert.equal(nextFinaleEvaluation(units, complete, 14), 1);
});

test('uma entrega indisponível não impede avaliar as outras nem conta como concluída', () => {
  const { finalists, looks } = fixture();
  const units = finaleUnits(finalists, looks.filter(look => look.id !== 'a-1'));
  assert.equal(nextFinaleEvaluation(units, () => false), 1);
  assert.equal(nextFinaleEvaluation(units, unit => unit.eligible), 0);
});

test('cinco médias de mesmo peso classificam exclusivamente pela final, até 250', () => {
  const data = fixture();
  data.evaluations.find(mark => mark.alvo === 'a' && mark.jurado === 'j1' && mark.kind).nota = [5, 6, 7, 8, 9];
  data.evaluations.push({ ...data.evaluations[0], rodada: 'week-01', nota: [0, 0, 0, 0, 0] });
  data.evaluations.push({ ...data.evaluations[0], jurado: 'guest', nota: [0, 0, 0, 0, 0] });
  data.finalists[2].accumulated = 900;
  data.finalists[2].wins = 8;
  const result = calculateFinale(data);
  assert.equal(result.complete, true);
  assert.equal(result.tied, false);
  assert.deepEqual(result.rows.map(({ uid, total }) => [uid, total]), [['a', 242.5], ['b', 225], ['c', 200]]);
  assert.deepEqual(result.rows[0].collection.criteria, [7.5, 8, 8.5, 9, 9.5]);
  assert.equal(result.rows[0].collection.marks[0].comment, 'Crítica geral');
  assert.equal(result.rows[0].acts[0].marks[0].comment, '');
  assert.equal(calculateFinale(fixture()).rows[0].total, 250);
});

test('rejeita valores fora da faixa, precisão indevida, lacunas e registros só com total', () => {
  for (const scores of [[1,2,3,4], [0,1,2,3,11], [1,2,-1,4,5], [0,1,2,3,Infinity],
    [0,1,2,3,NaN], [1,2,3,4,1.01], [true,2,3,4,5], [null,2,3,4,5], ['',2,3,4,5], [,2,3,4,5]]) {
    assert.equal(finaleScores(scores), null);
  }
  assert.deepEqual(finaleScores([0, ' 2.4 ', 3.3, 4.1, 10]), [0, 2.4, 3.3, 4.1, 10]);
  const data = fixture();
  data.evaluations.push({ ...data.evaluations[0], nota: undefined, total: 50, t: 2 });
  const result = calculateFinale(data);
  assert.equal(result.complete, false);
  assert.equal(result.rows[0].total, null);
  assert.equal(result.rows[0].completed, 9);
});

test('coleção pendente e ato duplicado impedem a classificação dos três finalistas', () => {
  const data = fixture();
  data.evaluations = data.evaluations.filter(mark => mark.alvo !== 'b' || mark.kind !== collectionKind);
  data.looks.push({ ...data.looks[0], id: 'duplicate' });
  const result = calculateFinale(data);
  assert.equal(result.complete, false);
  assert.equal(result.tied, false);
  assert.equal(result.rows[0].acts[0].eligible, false);
  assert.equal(result.rows[0].collection.eligible, false);
  assert.equal(result.rows[1].collection.done, 0);
  assert.equal(result.rows[2].total, 200);
});

test('marca empate inclusive no vice e arredonda o total uma vez', () => {
  const data = fixture(3);
  for (const mark of data.evaluations) {
    if (mark.alvo === 'c') mark.nota = Array(5).fill(9);
    if (mark.alvo === 'a' && mark.jurado === 'j0') mark.nota = [9.9, 10, 10, 10, 10];
  }
  const result = calculateFinale(data);
  assert.deepEqual(result.rows.map(row => row.total), [249.83, 225, 225]);
  assert.equal(result.tied, true);
  data.finalists.pop();
  assert.equal(calculateFinale(data).complete, false);

  const half = fixture(4);
  half.evaluations[0].nota = [9.9, 10, 10, 10, 10];
  assert.equal(calculateFinale(half).rows[0].total, 249.98);
});

function mockFirestore(data, { disabled = false, open = false, changed = false } = {}) {
  const state = { rodada: data.round, themeId: 'w_finale', notasEncerradas: !open, finalistUids: ['a', 'b', 'c'], resultsInputVersion: 6 };
  const profiles = new Map([
    ['director', { role: 'admin', disabled }], ['viewer', { role: 'estilista' }],
    ...data.finalists.map(({ uid, ate }) => [uid, { role: 'estilista', ate }]),
    ...data.jury.map(({ uid }) => [uid, { role: 'jurado' }]),
  ]);
  const value = input => Array.isArray(input) ? { arrayValue: { values: input.map(value) } }
    : typeof input === 'string' ? { stringValue: input }
    : typeof input === 'boolean' ? { booleanValue: input }
    : Number.isInteger(input) ? { integerValue: String(input) } : { doubleValue: input };
  const document = (path, fields) => ({ name: `fake/documents/${path}`,
    fields: Object.fromEntries(Object.entries(fields).filter(([, input]) => input != null).map(([key, input]) => [key, value(input)])) });
  let stateReads = 0;
  return async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer fake-token');
    const path = url.split('/documents').at(-1);
    if (path === ':runQuery') {
      const { structuredQuery } = JSON.parse(options.body);
      const collection = structuredQuery.from[0].collectionId;
      const rows = collection === 'looks' ? data.looks.map(row => [row.id, row])
        : collection === 'avaliacoes' ? data.evaluations.map((row, index) => [String(index), row])
        : collection === 'criticas_solicitadas' ? (data.critiqueReceipts || []).map((row, index) => [String(index), row])
        : [...profiles].filter(([, profile]) => profile.role === 'jurado');
      const fields = structuredQuery.select.fields.map(({ fieldPath }) => fieldPath);
      return Response.json(rows.map(([id, row]) => ({ document: document(`${collection}/${id}`,
        Object.fromEntries(fields.map(name => [name, row[name]]))) })));
    }
    if (path === '/config/estado') {
      stateReads++;
      return Response.json(document(path, { ...state, resultsInputVersion: changed && stateReads > 1 ? 7 : 6 }));
    }
    if (path.startsWith('/perfis/') && profiles.has(path.split('/').at(-1)))
      return Response.json(document(path, profiles.get(path.split('/').at(-1))));
    return new Response(null, { status: 404 });
  };
}

const guestFixture=(data, options={})=>{
  const guests=[{uid:'guest',name:'Convidado'}];
  const units=finaleUnits(data.finalists,data.looks);
  const entries=units.map(unit=>({...unit,scores:Array(5).fill(options.score??8),comment:''}));
  return {guests,ballots:{guest:{entries,submitted:true}},minimum:1};
};

test('roteiro respeita a ordem da revelação, preserva críticas e só divulga médias no pódio e no placar', () => {
  const data=fixture();
  ['Zara','Alice','Mia'].forEach((ate,index)=>{data.finalists[index].ate=ate;});
  // Empate no primeiro ato e liderança diferente no ranking exclusivo das coleções.
  for(const mark of data.evaluations){
    if(mark.look==='b-1')mark.nota=Array(5).fill(10);
    if(mark.kind===collectionKind&&mark.alvo==='b')mark.nota=Array(5).fill(10);
    if(mark.kind===collectionKind&&mark.alvo==='a')mark.nota=Array(5).fill(9.5);
  }
  const guest=guestFixture(data);
  const original='Linha original.\nUma Maison com identidade.';
  guest.ballots.guest.entries[4].comment=original;
  const report=calculateFinalJudgment({...data,...guest});
  const steps=finalePresentation(report);
  assert.deepEqual(steps.map(step=>step.id),[
    'opening','act-1-intro','act-1-ranking','act-2-intro','act-2-ranking','act-3-intro','act-3-ranking',
    'act-4-intro','act-4-ranking','collection','critiques','place-3','place-2','place-1','scoreboard','closing',
  ]);
  assert.equal(steps[2].messages[0].text,'*ACT I — REPRESENT HISTORY*\n\n1º lugar — Zara\n1º lugar — Alice\n3º lugar — Mia');
  assert.match(steps[9].messages[0].text,/1º lugar — Alice/);
  for(const step of steps.slice(0,11))for(const message of step.messages)assert.doesNotMatch(message.text||'',/\/ 50|\/ 250|Média geral oficial|THE WINNER/);
  assert.deepEqual(steps[10].messages.slice(1).map(message=>message.label),['Alice','Mia','Zara']);
  assert.ok(steps[10].messages.at(-1).text.includes(original));
  assert.match(steps[11].messages[0].text,/3RD PLACE[^]*Mia[^]*200,00/);
  assert.match(steps[13].messages[0].text,/THE WINNER[^]*Zara[^]*First, you make it work/);
  assert.match(steps[14].messages[0].text,/Official Jury[^]*Designers’ Jury[^]*Média geral oficial/);
  assert.throws(()=>finalePresentation({...report,tied:true}),/ainda não definiu/);
  assert.throws(()=>finalePresentation({...report,complete:false}),/ainda não definiu/);
  const emptyPreview=finalePresentation(null,{preview:true});
  assert.deepEqual(emptyPreview.map(step=>step.id),steps.map(step=>step.id));
  assert.match(emptyPreview.find(step=>step.id==='critiques').messages[0].text,/Aguardando a apuração/);
  const pendingPreview=finalePresentation({...report,complete:false},{preview:true});
  assert.match(pendingPreview.find(step=>step.id==='collection').messages[0].text,/1º lugar — Alice/);
  assert.doesNotMatch(pendingPreview.find(step=>step.id==='place-1').messages[0].text,/Zara|Média geral oficial/);
});

test('backend refaz a apuração com o token da Direção e devolve somente o pódio calculado', async () => {
  const data = fixture();
  const score = await readOfficialFinale({ project: 'fake-project', token: 'fake-token', uid: 'director',
    round: data.round, guestData:async()=>guestFixture(data), request: mockFirestore(data) });
  assert.equal(score.round,data.round);
  assert.equal(score.version,6);
  assert.deepEqual(score.rows[0],{uid:'a',rd:240,official:250,guests:200,acts:[48,48,48,48],collection:48});
  assert.deepEqual(score.rows.map(row=>row.rd),[240,220,200]);
});

test('backend bloqueia acesso indevido, estado obsoleto, notas abertas, parciais e empate', async () => {
  const data = fixture();
  const check = (status, options, uid = 'director') => assert.rejects(readOfficialFinale({
    project: 'fake-project', token: 'fake-token', uid, round: data.round, guestData:async()=>guestFixture(data), request: mockFirestore(data, options),
  }), { status });
  await check(403, {}, 'viewer');
  await check(403, { disabled: true });
  await check(409, { changed: true });
  await check(409, { open: true });
  const missing = data.evaluations.pop();
  await check(422, {});
  data.evaluations.push(missing);
  data.evaluations.filter(mark => mark.alvo === 'c').forEach(mark => { mark.nota = Array(5).fill(9); });
  await assert.rejects(readOfficialFinale({ project: 'fake-project', token: 'fake-token', uid: 'director',
    round: data.round, guestData:async()=>guestFixture(data), request: mockFirestore(data) }), /Empate/);
});

test('pondera 235 e 200 em 228 e nunca agrega os dois grupos como um único júri', () => {
  const data=fixture(4);
  data.evaluations.filter(mark=>mark.alvo==='a').forEach(mark=>{mark.nota=Array(5).fill(9.4);});
  const guest=guestFixture(data);
  const baseline=calculateFinalJudgment({...data,...guest});
  assert.equal(baseline.rows[0].total,228);
  assert.equal(baseline.rows[0].units[0].total,45.6);
  guest.guests.push({uid:'other',name:'Other'});
  guest.ballots.other=structuredClone(guest.ballots.guest);
  assert.equal(calculateFinalJudgment({...data,...guest}).rows[0].total,228);
  guest.ballots.other.entries[0].scores[0]=null;
  guest.ballots.guest.submitted=false;
  const draft=calculateFinalJudgment({...data,...guest});
  assert.equal(draft.rows[0].averageOfficial,235);
  assert.equal(draft.rows[0].averageGuests,null);
  assert.equal(draft.rows[0].total,null);
  assert.equal(draft.progress.guests[0].status,'started');
});

test('publicação aplica mínimo e mantém a ordem real de notas visualmente idênticas', async () => {
  const data=fixture(8);
  const guest=guestFixture(data);
  data.evaluations.forEach(mark=>{mark.nota=Array(5).fill(9);});
  data.evaluations.find(mark=>mark.alvo==='a').nota[0]=9.1;
  guest.ballots.guest.entries.find(entry=>entry.uid==='b').scores[0]=9;
  guest.ballots.guest.entries.find(entry=>entry.uid==='a').scores[0]=8.6;
  const result=calculateFinalJudgment({...data,...guest,minimum:2});
  assert.equal(result.complete,false);
  assert.equal(result.guestCount,1);
  assert.equal(result.rows[0].uid,'b');
  const near=fixture(16);
  near.evaluations.forEach(mark=>{mark.nota=Array(5).fill(mark.alvo==='c'?8:9);});
  near.evaluations.find(mark=>mark.alvo==='b').nota[0]=9.1;
  const close=guestFixture(near);
  // 0.1 ponto de um jurado entre 16 vale 0.005. Mais um centésimo de
  // contribuição dos convidados desloca as duas notas para o mesmo centésimo.
  close.guests.push({uid:'guest-2'});
  close.ballots['guest-2']=structuredClone(close.ballots.guest);
  close.ballots.guest.entries.find(entry=>entry.uid==='a').scores[0]=8.1;
  close.ballots.guest.entries.find(entry=>entry.uid==='b').scores[0]=8.1;
  const narrow=calculateFinalJudgment({...near,...close});
  assert.equal(narrow.rows[0].uid,'b');
  assert.equal(narrow.rows[0].total.toFixed(2),narrow.rows[1].total.toFixed(2));
  assert.equal(narrow.tied,false);
  await assert.rejects(readOfficialFinale({project:'fake-project',token:'fake-token',uid:'director',
    round:data.round,guestData:async()=>({...guest,ballots:{}}),request:mockFirestore(data)}),/0\/1 boletins/);
});

test('crítica oficial obrigatória pertence à coleção e não altera a pontuação',async()=>{
  const data=fixture();
  const guest=guestFixture(data);
  const official=data.evaluations.find(mark=>mark.kind===collectionKind);
  const guestEntries=guest.ballots.guest.entries;
  guestEntries[0].comment='Comentário de ato legado';
  guestEntries[4].comment='Opinião da coleção';
  data.evaluations[0].comentAdmin='Comentário oficial de ato legado';
  const before=calculateFinalJudgment({...data,...guest});
  assert.equal(before.complete,true);
  assert.equal(before.rows[0].units[0].critiques,null);
  assert.equal(before.rows[0].units[0].official.marks[0].comment,'');
  assert.deepEqual(before.rows[0].units[4].critiques.guests.map(mark=>mark.comment),['Opinião da coleção']);
  assert.deepEqual(before.rows[1].units[4].critiques.guests,[]);
  official.comentAdmin='  ';
  const pending=calculateFinalJudgment({...data,...guest});
  assert.equal(pending.officialComplete,false);
  assert.equal(pending.progress.official[0].filled,75);
  assert.equal(pending.progress.official[0].pendingCritiques,1);
  await assert.rejects(readOfficialFinale({project:'fake-project',token:'fake-token',uid:'director',
    round:data.round,guestData:async()=>guest,request:mockFirestore(data)}),/Faltam críticas obrigatórias/);
  official.comentAdmin='a'.repeat(1501);
  assert.equal(calculateFinalJudgment({...data,...guest}).officialComplete,false);
  official.comentAdmin='Crítica geral revisada';
  const revised=calculateFinalJudgment({...data,...guest});
  assert.equal(revised.officialComplete,true);
  assert.deepEqual(revised.rows.map(row=>row.total),before.rows.map(row=>row.total));
  assert.ok(revised.rows[0].units[4].critiques.official.some(mark=>mark.comment==='Crítica geral revisada'));
});

test('áudio confirmado pela Direção vale como crítica da coleção do jurado correspondente', async () => {
  const data = fixture();
  const guest = guestFixture(data);
  const baseline = calculateFinalJudgment({ ...data, ...guest });
  data.evaluations.find(mark=>mark.kind===collectionKind&&mark.alvo==='a'&&mark.jurado==='j0').comentAdmin='';
  const receipt = { round:data.round, juror:'j0', maison:'a', source:'whatsapp', received:true };
  const publish = () => readOfficialFinale({project:'fake-project',token:'fake-token',uid:'director',
    round:data.round,guestData:async()=>guest,request:mockFirestore(data)});
  for(const mismatch of [{received:false},{juror:'j1'},{maison:'b'},{round:'week-01'},{source:'site'}]){
    data.critiqueReceipts=[{...receipt,...mismatch}];
    await assert.rejects(publish(),/Faltam críticas obrigatórias/);
  }
  data.critiqueReceipts=[receipt];
  const report=calculateFinalJudgment({...data,...guest});
  assert.equal(report.progress.official[0].pendingCritiques,0);
  assert.equal(report.rows[0].units[4].critiques.official.find(mark=>mark.uid==='j0').audioReceived,true);
  assert.deepEqual((await publish()).rows.map(row=>row.rd),baseline.rows.map(row=>row.total));
});

test('disputa por categoria alterna a bancada, mantém os pesos e não altera o pódio', () => {
  const data=fixture(3);
  const guests=guestFixture(data);
  for(const entry of guests.ballots.guest.entries){
    if(entry.slot===1)entry.scores=Array(5).fill({a:0,b:10,c:8}[entry.uid]);
    if(entry.slot===5&&entry.uid==='a')entry.scores=[0,10,10,10,10];
  }
  const report=calculateFinalJudgment({...data,...guests});
  const publication=finalePublishedScores(report.rows);
  const overall=finaleCategoryBattle(report);
  const official=finaleCategoryBattle(report,'official');
  const designers=finaleCategoryBattle(report,'guests');
  const slots=['Act I — Represent History','Act II — Rewrite History','Act III — Challenge History','Act IV — Make History','The Collection'];
  assert.deepEqual(overall.categories.map(category=>category.title),slots);
  assert.equal(overall.categories[0].disagree,true);
  assert.deepEqual(official.categories[0].entries.map(row=>[row.uid,row.score,row.position]),[['a',50,1],['b',45,2],['c',40,3]]);
  assert.deepEqual(designers.categories[0].entries.map(row=>row.uid),['b','c','a']);
  assert.deepEqual(overall.categories[0].entries.map(row=>[row.uid,row.score,row.behindLeader]),[['b',46,0],['a',40,6],['c',40,6]]);
  assert.equal(overall.categories[0].entries[0].delta,1);
  assert.equal(overall.categories[0].entries[0].gapToNext,6);
  assert.equal(official.categories[0].entries[0].look,'a-1');
  assert.equal(overall.categories[4].criteria[0].label,'Identidade autoral');
  assert.equal(overall.categories[4].criteria[0].entries.find(row=>row.uid==='a').score,8);
  assert.equal(designers.categories[4].criteria[0].entries[0].uid,'b');
  assert.deepEqual(official.scoreboard.find(row=>row.uid==='a').leads.map(row=>row.title),slots);
  assert.deepEqual(overall.scoreboard.find(row=>row.uid==='b').leads.map(row=>row.title),[slots[0]]);
  assert.equal(designers.scoreboard[0].uid,overall.scoreboard[0].uid);
  assert.equal(designers.scoreboard[0].score,overall.scoreboard[0].score);
  assert.deepEqual(finalePublishedScores(report.rows),publication);
});

test('empates reais dividem a liderança e notas visualmente iguais preservam a posição exata', () => {
  const data=fixture(32);
  const guests=guestFixture(data);
  for(const entry of data.evaluations.filter(mark=>mark.look?.endsWith('-1'))){
    entry.nota=Array(5).fill({a:10,b:9,c:8}[entry.alvo]);
  }
  for(const entry of guests.ballots.guest.entries.filter(mark=>mark.slot===1)){
    entry.scores=Array(5).fill({a:4,b:8,c:8}[entry.uid]);
  }
  const tight=data.evaluations.filter(mark=>mark.look?.endsWith('-2')&&mark.alvo==='b');
  tight.forEach(mark=>{mark.nota=Array(5).fill(10);});
  tight[0].nota[0]=9.9;
  const battle=finaleCategoryBattle(calculateFinalJudgment({...data,...guests}));
  assert.deepEqual(battle.categories[0].entries.map(row=>[row.uid,row.position,row.tiedLead]),[['a',1,true],['b',1,true],['c',3,false]]);
  assert.deepEqual(battle.categories[0].criteria[0].entries.map(row=>row.position),[1,1,3]);
  for(const uid of ['a','b'])assert.equal(battle.scoreboard.find(row=>row.uid===uid).leads[0].tied,true);
  const [first,second]=battle.categories[1].entries;
  assert.equal(first.score.toFixed(2),second.score.toFixed(2));
  assert.equal(first.position,1);
  assert.equal(first.tiedLead,false);
  assert.equal(second.position,2);
  assert.equal(second.behindLeader,0.0025);
});

test('perspectivas pendentes omitem posição e liderança, e notas zero de avaliações válidas contam', () => {
  const data=fixture(2);
  const guests=guestFixture(data,{score:0});
  guests.ballots.guest.submitted=false;
  const pending=calculateFinalJudgment({...data,...guests});
  for(const perspective of ['overall','guests']){
    const battle=finaleCategoryBattle(pending,perspective);
    assert.equal(battle.hasRanking,false);
    assert.ok(battle.categories[0].entries.every(row=>row.score===null&&row.position===null));
    assert.ok(battle.scoreboard.every(row=>row.score===null&&row.leads.length===0));
    assert.deepEqual(battle.categories[0].guestLeaders,[]);
  }
  assert.equal(finaleCategoryBattle(pending,'official').categories[0].entries[0].score,50);
  guests.ballots.guest.submitted=true;
  guests.ballots.guest.entries[0].scores[0]=null;
  assert.equal(finaleCategoryBattle(calculateFinalJudgment({...data,...guests}),'guests').hasRanking,false);
  guests.ballots.guest.entries[0].scores[0]=0;
  const zero=finaleCategoryBattle(calculateFinalJudgment({...data,...guests}),'guests');
  assert.equal(zero.hasRanking,true);
  assert.ok(zero.categories[0].entries.every(row=>row.position===1&&row.score===0&&row.tiedLead));
});
