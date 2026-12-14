import "server-only";

import { notificationMessages } from "../../db/schema";
import type { IdempotencyTransaction } from "../../platform/idempotency";
import { enqueueOutboxEvent } from "../../platform/outbox";

export async function queueBookingEmail(
  tx: IdempotencyTransaction,
  input: {
    propertyId: string;
    reservationId: string;
    recipient: string;
    subject: string;
    body: string;
    html: string;
    emailType: "BOOKING_CREATED" | "BOOKING_CONFIRMED";
    key: string;
  },
) {
  if (!input.recipient) return;
  const [message] = await tx
    .insert(notificationMessages)
    .values({
      propertyId: input.propertyId,
      reservationId: input.reservationId,
      channel: "EMAIL",
      recipient: input.recipient,
      status: "QUEUED",
      renderedSubject: input.subject,
      renderedBody: input.body,
      scheduledAt: new Date(),
      idempotencyKey: input.key,
    })
    .onConflictDoNothing({ target: notificationMessages.idempotencyKey })
    .returning({ id: notificationMessages.id });
  // Confirmation is intentionally reservation-scoped. If a payment is voided
  // and verified again later, the business transaction must still succeed
  // without sending the same customer confirmation twice.
  if (!message) return;
  await enqueueOutboxEvent(
    {
      topic: "notification.email",
      aggregateType: "notification_message",
      aggregateId: message.id,
      payload: {
        messageId: message.id,
        to: input.recipient,
        subject: input.subject,
        text: input.body,
        html: input.html,
        customerEmailType: input.emailType,
      },
    },
    tx,
  );
}
