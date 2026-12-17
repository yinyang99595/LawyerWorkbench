export function DateShortcuts({ onPick }: { onPick(value: string): void }) {
  return <span className="date-shortcuts">{(['今天', '明天', '下周'] as const).map((name, index) =>
    <button key={name} type="button" className="text-button" onClick={() => {
      const day = new Date();
      day.setDate(day.getDate() + [0, 1, 7][index]);
      onPick(new Date(day.getTime() - day.getTimezoneOffset() * 60000).toISOString().slice(0, 10));
    }}>{name}</button>)}</span>;
}
