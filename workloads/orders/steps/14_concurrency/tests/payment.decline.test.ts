import { scenario, draft, submit, pay, command, available, receipts } from '#helpers/orders';

export default scenario([
  ...draft(), submit(), pay(8000,{token:"decline"},{error:"declined"}),
  command("get",{order:"A"},{state:"submitted",paid:0}), available("X",0), receipts([]),
]);
