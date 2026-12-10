import { useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, type ReactNode } from 'react';
import { getAuth } from '@/lib/auth.functions';
import { CalmShell } from '@/components/calm/shell';

const signedIn = ['/visits', '/people', '/more', '/notifications', '/summary', '/start'];
const bare = ['/join', '/new', '/maya', '/start', '/checkin', '/login', '/welcome'];
const framed = ['/visits', '/people', '/more', '/notifications', '/summary'];

/** Picks the frame for a page, and sends people to sign in when sign in is on. */
export function CareShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const under = (list: string[]) => list.some(p => pathname.startsWith(p));

  useEffect(() => {
    if (pathname !== '/' && !under(signedIn)) return;
    let alive = true;
    getAuth().then(a => { if (alive && a.required && !a.session) void navigate({ to: '/welcome', replace: true }); }).catch(() => undefined);
    return () => { alive = false; };
  }, [pathname, navigate]);

  if (under(bare)) return <div className="c-app">{children}</div>;
  if (pathname === '/' || under(framed)) return <CalmShell>{children}</CalmShell>;
  return <>{children}</>;
}
