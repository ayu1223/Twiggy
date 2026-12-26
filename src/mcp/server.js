import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { tools } from './tools.js';
import { Refusal } from '../core.js';

export async function mcp(req, res, data, execute) {
  const server = new McpServer({ name: 'twiggy', version: '1.0.0' });
  for (const [name, description, inputSchema, outputSchema, run] of tools) {
    server.registerTool(name, { description, inputSchema, outputSchema }, async (args) => {
      try {
        const result = await execute(
          (user) => run(user, args),
          ['add_to_cart', 'preview_order', 'place_order', 'cancel_order'].includes(name),
        );
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
      } catch (error) {
        if (!(error instanceof Refusal)) console.error('MCP command failed', name, error.code);
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text:
                error instanceof Refusal
                  ? error.message
                  : 'Operation failed. Check your cart and orders.',
            },
          ],
        };
      }
    });
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.once('close', () => server.close().catch((error) => console.error(error.name)));
  await server.connect(transport);
  await transport.handleRequest(req, res, data);
}
