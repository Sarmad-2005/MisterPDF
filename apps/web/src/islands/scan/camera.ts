/**
 * The camera, and what happens when there is not one — HW-01, UI-03, FR-126.
 *
 * HW-01 requires capture through `getUserMedia` and requires the route to fall back to file upload
 * wherever that is not possible. "Not possible" has more than one cause, and the user needs to be
 * told the right one, because the corrective action differs (UI-10):
 *
 *   - **Denied.** The user, or a policy, refused permission. The camera exists; the browser's
 *     settings are where to change the answer.
 *   - **Unavailable.** No camera, one another app is holding, an insecure page (`mediaDevices` is
 *     absent outside HTTPS), or a browser without the API. Nothing the user can change here.
 *
 * In both cases the page carries on with upload, which is on screen from the start rather than
 * revealed by the failure (UI-02): the camera is an addition to intake, not a replacement for it,
 * so a refused camera leaves a working page and never a broken one.
 *
 * Permission is asked when the user presses the camera button and not before. A prompt on page load
 * is one most people dismiss without reading, and a dismissed prompt is a denial the browser
 * remembers.
 *
 * Everything here takes its host as an argument, so the suite drives it with stand-ins for each of
 * those outcomes rather than with a camera.
 *
 * > HW-01, UI-03, UI-10, FR-126
 */

import type { StringId } from '@misterpdf/core';

/** What opening the camera came to. */
export type CameraOutcome =
  | { readonly kind: 'ready'; readonly stream: MediaStream }
  | { readonly kind: 'denied' }
  | { readonly kind: 'unavailable' };

/** As much of `navigator` as this reads. */
export interface CameraHost {
  readonly mediaDevices?:
    | { readonly getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream> }
    | undefined;
}

/**
 * What the camera is asked for: the one facing away from the user, at a resolution a printed page
 * is legible at. `ideal` throughout, so a camera that cannot meet it gives what it has rather than
 * failing with `OverconstrainedError`.
 */
export const CAMERA_CONSTRAINTS: MediaStreamConstraints = Object.freeze({
  audio: false,
  video: Object.freeze({
    facingMode: Object.freeze({ ideal: 'environment' }),
    width: Object.freeze({ ideal: 2560 }), // config-exempt: a preference passed to the camera, not a limit
    height: Object.freeze({ ideal: 1920 }), // config-exempt: a preference passed to the camera, not a limit
  }),
});

/** Whether to offer the camera at all. Upload is offered regardless. */
export function cameraOffered(host: CameraHost | undefined): boolean {
  return typeof host?.mediaDevices?.getUserMedia === 'function';
}

/** The names `getUserMedia` rejects with when permission is the reason. */
const DENIED = new Set(['NotAllowedError', 'SecurityError', 'PermissionDeniedError']);

/** Ask for the camera. Never rejects: every failure is one of the two outcomes above. */
export async function openCamera(host: CameraHost | undefined): Promise<CameraOutcome> {
  const getUserMedia = host?.mediaDevices?.getUserMedia;
  if (getUserMedia === undefined) return { kind: 'unavailable' };
  try {
    const stream = await getUserMedia.call(host?.mediaDevices, CAMERA_CONSTRAINTS);
    return { kind: 'ready', stream };
  } catch (thrown: unknown) {
    const name = thrown instanceof Error || thrown instanceof DOMException ? thrown.name : '';
    return DENIED.has(name) ? { kind: 'denied' } : { kind: 'unavailable' };
  }
}

/** What to tell the user when the camera did not open; nothing when it did. */
export function fallbackNoticeFor(outcome: CameraOutcome): StringId | undefined {
  switch (outcome.kind) {
    case 'ready':
      return undefined;
    case 'denied':
      return 'tool.scan-to-pdf.ui.camera.denied';
    case 'unavailable':
      return 'tool.scan-to-pdf.ui.camera.unavailable';
  }
}

/** Turn the camera off: every track, so the browser's recording indicator goes out. */
export function stopCamera(stream: MediaStream | undefined): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}
