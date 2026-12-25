/* eslint-disable react-refresh/only-export-components */
import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { toActionableMessage } from '../../shared/errors';

type FeedbackKind = 'success' | 'error' | 'warning';

export interface AsyncFeedback {
  kind: FeedbackKind;
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
}

interface AsyncActionOptions {
  actionKey: string;
  execute(): Promise<void>;
  refresh(): Promise<void>;
  successMessage: string;
  failureMessage: string;
  refreshFailureMessage?: string;
  onMutationSuccess?(): void;
}

interface AsyncActionFeedbackProps {
  feedback?: AsyncFeedback;
  isWorking(actionKey: string): boolean;
}

export function AsyncActionFeedback({ feedback, isWorking }: AsyncActionFeedbackProps): ReactElement | null {
  const [expired, setExpired] = useState<AsyncFeedback>();
  const toast = feedback?.kind === 'success' && /已保存|已创建|已更新/.test(feedback.message);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setExpired(feedback), 2200);
    return () => clearTimeout(timer);
  }, [feedback, toast]);
  if (!feedback || expired === feedback) return null;
  if (toast) return <p className="saved-toast" role="status">{feedback.message}</p>;
  const retrying = feedback.retryLabel === '重新加载' && isWorking('refresh');
  return <p className={`operation-feedback ${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>
    <span>{feedback.message}</span>
    {feedback.onRetry && <button type="button" className="text-button" disabled={retrying} onClick={feedback.onRetry}>{retrying ? '正在重新加载…' : feedback.retryLabel ?? '重试'}</button>}
  </p>;
}

export function useAsyncAction(): {
  feedback?: AsyncFeedback;
  isWorking(actionKey: string): boolean;
  run(options: AsyncActionOptions): Promise<void>;
  showFeedback(feedback?: AsyncFeedback): void;
} {
  const pendingKeys = useRef(new Set<string>());
  const [, setRevision] = useState(0);
  const [feedback, setFeedback] = useState<AsyncFeedback>();

  const start = useCallback((actionKey: string): boolean => {
    if (pendingKeys.current.has(actionKey)) return false;
    pendingKeys.current.add(actionKey);
    setRevision((current) => current + 1);
    return true;
  }, []);
  const finish = useCallback((actionKey: string) => {
    pendingKeys.current.delete(actionKey);
    setRevision((current) => current + 1);
  }, []);
  const isWorking = useCallback((actionKey: string) => pendingKeys.current.has(actionKey), []);
  const showFeedback = useCallback((nextFeedback?: AsyncFeedback) => setFeedback(nextFeedback), []);

  const refreshOnly = useCallback(async function refreshOnly(options: Pick<AsyncActionOptions, 'refresh' | 'successMessage' | 'refreshFailureMessage'>): Promise<void> {
    if (!start('refresh')) return;
    setFeedback(undefined);
    try {
      await options.refresh();
      setFeedback({ kind: 'success', message: options.successMessage });
    } catch {
      setFeedback({
        kind: 'warning',
        message: options.refreshFailureMessage ?? '写入已经完成，但列表刷新失败。',
        retryLabel: '重新加载',
        onRetry: () => { void refreshOnly(options); }
      });
    } finally {
      finish('refresh');
    }
  }, [finish, start]);

  const run = useCallback(async function run(options: AsyncActionOptions): Promise<void> {
    if (!start(options.actionKey)) return;
    setFeedback(undefined);
    try {
      await options.execute();
      options.onMutationSuccess?.();
      try {
        await options.refresh();
        setFeedback({ kind: 'success', message: options.successMessage });
      } catch {
        setFeedback({
          kind: 'warning',
          message: options.refreshFailureMessage ?? '写入已经完成，但列表刷新失败。',
          retryLabel: '重新加载',
          onRetry: () => { void refreshOnly(options); }
        });
      }
    } catch (error) {
      setFeedback({
        kind: 'error',
        message: toActionableMessage(error, options.failureMessage),
        retryLabel: '重试',
        onRetry: () => { void run(options); }
      });
    } finally {
      finish(options.actionKey);
    }
  }, [finish, refreshOnly, start]);

  return { feedback, isWorking, run, showFeedback };
}
