import { scenario, history, draft, submit, pay, shipment, returned, command } from '#helpers/orders';

export default scenario([
  ...history([...draft(1,100),submit(),pay(600),shipment("X",1)],"2030-02-28"),
  {...returned("X",1,{refund:100}),input:{command:{type:"return",sku:"X",order:"A",quantity:1},now:"2030-03-02"}},
]);
