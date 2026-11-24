'use client';
import { Icon } from '@/components/icons';
export default function ErrorPage({ reset }: { reset: () => void }) { return <div className="empty-state" role="alert"><h1>Connection interrupted.</h1><button className="button" onClick={reset}>Try again <Icon name="arrow"/></button></div>; }
