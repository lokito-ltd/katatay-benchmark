import { scenario, stock, create, line, submit, pay, shipment, returned, available } from '#helpers/orders';

export default scenario([
  stock("X",2,"B"),stock("X",1,"A"),create(),line("X",2,4000),submit(),
  available("X",0,"A"),available("X",1,"B"),pay(8000),shipment("X",2),
  returned("X",1,{refund:4000}),available("X",1,"A"),available("X",1,"B"),
]);
