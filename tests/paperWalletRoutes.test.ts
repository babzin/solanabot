import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';

const TEST_ADMIN_KEY = 'ci-paper-wallet-admin-key-at-least-32-characters';
process.env.ADMIN_SECRET_KEY = TEST_ADMIN_KEY;

const { terminalRoutes } = await import('../src/routes/terminal.js');

async function buildTestServer() {
  const app = Fastify();
  await app.register(terminalRoutes);
  return app;
}

test('paper reset endpoint rejects requests without admin authorization', async () => {
  const app = await buildTestServer();
  try {
    const response = await app.inject({ method: 'POST', url: '/api/paper/reset', payload: {} });
    assert.equal(response.statusCode, 401);
    assert.equal(response.json().success, false);
  } finally {
    await app.close();
  }
});

test('paper reset endpoint rejects incorrect admin keys', async () => {
  const app = await buildTestServer();
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/paper/reset',
      headers: { 'x-admin-key': 'incorrect-admin-key' },
      payload: {},
    });
    assert.equal(response.statusCode, 401);
  } finally {
    await app.close();
  }
});

test('paper funding endpoint validates amounts after admin authorization', async () => {
  const app = await buildTestServer();
  try {
    for (const amountUsd of [0, -1, 100000.01, Number.NaN, '500', null]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/paper/fund',
        headers: { 'x-admin-key': TEST_ADMIN_KEY },
        payload: { amountUsd },
      });
      assert.equal(response.statusCode, 400, `Expected invalid amount ${String(amountUsd)} to be rejected`);
      assert.equal(response.json().success, false);
    }
  } finally {
    await app.close();
  }
});

test('paper funding endpoint rejects unauthorized invalid-amount requests before validation', async () => {
  const app = await buildTestServer();
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/paper/fund',
      headers: { 'x-admin-key': 'wrong-key' },
      payload: { amountUsd: 0 },
    });
    assert.equal(response.statusCode, 401);
  } finally {
    await app.close();
  }
});
