import { Request, Response } from 'express';
import { redis } from '../config/redis.js';
import { query } from '../config/db.js';

interface LeaderboardEntry {
  rank: number;
  team_id: string;
  score: number;
  correctness: string;
  tps: number;
  p99_us: number;
  status: string;
}

export async function handleGetLeaderboard(_req: Request, res: Response): Promise<void> {
  try {
    // 1. Fetch Top 50 teams from Redis Sorted Set (highest score first)
    // zrevrange with WITHSCORES returns [member1, score1, member2, score2, ...]
    const zList = await redis.zrevrange('leaderboard:scores', 0, 49, 'WITHSCORES');

    if (!zList || zList.length === 0) {
      res.json([]);
      return;
    }

    const teamEntries: { team_id: string; score: number }[] = [];
    for (let i = 0; i < zList.length; i += 2) {
      teamEntries.push({
        team_id: zList[i],
        score: parseFloat(zList[i + 1]),
      });
    }

    // 2. Fetch cached detail payloads for all teams in 1 batch round-trip
    const detailKeys = teamEntries.map((t) => `team:details:${t.team_id}`);
    const rawDetails = await redis.mget(...detailKeys);

    // 3. Assemble response objects
    const entries: LeaderboardEntry[] = [];

    for (let i = 0; i < teamEntries.length; i++) {
      const { team_id, score } = teamEntries[i];
      let details: any = null;

      if (rawDetails[i]) {
        try {
          details = JSON.parse(rawDetails[i] as string);
        } catch {
          details = null;
        }
      }

      // Fallback: If not cached in Redis yet, query Postgres & backfill cache
      if (!details) {
        try {
          const pgRes = await query(
            `SELECT status, correctness, final_tps::float as final_tps, p99_us::float as p99_us
             FROM benchmark_runs
             WHERE team_id = $1
             ORDER BY final_score DESC
             LIMIT 1`,
            [team_id]
          );

          if (pgRes.rows.length > 0) {
            const row = pgRes.rows[0];
            details = {
              status: row.status,
              correctness: row.correctness,
              final_tps: row.final_tps,
              p99_us: row.p99_us,
              final_score: score,
              team_id,
            };
            await redis.set(`team:details:${team_id}`, JSON.stringify(details)).catch(() => {});
          }
        } catch {
          // Ignore fallback query failure
        }
      }

      entries.push({
        rank: i + 1,
        team_id,
        score,
        correctness: details?.correctness || 'PASS',
        status: details?.status || 'COMPLETED',
        tps: details?.final_tps || 0,
        p99_us: details?.p99_us || 0,
      });
    }

    res.json(entries);
  } catch (err: any) {
    console.error('❌ Failed to fetch leaderboard from Redis/DB:', err);
    res.status(500).json({ error: 'Failed to retrieve leaderboard rankings' });
  }
}

