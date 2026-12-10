// Choosing who does a job: everyone in the circle, marked free or busy for that time. One tap asks them.

export type Choice = { id: string; name: string; free: boolean; current: boolean };

export function WhoList({ job, choices, onPick, note }: { job: string; choices: Choice[]; onPick: (id: string) => void; note?: string }) {
  // Free people first. Busy people can still be asked, because plans change.
  const sorted = [...choices].sort((a, b) => Number(b.free) - Number(a.free));
  return (
    <div className="c-fills" role="group" aria-label={`Who should do ${job}`}>
      {sorted.map(p => (
        <button type="button" key={p.id} className={p.free ? 'c-fill c-fill-mint' : 'c-fill'} disabled={p.current} onClick={() => onPick(p.id)}>
          <strong>{p.name}</strong>
          <small>{p.current ? 'Has it now' : p.free ? 'Free then' : 'Busy then'}</small>
        </button>
      ))}
      {note && <p className="c-muted text-pretty">{note}</p>}
    </div>
  );
}
