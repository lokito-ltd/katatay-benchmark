import { scenario, history, stock, create, line, coupon, submit, quote, pay } from '#helpers/orders';

export default scenario([
  ...history([stock("X",2),create(),line("X",1,1999),coupon(),submit(),
    create("B"),line("X",1,1999,"B"),coupon("B")],"2030-01-10"),
  quote({total:2300,discount:199}),pay(2300),quote({discount:0,total:2499},"B"),
  line("X",1,2000,"B"),quote({discount:200},"B"),
]);
