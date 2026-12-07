import { scenario, draft, line, coupon, quote } from '#helpers/orders';

export const version = 2;
export default scenario([
  ...draft(1,19),line("Y",1,19),line("Z",1,19),coupon(),quote({subtotal:57,discount:0,shipping:500,total:557}),
]);
