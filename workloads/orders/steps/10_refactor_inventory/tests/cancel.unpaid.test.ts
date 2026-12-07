import { scenario, draft, submit, cancel, available } from '#helpers/orders';

export default scenario([
  ...draft(), submit(), cancel(), cancel(), available("X",2),
]);
