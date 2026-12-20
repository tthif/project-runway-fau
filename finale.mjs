export const acts = [
  { slot: 1, number: 'I', title: 'Represent History', chapter: 'The Origin', format: 'Passarela' },
  { slot: 2, number: 'II', title: 'Rewrite History', chapter: 'The Renaissance', format: 'Passarela' },
  { slot: 3, number: 'III', title: 'Challenge History', chapter: 'The Revolution', format: 'Passarela' },
  { slot: 4, number: 'IV', title: 'Make History', chapter: 'The Legacy', format: 'Editorial' },
];

export const collectionCriteria = [
  ['Identidade autoral', 'Avalia se a coleção possui personalidade própria e se é possível reconhecer o estilo do Designer nos quatro looks.'],
  ['Coesão visual', 'Avalia se os quatro looks conversam entre si e parecem pertencer à mesma coleção, sem precisar repetir cores, materiais ou silhuetas.'],
  ['Evolução conceitual e narrativa', 'Avalia se a ideia da coleção evolui ao longo dos quatro atos e se existe uma história clara do primeiro ao último look.'],
  ['Consistência e repertório criativo', 'Avalia se o Designer mantém a criatividade e a força da coleção nos quatro looks, sem depender de uma única criação para se destacar.'],
  ['Impacto e memorabilidade', 'Avalia o quanto a coleção como um todo surpreende, impressiona e permanece na memória de quem a vê.'],
];

export const collectionKind = 'final_collection';
export const finalCritiqueLimit = 1500;
export function finaleCritique(value, required = false) {
  if (typeof value !== 'string' || value.length > finalCritiqueLimit) return null;
  const text = value.trim();
  return required && !text ? null : text;
}
export const finaleAudioReceived = (receipts, round, juror, designer) =>
  receipts.some(receipt => receipt.round === String(round) && receipt.juror === juror &&
    receipt.maison === designer && receipt.source === 'whatsapp' && receipt.received === true);
export const collectionKey = (round, uid) => `${collectionKind}_${round}_${uid}`;
export const actLabel = ({ number, title, chapter }) => `Act ${number} — ${title} (${chapter})`;

export function finaleScores(values) {
  if (!Array.isArray(values) || values.length !== 5) return null;
  const scores = Array.from(values, value =>
    typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN);
  return scores.every(value => Number.isFinite(value) && value >= 0 && value <= 10 && Number(value.toFixed(1)) === value)
    ? scores : null;
}

export function finaleEvaluationTotal(scores) {
  return scores.reduce((sum, value) => sum + Math.round(value * 10), 0) / 10;
}

export function finaleLooks(looks, uid) {
  const own = looks.filter(look => look.uid === uid);
  if (own.some(look => !acts.some(act => act.slot === Number(look.slot)))) return acts.map(() => null);
  return acts.map(({ slot }) => {
    const entries = own.filter(look => Number(look.slot) === slot);
    return entries.length === 1 && entries[0].url ? entries[0] : null;
  });
}

const evaluationKey = (designer, judge, look) => JSON.stringify([designer, judge, look]);

export function calculateFinale({ round, finalists, jury, looks, evaluations, critiqueReceipts = [] }) {
  const currentLooks = looks.filter(look => String(look.rodada) === String(round));
  const latest = new Map();
  for (const entry of evaluations) {
    if (String(entry.rodada) !== String(round) || (entry.kind !== collectionKind && !entry.look)) continue;
    const key = evaluationKey(entry.alvo, entry.jurado, entry.kind === collectionKind ? null : entry.look);
    if (!latest.has(key) || Number(entry.t || 0) > Number(latest.get(key).t || 0)) latest.set(key, entry);
  }

  const rows = finalists.map(({ uid, ate }) => {
    const actLooks = finaleLooks(currentLooks, uid);
    const units = [...actLooks, { id: collectionKind }].map((look, index) => {
      const isCollection = index === acts.length;
      const eligible = isCollection ? actLooks.every(Boolean) : !!look;
      const marks = jury.map(({ uid: judge, name }) => {
        const entry = eligible && latest.get(evaluationKey(uid, judge, isCollection ? null : look.id));
        const scores = entry ? finaleScores(entry.nota ?? entry.notas) : null;
        return { uid: judge, name, scores, total: scores ? finaleEvaluationTotal(scores) : null,
          comment: scores && isCollection ? finaleCritique(entry.comentAdmin, true) ?? '' : '',
          audioReceived: isCollection && finaleAudioReceived(critiqueReceipts, round, judge, uid) };
      });
      const valid = marks.filter(mark => mark.scores);
      const mean = pick => valid.length ? valid.reduce((sum, mark) => sum + pick(mark), 0) / valid.length : null;
      return { slot: isCollection ? null : acts[index].slot, eligible, marks, done: valid.length,
        expected: jury.length, average: mean(mark => mark.total),
        criteria: collectionCriteria.map((_, i) => mean(mark => mark.scores[i])) };
    });
    const completed = units.reduce((sum, unit) => sum + unit.done, 0);
    const expected = units.length * jury.length;
    let total = null;
    if (expected > 0 && completed === expected) {
      // Todas as unidades têm a mesma bancada. Somar em décimos evita arredondar as médias intermediárias.
      const tenths = units.flatMap(unit => unit.marks).reduce((sum, mark) => sum + Math.round(mark.total * 10), 0);
      total = Math.round(tenths * 10 / jury.length) / 100;
    }
    return { uid, ate, acts: units.slice(0, acts.length), collection: units.at(-1), completed, expected, total };
  });
  const complete = new Set(finalists.map(row => row.uid)).size === 3 && finalists.length === 3 && rows.every(row => row.total !== null);
  if (complete) rows.sort((a, b) => b.total - a.total);
  const tied = complete && rows.some((row, index) => index > 0 && row.total === rows[index - 1].total);
  return { rows, complete, tied };
}

export const lookCriteria = [
  ['Criatividade e Originalidade', 'Originalidade da ideia e das soluções de design.'],
  ['Conceito e Narrativa', 'Clareza, profundidade e desenvolvimento da narrativa.'],
  ['Qualidade Visual', 'Qualidade da imagem e apresentação visual do look.'],
  ['Styling e Composição', 'Harmonia entre silhueta, materiais, acessórios e composição.'],
  ['Interpretação do Desafio', 'Como a criação interpreta a proposta específica do ato.'],
];

export const finaleWeights = { official: 80, guests: 20 };

const weightedTenthsOrder = (officialTenths, guestTenths, officialCount, guestCount) =>
  officialCount && guestCount
    ? finaleWeights.official * officialTenths * guestCount + finaleWeights.guests * guestTenths * officialCount
    : null;
export const finaleEligibleGuest = (profile, finalistIds) => profile?.role === 'estilista' &&
  profile.out === true && !profile.disabled && !finalistIds.includes(profile.id);
export const finaleJudgingStarted = (state, round, time = Date.now()) =>
  state.themeId === 'w_finale' && !!state.rodada && String(state.rodada) === String(round) &&
  (!state.workflowStageRound || String(state.workflowStageRound) === String(round)) &&
  state.liberado === true && !(Number(state.prazo) > time) &&
  ['judging', 'voting', 'results', 'next'].includes(state.workflowStage || 'judging');
export const finaleGuestSettings = (state, round) => ({
  open: finaleJudgingStarted(state, round) && !state.notasEncerradas && !state.rankingLiberado,
  minimum: state.finaleGuestRound === String(round) ? Math.max(1, Number(state.finaleGuestMinimum) || 1) : 1,
});

export function finaleUnits(finalists, looks) {
  return finalists.flatMap(({ uid }) => {
    const entries = finaleLooks(looks, uid);
    return [...entries.map((look, i) => ({ uid, slot: i+1, look: look?.id ?? null, eligible: !!look })),
      { uid, slot: 5, look: null, eligible: entries.every(Boolean) }];
  });
}

export function nextFinaleEvaluation(units, isComplete, after = -1) {
  const pending = (unit, index) => unit.eligible && !isComplete(unit, index);
  const next = units.findIndex((unit, index) => index > after && pending(unit, index));
  if (next !== -1) return next;
  const earlier = units.findIndex(pending);
  if (earlier !== -1) return earlier;
  return units.findIndex((unit, index) => !isComplete(unit, index));
}

export function finaleGuestBallot(entries, units, { stored = false } = {}) {
  if (!Array.isArray(entries) || entries.length !== units.length) return null;
  const clean = [];
  for (let i = 0; i < units.length; i++) {
    const unit = units[i], entry = entries[i];
    if (!entry || entry.uid !== unit.uid || entry.slot !== unit.slot || entry.look !== unit.look ||
        !Array.isArray(entry.scores) || entry.scores.length !== 5) return null;
    const collection = unit.slot === acts.length + 1;
    const comment = !collection && stored ? '' : finaleCritique(entry.comment ?? '');
    if (comment === null || (!collection && comment)) return null;
    const scores = Array.from(entry.scores, value => value === null ? null : finaleScores(Array(5).fill(value))?.[0]);
    if (scores.includes(undefined) || (!unit.eligible && (scores.some(value => value !== null) || comment))) return null;
    clean.push({ uid: unit.uid, slot: unit.slot, look: unit.look, scores, comment });
  }
  return clean;
}

export function calculateFinalJudgment({ round, finalists, jury, looks, evaluations, guests, ballots, minimum, critiqueReceipts }) {
  const official = jury.filter(judge => !finalists.some(finalist => finalist.uid === judge.uid));
  const currentLooks = looks.filter(look => String(look.rodada) === String(round));
  const units = finaleUnits(finalists, currentLooks);
  const marks = calculateFinale({ round, finalists, jury: official, looks, evaluations, critiqueReceipts });
  const officialByUid = new Map(marks.rows.map(row => [row.uid, [...row.acts, row.collection]]));
  const officialMarks = official.map((judge, index) => ({
    ...judge, entries: units.map(({ uid, slot }) => officialByUid.get(uid)[slot-1].marks[index]),
  }));
  const guestMarks = guests.map(guest => {
    const stored = Object.hasOwn(ballots,guest.uid)?ballots[guest.uid]:null;
    // A entrega oficial deve corresponder aos looks atuais.
    const entries = finaleGuestBallot(stored?.entries, units, { stored:true }) || [];
    return { ...guest, submitted: stored?.submitted === true, filled:stored?.filled??entries.flatMap(entry=>entry.scores).filter(value=>value!==null).length, entries: entries.map(entry => ({
      uid: guest.uid, name: guest.name, scores: finaleScores(entry.scores), comment: entry.comment,
    })), started: !!stored };
  });
  const complete = member => units.length === 15 && member.entries.length === 15 && member.entries.every(mark => mark.scores);
  const panel = (members, guest) => members.map(member => {
    const pendingCritiques = guest ? 0 : units.filter(({slot}, index) =>
      slot === acts.length + 1 && member.entries[index]?.scores && !member.entries[index].comment && !member.entries[index].audioReceived).length;
    return { ...member, pendingCritiques, filled:member.filled??member.entries.filter(entry=>entry.scores).length*5,
      status:complete(member) && !pendingCritiques && (!guest || member.submitted) ? 'complete'
        : member.started || member.entries.some(entry => entry.scores) ? 'started' : 'pending' };
  });
  const progress = { official: panel(officialMarks, false), guests: panel(guestMarks, true) };
  const officialValid = progress.official.filter(member => member.status === 'complete');
  const guestValid = progress.guests.filter(member => member.status === 'complete');
  const o = officialValid.length, g = guestValid.length;
  const mean = (sum, count) => count ? sum / count / 10 : null;
  const contribution=(average,group)=>average===null?null:average*finaleWeights[group]/100;
  const weight=(a,b)=>a===null||b===null?null:contribution(a,'official')+contribution(b,'guests');
  const rows = finalists.map(finalist => {
    const own = units.flatMap((unit,index) => unit.uid === finalist.uid ? [index] : []);
    const unitsReport = own.map(index => {
      const group = members => {
        const marks = members.map(member => member.entries[index]);
        const criteria = Array.from({length:5}, (_, i) => marks.reduce((sum, mark) => sum + Math.round(mark.scores[i] * 10), 0));
        return { marks, tenths: criteria.reduce((sum, points) => sum+points, 0), criterionTenths:criteria, criteria: criteria.map(value => mean(value, marks.length)) };
      };
      const official = group(officialValid), guests = group(guestValid);
      const averageOfficial = mean(official.tenths, o), averageGuests = mean(guests.tenths, g);
      const critiques = units[index].slot === acts.length + 1 ? {
        official:officialMarks.map(member=>member.entries[index]).filter(mark=>mark.comment||mark.audioReceived),
        guests:guests.marks.filter(mark=>mark.comment),
      } : null;
      return { ...units[index], official, guests, critiques, averageOfficial, averageGuests, total: weight(averageOfficial, averageGuests),
        weightedCriteria:official.criteria.map((average,i)=>weight(average,guests.criteria[i])),
        contributions:{official:contribution(averageOfficial,'official'),guests:contribution(averageGuests,'guests')} };
    });
    const officialTenths = unitsReport.reduce((sum, unit) => sum + unit.official.tenths, 0);
    const guestTenths = unitsReport.reduce((sum, unit) => sum + unit.guests.tenths, 0);
    const averageOfficial = mean(officialTenths, o), averageGuests = mean(guestTenths, g);
    // O denominador comum preserva empates reais mesmo quando duas notas parecem iguais na tela.
    const order = weightedTenthsOrder(officialTenths, guestTenths, o, g);
    return { ...finalist, units: unitsReport, averageOfficial, averageGuests, order,
      total: order === null ? null : order / (1000 * o * g) };
  }).sort((a,b) => (b.order ?? 0) - (a.order ?? 0));
  const hasWeighted = !!(o && g);
  return { rows, progress, officialComplete: o > 0 && o === official.length, guestCount: g, minimum,
    complete: rows.length === 3 && hasWeighted && o === official.length && g >= minimum,
    tied: hasWeighted && rows.some((row,i) => i > 0 && row.order === rows[i-1].order) };
}

export const finalePublishedScores = rows => rows.map(row => ({
  uid: row.uid, rd: row.total, official: row.averageOfficial, guests: row.averageGuests,
  acts: row.units.slice(0,4).map(unit => unit.total), collection: row.units[4].total,
}));


export const finalePerspectives = {
  overall: 'Overall',
  official: 'Official Jury',
  guests: 'Designers’ Jury',
};

function rankFinale(entries, denominator) {
  const ordered = [...entries].sort((a, b) => (b.order ?? -1) - (a.order ?? -1));
  const first = ordered.find(entry => entry.order !== null);
  const sharedLead = !!first && ordered.filter(entry => entry.order === first.order).length > 1;
  return ordered.map((entry, index) => ({
    ...entry,
    position: entry.order === null ? null : ordered.findIndex(item => item.order === entry.order) + 1,
    tiedLead: sharedLead && entry.order === first.order,
    behindLeader: entry.order === null ? null : (first.order - entry.order) / denominator,
    gapToNext: entry.order === null || ordered[index + 1]?.order == null
      ? null : (entry.order - ordered[index + 1].order) / denominator,
  }));
}

export function finaleCategoryBattle(report, perspective = 'overall') {
  if (!Object.hasOwn(finalePerspectives, perspective)) perspective = 'overall';
  // Cada membro válido avalia os três finalistas por inteiro. O denominador de cada
  // bancada é, portanto, comum aos três concorrentes, inclusive dentro de um critério.
  const reference = report.rows[0]?.units[0];
  const officialCount = reference?.official.marks.length ?? 0;
  const guestCount = reference?.guests.marks.length ?? 0;
  const denominators = {
    overall: 1000 * officialCount * guestCount,
    official: 10 * officialCount,
    guests: 10 * guestCount,
  };
  const overall = rankFinale(report.rows.map(({uid, ate, order, total}) =>
    ({uid, ate, order, score:total})), denominators.overall);
  const rankUnit = (unitIndex, key, criterion = null) => {
    const divisor = denominators[key];
    return rankFinale(report.rows.map(({uid, ate, units}) => {
      const unit = units[unitIndex];
      const official = criterion === null ? unit.official.tenths : unit.official.criterionTenths[criterion];
      const guests = criterion === null ? unit.guests.tenths : unit.guests.criterionTenths[criterion];
      const order = !divisor ? null : key === 'overall'
        ? weightedTenthsOrder(official, guests, officialCount, guestCount)
        : key === 'official' ? official : guests;
      return {uid, ate, order, score:order === null ? null : order / divisor};
    }), divisor);
  };
  const leading = rows => rows.filter(row => row.position === 1);
  const categories = [...acts.map(act => `Act ${act.number} — ${act.title}`), 'The Collection'].map((title, index) => {
    const ranks = Object.fromEntries(Object.keys(finalePerspectives).map(key => [key, rankUnit(index, key)]));
    const officialLeaders = leading(ranks.official);
    const guestLeaders = leading(ranks.guests);
    const disagree = !!(officialLeaders.length && guestLeaders.length) &&
      (officialLeaders.length !== guestLeaders.length || officialLeaders.some(row => !guestLeaders.some(guest => guest.uid === row.uid)));
    const comparison = perspective === 'overall' ? 'official' : 'overall';
    const entries = ranks[perspective].map(row => {
      const {look, averageOfficial, averageGuests, total} = report.rows.find(finalist => finalist.uid === row.uid).units[index];
      const referencePosition = ranks[comparison].find(entry => entry.uid === row.uid).position;
      return {...row, look, averageOfficial, averageGuests, total,
        delta:row.position === null || referencePosition === null ? null : referencePosition - row.position};
    });
    const criteria = (index === acts.length ? collectionCriteria : lookCriteria).map(([label], criterion) => ({
      label, entries:rankUnit(index, perspective, criterion),
    }));
    return {title, index, entries, criteria, officialLeaders, guestLeaders, disagree, comparison};
  });
  const scoreboard = overall.map(row => ({
    ...row,
    leads:categories.flatMap(category => {
      const entry = category.entries.find(entry => entry.uid === row.uid);
      return entry.position === 1 ? [{title:category.title, tied:entry.tiedLead}] : [];
    }),
  }));
  return {perspective, categories, scoreboard, hasRanking:!!denominators[perspective]};
}


// Private direction dashboard: derives every figure from the same valid ballots as the verdict.
export function finaleControlSummary(report, looks, state, perspective = 'overall') {
  if (!Object.hasOwn(finalePerspectives, perspective)) perspective = 'overall';
  const reference = report.rows[0]?.units[0];
  const officialCount = reference?.official.marks.length ?? 0;
  const guestCount = reference?.guests.marks.length ?? 0;
  const denominators = {overall: 1000 * officialCount * guestCount, official: 10 * officialCount, guests: 10 * guestCount};
  const rankThrough = (key, through = 5) => {
    const denominator = denominators[key];
    return rankFinale(report.rows.map(row => {
      const units = row.units.slice(0, through);
      const official = units.reduce((sum, unit) => sum + unit.official.tenths, 0);
      const guests = units.reduce((sum, unit) => sum + unit.guests.tenths, 0);
      const order = !denominator ? null : key === 'overall'
        ? weightedTenthsOrder(official, guests, officialCount, guestCount)
        : key === 'official' ? official : guests;
      return {uid:row.uid, ate:row.ate, order, score:order === null ? null : order / denominator};
    }), denominator);
  };
  const standings = Object.fromEntries(Object.keys(finalePerspectives).map(key => [key, rankThrough(key)]));
  const battle = finaleCategoryBattle(report, perspective);
  const overallBattle = perspective === 'overall' ? battle : finaleCategoryBattle(report);
  const trajectory = Array.from({length:5}, (_, index) => ({
    title: index === 4 ? 'The Collection' : 'Act ' + acts[index].number,
    rows: rankThrough(perspective, index + 1),
    max: 50 * (index + 1),
  }));
  const delivered = report.rows.reduce((sum, row) => sum + finaleLooks(looks, row.uid).filter(Boolean).length, 0);
  const expectedLooks = report.rows.length * acts.length;
  const pendingOfficial = report.progress.official.filter(member => member.status !== 'complete');
  const pendingCritiques = report.progress.official.reduce((sum, member) => sum + report.rows.reduce((count, _, index) => {
    const mark = member.entries[index * 5 + 4];
    return count + (mark?.comment || mark?.audioReceived ? 0 : 1);
  }, 0), 0);
  const missingGuests = Math.max(0, report.minimum - guestCount);
  const blockers = [
    ...(delivered !== expectedLooks ? [{text: (expectedLooks - delivered) + ' looks indisponíveis ou duplicados', view:'collections'}] : []),
    ...(!report.officialComplete ? [{text: report.progress.official.length ? pendingOfficial.length + ' membros do Official Jury a concluir' : 'Official Jury ainda sem avaliadores', view:'jury'}] : []),
    ...(pendingCritiques ? [{text: pendingCritiques + ' críticas oficiais pendentes', view:'critiques'}] : []),
    ...(missingGuests ? [{text: 'Faltam ' + missingGuests + ' boletins válidos dos Designers', view:'jury'}] : []),
    ...(report.tied ? [{text:'Empate na classificação ponderada; exige resolução oficial', view:'overview'}] : []),
    ...(!state.notasEncerradas ? [{text:'Notas ainda abertas', view:'jury'}] : []),
  ];
  const ready = report.complete && !report.tied && !!state.notasEncerradas;
  const selected = standings[perspective];
  const podium = standings.overall;
  const leaders = entries => entries.filter(entry => entry.position === 1);
  const leadOfficial = leaders(standings.official);
  const leadOverall = leaders(podium);
  const changed = leadOfficial.length > 0 && leadOverall.length > 0 &&
    (leadOfficial.length !== leadOverall.length || leadOfficial.some(entry => !leadOverall.some(other => other.uid === entry.uid)));
  return {
    perspective, standings, battle, overallBattle, trajectory, selected, podium, leaders:leaders(podium),
    officialCount, guestCount, delivered, expectedLooks, pendingOfficial, pendingCritiques, missingGuests,
    ready, blockers, changed, disputes:overallBattle.categories.filter(category => category.disagree).length,
    status:state.rankingLiberado ? 'published' : ready ? 'ready' : report.complete && !report.tied ? 'complete' : 'pending',
  };
}

export function finalePresentation(report, { preview = false } = {}) {
  const complete = report?.complete && !report.tied;
  if (!preview && !complete) throw new Error('A apuração da final ainda não definiu o pódio.');
  const rows = report?.rows ?? [];
  const signature = '“First, you make it work. Then, you make history.”';
  const name = row => String(row.ate).replace(/[\r\n*~_`]/g, ' ').trim();
  const score = value => value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const step = (id, title, text, group) => ({ id, title, group, messages: [{ id, text }] });
  const categories = rows.length ? finaleCategoryBattle(report).categories : [];
  const pending = '[Aguardando a apuração]';
  const ranking = (title, category) => {
    const entries = category?.entries ?? [];
    return [`*${title}*`, '', ...(entries.length===3&&entries.every(row=>row.position!==null)
      ? entries.map(row => `${row.position}º lugar — ${name(row)}`) : [pending])].join('\n');
  };
  const intros = [
    'A passarela volta ao ponto de partida. Cada Maison apresenta a referência que deu origem à sua coleção.',
    'A referência ganha outra forma. Veja como cada Maison reescreveu a própria história.',
    'As Maisons colocam suas referências à prova. É hora de desafiar as regras que trouxeram cada coleção até aqui.',
    'A passarela dá lugar ao editorial. Cada Maison apresenta a imagem com que quer ser lembrada.',
  ];
  const actsScript = acts.flatMap((act, index) => {
    const title = `ACT ${act.number} — ${act.title.toUpperCase()}`;
    return [
      step(`act-${act.slot}-intro`, `${title} · Apresentação`, `*${title}*\n\n${intros[index]}`),
      step(`act-${act.slot}-ranking`, `${title} · Resultado`, ranking(title, categories[index])),
    ];
  });
  const critiques = [...rows].sort((a, b) => name(a).localeCompare(name(b), 'pt-BR', { sensitivity: 'base' }))
    .map(row => {
      const { official, guests } = row.units.at(-1).critiques;
      const comments = [...official, ...guests].flatMap(mark => [
        ...(mark.comment ? [mark.comment] : []), ...(mark.audioReceived ? ['Crítica em áudio.'] : []),
      ].map(comment => `*${String(mark.name || 'Avaliador').replace(/[\r\n*~_`]/g, ' ').trim()}*\n${comment}`));
      return { id: `critique-${row.uid}`, label: name(row),
        text: `*${name(row)}*\n\n${comments.join('\n\n') || 'Sem críticas registradas.'}` };
    });
  const title = ['THE WINNER', 'RUNNER-UP', '3RD PLACE'];
  const overallLabel = preview ? 'Média geral provisória' : 'Média geral oficial';
  const podium = title.map((label, index) => {
    const row = complete ? rows[index] : null;
    const paragraphs = [`*${label}*`, row ? `*${name(row)}*` : pending];
    if(row)paragraphs.push(`${overallLabel} · *${score(row.total)} / 250*`);
    if (index === 0) paragraphs.push('Quatro atos, uma Maison e um lugar na história do PROJECT RUNWAY: FAU. A coroa de FOUR ACTS OF A LEGEND é sua.', signature);
    return step(`place-${index + 1}`, title[index], paragraphs.join('\n\n'), 'THE FINAL RESULTS');
  }).reverse();
  const scoreboard = !complete ? pending : rows.map((row, index) => [
    `*${index + 1}º lugar — ${name(row)}*`,
    `Official Jury · ${score(row.averageOfficial)} / 250`,
    `Designers’ Jury · ${score(row.averageGuests)} / 250`,
    `${overallLabel} · *${score(row.total)} / 250*`,
  ].join('\n')).join('\n\n');
  return [
    step('opening', 'THE FINAL VERDICT', '*THE FINAL VERDICT*\n*FOUR ACTS OF A LEGEND*\n\nTrês Maisons chegaram à última passarela. Vamos revisitar os quatro atos e as coleções antes de revelar quem leva a coroa.'),
    ...actsScript,
    step('collection', 'THE COLLECTION VERDICT', ranking('THE COLLECTION VERDICT', categories.at(-1))),
    { id: 'critiques', title: 'THE FINAL CRITIQUES', messages: [{ id: 'critiques', label: 'Todas as críticas',
      ...(!critiques.length ? {text:`*THE FINAL CRITIQUES*\n\n${pending}`} : {}) }, ...critiques] },
    ...podium,
    step('scoreboard', 'THE FINAL SCOREBOARD', `*THE FINAL SCOREBOARD*\n\n${scoreboard}`),
    step('closing', 'Encerramento da temporada', `*SEASON FINALE*\n\nA Direção agradece a cada Maison, à bancada e a quem acompanhou a temporada. A passarela se encerra aqui. O trabalho de vocês fica na história do PROJECT RUNWAY: FAU.\n\n${signature}`),
  ];
}

let workroomDraftDatabase;
export function finaleWorkroomDraft(round, uid) {
  workroomDraftDatabase ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('fau-finale-workroom', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  const key = (slot, field) => [uid, String(round), slot, field];
  const fields = ['title', 'concept', 'file'];
  const transact = async (mode, run) => {
    const database = await workroomDraftDatabase;
    return new Promise((resolve, reject) => {
      const transaction = database.transaction('drafts', mode);
      const result = run(transaction.objectStore('drafts'));
      transaction.oncomplete = () => resolve(result?.());
      transaction.onabort = () => reject(transaction.error);
    });
  };

  return {
    async load() {
      return transact('readonly', store => {
        const entries = acts.map(({ slot }) => fields.map(field => [field, store.get(key(slot, field))]));
        return () => entries.map(row => Object.fromEntries(row.map(([field, request]) => [field, request.result])));
      });
    },
    async save(slot, field, entry) {
      return transact('readwrite', store => {
        store.put(entry, key(slot, field));
      });
    },
    async clear(entries) {
      return transact('readwrite', store => {
        entries.forEach((row, index) => fields.forEach(field => {
          if (!row[field]) return;
          const id = key(acts[index].slot, field);
          const request = store.get(id);
          request.onsuccess = () => {
            if (request.result?.revision === row[field].revision) store.delete(id);
          };
        }));
      });
    },
  };
}

export async function prepareFinaleCollection(rows, compressPhoto) {
  if (rows.length !== acts.length || rows.some(({ title, concept, file, previous }) =>
    !title.trim() || title.length > 150 || !concept.trim() || concept.length > 500 || !(file || previous?.url))) {
    throw new Error('Complete a foto, o título e o conceito dos quatro atos.');
  }
  const prepared = [];
  for (const [index, { title, concept, file, previous }] of rows.entries()) {
    const url = file ? await compressPhoto(file) : previous.url;
    prepared.push({ slot: acts[index].slot, previous, fields: { titulo: title.trim(), mem: concept.trim(), url } });
  }
  return prepared;
}

export async function submitFinaleCollection({ db, round, uid, ate, currentUid, rows, compressPhoto, editedAt, now = Date.now }) {
  const prepared = await prepareFinaleCollection(rows, compressPhoto);
  const payload = prepared.map(row => {
    const id = row.previous?.id || `${round}_${uid}_${row.slot - 1}`;
    return { ...row, id, ref: db.doc(`looks/${id}`) };
  });

  const changedMessage = 'A coleção mudou em outra sessão. Recarregue o Workroom para conferir antes de enviar.';
  const previousLooks = payload.filter(row => row.previous);
  if (previousLooks.length < payload.length) {
    // Uma leitura por ID de um look ainda inexistente não comprova a autoria nas regras do Firestore.
    const own = await db.collection('looks').where('uid', '==', uid).where('rodada', '==', round).get({ source: 'server' });
    const knownIds = new Set(previousLooks.map(row => row.id));
    if (own.docs.some(doc => !knownIds.has(doc.id))) throw new Error(changedMessage);
  }

  return db.runTransaction(async tx => {
    const [episode, profile, ...saved] = await Promise.all([
      tx.get(db.doc('config/estado')), tx.get(db.doc(`perfis/${uid}`)), ...previousLooks.map(row => tx.get(row.ref)),
    ]);
    const state = episode.data(), designer = profile.data();
    if (currentUid() !== uid || state?.themeId !== 'w_finale' || String(state.rodada) !== String(round) ||
        !Array.isArray(state.finalistUids) || !state.finalistUids.includes(uid) ||
        designer?.role !== 'estilista' || designer.disabled || designer.out) {
      throw new Error('A sessão ou a rodada mudou. Confira o Workroom.');
    }
    if (!(Number(state.prazo) > now())) throw new Error('O prazo de entrega foi encerrado.');
    for (const [index, row] of previousLooks.entries()) {
      const stored = saved[index].data();
      if (!stored || stored.uid !== uid || String(stored.rodada) !== String(round) ||
          Number(stored.slot) !== row.slot || ['titulo', 'mem', 'url'].some(field => stored[field] !== row.previous[field])) {
        throw new Error(changedMessage);
      }
    }
    for (const { slot, id, previous, ref, fields } of payload) {
      if (previous) {
        if (Object.entries(fields).some(([field, value]) => previous[field] !== value))
          tx.update(ref, { ...fields, editedAt: editedAt() });
      } else {
        tx.set(ref, { uid, ate, rodada: round, themeId: 'w_finale', slot, ...fields, t: now() });
        // O recibo permite criação pelo Designer. Uma segunda criação concorrente é recusada como atualização.
        tx.set(db.doc(`envios/${id}`), { rodada: round, uid });
      }
    }
    return {
      createdLookId: payload.find(row => !row.previous)?.id || null,
      looks: payload.map(({ id, slot, fields }) => ({ id, slot, ...fields })),
    };
  });
}
