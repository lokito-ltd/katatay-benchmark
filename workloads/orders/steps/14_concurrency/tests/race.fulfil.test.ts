import { scenario, draft, submit, pay, shipment, cancel, race, command, receipts, expect } from '#helpers/orders';

export default scenario([
  ...draft(1,4000),submit(),pay(4000),race(shipment("X",1),cancel()),
  command("get",{order:"A"},{}),command("available",{sku:"X"},{}),receipts([{order:"A",cents:4000}]),
], rows => {
  const shipped = rows[5][0].ok === true;
  expect(rows[6]).toMatchObject({state:shipped ? "shipped" : "cancelled",refunded:shipped ? 0 : 4000});
  expect(rows[7].quantity).toBe(shipped ? 0 : 1);
});
