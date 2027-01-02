import { useSimpleMenu } from './use-simple-menu';
import { actions, type QuickAction } from './quick-actions';

export function QuickMenu({ create }: { create(action: QuickAction): void }) {
  const menu = useSimpleMenu<HTMLDivElement, HTMLDivElement>({ itemSelector: 'button:not([disabled])' });
  const { open, toggle, close, rootRef, triggerRef, menuRef, onRootKeyDown, onRootBlur } = menu;
  return <div ref={rootRef} className="quick-menu" onBlur={onRootBlur} onKeyDown={onRootKeyDown}>
    <button ref={triggerRef} data-quick-menu type="button" aria-expanded={open} aria-controls="quick-menu-options" className="quick-menu-trigger" onClick={toggle}>＋ 快速新建</button>
    {open && <div id="quick-menu-options" ref={menuRef} className="quick-options">{actions.map(action =>
      <button className="dashboard-case-row" type="button" key={action} onClick={() => {
        close(true); create(action);
      }}>新建{action}</button>)}</div>}
  </div>;
}
