// Request cancellation helpers.
//
// One code path is used everywhere instead of the browser's AbortSignal.timeout / AbortSignal.any:
// those are missing in older browsers, and a "fallback" that does nothing would silently disable
// timeouts. Everything here is built from AbortController + setTimeout, and every helper returns a
// `dispose` function so timers and event listeners never outlive the request.

const timeoutError = () => new DOMException('The operation timed out.', 'TimeoutError');

/**
 * A signal that aborts with a `TimeoutError` after `ms` milliseconds.
 * @returns {{ signal: AbortSignal, dispose: () => void }}
 */
export const createTimeout = (ms) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(timeoutError()), ms);
  return { signal: controller.signal, dispose: () => clearTimeout(timer) };
};

/**
 * A signal that aborts as soon as any of `signals` aborts (with that signal's reason).
 * Listeners are removed as soon as the result aborts or `dispose` is called, so a long-lived
 * external signal does not accumulate listeners across requests.
 * @param {AbortSignal[]} signals
 * @returns {{ signal: AbortSignal, dispose: () => void }}
 */
export const composeSignals = (signals) => {
  const controller = new AbortController();
  const listeners = [];

  const dispose = () => {
    for (const { signal, listener } of listeners) {
      signal.removeEventListener('abort', listener);
    }
    listeners.length = 0;
  };

  const abortWith = (reason) => {
    dispose();
    controller.abort(reason);
  };

  const alreadyAborted = signals.find((signal) => signal.aborted);
  if (alreadyAborted) {
    abortWith(alreadyAborted.reason);
    return { signal: controller.signal, dispose };
  }

  for (const signal of signals) {
    const listener = () => abortWith(signal.reason);
    signal.addEventListener('abort', listener, { once: true });
    listeners.push({ signal, listener });
  }
  return { signal: controller.signal, dispose };
};

/**
 * The signal for one HTTP request: aborts on timeout, or when the caller's `external` signal aborts.
 * Always call `dispose` when the request settles.
 * @param {{ external?: AbortSignal, timeoutMs: number }} options
 */
export const createRequestSignal = ({ external, timeoutMs }) => {
  const timeout = createTimeout(timeoutMs);
  const composed = composeSignals(external ? [external, timeout.signal] : [timeout.signal]);
  return {
    signal: composed.signal,
    dispose: () => {
      timeout.dispose();
      composed.dispose();
    },
  };
};
