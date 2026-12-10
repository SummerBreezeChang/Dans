import { createFileRoute } from '@tanstack/react-router';
import { MayaWeekChange } from '@/components/calm/maya-week';

export const Route = createFileRoute('/change-week')({
  head: () => ({ meta: [
    { title: 'Change your week | Dans' },
    { name: 'description', content: 'Open to see your week.' },
    { property: 'og:title', content: 'Change your week' },
    { property: 'og:description', content: 'Open to see your week.' },
    { property: 'og:image', content: 'https://dans-support.vercel.app/card-checkin-5.png' },
    { name: 'twitter:card', content: 'summary_large_image' },
  ] }),
  component: MayaWeekChange,
});
