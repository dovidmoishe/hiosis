'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { competitionRequest, message } from '@/lib/competition-client';

export function LocalTournamentSetup() {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  const [matchId, setMatchId] = useState('');
  useEffect(() => {
    if (!running) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function advance() {
      try {
        const result = await competitionRequest<{ matchId?: string; missing?: string[] }>('competitions', 'local-fixture', {});
        if (!active) return;
        if (result.matchId) {
          setMatchId(result.matchId);
          setRunning(false);
        } else {
          setMissing(result.missing ?? []);
          timer = setTimeout(advance, 8000);
        }
      } catch (cause) {
        if (active) { setError(message(cause)); setRunning(false); }
      }
    }
    async function start() {
      try {
        await competitionRequest('competitions', 'local-setup', {});
        if (active) await advance();
      } catch (cause) {
        if (active) { setError(message(cause)); setRunning(false); }
      }
    }
    void start();
    return () => { active = false; clearTimeout(timer); };
  }, [running]);
  if (matchId) return <Link className="button" href={'/matches/' + matchId}>View Falcon vs Zanta</Link>;
  return <>
    <button className="button" disabled={running} onClick={() => {setError(''); setMissing([]); setRunning(true);}}>
      {running ? 'Preparing fixture…' : 'Set up Falcon vs Zanta'}
    </button>
    {running && missing.length > 0 && <p role="status">Waiting for {missing.join(' and ')} to apply. Keep this page open.</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}
