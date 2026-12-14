import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../site-worker/index.mjs';

const site = 'https://project-runway-fau.thiago-faust.workers.dev';
const routes = ['/finale-guests?round=final&mode=panel', '/validate-finale?round=final'];

test('a página e o módulo da final são servidos pelo binding de arquivos do Worker', async () => {
  const urls = [];
  const env = { ASSETS:{ fetch(request) {
    const path = new URL(request.url).pathname;
    urls.push(path);
    return new Response(path);
  } } };
  for (const path of ['/', '/index.html', '/finale.mjs']) {
    const response = await worker.fetch(new Request(site + path), env);
    assert.equal(await response.text(), path);
  }
  assert.deepEqual(urls, ['/', '/index.html', '/finale.mjs']);
});

test('as duas rotas da final usam o domínio do site e exigem autenticação', async () => {
  for (const path of routes) {
    const response = await worker.fetch(new Request(site + path, {
      method:'POST', headers:{ Origin:site },
    }), {});
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.match((await response.json()).error, /Entre na sua conta/);
  }
});

test('as duas rotas recusam outra origem, métodos não permitidos e tokens inválidos', async () => {
  const env = { FINALE_REQUEST_LIMIT:{ async limit() { return { success:true }; } } };
  for (const path of routes) {
    const wrongOrigin = await worker.fetch(new Request(site + path, {
      method:'POST', headers:{ Origin:'https://unrelated.example' },
    }), env);
    assert.equal(wrongOrigin.status, 403);
    assert.equal(wrongOrigin.headers.get('Access-Control-Allow-Origin'), null);
    const wrongMethod = await worker.fetch(new Request(site + path), env);
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get('Allow'), 'POST');
    const invalidToken = await worker.fetch(new Request(site + path, {
      method:'POST', headers:{ Origin:site, Authorization:'Bearer invalid' },
    }), env);
    assert.equal(invalidToken.status, 401);
  }
});
