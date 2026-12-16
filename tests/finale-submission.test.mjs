import test from 'node:test';
import assert from 'node:assert/strict';
import { acts, submitFinaleCollection } from '../finale.mjs';

function fixture() {
  const round = 'grand-finale', uid = 'designer';
  const records = new Map([
    ['config/estado', { rodada: round, themeId: 'w_finale', prazo: 200, finalistUids: [uid, 'a', 'b'] }],
    [`perfis/${uid}`, { role: 'estilista' }],
  ]);
  const config = {
    round, uid, ate: 'Maison',
    currentUid: () => uid, now: () => 100, editedAt: () => 100,
    compressPhoto: async file => `photo-${file}`,
    rows: acts.map(({ slot }) => ({ title: `Ato ${slot}`, concept: `Conceito ${slot}`, file: slot })),
    db: {
      doc: path => path,
      collection(path) {
        const filters = new Map();
        const query = {
          where(field, operator, value) {
            assert.equal(operator, '==');
            filters.set(field, value);
            return query;
          },
          async get() {
            assert.equal(path, 'looks');
            assert.equal(filters.get('uid'), uid);
            return { docs: [...records.entries()].filter(([key, data]) => key.startsWith('looks/') &&
              [...filters].every(([field, value]) => data[field] === value))
              .map(([key, data]) => ({ id: key.split('/').at(-1), data: () => data })) };
          },
        };
        return query;
      },
      async runTransaction(apply) {
        const writes = [];
        const result = await apply({
          get: async path => {
            if (path.startsWith('looks/') && records.get(path)?.uid !== uid)
              throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
            return { data: () => records.get(path), exists: records.has(path) };
          },
          set: (path, value) => writes.push([path, value]),
          update: (path, value) => writes.push([path, { ...records.get(path), ...value }]),
        });
        if (writes.some(([path]) => path.startsWith('envios/') && records.has(path)))
          throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
        for (const [path, value] of writes) records.set(path, value);
        return result;
      },
    },
  };
  return { config, records };
}

test('a entrega escreve os quatro atos e recibos juntos, usando somente os campos da criação', async () => {
  const { config, records } = fixture();
  await submitFinaleCollection(config);
  for (const { slot } of acts) {
    const id = `${config.round}_${config.uid}_${slot - 1}`;
    const look = records.get(`looks/${id}`);
    assert.deepEqual(look, { uid: config.uid, ate: config.ate, rodada: config.round, themeId: 'w_finale',
      slot, titulo: `Ato ${slot}`, mem: `Conceito ${slot}`, url: `photo-${slot}`, t: 100 });
    assert.deepEqual(records.get(`envios/${id}`), { rodada: config.round, uid: config.uid });
  }
});

test('atos legados mantêm seus IDs e podem ser completados sem informar dados adicionais', async () => {
  const { config, records } = fixture();
  const previous = { id: 'ato-legado', uid: config.uid, rodada: config.round,
    slot: 1, titulo: 'Criação original', mem: 'Conceito original', url: 'original', outroCampoHistorico: true };
  records.set('looks/ato-legado', previous);
  config.rows[0].previous = previous;

  await submitFinaleCollection(config);
  assert.equal(records.get('looks/ato-legado').url, 'photo-1');
  assert.equal(records.get('looks/ato-legado').outroCampoHistorico, true);
  assert.equal(records.has(`looks/${config.round}_${config.uid}_0`), false);
});

test('coleção incompleta, prazo vencido e edição concorrente deixam a entrega intacta', async () => {
  for (const [alter, message] of [
    [({ config }) => { config.rows[3].concept = ' '; }, /Complete/],
    [({ config }) => { config.now = () => 200; }, /prazo/],
    [({ config, records }) => {
      records.set(`looks/${config.round}_${config.uid}_3`, { titulo: 'Envio em outra sessão', uid: config.uid, rodada: config.round, slot: 4 });
    }, /outra sessão/],
  ]) {
    const data = fixture();
    alter(data);
    const before = new Map(data.records);
    await assert.rejects(submitFinaleCollection(data.config), message);
    assert.deepEqual(data.records, before);
  }
});

test('um recibo criado após a consulta impede sobrescrever a coleção concorrente', async () => {
  const { config, records } = fixture();
  const id = `${config.round}_${config.uid}_0`;
  const run = config.db.runTransaction;
  config.db.runTransaction = handler => {
    records.set(`looks/${id}`, { uid: config.uid, rodada: config.round, titulo: 'Coleção mais recente' });
    records.set(`envios/${id}`, { rodada: config.round, uid: config.uid });
    return run(handler);
  };

  await assert.rejects(submitFinaleCollection(config), { code: 'permission-denied' });
  assert.equal(records.get(`looks/${id}`).titulo, 'Coleção mais recente');
  assert.equal([...records.keys()].filter(path => path.startsWith('looks/')).length, 1);
});

test('a coleção entregue pode ser editada no mesmo fluxo sem criar novos recibos', async () => {
  const { config, records } = fixture();
  const original = await submitFinaleCollection(config);
  const before = new Map(records);
  config.rows = original.looks.map(look => ({ previous: look, title: look.titulo, concept: look.mem, file: null }));
  config.rows[1].title = 'Título revisado';
  config.rows[1].file = 'substituição';

  const result = await submitFinaleCollection(config);
  assert.equal(result.createdLookId, null);
  assert.equal(result.looks[1].id, original.looks[1].id);
  assert.equal(result.looks[1].url, 'photo-substituição');
  assert.deepEqual([...records.keys()], [...before.keys()]);
  assert.deepEqual([...records.keys()].filter(key => records.get(key) !== before.get(key)), [
    `looks/${original.looks[1].id}`,
  ]);
});
