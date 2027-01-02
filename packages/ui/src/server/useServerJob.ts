/**
 * A server-tier run, as an island drives it — FR-200, UI-04, UI-05, UI-10.
 *
 * `useToolRun`'s counterpart, in the same shape so that an island reads the same either way:
 * a phase, the stage to show, the error to render, whether the visitor stopped it, and the
 * output to hand to `ResultDelivery`. The output is an `OutputDocument` like any other,
 * named here from the file's own name — which never left the device — so the result screen
 * does not know or care that a server made it.
 */

import { useCallback, useRef, useState } from 'preact/hooks';
import {
  asFileContent,
  derivedName,
  extensionFor,
  failureFieldsOf,
  report,
  sizeBandOf,
  stemOf,
  type FileName,
  type FormatId,
  type OutputDocument,
  type RegisteredToolId,
  type SizeBand,
  type ToolAnalytics,
  type ToolError,
} from '@misterpdf/core';

import type { ReadableFile, UploadFile } from '../intake/accept.js';
import { runServerJob, type JobFetch, type JobStage, type ServerJobInput } from './job.js';

/** The numbers a server-tier route is given, from configuration by way of the route. */
export interface ServerJobSettings {
  readonly apiOrigin: string;
  readonly pollIntervalMs: number;
  readonly waitMs: number;
}

export interface UseServerJobOptions {
  readonly tool: RegisteredToolId;
  readonly settings: ServerJobSettings;
  /** The formats the route accepts, to take the right extension off the file's name. */
  readonly acceptedFormats: readonly FormatId[];
  readonly outputFormat: FormatId;
  /** The platform's `fetch`, unless a test says otherwise. */
  readonly fetch?: JobFetch;
  /**
   * Where the run's events go (FR-700), as for a client tool. Required for the same reason.
   * The duration is the visitor's — upload, queue, conversion and download — which is what
   * FR-701 is about; the server's own view of a job is LOG-01's.
   */
  readonly analytics: ToolAnalytics;
  /** The clock, so a test can assert on a duration without waiting for one. */
  readonly now?: () => number;
}

export type ServerJobPhase = 'choosing' | 'running' | 'done';

export interface ServerJob {
  readonly phase: ServerJobPhase;
  readonly running: boolean;
  readonly stage: JobStage | undefined;
  readonly error: ToolError | undefined;
  readonly cancelled: boolean;
  readonly output: readonly OutputDocument[] | undefined;
  /** Start a run. Ignored unless the run is in `choosing`. */
  readonly start: (file: UploadFile<Blob & ReadableFile>) => void;
  /**
   * Start a run on a web address rather than a file, for an operation that renders one
   * (FR-207). `name` is what the result is called; nothing about it is sent.
   */
  readonly startAddress: (url: string, name: FileName) => void;
  /** Stop waiting. The server deletes what it was sent on its own schedule (FR-226). */
  readonly cancel: () => void;
  readonly reset: () => void;
  readonly clearOutcome: () => void;
}

const platformFetch: JobFetch = (url, init) => fetch(url, init);

/** `report.docx` converted to PDF is `report.pdf`. */
export function outputNameFor(name: UploadFile['name'], accepted: readonly FormatId[], output: FormatId) {
  const lower = name.toLowerCase();
  const arrived = accepted.find((format) => lower.endsWith(extensionFor(format)));
  // A name with none of the route's extensions keeps what it has; `stemOf` only takes off the
  // extension it is told, and falls back to a neutral stem for a name that was nothing else.
  return derivedName(stemOf(name, arrived ?? output), [], output);
}

export function useServerJob(options: UseServerJobOptions): ServerJob {
  const [phase, setPhase] = useState<ServerJobPhase>('choosing');
  const [stage, setStage] = useState<JobStage | undefined>(undefined);
  const [error, setError] = useState<ToolError | undefined>(undefined);
  const [cancelled, setCancelled] = useState(false);
  const [output, setOutput] = useState<readonly OutputDocument[] | undefined>(undefined);
  const controller = useRef<AbortController | undefined>(undefined);

  const clearOutcome = useCallback((): void => {
    setError(undefined);
    setCancelled(false);
  }, []);

  const reset = useCallback((): void => {
    controller.current?.abort();
    controller.current = undefined;
    setPhase('choosing');
    setStage(undefined);
    setOutput(undefined);
    setError(undefined);
    setCancelled(false);
  }, []);

  const begin = useCallback(
    (input: ServerJobInput, outputName: FileName): void => {
      setPhase((current) => {
        if (current !== 'choosing') return current;
        const now = options.now ?? Date.now;
        const startedAt = now();
        // An address is not an input of any size the visitor chose; it is counted in the
        // smallest band rather than given a size it does not have.
        const inputSizeBand: SizeBand = input.kind === 'file' ? sizeBandOf(input.file.size) : sizeBandOf(0);
        const shared = { tool: options.tool, tier: 'server', inputCount: 1, inputSizeBand } as const;
        report(options.analytics, { type: 'tool-started', ...shared });
        const abort = new AbortController();
        controller.current = abort;
        setError(undefined);
        setCancelled(false);
        setStage(undefined);

        void runServerJob({
          fetch: options.fetch ?? platformFetch,
          apiOrigin: options.settings.apiOrigin,
          operation: options.tool,
          input,
          pollIntervalMs: options.settings.pollIntervalMs,
          waitMs: options.settings.waitMs,
          signal: abort.signal,
          onStage: setStage,
        }).then((outcome) => {
          // A run superseded by a reset reports nothing: its screen is already gone.
          report(options.analytics, {
            type: 'tool-run',
            ...shared,
            outcome: outcome.status,
            outputCount: outcome.status === 'completed' ? 1 : 0,
            durationMs: now() - startedAt,
            ...(outcome.status === 'failed' ? failureFieldsOf(outcome.error) : {}),
          });
          if (controller.current !== abort) return;
          controller.current = undefined;
          setStage(undefined);
          switch (outcome.status) {
            case 'completed':
              setOutput([{ suggestedName: outputName, bytes: asFileContent(outcome.bytes), format: options.outputFormat }]);
              setPhase('done');
              return;
            case 'aborted':
              setCancelled(true);
              setPhase('choosing');
              return;
            case 'failed':
              setError(outcome.error);
              setPhase('choosing');
              return;
          }
        });

        return 'running';
      });
    },
    [options],
  );

  const start = useCallback(
    (file: UploadFile<Blob & ReadableFile>): void =>
      begin({ kind: 'file', file: file.file }, outputNameFor(file.name, options.acceptedFormats, options.outputFormat)),
    [begin, options],
  );

  const startAddress = useCallback(
    (url: string, name: FileName): void => begin({ kind: 'address', url }, name),
    [begin],
  );

  const cancel = useCallback((): void => {
    controller.current?.abort();
  }, []);

  return {
    phase,
    running: phase === 'running',
    stage,
    error,
    cancelled,
    output,
    start,
    startAddress,
    cancel,
    reset,
    clearOutcome,
  };
}
