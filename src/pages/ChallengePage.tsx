import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ChevronLeft, CheckCircle, Swords, Minus, Plus } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { useRankings } from '../hooks/useRankings';
import { useLeagueSettings } from '../hooks/useLeagueSettings';
import { supabase } from '../lib/supabase';
import { PoolBall } from '../components/PoolBall';
import { GlassCard } from '../components/GlassCard';
import { Button } from '../components/Button';
import { InactivePlayerBanner } from '../components/InactivePlayerBanner';
import { CoachTip } from '../components/CoachTip';
import { EmptyState } from '../components/EmptyState';
import { QueryError } from '../components/QueryError';
import { HeadToHeadStrip } from '../components/HeadToHeadStrip';

type Discipline = '8 Ball' | '9 Ball' | '10 Ball';

const DISCIPLINES: { value: Discipline; ball: number; desc: string }[] = [
  { value: '8 Ball', ball: 8, desc: 'Classic — BCA rules, pocket the 8 last' },
  { value: '9 Ball', ball: 9, desc: 'Fast-paced — modified BCA, call the 9' },
  { value: '10 Ball', ball: 10, desc: 'Strategic — call shot, 10 in the middle' },
];

export default function ChallengePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { player } = useAuthStore();
  const { data: rankings = [], isLoading: rankingsLoading, isError, refetch, isRefetching } = useRankings();
  // The confirmation screen used to print a hardcoded "7 days" here while the
  // league ran on a 2-day window — so a player was told they had a week to get
  // an answer on a challenge that died in 48 hours. The expiry is a league
  // setting and create-challenge stamps expires_at from that same setting, so
  // this reads it rather than restating it.
  const { data: leagueSettings } = useLeagueSettings();
  // Read, not restated, for the same reason: this screen used to refuse anything
  // under a typed-in 6 whatever the league had set in Admin.
  const minRace = leagueSettings?.min_race ?? 5;
  const expiryDays = leagueSettings?.challenge_expiry_days ?? 2;
  const expiryLabel = expiryDays === 1 ? '24 hours' : expiryDays === 2 ? '48 hours' : `${expiryDays} days`;

  const target   = rankings.find((r) => r.player.id === id);
  const myRanking = rankings.find((r) => r.player.id === player?.id);
  const [discipline, setDiscipline] = useState<Discipline | null>(null);
  const [race, setRace]             = useState(7);
  const [raceInput, setRaceInput]   = useState('7');
  const [raceError, setRaceError]   = useState('');
  const [sending, setSending]       = useState(false);
  const [sent, setSent]             = useState(false);
  const [error, setError]           = useState('');

  if (!target) {
    // Rankings still loading — show a skeleton instead of a blank screen.
    if (rankingsLoading) {
      return (
        <div className="min-h-screen px-4 pt-4 space-y-4">
          <div className="skeleton h-8 w-24" />
          <div className="skeleton h-40 rounded-xl" />
          <div className="skeleton h-64 rounded-xl" />
        </div>
      );
    }
    // Fetch failed with no cached data — offer a retry instead of a misleading
    // "Player Not Found" for what may be a perfectly valid challenge link.
    if (isError && rankings.length === 0) {
      return (
        <div className="min-h-screen px-4 pt-8">
          <QueryError onRetry={() => refetch()} retrying={isRefetching} />
        </div>
      );
    }
    return (
      <div className="min-h-screen px-4 pt-8">
        <EmptyState
          icon="🎱"
          title="Player Not Found"
          message="This player isn't on the active list. They may be inactive, or the link is out of date."
          action={
            <Button variant="primary" onClick={() => navigate('/rankings')}>
              Back to Rankings
            </Button>
          }
        />
      </div>
    );
  }

  const handleRaceChange = (val: string) => {
    setRaceInput(val);
    const n = parseInt(val, 10);
    if (!val || isNaN(n)) {
      setRaceError('Enter a race length.');
    } else if (n < minRace) {
      setRaceError(`Minimum race length is ${minRace}.`);
    } else {
      setRaceError('');
      setRace(n);
    }
  };

  const handleSend = async () => {
    if (!discipline || raceError || race < minRace) return;
    setSending(true);
    setError('');
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setError('Session expired — please log in again.'); setSending(false); return; }
    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/create-challenge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ challenged_player_id: id, discipline, race_length: race }),
      });
      // A failing function can return a non-JSON body; don't let that throw.
      const json = await res.json().catch(() => ({})) as { challenge_id?: string; error?: string };
      // res.ok matters as much as json.error: a Supabase gateway 401 is
      // {"code":401,"message":"Invalid JWT"} with no `error` key at all, and
      // testing json.error alone would fall through to the "Challenge Sent!"
      // screen for a challenge that was never created.
      if (!res.ok || json.error) {
        setError(json.error ?? 'Could not send that challenge. Please try again.');
        return;
      }
      setSent(true);
    } catch {
      setError('Network error — please try again.');
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-6">
        <motion.div
          initial={{ scale: 0.5, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 400, damping: 20 }}
          className="text-center"
        >
          <motion.div
            animate={{ rotate: [0, -10, 10, -5, 5, 0] }}
            transition={{ duration: 0.6, delay: 0.3 }}
            className="text-7xl mb-6"
          >
            ⚔️
          </motion.div>
          <h1 className="font-[Bebas_Neue] text-5xl text-[#E8E2D6] mb-2">Challenge Sent!</h1>
          <p className="text-[#9CA3AF] font-[Barlow] mb-8">
            {target.player.full_name} has {expiryLabel} to respond.
          </p>
          <PoolBall position={target.ranking.position} size={80} className="mx-auto mb-8" />
          <Button variant="secondary" onClick={() => navigate('/challenges')}>
            View My Challenges
          </Button>
        </motion.div>
      </div>
    );
  }

  // One screen, not a three-step wizard: discipline, race and the send button
  // are all visible together, so sending a challenge is pick, adjust, tap.
  // The send stays disabled until the same conditions the old Next buttons
  // enforced are met (a discipline, a race at or over the league minimum, an active opponent).
  const canSend = !!discipline && !raceError && race >= minRace;

  return (
    <div className="min-h-screen px-4 pt-4 pb-8">
      {/* Header */}
      <div className="flex items-center gap-3 mb-4">
        <button onClick={() => navigate(-1)} className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center" aria-label="Back">
          <ChevronLeft size={24} className="text-[#9CA3AF]" />
        </button>
        <h1 className="font-[Bebas_Neue] text-3xl text-[#E8E2D6]">Send a Challenge</h1>
      </div>

      {/* Inactive player warning */}
      {target && !target.player.is_active && (
        <InactivePlayerBanner playerName={target.player.full_name} />
      )}

      {/* Opponent preview */}
      <GlassCard className="p-4 flex items-center gap-3 mb-5">
        <PoolBall position={target.ranking.position} size={44} />
        <div>
          <div className="font-[Barlow] font-semibold text-[#E8E2D6]">{target.player.full_name}</div>
          <div className="text-[#9CA3AF] text-xs font-[Azeret_Mono] flex items-center gap-1">
            Rank #{target.ranking.position}
            <CoachTip id="challenge.range" size={12} />
          </div>
        </div>
        <div className="ml-auto text-2xl font-[Bebas_Neue] text-[#9CA3AF]">VS</div>
        {myRanking && <PoolBall position={myRanking.ranking.position} size={44} />}
      </GlassCard>

      {player && target && player.id !== target.player.id && (
        <HeadToHeadStrip
          myPlayerId={player.id}
          opponentId={target.player.id}
          opponentName={target.player.full_name}
          myRank={myRanking?.ranking.position}
          opponentRank={target.ranking.position}
          compact
          className="mb-5"
        />
      )}

      <div className="space-y-5">
        {/* Discipline */}
        <section aria-labelledby="discipline-heading" className="space-y-2">
          <h2 id="discipline-heading" className="font-[Bebas_Neue] text-xl text-[#E8E2D6]">Discipline</h2>
          {DISCIPLINES.map((d) => (
            <GlassCard
              key={d.value}
              hover
              onClick={() => setDiscipline(d.value)}
              className="p-3 flex items-center gap-3"
              glow={discipline === d.value}
            >
              <PoolBall position={d.ball} size={36} className="shrink-0" decorative />
              <div className="flex-1">
                <div className="font-[Bebas_Neue] text-xl text-[#E8E2D6]">{d.value}</div>
                <div className="text-[#9CA3AF] text-xs font-[Barlow]">{d.desc}</div>
              </div>
              {discipline === d.value && <CheckCircle size={20} className="text-[#EF4444] shrink-0" />}
            </GlassCard>
          ))}
        </section>

        {/* Race length */}
        <GlassCard className="p-4 text-center">
          <h2 className="font-[Bebas_Neue] text-xl text-[#E8E2D6] mb-2">Race Length</h2>
          <div className="flex items-center justify-center gap-5">
            <button
              onClick={() => { const n = Math.max(minRace, race - 1); setRace(n); setRaceInput(String(n)); setRaceError(''); }}
              className="w-12 h-12 rounded-full bg-[#252525] border border-[#333] flex items-center justify-center active:scale-95 transition-transform"
              aria-label="Shorter race"
            >
              <Minus size={20} className="text-[#9CA3AF]" />
            </button>
            <div className="w-24 text-center">
              <input aria-label="Race length"
                type="number"
                value={raceInput}
                onChange={(e) => handleRaceChange(e.target.value)}
                min={minRace}
                className="w-full text-center bg-transparent font-[Azeret_Mono] font-bold text-5xl text-[#E8E2D6] focus:outline-none"
              />
            </div>
            <button
              onClick={() => { const n = race + 1; setRace(n); setRaceInput(String(n)); setRaceError(''); }}
              className="w-12 h-12 rounded-full bg-[#252525] border border-[#333] flex items-center justify-center active:scale-95 transition-transform"
              aria-label="Longer race"
            >
              <Plus size={20} className="text-[#9CA3AF]" />
            </button>
          </div>
          <div className="text-sm mt-2 font-[Barlow] text-[#EF4444]">
            {raceError || `First to ${race} wins`}
          </div>
          <div className="text-[#9CA3AF] text-xs font-[Barlow] mt-1 flex items-center justify-center gap-1">
            Minimum race to {minRace} · No maximum
            <CoachTip id="race.min" size={12} />
          </div>
        </GlassCard>

        {/* Live summary -- replaces the old step-3 summary card. aria-live so a
            screen reader hears the challenge change as the choices change. */}
        <p aria-live="polite" className="text-center text-sm font-[Barlow] text-[#9CA3AF]">
          {discipline
            ? <><span className="text-[#E8E2D6] font-semibold">{discipline}</span>, first to {race} vs {target.player.full_name} (#{target.ranking.position}). They must answer within {expiryLabel}.</>
            : 'Pick a discipline to send this challenge.'}
        </p>

        {/* Match fee reminder */}
        <GlassCard className="p-4">
          <div className="text-[#F59E0B] text-sm font-[Barlow] leading-relaxed">
            💰 <strong>Match Fee: $5 per player.</strong> Use the envelope at the venue or pay digitally — you'll select your method when submitting the result.
          </div>
        </GlassCard>

        {error && (
          <div className="text-[#EF4444] text-sm font-[Barlow] text-center p-3 bg-[#EF4444]/10 rounded-lg border border-[#EF4444]/20">
            {error}
          </div>
        )}

        <Button
          variant="primary"
          fullWidth
          size="lg"
          loading={sending}
          disabled={!target?.player.is_active || !canSend}
          style={{ opacity: target?.player.is_active && canSend ? 1 : 0.4, cursor: target?.player.is_active && canSend ? 'pointer' : 'not-allowed' }}
          onClick={handleSend}
        >
          <Swords size={18} /> Send Challenge ⚔️
        </Button>
      </div>
    </div>
  );
}
