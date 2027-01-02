export default function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  disabled = false,
}: {
  tabs: readonly { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="module-tabs" role="group" aria-label="Pilihan tampilan">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          disabled={disabled}
          aria-pressed={value === t.key}
          onClick={() => onChange(t.key)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
