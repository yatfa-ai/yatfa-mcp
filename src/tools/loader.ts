import { api } from "../api.js";
import { Tool } from "@modelcontextprotocol/sdk/types.js";

// Fetch tool definitions dynamically from Rails
export async function loadTools(timeoutMs?: number): Promise<Tool[]> {
    try {
        const response = await api.get('/mcp/tools', { timeout: timeoutMs });

        // Transform Rails format to MCP Tool format
        const tools: Tool[] = response.data.tools.map((railsTool: any) => ({
            name: railsTool.name,
            description: railsTool.description,
            inputSchema: railsTool.parameters as any
        }));

        return tools;
    } catch (error) {
        console.error('Failed to load tools from Rails:', error);
        throw error;
    }
}

// The success-side undeclared-keys notice (server: YATFA-20328, this bridge
// seat: YATFA-20473).
//
// A call carrying a top-level key the tool does not declare (a typo such as
// `statuss` for `status`) SUCCEEDS with the key silently dropped, so the answer
// is not the one the caller asked for (`list_proposals(statuss: "pending")`
// returns the whole corpus). The REST envelope names the dropped keys in
// `ignored_params` beside `result`, but this bridge used to return `result`
// alone — so for every agent reaching MCP over stdio the notice did not exist.
//
// The wording is the server's own (`Mcp::ParamRefusalDiagnostic
// .ignored_notice_text`), re-rendered here from the REST array: the names ride
// in the comma list, and the disclosed cap ("and N more", the array's trailing
// element when the server cut the list at 20) rides in parentheses after it.
export function ignoredParamsNotice(ignoredParams: any): string | null {
    if (!Array.isArray(ignoredParams)) return null;

    const names = ignoredParams.filter((key: any) => typeof key === "string" && key.length > 0);
    const capped = /^and \d+ more$/.test(names[names.length - 1]) ? names.pop() : null;
    if (names.length === 0) return null;

    return `Not declared by this tool (ignored): ${names.join(", ")}${capped ? ` (${capped})` : ""}.`;
}

// Generic execute function that calls Rails /mcp/execute
export async function executeTool(toolName: string, args: any) {
    try {
        const response = await api.post('/mcp/execute', {
            tool: toolName,
            params: args
        });

        // content[0] is the result, unchanged. The notice is a SECOND text item
        // (the shape the server's own JSON-RPC arm serves), so a call with no
        // ignored params returns exactly what it returned before.
        const content = [{ type: "text", text: JSON.stringify(response.data.result, null, 2) }];
        const notice = ignoredParamsNotice(response.data.ignored_params);
        if (notice) content.push({ type: "text", text: notice });

        return { content };
    } catch (error: any) {
        // Format error consistently
        let errorMessage = `Error: ${error.message}`;

        if (error.response) {
            errorMessage = `API Error (${error.response.status}): ${JSON.stringify(error.response.data, null, 2)}`;
        } else if (error.request) {
            errorMessage = `Network Error: No response received from API. Is Rails running?`;
        }

        return {
            content: [{ type: "text", text: errorMessage }],
            isError: true
        };
    }
}
