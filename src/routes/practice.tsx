import { createFileRoute } from '@tanstack/react-router';
import { PracticeScreen } from '@/components/calm/practice';

export const Route = createFileRoute('/practice')({
  head: () => ({ meta: [
    { title: 'Practice | Dans' },
    { name: 'description', content: 'Try Dans as every person on the care team. No texts are sent.' },
  ] }),
  component: PracticeScreen,
});
