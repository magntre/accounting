import * as grpc from '@grpc/grpc-js';

const mostLate = 3;

const pause = () => new Promise<unknown>((resolve) => setTimeout(resolve, 1000));

export async function untilAvailable<Result>(
  attempt: () => Promise<Result>,
  seconds = 90,
  wait: () => Promise<unknown> = pause,
): Promise<Result> {
  const end = Date.now() + seconds * 1000;
  let late = 0;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      const code = (error as grpc.ServiceError).code;
      if (code === grpc.status.DEADLINE_EXCEEDED) late += 1;
      const passing = code === grpc.status.UNAVAILABLE || (code === grpc.status.DEADLINE_EXCEEDED && late < mostLate);
      if (!passing || Date.now() > end) throw error;
      await wait();
    }
  }
}
