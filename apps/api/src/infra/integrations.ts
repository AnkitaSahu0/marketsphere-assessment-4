import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { logger } from './logger.js';

export function signWebhookPayload(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

export function verifyWebhookSignature(
  rawBody: string,
  providedSignature: string | undefined,
  secret: string
): boolean {
  if (!providedSignature) return false;
  const cleaned = providedSignature.replace(/^sha256=/, '').trim();
  const expected = signWebhookPayload(rawBody, secret);
  if (cleaned.length !== expected.length) return false;
  return crypto.timingSafeEqual(
    Buffer.from(cleaned, 'hex'),
    Buffer.from(expected, 'hex')
  );
}

// Sandbox Payment Provider Adapter
export async function createSandboxPaymentIntent(params: {
  orderId: string;
  amountCents: number;
  idempotencyKey: string;
}): Promise<{
  providerPaymentId: string;
  status: 'captured' | 'requires_payment';
}> {
  const deterministicId =
    'sp_pay_' +
    crypto
      .createHash('sha256')
      .update(params.idempotencyKey)
      .digest('hex')
      .slice(0, 18);

  return {
    providerPaymentId: deterministicId,
    status: 'requires_payment',
  };
}

export async function issueSandboxRefund(params: {
  providerPaymentId: string;
  refundAmountCents: number;
  idempotencyKey: string;
}): Promise<{ providerRefundId: string; status: 'succeeded' }> {
  const deterministicRefundId =
    'sp_ref_' +
    crypto
      .createHash('sha256')
      .update(`${params.providerPaymentId}:${params.idempotencyKey}`)
      .digest('hex')
      .slice(0, 18);
  return {
    providerRefundId: deterministicRefundId,
    status: 'succeeded',
  };
}

// Sandbox Shipping Carrier Adapter
export async function createSandboxShipmentLabel(params: {
  orderNumber: string;
  sellerId: string;
  carrier?: string;
}): Promise<{
  carrier: string;
  trackingNumber: string;
  labelUrl: string;
}> {
  const carrier = params.carrier || 'MarketShip Express';
  const suffix = crypto.randomBytes(5).toString('hex').toUpperCase();
  const trackingNumber = `MSX${suffix}US`;
  return {
    carrier,
    trackingNumber,
    labelUrl: `/api/v1/shipping/labels/${trackingNumber}`,
  };
}

// Sandbox Email Provider Adapter (logs structured notification events without leaking secrets)
export interface SandboxEmailRecord {
  id: string;
  to: string;
  subject: string;
  template: string;
  sentAt: string;
}

const sandboxEmailOutbox: SandboxEmailRecord[] = [];

export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  template: string;
  meta?: Record<string, unknown>;
}): Promise<SandboxEmailRecord> {
  const record: SandboxEmailRecord = {
    id: `eml_${crypto.randomUUID().slice(0, 12)}`,
    to: params.to,
    subject: params.subject,
    template: params.template,
    sentAt: new Date().toISOString(),
  };
  sandboxEmailOutbox.unshift(record);
  if (sandboxEmailOutbox.length > 100) sandboxEmailOutbox.pop();
  logger.info('Sandbox email dispatched', {
    emailId: record.id,
    template: params.template,
  });
  return record;
}

export function getSandboxEmailOutbox(): SandboxEmailRecord[] {
  return sandboxEmailOutbox;
}

// Safe Object Storage / Upload Handling (Assessment 04 & 08)
const MAGIC_SIGNATURES: Array<{ mime: string; ext: string; bytes: number[] }> = [
  { mime: 'image/png', ext: '.png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/jpeg', ext: '.jpg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/webp', ext: '.webp', bytes: [0x52, 0x49, 0x46, 0x46] },
];

export function validateAndSaveImageUpload(params: {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
}): { filename: string; publicUrl: string } {
  if (params.buffer.length === 0 || params.buffer.length > env.uploadMaxBytes) {
    throw new Error(`Upload size must be between 1 byte and ${env.uploadMaxBytes} bytes`);
  }

  // Reject SVG or HTML uploads to prevent stored XSS
  const matched = MAGIC_SIGNATURES.find((sig) =>
    sig.bytes.every((b, idx) => params.buffer[idx] === b)
  );
  if (!matched) {
    throw new Error(
      'Unsupported or invalid image file signature. Allowed: PNG, JPEG, WEBP'
    );
  }

  fs.mkdirSync(env.uploadsDir, { recursive: true });
  const safeBase = crypto.randomBytes(12).toString('hex');
  const filename = `${safeBase}${matched.ext}`;
  const targetPath = path.join(env.uploadsDir, filename);

  // Guard against path traversal
  if (!targetPath.startsWith(env.uploadsDir)) {
    throw new Error('Invalid upload target path');
  }
  fs.writeFileSync(targetPath, params.buffer);

  return {
    filename,
    publicUrl: `/uploads/${filename}`,
  };
}
