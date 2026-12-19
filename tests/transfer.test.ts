import request from 'supertest';
import { app, pool, redis } from '../src/server';

beforeAll(async () => {
  await redis.connect();
});

afterAll(async () => {
  await redis.quit();
  await pool.end();
});

describe('PayFlow Ledger Integration Tests', () => {
  it('rejects transfer without Idempotency-Key header', async () => {
    const res = await request(app)
      .post('/api/transfer')
      .send({ senderId: 'user_1', receiverId: 'user_2', amount: 100 });
    expect(res.status).toBe(400);
  });

  it('executes transfer once and replays cached receipt on retry', async () => {
    const idemKey = `jest-test-${Date.now()}`;
    const first = await request(app)
      .post('/api/transfer')
      .set('Idempotency-Key', idemKey)
      .send({ senderId: 'user_1', receiverId: 'user_2', amount: 50 });

    const second = await request(app)
      .post('/api/transfer')
      .set('Idempotency-Key', idemKey)
      .send({ senderId: 'user_1', receiverId: 'user_2', amount: 50 });

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.idempotentReplay).toBe(true);
    expect(second.body.transactionId).toBe(first.body.transactionId);
  });
});
