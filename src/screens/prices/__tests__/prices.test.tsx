import React from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import PricesV2 from '../PricesV2';
vi.mock('@/hooks/useProfile', () => ({ useProfile: () => ({ profile: { household_id: 'h' }, loading: false }) }));
vi.mock('@/hooks/useHousehold', () => ({ useHousehold: () => ({ household: { city: 'חיפה' }, loading: false, updateHousehold: vi.fn().mockResolvedValue(true) }) }));
vi.mock('@/hooks/useCopy', () => ({ useCopy: () => ({ c: (key: string, vars?: Record<string,string>) => { const texts: Record<string,string> = { unavailable: 'לא זמין באזור', denied: 'השוואת המחירים אינה זמינה', unmatched: 'לא מצאנו התאמה', pick: 'בחר מוצר', saved: 'המוצר נבחר', source: 'מחירים מ-{chain}, פרסום: {date}', unknownDate: 'תאריך לא ידוע', stale: 'נתונים ישנים או ללא תאריך', storeDates: 'תאריכי פרסום' }; return (texts[key] || key).replace(/\{(\w+)\}/g, (_, k) => vars?.[k] || ''); } }) }));
vi.mock('@/components/prices/candidates-sheet', () => ({ CandidatesSheet: ({onChoose}: {onChoose: (c: object) => void}) => <button onClick={() => onChoose({code:'1', chain:'x', name:'Milk'})}>candidate</button> }));
const store = { chain:'x', chainName:'רשת', storeId:'1', name:'סניף', city:'חיפה', published:'2026-01-01T00:00:00Z', fresh:true, lines:{ milk:null }, foundCount:0, foundTotal:0 };
const data = { origin:{label:'חיפה'}, items:[{key:'milk',canonicalId:'m',qty:1,strict:[],pinned:false}], titles:{milk:'חלב'}, ranked:[store], otherStores:[], verdict:{storeKey:'x:1',basis:'full',savingVsDearest:10}, chains:[], pins:{}, unknownItems:[], commonKeys:[], online:[], labels:{}, split:null };
beforeEach(() => { localStorage.clear(); }); afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function response(body: unknown, status=200) { return { ok:status === 200, status, json:async () => body }; }
it('shows calm not allowed state', async () => { vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({error:'not found'},404))); render(<PricesV2/>); expect(await screen.findByText('השוואת המחירים אינה זמינה')).toBeTruthy(); });
it('shows unavailable when no stores', async () => { vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({...data, ranked:[], verdict:null}))); render(<PricesV2/>); expect(await screen.findByText('לא זמין באזור')).toBeTruthy(); });
it('shows source and date and does not invent an unmatched price', async () => { vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(data))); render(<PricesV2/>); expect(await screen.findByText(/מחירים מ-רשת, פרסום:/)).toBeTruthy(); expect(screen.getByText('לא מצאנו התאמה')).toBeTruthy(); expect(screen.queryByText('0.00 ₪')).toBeNull(); });
it('pins only after the request resolves', async () => { let resolve!: (v:unknown)=>void; const pin = new Promise(r => {resolve=r}); const fetcher = vi.fn((url:string) => url.includes('/pin') ? pin : Promise.resolve(response(data))); vi.stubGlobal('fetch', fetcher); render(<PricesV2/>); fireEvent.click(await screen.findByText('בחר מוצר')); fireEvent.click(screen.getByText('candidate')); expect(screen.queryByText('המוצר נבחר')).toBeNull(); resolve(response({})); await waitFor(() => expect(screen.getByText('המוצר נבחר')).toBeTruthy()); expect(fetcher.mock.calls.some(([u]) => u === '/api/prices/pin')).toBe(true); });
let flag: boolean | null = null;
vi.mock('@/hooks/useNewUi', () => ({ useNewUi: () => flag }));
it('renders V1 for unknown and off and toggles without a hook order error', async () => {
 const {default: Page} = await import('@/app/(app)/shopping/prices/page');
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({error:'not found'},404)));
 flag=null; const {rerender} = render(<Page/>);
 expect(screen.getByText('השוואת מחירים')).toBeTruthy();
 flag=true; rerender(<Page/>); expect(await screen.findByText('השוואת המחירים אינה זמינה')).toBeTruthy();
 flag=false; rerender(<Page/>); expect(screen.getByText('השוואת מחירים')).toBeTruthy();
});
it('searches cities and remembers the selected city', async () => {
 const fetcher = vi.fn((url: string) => Promise.resolve(url.includes('/cities') ? response({cities:[{name:'חיפה',stores:1},{name:'ירושלים',stores:2}]}) : url.includes('city=') ? response(data) : response({error:'need_location'},400)));
 vi.stubGlobal('fetch',fetcher); render(<PricesV2/>);
 fireEvent.click(await screen.findByText('change'));
 fireEvent.change(await screen.findByLabelText('search'),{target:{value:'ירו'}});
 fireEvent.click(await screen.findByText('ירושלים'));
 await waitFor(()=>expect(localStorage.getItem('bayit.prices.city')).toBe('ירושלים'));
 expect(fetcher.mock.calls.some(([u])=>u.includes('city='))).toBe(true);
});
it('offers a retry after an error', async () => {
 const fetcher=vi.fn().mockResolvedValueOnce(response({},500)).mockResolvedValue(response(data)); vi.stubGlobal('fetch',fetcher);
 render(<PricesV2/>); fireEvent.click(await screen.findByText('retry'));
 expect(await screen.findByText('לא מצאנו התאמה')).toBeTruthy();
});
it('undo uses the existing pin route with a null item', async () => {
 const pinned={...data,items:[{...data.items[0],pinned:true}]}; const fetcher=vi.fn((url:string, options?:RequestInit)=>{ void url; void options; return Promise.resolve(response(pinned)); }); vi.stubGlobal('fetch',fetcher);
 render(<PricesV2/>); fireEvent.click(await screen.findByText('undo'));
 await waitFor(()=>expect(fetcher.mock.calls.some(([url,options])=>url==='/api/prices/pin' && JSON.parse(options?.body as string).itemCode===null)).toBe(true));
});

it('shows each store publication date and marks stale and missing dates', async () => {
 const old={...store,storeId:'2',name:'ישן',published:'2025-12-01T00:15',fresh:false};
 const missing={...store,storeId:'3',name:'חסר',published:null,fresh:false};
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({...data,otherStores:[old,missing]})));
 render(<PricesV2/>);
 expect((await screen.findByText('רשת ישן')).closest('li')?.textContent).toContain('01.12.2025');
 expect(screen.getByText('רשת חסר').closest('li')?.textContent).toContain('תאריך לא ידוע');
 expect(screen.getAllByText('נתונים ישנים או ללא תאריך')).toHaveLength(2);
});

it('keeps the item price date visible when only stale stores remain', async () => {
 const old = {...store,published:'2026-12-19T12:15',fresh:false};
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({...data,ranked:[],otherStores:[old],verdict:null})));
 render(<PricesV2/>);
 const attribution = await screen.findByText(/מחירים מ-רשת סניף, פרסום: 19.12.2026/);
 expect(attribution.closest('details')).toBeNull();
 expect(attribution.textContent).toContain('נתונים ישנים או ללא תאריך');
});
