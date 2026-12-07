import { scenario, draft, submit, pay, shipment, returned, cancel, available, coupon, command } from '#helpers/orders';

export default scenario([
  ...draft(3,1001),coupon(),submit(),pay(3203),shipment("X",1),cancel({refund:1802}),
  available("X",2),returned("X",1,{refund:901}),available("X",3),command("get",{order:"A"},{refunded:2703}),
]);
