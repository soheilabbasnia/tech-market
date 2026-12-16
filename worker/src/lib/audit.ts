/**
 * Writes an entry to the `audit_logs` table using parameterized `.bind()`.
 */
export async function logAudit(
  db: D1Database,
  actor: string,
  action: string,
  details?: Record<string, unknown> | string
): Promise<void> {
  const serializedDetails =
    details === undefined
      ? null
      : typeof details === 'string'
        ? details
        : JSON.stringify(details);

  await db
    .prepare('INSERT INTO audit_logs (actor, action, details) VALUES (?, ?, ?)')
    .bind(actor, action, serializedDetails)
    .run();
}
