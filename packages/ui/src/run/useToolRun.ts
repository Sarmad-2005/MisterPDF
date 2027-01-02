/**
 * A tool run as component state — D-7, UI-04, UI-10.
 *
 * The thin half of the pair. `runTool` beside it holds every decision and is tested without
 * a renderer; this holds the five pieces of state an island showed around it and the
 * transitions between them, which is the part that is genuinely about being a component.
 *
 * ## There is no failure phase
 *
 * Three phases — choosing, running, done — and a failure is not one of them. A failure is
 * an error rendered *beside a selection the user still has*, because the selection holds
 * file handles rather than contents and survives a run that did not work. Making failure a
 * phase would be making it a dead end, and UI-10 asks for a corrective action: the user
 * removes the file the message is about and presses again.
 *
 * Cancellation is not a phase either, for the same reason and one more: a run the user
 * stopped is a run that did what it was told, which is why the taxonomy has no `Cancelled`
 * kind and why `cancelled` here is a flag beside the selection rather than a state of it.
 */

import { useCallback, useRef, useState } from 'preact/hooks';
import type {
  OutputDocument,
  RegisteredToolId,
  ToolAnalytics,
  ToolError,
  ToolProgress,
  ToolRunDeadlines,
  WorkerHostPort,
} from '@misterpdf/core';

import type { AcceptedFile } from '../intake/accept.js';
import { runTool } from './run.js';

export interface UseToolRunOptions {
  readonly tool: RegisteredToolId;
  /** The island's business: it is the only thing that knows what a bundle is (FR-501). */
  readonly createWorker: () => WorkerHostPort;
  readonly deadlines: ToolRunDeadlines;
  /**
   * Where the run's events go (FR-700). Required rather than defaulted: a hook that is
   * optional at every call site is a hook that is forgotten at one of them, and an island
   * that forgot it would be a tool missing from every report without anything failing.
   */
  readonly analytics: ToolAnalytics;
}

/** Where the run has got to. See the heading for the two things that are not phases. */
export type ToolRunPhase = 'choosing' | 'running' | 'done';

export interface ToolRun<TOptions> {
  readonly phase: ToolRunPhase;
  readonly running: boolean;
  readonly progress: ToolProgress | undefined;
  readonly error: ToolError | undefined;
  readonly cancelled: boolean;
  readonly output: readonly OutputDocument[] | undefined;
  /** How many files produced the output, for a result summary. */
  readonly inputCount: number;
  /** Start a run. Ignored unless the run is in `choosing`. */
  readonly start: (files: readonly AcceptedFile[], options: TOptions) => void;
  /** Ask the worker to stop. It is terminated if it does not answer (`abortGraceMs`). */
  readonly cancel: () => void;
  /** Back to an empty selection and no outcome. */
  readonly reset: () => void;
  /**
   * Show a refusal the island decided itself, without starting a run.
   *
   * Split validates its typed page range on the main thread, because a mistyped range is
   * not worth a worker and a 166KB engine download. The kind it produces is the same kind
   * the tool produces for the same mistake, so the user gets one message for one mistake
   * however far it got (UI-10).
   */
  readonly refuse: (error: ToolError) => void;
  /**
   * Forget the last outcome, leaving the selection alone.
   *
   * For the moments where the message stops describing anything the user can see: a fresh
   * drop, or a change of mode that replaces the input the refusal was about.
   */
  readonly clearOutcome: () => void;
}

export function useToolRun<TOptions>(options: UseToolRunOptions): ToolRun<TOptions> {
  const [phase, setPhase] = useState<ToolRunPhase>('choosing');
  const [progress, setProgress] = useState<ToolProgress | undefined>(undefined);
  const [error, setError] = useState<ToolError | undefined>(undefined);
  const [cancelled, setCancelled] = useState(false);
  const [output, setOutput] = useState<readonly OutputDocument[] | undefined>(undefined);
  const [inputCount, setInputCount] = useState(0);
  const controller = useRef<AbortController | undefined>(undefined);

  const clearOutcome = useCallback((): void => {
    setError(undefined);
    setCancelled(false);
  }, []);

  const reset = useCallback((): void => {
    controller.current = undefined;
    setPhase('choosing');
    setProgress(undefined);
    setOutput(undefined);
    setInputCount(0);
    setError(undefined);
    setCancelled(false);
  }, []);

  const start = useCallback(
    (files: readonly AcceptedFile[], toolOptions: TOptions): void => {
      // Guarded here rather than at every caller: an island's action button is disabled
      // while a run is in flight, and a double-press on a phone can still land twice.
      setPhase((current) => {
        if (current !== 'choosing') return current;

        const abort = new AbortController();
        controller.current = abort;
        setError(undefined);
        setCancelled(false);
        setInputCount(files.length);

        void runTool({
          ...options,
          files,
          options: toolOptions,
          signal: abort.signal,
          onProgress: setProgress,
        }).then((outcome) => {
          controller.current = undefined;
          switch (outcome.status) {
            case 'completed':
              setOutput(outcome.output.documents);
              setPhase('done');
              return;
            case 'aborted':
              // Not a failure, so it does not get an error. The selection is untouched.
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

  const cancel = useCallback((): void => {
    controller.current?.abort();
  }, []);

  const refuse = useCallback((toolError: ToolError): void => {
    setError(toolError);
    setCancelled(false);
  }, []);

  return {
    phase,
    running: phase === 'running',
    progress,
    error,
    cancelled,
    output,
    inputCount,
    start,
    cancel,
    reset,
    refuse,
    clearOutcome,
  };
}
