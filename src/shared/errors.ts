export type AppErrorCode = 'INTERNAL_ERROR' | 'VALIDATION_ERROR' | 'INITIALIZATION_ERROR';

export interface AppError {
  code: AppErrorCode;
  message: string;
}

export function toUserMessage(error: unknown): AppError {
  if (error instanceof Error) {
    return { code: 'INTERNAL_ERROR', message: '操作未能完成，请稍后重试。' };
  }

  return { code: 'INTERNAL_ERROR', message: '发生未知问题，请重新启动应用后重试。' };
}
