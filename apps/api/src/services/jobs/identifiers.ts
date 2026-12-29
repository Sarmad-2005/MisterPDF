/**
 * Job identifiers and download tokens — FR-222, FR-230, SEC-08.
 *
 * Both are drawn from the operating system's cryptographic generator: a job identifier
 * carries 128 bits, a download token 256 — past SEC-08's floor of 128 for the one that
 * hands over a document. Neither encodes anything: no time, no sequence, no host. A token
 * is stored only as its SHA-256, so the job store is not a list of working links.
 */

import { createHash, randomBytes } from 'node:crypto';

const JOB_ID_BYTES = 16; // config-exempt: 128 bits, SEC-08's floor
const TOKEN_BYTES = 32; // config-exempt: 256 bits, above SEC-08's floor of 128

/** What a well-formed identifier looks like, so anything else is refused before a lookup. */
const JOB_ID_SHAPE = /^[A-Za-z0-9_-]{22}$/;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export const newJobId = (): string => randomBytes(JOB_ID_BYTES).toString('base64url');
export const newDownloadToken = (): string => randomBytes(TOKEN_BYTES).toString('base64url');

export const isJobId = (value: string): boolean => JOB_ID_SHAPE.test(value);
export const isDownloadToken = (value: string): boolean => TOKEN_SHAPE.test(value);

export const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
