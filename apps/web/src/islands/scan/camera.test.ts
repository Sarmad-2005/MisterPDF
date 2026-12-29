/**
 * The camera and its fallback — HW-01, UI-03, FR-126.
 *
 * The route's half of Scan to PDF. Each way `getUserMedia` can go is driven with a stand-in host,
 * and the assertion is the one HW-01 makes: where the camera is refused or missing, the user is
 * told why and upload carries on, rather than the page breaking.
 */

import { describe, expect, it, vi } from 'vitest';

import { en } from '@misterpdf/core';

import {
  CAMERA_CONSTRAINTS,
  cameraOffered,
  fallbackNoticeFor,
  openCamera,
  stopCamera,
  type CameraHost,
} from './camera';

function hostRejectingWith(name: string): CameraHost {
  return {
    mediaDevices: {
      getUserMedia: () => Promise.reject(new DOMException('refused', name)),
    },
  };
}

describe('camera permission denied', () => {
  it('falls back to upload, saying the camera was not allowed', async () => {
    const outcome = await openCamera(hostRejectingWith('NotAllowedError'));
    expect(outcome.kind).toBe('denied');
    const notice = fallbackNoticeFor(outcome);
    expect(notice).toBe('tool.scan-to-pdf.ui.camera.denied');
    // The message names the fallback, so the page is still usable from what it says.
    expect(notice === undefined ? '' : en[notice]).toContain('add photos of your pages instead');
  });

  it('treats a policy refusal the same way', async () => {
    expect((await openCamera(hostRejectingWith('SecurityError'))).kind).toBe('denied');
  });
});

describe('camera unavailable', () => {
  it.each(['NotFoundError', 'NotReadableError', 'OverconstrainedError', 'AbortError', 'TypeError'])(
    'falls back to upload on %s, saying there is no camera to use',
    async (name) => {
      const outcome = await openCamera(hostRejectingWith(name));
      expect(outcome.kind).toBe('unavailable');
      expect(fallbackNoticeFor(outcome)).toBe('tool.scan-to-pdf.ui.camera.unavailable');
    },
  );

  it('does not offer the camera where the API is missing, and reports it unavailable if asked', async () => {
    // `mediaDevices` is absent on an insecure page and in older browsers.
    expect(cameraOffered({})).toBe(false);
    expect(cameraOffered(undefined)).toBe(false);
    expect(cameraOffered({ mediaDevices: {} })).toBe(false);
    expect((await openCamera({})).kind).toBe('unavailable');
  });

  it('never rejects, whatever the browser throws', async () => {
    const host: CameraHost = { mediaDevices: { getUserMedia: () => Promise.reject(new Error('odd')) } };
    await expect(openCamera(host)).resolves.toEqual({ kind: 'unavailable' });
  });
});

describe('camera allowed', () => {
  it('asks for the rear camera, preferring a legible resolution without insisting', async () => {
    const stream = { getTracks: () => [] } as unknown as MediaStream;
    const getUserMedia = vi.fn((_constraints: MediaStreamConstraints) => Promise.resolve(stream));
    const host: CameraHost = { mediaDevices: { getUserMedia } };
    expect(cameraOffered(host)).toBe(true);
    const outcome = await openCamera(host);
    expect(outcome).toEqual({ kind: 'ready', stream });
    expect(fallbackNoticeFor(outcome)).toBeUndefined();
    expect(getUserMedia).toHaveBeenCalledWith(CAMERA_CONSTRAINTS);
    expect(JSON.stringify(CAMERA_CONSTRAINTS)).not.toContain('exact');
  });

  it('stops every track when the camera is put away', () => {
    const stop = vi.fn();
    stopCamera({ getTracks: () => [{ stop }, { stop }] } as unknown as MediaStream);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(() => stopCamera(undefined)).not.toThrow();
  });
});
