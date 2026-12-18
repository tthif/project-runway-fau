import { calculateFinalJudgment, finaleGuestSettings, finalePublishedScores } from '../finale.mjs';

const failure = (status, message) => Object.assign(new Error(message), { status });

function firestoreFields(document) {
  const fieldValue = value => {
    if ('integerValue' in value) return Number(value.integerValue);
    if ('arrayValue' in value) return (value.arrayValue.values || []).map(fieldValue);
    return value.stringValue ?? value.doubleValue ?? value.booleanValue ?? null;
  };
  return Object.fromEntries(Object.entries(document?.fields || {}).map(([key, value]) => [key, fieldValue(value)]));
}

export async function readOfficialFinale({ project, token, uid, round, guestData, request = fetch }) {
  const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  // O token Firebase da própria Direção aplica as permissões do Firestore.
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const read = async (suffix, body, optional = false) => {
    const response = await request(base + suffix, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
    if (optional && response.status === 404) return null;
    if (!response.ok) throw failure(response.status === 403 || response.status === 401 ? 403 : 503, 'Falha ao consultar a apuração oficial.');
    return response.json();
  };
  const doc = async (collection, id) => {
    const snapshot = await read(`/${collection}/${encodeURIComponent(id)}`, null, true);
    return snapshot && firestoreFields(snapshot);
  };
  const query = async (collectionId, fieldPath, values, fields) => {
    const filter = values.length === 1 ? { op: 'EQUAL', value: values[0] }
      : { op: 'IN', value: { arrayValue: { values } } };
    const snapshots = await read(':runQuery', { structuredQuery: {
      from: [{ collectionId }], where: { fieldFilter: { field: { fieldPath }, ...filter } },
      select: { fields: fields.map(field => ({ fieldPath: field })) },
    } });
    return snapshots.filter(snapshot => snapshot.document).map(({ document }) =>
      ({ id: document.name.split('/').at(-1), ...firestoreFields(document) }));
  };

  const [actor, admin] = await Promise.all([doc('perfis', uid), doc('admins', uid)]);
  if (actor?.disabled || (!admin && actor?.role !== 'admin')) throw failure(403, 'Acesso exclusivo da Direção.');

  const state = await doc('config', 'estado');
  if (state?.themeId !== 'w_finale' || String(state.rodada) !== round || state.notasEncerradas !== true)
    throw failure(409, 'A final mudou ou as avaliações ainda estão abertas.');
  const settings=finaleGuestSettings(state,round);
  if(settings.open)throw failure(409,'Encerre o Designers’ Jury antes de publicar.');
  const ids = state.finalistUids || [];
  if (!Array.isArray(ids) || ids.length !== 3 || new Set(ids).size !== 3 ||
      ids.some(id => typeof id !== 'string' || !id || id.includes('/')))
    throw failure(422, 'Confirme os três finalistas oficiais.');
  const roundValues = [{ stringValue: round }];
  if (/^\d+$/.test(round) && String(Number(round)) === round) roundValues.push({ integerValue: round });
  const [profiles, looks, evaluations, jurors, guestPanel, critiqueReceipts] = await Promise.all([
    Promise.all(ids.map(id => doc('perfis', id))),
    query('looks', 'rodada', roundValues, ['uid', 'rodada', 'slot', 'url']),
    query('avaliacoes', 'rodada', roundValues, ['alvo', 'jurado', 'rodada', 'look', 'kind', 'nota', 'notas', 'comentAdmin', 't']),
    query('perfis', 'role', [{ stringValue: 'jurado' }], ['disabled']),
    guestData(state),
    query('criticas_solicitadas', 'round', [{ stringValue: round }], ['round', 'juror', 'maison', 'source', 'received']),
  ]);
  if (profiles.some(profile => profile?.role !== 'estilista' || profile.disabled || profile.out))
    throw failure(422, 'Confira o cadastro dos três finalistas oficiais.');
  const jury = new Set(jurors.filter(juror => !juror.disabled && !ids.includes(juror.id)).map(juror => juror.id));
  const otherUids = [...new Set(evaluations.map(entry => entry.jurado).filter(id =>
    typeof id === 'string' && id && !id.includes('/') && !jury.has(id) && !ids.includes(id)))];
  const direction = (await Promise.all(otherUids.map(async id => {
    const [profile, allowed] = await Promise.all([doc('perfis', id), doc('admins', id)]);
    return !profile?.disabled && (allowed || profile?.role === 'admin') ? id : null;
  }))).filter(Boolean);
  if (direction.length > 1) throw failure(422, 'Há mais de uma conta da Direção avaliando. Confira a bancada oficial.');
  direction.forEach(id => jury.add(id));

  const result = calculateFinalJudgment({
    round, finalists: ids.map((id, i) => ({ uid: id, ate: profiles[i].ate || id })),
    jury: [...jury].map(id => ({ uid: id })), looks, evaluations,
    guests:guestPanel.guests,ballots:guestPanel.ballots,minimum:settings.minimum,critiqueReceipts,
  });
  if (result.progress.official.some(member=>member.pendingCritiques))
    throw failure(422, 'Faltam críticas obrigatórias em The Final Critique no Official Jury.');
  if (!result.officialComplete) throw failure(422, 'Há avaliações pendentes no Official Jury.');
  if (result.guestCount < settings.minimum) throw failure(422, `Designers’ Jury: ${result.guestCount}/${settings.minimum} boletins completos. A publicação aguarda a decisão da Direção.`);
  if (result.tied) throw failure(422, 'Empate na Grande Final. A publicação aguarda um critério oficial.');
  const current = await doc('config', 'estado');
  if (!current || current.rodada !== state.rodada || current.themeId !== state.themeId ||
      current.resultsInputVersion !== state.resultsInputVersion || current.notasEncerradas !== true ||
      JSON.stringify(current.finalistUids) !== JSON.stringify(ids)||
      JSON.stringify(finaleGuestSettings(current,round))!==JSON.stringify(settings))
    throw failure(409, 'A Grande Final mudou durante a apuração.');
  return { round, version: state.resultsInputVersion ?? null, rows: finalePublishedScores(result.rows) };
}
