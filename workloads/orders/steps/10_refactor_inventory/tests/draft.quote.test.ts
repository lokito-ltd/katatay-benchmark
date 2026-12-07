import { scenario, draft, quote, line } from '#helpers/orders';

export default scenario([
  ...draft(), quote({subtotal:8000,total:8000}), line("X",0,4000), quote({subtotal:0}),
]);
