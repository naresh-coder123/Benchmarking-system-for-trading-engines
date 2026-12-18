import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query } from '../config/db.js';
import { generateToken } from '../middlewares/auth.middleware.js';

const SignupSchema = z.object({
  username: z.string().min(3).max(50),
  email: z.string().email().max(255),
  password: z.string().min(6),
  team_id: z.string().max(50).optional(),
});

const LoginSchema = z.object({
  username: z.string().min(1), // can be username or email
  password: z.string().min(1),
});

export async function handleSignup(req: Request, res: Response): Promise<void> {
  const parsed = SignupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input data' });
    return;
  }

  const { username, password } = parsed.data;
  const email = parsed.data.email.toLowerCase().trim();
  const team_id = (parsed.data.team_id || username).trim();

  try {
    // Check if user already exists
    const existing = await query(
      `SELECT id FROM users WHERE username = $1 OR email = $2`,
      [username, email]
    );

    if (existing.rows.length > 0) {
      res.status(409).json({ error: 'Username or email is already registered' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await query(
      `INSERT INTO users (username, email, password_hash, team_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       RETURNING id, username, email, team_id, created_at`,
      [username, email, passwordHash, team_id]
    );

    const newUser = result.rows[0];
    const token = generateToken(newUser);

    res.status(201).json({
      token,
      user: newUser,
    });
  } catch (err: any) {
    console.error('❌ Signup error:', err);
    res.status(500).json({ error: 'Internal server error while creating user' });
  }
}

export async function handleLogin(req: Request, res: Response): Promise<void> {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Username/email and password are required' });
    return;
  }

  const { username: identifier, password } = parsed.data;

  try {
    const result = await query(
      `SELECT id, username, email, password_hash, team_id, created_at
       FROM users
       WHERE username = $1 OR email = LOWER($1)`,
      [identifier.trim()]
    );

    if (result.rows.length === 0) {
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    const user = result.rows[0];
    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    const token = generateToken(user);
    const { password_hash, ...safeUser } = user;

    res.json({
      token,
      user: safeUser,
    });
  } catch (err: any) {
    console.error('❌ Login error:', err);
    res.status(500).json({ error: 'Internal server error while authenticating' });
  }
}

export async function handleGetMe(req: Request, res: Response): Promise<void> {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  try {
    const result = await query(
      `SELECT id, username, email, team_id, created_at
       FROM users
       WHERE id = $1`,
      [req.user.user_id]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({ user: result.rows[0] });
  } catch (err: any) {
    console.error('❌ GetMe error:', err);
    res.status(500).json({ error: 'Failed to retrieve user profile' });
  }
}

