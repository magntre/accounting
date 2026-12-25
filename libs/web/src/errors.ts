export type ErrorDetail = { code: string; row?: number; column?: string; value?: string };

export type ErrorBody = { error: { code: string; message: string; requestId: string; details?: ErrorDetail[] } };
