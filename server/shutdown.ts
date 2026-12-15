import { redactConnectionSecrets } from "./pgConfig";

/** Default 15000. Values below 1000 are ignored. */
export function resolveShutdownTimeoutMs(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1000) return 15000;
  return Math.floor(n);
}

export async function gracefulShutdown(options: {
  signal: string;
  timeoutMs: number;
  stopScheduling: () => Promise<void> | void;
  closeServer: () => Promise<void>;
  closePools: () => Promise<void>;
  log?: (line: string) => void;
  exit?: (code: number) => void;
}): Promise<void> {
  const log = options.log ?? ((line: string) => console.log(line));
  const exit = options.exit ?? ((code: number) => process.exit(code));
  log(`[shutdown] ${options.signal} received`);

  let finished = false;
  let timer: ReturnType<typeof setTimeout>;
  let finish: (code: number) => void = () => {};
  const done = new Promise<void>((resolve) => {
    finish = (code: number) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      exit(code);
      resolve();
    };
  });

  timer = setTimeout(() => {
    log(`[shutdown] timed out after ${options.timeoutMs}ms`);
    finish(1);
  }, options.timeoutMs);

  void (async () => {
    try {
      await options.stopScheduling();
      let serverError: unknown;
      try {
        await options.closeServer();
      } catch (err) {
        serverError = err;
      }
      await options.closePools();
      if (serverError) throw serverError;
      log("[shutdown] complete");
      finish(0);
    } catch (err) {
      log(
        `[shutdown] failed ${redactConnectionSecrets(err instanceof Error ? err.message : String(err))}`,
      );
      finish(1);
    }
  })();

  await done;
}
