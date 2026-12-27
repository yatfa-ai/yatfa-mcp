import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { loadTools, executeTool } from "./loader.js";

// Export tools dynamically loaded from Rails
// This ensures Rails is the single source of truth for tool definitions
export const tools: Tool[] = [];

// Export load function to be called during server initialization
export async function initializeTools(timeoutMs?: number): Promise<void> {
    const loadedTools = await loadTools(timeoutMs);

    // Clear existing tools and load from Rails
    tools.length = 0;
    tools.push(...loadedTools);

    console.error(`Loaded ${tools.length} tools from Rails API`);
}

const REFRESH_TIMEOUT_MS = 15_000;

// Re-read the definitions whenever the client asks for its tool list, so a
// long-running agent sees what the platform serves now rather than what it
// served at boot. A failed or slow read keeps the previous list: an agent with
// stale descriptions can work, an agent without tools cannot.
export async function refreshTools(): Promise<void> {
    try {
        await initializeTools(REFRESH_TIMEOUT_MS);
    } catch {
        console.error(`Keeping the previous ${tools.length} tools`);
    }
}

// Export a generic tool executor that routes all tool calls through Rails
export async function executeToolWrapper(toolName: string, args: any) {
    return executeTool(toolName, args);
}
