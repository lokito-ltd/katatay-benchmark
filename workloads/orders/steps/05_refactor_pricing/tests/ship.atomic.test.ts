import { scenario, draft, submit, pay, command, shipment, available } from '#helpers/orders';

export default scenario([
  ...draft(), submit(), shipment("X",1,{},{error:"invalid_state"}), pay(8000),
  command("ship",{order:"A",lines:[{sku:"X",quantity:1},{sku:"Y",quantity:1}]},{error:"invalid_quantity"}),
  shipment("X",1),command("get",{order:"A"},{state:"partially_shipped"}),shipment("X",1),
  command("get",{order:"A"},{state:"shipped"}),available("X",0),
]);
