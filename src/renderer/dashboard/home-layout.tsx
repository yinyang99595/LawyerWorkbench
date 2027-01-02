import { type ReactElement, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, LayoutGrid, Maximize2, RotateCcw, Square } from 'lucide-react';
import { HOME_MODULE_LABELS, type HomeModuleId, type HomeModuleSetting } from '../../shared/ui-preferences';
import { IconTooltipButton } from '../components/icon-tooltip';

interface HomeLayoutProps {
  modules: HomeModuleSetting[];
  editing: boolean;
  saveError?: string;
  onToggleEdit(): void;
  onMove(id: HomeModuleId, direction: -1 | 1): void;
  onResize(id: HomeModuleId): void;
  onHide(id: HomeModuleId): void;
  onShow(id: HomeModuleId): void;
  onReset(): void;
  children: (id: HomeModuleId) => ReactElement;
}

export function HomeLayout({ modules, editing, saveError, onToggleEdit, onMove, onResize, onHide, onShow, onReset, children }: HomeLayoutProps): ReactElement {
  const [confirmReset, setConfirmReset] = useState(false);
  const visible = modules.filter(module => module.visible);
  const hidden = modules.filter(module => !module.visible);
  const fullIndex = (id: HomeModuleId): number => modules.findIndex(module => module.id === id);
  return <div className="home-layout" data-editing={editing || undefined}>
    <div className="home-toolbar">
      <button type="button" className={editing ? 'secondary-button active' : 'secondary-button'} aria-pressed={editing} onClick={onToggleEdit}>
        <LayoutGrid size={16} aria-hidden="true" /> {editing ? '完成布局调整' : '编辑布局'}
      </button>
      {editing && <button type="button" className="secondary-button" onClick={() => setConfirmReset(value => !value)}>
        <RotateCcw size={16} aria-hidden="true" /> 恢复默认布局
      </button>}
      {editing && confirmReset && <span className="reset-confirm" role="alert">
        将重置模块顺序、大小与显隐,业务数据不受影响。
        <button type="button" className="primary-button" onClick={() => { setConfirmReset(false); onReset(); }}>确认恢复</button>
        <button type="button" className="text-button" onClick={() => setConfirmReset(false)}>取消</button>
      </span>}
    </div>
    {saveError && <p className="form-error" role="alert">{saveError}</p>}
    <div className="home-modules">
      {visible.map((module) => <section key={module.id} className={module.size === 'wide' ? 'home-module wide' : 'home-module'} data-module={module.id} tabIndex={-1} aria-label={HOME_MODULE_LABELS[module.id]}>
        {!editing && <h2 className="home-module-title">{HOME_MODULE_LABELS[module.id]}</h2>}
        {editing && <div className="module-edit-bar">
          <strong>{HOME_MODULE_LABELS[module.id]}</strong>
          <span className="module-edit-actions">
            <IconTooltipButton className="icon-button" label={'上移' + HOME_MODULE_LABELS[module.id]} tooltip="上移" disabled={fullIndex(module.id) <= 0} onClick={() => onMove(module.id, -1)}><ArrowUp size={15} /></IconTooltipButton>
            <IconTooltipButton className="icon-button" label={'下移' + HOME_MODULE_LABELS[module.id]} tooltip="下移" disabled={fullIndex(module.id) >= modules.length - 1} onClick={() => onMove(module.id, 1)}><ArrowDown size={15} /></IconTooltipButton>
            <IconTooltipButton className="icon-button" label={'切换宽度：' + HOME_MODULE_LABELS[module.id]} tooltip={module.size === 'wide' ? '改为标准宽度' : '改为宽幅'} onClick={() => onResize(module.id)}>{module.size === 'wide' ? <Square size={15} /> : <Maximize2 size={15} />}</IconTooltipButton>
            <IconTooltipButton className="icon-button" label={'隐藏' + HOME_MODULE_LABELS[module.id]} tooltip="隐藏模块" onClick={() => onHide(module.id)}><EyeOff size={15} /></IconTooltipButton>
          </span>
        </div>}
        {children(module.id)}
      </section>)}
    </div>
    {editing && hidden.length > 0 && <div className="hidden-modules" aria-label="已隐藏的模块">
      <strong>已隐藏</strong>
      {hidden.map(module => <button type="button" key={module.id} className="secondary-button" onClick={() => onShow(module.id)}>
        <Eye size={15} aria-hidden="true" /> 显示{HOME_MODULE_LABELS[module.id]}
      </button>)}
    </div>}
    {editing && visible.length === 0 && <p className="subtle-empty">所有模块均已隐藏。可从上方"已隐藏"恢复,或恢复默认布局。</p>}
  </div>;
}