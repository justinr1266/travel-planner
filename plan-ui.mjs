import { normalizeTimeWeight } from './itinerary-recommendations.mjs';

// One traveler-controlled objective; legacy saved goals cannot change the slider.
export function balancePreferences(trip = {}) {
  return { goal: 'balance', timeWeight: String(normalizeTimeWeight(trip.timeWeight)) };
}

// Map a reviewed AI interpretation onto existing form values without inventing missing fields.
export function applyPlanToForm(plan, currentTrip, currentBag) {
  const trip = { ...currentTrip };
  const bag = { ...currentBag };
  const retained = [];
  for (const name of ['origin','destination']) {
    if (plan[name] !== null) trip[name] = plan[name];
    else retained.push(name);
  }
  // Open-ended discovery must not accidentally retain a stale island preference.
  trip.destinationSearch = ['open','region','specified'].includes(plan.destination_search)
    ? plan.destination_search : 'specified';
  if (plan.preferred !== null) trip.preferred = plan.preferred;
  else trip.preferred = ''; // Never retain a prior trip's destination when AI cannot ground this one.
  trip.requestedRegion = plan.requested_regions[0] || '';
  // The traveler controls the slider. AI interpretation never overrides it.
  Object.assign(trip, balancePreferences(currentTrip));
  trip.arrivalRule = plan.fixed_arrival === true ? 'fixed' : 'by';
  if (plan.depart_earliest !== null) trip.startDate = plan.depart_earliest;
  else retained.push('departure date');
  if (plan.arrive_latest !== null) trip.endDate = plan.arrive_latest;
  else retained.push('arrival date');
  if (plan.bag_type && plan.bag_type !== 'unspecified') {
    bag.name = { overhead:'Overhead cabin bag', personal_item:'Personal item', checked:'Checked bag' }[plan.bag_type];
  }
  for (const [field,key] of [
    ['length','bag_length_cm'],['width','bag_width_cm'],['depth','bag_depth_cm'],['kg','bag_weight_kg']
  ]) {
    if (plan[key] !== null) bag[field] = plan[key];
  }
  return { trip, bag, retained };
}

// The editable form already shows endpoints, goal and dates. Show only useful
// additional interpretation details, not another copy of the form or empty fields.
export function interpretedTripNotes(plan, form, {formatDate=String, locationLabel=String}={}) {
  if (!plan) return [];
  const notes=[];
  if (plan.arrive_earliest && plan.arrive_latest && plan.arrive_earliest!==plan.arrive_latest)
    notes.push(`Requested arrival window: ${formatDate(plan.arrive_earliest)} to ${formatDate(plan.arrive_latest)} (earliest date is informational).`);
  if (plan.min_nights_at_preferred!=null) notes.push(`At least ${plan.min_nights_at_preferred} night(s) at your preferred stop.`);
  if (plan.max_connections!=null) notes.push(`Maximum ${plan.max_connections} connection(s).`);
  if (plan.earliest_departure_hour!=null) notes.push(`Preferred departure after ${String(plan.earliest_departure_hour).padStart(2,'0')}:00 (not an enforced search filter).`);
  if (plan.alternate_stops?.length) notes.push(`Other possible stops: ${plan.alternate_stops.map(locationLabel).join(', ')}.`);
  if (plan.requested_regions?.length>1) notes.push(`Other requested regions: ${plan.requested_regions.slice(1).join(', ')}.`);
  const bagLabel={overhead:'Overhead cabin bag',personal_item:'Personal item',checked:'Checked bag'}[plan.bag_type];
  if (bagLabel) notes.push(`Requested baggage: ${bagLabel}. See Baggage settings.`);
  for (const x of plan.hard_constraints||[]) notes.push(`Requested requirement: ${x}`);
  for (const x of plan.soft_preferences||[]) notes.push(`Preference: ${x}`);
  return notes;
}
