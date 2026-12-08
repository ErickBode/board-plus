/** Share one request, including generation, between Recentes and the library.
 * Every subscriber receives the result even if the cache fills after observation. */
export function createThumbnailCache<T>(load:(key:string,needed:()=>boolean)=>Promise<T|undefined>) {
  const values=new Map<string,T>();
  const pending=new Map<string,{listeners:Set<(value:T|undefined)=>void>;promise:Promise<void>}>();
  return {
    subscribe(key:string,done:(value:T|undefined)=>void){
      if(values.has(key)){done(values.get(key));return()=>{};}
      let request=pending.get(key);
      if(!request){
        const listeners=new Set<(value:T|undefined)=>void>();
        request={listeners,promise:Promise.resolve().then(()=>load(key,()=>listeners.size>0)).then(value=>{if(value!==undefined)values.set(key,value);for(const listener of listeners)listener(value);}).catch(()=>{for(const listener of listeners)listener(undefined);}).finally(()=>pending.delete(key))};
        pending.set(key,request);
      }
      request.listeners.add(done);
      const current=request;
      return()=>{current.listeners.delete(done);};
    },
  };
}
