import { useCallback, useEffect, useRef, useState } from 'react';

/** index is the stable position in the full, unfiltered list. Null means not probeable. */
export type XrayBulkProbeRow = Readonly<{
  index: number; profile: string | null;
  isolated?: boolean;
  nativeProbe?: (cancelled: () => boolean) => Promise<number | null>;
}>;
export type XrayBulkProbeResult =
  | { status: 'pending' | 'failure' | 'unsupported' | 'cancelled' }
  | { status: 'success'; latencyMs: number };
export type XrayBulkProbeFn = (profiles: string[], options: string) => Promise<number[]>;
type AbortColdProbeFn = () => Promise<boolean>;

type ProbeState = {
  results: Readonly<Record<number, XrayBulkProbeResult>>;
  progress: Readonly<{ completed: number; total: number }>;
  running: boolean;
  cancelling: boolean;
};

const INITIAL_STATE: ProbeState = {
  results: {},
  progress: { completed: 0, total: 0 },
  running: false,
  cancelling: false,
};
const BATCH_SIZE = 3;

type ProbeRun = { cancelled: boolean };

export function useXrayBulkProbe(probe?: XrayBulkProbeFn | null, abortCold?: AbortColdProbeFn | null) {
  const [state, setState] = useState<ProbeState>(INITIAL_STATE);
  const mounted = useRef(true);
  const active = useRef<ProbeRun | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (active.current) active.current.cancelled = true;
      active.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    const run = active.current;
    if (!mounted.current || !run || run.cancelled) return;
    run.cancelled = true;
    // Already-started native work may still be settling. Start remains locked
    // until it returns, and its values are ignored.
    setState(current => {
      const results = { ...current.results };
      for (const index of Object.keys(results)) {
        const key = Number(index);
        if (results[key].status === 'pending') results[key] = { status: 'cancelled' };
      }
      return { ...current, results, cancelling: true };
    });
  }, []);

  const start = useCallback(async (rows: readonly XrayBulkProbeRow[], options: string) => {
    if (!mounted.current || active.current) return;
    const run: ProbeRun = { cancelled: false };
    active.current = run;

    const pending: XrayBulkProbeRow[] = [];
    let completed = 0;
    const results: Record<number, XrayBulkProbeResult> = {};
    let total = 0;
    for (const row of rows) {
      const { index, profile, nativeProbe } = row;
      // Ignore duplicate or invalid keys instead of allowing ambiguous responses.
      if (!Number.isSafeInteger(index) || index < 0 || index in results) continue;
      total += 1;
      if ((!probe || !profile?.trim()) && !nativeProbe) {
        results[index] = { status: 'unsupported' };
        completed += 1;
      } else {
        results[index] = { status: 'pending' };
        pending.push(row);
      }
    }

    function publish(index:number,result:XrayBulkProbeResult) {
      if (!mounted.current || active.current!==run || run.cancelled) return;
      completed++;
      const progress={completed,total};
      setState(current=>({...current,results:{...current.results,[index]:result},progress}));
    }
    const requested=(()=>{try{const n=Number(JSON.parse(options).probeTimeout);return Number.isFinite(n)&&n>=5&&n<=15?n:7;}catch{return 7;}})();
    // Native IPC normally completes first. This is a last-resort guard for
    // a dropped bridge reply, with explicit cleanup before advancing.
    async function probeBounded(batch:readonly XrayBulkProbeRow[]):Promise<number[]|undefined>{
      if(!probe)return undefined;
      const dns=batch.some(item=>/^dnst:\/\//i.test(item.profile??''));
      const startup=batch.reduce((ms,item)=>ms+(/^dnst:\/\//i.test(item.profile??'')?60000:item.isolated?30000:0),0);
      const budget=startup+(dns?Math.max(30,requested):requested)*1000+20000;
      let timer:ReturnType<typeof setTimeout>|undefined;
      const timedOut=Symbol('probe-timeout');
      try{
        const result=await Promise.race([probe(batch.map(item=>item.profile!),options),
          new Promise<typeof timedOut>(resolve=>{timer=setTimeout(()=>resolve(timedOut),budget)})]);
        if(result!==timedOut)return result;
        if(!abortCold){run.cancelled=true;return undefined;}
        let abortTimer:ReturnType<typeof setTimeout>|undefined;
        try{
          const stopped=await Promise.race([abortCold(),new Promise<boolean>(resolve=>{abortTimer=setTimeout(()=>resolve(false),5000)})]);
          if(!stopped){run.cancelled=true;return undefined;}
        }catch{run.cancelled=true;}finally{if(abortTimer!==undefined)clearTimeout(abortTimer);}
        return undefined;
      }finally{if(timer!==undefined)clearTimeout(timer);}
    }

    setState({ results, progress: { completed, total }, running: pending.length > 0, cancelling: false });

    try {
      for (let offset = 0; offset < pending.length;) {
        if (!mounted.current || active.current !== run || run.cancelled) break;
        const row = pending[offset];
        let count = 1;
        if (row.nativeProbe) {
          let result:XrayBulkProbeResult={status:'failure'};
          try {
            const ms = await row.nativeProbe(() => run.cancelled || !mounted.current || active.current !== run);
            result=ms === null ? { status: 'unsupported' } :
              Number.isFinite(ms) && ms >= 0 ? { status: 'success', latencyMs: ms } : { status: 'failure' };
          } catch {}
          publish(row.index,result);
        } else {
          const batch: XrayBulkProbeRow[] = [];
          // Slow external engines must start in isolation. Keep ordinary
          // Xray batching small to avoid self-interference on mobile data.
          if (row.isolated) batch.push(row);
          else while (batch.length < BATCH_SIZE && offset + batch.length < pending.length &&
            !pending[offset + batch.length].nativeProbe && !pending[offset + batch.length].isolated)
            batch.push(pending[offset + batch.length]);
          count = batch.length;
          let delays:number[]|undefined;
          try {delays=await probeBounded(batch);}catch{}
          const retries:XrayBulkProbeRow[]=[];
          for (let i=0;i<batch.length;i++) {
            const item=batch[i],ms=delays?.length===batch.length?delays[i]:undefined;
            if(typeof ms==='number'&&Number.isFinite(ms)&&ms>=0)publish(item.index,{status:'success',latencyMs:ms});
            else if(batch.length>1)retries.push(item);
            else publish(item.index,{status:'failure'});
          }
          // Report good rows immediately. Retry each negative result only
          // once, so a failed shared batch cannot poison unrelated profiles.
          for(const item of retries){
            if(!mounted.current||active.current!==run||run.cancelled)break;
            let ms:number|undefined;
            try{const values=await probeBounded([item]);if(values?.length===1)ms=values[0];}catch{}
            publish(item.index,typeof ms==='number'&&Number.isFinite(ms)&&ms>=0?{status:'success',latencyMs:ms}:{status:'failure'});
          }
        }
        if (!mounted.current || active.current !== run || run.cancelled) break;
        offset += count;
      }
    } finally {
      if (active.current === run) {
        active.current = null;
        if (mounted.current) setState(current => {
          const results={...current.results};
          // A last-resort watchdog can stop the run without the user's
          // explicit Cancel button: never leave rows showing eternal Testing.
          for(const index of Object.keys(results))if(results[Number(index)].status==='pending')results[Number(index)]={status:'cancelled'};
          return {...current,results,running:false,cancelling:false};
        });
      }
    }
  }, [probe,abortCold]);

  return { ...state, start, cancel };
}
