import { scenario, draft, line, coupon, quote } from '#helpers/orders';

export default scenario([
  ...draft(1,2999),quote({shipping:500}),line("X",1,3000),quote({shipping:0}),
  coupon(),quote({discount:300,shipping:500,total:3200}),
]);
