import { useEffect, useRef, useState } from 'react';
import { actions, type QuickAction } from './quick-actions';

export function QuickMenu({ create }: { create(action: QuickAction): void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  return <div ref={root} className="quick-menu" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button data-quick-menu type="button" aria-expanded={open} className="quick-menu-trigger" onClick={() => setOpen(!open)}>＋ 快速新建</button>
    {open && <div className="quick-options">{actions.map(action =>
      <button className="dashboard-case-row" type="button" key={action} onClick={() => {
        setOpen(false); create(action);
      }}>新建{action}</button>)}</div>}
  </div>;
}
