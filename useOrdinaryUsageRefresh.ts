import {useEffect,useState} from 'react';
import {AppState,NativeModules} from 'react-native';
import {hwidErrorCode,type HwidError} from './AvaHwidErrors';

type Snapshot={url:string;header:string|null;checking:boolean;failed:boolean;checkedAt:number|null;hwidError:HwidError|null};
const bridge=NativeModules.AvaXray as {queryOrdinarySubscriptionUsage?:(url:string)=>Promise<string|null>}|undefined;

/** Refresh just the active subscription's counters; never change its routes or connection. */
export function useOrdinaryUsageRefresh(url:string,cachedHeader:string|null,enabled=true) {
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  useEffect(()=>{
    if(!url||!enabled)return;
    let live=true,busy=false,queued=false;
    const refresh=async()=>{
      if(!live||AppState.currentState!=='active')return;
      if(busy){queued=true;return;}
      busy=true;
      setSnapshot(prior=>({url,header:prior?.url===url?prior.header:cachedHeader,checking:true,failed:prior?.url===url?prior.failed:false,checkedAt:prior?.url===url?prior.checkedAt:null,hwidError:prior?.url===url?prior.hwidError:null}));
      try {
        if(!bridge?.queryOrdinarySubscriptionUsage)throw new Error('Usage bridge unavailable');
        const header=await bridge.queryOrdinarySubscriptionUsage(url);
        if(header===null)throw Error('Usage unavailable');
        if(live)setSnapshot({url,header,checking:false,failed:false,checkedAt:Date.now(),hwidError:null});
      }catch(error){
        if(live)setSnapshot(prior=>({url,header:prior?.url===url?prior.header:cachedHeader,checking:false,failed:true,checkedAt:prior?.url===url?prior.checkedAt:null,hwidError:hwidErrorCode(error)}));
      }finally{
        busy=false;
        if(queued){queued=false;void refresh();}
      }
    };
    let previous=AppState.currentState;
    const listener=AppState.addEventListener('change',state=>{
      const entering=state==='active'&&previous!=='active';
      previous=state;
      if(entering)void refresh();
    });
    void refresh();
    // The home card is visible only in the foreground; no additional background polling.
    const timer=setInterval(()=>{if(!busy)void refresh();},60_000);
    return()=>{live=false;clearInterval(timer);listener.remove();};
  },[url,cachedHeader,enabled]);
  return snapshot?.url===url?snapshot:{header:cachedHeader,checking:!!url&&enabled,failed:false,checkedAt:null,hwidError:null};
}
