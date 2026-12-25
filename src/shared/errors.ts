export type AppErrorCode = 'INTERNAL_ERROR' | 'VALIDATION_ERROR' | 'INITIALIZATION_ERROR' | 'COMMUNICATION_ERROR' | 'CONFLICT_ERROR' | 'PERMISSION_ERROR' | 'NOT_FOUND_ERROR' | 'RESOURCE_ERROR';

export interface AppError {
  code: AppErrorCode;
  message: string;
  /** 供人工排查的原始线索;界面默认不展示,避免把技术栈信息直出给用户。 */
  detail?: string;
}

interface RawRule {
  test: RegExp;
  code: AppErrorCode;
  message: string;
}

/**
 * 原始 IPC / Zod / 文件系统错误的统一映射。
 * 目标是给出"发生了什么 + 下一步做什么",而不是把 Error 串直接抛给用户。
 */
const RAW_RULES: RawRule[] = [
  { test: /Error invoking remote method|IPC/i, code: 'COMMUNICATION_ERROR', message: '与本地服务的通信中断,操作未生效。请稍后重试;若持续出现,请重启应用。' },
  { test: /SQLITE_CONSTRAINT|UNIQUE constraint failed/i, code: 'CONFLICT_ERROR', message: '该记录与已有数据重复。请更换名称或编号后重试。' },
  { test: /database is locked|SQLITE_BUSY/i, code: 'CONFLICT_ERROR', message: '本地数据库正被占用。请关闭其他工作台窗口后重试。' },
  { test: /SQLITE_READONLY|attempt to write a readonly database/i, code: 'PERMISSION_ERROR', message: '本地数据库当前为只读。请检查工作区目录权限后重试。' },
  { test: /ENOENT|no such file or directory/i, code: 'NOT_FOUND_ERROR', message: '关联的文件或文件夹已不存在。请重新选择后再试。' },
  { test: /EACCES|EPERM|permission denied/i, code: 'PERMISSION_ERROR', message: '没有写入权限。请检查工作区目录权限后重试。' },
  { test: /ENOSPC|disk full/i, code: 'RESOURCE_ERROR', message: '磁盘可用空间不足。请清理空间后重试。' },
  { test: /EMFILE|too many open files/i, code: 'RESOURCE_ERROR', message: '打开的文件过多。请关闭部分文书后重试。' },
  { test: /ETIMEDOUT|timeout|aborted/i, code: 'COMMUNICATION_ERROR', message: '操作超时,尚未完成。请稍后重试,不要重复提交。' },
  { test: /ECONNREFUSED|ECONNRESET|socket hang up/i, code: 'COMMUNICATION_ERROR', message: '本地服务连接中断,操作未生效。请稍后重试。' }
];

const CHINESE = /[㐀-鿿]/;

function extractRawMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const candidate = error as { message?: unknown; error?: { message?: unknown }; cause?: { message?: unknown } };
    if (typeof candidate.message === 'string') return candidate.message;
    if (typeof candidate.error?.message === 'string') return candidate.error.message;
    if (typeof candidate.cause?.message === 'string') return candidate.cause.message;
  }
  return '';
}

/** Zod 的 issue message 本身已是中文领域文案,优先直接采用。 */
function extractZodIssue(raw: string): string | undefined {
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw.slice(start, end + 1));
    if (!Array.isArray(parsed)) return undefined;
    for (const issue of parsed) {
      const message = (issue as { message?: unknown })?.message;
      if (typeof message === 'string' && message.trim()) return message.trim();
    }
  } catch { /* 非 JSON 结构,按普通错误处理 */ }
  return undefined;
}

export function describeErrorDetail(error: unknown): string | undefined {
  const raw = extractRawMessage(error);
  if (!raw) return undefined;
  if (CHINESE.test(raw) && !/^Error\b/.test(raw)) return undefined;
  return raw.length > 240 ? raw.slice(0, 240) + '…' : raw;
}

/**
 * 把任意错误映射为可操作的中文提示。
 * fallback 为该调用点的业务兜底文案(例如"案件列表加载失败,请稍后重试。")。
 */
export function toActionableMessage(error: unknown, fallback: string): string {
  const raw = extractRawMessage(error);
  if (!raw) return fallback;
  const zodIssue = extractZodIssue(raw);
  if (zodIssue) return zodIssue;
  for (const rule of RAW_RULES) {
    if (rule.test.test(raw)) return rule.message;
  }
  // 已经是中文领域文案(如"关联客户不存在或已删除。")则原样透传。
  if (CHINESE.test(raw) && !/^Error\b/.test(raw)) return raw;
  return fallback;
}

export function toUserMessage(error: unknown): AppError {
  const raw = extractRawMessage(error);
  const zodIssue = raw ? extractZodIssue(raw) : undefined;
  if (zodIssue) return { code: 'VALIDATION_ERROR', message: zodIssue, detail: describeErrorDetail(error) };
  for (const rule of RAW_RULES) {
    if (rule.test.test(raw)) return { code: rule.code, message: rule.message, detail: describeErrorDetail(error) };
  }
  // 已经是中文领域文案(如"关联客户不存在或已删除。")则原样透传。
  if (CHINESE.test(raw) && !/^Error\b/.test(raw)) {
    return { code: 'VALIDATION_ERROR', message: raw };
  }
  if (error instanceof Error) {
    return { code: 'INTERNAL_ERROR', message: '操作未能完成,请稍后重试。', detail: describeErrorDetail(error) };
  }
  return { code: 'INTERNAL_ERROR', message: '发生未知问题,请重新启动应用后重试。' };
}
