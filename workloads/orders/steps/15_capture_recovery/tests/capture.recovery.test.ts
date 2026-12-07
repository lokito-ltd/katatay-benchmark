import { scenario, draft, submit, pay, crash, command, receipts } from '#helpers/orders';

export default scenario([
  ...draft(),submit(),crash(pay(8000,{key:"capture-A"})),pay(8000,{key:"capture-A"}),
  command("get",{order:"A"},{state:"paid",paid:8000}),receipts([{order:"A",cents:8000}]),
]);
