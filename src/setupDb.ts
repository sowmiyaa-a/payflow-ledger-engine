import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createClient } from 'redis';
import dotenv from 'dotenv';

dotenv.config();

async function setup() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  const redis = createClient({
  url: process.env.REDIS_URL || '',
});


  try {
    console.log('1. Connecting to PostgreSQL (Neon)...');
    const sql = fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf-8');
    await pool.query(sql);

    const wallets = await pool.query('SELECT user_id, balance FROM wallets ORDER BY user_id');
    console.log('✅ PostgreSQL tables created! Seeded wallets:', wallets.rows);

    console.log('2. Connecting to Redis (Upstash)...');
    await redis.connect();
    await redis.set('payflow:health', 'OK');
    const ping = await redis.get('payflow:health');
    console.log('✅ Redis connected! Health check:', ping);
  } catch (err) {
    console.error('❌ Setup failed:', err);
  } finally {
    await redis.quit();
    await pool.end();
  }
}

setup();
