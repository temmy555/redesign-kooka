/**
 * Clears every booking transaction from the LOCAL development database so the
 * booking → payment → check-in → checkout flow can be tested from scratch.
 *
 * Kept: property, rooms, room types, rates, taxes, payment methods (bank and
 * QRIS), content, menu, staff and roles, audit history.
 * Removed: quotes, reservations, guests, stays and room allocations, folios,
 * payments, refunds, invoices/receipts, inventory holds, check-in captures,
 * cleaning/departure tasks, guest requests, pending booking emails. Room-charge
 * F&B orders tied to a folio are removed with it (TRUNCATE ... CASCADE).
 *
 * Usage: npm run db:reset:bookings -- --yes
 */
import { createDatabasePool } from "./lib/database-migrations.mjs";
import { loadLocalApplicationEnvironment } from "./lib/local-environment.mjs";

const BOOKING_TABLES = [
  "booking_quotes",
  "reservations",
  "guests",
  "folios",
  "payments",
  "refunds",
  "financial_documents",
  "inventory_claims",
  "room_unit_night_claims",
  "resource_claims",
  "cleaning_tasks",
  "departure_clearances",
  "damage_incidents",
  "guest_requests",
  "booking_amendments",
  "booking_lookup_sessions",
  "notification_messages",
  "reconciliation_exceptions",
];

function assertLocalDevelopment(environment) {
  if (environment.APP_ENV !== "development") {
    throw new Error(
      `Refused: APP_ENV is "${environment.APP_ENV ?? ""}". This reset only runs against the local development database.`,
    );
  }
  const url = new URL(environment.DATABASE_URL ?? "");
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)) {
    throw new Error(
      `Refused: DATABASE_URL points at ${url.hostname}, not this computer.`,
    );
  }
  return url.pathname.replace(/^\//u, "");
}

async function main() {
  if (!process.env.DATABASE_URL) loadLocalApplicationEnvironment();
  const databaseName = assertLocalDevelopment(process.env);
  if (!process.argv.includes("--yes")) {
    console.log(
      `This permanently deletes all bookings, stays, folios and payments in "${databaseName}".\nRun again with --yes to continue:  npm run db:reset:bookings -- --yes`,
    );
    process.exitCode = 1;
    return;
  }

  const pool = createDatabasePool(process.env.DATABASE_URL, 1);
  const client = await pool.connect();
  try {
    const before = await client.query(`
      SELECT
        (SELECT count(*)::int FROM reservations) AS reservations,
        (SELECT count(*)::int FROM payments) AS payments,
        (SELECT count(*)::int FROM room_stays) AS room_stays
    `);
    await client.query("BEGIN");
    await client.query(
      `TRUNCATE TABLE ${BOOKING_TABLES.join(", ")} RESTART IDENTITY CASCADE`,
    );
    // Pending booking e-mails/expiry jobs would otherwise fire for bookings
    // that no longer exist.
    await client.query(
      `DELETE FROM outbox_events WHERE status IN ('PENDING', 'PROCESSING')`,
    );
    await client.query(`
      UPDATE room_unit_states
      SET occupancy_status = 'VACANT',
          housekeeping_status = 'INSPECTED',
          serviceability_status = CASE
            WHEN serviceability_status = 'OUT_OF_ORDER' THEN serviceability_status
            ELSE 'IN_SERVICE'
          END,
          changed_at = now(),
          updated_at = now(),
          version = version + 1
    `);
    await client.query("COMMIT");
    console.log(
      `Cleared booking data in "${databaseName}":`,
      before.rows[0],
      "\nAll rooms are now vacant and ready (Siap). Rooms marked out of order stay out of order.",
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
