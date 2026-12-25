import type { ReactElement } from 'react';

export function StatusBadge({ status }: { status: string }): ReactElement {
  return <span className={`status-pill status-${status}`}>{status}</span>;
}