import { scenario, draft, create, line, submit, race, available, command, expect } from '#helpers/orders';

export default scenario([
  ...draft(1,4000),create("B"),line("X",1,4000,"B"),race(submit(),submit("B")),
  available("X",0),command("get",{order:"A"},{}),command("get",{order:"B"},{}),
], rows => expect(rows.slice(-2).map(x=>x.state).sort()).toEqual(["draft","submitted"]));
