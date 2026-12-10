import { createFileRoute } from '@tanstack/react-router';
import { NewCircle, ShareAsk } from '@/components/calm/new-circle';

// /new starts a circle. /new?c=…&k=… is that circle's page. /new?c=…&yes=… is what the patient opens.
function Page() {
  const { c, k, yes } = Route.useSearch();
  return c && yes ? <ShareAsk circle={c} keyed={yes} /> : <NewCircle circle={c} keyed={k} />;
}

const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

export const Route = createFileRoute('/new')({
  validateSearch: (s: Record<string, unknown>): { c?: string; k?: string; yes?: string } => {
    const c = text(s['c']), k = text(s['k']), yes = text(s['yes']);
    return { ...(c ? { c } : {}), ...(k ? { k } : {}), ...(yes ? { yes } : {}) };
  },
  head: () => ({ meta: [
    { title: 'Start a circle | Dans' },
    { name: 'description', content: 'Open to see what is needed.' },
    { name: 'robots', content: 'noindex' },
    { name: 'referrer', content: 'no-referrer' },
  ] }),
  component: Page,
});
