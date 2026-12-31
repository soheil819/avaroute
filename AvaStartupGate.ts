export const STARTUP_MOTION_MS=1000;
export const STARTUP_FAILSAFE_MS=8000;

/** Do not reveal the dashboard while its first layout still uses no prelude estimate. */
export function startupLayoutReady({elapsed,checking,home,viewport,preludeMeasured}:{
  elapsed:boolean;checking:boolean;home:boolean;viewport:number;preludeMeasured:boolean;
}):boolean{
  return elapsed&&!checking&&(!home||(viewport>0&&preludeMeasured));
}
