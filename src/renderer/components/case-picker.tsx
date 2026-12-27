import { useEffect, useState } from 'react';
import type { CaseRecord } from '../../shared/cases';
import { CustomSelect } from './custom-select';
import { usePageState } from './page-state';

interface Props {
  label: string;
  value: string;
  onChange(id: string): void;
  optional?: boolean;
  disabled?: boolean;
}

export function CasePicker({ label, value, onChange, optional, disabled = false }: Props) {
  const [query, setQuery] = usePageState('pickerQuery', '');
  const [offset, setOffset] = usePageState('pickerOffset', 0);
  const [items, setItems] = useState<CaseRecord[]>([]);
  const [chosen, setChosen] = useState<CaseRecord>();
  const [total, setTotal] = useState(0);
  const [error, setError] = useState(false);
  const limit = 50;
  useEffect(() => {
    let active = true;
    setError(false);
    const load = () => void window.lawyerWorkbench.cases.list({
      query: query.trim(), scope: 'active', sortBy: 'updatedAt', sortDirection: 'desc', limit, offset
    }).then(result => {
      if (!active) return;
      setItems(result.items);
      setTotal(result.total);
    }).catch(() => { if (active) setError(true); });
    setItems([]);
    const timer = query ? setTimeout(load, 150) : undefined;
    if (!query) load();
    return () => { active = false; clearTimeout(timer); };
  }, [query, offset]);
  useEffect(() => {
    if (!value) { setChosen(undefined); return; }
    const item = items.find(record => record.id === value);
    if (item) { setChosen(item); return; }
    if (chosen?.id === value) return;
    let active = true;
    void window.lawyerWorkbench.cases.get(value).then(record => {
      if (!active) return;
      if (record && !record.deletedAt) setChosen(record);
      else onChange('');
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [items, value, chosen, onChange]);
  const options = chosen && chosen.id === value && !items.some(item => item.id === value) ? [chosen, ...items] : items;
  return <div className="case-picker">
    <input aria-label="按案件名称或案号搜索" placeholder="案件名称或案号" maxLength={200} value={query} disabled={disabled}
      onChange={event => { setQuery(event.target.value); setOffset(0); }} />
    <CustomSelect
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={onChange}
      options={[
        { value: '', label: optional ? '不关联案件' : '请选择案件' },
        ...options.map(item => ({
          value: item.id,
          label: `${item.caseName}${item.caseNumber ? ' · ' + item.caseNumber : ''}`
        }))
      ]}
    />
    {offset > 0 && <button type="button" disabled={disabled} onClick={() => setOffset(offset - limit)}>上一页案件</button>}
    {offset + limit < total && <button type="button" disabled={disabled} onClick={() => setOffset(offset + limit)}>下一页案件</button>}
    {error ? <span role="alert">无法加载案件，请重试。</span> : total === 0 && query && <small>暂无匹配案件</small>}
  </div>;
}
