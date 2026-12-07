# Shop orders

Use Node 26.12.0. Run `npm ci`, then `npm start`. The service listens on port 3000 by default. Set `PORT` to choose another port.

```sh
curl http://localhost:3000/orders/example
```

Prices in `catalogue.json` are in cents. Run the public smoke test with `npm test`. The project also provides `npm run coverage` and `npm run mutate`.
