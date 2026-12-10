// Just enough of the database client for the practice screen: the calls this app makes, on plain arrays.

export type Row = Record<string, any>;
export type Tables = Record<string, Row[]>;

const like = (value: unknown, pattern: string) => new RegExp(`^${pattern.split('%').map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(String(value ?? ''));

export function memoryDb(tables: Tables, stamp: () => string) {
  return {
    from(name: string) {
      const rows = (tables[name] ??= []);
      const filters: ((r: Row) => boolean)[] = [];
      const orders: [string, boolean][] = [];
      let limit = Infinity;
      let action: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
      let payload: Row[] = [];
      let single = false;

      const run = () => {
        const match = (r: Row) => filters.every(f => f(r));
        if (action === 'insert' || action === 'upsert') {
          for (const v of payload) {
            const same = v['key'] !== undefined ? rows.find(r => r['key'] === v['key']) : v['id'] !== undefined ? rows.find(r => r['id'] === v['id']) : undefined;
            if (same && action === 'insert') return { data: null, error: { message: 'duplicate' } };
            if (same) Object.assign(same, v);
            else rows.push({ id: `row-${stamp()}-${rows.length}`, created_at: stamp(), ...v });
          }
          return { data: payload, error: null };
        }
        if (action === 'update') {
          rows.filter(match).forEach(r => Object.assign(r, payload[0]));
          return { data: null, error: null };
        }
        if (action === 'delete') {
          tables[name] = rows.filter(r => !match(r));
          return { data: null, error: null };
        }
        let out = rows.filter(match).map(r => ({ ...r }));
        for (const [col, up] of [...orders].reverse()) out.sort((a, b) => (a[col] === b[col] ? 0 : (a[col] > b[col]) === up ? 1 : -1));
        out = out.slice(0, limit);
        return { data: single ? out[0] ?? null : out, error: null };
      };

      const q: any = {
        select: () => q,
        insert: (v: Row | Row[]) => ((action = 'insert'), (payload = Array.isArray(v) ? v : [v]), q),
        upsert: (v: Row | Row[]) => ((action = 'upsert'), (payload = Array.isArray(v) ? v : [v]), q),
        update: (v: Row) => ((action = 'update'), (payload = [v]), q),
        delete: () => ((action = 'delete'), q),
        eq: (c: string, v: unknown) => (filters.push(r => r[c] === v), q),
        neq: (c: string, v: unknown) => (filters.push(r => r[c] !== v), q),
        in: (c: string, v: unknown[]) => (filters.push(r => v.includes(r[c])), q),
        gte: (c: string, v: string) => (filters.push(r => r[c] >= v), q),
        like: (c: string, v: string) => (filters.push(r => like(r[c], v)), q),
        order: (c: string, o?: { ascending?: boolean }) => (orders.push([c, o?.ascending !== false]), q),
        limit: (n: number) => ((limit = n), q),
        maybeSingle: () => ((single = true), q),
        single: () => ((single = true), q),
        then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
      };
      return q;
    },
  };
}
