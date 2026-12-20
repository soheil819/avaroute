export type Attempt<T extends string>={target:T;at:number};
export function awaitingVpn<T extends string>(attempt:Attempt<T>|null,statuses:Record<T,string>,now:number):Attempt<T>|null {
  if(!attempt)return null;
  const phase=statuses[attempt.target];
  // The actual engine owns confirmed live/failed state. This is only a short
  // launch guard while native transitions from disconnected to connecting.
  if(phase==='connected'||phase==='connecting'||phase==='reconnecting'||phase==='failed'||phase==='unsupported')return null;
  return now-attempt.at<15_000?attempt:null;
}

// A platform can keep returning a previous profile's failure indefinitely.
// A new selection is not a new connection attempt; mask only that stale label.
export function phaseAfterSelection<T extends string,P extends string>(
  engine: T, phase: P, selectedBeforeAttempt: T|null,
): P|'disconnected' {
  return engine===selectedBeforeAttempt && phase==='failed' ? 'disconnected' : phase;
}
