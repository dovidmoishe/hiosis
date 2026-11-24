'use client';
import { Icon } from '@/components/icons';
export default function AdminError({ reset }: { reset: () => void }) { return <section className="admin-gate" role="alert"><h1>Connection interrupted.</h1><p>We could not open this workspace.</p><button className="button" onClick={reset}>Try again<Icon name="refresh"/></button></section>; }
