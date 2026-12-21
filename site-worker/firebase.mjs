const tokenUrl = 'https://oauth2.googleapis.com/token';
const firebaseKeysUrl = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let cachedToken;
let cachedKeys;

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeBase64url(value) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

export async function verifyFirebaseUser(token, project, {allowAnonymous=false}={}) {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) || token.length > 4096) return null;
  const [header, payload, signature] = token.split('.');
  let keyInfo, claims;
  try {
    keyInfo = JSON.parse(decoder.decode(decodeBase64url(header)));
    claims = JSON.parse(decoder.decode(decodeBase64url(payload)));
  } catch {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (keyInfo?.alg !== 'RS256' || !keyInfo.kid ||
      claims?.iss !== `https://securetoken.google.com/${project}` || claims.aud !== project ||
      !Number.isFinite(claims.exp) || claims.exp <= now || !Number.isFinite(claims.iat) || claims.iat > now ||
      typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128 || claims.sub.includes('/') ||
      (!allowAnonymous && claims.firebase?.sign_in_provider === 'anonymous')) return null;
  if (!cachedKeys || cachedKeys.expires <= now) {
    const response = await fetch(firebaseKeysUrl);
    const { keys } = await readResponse(response, 'Chaves de autenticação Firebase');
    const age = Number(response.headers.get('Cache-Control')?.match(/max-age=(\d+)/)?.[1] || 300);
    cachedKeys = { keys, expires: now + age };
  }
  const jwk = cachedKeys.keys.find(key => key.kid === keyInfo.kid);
  if (!jwk) return null;
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify']);
  const valid = await crypto.subtle.verify(algorithm, key, decodeBase64url(signature), encoder.encode(`${header}.${payload}`));
  return valid ? claims.sub : null;
}

async function readResponse(response, operation) {
  if (!response.ok) {
    throw Object.assign(new Error(`${operation}: HTTP ${response.status}`), { status: response.status });
  }
  return response.json();
}

export async function getAccessToken(env) {
  const credentials = JSON.parse(env.FIRESTORE_SERVICE_ACCOUNT || 'null');
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken?.keyId === credentials?.private_key_id && cachedToken?.expiry > now + 60) {
    return cachedToken.value;
  }
  if (!credentials?.client_email || !credentials.private_key || !credentials.private_key_id ||
      credentials.project_id !== env.FIREBASE_PROJECT) {
    throw new Error('Credencial da Grande Final incompatível com o projeto.');
  }

  const header = { alg: 'RS256', typ: 'JWT', kid: credentials.private_key_id };
  const claims = {
    iss: credentials.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: tokenUrl,
    iat: now,
    exp: now + 3600,
  };
  const encode = value => base64url(encoder.encode(JSON.stringify(value)));
  const message = `${encode(header)}.${encode(claims)}`;
  const pem = credentials.private_key.replace(/-----[^-]+-----|\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), char => char.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(message));
  const result = await readResponse(await fetch(tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${message}.${base64url(signature)}`,
    }),
  }), 'Autenticação Firestore');
  if (!result.access_token) throw new Error('O Google não retornou um token de acesso.');
  cachedToken = { value: result.access_token, keyId: credentials.private_key_id, expiry: now + Number(result.expires_in) };
  return cachedToken.value;
}
