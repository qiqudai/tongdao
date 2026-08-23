import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';

import { ApplicationConfigService } from '../config/application-config';
import { buildMerchantMd5CallbackPayload, MerchantMd5CallbackPayload } from '../core/merchant-md5-callback';
import { merchantCredentialAssociatedData } from '../core/merchant-credential-envelope';
import { resolvePublicHttpsEndpoint } from '../core/network-address';
import { decryptSecret } from '../core/secret-envelope';
import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';
import { MerchantNotificationHttpClient, MerchantNotificationHttpResult } from './merchant-notification-http-client';

export const maximumAutomaticMerchantNotificationAttempts = 53;

type NotificationScheduleState = 'pending' | 'inflight' | 'delivered' | 'failed' | 'stopped';
type NotificationTriggerType = 'automatic' | 'manual';

interface NotificationWorkRow {
  amount_fen: string;
  app_id: string;
  automatic_attempt_count: number;
  merchant_id: string;
  merchant_no: string;
  merchant_order_no: string;
  order_id: string;
  product_code: string;
  signing_key_ciphertext: Buffer | null;
  signing_key_encryption_key_id: string | null;
  signing_key_iv: Buffer | null;
  signing_key_tag: Buffer | null;
  state: NotificationScheduleState;
  notify_url: string;
}

interface ExpiredScheduleRow {
  automatic_attempt_count: number;
  inflight_attempt_id: string;
  inflight_resume_next_attempt_at: Date | null;
  inflight_resume_state: Exclude<NotificationScheduleState, 'inflight'>;
  last_attempt_started_at: Date | null;
  order_id: string;
  trigger_type: NotificationTriggerType;
}

interface ClaimedMerchantNotification {
  attemptId: string;
  automaticAttemptNo: number | null;
  leaseToken: string;
  orderId: string;
  payload: MerchantMd5CallbackPayload;
  triggerType: NotificationTriggerType;
  targetUrl: string;
}

type AutomaticClaimResult = ClaimedMerchantNotification | 'deferred' | undefined;

interface DispatchFinalization {
  notificationStatus: Exclude<NotificationScheduleState, 'inflight'>;
  responseStatus?: number;
}

class NotificationPreparationError extends Error {
  constructor(
    readonly code: string,
    readonly safeMessage: string,
  ) {
    super(code);
    this.name = 'NotificationPreparationError';
  }
}

function assertSafeFen(value: string): number {
  const amountFen = Number(value);
  if (!Number.isSafeInteger(amountFen) || amountFen <= 0) {
    throw new NotificationPreparationError('amount_invalid', 'Merchant notification order amount is invalid.');
  }
  return amountFen;
}

/**
 * Attempt 1 is made immediately.  The values below are delays after attempts
 * 1..6; all remaining retries are hourly.  That yields 53 total attempts in
 * the first 48 hours, as confirmed for the operating policy.
 */
export function merchantNotificationRetryDelaySecondsAfterAttempt(attemptNo: number): number | undefined {
  if (!Number.isInteger(attemptNo) || attemptNo < 1 || attemptNo >= maximumAutomaticMerchantNotificationAttempts) {
    return undefined;
  }
  return [60, 120, 300, 600, 1_800, 3_600][attemptNo - 1] ?? 3_600;
}

function nextAutomaticAttemptAt(startedAt: Date, attemptNo: number, now = new Date()): Date | undefined {
  const delaySeconds = merchantNotificationRetryDelaySecondsAfterAttempt(attemptNo);
  if (delaySeconds === undefined) return undefined;
  return new Date(Math.max(startedAt.getTime() + delaySeconds * 1_000, now.getTime()));
}

function statusFromSchedule(state: Exclude<NotificationScheduleState, 'inflight'>): 'pending' | 'delivered' | 'failed' | 'stopped' {
  return state === 'pending' ? 'pending' : state;
}

@Injectable()
export class MerchantNotificationService {
  private readonly httpClient: MerchantNotificationHttpClient;

  constructor(
    private readonly config: ApplicationConfigService,
    private readonly postgres: PostgresService,
    @Optional() httpClient?: MerchantNotificationHttpClient,
  ) {
    this.httpClient = httpClient ?? new MerchantNotificationHttpClient(config.value.merchantNotification.timeoutMs);
  }

  async runDueBatch(limit = this.config.value.merchantNotification.batchSize): Promise<{
    attempted: number;
    delivered: number;
    failed: number;
  }> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException({ code: 'INVALID_MERCHANT_NOTIFICATION_BATCH_SIZE' });
    }

    await this.recoverExpiredLeases(limit);
    let attempted = 0;
    let delivered = 0;
    let failed = 0;
    // A malformed historical credential must be retried safely, but must not
    // make an otherwise healthy delivery behind it wait for the next worker
    // poll.  Bound deferred scans so a large amount of corrupt data cannot
    // monopolize a worker tick.
    let deferred = 0;
    const maximumDeferredScans = Math.max(100, limit * 4);
    while (attempted < limit && deferred < maximumDeferredScans) {
      const claimed = await this.claimAutomaticAttempt();
      if (!claimed) break;
      if (claimed === 'deferred') {
        deferred += 1;
        continue;
      }
      attempted += 1;
      const result = await this.httpClient.dispatch({ payload: claimed.payload, targetUrl: claimed.targetUrl });
      const finalized = await this.finalizeAutomaticAttempt(claimed, result);
      if (finalized.notificationStatus === 'delivered') delivered += 1;
      if (finalized.notificationStatus === 'failed') failed += 1;
    }
    return { attempted, delivered, failed };
  }

  async updateTarget(
    input: { orderId: string; targetUrl: string },
    context: { actorUserId: string; requestId: string; sourceIp?: string },
  ): Promise<{ notificationStatus: string; orderId: string; updatedAt: string }> {
    await this.assertTargetIsAllowed(input.targetUrl);
    return this.postgres.transaction(async (transaction) => {
      const rows = await transaction.query<{
        notification_status: string;
        order_id: string;
      }>(`
        SELECT payment_order.id AS order_id, payment_order.notification_status
        FROM payment_order
        INNER JOIN merchant_notification_schedule
          ON merchant_notification_schedule.order_id = payment_order.id
        WHERE payment_order.id = $1::uuid AND payment_order.order_status = 'paid'
        FOR UPDATE OF payment_order, merchant_notification_schedule
      `, [input.orderId]);
      const order = rows[0];
      if (!order) throw new NotFoundException({ code: 'MANAGE_NOTIFICATION_ORDER_NOT_FOUND' });
      const updatedAt = new Date();
      await transaction.query(`
        UPDATE payment_order
        SET notify_url = $2::varchar, updated_at = $3
        WHERE id = $1::uuid
      `, [input.orderId, input.targetUrl, updatedAt]);
      await transaction.query(`
        INSERT INTO order_event (
          id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
        )
        SELECT $1::uuid, payment_order.id, payment_order.merchant_id,
               'merchant_notification_target_updated', payment_order.order_status,
               payment_order.order_status, 'manage_console',
               jsonb_build_object('schemaVersion', 1, 'targetChanged', true), $2
        FROM payment_order
        WHERE payment_order.id = $3::uuid
      `, [uuidv7(), updatedAt, input.orderId]);
      await transaction.query(`
        INSERT INTO audit_event (
          id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id,
          source_ip, after_summary, occurred_at
        )
        SELECT $1::uuid, $2::uuid, $3::integer, payment_order.merchant_id,
               'payment_order.notification_target_updated', 'payment_order', payment_order.id,
               $4::inet, jsonb_build_object('targetChanged', true), $5
        FROM payment_order
        WHERE payment_order.id = $6::uuid
      `, [uuidv7(), context.requestId, context.actorUserId, context.sourceIp ?? null, updatedAt, input.orderId]);
      return { notificationStatus: order.notification_status, orderId: order.order_id, updatedAt: updatedAt.toISOString() };
    });
  }

  async dispatchManual(
    input: { orderId: string },
    context: { actorUserId: string; requestId: string; sourceIp?: string },
  ): Promise<DispatchFinalization & { orderId: string }> {
    await this.recoverExpiredLeases(1);
    const claimed = await this.claimManualAttempt(input.orderId, context);
    const result = await this.httpClient.dispatch({ payload: claimed.payload, targetUrl: claimed.targetUrl });
    const finalized = await this.finalizeManualAttempt(claimed, result);
    return { orderId: input.orderId, ...finalized };
  }

  private async recoverExpiredLeases(limit: number): Promise<void> {
    await this.postgres.transaction(async (transaction) => {
      const rows = await transaction.query<ExpiredScheduleRow>(`
        SELECT schedule.order_id, schedule.automatic_attempt_count, schedule.inflight_attempt_id,
               schedule.inflight_resume_state, schedule.inflight_resume_next_attempt_at,
               schedule.last_attempt_started_at, attempt.trigger_type
        FROM merchant_notification_schedule AS schedule
        INNER JOIN merchant_notification_attempt AS attempt ON attempt.id = schedule.inflight_attempt_id
        WHERE schedule.state = 'inflight' AND schedule.lease_expires_at <= now()
        ORDER BY schedule.lease_expires_at ASC, schedule.order_id ASC
        FOR UPDATE OF schedule SKIP LOCKED
        LIMIT $1
      `, [limit]);
      for (const row of rows) {
        await transaction.query(`
          INSERT INTO merchant_notification_attempt_result (
            id, attempt_id, outcome, response_status, failure_code, failure_safe, completed_at
          ) VALUES ($1::uuid, $2::uuid, 'failed', NULL, 'lease_expired',
                    'Merchant notification worker lease expired before an outcome was recorded.', now())
          ON CONFLICT (attempt_id) DO NOTHING
        `, [uuidv7(), row.inflight_attempt_id]);

        const automatic = row.trigger_type === 'automatic';
        const retryAt = automatic && row.last_attempt_started_at
          ? nextAutomaticAttemptAt(row.last_attempt_started_at, row.automatic_attempt_count)
          : row.inflight_resume_next_attempt_at;
        const nextState: Exclude<NotificationScheduleState, 'inflight'> = automatic
          ? (retryAt ? 'pending' : 'failed')
          : row.inflight_resume_state;
        await transaction.query(`
          UPDATE merchant_notification_schedule
          SET state = $2::varchar,
              next_attempt_at = $3,
              lease_token = NULL,
              lease_expires_at = NULL,
              inflight_attempt_id = NULL,
              inflight_resume_state = NULL,
              inflight_resume_next_attempt_at = NULL,
              last_error_code = 'lease_expired',
              last_error_safe = 'Merchant notification worker lease expired before an outcome was recorded.',
              ${nextState === 'failed' ? 'stopped_at = NULL,' : ''}
              updated_at = now()
          WHERE order_id = $1::uuid
        `, [row.order_id, nextState, retryAt ?? null]);
        if (nextState === 'failed') {
          await this.markPaymentNotificationFailed(transaction, row.order_id, 'merchant_notification_attempts_exhausted');
        }
      }
    });
  }

  private async claimAutomaticAttempt(): Promise<AutomaticClaimResult> {
    return this.postgres.transaction(async (transaction) => {
      const rows = await transaction.query<NotificationWorkRow>(`
        SELECT schedule.order_id, schedule.merchant_id, schedule.app_id, schedule.state,
               schedule.automatic_attempt_count, payment_order.amount_fen, payment_order.merchant_order_no,
               payment_order.product_code, payment_order.notify_url, merchant.merchant_no,
               merchant_app.signing_key_ciphertext, merchant_app.signing_key_iv,
               merchant_app.signing_key_tag, merchant_app.signing_key_encryption_key_id
        FROM merchant_notification_schedule AS schedule
        INNER JOIN payment_order ON payment_order.id = schedule.order_id
        INNER JOIN merchant ON merchant.id = schedule.merchant_id
        INNER JOIN merchant_app ON merchant_app.id = schedule.app_id
        WHERE schedule.state = 'pending'
          AND schedule.next_attempt_at <= now()
          AND schedule.automatic_attempt_count < $1
          AND payment_order.order_status = 'paid'
        ORDER BY schedule.next_attempt_at ASC, schedule.order_id ASC
        FOR UPDATE OF schedule SKIP LOCKED
        LIMIT 1
      `, [maximumAutomaticMerchantNotificationAttempts]);
      const row = rows[0];
      if (!row) return undefined;
      let payload: MerchantMd5CallbackPayload;
      try {
        payload = this.buildPayload(row);
      } catch (error) {
        await this.deferPreparationFailure(transaction, row.order_id, error);
        return 'deferred';
      }
      const attemptId = uuidv7();
      const leaseToken = uuidv7();
      const startedAt = new Date();
      const automaticAttemptNo = row.automatic_attempt_count + 1;
      await transaction.query(`
        INSERT INTO merchant_notification_attempt (
          id, order_id, merchant_id, app_id, trigger_type, automatic_attempt_no, target_url,
          payload_sha256, actor_user_id, request_id, started_at
        ) VALUES ($1::uuid, $2::uuid, $3::integer, $4::uuid, 'automatic', $5::integer, $6::varchar,
                  $7::char(64), NULL, NULL, $8)
      `, [
        attemptId,
        row.order_id,
        row.merchant_id,
        row.app_id,
        automaticAttemptNo,
        row.notify_url,
        payload.payloadSha256,
        startedAt,
      ]);
      await transaction.query(`
        UPDATE merchant_notification_schedule
        SET state = 'inflight', automatic_attempt_count = $2::integer,
            next_attempt_at = NULL, lease_token = $3::uuid,
            lease_expires_at = $4::timestamptz + ($5::integer * interval '1 second'),
            inflight_attempt_id = $6::uuid, inflight_resume_state = 'pending',
            inflight_resume_next_attempt_at = NULL, last_attempt_started_at = $4,
            last_error_code = NULL, last_error_safe = NULL, updated_at = $4
        WHERE order_id = $1::uuid AND state = 'pending'
      `, [
        row.order_id,
        automaticAttemptNo,
        leaseToken,
        startedAt,
        this.config.value.merchantNotification.leaseSeconds,
        attemptId,
      ]);
      return {
        attemptId,
        automaticAttemptNo,
        leaseToken,
        orderId: row.order_id,
        payload,
        targetUrl: row.notify_url,
        triggerType: 'automatic',
      };
    });
  }

  private async claimManualAttempt(
    orderId: string,
    context: { actorUserId: string; requestId: string; sourceIp?: string },
  ): Promise<ClaimedMerchantNotification> {
    return this.postgres.transaction(async (transaction) => {
      const rows = await transaction.query<NotificationWorkRow & { next_attempt_at: Date | null }>(`
        SELECT schedule.order_id, schedule.merchant_id, schedule.app_id, schedule.state,
               schedule.automatic_attempt_count, schedule.next_attempt_at, payment_order.amount_fen,
               payment_order.merchant_order_no, payment_order.product_code, payment_order.notify_url,
               merchant.merchant_no, merchant_app.signing_key_ciphertext, merchant_app.signing_key_iv,
               merchant_app.signing_key_tag, merchant_app.signing_key_encryption_key_id
        FROM merchant_notification_schedule AS schedule
        INNER JOIN payment_order ON payment_order.id = schedule.order_id
        INNER JOIN merchant ON merchant.id = schedule.merchant_id
        INNER JOIN merchant_app ON merchant_app.id = schedule.app_id
        WHERE schedule.order_id = $1::uuid AND payment_order.order_status = 'paid'
        FOR UPDATE OF schedule
      `, [orderId]);
      const row = rows[0];
      if (!row) throw new NotFoundException({ code: 'MANAGE_NOTIFICATION_ORDER_NOT_FOUND' });
      if (row.state === 'inflight') {
        throw new ConflictException({ code: 'MERCHANT_NOTIFICATION_DELIVERY_IN_PROGRESS' });
      }
      let payload: MerchantMd5CallbackPayload;
      try {
        payload = this.buildPayload(row);
      } catch (error) {
        throw this.preparationException(error);
      }
      const attemptId = uuidv7();
      const leaseToken = uuidv7();
      const startedAt = new Date();
      await transaction.query(`
        INSERT INTO merchant_notification_attempt (
          id, order_id, merchant_id, app_id, trigger_type, automatic_attempt_no, target_url,
          payload_sha256, actor_user_id, request_id, started_at
        ) VALUES ($1::uuid, $2::uuid, $3::integer, $4::uuid, 'manual', NULL, $5::varchar,
                  $6::char(64), $7::integer, $8::uuid, $9)
      `, [
        attemptId,
        row.order_id,
        row.merchant_id,
        row.app_id,
        row.notify_url,
        payload.payloadSha256,
        context.actorUserId,
        context.requestId,
        startedAt,
      ]);
      await transaction.query(`
        UPDATE merchant_notification_schedule
        SET state = 'inflight', next_attempt_at = NULL, lease_token = $2::uuid,
            lease_expires_at = $3::timestamptz + ($4::integer * interval '1 second'),
            inflight_attempt_id = $5::uuid, inflight_resume_state = $6::varchar,
            inflight_resume_next_attempt_at = $7, last_attempt_started_at = $3,
            updated_at = $3
        WHERE order_id = $1::uuid
      `, [
        row.order_id,
        leaseToken,
        startedAt,
        this.config.value.merchantNotification.leaseSeconds,
        attemptId,
        row.state,
        row.next_attempt_at,
      ]);
      await transaction.query(`
        INSERT INTO audit_event (
          id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id,
          source_ip, after_summary, occurred_at
        ) VALUES (
          $1::uuid, $2::uuid, $3::integer, $4::integer,
          'payment_order.merchant_notification_manual_requested', 'payment_order', $5::uuid,
          $6::inet, jsonb_build_object('automaticAttemptCount', $7::integer), $8
        )
      `, [
        uuidv7(),
        context.requestId,
        context.actorUserId,
        row.merchant_id,
        row.order_id,
        context.sourceIp ?? null,
        row.automatic_attempt_count,
        startedAt,
      ]);
      return {
        attemptId,
        automaticAttemptNo: null,
        leaseToken,
        orderId: row.order_id,
        payload,
        targetUrl: row.notify_url,
        triggerType: 'manual',
      };
    });
  }

  private async finalizeAutomaticAttempt(
    claimed: ClaimedMerchantNotification,
    result: MerchantNotificationHttpResult,
  ): Promise<DispatchFinalization> {
    return this.postgres.transaction(async (transaction) => {
      await this.recordAttemptResult(transaction, claimed.attemptId, result);
      const rows = await transaction.query<{ automatic_attempt_count: number; last_attempt_started_at: Date | null }>(`
        SELECT automatic_attempt_count, last_attempt_started_at
        FROM merchant_notification_schedule
        WHERE order_id = $1::uuid AND state = 'inflight'
          AND inflight_attempt_id = $2::uuid AND lease_token = $3::uuid
        FOR UPDATE
      `, [claimed.orderId, claimed.attemptId, claimed.leaseToken]);
      const schedule = rows[0];
      if (!schedule) return this.readFinalization(transaction, claimed.orderId, result);
      if (result.ok) {
        await this.markDelivered(transaction, claimed.orderId, claimed.attemptId);
        return { notificationStatus: 'delivered', responseStatus: result.responseStatus };
      }
      const nextAt = schedule.last_attempt_started_at
        ? nextAutomaticAttemptAt(schedule.last_attempt_started_at, schedule.automatic_attempt_count)
        : undefined;
      if (nextAt) {
        await transaction.query(`
          UPDATE merchant_notification_schedule
          SET state = 'pending', next_attempt_at = $2,
              lease_token = NULL, lease_expires_at = NULL, inflight_attempt_id = NULL,
              inflight_resume_state = NULL, inflight_resume_next_attempt_at = NULL,
              last_error_code = $3::varchar, last_error_safe = $4::varchar, updated_at = now()
          WHERE order_id = $1::uuid
        `, [claimed.orderId, nextAt, result.errorCode, result.errorSafe]);
        return { notificationStatus: 'pending', ...(result.responseStatus === undefined ? {} : { responseStatus: result.responseStatus }) };
      }
      await transaction.query(`
        UPDATE merchant_notification_schedule
        SET state = 'failed', next_attempt_at = NULL,
            lease_token = NULL, lease_expires_at = NULL, inflight_attempt_id = NULL,
            inflight_resume_state = NULL, inflight_resume_next_attempt_at = NULL,
            last_error_code = $2::varchar, last_error_safe = $3::varchar, updated_at = now()
        WHERE order_id = $1::uuid
      `, [claimed.orderId, result.errorCode, result.errorSafe]);
      await this.markPaymentNotificationFailed(transaction, claimed.orderId, 'merchant_notification_attempts_exhausted');
      return { notificationStatus: 'failed', ...(result.responseStatus === undefined ? {} : { responseStatus: result.responseStatus }) };
    });
  }

  private async finalizeManualAttempt(
    claimed: ClaimedMerchantNotification,
    result: MerchantNotificationHttpResult,
  ): Promise<DispatchFinalization> {
    return this.postgres.transaction(async (transaction) => {
      await this.recordAttemptResult(transaction, claimed.attemptId, result);
      const rows = await transaction.query<{
        inflight_resume_next_attempt_at: Date | null;
        inflight_resume_state: Exclude<NotificationScheduleState, 'inflight'>;
      }>(`
        SELECT inflight_resume_state, inflight_resume_next_attempt_at
        FROM merchant_notification_schedule
        WHERE order_id = $1::uuid AND state = 'inflight'
          AND inflight_attempt_id = $2::uuid AND lease_token = $3::uuid
        FOR UPDATE
      `, [claimed.orderId, claimed.attemptId, claimed.leaseToken]);
      const schedule = rows[0];
      if (!schedule) return this.readFinalization(transaction, claimed.orderId, result);
      if (result.ok) {
        await this.markDelivered(transaction, claimed.orderId, claimed.attemptId);
        return { notificationStatus: 'delivered', responseStatus: result.responseStatus };
      }
      await transaction.query(`
        UPDATE merchant_notification_schedule
        SET state = $2::varchar, next_attempt_at = $3,
            lease_token = NULL, lease_expires_at = NULL, inflight_attempt_id = NULL,
            inflight_resume_state = NULL, inflight_resume_next_attempt_at = NULL,
            last_error_code = $4::varchar, last_error_safe = $5::varchar, updated_at = now()
        WHERE order_id = $1::uuid
      `, [
        claimed.orderId,
        schedule.inflight_resume_state,
        schedule.inflight_resume_next_attempt_at,
        result.errorCode,
        result.errorSafe,
      ]);
      return {
        notificationStatus: statusFromSchedule(schedule.inflight_resume_state),
        ...(result.responseStatus === undefined ? {} : { responseStatus: result.responseStatus }),
      };
    });
  }

  private async recordAttemptResult(
    transaction: PostgresTransaction,
    attemptId: string,
    result: MerchantNotificationHttpResult,
  ): Promise<void> {
    if (result.ok) {
      await transaction.query(`
        INSERT INTO merchant_notification_attempt_result (
          id, attempt_id, outcome, response_status, failure_code, failure_safe, completed_at
        ) VALUES ($1::uuid, $2::uuid, 'delivered', $3::smallint, NULL, NULL, now())
        ON CONFLICT (attempt_id) DO NOTHING
      `, [uuidv7(), attemptId, result.responseStatus]);
      return;
    }
    await transaction.query(`
      INSERT INTO merchant_notification_attempt_result (
        id, attempt_id, outcome, response_status, failure_code, failure_safe, completed_at
      ) VALUES ($1::uuid, $2::uuid, 'failed', $3::smallint, $4::varchar, $5::varchar, now())
      ON CONFLICT (attempt_id) DO NOTHING
    `, [uuidv7(), attemptId, result.responseStatus ?? null, result.errorCode, result.errorSafe]);
  }

  private async markDelivered(
    transaction: PostgresTransaction,
    orderId: string,
    attemptId: string,
  ): Promise<void> {
    const deliveredAt = new Date();
    await transaction.query(`
      UPDATE merchant_notification_schedule
      SET state = 'delivered', next_attempt_at = NULL,
          lease_token = NULL, lease_expires_at = NULL, inflight_attempt_id = NULL,
          inflight_resume_state = NULL, inflight_resume_next_attempt_at = NULL,
          last_error_code = NULL, last_error_safe = NULL, delivered_at = $2, stopped_at = NULL, updated_at = $2
      WHERE order_id = $1::uuid
    `, [orderId, deliveredAt]);
    await transaction.query(`
      UPDATE payment_order
      SET notification_status = 'delivered', notification_delivered_at = $2, updated_at = $2
      WHERE id = $1::uuid AND order_status = 'paid'
    `, [orderId, deliveredAt]);
    await transaction.query(`
      INSERT INTO order_event (
        id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
      )
      SELECT $1::uuid, payment_order.id, payment_order.merchant_id,
             'merchant_notification_delivered', payment_order.order_status, payment_order.order_status,
             'merchant_notification', jsonb_build_object('schemaVersion', 1, 'attemptId', $2::uuid), $3
      FROM payment_order
      WHERE payment_order.id = $4::uuid
    `, [uuidv7(), attemptId, deliveredAt, orderId]);
  }

  private async markPaymentNotificationFailed(
    transaction: PostgresTransaction,
    orderId: string,
    eventType: string,
  ): Promise<void> {
    const occurredAt = new Date();
    await transaction.query(`
      UPDATE payment_order
      SET notification_status = 'failed', updated_at = $2
      WHERE id = $1::uuid AND order_status = 'paid'
    `, [orderId, occurredAt]);
    await transaction.query(`
      INSERT INTO order_event (
        id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
      )
      SELECT $1::uuid, payment_order.id, payment_order.merchant_id,
             $2::varchar, payment_order.order_status, payment_order.order_status,
             'merchant_notification', jsonb_build_object('schemaVersion', 1), $3
      FROM payment_order
      WHERE payment_order.id = $4::uuid
    `, [uuidv7(), eventType, occurredAt, orderId]);
  }

  private async readFinalization(
    transaction: PostgresTransaction,
    orderId: string,
    result: MerchantNotificationHttpResult,
  ): Promise<DispatchFinalization> {
    const rows = await transaction.query<{ notification_status: 'pending' | 'delivered' | 'failed' | 'stopped' }>(`
      SELECT notification_status
      FROM payment_order
      WHERE id = $1::uuid
    `, [orderId]);
    const notificationStatus = rows[0]?.notification_status ?? 'failed';
    return {
      notificationStatus,
      ...(result.ok || result.responseStatus === undefined ? {} : { responseStatus: result.responseStatus }),
    };
  }

  private buildPayload(row: NotificationWorkRow): MerchantMd5CallbackPayload {
    return buildMerchantMd5CallbackPayload({
      amountFen: assertSafeFen(row.amount_fen),
      merchantNo: row.merchant_no,
      merchantOrderNo: row.merchant_order_no,
      platformOrderId: row.order_id,
      signingKey: this.decryptSigningKey(row),
      subject: row.product_code,
    });
  }

  private decryptSigningKey(row: NotificationWorkRow): string {
    const { signing_key_ciphertext: ciphertext, signing_key_encryption_key_id: keyId, signing_key_iv: initializationVector, signing_key_tag: authenticationTag } = row;
    if (!ciphertext || !keyId || !initializationVector || !authenticationTag) {
      throw new NotificationPreparationError('credential_unavailable', 'Merchant callback signing credential is unavailable.');
    }
    const key = this.config.value.consoleCredentialEncryptionKeys.get(keyId);
    if (!key) {
      throw new NotificationPreparationError('credential_key_unavailable', 'Merchant callback signing credential key is unavailable.');
    }
    try {
      return decryptSecret(
        { authenticationTag, ciphertext, initializationVector },
        key,
        merchantCredentialAssociatedData(row.app_id, 'signing_key'),
      );
    } catch {
      throw new NotificationPreparationError('credential_unavailable', 'Merchant callback signing credential is unavailable.');
    }
  }

  private async deferPreparationFailure(
    transaction: PostgresTransaction,
    orderId: string,
    error: unknown,
  ): Promise<void> {
    const failure = error instanceof NotificationPreparationError
      ? error
      : new NotificationPreparationError('payload_invalid', 'Merchant callback payload cannot be prepared safely.');
    await transaction.query(`
      UPDATE merchant_notification_schedule
      SET state = 'pending', next_attempt_at = now() + ($2::integer * interval '1 second'),
          last_error_code = $3::varchar, last_error_safe = $4::varchar, updated_at = now()
      WHERE order_id = $1::uuid AND state = 'pending'
    `, [
      orderId,
      this.config.value.merchantNotification.internalRetrySeconds,
      failure.code,
      failure.safeMessage,
    ]);
  }

  private preparationException(error: unknown): ServiceUnavailableException {
    const failure = error instanceof NotificationPreparationError
      ? error
      : new NotificationPreparationError('payload_invalid', 'Merchant callback payload cannot be prepared safely.');
    return new ServiceUnavailableException({ code: failure.code, message: failure.safeMessage });
  }

  private async assertTargetIsAllowed(targetUrl: string): Promise<void> {
    try {
      await resolvePublicHttpsEndpoint(targetUrl, undefined, { allowNonDefaultPort: true, allowQuery: true });
    } catch {
      throw new BadRequestException({ code: 'MERCHANT_NOTIFICATION_TARGET_REJECTED' });
    }
  }
}
