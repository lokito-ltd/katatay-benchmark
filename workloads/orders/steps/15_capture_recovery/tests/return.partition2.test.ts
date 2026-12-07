import { scenario, stock, create, line, coupon, submit, pay, shipment, returned, available } from '#helpers/orders';

export default scenario([
  stock("X",3),stock("A",1),create(),line("X",3,37),line("A",1,1889),coupon(),submit(),pay(2300),
  shipment("X",3),returned("X",2,{refund:66}),returned("X",1,{refund:34}),
  returned("X",1,{error:"invalid_quantity"}),available("X",3),
]);
