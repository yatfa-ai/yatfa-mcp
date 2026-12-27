import { initializeTools, refreshTools, tools, executeToolWrapper } from '../tools/index';
import { api } from '../api';

// Mock the API client
jest.mock('../api', () => ({
    api: {
        get: jest.fn(),
        post: jest.fn()
    }
}));

describe('MCP Tools (Dynamic Loader)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('Tool Loading', () => {
        it('loads tools from Rails API on initialization', async () => {
            const mockTools = [
                {
                    name: 'list_tickets',
                    description: 'List tickets',
                    parameters: {
                        type: 'object',
                        properties: {
                            status: { type: 'string' }
                        }
                    }
                },
                {
                    name: 'transition_ticket',
                    description: 'Transition ticket',
                    parameters: {
                        type: 'object',
                        properties: {
                            ticket_id: { type: 'integer' },
                            event: { type: 'string' }
                        },
                        required: ['ticket_id', 'event']
                    }
                }
            ];

            (api.get as jest.Mock).mockResolvedValue({
                data: { tools: mockTools }
            });

            await initializeTools();

            expect(api.get).toHaveBeenCalledWith('/mcp/tools', { timeout: undefined });
        });

        it('handles tool loading errors gracefully', async () => {
            const error = new Error('Rails API unavailable');
            (api.get as jest.Mock).mockRejectedValue(error);

            await expect(initializeTools()).rejects.toThrow('Rails API unavailable');
        });

        it('refreshes to the served definitions, and keeps the previous ones when the read fails', async () => {
            const served = (description: string) => ({
                data: { tools: [{ name: 'get_ticket', description, parameters: { type: 'object' } }] }
            });
            (api.get as jest.Mock).mockResolvedValueOnce(served('long'));
            await initializeTools();

            (api.get as jest.Mock).mockResolvedValueOnce(served('short'));
            await refreshTools();
            expect(tools.map(t => t.description)).toEqual(['short']);
            expect(api.get).toHaveBeenLastCalledWith('/mcp/tools', { timeout: 15_000 });

            (api.get as jest.Mock).mockRejectedValueOnce(new Error('Rails API unavailable'));
            await refreshTools();
            expect(tools.map(t => t.description)).toEqual(['short']);
        });
    });

    describe('Tool Execution', () => {
        beforeEach(async () => {
            // Initialize tools before each execution test
            const mockTools = [
                {
                    name: 'list_tickets',
                    description: 'List tickets',
                    parameters: {
                        type: 'object',
                        properties: {
                            status: { type: 'string' }
                        }
                    }
                },
                {
                    name: 'transition_ticket',
                    description: 'Transition ticket',
                    parameters: {
                        type: 'object',
                        properties: {
                            ticket_id: { type: 'integer' },
                            event: { type: 'string' }
                        },
                        required: ['ticket_id', 'event']
                    }
                }
            ];

            (api.get as jest.Mock).mockResolvedValue({
                data: { tools: mockTools }
            });

            await initializeTools();
        });

        it('executes list_tickets tool', async () => {
            const mockResponse = {
                data: [{ id: 1, title: 'Ticket 1' }],
                meta: { total_count: 150, offset: 0, limit: 20, has_more: true }
            };
            (api.post as jest.Mock).mockResolvedValue({ data: { result: mockResponse } });

            const result = await executeToolWrapper('list_tickets', { status: 'todo' });
            const parsed = JSON.parse(result.content[0].text);

            expect(api.post).toHaveBeenCalledWith('/mcp/execute', {
                tool: 'list_tickets',
                params: { status: 'todo' }
            });
            expect(parsed).toEqual(mockResponse);
        });

        it('executes transition_ticket tool', async () => {
            const mockTicket = { id: 1, status: 'in_progress' };
            (api.post as jest.Mock).mockResolvedValue({ data: { result: mockTicket } });

            const result = await executeToolWrapper('transition_ticket', { ticket_id: 1, event: 'start_work' });

            expect(api.post).toHaveBeenCalledWith('/mcp/execute', {
                tool: 'transition_ticket',
                params: { ticket_id: 1, event: 'start_work' }
            });
            expect(JSON.parse(result.content[0].text)).toEqual(mockTicket);
        });

        it('forwards the ignored_params notice as a second content item (YATFA-20473)', async () => {
            (api.post as jest.Mock).mockResolvedValue({
                data: { result: { records: [] }, ignored_params: ['statuss'] }
            });

            const result = await executeToolWrapper('list_tickets', { statuss: 'todo' });

            expect(result.content).toHaveLength(2);
            expect(JSON.parse(result.content[0].text)).toEqual({ records: [] });
            expect(result.content[1]).toEqual({
                type: 'text',
                text: 'Not declared by this tool (ignored): statuss.'
            });
        });

        it('renders a capped ignored_params list the way the server does', async () => {
            (api.post as jest.Mock).mockResolvedValue({
                data: { result: {}, ignored_params: ['aaa', 'bbb', 'and 2 more'] }
            });

            const result = await executeToolWrapper('list_tickets', {});

            expect(result.content[1].text).toBe(
                'Not declared by this tool (ignored): aaa, bbb (and 2 more).'
            );
        });

        it('returns a single content item when nothing was ignored (control)', async () => {
            (api.post as jest.Mock).mockResolvedValue({ data: { result: { ok: true } } });

            const result = await executeToolWrapper('list_tickets', { status: 'todo' });

            expect(result.content).toHaveLength(1);
            expect((result as any).isError).toBeUndefined();
        });

        it('ignores an empty or malformed ignored_params', async () => {
            for (const ignored_params of [[], 'statuss', null, ['and 3 more']]) {
                (api.post as jest.Mock).mockResolvedValue({ data: { result: {}, ignored_params } });

                const result = await executeToolWrapper('list_tickets', {});

                expect(result.content).toHaveLength(1);
            }
        });

        it('handles tool execution errors', async () => {
            const error = new Error('Network Error');
            (api.post as jest.Mock).mockRejectedValue(error);

            const result = await executeToolWrapper('list_tickets', {});

            expect((result as any).isError).toBe(true);
            expect(result.content[0].text).toContain('Network Error');
        });

        it('handles API response errors', async () => {
            const error = {
                response: {
                    status: 500,
                    data: { error: 'Internal Server Error' }
                }
            } as any;
            (api.post as jest.Mock).mockRejectedValue(error);

            const result = await executeToolWrapper('list_tickets', {});

            expect((result as any).isError).toBe(true);
            expect(result.content[0].text).toContain('500');
        });

        it('handles network errors (no response)', async () => {
            const error = {
                request: {}
            } as any;
            (api.post as jest.Mock).mockRejectedValue(error);

            const result = await executeToolWrapper('list_tickets', {});

            expect((result as any).isError).toBe(true);
            expect(result.content[0].text).toContain('Network Error');
        });
    });
});
