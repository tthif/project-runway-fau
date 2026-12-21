import { getAccessToken, verifyFirebaseUser } from './firebase.mjs';
import { guestStore, handleFinaleGuests, readGuestPanelData } from './guests.mjs';
import { readOfficialFinale } from './finale.mjs';
import { readPublishedVault } from './judges-vault.mjs';

const apiHeaders = { 'Cache-Control':'no-store' };
const bodyLimit = 96_000;
const requestError = (status, message) => Object.assign(new Error(message), { status });

async function readBallotBody(request) {
  const reader = request.body?.getReader();
  if (!reader) throw requestError(400, 'O boletim está vazio.');
  const decoder = new TextDecoder();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > bodyLimit) {
      await reader.cancel();
      throw requestError(413, 'O boletim excede o tamanho permitido.');
    }
    chunks.push(decoder.decode(value, { stream:true }));
  }
  let body;
  try {
    body = JSON.parse(chunks.join('') + decoder.decode());
  } catch {
    throw requestError(400, 'O boletim precisa estar em formato JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw requestError(400, 'O boletim é inválido.');
  return body;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const publication = url.pathname === '/validate-finale';
    const vault = url.pathname === '/judges-vault';
    if (!vault && !publication && url.pathname !== '/finale-guests') return env.ASSETS.fetch(request);

    const respond = (status, error, headers = {}) =>
      Response.json({ error }, { status, headers:{ ...apiHeaders, ...headers } });
    const origin = request.headers.get('Origin');
    if (origin !== null && origin !== url.origin)
      return respond(403, 'A API da final atende chamadas do próprio site.');
    if (request.method !== 'POST')
      return respond(405, 'Use POST para acessar a API da final.', { Allow:'POST' });

    const round = url.searchParams.get('round');
    if (!round || round.length > 128 || round.includes('/') || round === '.' || round === '..')
      return respond(400, 'Informe uma rodada válida.');
    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer '))
      return respond(401, 'Entre na sua conta para acessar a Grande Final.');

    try {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!(await env.FINALE_REQUEST_LIMIT.limit({ key:ip })).success)
        return respond(429, 'Muitas solicitações. Tente novamente em instantes.');
      const token = authorization.slice(7);
      const project = env.FIREBASE_PROJECT;
      const uid = await verifyFirebaseUser(token, project, {allowAnonymous:vault});
      if (!uid) return respond(401, 'A sessão da Grande Final é inválida.');

      const service = async () => guestStore({ project, token:await getAccessToken(env) });
      if (vault) {
        const result = await readPublishedVault({project,token:await getAccessToken(env)});
        return Response.json(result,{headers:apiHeaders});
      }
      const secret = env.FINALE_BALLOT_KEY;
      if (publication) {
        const result = await readOfficialFinale({ project, token, uid, round,
          guestData:async state => readGuestPanelData(await service(), round, secret, state) });
        return Response.json(result, { headers:apiHeaders });
      }

      const mode = url.searchParams.get('mode');
      if (!['admin', 'panel', 'save', 'submit'].includes(mode))
        return respond(400, 'Ação de avaliação desconhecida.');
      const body = mode === 'save' || mode === 'submit' ? await readBallotBody(request) : undefined;
      const result = await handleFinaleGuests({ store:await service(), uid, round, mode, secret, body });
      return Response.json(result, { headers:apiHeaders });
    } catch (error) {
      const status = [400, 403, 409, 413, 422].includes(error.status) ? error.status : 503;
      return respond(status, status === 503 ? 'Apuração oficial indisponível.' : error.message);
    }
  },
};
