import { Request, Response } from 'express';
import { z } from 'zod';
import { query } from '../config/db.js';

const ORCHESTRATOR_URL = process.env.ORCHESTRATOR_URL || 'http://localhost:50052';

const SubmitSchema = z.object({
  team_id: z.string().optional(),
  image: z.string().optional(),
});

function normalizeDockerImage(raw?: string): string {
  let s = (raw || '').trim();
  if (!s) return 'mock-exchange:latest';

  if (s.toLowerCase().startsWith('docker pull ')) {
    s = s.slice('docker pull '.length).trim();
  }

  if (s.startsWith('http://') || s.startsWith('https://')) {
    try {
      const u = new URL(s);
      if (u.host.toLowerCase().includes('hub.docker.com')) {
        const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/');
        if (parts.length >= 3 && parts[0] === 'r') {
          s = `${parts[1]}/${parts[2]}`;
        } else if (parts.length >= 2 && parts[0] === '_') {
          s = parts[1];
        }
      }
    } catch {
      // Keep original string if URL parsing fails
    }
  }

  if (!s.includes('@')) {
    const lastSlash = s.lastIndexOf('/');
    const afterSlash = lastSlash >= 0 ? s.slice(lastSlash + 1) : s;
    if (!afterSlash.includes(':')) {
      s = `${s}:latest`;
    }
  }

  return s;
}

export async function handleSubmit(req: Request, res: Response): Promise<void> {
  const parsed = SubmitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid submission payload' });
    return;
  }

  const user = req.user;
  let teamId = (parsed.data.team_id || user?.team_id || 'anonymous').trim();
  let image = normalizeDockerImage(parsed.data.image);

  let runId: string = '';

  try {
    // 1. Insert preliminary record into PostgreSQL, letting DB sequence generate the run_id
    const dbRes = await query(
      `INSERT INTO benchmark_runs (user_id, team_id, image, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'PENDING', NOW(), NOW())
       RETURNING run_id`,
      [user ? user.user_id : null, teamId, image]
    );

    runId = dbRes.rows[0]?.run_id;
  } catch (dbErr) {
    console.warn('⚠️ DB insert failed, falling back to timestamp ID:', dbErr);
    runId = `run-${Date.now().toString(36)}`;
  }

  // 2. Dispatch to the Go Orchestrator Daemon on :50052
  try {
    const orchRes = await fetch(`${ORCHESTRATOR_URL}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        team_id: teamId,
        image: image,
        submit_id: runId,
      }),
    });

    if (!orchRes.ok) {
      const errText = await orchRes.text();
      throw new Error(`Orchestrator error (${orchRes.status}): ${errText}`);
    }

    const orchData = (await orchRes.json()) as { run_id: string; expose_port: number };

    res.status(202).json({
      run_id: runId,
      expose_port: orchData.expose_port,
      status: 'run created',
    });
  } catch (err: any) {
    console.error('❌ Failed to dispatch run to orchestrator:', err.message);

    // Update DB status to FAILED
    await query(
      `UPDATE benchmark_runs SET status = 'FAILED', error_msg = $1, updated_at = NOW() WHERE run_id = $2`,
      [err.message || 'Failed to dispatch to engine orchestrator', runId]
    ).catch(() => {});

    res.status(502).json({
      error: 'Failed to contact benchmark orchestrator daemon',
      run_id: runId,
      details: err.message,
    });
  }
}

