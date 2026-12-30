import express, { Request, Response, NextFunction } from 'express';
import { Pool } from 'pg';
import { createClient } from 'redis';
import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

export const app = express();
app.use(express.json());

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export const redis = createClient({
  url: process.env.REDIS_URL,
});

//  Redis Sliding Window Rate Limiter
async function rateLimiter(req: Request, res: Response, next: NextFunction) {
  const key = `rate_limit:${req.body.senderId || req.ip}`;
  const requests = await redis.incr(key);
  if (requests === 1) await redis.expire(key, 60);

  if (requests > 10) {
    return res.status(429).json({ error: 'Too many requests. Try again in 60 seconds.' });
  }
  next();
}

// Idempotency Middleware (Prevents duplicate charges on retries)
async function idempotencyMiddleware(req: Request, res: Response, next: NextFunction) {
  const idemKey = req.header('Idempotency-Key');
  if (!idemKey) {
    return res.status(400).json({ error: 'Idempotency-Key header is required' });
  }
  const cachedResponse = await redis.get(`idem:${idemKey}`);
  if (cachedResponse) {
    return res.status(200).json({ ...JSON.parse(cachedResponse), idempotentReplay: true });
  }
  (req as any).idemKey = idemKey;
  next();
}

app.get('/', (_req: Request, res: Response) => {
  res.json({
    service: 'PayFlow Idempotent Payment & Wallet Ledger API',
    status: 'LIVE',
    endpoints: {
      checkWallet: 'GET /api/wallets/user_1',
      transferFunds: 'POST /api/transfer (Requires Idempotency-Key header)',
    },
  });
});

// GET Wallet Balance
app.get('/api/wallets/:userId', async (req: Request, res: Response) => {
  const { userId } = req.params;
  const cacheKey = `wallet:${userId}`;
  const cached = await redis.get(cacheKey);
  if (cached) {
    return res.json({ ...JSON.parse(cached), source: 'redis_cache' });
  }
  const result = await pool.query('SELECT user_id, balance FROM wallets WHERE user_id = $1', [userId]);
  if (result.rows.length === 0) {
    return res.status(404).json({ error: 'Wallet not found' });
  }
  await redis.setEx(cacheKey, 30, JSON.stringify(result.rows[0]));
  res.json({ ...result.rows[0], source: 'postgres_db' });
});

// POST Concurrency Safe Wallet Transfer
app.post('/api/transfer', rateLimiter, idempotencyMiddleware, async (req: Request, res: Response) => {
  const { senderId, receiverId, amount } = req.body;
  const idemKey = (req as any).idemKey;
  if (!senderId || !receiverId || senderId === receiverId || !amount || Number(amount) <= 0) {
    return res.status(400).json({ error: 'Invalid transfer request parameters' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Lock rows in alphabetical order to prevent database deadlocks
    const [firstLock, secondLock] = [senderId, receiverId].sort();
    await client.query('SELECT user_id FROM wallets WHERE user_id IN ($1, $2) FOR UPDATE', [firstLock, secondLock]);

    const senderRes = await client.query('SELECT balance FROM wallets WHERE user_id = $1', [senderId]);
    if (senderRes.rows.length === 0 || Number(senderRes.rows[0].balance) < Number(amount)) {
      throw new Error('Insufficient balance or sender wallet not found');
    }

    await client.query('UPDATE wallets SET balance = balance - $1, updated_at = NOW() WHERE user_id = $2', [amount, senderId]);
    await client.query('UPDATE wallets SET balance = balance + $1, updated_at = NOW() WHERE user_id = $2', [amount, receiverId]);

    const txId = crypto.randomUUID();
    await client.query(
      'INSERT INTO transactions (id, idempotency_key, sender_id, receiver_id, amount) VALUES ($1, $2, $3, $4, $5)',
      [txId, idemKey, senderId, receiverId, amount]
    );

    await client.query('COMMIT');

    // Invalidate stale Redis caches immediately after commit
    await redis.del([`wallet:${senderId}`, `wallet:${receiverId}`]);

    const responsePayload = { transactionId: txId, status: 'COMPLETED', senderId, receiverId, amount };
    await redis.setEx(`idem:${idemKey}`, 86400, JSON.stringify(responsePayload));

    res.status(201).json(responsePayload);
  } catch (err: any) {
    await client.query('ROLLBACK');
    res.status(400).json({ error: err.message });
  } finally {
    client.release();
  }
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  redis.connect().then(() => {
    app.listen(PORT, () => console.log(` PayFlow Ledger API running on port ${PORT}`));
  });
}

