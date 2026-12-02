import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { BetPick, Player, TeamLineup } from '../types/models';
import {
  computeMatchOdds,
  getPlayerFutOverall,
  recalculateAfterManualSwap,
} from '../engine/mathEngine';
import { VotingModal } from './VotingModal';
import { FutCardDetailModal } from './FutCard';
import {
  buildPairedTeamRows,
  computeLiveTeamAvgAttrs,
  DualTeamKiviatChart,
  DualTeamKiviatChartProps,
} from './AdminBackofficeView';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Coins,
  Lock,
  LogIn,
  Trophy,
  Vote,
  X,
  XCircle,
} from 'lucide-react';

const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'In Preparazione',
  OPEN_FOR_BETS: 'Scommesse Aperte',
  IN_PLAY: 'In Corso',
  VOTING_OPEN: 'Votazioni Aperte',
  ARCHIVED: 'Conclusa',
};

function resolveTeamPlayers(
  team: TeamLineup | undefined,
  playerMap: Map<string, Player>
): Player[] {
  if (!team) return [];
  const orderedIds = [
    ...(team.gk_id ? [team.gk_id] : []),
    ...team.outfield_ids,
  ];
  const uniqueIds = Array.from(new Set(orderedIds));
  return uniqueIds
    .map((id) => playerMap.get(id))
    .filter((p): p is Player => Boolean(p))
    .slice(0, 5);
}

export const MatchHomeView: React.FC<{
  onOpenLogin?: () => void;
}> = ({ onOpenLogin }) => {
  const {
    match,
    players,
    currentUser,
    currentPlayer,
    isLoggedIn,
    isDirettore,
    config,
    placeBet,
    loginWithGoogle,
  } = useApp();

  const [selectedPick, setSelectedPick] = useState<BetPick>('1');
  const [betAmount, setBetAmount] = useState<number>(25);
  const [isVotingModalOpen, setIsVotingModalOpen] = useState(false);
  const [inspectedPlayer, setInspectedPlayer] = useState<Player | null>(null);
  const [isLockedPlayerAlertOpen, setIsLockedPlayerAlertOpen] = useState(false);
  const [pinnedPairIndex, setPinnedPairIndex] = useState<number | null>(null);
  const [hoveredPairIndex, setHoveredPairIndex] = useState<number | null>(null);
  const [dismissedCancelKey, setDismissedCancelKey] = useState<string | null>(null);

  const canViewCardsAndDirectRadar = useMemo(() => {
    if (isDirettore) return true;
    const completedVotes = currentPlayer?.stats?.votes_completed_matches ?? 0;
    return (
      currentUser?.auth_status === 'VALIDATED' &&
      Boolean(currentPlayer) &&
      completedVotes >= 4
    );
  }, [isDirettore, currentUser?.auth_status, currentPlayer]);

  const handleSelectPitchPlayer = (player: Player) => {
    if (canViewCardsAndDirectRadar) {
      setInspectedPlayer(player);
    } else {
      setIsLockedPlayerAlertOpen(true);
    }
  };

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players]
  );

  const team1Players = useMemo(
    () => resolveTeamPlayers(match?.team_1, playerMap),
    [match?.team_1, playerMap]
  );

  const team2Players = useMemo(
    () => resolveTeamPlayers(match?.team_2, playerMap),
    [match?.team_2, playerMap]
  );

  const userExistingBet = currentPlayer && match
    ? match.bets[currentPlayer.id]
    : undefined;

  const isConvocatoInMatch = Boolean(
    currentPlayer && match?.convocati_ids.includes(currentPlayer.id)
  );
  const hasAlreadyVoted = Boolean(
    currentPlayer &&
      match?.voting_tracker.voters_completed_ids.includes(currentPlayer.id)
  );

  // 1X2 distribution
  const betDistribution = useMemo(() => {
    if (!match) {
      return { count1: 0, countX: 0, count2: 0, pct1: 33, pctX: 34, pct2: 33, totalBets: 0 };
    }
    const entries = Object.values(match.bets);
    const totalBets = entries.length;
    if (totalBets === 0) {
      return { count1: 0, countX: 0, count2: 0, pct1: 33, pctX: 34, pct2: 33, totalBets: 0 };
    }
    const c1 = entries.filter((b) => b.pick === '1').length;
    const cX = entries.filter((b) => b.pick === 'X').length;
    const c2 = entries.filter((b) => b.pick === '2').length;
    return {
      count1: c1,
      countX: cX,
      count2: c2,
      pct1: Math.round((c1 / totalBets) * 100),
      pctX: Math.round((cX / totalBets) * 100),
      pct2: Math.round((c2 / totalBets) * 100),
      totalBets,
    };
  }, [match?.bets]);

  const maxAllowedBet = useMemo(() => {
    const balance = currentPlayer?.stats.tokens ?? 0;
    if (config.max_bet_amount) {
      return Math.min(balance, config.max_bet_amount);
    }
    return balance;
  }, [currentPlayer, config.max_bet_amount]);

  const liveOdds = useMemo(() => {
    if (!match) return { '1': 1.85, 'X': 3.5, '2': 1.85 };
    if (match.status === 'DRAFT' || match.status === 'OPEN_FOR_BETS') {
      return computeMatchOdds(
        match.team_1.total_power,
        match.team_2.total_power,
        config
      );
    }
    return match.odds;
  }, [match, config]);

  const effectiveBetAmount = Math.min(
    Math.max(1, betAmount),
    Math.max(1, maxAllowedBet)
  );
  const potentialPayout = match
    ? Math.round(effectiveBetAmount * liveOdds[selectedPick])
    : 0;

  const statusLabel = match
    ? STATUS_LABELS[match.status] ?? 'Scommesse Aperte'
    : 'In Organizzazione';

  const activeBalancePercentage = useMemo(() => {
    if (!match) return 100;
    const convocatiPlayers = match.convocati_ids
      .map((id) => playerMap.get(id))
      .filter((p): p is Player => Boolean(p));
    if (convocatiPlayers.length !== 10) return 100;
    try {
      const evaluated = recalculateAfterManualSwap(
        convocatiPlayers,
        { gk_id: match.team_1.gk_id, outfield_ids: match.team_1.outfield_ids },
        { gk_id: match.team_2.gk_id, outfield_ids: match.team_2.outfield_ids },
        config
      );
      return evaluated.micro.balance_percentage;
    } catch {
      return 100;
    }
  }, [match, playerMap, config]);

  const getRoleBadgeClasses = (role: 'POR' | 'DIF' | 'TUT' | 'ATT') => {
    if (role === 'POR') {
      return 'bg-amber-500/20 text-amber-300 border border-amber-500/30';
    }
    if (role === 'DIF') {
      return 'bg-sky-500/20 text-sky-300 border border-sky-500/30';
    }
    if (role === 'ATT') {
      return 'bg-rose-500/20 text-rose-300 border border-rose-500/30';
    }
    return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
  };

  const triggerLogin = () => {
    if (onOpenLogin) {
      onOpenLogin();
    } else {
      loginWithGoogle();
    }
  };

  const cancelledBetNotificationKey =
    match && userExistingBet?.status === 'CANCELLED'
      ? `${match.id}_${userExistingBet.pick}_${userExistingBet.amount}`
      : null;

  const showCancelledBetBanner = Boolean(
    cancelledBetNotificationKey &&
      dismissedCancelKey !== cancelledBetNotificationKey
  );

  return (
    <div className="space-y-6">
      {/* Top Notification Banner when User's Bet was Cancelled due to Lineup Change */}
      {match && userExistingBet?.status === 'CANCELLED' && showCancelledBetBanner && (
        <div
          role="alert"
          className="bg-amber-950/40 border border-amber-500/40 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-md"
        >
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-amber-300">
                Scommessa annullata e rimborsata per cambio formazione
              </div>
              <div className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                La formazione della partita è cambiata e le quote 1X2 sono variate. Poiché hai disattivato &ldquo;Accetta variazioni di quota&rdquo;, la tua puntata di{' '}
                <strong className="text-white">{userExistingBet.amount} Token</strong> sul segno{' '}
                <strong className="text-white">&lsquo;{userExistingBet.pick}&rsquo;</strong> è stata annullata e i{' '}
                <strong className="text-amber-300">{userExistingBet.amount} Token</strong> sono stati rimborsati sul tuo saldo.
                {match.status === 'OPEN_FOR_BETS' &&
                  ' Puoi piazzare una nuova scommessa con le quote aggiornate.'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDismissedCancelKey(cancelledBetNotificationKey)}
            className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-semibold text-xs whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Ho capito
          </button>
        </div>
      )}

      {/* Compact Voting Banner if voting window is open */}
      {match && match.status === 'VOTING_OPEN' && isConvocatoInMatch && (
        <div className="bg-emerald-950/40 border border-emerald-500/30 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-md">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <Vote className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">
                {hasAlreadyVoted
                  ? 'Votazione completata!'
                  : 'Vota i compagni di squadra e riscatta i tuoi Token'}
              </div>
              <div className="text-xs text-slate-400">
                {hasAlreadyVoted
                  ? `+${config.attendance_reward_tokens} Token Presenza accreditati sul tuo wallet.`
                  : `5 valutazioni veloci per ricevere +${config.attendance_reward_tokens} Token Presenza.`}
              </div>
            </div>
          </div>
          {!hasAlreadyVoted ? (
            <button
              type="button"
              onClick={() => setIsVotingModalOpen(true)}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              Vota Ora (+{config.attendance_reward_tokens} Token)
            </button>
          ) : (
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400 shrink-0">
              <CheckCircle2 className="w-4 h-4" /> Riscatto eseguito
            </div>
          )}
        </div>
      )}

      {/* Main Pitch & Bets Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Pitch Column: First visual element */}
        <div className="lg:col-span-7 space-y-3">
          {/* Pitch Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">
                {match ? match.date_label : 'Prossima Partita'}
              </span>
              <span className="text-slate-600">·</span>
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {statusLabel}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {match && match.score.team_1 !== null && match.score.team_2 !== null && (
                <div className="text-sm font-display font-bold text-white font-mono-tabular">
                  Risultato: {match.score.team_1} - {match.score.team_2}
                </div>
              )}
            </div>
          </div>

          {/* 5vs5 Futsal Field with Goals & Symmetrical Pentagon Formations */}
          <div className="relative rounded-3xl bg-gradient-to-b from-emerald-950/90 via-emerald-900/55 to-emerald-950/90 border border-emerald-500/25 overflow-hidden shadow-xl min-h-[640px] sm:min-h-[680px] flex flex-col">
            {/* Outer Pitch Boundary */}
            <div className="pointer-events-none absolute inset-3 border-2 border-emerald-300/25 rounded-2xl" />

            {/* Top Goal & Penalty Box (I Gabry) */}
            <div className="pointer-events-none absolute top-0.5 left-1/2 -translate-x-1/2 w-28 sm:w-32 h-3 bg-emerald-950/95 border-x-2 border-t-2 border-white/80 rounded-t-md shadow-inner overflow-hidden z-10">
              <div
                className="w-full h-full opacity-40"
                style={{
                  backgroundImage:
                    'radial-gradient(circle, rgba(255,255,255,0.65) 1px, transparent 1px)',
                  backgroundSize: '4px 4px',
                }}
              />
            </div>
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 w-48 sm:w-56 h-16 border-x border-b border-emerald-300/25 rounded-b-2xl" />

            {/* Midfield Line & Circle */}
            <div className="pointer-events-none absolute left-3 right-3 top-1/2 h-px bg-emerald-300/30" />
            <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-24 h-24 rounded-full border border-emerald-300/25" />
            <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-emerald-300/50" />

            {/* Bottom Goal & Penalty Box (I Piero) */}
            <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 w-48 sm:w-56 h-16 border-x border-t border-emerald-300/25 rounded-t-2xl" />
            <div className="pointer-events-none absolute bottom-0.5 left-1/2 -translate-x-1/2 w-28 sm:w-32 h-3 bg-emerald-950/95 border-x-2 border-b-2 border-white/80 rounded-b-md shadow-inner overflow-hidden z-10">
              <div
                className="w-full h-full opacity-40"
                style={{
                  backgroundImage:
                    'radial-gradient(circle, rgba(255,255,255,0.65) 1px, transparent 1px)',
                  backgroundSize: '4px 4px',
                }}
              />
            </div>

            {!match ? (
              /* Pitch Empty State when no match is active */
              <div className="relative z-10 my-auto py-16 flex flex-col items-center justify-center text-center px-4">
                <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mb-4">
                  <Calendar className="w-7 h-7" />
                </div>
                <h3 className="text-lg font-display font-bold text-white">
                  Nessuna partita in programma
                </h3>
                <p className="text-xs text-slate-300 mt-1.5 max-w-sm leading-relaxed">
                  La prossima formazione è in fase di organizzazione. Non appena Il Direttore pubblicherà la partita, potrai vedere le squadre e puntare i tuoi token.
                </p>
              </div>
            ) : (
              <div className="relative z-10 flex-1 grid grid-rows-2">
                {/* =========================================================
                    TOP HALF — I GABRY (Pentagon 1-2-2 facing down)
                   ========================================================= */}
                <div className="relative flex flex-col justify-between pt-9 pb-5 sm:pt-10 sm:pb-6 px-4 sm:px-8">
                  {/* Corner Team Label & Score (Fixed so it does not shift rows) */}
                  <div className="pointer-events-none absolute top-4 left-5 right-5 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 bg-slate-950/55 backdrop-blur-sm px-2.5 py-1 rounded-lg border border-white/15">
                      <span className="w-2 h-2 rounded-full bg-white shadow" />
                      <span className="text-[11px] font-bold text-white tracking-wider">
                        i Gabry
                      </span>
                    </div>
                    {match.score.team_1 !== null && (
                      <span className="text-lg font-display font-extrabold text-white bg-slate-950/60 px-2.5 py-0.5 rounded-lg border border-white/15">
                        {match.score.team_1}
                      </span>
                    )}
                  </div>

                  {/* Row 1 (Pentagon Top Vertex): Player 1 */}
                  <div className="relative z-10 flex items-center justify-center">
                    {team1Players[0] && (
                      <PitchPlayerToken
                        player={team1Players[0]}
                        teamVariant="light"
                        onSelect={handleSelectPitchPlayer}
                      />
                    )}
                  </div>

                  {/* Row 2 (Pentagon Wide Pair): Players 2 & 3 */}
                  <div className="relative z-10 flex items-center justify-between w-full max-w-[500px] mx-auto">
                    {team1Players.slice(1, 3).map((p) => (
                      <PitchPlayerToken
                        key={p.id}
                        player={p}
                        teamVariant="light"
                        onSelect={handleSelectPitchPlayer}
                      />
                    ))}
                  </div>

                  {/* Row 3 (Pentagon Inner Pair): Players 4 & 5 */}
                  <div className="relative z-10 flex items-center justify-center gap-3 sm:gap-10 w-full max-w-[380px] mx-auto">
                    {team1Players.slice(3, 5).map((p) => (
                      <PitchPlayerToken
                        key={p.id}
                        player={p}
                        teamVariant="light"
                        onSelect={handleSelectPitchPlayer}
                      />
                    ))}
                  </div>
                </div>

                {/* =========================================================
                    BOTTOM HALF — I PIERO (Pentagon 2-2-1 facing up)
                   ========================================================= */}
                <div className="relative flex flex-col justify-between pt-5 pb-9 sm:pt-6 sm:pb-10 px-4 sm:px-8">
                  {/* Row 1 (Pentagon Inner Pair): Players 4 & 5 */}
                  <div className="relative z-10 flex items-center justify-center gap-3 sm:gap-10 w-full max-w-[380px] mx-auto">
                    {team2Players.slice(3, 5).map((p) => (
                      <PitchPlayerToken
                        key={p.id}
                        player={p}
                        teamVariant="dark"
                        onSelect={handleSelectPitchPlayer}
                      />
                    ))}
                  </div>

                  {/* Row 2 (Pentagon Wide Pair): Players 2 & 3 */}
                  <div className="relative z-10 flex items-center justify-between w-full max-w-[500px] mx-auto">
                    {team2Players.slice(1, 3).map((p) => (
                      <PitchPlayerToken
                        key={p.id}
                        player={p}
                        teamVariant="dark"
                        onSelect={handleSelectPitchPlayer}
                      />
                    ))}
                  </div>

                  {/* Row 3 (Pentagon Bottom Vertex): Player 1 */}
                  <div className="relative z-10 flex items-center justify-center">
                    {team2Players[0] && (
                      <PitchPlayerToken
                        player={team2Players[0]}
                        teamVariant="dark"
                        onSelect={handleSelectPitchPlayer}
                      />
                    )}
                  </div>

                  {/* Corner Team Label & Score (Fixed so it does not shift rows) */}
                  <div className="pointer-events-none absolute bottom-4 left-5 right-5 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 bg-slate-950/65 backdrop-blur-sm px-2.5 py-1 rounded-lg border border-sky-400/25">
                      <span className="w-2 h-2 rounded-full bg-sky-400 shadow" />
                      <span className="text-[11px] font-bold text-white tracking-wider">
                        i Piero
                      </span>
                    </div>
                    {match.score.team_2 !== null && (
                      <span className="text-lg font-display font-extrabold text-sky-400 bg-slate-950/65 px-2.5 py-0.5 rounded-lg border border-sky-400/25">
                        {match.score.team_2}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Bets Column */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-lg">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Coins className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-bold text-white">Scommesse 1X2</h3>
              </div>
              {isLoggedIn && currentPlayer && (
                <span className="text-xs font-mono-tabular text-slate-300">
                  Saldo: <strong className="text-amber-400">{currentPlayer.stats.tokens}</strong> Token
                </span>
              )}
            </div>

            {!match ? (
              <div className="py-12 flex flex-col items-center justify-center text-center px-4">
                <div className="w-11 h-11 rounded-2xl bg-slate-950 border border-slate-800 text-slate-400 flex items-center justify-center mb-3">
                  <Lock className="w-5 h-5" />
                </div>
                <div className="text-sm font-semibold text-white">
                  Scommesse al momento chiuse
                </div>
                <div className="text-xs text-slate-400 mt-1 max-w-xs leading-relaxed">
                  Le quote 1X2 apriranno non appena Il Direttore pubblicherà la formazione della prossima partita.
                </div>
              </div>
            ) : (
              <>
                {/* 1X2 Odds Selector */}
                <div className="mt-4">
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { pick: '1' as BetPick, label: '1 · i Gabry', odds: liveOdds['1'] },
                        { pick: 'X' as BetPick, label: 'X · Pari', odds: liveOdds['X'] },
                        { pick: '2' as BetPick, label: '2 · i Piero', odds: liveOdds['2'] },
                      ] as const
                    ).map((opt) => {
                      const hasActiveLockedBet = Boolean(
                        userExistingBet && userExistingBet.status !== 'CANCELLED'
                      );
                      const isSelected =
                        (hasActiveLockedBet ? userExistingBet?.pick : selectedPick) === opt.pick;
                      return (
                        <button
                          key={opt.pick}
                          type="button"
                          disabled={
                            hasActiveLockedBet ||
                            match.status !== 'OPEN_FOR_BETS' ||
                            !isLoggedIn
                          }
                          onClick={() => setSelectedPick(opt.pick)}
                          className={`min-h-[58px] rounded-2xl border p-2.5 flex flex-col items-center justify-center transition-all ${
                            isSelected
                              ? 'bg-emerald-500/20 border-emerald-400 text-white shadow-sm'
                              : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                          } ${
                            hasActiveLockedBet || match.status !== 'OPEN_FOR_BETS' || !isLoggedIn
                              ? 'opacity-85'
                              : 'cursor-pointer'
                          }`}
                        >
                          <span className="text-[11px] font-medium text-slate-300">
                            {opt.label}
                          </span>
                          <span className="text-lg font-display font-extrabold text-amber-300 font-mono-tabular mt-0.5">
                            {opt.odds.toFixed(2)}x
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Auth Gate & Betting Action */}
                <div className="mt-5 space-y-3">
                  {userExistingBet?.status === 'CANCELLED' && (
                    <div className="bg-amber-950/20 border border-amber-500/30 rounded-2xl p-4 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-amber-400 font-semibold">
                          Scommessa Annullata e Rimborsata
                        </span>
                        <span className="text-slate-400 text-[11px]">
                          Cambio formazione
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300">
                        A seguito di una variazione nelle formazioni le quote sono cambiate. In base alle tue impostazioni profilo, la puntata di{' '}
                        <strong className="text-white">{userExistingBet.amount} Token</strong> sul segno{' '}
                        <strong className="text-white">{userExistingBet.pick}</strong> è stata annullata e rimborsata sul tuo saldo.
                      </p>
                    </div>
                  )}

                  {!isLoggedIn ? (
                    <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 text-center space-y-3">
                      <div className="text-xs text-slate-400">
                        Accedi con il tuo account per puntare i tuoi Token sulla partita.
                      </div>
                      <button
                        type="button"
                        onClick={triggerLogin}
                        className="w-full py-2.5 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        Accedi per Scommettere
                      </button>
                    </div>
                  ) : currentUser?.auth_status !== 'VALIDATED' || !currentPlayer ? (
                    <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 text-xs text-slate-400 space-y-2">
                      <div className="font-semibold text-amber-400">
                        Profilo in attesa di validazione
                      </div>
                      <p>
                        Per scommettere, associa il tuo profilo giocatore nella scheda <strong>Profilo</strong>.
                      </p>
                    </div>
                  ) : userExistingBet && userExistingBet.status !== 'CANCELLED' ? (
                    (() => {
                      const betStatus = userExistingBet.status ?? 'PENDING';
                      if (betStatus === 'WON') {
                        const netGain =
                          userExistingBet.potential_payout - userExistingBet.amount;
                        return (
                          <div className="bg-emerald-950/35 border border-emerald-500/45 rounded-2xl p-4 space-y-2.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-emerald-300 font-bold flex items-center gap-1.5">
                                <Trophy className="w-4 h-4 text-emerald-400" />
                                Scommessa Vinta!
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-500/35 text-emerald-300 font-mono text-[10px] font-bold uppercase tracking-wider">
                                VINTA
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-2 pt-1">
                              <div>
                                <div className="text-[11px] text-slate-400">Pronostico</div>
                                <div className="text-base font-display font-bold text-white">
                                  Segno {userExistingBet.pick} ({match.odds[userExistingBet.pick].toFixed(2)}x)
                                </div>
                              </div>
                              <div className="text-right font-mono-tabular">
                                <div className="text-[11px] text-slate-400">
                                  Puntata: {userExistingBet.amount} Token
                                </div>
                                <div className="text-base font-bold text-emerald-300">
                                  Incasso: +{userExistingBet.potential_payout} Token
                                </div>
                                <div className="text-[10px] text-emerald-400/90">
                                  (+{netGain} netti)
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      if (betStatus === 'LOST') {
                        return (
                          <div className="bg-rose-950/35 border border-rose-500/45 rounded-2xl p-4 space-y-2.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-rose-300 font-bold flex items-center gap-1.5">
                                <XCircle className="w-4 h-4 text-rose-400" />
                                Scommessa Persa
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-500/35 text-rose-300 font-mono text-[10px] font-bold uppercase tracking-wider">
                                PERSA
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-2 pt-1">
                              <div>
                                <div className="text-[11px] text-slate-400">Pronostico</div>
                                <div className="text-base font-display font-bold text-white">
                                  Segno {userExistingBet.pick} ({match.odds[userExistingBet.pick].toFixed(2)}x)
                                </div>
                                {match.score.winner && (
                                  <div className="text-[11px] text-rose-300/80 mt-0.5">
                                    Esito partita: Segno {match.score.winner}
                                  </div>
                                )}
                              </div>
                              <div className="text-right font-mono-tabular">
                                <div className="text-[11px] text-slate-400">
                                  Puntata: {userExistingBet.amount} Token
                                </div>
                                <div className="text-base font-bold text-rose-400">
                                  Perso: -{userExistingBet.amount} Token
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div className="bg-emerald-950/20 border border-emerald-500/30 rounded-2xl p-4 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-emerald-400 font-semibold flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Scommessa Piazzata
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-slate-300 font-mono text-[10px] font-semibold uppercase tracking-wider">
                              IN CORSO
                            </span>
                          </div>
                          <div className="flex items-baseline justify-between pt-1">
                            <div>
                              <div className="text-[11px] text-slate-400">Pronostico</div>
                              <div className="text-base font-display font-bold text-white">
                                Segno {userExistingBet.pick} ({match.odds[userExistingBet.pick].toFixed(2)}x)
                              </div>
                            </div>
                            <div className="text-right font-mono-tabular">
                              <div className="text-[11px] text-slate-400">
                                Puntata: {userExistingBet.amount} Token
                              </div>
                              <div className="text-base font-bold text-amber-300">
                                Vincita potenziale: +{userExistingBet.potential_payout} Token
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : match.status !== 'OPEN_FOR_BETS' ? (
                    !userExistingBet && (
                      <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 text-xs text-slate-400 flex items-center gap-2">
                        <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                        <span>Scommesse chiuse per questo incontro.</span>
                      </div>
                    )
                  ) : currentPlayer.stats.tokens <= 0 ? (
                    <div className="bg-rose-950/20 border border-rose-500/30 rounded-2xl p-4 text-xs text-rose-300 space-y-1">
                      <div className="font-semibold text-rose-400">Saldo Token Esaurito</div>
                      <p className="text-slate-400">
                        Nessun bailout: gioca in campo nella prossima partita e completa le votazioni per ricevere nuovi Token.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div>
                        <div className="flex items-center justify-between text-xs mb-1.5">
                          <span className="text-slate-300">Puntata:</span>
                          <span className="font-mono-tabular font-bold text-amber-300 text-sm">
                            {effectiveBetAmount} Token
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={maxAllowedBet}
                          value={effectiveBetAmount}
                          onChange={(e) => setBetAmount(Number(e.target.value))}
                          className="w-full accent-emerald-400 cursor-pointer"
                        />
                        <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono-tabular mt-1">
                          <span>1</span>
                          <div className="flex gap-2">
                            {[10, 25, 50, maxAllowedBet].map((preset, i) => (
                              <button
                                key={i}
                                type="button"
                                onClick={() => setBetAmount(Math.min(preset, maxAllowedBet))}
                                className="text-slate-400 hover:text-white underline cursor-pointer"
                              >
                                {preset === maxAllowedBet ? 'MAX' : preset}
                              </button>
                            ))}
                          </div>
                          <span>{maxAllowedBet}</span>
                        </div>
                      </div>

                      <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex items-center justify-between text-xs">
                        <span className="text-slate-400">Vincita potenziale:</span>
                        <span className="font-mono-tabular text-sm font-bold text-emerald-400">
                          +{potentialPayout} Token
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => placeBet(selectedPick, effectiveBetAmount)}
                        className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        Piazza Scommessa ({effectiveBetAmount} Token)
                      </button>
                    </div>
                  )}
                </div>

                {/* Clean Minimal Bet Distribution */}
                <div className="mt-5 pt-4 border-t border-slate-800">
                  <div className="text-[11px] text-slate-400 mb-2">
                    Pronostici community ({betDistribution.totalBets} scommesse):
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center text-xs font-mono-tabular">
                    <div className="bg-slate-950 border border-slate-800 rounded-xl py-1.5 px-2">
                      <div className="text-[10px] text-slate-400">1 · i Gabry</div>
                      <div className="font-bold text-white mt-0.5">{betDistribution.pct1}%</div>
                    </div>
                    <div className="bg-slate-950 border border-slate-800 rounded-xl py-1.5 px-2">
                      <div className="text-[10px] text-slate-400">X · Pari</div>
                      <div className="font-bold text-amber-300 mt-0.5">{betDistribution.pctX}%</div>
                    </div>
                    <div className="bg-slate-950 border border-slate-800 rounded-xl py-1.5 px-2">
                      <div className="text-[10px] text-slate-400">2 · i Piero</div>
                      <div className="font-bold text-sky-400 mt-0.5">{betDistribution.pct2}%</div>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Barra Formazione Attiva + Confronto Squadre & Grafico Radar (Sotto il Campo) */}
      {match && (() => {
        const sortMode: 'A' | 'B' = match.selected_solution === 'A' ? 'A' : 'B';
        const pairedRows = buildPairedTeamRows(
          match.team_1,
          match.team_2,
          playerMap,
          config,
          sortMode
        );
        const avgWeights1 = computeLiveTeamAvgAttrs(match.team_1, playerMap);
        const avgWeights2 = computeLiveTeamAvgAttrs(match.team_2, playerMap);

        const displayedPairIndex =
          hoveredPairIndex !== null ? hoveredPairIndex : pinnedPairIndex;
        const activePair =
          displayedPairIndex !== null ? pairedRows[displayedPairIndex] ?? null : null;
        const isPairActive = Boolean(activePair?.slot1 && activePair?.slot2);
        const isTeamAvgSelected = displayedPairIndex === null;

        const kiviatProps: DualTeamKiviatChartProps =
          isPairActive && activePair?.slot1 && activePair?.slot2
            ? {
                mode: 'PLAYER_PAIR',
                label1: activePair.slot1.player.name,
                sublabel1: `${activePair.slot1.role} · FUT ${activePair.slot1.futOvr}`,
                weights1: activePair.slot1.player.weights,
                label2: activePair.slot2.player.name,
                sublabel2: `${activePair.slot2.role} · FUT ${activePair.slot2.futOvr}`,
                weights2: activePair.slot2.player.weights,
                isGkPair: activePair.slot1.isGk || activePair.slot2.isGk,
                isLocked: !canViewCardsAndDirectRadar,
                lockedMessage:
                  'Completa almeno 4 votazioni post-partita per vedere il confronto diretto tra i giocatori.',
              }
            : {
                mode: 'TEAM_AVG',
                label1: 'i Gabry',
                sublabel1: `Forza ${match.team_1.total_power.toFixed(1)}`,
                weights1: avgWeights1,
                label2: 'i Piero',
                sublabel2: `Forza ${match.team_2.total_power.toFixed(1)}`,
                weights2: avgWeights2,
                isGkPair: false,
                isLocked: false,
              };

        return (
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-4 shadow-lg">
            {/* Barra della Formazione Attiva */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-slate-950 border border-slate-800 rounded-2xl">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 font-semibold">
                  <Check className="w-3.5 h-3.5" />
                  {match.selected_solution === 'A'
                    ? 'Formazione Attiva: Proposta A (Equilibrata)'
                    : match.selected_solution === 'B'
                      ? 'Formazione Attiva: Proposta B (Ruoli Speculari)'
                      : 'Formazione Attiva: Scambi Personalizzati (Custom)'}
                </span>
                <span className="font-semibold text-emerald-400 font-mono-tabular">
                  Indice di Equilibrio: {activeBalancePercentage}%
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-400 font-medium">Quote Match:</span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 font-bold font-mono-tabular">
                  1: {liveOdds['1'].toFixed(2)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 border border-slate-700 font-bold font-mono-tabular">
                  X: {liveOdds['X'].toFixed(2)}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-sky-500/10 text-sky-300 border border-sky-500/20 font-bold font-mono-tabular">
                  2: {liveOdds['2'].toFixed(2)}
                </span>
              </div>
            </div>

            {/* Griglia Formazione Attiva (Verde | Blu) + Grafico Radar Kiviat */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              {/* Colonna Sinistra: Due Contenitori Squadra Distinti (7/12) */}
              <div
                className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4 items-stretch"
                onMouseLeave={() => setHoveredPairIndex(null)}
              >
                {/* Contenitore Squadra i Gabry (Sfondo Verde Pulito) */}
                <div className="rounded-2xl bg-emerald-950/25 border border-emerald-500/30 p-3 flex flex-col">
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedPairIndex(null);
                      setHoveredPairIndex(null);
                    }}
                    title="Clicca per mostrare le medie di squadra sul grafico di Kiviat"
                    className={`w-full mb-2.5 px-3.5 py-2.5 rounded-xl text-left transition-all flex items-center justify-between gap-2 cursor-pointer border-b-2 ${
                      isTeamAvgSelected
                        ? 'bg-emerald-500/25 border-emerald-400 shadow-sm ring-1 ring-emerald-400/40'
                        : 'bg-emerald-500/15 border-emerald-500/40 hover:bg-emerald-500/20'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400 shrink-0" />
                      <h4 className="font-display font-bold text-emerald-100 text-base tracking-tight truncate">
                        i Gabry
                      </h4>
                    </div>
                    <span className="text-xs font-mono-tabular text-emerald-200/90 shrink-0">
                      Forza{' '}
                      <strong className="text-emerald-300 font-bold">
                        {match.team_1.total_power.toFixed(1)}
                      </strong>
                    </span>
                  </button>

                  <div className="space-y-2">
                    {pairedRows.map((row) => {
                      const isHovered = hoveredPairIndex === row.rowIndex;
                      const isPinned = pinnedPairIndex === row.rowIndex;
                      const isActiveRow = displayedPairIndex === row.rowIndex;
                      const s1 = row.slot1;

                      return (
                        <div
                          key={`home-gabry-row-${row.rowIndex}`}
                          onMouseEnter={() => setHoveredPairIndex(row.rowIndex)}
                          onClick={() => setPinnedPairIndex(row.rowIndex)}
                          tabIndex={0}
                          role="button"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setPinnedPairIndex(row.rowIndex);
                            }
                          }}
                          aria-label={`Confronto diretto: ${s1?.player.name ?? ''} contro ${row.slot2?.player.name ?? ''}`}
                          className={`h-[46px] px-3 rounded-xl border transition-all flex items-center justify-between gap-2 min-w-0 select-none cursor-pointer ${
                            isActiveRow
                              ? 'bg-slate-900 border-emerald-400 shadow-md ring-1 ring-emerald-400/40'
                              : isPinned
                                ? 'bg-slate-900/95 border-emerald-500/60'
                                : isHovered
                                  ? 'bg-slate-900 border-emerald-400/70'
                                  : 'bg-slate-950/90 border-slate-800/90 hover:border-emerald-500/40'
                          }`}
                        >
                          {s1 ? (
                            <>
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`px-1.5 py-0.5 rounded font-mono-tabular font-bold text-[10px] shrink-0 ${getRoleBadgeClasses(
                                    s1.role
                                  )}`}
                                >
                                  {s1.role}
                                </span>
                                <span className="font-semibold text-white text-xs sm:text-sm truncate">
                                  {s1.player.name}
                                </span>
                              </div>
                              <span
                                className={`text-xs font-mono-tabular font-bold shrink-0 ${
                                  s1.isGk ? 'text-amber-300' : 'text-emerald-400'
                                }`}
                              >
                                FUT {s1.futOvr}
                              </span>
                            </>
                          ) : (
                            <span className="text-xs text-slate-500 italic">—</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Contenitore Squadra i Piero (Sfondo Blu Pulito) */}
                <div className="rounded-2xl bg-sky-950/25 border border-sky-500/30 p-3 flex flex-col">
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedPairIndex(null);
                      setHoveredPairIndex(null);
                    }}
                    title="Clicca per mostrare le medie di squadra sul grafico di Kiviat"
                    className={`w-full mb-2.5 px-3.5 py-2.5 rounded-xl text-left transition-all flex items-center justify-between gap-2 cursor-pointer border-b-2 ${
                      isTeamAvgSelected
                        ? 'bg-sky-500/25 border-sky-400 shadow-sm ring-1 ring-sky-400/40'
                        : 'bg-sky-500/15 border-sky-500/40 hover:bg-sky-500/20'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-sm bg-sky-400 shrink-0" />
                      <h4 className="font-display font-bold text-sky-100 text-base tracking-tight truncate">
                        i Piero
                      </h4>
                    </div>
                    <span className="text-xs font-mono-tabular text-sky-200/90 shrink-0">
                      Forza{' '}
                      <strong className="text-sky-300 font-bold">
                        {match.team_2.total_power.toFixed(1)}
                      </strong>
                    </span>
                  </button>

                  <div className="space-y-2">
                    {pairedRows.map((row) => {
                      const isHovered = hoveredPairIndex === row.rowIndex;
                      const isPinned = pinnedPairIndex === row.rowIndex;
                      const isActiveRow = displayedPairIndex === row.rowIndex;
                      const s2 = row.slot2;

                      return (
                        <div
                          key={`home-piero-row-${row.rowIndex}`}
                          onMouseEnter={() => setHoveredPairIndex(row.rowIndex)}
                          onClick={() => setPinnedPairIndex(row.rowIndex)}
                          tabIndex={0}
                          role="button"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setPinnedPairIndex(row.rowIndex);
                            }
                          }}
                          aria-label={`Confronto diretto: ${row.slot1?.player.name ?? ''} contro ${s2?.player.name ?? ''}`}
                          className={`h-[46px] px-3 rounded-xl border transition-all flex items-center justify-between gap-2 min-w-0 select-none cursor-pointer ${
                            isActiveRow
                              ? 'bg-slate-900 border-sky-400 shadow-md ring-1 ring-sky-400/40'
                              : isPinned
                                ? 'bg-slate-900/95 border-sky-500/60'
                                : isHovered
                                  ? 'bg-slate-900 border-sky-400/70'
                                  : 'bg-slate-950/90 border-slate-800/90 hover:border-sky-500/40'
                          }`}
                        >
                          {s2 ? (
                            <>
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`px-1.5 py-0.5 rounded font-mono-tabular font-bold text-[10px] shrink-0 ${getRoleBadgeClasses(
                                    s2.role
                                  )}`}
                                >
                                  {s2.role}
                                </span>
                                <span className="font-semibold text-white text-xs sm:text-sm truncate">
                                  {s2.player.name}
                                </span>
                              </div>
                              <span
                                className={`text-xs font-mono-tabular font-bold shrink-0 ${
                                  s2.isGk ? 'text-amber-300' : 'text-sky-400'
                                }`}
                              >
                                FUT {s2.futOvr}
                              </span>
                            </>
                          ) : (
                            <span className="text-xs text-slate-500 italic">—</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Colonna Destra: Grafico di Kiviat (5/12) */}
              <div className="lg:col-span-5">
                <DualTeamKiviatChart {...kiviatProps} />
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modals */}
      <VotingModal
        isOpen={isVotingModalOpen}
        onClose={() => setIsVotingModalOpen(false)}
      />
      <FutCardDetailModal
        player={canViewCardsAndDirectRadar ? inspectedPlayer : null}
        onClose={() => setInspectedPlayer(null)}
      />

      {/* Pop-up di Errore per Utenti Non Abilitati al Click sulla Player Card */}
      {isLockedPlayerAlertOpen && !canViewCardsAndDirectRadar && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setIsLockedPlayerAlertOpen(false)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="locked-player-card-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-gradient-to-b from-rose-950/95 via-slate-900 to-slate-950 border-2 border-rose-500/50 rounded-3xl shadow-2xl overflow-hidden flex flex-col"
          >
            {/* Parte Superiore: Messaggio di Errore */}
            <div className="p-5 pb-3 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-300 text-[11px] font-bold uppercase tracking-wider">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span>Accesso Bloccato</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsLockedPlayerAlertOpen(false)}
                  aria-label="Chiudi avviso"
                  className="w-8 h-8 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-rose-500/30 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5 text-center px-1">
                <h3
                  id="locked-player-card-title"
                  className="text-base sm:text-lg font-display font-extrabold text-white leading-snug"
                >
                  &ldquo;Innanzitutto c&apos;è da fare i complimenti ai ragazzi...&rdquo;
                </h3>
                <p className="text-xs sm:text-sm text-rose-200/90 leading-relaxed">
                  Completa almeno <strong>4 votazioni post-partita</strong> con un profilo validato per vedere la Player Card.
                </p>
              </div>
            </div>

            {/* Parte Inferiore: Immagine all'interno del box messaggio */}
            <div className="pt-1 px-4 flex justify-center bg-gradient-to-t from-rose-950/40 to-transparent">
              <img
                src="/assets/aistudio/image_9aaf9f8a.png"
                alt="Avviso Player Card bloccata"
                className="w-52 sm:w-56 h-48 sm:h-52 object-contain object-bottom drop-shadow-[0_8px_20px_rgba(0,0,0,0.8)] select-none"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const PitchPlayerToken: React.FC<{
  player: Player;
  teamVariant: 'light' | 'dark';
  onSelect: (p: Player) => void;
}> = ({ player, teamVariant, onSelect }) => {
  const ovr = getPlayerFutOverall(player);
  const isLight = teamVariant === 'light';
  const roleBadge = player.wants_to_be_gk ? 'POR' : player.computed.role_label;

  return (
    <button
      type="button"
      onClick={() => onSelect(player)}
      className={`w-[134px] sm:w-[162px] h-[52px] shrink-0 px-2.5 sm:px-3 py-1.5 rounded-xl border text-left transition-transform hover:-translate-y-0.5 cursor-pointer flex items-center justify-between gap-2 shadow-md ${
        isLight
          ? 'bg-white/95 border-slate-200 text-slate-950'
          : 'bg-slate-950/90 border-sky-400/40 text-white'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {player.avatar_url && (
          <img
            src={player.avatar_url}
            alt={player.name}
            className="w-7 h-7 rounded-full object-cover border border-emerald-500/40 shrink-0"
          />
        )}
        <div className="min-w-0">
          <div className="font-display font-bold text-xs sm:text-sm truncate leading-tight">
            {player.name}
          </div>
          <div
            className={`text-[10px] font-mono-tabular ${
              isLight ? 'text-slate-600' : 'text-sky-300'
            }`}
          >
            {roleBadge}
          </div>
        </div>
      </div>
      <div
        className={`font-display font-extrabold text-base sm:text-lg tabular-nums shrink-0 ${
          isLight ? 'text-emerald-700' : 'text-amber-300'
        }`}
      >
        {ovr}
      </div>
    </button>
  );
};
