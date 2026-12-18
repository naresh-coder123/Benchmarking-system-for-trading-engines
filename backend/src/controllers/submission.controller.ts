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
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Unauthorized: Please log in to view run details' });
    return;
  }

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
        error_msg,
        COALESCE(created_at, NOW()) as created_at,
        COALESCE(updated_at, NOW()) as updated_at
      FROM benchmark_runs
      WHERE run_id = $1 AND (user_id = $2 OR team_id = $3)`,
      [id, user.user_id, user.team_id]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Submission run not found' });
      return;
    }

    // Aggregate summary statistics from time-bucketed telemetry
    const summaryRes = await query(
      `WITH per_sec AS (
        SELECT
          date_trunc('second', time) AS bucket,
          SUM(tps)::float AS tps,
          AVG(p50_us)::float AS p50_us,
          AVG(p90_us)::float AS p90_us,
          MAX(p99_us)::float AS p99_us
        FROM telemetry_timeseries
        WHERE run_id = $1
        GROUP BY date_trunc('second', time)
      )
      SELECT
        COUNT(*)::int AS sample_count,
        COALESCE(MAX(tps), 0)::float AS peak_tps,
        COALESCE(AVG(tps), 0)::float AS avg_tps,
        COALESCE(MIN(p50_us), 0)::float AS min_p50_us,
        COALESCE(AVG(p50_us), 0)::float AS avg_p50_us,
        COALESCE(AVG(p90_us), 0)::float AS avg_p90_us,
        COALESCE(AVG(p99_us), 0)::float AS avg_p99_us,
        COALESCE(MAX(p99_us), 0)::float AS max_p99_us,
        COALESCE(EXTRACT(EPOCH FROM (MAX(bucket) - MIN(bucket))), 0)::float AS duration_sec
      FROM per_sec`,
      [id]
    );

    const run = result.rows[0];
    const summary = summaryRes.rows[0] || {
      sample_count: 0,
      peak_tps: 0,
      avg_tps: 0,
      min_p50_us: 0,
      avg_p50_us: 0,
      avg_p90_us: 0,
      avg_p99_us: 0,
      max_p99_us: 0,
      duration_sec: 0,
    };

    res.json({
      ...run,
      summary,
    });
  } catch (err: any) {
    console.error('❌ Failed to get submission details:', err);
    res.status(500).json({ error: 'Failed to retrieve run details' });
  }
}

export async function handleGetRunMetrics(req: Request, res: Response): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Unauthorized: Please log in to view run metrics' });
    return;
  }

  const { id } = req.params;
  if (!id) {
    res.status(400).json({ error: 'Missing run ID parameter' });
    return;
  }

  try {
    // Verify ownership before returning metrics
    const ownership = await query(
      `SELECT run_id FROM benchmark_runs WHERE run_id = $1 AND (user_id = $2 OR team_id = $3)`,
      [id, user.user_id, user.team_id]
    );

    if (ownership.rows.length === 0) {
      res.status(404).json({ error: 'Submission run not found' });
      return;
    }

    const isRaw = req.query.raw === 'true';

    const result = isRaw
      ? await query(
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
        )
      : await query(
          `SELECT 
            date_trunc('second', time) AS time,
            SUM(tps)::float AS tps,
            AVG(p50_us)::float AS p50_us,
            AVG(p90_us)::float AS p90_us,
            MAX(p99_us)::float AS p99_us
          FROM telemetry_timeseries
          WHERE run_id = $1
          GROUP BY date_trunc('second', time)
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
