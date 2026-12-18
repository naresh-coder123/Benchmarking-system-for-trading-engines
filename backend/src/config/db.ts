import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

export const pool = new Pool({
  user: 'postgres',
  host: 'localhost', // Connect to localhost since the port is exposed to your machine
  database: 'benchmark_db',
  password: 'postgres',
  port: 5432,
});

pool.on('error', (err) => {
  console.error('❌ Unexpected error on idle PostgreSQL client:', err);
});

export const query = (text: string, params?: any[]) => pool.query(text, params);

export async function initDBSchema() {
  const queries = [
    `CREATE SEQUENCE IF NOT EXISTS run_id_seq START WITH 1001;`,
    `CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(50) UNIQUE NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      team_id VARCHAR(50) NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );`,
    `CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);`,
    `CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);`,
    `CREATE TABLE IF NOT EXISTS benchmark_runs (
      run_id VARCHAR(64) PRIMARY KEY DEFAULT ('run-' || nextval('run_id_seq')),
      user_id INT REFERENCES users(id) ON DELETE SET NULL,
      team_id VARCHAR(64) NOT NULL,
      image VARCHAR(255) NOT NULL DEFAULT 'mock-exchange:latest',
      status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
      correctness VARCHAR(16) DEFAULT 'PENDING',
      final_score NUMERIC(12, 2) DEFAULT 0.0,
      final_tps NUMERIC(12, 2) DEFAULT 0.0,
      p99_us NUMERIC(12, 2) DEFAULT 0.0,
      error_msg TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );`,
    `DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='benchmark_runs' AND column_name='user_id') THEN
        ALTER TABLE benchmark_runs ADD COLUMN user_id INT REFERENCES users(id) ON DELETE SET NULL;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='benchmark_runs' AND column_name='image') THEN
        ALTER TABLE benchmark_runs ADD COLUMN image VARCHAR(255) DEFAULT 'mock-exchange:latest';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='benchmark_runs' AND column_name='error_msg') THEN
        ALTER TABLE benchmark_runs ADD COLUMN error_msg TEXT;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='benchmark_runs' AND column_name='created_at') THEN
        ALTER TABLE benchmark_runs ADD COLUMN created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='benchmark_runs' AND column_name='updated_at') THEN
        ALTER TABLE benchmark_runs ADD COLUMN updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
      END IF;
    END $$;`,
    `CREATE INDEX IF NOT EXISTS idx_benchmark_runs_user_id ON benchmark_runs(user_id);`,
    `CREATE INDEX IF NOT EXISTS idx_benchmark_runs_team_id ON benchmark_runs(team_id);`,
    `CREATE INDEX IF NOT EXISTS idx_benchmark_runs_created_at ON benchmark_runs(created_at DESC);`,
    `CREATE TABLE IF NOT EXISTS telemetry_timeseries (
      id BIGSERIAL PRIMARY KEY,
      time TIMESTAMP WITH TIME ZONE NOT NULL,
      run_id VARCHAR(64) NOT NULL,
      team_id VARCHAR(64) NOT NULL,
      tps NUMERIC(12, 2) NOT NULL,
      p50_us NUMERIC(12, 2) NOT NULL,
      p90_us NUMERIC(12, 2) NOT NULL,
      p99_us NUMERIC(12, 2) NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS idx_telemetry_timeseries_run_id_time ON telemetry_timeseries(run_id, time ASC);`,
  ];

  try {
    for (const q of queries) {
      await pool.query(q);
    }
    console.log('✅ PostgreSQL database schema verified/initialized.');
  } catch (err) {
    console.warn('⚠️ Warning: DB schema initialization notice:', err);
  }
}

