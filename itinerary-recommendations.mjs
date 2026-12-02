// Traveler-facing ranking of the preliminary comparison rows returned by
// compareBroadRoutes(). Does not change fares, routing, or saved offer data.
// Unknown amounts and unknown travel times are never treated as zero.
const numberOrNull = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const count = value => Number.isInteger(value) && value > 0 ? value : 0;

export function assessItinerary(row) {
  const missing = count(row?.missing);
  const conflicts = count(row?.conflicts);
  const timingChecks = count(row?.uncheckedConnections);
  const assumedTransfers=(row?.selected||[]).filter(item=>item.kind==='assumed_transfer_estimate').length;
  const provisionalChecks=Math.min(timingChecks,count(row?.provisionalTransferChecks));
  const unresolvedChecks=timingChecks-provisionalChecks;
  const total = numberOrNull(row?.total);
  const known = numberOrNull(row?.known);
  const complete = Boolean(row?.complete) && total !== null && missing === 0;
  const stale = Array.isArray(row?.selected) && row.selected.some(item => item?.cacheAge === 'stale');
  const trainCount = count(row?.trainCount);
  const unknownDurations = count(row?.unknownDurations);
  const durationMinutes = numberOrNull(row?.observedDurationMinutes);
  const destinationHours = numberOrNull(row?.destinationHours);
  const flags = [];
  if (missing || !complete) flags.push(missing ? `${missing} unpriced leg${missing === 1 ? '' : 's'}` : 'Incomplete estimated total');
  if (row?.deadline?.status==='conflict') flags.push(`Final arrival ${row.deadline.arrivalDate} violates ${row.deadline.rule==='fixed'?'required arrival date':'arrival deadline'} ${row.deadline.date}`);
  if (row?.deadline?.status==='unknown') flags.push(`Final arrival date not verified against ${row.deadline.date}`);
  if (conflicts) flags.push(`${conflicts} known connection conflict${conflicts === 1 ? '' : 's'}`);
  if (timingChecks) flags.push(`${timingChecks} connection${timingChecks === 1 ? '' : 's'} need timing checks`);
  if (assumedTransfers) flags.push(`${assumedTransfers} local transfer(s) at an assumed €10 each; actual fare, service and timing not researched`);
  if (provisionalChecks) flags.push('Local transfer passes only a preliminary connection buffer; verify the real connection before booking');
  if (trainCount) flags.push(`${trainCount} train leg${trainCount === 1 ? '' : 's'}: no universal fare assumed; check operator quotes`);
  if (unknownDurations) flags.push(`${unknownDurations} flight duration${unknownDurations === 1 ? '' : 's'} unknown`);
  if (stale) flags.push('Some quotes are over 24 hours old');
  flags.push('Search prices are not verified booking offers; baggage and seller terms need checking');
  const tier = conflicts ? 3 : !complete ? 2 : unresolvedChecks ? 1 : 0;
  const label = conflicts ? 'Connection conflict' : !complete ? 'Incomplete estimate' : unresolvedChecks ? 'Check connection times' : assumedTransfers ? 'Estimate with assumed transfers' : provisionalChecks ? 'Estimate with provisional transfer timing' : 'Complete indicative estimate';
  return {tier, label, flags, complete, total, known, missing, conflicts, timingChecks, stale,
    durationMinutes, destinationHours, trainCount, unknownDurations, assumedTransfers, provisionalChecks, unresolvedChecks};
}

const compareKnownAscending = (a,b) => a === null ? b === null ? 0 : 1 : b === null ? -1 : a-b;
const compareKnownDescending = (a,b) => a === null ? b === null ? 0 : 1 : b === null ? -1 : b-a;

// The legacy `balance` goal is Best Value. Keep the identifier stable for saved trips.
export const DEFAULT_TIME_WEIGHT = 50;
export function normalizeTimeWeight(value) {
  if (value === null || value === undefined || value === '' || !['string','number'].includes(typeof value)) return DEFAULT_TIME_WEIGHT;
  const n=Number(value);
  return Number.isFinite(n) ? Math.min(100,Math.max(0,n)) : DEFAULT_TIME_WEIGHT;
}

// Pareto layers retain dominated alternatives for inspection. Compare only
// fully priced rows within the same feasibility tier with known stay times.
function dominates(a,b) {
  return a.total<=b.total && a.destinationHours>=b.destinationHours &&
    (a.total<b.total || a.destinationHours>b.destinationHours);
}
function annotateBestValue(rows,timeWeight) {
  for (const tier of [0,1]) {
    const peers=rows.filter(r=>r.assessment.tier===tier);
    const known=peers.filter(r=>r.assessment.destinationHours!==null && r.assessment.destinationHours>=0 && r.assessment.total>=0);
    if (!known.length) continue;
    // Reuse the references from all captured schedule combinations, when
    // supplied by the optimizer, rather than renormalizing its selected subset.
    const refs=known.map(r=>r.bestValueReference);
    const supplied=refs[0]&&refs.every(r=>r===refs[0])&&refs[0].tier===tier?refs[0]:null;
    const minPrice=supplied?.minPrice??Math.min(...known.map(r=>r.assessment.total));
    const maxPrice=supplied?.maxPrice??Math.max(...known.map(r=>r.assessment.total));
    const maxStay=supplied?.maxStay??Math.max(...known.map(r=>r.assessment.destinationHours));
    const reference={tier,minPrice,maxPrice,maxStay};
    let remaining=[...known],front=0;
    while (remaining.length) {
      const layer=remaining.filter(r=>!remaining.some(other=>other!==r && dominates(other.assessment,r.assessment)));
      for (const r of layer) {
        const {total,destinationHours}=r.assessment;
        // A zero fare is valid. Use a linear fallback only when the minimum is zero.
        const cost=minPrice>0?minPrice/total:maxPrice>0?1-total/maxPrice:1;
        const stay=maxStay>0?destinationHours/maxStay:1;
        r.assessment.bestValue={score:(100-timeWeight)*cost+timeWeight*stay,
          paretoFront:front,timeWeight,reference};
      }
      const removed=new Set(layer);remaining=remaining.filter(r=>!removed.has(r));front++;
    }
  }
}

export function rankItineraryComparisons(rows, goal = 'balance', {timeWeight=DEFAULT_TIME_WEIGHT}={}) {
  if (!Array.isArray(rows)) return [];
  const weight=normalizeTimeWeight(timeWeight);
  const decorated = rows.map((row,index) => ({...row, assessment:assessItinerary(row), originalIndex:index}));
  if(goal==='balance')annotateBestValue(decorated,weight);
  decorated.sort((a,b) => {
    const x=a.assessment, y=b.assessment;
    if (x.tier !== y.tier) return x.tier-y.tier;
    if (x.tier >= 2) {
      // Never rank an incomplete route as cheapest by its known subtotal.
      return x.missing-y.missing || x.timingChecks-y.timingChecks || a.originalIndex-b.originalIndex;
    }
    if (goal==='lowest_cost' || (goal==='balance' && weight===0)) {
      const order=compareKnownAscending(x.total,y.total);
      if(order) return order;
    } else if (goal==='more_time_at_preferred' || (goal==='balance' && weight===100)) {
      const order=compareKnownDescending(x.destinationHours,y.destinationHours);
      if(order) return order;
    } else if (goal==='fastest') {
      // Flight time is NOT full journey time. Use a stable grouping so that
      // unknown rail/transfer times are never silently assumed to be zero.
      const xHasFlightTime=!x.trainCount && !x.unknownDurations && x.durationMinutes!==null;
      const yHasFlightTime=!y.trainCount && !y.unknownDurations && y.durationMinutes!==null;
      if(xHasFlightTime!==yHasFlightTime) return xHasFlightTime?-1:1;
      if(xHasFlightTime) {
        const order=compareKnownAscending(x.durationMinutes,y.durationMinutes);
        if(order) return order;
      }
    } else if (goal==='balance') {
      // Unknown destination time is not zero or an assumed planned stay.
      if(Boolean(x.bestValue)!==Boolean(y.bestValue)) return x.bestValue?-1:1;
      if(x.bestValue && y.bestValue) {
        const delta=y.bestValue.score-x.bestValue.score;
        if(Math.abs(delta)>1e-9) return delta;
      }
    }
    // Evidence-based cost is a safe tiebreaker for complete rows.
    return compareKnownAscending(x.total,y.total) || a.originalIndex-b.originalIndex;
  });
  return decorated;
}

export function rankingExplanation(goal, assessment) {
  if(assessment.conflicts) return 'Not recommended until the timing conflict is resolved.';
  if(!assessment.complete) return 'Needs missing prices before it can compete as a complete option.';
  if(assessment.unresolvedChecks??assessment.timingChecks) return 'A total is estimated, but connections still require a timing check.';
  if(goal==='lowest_cost') return 'Ordered by complete estimated cost, not partial subtotals.';
  if(goal==='more_time_at_preferred') return assessment.destinationHours===null ?
    'Time at the primary destination is not known; comparing estimated cost instead.' :
    'Prioritizes more time at your primary destination among complete estimates.';
  if(goal==='fastest') return 'Known flight duration is a partial measure; layovers, trains and transfers are not included.';
  if(goal==='balance') {
    const v=assessment.bestValue;
    if(!v) return 'Primary-destination time unavailable; comparing complete estimated costs where possible.';
    if(v.timeWeight===0) return 'Best Value: cost only.';
    if(v.timeWeight===100) return 'Best Value: primary-destination time only.';
    return `Best Value ${v.score.toFixed(1)}/100 · ${100-v.timeWeight}% cost / ${v.timeWeight}% destination time · ${v.paretoFront===0?'Non-dominated option':'Lower Pareto tier; another option costs less or stays longer without a trade-off'}.`;
  }
  return 'Complete itinerary estimate, still subject to booking verification.';
}
