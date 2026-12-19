CREATE TABLE IF NOT EXISTS wallets (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(50) UNIQUE NOT NULL,
    balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (balance >= 0),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transactions (
    id UUID PRIMARY KEY,
    idempotency_key VARCHAR(100) UNIQUE NOT NULL,
    sender_id VARCHAR(50) NOT NULL REFERENCES wallets(user_id),
    receiver_id VARCHAR(50) NOT NULL REFERENCES wallets(user_id),
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED',
    created_at TIMESTAMP DEFAULT NOW()
);

-- Seed two test wallets so we can test transfers right away
INSERT INTO wallets (user_id, balance)
VALUES ('user_1', 5000.00), ('user_2', 1000.00)
ON CONFLICT (user_id) DO NOTHING;
