import { Request, Response } from 'express';
import { query } from '../config/db.js';

export async function handleGetSubmissions(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Unauthorized: Please log in to view your submissions' });
    return;
  }

  try {
    const result = await query(
      `SELECT 
        run_id, 
        team_id, 
        COALESCE(image, 'mock-exchange:latest') as image, 
        status, 
        COALESCE(correctness, 'PENDING') as correctness, 
        COALESCE(final_score, 0.0)::float as final_score, 
        COALESCE(final_tps, 0.0)::float as final_tps, 
        COALESCE(p99_us, 0.0)::float as p99_us, 
        COALESCE(created_at, NOW()) as created_at
      FROM benchmark_runs
      WHERE user_id = $1 OR team_id = $2
      ORDER BY created_at DESC
      LIMIT 100`,
      [user.user_id, user.team_id]
    );

    res.json(result.rows);
  } catch (err: any) {
    console.error('❌ Failed to fetch user submissions:', err);
    res.status(500).json({ error: 'Failed to retrieve submission history' });
  }
}

export async function handleGetSubmissionDetails(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  if (!id) {
    res.status(400).json({ error: 'Missing run ID parameter' });
    return;
  }

  try {
    const result = await query(
      `SELECT 
        run_id, 
        team_id, 
        COALESCE(image, 'mock-exchange:latest') as image, 
        status, 
        COALESCE(correctness, 'PENDING') as correctness, 
        COALESCE(final_score, 0.0)::float as final_score, 
        COALESCE(final_tps, 0.0)::float as final_tps, 
        COALESCE(p99_us, 0.0)::float as p99_us, 
        COALESCE(created_at, NOW()) as created_at
      FROM benchmark_runs
      WHERE run_id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Submission run not found' });
      return;
    }

    res.json(result.rows[0]);
  } catch (err: any) {
    console.error('❌ Failed to get submission details:', err);
    res.status(500).json({ error: 'Failed to retrieve run details' });
  }
}

export async function handleGetRunMetrics(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  if (!id) {
    res.status(400).json({ error: 'Missing run ID parameter' });
    return;
  }

  try {
    const result = await query(
      `SELECT 
        time, 
        tps::float, 
        p50_us::float, 
        p90_us::float, 
        p99_us::float
      FROM telemetry_timeseries
      WHERE run_id = $1
      ORDER BY time ASC`,
      [id]
    );

    res.json(result.rows);
  } catch (err: any) {
    console.error(`❌ Failed to fetch timeseries metrics for run ${id}:`, err);
    res.status(500).json({ error: 'Failed to retrieve run metrics' });
  }
}

export async function handleGetStatus(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  if (!id) {
    res.status(400).json({ error: 'Missing run ID parameter' });
    return;
  }

  try {
    const result = await query(
      `SELECT run_id as id, status FROM benchmark_runs WHERE run_id = $1`,
      [id]
    );

    if (result.rows.length > 0) {
      res.json(result.rows[0]);
    } else {
      res.json({ id, status: 'pending' });
    }
  } catch (err) {
    res.json({ id, status: 'pending' });
  }
}

