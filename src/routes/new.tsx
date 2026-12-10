import { createFileRoute } from '@tanstack/react-router';
import { NewCircle, ShareAsk } from '@/components/calm/new-circle';
import type { TeamTab } from '@/components/calm/team';

// /new starts a circle. /new?c=…&k=… is that circle's page. /new?c=…&yes=… is what the patient opens.
function Page() {
  const { c, k, yes, tab, v } = Route.useSearch();
  return c && yes ? <ShareAsk circle={c} keyed={yes} /> : <NewCircle circle={c} keyed={k} tab={tab} visit={v} />;
}

const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

export const Route = createFileRoute('/new')({
  validateSearch: (s: Record<string, unknown>): { c?: string; k?: string; yes?: string; tab?: TeamTab; v?: string } => {
    const tab = (['home', 'summary', 'visits', 'team'] as const).find(t => t === s['tab']);
    const c = text(s['c']), k = text(s['k']), yes = text(s['yes']), v = text(s['v']);
    return { ...(c ? { c } : {}), ...(k ? { k } : {}), ...(yes ? { yes } : {}), ...(tab ? { tab } : {}), ...(v ? { v } : {}) };
  },
  head: () => ({ meta: [
    { title: 'Build your care team | Dans' },
    { name: 'description', content: 'Open to see what is needed.' },
    { property: 'og:title', content: 'Build your care team' },
    { property: 'og:description', content: 'Open to see what is needed.' },
    { property: 'og:image', content: 'https://dans-support.vercel.app/card-checkin-6.png' },
    { property: 'og:type', content: 'website' },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'robots', content: 'noindex' },
    { name: 'referrer', content: 'no-referrer' },
  ] }),
  component: Page,
});
