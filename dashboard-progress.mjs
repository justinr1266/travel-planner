// Progress counts actual completed attempts, not elapsed time or guessed percentages.
// The total is the current eligible work within this batch's per-provider budget.
export function providerProgress(report,mode){
  const decisions=(report.decisions||[]).filter(d=>d.mode===mode);
  const finished=decisions.filter(d=>d.outcome!=='running').length;
  const review=decisions.filter(d=>d.outcome==='needs-review').length;
  const total=Math.max(decisions.length,Number(report.planned?.[mode])||0);
  return {finished,total,review,active:(report.activeTasks||[]).find(t=>t.mode===mode)||null};
}
export function dashboardBatchMessage(report){
  if(report.paused)return 'Research paused — review the train results to continue.';
  if(report.stopped)return 'Research stopped. Results collected so far are saved.';
  if(report.failures.length)return `Research finished. ${report.failures.length} search${report.failures.length===1?' needs':'es need'} review; compare available routes below.`;
  if(report.remaining.flight+report.remaining.train)return 'First pass complete. More searches are available.';
  return 'Research complete. Compare your best routes.';
}
