export const acts = [
  { slot: 1, number: 'I', title: 'Represent History', chapter: 'The Origin', format: 'Passarela' },
  { slot: 2, number: 'II', title: 'Rewrite History', chapter: 'The Renaissance', format: 'Passarela' },
  { slot: 3, number: 'III', title: 'Challenge History', chapter: 'The Revolution', format: 'Passarela' },
  { slot: 4, number: 'IV', title: 'Make History', chapter: 'The Legacy', format: 'Editorial' },
];

export const collectionCriteria = [
  ['Identidade autoral', 'Avalia a assinatura estética, a personalidade e a visão de moda reconhecível nas quatro criações.'],
  ['Coesão visual', 'Avalia se os looks compartilham uma linguagem visual e pertencem à mesma coleção. Coesão não exige repetir cores, materiais ou silhuetas.'],
  ['Desenvolvimento conceitual', 'Avalia a profundidade com que a referência escolhida da história da moda foi explorada, reinterpretada e desenvolvida nos quatro atos.'],
  ['Versatilidade e equilíbrio', 'Avalia a variedade de silhuetas, formas e soluções criativas sem repetição ou perda de unidade.'],
  ['Narrativa e impacto', 'Avalia a trajetória visual da origem ao legado, além do impacto e da relevância da coleção como um todo.'],
];

export const collectionKind = 'final_collection';
export const finalCritiqueLimit = 1500;
export function finaleCritique(value, required = false) {
  if (typeof value !== 'string' || value.length > finalCritiqueLimit) return null;
  const text = value.trim();
  return required && !text ? null : text;
}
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

export function calculateFinale({ round, finalists, jury, looks, evaluations }) {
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
          comment: scores && isCollection ? finaleCritique(entry.comentAdmin, true) ?? '' : '' };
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
export const finaleGuestSettings = (state, round) => state.finaleGuestRound === String(round)
  ? { open: state.finaleGuestOpen === true, minimum: Math.max(1, Number(state.finaleGuestMinimum) || 1) }
  : { open: false, minimum: 1 };

export function finaleUnits(finalists, looks) {
  return finalists.flatMap(({ uid }) => {
    const entries = finaleLooks(looks, uid);
    return [...entries.map((look, i) => ({ uid, slot: i+1, look: look?.id ?? null, eligible: !!look })),
      { uid, slot: 5, look: null, eligible: entries.every(Boolean) }];
  });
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

export function calculateFinalJudgment({ round, finalists, jury, looks, evaluations, guests, ballots, minimum }) {
  const official = jury.filter(judge => !finalists.some(finalist => finalist.uid === judge.uid));
  const currentLooks = looks.filter(look => String(look.rodada) === String(round));
  const units = finaleUnits(finalists, currentLooks);
  const marks = calculateFinale({ round, finalists, jury: official, looks, evaluations });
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
      slot === acts.length + 1 && member.entries[index]?.scores && !member.entries[index].comment).length;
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
        official:officialMarks.map(member=>member.entries[index]).filter(mark=>mark.comment),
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
