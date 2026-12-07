/**
 * The one thing that moves this job forward, in plain words: approve, wait, ask or apply. A company card used to show
 * only counts and badges, and the person had to work out the next move from them.
 */
export function nextStep(
  job: { finishedAt?: number | undefined; applied?: number | undefined },
  people: { state: string; approved?: boolean | undefined; requestedAt?: number | undefined }[],
  applyStage: string,
): string {
  const review = people.filter(p => p.state === 'review' && !p.approved).length,
    pending = people.filter(p => p.state === 'pending').length,
    connected = people.filter(p => p.state === 'connected').length;
  const applied = !!job.applied || applyStage === 'applied' || applyStage === 'submitted';
  if (review) return `Next: approve ${review} ${review === 1 ? 'note' : 'notes'} in People. Nothing is sent before you do.`;
  if (!job.finishedAt) return 'Next: nothing for you yet. People who can refer you are being found.';
  if (!people.length) return applied ? 'Applied. No referrers were found here.' : 'No referrers found here. Next: apply directly.';
  if (connected && !applied) return `Next: ${connected} accepted. Apply now, and ask them to refer you.`;
  if (pending)
    return `Waiting for ${pending} ${pending === 1 ? 'person' : 'people'} to accept.${applied ? '' : ' You can apply meanwhile.'}`;
  return applied ? 'Applied. Follow-ups go out to people who accept.' : 'Next: apply to this job.';
}
