export default function Keypad({ onKey }: { onKey: (k: string) => void }) {
  const keys = ["1","2","3","4","5","6","7","8","9","←","0","C"];
  return (
    <div className="keypad">
      {keys.map((k) => (
        <button key={k} className="key" onClick={() => onKey(k)}>
          {k}
        </button>
      ))}
    </div>
  );
}
