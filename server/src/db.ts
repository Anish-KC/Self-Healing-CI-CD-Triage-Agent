import { Pool } from "pg";
import dotenv from "dotenv";
dotenv.config();

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS triage_runs (
      id SERIAL PRIMARY KEY,
      repo_owner TEXT NOT NULL,
      repo_name TEXT NOT NULL,
      pr_number INT,
      head_branch TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'RUNNING', -- RUNNING, AWAITING_APPROVAL, APPROVED, REJECTED, FAILED
      root_cause TEXT,
      target_file TEXT,
      proposed_content TEXT,
      test_output TEXT,
      attempts INT DEFAULT 0,
      fix_pr_url TEXT,
      traces JSONB DEFAULT '[]'::jsonb,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);
  console.log("✅ PostgreSQL tables ready");
}

export async function addTrace(runId: number, step: string, detail: string) {
  const entry = JSON.stringify([{ timestamp: new Date().toISOString(), step, detail }]);
  await pool.query(
    `UPDATE triage_runs SET traces = traces || $1::jsonb WHERE id = $2`,
    [entry, runId]
  );
}