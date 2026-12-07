import { scenario, draft, submit, pay, cancel, available } from '#helpers/orders';

export default scenario([
  ...draft(1,100),submit(),pay(600),cancel({refund:600}),available("X",1),
]);
