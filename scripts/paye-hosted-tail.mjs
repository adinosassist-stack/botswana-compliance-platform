export function closeTail(socket, timeoutMs = 2000) {
  if (!socket || socket.readyState === 3) return Promise.resolve();
  return new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeEventListener?.("close", finish);
      resolve();
    };
    const timer = setTimeout(finish, Math.max(0, timeoutMs));
    socket.addEventListener("close", finish, { once: true });
    try { socket.close(1000, "PAYE acceptance complete"); }
    catch { finish(); }
  });
}
