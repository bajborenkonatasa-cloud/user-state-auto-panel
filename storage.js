// Dedicated UPS database. The synchronous cache keeps the existing UI API intact.
const owns = k => k.startsWith('ups_lifebloom_v1_') || k.startsWith('user_persona_studio_v4_') || k.startsWith('user_state_drawer_v33_');
const cache = new Map(), pending = new Map();
let db, ready, queue = Promise.resolve(), warned = false;
function warn(e) {
    console.error('[UPS storage] persistence failed', e);
    if (!warned) { warned = true; globalThis.toastr?.error?.('User Persona Studio: данные пока не сохранены на диск. Не закрывай страницу; проверь хранилище браузера.'); }
}
function transaction(mode, action) {
    return new Promise((resolve,reject) => {
        const tx = db.transaction('records',mode);
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onerror = tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
        try { action(tx.objectStore('records'), v => {result=v;}); } catch(e) { try{tx.abort();}catch{} reject(e); }
    });
}
function open() { return new Promise((resolve,reject) => {
    const req = indexedDB.open('user-persona-studio-storage',1);
    req.onupgradeneeded = () => req.result.createObjectStore('records');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
}); }
function removeLegacy(k,v) { try { if(localStorage.getItem(k)===v) localStorage.removeItem(k); } catch(e){console.warn('[UPS storage] legacy cleanup',e);} }
export function initStorage() {
    return ready ||= (async()=>{
        db = await open();
        await transaction('readonly',(s)=>{const r=s.openCursor();r.onsuccess=()=>{const c=r.result;if(c){cache.set(c.key,c.value);c.continue();}};});
        const legacy=[];
        for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&owns(k)) legacy.push([k,localStorage.getItem(k)]);}
        // If a key already exists, preserve the database version; do not erase a conflicting legacy value.
        const fresh=legacy.filter(([k,v])=>v!==null&&!cache.has(k));
        if(fresh.length) await transaction('readwrite',s=>{for(const [k,v] of fresh)s.put(v,k);});
        for(const [k,v] of fresh)cache.set(k,v);
        for(const [k,v] of legacy)if(cache.get(k)===v)removeLegacy(k,v);
    })().catch(e=>{warn(e);throw e;});
}
function schedule(k,v) {
    const entry={v}; pending.set(k,entry);
    const task=queue.then(async()=>{
        await initStorage();
        await transaction('readwrite',s=>v===null?s.delete(k):s.put(v,k));
        if(pending.get(k)===entry)pending.delete(k);
        if(!pending.size)warned=false;
    });
    queue=task.catch(warn);
    return task;
}
export const upsStorage={
    getItem(k){return cache.has(k)?cache.get(k):null;},
    setItem(k,v){v=String(v);if(cache.get(k)===v&&!pending.has(k))return Promise.resolve();cache.set(k,v);return schedule(k,v);},
    removeItem(k){cache.delete(k);return schedule(k,null);}
};
// Existing synchronous callers may ignore the returned promise; schedule attaches an error handler.
export async function flushStorage(){
    await queue;
    if(pending.size){
        const retries=[...pending].map(([k,entry])=>schedule(k,entry.v));
        await Promise.all(retries);
    }
    await queue;
    if(pending.size)throw new Error('UPS writes pending after storage failure');
}
export function exportStorage(){return Object.fromEntries(cache);}
export async function importStorage(records){
    if(!records||typeof records!=='object'||Array.isArray(records))throw new Error('Invalid UPS backup');
    const entries=Object.entries(records);
    if(entries.some(([k,v])=>!owns(k)||typeof v!=='string'))throw new Error('Invalid UPS backup record');
    await Promise.all(entries.map(([k,v])=>upsStorage.setItem(k,v)));
    await flushStorage();
}

