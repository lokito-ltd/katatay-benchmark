// Expectations stay on the host. Only public commands and environmental events enter Docker.
import { expect, check } from '#benchmark';

type Fields = Record<string, unknown>;
type Action = {
  input: Fields;
  want: unknown;
};
export const command = (type: string, fields: Fields = {}, want: unknown = {ok:true}): Action =>
  ({input:{command:{type,...fields},now:'2030-02-01'}, want});
export const stock = (sku: string, quantity: number, warehouse?: string) => command('stock', {sku,quantity,warehouse});
export const available = (sku: string, quantity: number, warehouse?: string) =>
  command('available', {sku,warehouse}, {quantity});
export const create = (order = 'A') => command('create',{order});
export const line = (sku: string, quantity: number, cents: number, order = 'A') =>
  command('line',{order,sku,quantity,cents});
export const submit = (order = 'A') => command('submit',{order});
export const quote = (fields: Fields, order = 'A') => command('quote',{order},fields);
export const pay = (cents: number, extra: Fields = {}, want = {ok:true} as Fields) =>
  command('pay',{order:'A',cents,token:'accept',...extra},want);
export const shipment = (sku: string, quantity: number, extra: Fields = {}, want: Fields = {ok:true}) =>
  command('ship',{order:'A',lines:[{sku,quantity}],...extra},want);
export const returned = (sku: string, quantity: number, want: Fields, extra: Fields = {}) =>
  command('return',{order:'A',sku,quantity,...extra},want);
export const cancel = (want: Fields = {ok:true}, extra: Fields = {}) => command('cancel',{order:'A',...extra},want);
export const draft = (quantity=2, cents=4000) => [stock('X',quantity),create(),line('X',quantity,cents)];
export const coupon = (order='A') => command('coupon',{order,code:'SAVE10'});
export const receipts = (want: unknown[]) => ({input:{receipts:true},want});
export const history = (actions: Action[], now: string, fromStep = 1) =>
  actions.map(a => ({...a,input:{...a.input,previous:true,now,fromStep}}));
export const race = (a: Action,b: Action) => ({input:{race:[a.input,b.input]},want:'race'});
export const crash = (a: Action) => ({input:{...a.input,crash:true},want:{stoppedAfterCapture:true}});
export function scenario(actions: Action[], extra?: (results: any[]) => void) {
  return check(async call => {
    const results = await call('orders',actions.map(a=>a.input)) as unknown[];
    expect(results).toHaveLength(actions.length);
    actions.forEach(({input,want},i) => {
      try {
        if (want === 'race') {
          const pair = results[i] as {ok?:boolean;error?:string}[];
          expect(pair.filter(reply=>reply.ok === true)).toHaveLength(1);
          expect(pair.filter(reply=>typeof reply.error === 'string')).toHaveLength(1);
        } else if (Array.isArray(want)) expect(results[i]).toEqual(want);
        else expect(results[i]).toMatchObject(want as Fields);
      } catch (error) {
        if (input.previous && Number(process.env.ORDER_STEP) >= Number(input.fromStep ?? 1)) {
          throw Object.assign(new Error('Preceding revision could not prepare command ' + i + ': ' + error),{name:'HistoricalSetupError'});
        }
        throw error;
      }
    });
    extra?.(results);
  });
}
export { expect };
