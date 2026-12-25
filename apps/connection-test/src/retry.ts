import * as grpc from '@grpc/grpc-js';

export async function untilAvailable<Result>(attempt: () => Promise<Result>, seconds = 90): Promise<Result> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      const code = (error as grpc.ServiceError).code;
      if (code !== grpc.status.UNAVAILABLE || Date.now() > end) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}
