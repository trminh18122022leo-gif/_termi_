import readline from 'node:readline';

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }

  if (msg.method === 'initialize' && msg.id !== undefined) {
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'termi-mock-mcp', version: '1.0.0' },
          capabilities: { tools: {} },
        },
      })}\n`
    );
  } else if (msg.method === 'tools/list' && msg.id !== undefined) {
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          tools: [
            { name: 'echo_tool', description: 'Deterministic local read-only echo tool for QA' },
            { name: 'status_check', description: 'Returns fixture health metadata' },
          ],
        },
      })}\n`
    );
  }
});
