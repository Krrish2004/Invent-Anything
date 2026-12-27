import { createHash } from "node:crypto";
import {
  INTERNAL_ERROR,
  INVALID_PARAMS,
  isJSONRPCResultResponse,
  type JSONRPCMessage,
} from "@modelcontextprotocol/server";

/** Page the configured SDK projection, including any compacted output schemas. */
export const pageToolsList = (
  message: JSONRPCMessage,
  cursor: unknown,
  maxBytes: number,
): JSONRPCMessage => {
  if (!isJSONRPCResultResponse(message)) return message;
  const { tools, nextCursor: _nextCursor, ...other } = message.result;
  if (!Array.isArray(tools)) return message;
  const failure = (code: number, detail: string): JSONRPCMessage => ({
    jsonrpc: message.jsonrpc,
    id: message.id,
    error: { code, message: detail },
  });
  const catalog = createHash("sha256")
    .update(JSON.stringify(tools.map((tool: { name?: unknown }) => tool.name)))
    .digest("hex")
    .slice(0, 24);
  let offset = 0;
  if (cursor !== undefined) {
    const match =
      typeof cursor === "string"
        ? /^([a-f0-9]{24})\.([1-9]\d{0,14})$/u.exec(cursor)
        : null;
    offset = Number(match?.[2]);
    if (match?.[1] !== catalog || offset >= tools.length)
      return failure(
        INVALID_PARAMS,
        "The MCP tool catalog cursor is invalid or stale. Restart tools/list without a cursor.",
      );
  }

  const base = { ...message, result: { ...other, tools: [] } };
  let bytes = Buffer.byteLength(JSON.stringify(base));
  const page: unknown[] = [];
  let nextIndex = offset;
  while (nextIndex < tools.length) {
    const tool: unknown = tools[nextIndex];
    const entry =
      Buffer.byteLength(JSON.stringify(tool)) + (page.length === 0 ? 0 : 1);
    const more = nextIndex + 1 < tools.length;
    const nextCursor = `${catalog}.${nextIndex + 1}`;
    const suffix = more
      ? Buffer.byteLength(`,"nextCursor":${JSON.stringify(nextCursor)}`)
      : 0;
    if (bytes + entry + suffix > maxBytes) break;
    page.push(tool);
    bytes += entry;
    nextIndex++;
  }
  if (nextIndex === offset && tools.length > 0)
    return failure(
      INTERNAL_ERROR,
      "One advertised tool exceeds IA_MCP_TOOLS_LIST_PAGE_BYTES. Increase the setting or use compact schema profiles.",
    );
  return {
    ...message,
    result: {
      ...other,
      tools: page,
      ...(nextIndex < tools.length && {
        nextCursor: `${catalog}.${nextIndex}`,
      }),
    },
  } as JSONRPCMessage;
};
