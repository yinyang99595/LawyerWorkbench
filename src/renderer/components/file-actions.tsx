import { useRef, useState } from 'react';
import { Copy, Download, FolderOpen } from 'lucide-react';
import type { AsyncFeedback } from './use-async-action';
import { IconTooltipButton } from './icon-tooltip';

interface Props {
  kind: 'documents' | 'evidenceFiles';
  id: string;
  name: string;
  feedback(value: AsyncFeedback): void;
  /** 外部程序成功打开附件后回调（用于记录续办位置）。 */
  onOpen?(): void;
}

export function FileActions({ kind, id, name, feedback, onOpen }: Props) {
  const busy = useRef(false);
  const [waiting, setWaiting] = useState(false);
  const run = async (action: 'open' | 'export' | 'copy') => {
    if (busy.current) return;
    busy.current = true;
    setWaiting(true);
    const api = window.lawyerWorkbench[kind];
    try {
      if (action === 'open') { await api.open(id); onOpen?.(); }
      if (action === 'export' && !await api.exportCopy(id)) return;
      if (action === 'copy') await navigator.clipboard.writeText(name);
      feedback({ kind: 'success', message: { open: '已打开只读副本。', export: '已导出副本。', copy: '已复制文件名。' }[action] });
    } catch (error) {
      const message = error instanceof Error ? error.message.split('Error: ').pop() : '';
      feedback({ kind: 'error', message: action === 'copy' ? '无法复制，请检查剪贴板权限。'
        : message && /^[\u4e00-\u9fff。、，]+$/.test(message) ? message : '无法读取文件，请检查文件是否缺失或被占用，再核对备份。' });
    } finally {
      setWaiting(false);
      busy.current = false;
    }
  };
  return <>
    <IconTooltipButton className="icon-button" label="打开只读副本" disabled={waiting} onClick={() => void run('open')}><FolderOpen size={16}/></IconTooltipButton>
    <IconTooltipButton className="icon-button" label="复制文件名" disabled={waiting} onClick={() => void run('copy')}><Copy size={16}/></IconTooltipButton>
    <IconTooltipButton className="icon-button" label="导出副本" disabled={waiting} onClick={() => void run('export')}><Download size={16}/></IconTooltipButton>
  </>;
}
