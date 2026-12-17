import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

type LogLevel = 'info' | 'warn' | 'error';

export class ApplicationLogger {
  public constructor(private readonly logDirectory: string) {}

  public async write(level: LogLevel, event: string, detail?: string): Promise<void> {
    await mkdir(this.logDirectory, { recursive: true });
    const entry = JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      event: sanitize(event),
      detail: detail ? sanitize(detail) : undefined
    });
    await appendFile(join(this.logDirectory, 'application.log'), `${entry}\n`, 'utf8');
  }
}

function sanitize(value: string): string {
  return value
    .replace(/(api[_ -]?key|authorization|bearer)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/[\r\n]/g, ' ')
    .slice(0, 500);
}
