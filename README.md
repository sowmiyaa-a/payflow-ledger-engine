PayFlow — Idempotent Payment & Wallet Ledger Engine

A high-concurrency, fault-tolerant payment and wallet transfer microservice built with Node.js, TypeScript, PostgreSQL, and Redis. Engineered to guarantee zero duplicate transactions, eliminate race-condition overdrafts, and protect payment endpoints under heavy load.

System Architecture

text
                        ┌─────────────────────────────┐
                        │     Client / Postman /      │
                        │      Integration Tests      │
                        └──────────────┬──────────────┘
                                       │
                        HTTP POST /api/transfer
                        Header: Idempotency-Key
                                       │
                                       ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                        Node.js + Express + TypeScript                      │
│                                                                            │
│  ┌──────────────────────┐    ┌──────────────────────┐                      │
│  │  1. Rate Limiter     │───▶│  2. Idempotency      │                      │
│  │  (Sliding Window)    │    │     Middleware       │                      │
│  └──────────┬───────────┘    └──────────┬───────────┘                      │
│             │                           │                                  │
└─────────────┼───────────────────────────┼──────────────────────────────────┘
              │                           │
              ▼                           ▼
┌───────────────────────────┐   ┌────────────────────────────────────────────┐
│      Redis (In-Memory)    │   │         PostgreSQL (ACID Ledger)           │
│                           │   │                                            │
│ • Rate Limit Counters     │   │ • BEGIN Transaction                        │
│   (10 req/min per user)   │   │ • Deterministic Row Locking                │
│ • Idempotency Cache       │   │   (SELECT ... FOR UPDATE ordered by ID)    │
│   (24h TTL on receipts)   │   │ • Atomic Debit & Credit + Ledger Insert    │
│ • Wallet Read Cache       │   │ • CHECK (balance >= 0) Constraint          │
│   (30s TTL + invalidation)│   │ • COMMIT / ROLLBACK                        │
└───────────────────────────┘   └────────────────────────────────────────────┘
Use code with caution.

Core Engineering Highlights

• Concurrency-Safe ACID Transfers (PostgreSQL): Wraps balance updates and ledger entries inside explicit database transactions (BEGIN / COMMIT / ROLLBACK) with deterministic row-level locking (SELECT ... FOR UPDATE sorted alphabetically by user_id) to prevent deadlocks and race-condition overdrafts.
• Idempotent Payment Processing (Redis): Enforces an Idempotency-Key header on state-mutating transfer endpoints, caching completed transaction receipts in Redis (24-hour TTL) so network retries safely return the original response (200 OK) without double-charging.
• Read-Through Caching & Cache Invalidation (Redis): Caches wallet balance lookups (GET /api/wallets/:userId) with a 30-second TTL and invalidates stale keys immediately upon transfer commit.
• Sliding-Window Rate Limiting (Redis): Protects transfer endpoints from abuse using atomic INCR + EXPIRE counters (max 10 requests/minute per user).
• Automated Integration Testing & CI: Verified end-to-end with Jest + Supertest integration tests and automated GitHub Actions build checks.

Tech Stack

• Backend & Language: Node.js, TypeScript, Express.js
• Database & Caching: PostgreSQL, Redis
• Testing & DevOps: Jest, Supertest, Docker Compose, GitHub Actions

Local Setup & Quick Start

1. Clone the repository and install dependencies:bash
git clone https://github.com/sowmiyaa-a/payflow-ledger-engine.git
cd payflow-ledger-engine
npm install
Use code with caution.
2. Configure environment variables:
Create a .env file in the root directory (or spin up local containers via docker-compose up -d):env
DATABASE_URL="postgresql://admin:secretpassword@localhost:5432/payflow"
REDIS_URL="redis://localhost:6379"
Use code with caution.
3. Initialize database tables and seed test wallets:bash
npx tsx src/setupDb.ts
Use code with caution.
4. Start the API server:bash
npx tsx src/server.ts
Use code with caution.
5. Run automated integration tests:bash
npx jest --runInBand
Use code with caution.

Postman API Test Examples


1. Get Wallet Balance (Read-Through Cache)

• Method: GET
• URL: http://localhost:3000/api/wallets/user_1
First Request Response (200 OK — Fetched from PostgreSQL):
json
{
  "user_id": "user_1",
  "balance": "5000.00",
  "source": "postgres_db"
}
Use code with caution.
Second Request Within 30s (200 OK — Served from Redis Cache):
json
{
  "user_id": "user_1",
  "balance": "5000.00",
  "source": "redis_cache"
}
Use code with caution.

2. Execute Idempotent Wallet Transfer

• Method: POST
• URL: http://localhost:3000/api/transfer
• Headers:
	• Content-Type: application/json
	• Idempotency-Key: txn-postman-001
• Body (raw -> JSON):
json
{
  "senderId": "user_1",
  "receiverId": "user_2",
  "amount": 250
}
Use code with caution.
First Request Response (201 Created — Transfer Executed):
json
{
  "transactionId": "3989a52f-c4c1-497e-9705-7083712f40e0",
  "status": "COMPLETED",
  "senderId": "user_1",
  "receiverId": "user_2",
  "amount": 250
}
Use code with caution.
Retry Request with Same Idempotency-Key (200 OK — Prevented Duplicate Charge):
json
{
  "transactionId": "3989a52f-c4c1-497e-9705-7083712f40e0",
  "status": "COMPLETED",
  "senderId": "user_1",
  "receiverId": "user_2",
  "amount": 250,
  "idempotentReplay": true
}
Use code with caution.

3. Error & Edge-Case Tests

• Missing Idempotency-Key Header: Returns 400 Bad Request ({"error": "Idempotency-Key header is required"}).
• Insufficient Funds: Returns 400 Bad Request ({"error": "Insufficient balance or sender wallet not found"}) and rolls back the transaction cleanly.
• Rate Limit Exceeded (>10 requests/min): Returns 429 Too Many Requests ({"error": "Too many requests. Try again in 60 seconds."}).