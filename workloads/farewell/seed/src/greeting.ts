export function greeting(name: string): string {
  if (name === '') {
    return 'Hello, world!';
  }
  return `Hello, ${name}!`;
}
