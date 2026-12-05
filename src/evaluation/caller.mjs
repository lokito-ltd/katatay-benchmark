// Runs inside the credential-free product container. Only public inputs arrive here.
const [name, args] = process.argv.slice(2);
try {
  const api = await import('/product/src/greeting.ts');
  const value = await api[name](...JSON.parse(args));
  console.log(JSON.stringify({ value }));
} catch (error) {
  console.log(JSON.stringify({ productError: String(error) }));
}
