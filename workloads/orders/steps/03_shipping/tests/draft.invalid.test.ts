import { scenario, draft, command, quote } from '#helpers/orders';

export default scenario([
  ...draft(), command("line",{order:"A",sku:"X",quantity:-1,cents:50},{error:"invalid_line"}),
  quote({subtotal:8000}),command("get",{order:"missing"},{error:"order_not_found"}),
]);
