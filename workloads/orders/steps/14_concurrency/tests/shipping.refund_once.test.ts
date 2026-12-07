import { scenario, draft, submit, pay, shipment, returned, command } from '#helpers/orders';

export default scenario([
  ...[...draft(1,100),submit(),pay(600),shipment("X",1),returned("X",1,{refund:600},{key:"r"}),
    returned("X",1,{refund:600},{key:"r"}),command("get",{order:"A"},{refunded:600})]
    .map(a=>({...a,input:{...a.input,now:"2030-03-01"}})),
]);
