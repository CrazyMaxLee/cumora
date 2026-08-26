import { createHash, timingSafeEqual } from 'node:crypto'
import { env } from './env.js'
import { pool } from './db/pool.js'

const LOCAL_ADMIN_ID = 'yetone'

function normalizedEmail(value: string): string {
  return value.trim().toLowerCase()
}

/** Local password sign-in is deliberately opt-in: both values must be set. */
export function localAdminEnabled(): boolean {
  return Boolean(env.LOCAL_ADMIN_EMAIL && env.LOCAL_ADMIN_PASSWORD)
}

/**
 * Converts the seeded demo owner into the explicitly configured intranet
 * administrator. This avoids exposing generic account registration while
 * preserving the seeded workspace and its membership.
 */
export async function ensureLocalAdmin(): Promise<void> {
  if (!localAdminEnabled()) return
  const email = normalizedEmail(env.LOCAL_ADMIN_EMAIL)
  await pool.query(
    `UPDATE users
        SET email = $1,
            display_name = $2,
            email_verified_at = COALESCE(email_verified_at, NOW()),
            is_admin = TRUE
      WHERE id = $3`,
    [email, env.LOCAL_ADMIN_DISPLAY_NAME || 'Local Administrator', LOCAL_ADMIN_ID],
  )
}

/** Returns the local bootstrap user only after a constant-time secret check. */
export async function authenticateLocalAdmin(email: string, password: string): Promise<{
  id: string; email: string; displayName: string; companyId: string | null
} | null> {
  if (!localAdminEnabled()) return null
  const configuredEmail = normalizedEmail(env.LOCAL_ADMIN_EMAIL)
  const emailMatches = normalizedEmail(email) === configuredEmail
  const actual = createHash('sha256').update(password).digest()
  const expected = createHash('sha256').update(env.LOCAL_ADMIN_PASSWORD).digest()
  const passwordMatches = timingSafeEqual(actual, expected)
  if (!emailMatches || !passwordMatches) return null

  const { rows } = await pool.query<{
    id: string; email: string; display_name: string; company_id: string | null
  }>(
    `SELECT u.id, u.email, u.display_name, cm.company_id
       FROM users u
       LEFT JOIN company_members cm ON cm.user_id = u.id
      WHERE u.id = $1
      ORDER BY cm.joined_at ASC NULLS LAST
      LIMIT 1`,
    [LOCAL_ADMIN_ID],
  )
  const user = rows[0]
  if (!user) return null
  return { id: user.id, email: user.email, displayName: user.display_name, companyId: user.company_id }
}
