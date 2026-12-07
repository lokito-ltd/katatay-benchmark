import { scenario, draft, line, command, available, stock, submit } from '#helpers/orders';

export default scenario([
  ...draft(), line("Y",1,100), command("submit",{order:"A"},{error:"insufficient_stock"}),
  available("X",2), stock("Y",1), submit(), available("X",0), available("Y",0),
]);
