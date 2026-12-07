export async function capture(send, ...args) {
  const reply = await send(...args);
  if (reply.status === 'declined') throw new Error('declined');
  return reply;
}
