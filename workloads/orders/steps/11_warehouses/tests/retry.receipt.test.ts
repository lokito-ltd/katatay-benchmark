import { scenario, history, draft, submit, pay, shipment, returned, available, expect } from '#helpers/orders';

export default scenario([
  ...history([...draft(),submit(),pay(8000,{key:"P"}),shipment("X",1,{key:"S"}),
    returned("X",1,{refund:4000},{key:"R"})],"2030-02-01",10),
  shipment("X",1,{key:"S"}),shipment("X",2,{key:"S"},{error:"key_conflict"}),
  available("X",1),shipment("X",1,{key:"S2"}),available("X",1),
], rows => expect(rows[7]).toEqual(rows[5]));
