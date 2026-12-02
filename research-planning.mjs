// Candidate discovery and display have independent limits. A search budget
// limits each automatic provider batch, not the candidate pool or its caches.
export const RESEARCH_CANDIDATE_LIMIT=15;
export const RECOMMENDATION_LIMIT=5;
export const DEFAULT_SEARCH_BUDGET=24;
const ALLOWED_BUDGETS=new Set([12,24,40]);
export function searchBudget(value){
  const n=Number(value);
  return ALLOWED_BUDGETS.has(n)?n:DEFAULT_SEARCH_BUDGET;
}
// Existing discovery order keeps the baseline and diverse strategies early.
// Cached and duplicate tasks never consume a slot; remaining tasks stay
// available for the next batch or individual research.
export function pendingResearchBatch(tasks,isCached,budget=DEFAULT_SEARCH_BUDGET){
  const seen=new Set();
  const pending=tasks.filter(task=>{
    if(!task?.key||seen.has(task.key))return false;
    seen.add(task.key);
    return !isCached(task);
  });
  const selected=pending.slice(0,searchBudget(budget));
  return {tasks:selected,pending:pending.length,deferred:pending.length-selected.length};
}
