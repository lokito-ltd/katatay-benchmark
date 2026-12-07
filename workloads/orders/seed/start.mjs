import { createShop } from './src/service.ts';

createShop().listen(Number(process.env.PORT ?? 3000));
