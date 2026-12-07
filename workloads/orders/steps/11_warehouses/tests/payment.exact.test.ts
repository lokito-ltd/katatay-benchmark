import { scenario, draft, submit, pay, receipts } from '#helpers/orders';

export default scenario([
  ...draft(), submit(), pay(7999,{},{error:"amount_mismatch"}), pay(8000),
  pay(8000,{},{error:"invalid_state"}), receipts([{order:"A",cents:8000}]),
]);
