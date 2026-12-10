import { createFileRoute } from '@tanstack/react-router';
import { Checkin } from '@/components/calm/checkin';

function Page() {
  const { who } = Route.useParams();
  return <Checkin who={who} />;
}

export const Route = createFileRoute('/checkin/$who')({
  head: () => ({ meta: [
    { title: 'This week | Dans' },
    { name: 'description', content: 'Open to see what is needed.' },
    { property: 'og:title', content: 'Share your availability' },
    { property: 'og:description', content: 'Same as last week, or new times?' },
    { property: 'og:image', content: 'https://dans-support.vercel.app/card-checkin-4.png' },
    { name: 'twitter:card', content: 'summary_large_image' },
  ] }),
  component: Page,
});
