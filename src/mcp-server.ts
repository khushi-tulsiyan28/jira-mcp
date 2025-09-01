import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import { JiraClient } from './jira-client.js';
import { TicketCache } from './cache.js';
import { ContextInjector } from './context-injector.js';
import { JiraConfig } from './types.js';
import { logger } from './logger.js';

export class JiraMCPServer {
  private server: Server;
  private jiraClient: JiraClient;
  private cache: TicketCache;
  private contextInjector: ContextInjector;

  constructor(config: JiraConfig) {
    this.server = new Server(
      {
        name: 'jira-mcp-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
          prompts: {},
        },
      }
    );

    this.jiraClient = new JiraClient(config);
    this.cache = new TicketCache();
    this.contextInjector = new ContextInjector(this.jiraClient, this.cache);

    this.setupHandlers();
  }

  private setupHandlers(): void {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: [
          {
            name: 'get_jira_ticket',
            description: 'Get details of a specific Jira ticket by key (e.g., PROJ-123)',
            inputSchema: {
              type: 'object',
              properties: {
                ticketKey: {
                  type: 'string',
                  description: 'The Jira ticket key (e.g., PROJ-123)',
                },
              },
              required: ['ticketKey'],
            },
          },
          {
            name: 'search_jira_tickets',
            description: 'Search for Jira tickets using JQL (Jira Query Language)',
            inputSchema: {
              type: 'object',
              properties: {
                jql: {
                  type: 'string',
                  description: 'JQL query string (e.g., "project = PROJ AND status = Open")',
                },
                maxResults: {
                  type: 'number',
                  description: 'Maximum number of results to return (default: 20)',
                  default: 20,
                },
              },
              required: ['jql'],
            },
          },
          {
            name: 'get_recent_jira_tickets',
            description: 'Get recently updated Jira tickets',
            inputSchema: {
              type: 'object',
              properties: {
                hours: {
                  type: 'number',
                  description: 'Number of hours to look back (default: 24)',
                  default: 24,
                },
                maxResults: {
                  type: 'number',
                  description: 'Maximum number of results to return (default: 20)',
                  default: 20,
                },
              },
            },
          },
          {
            name: 'get_jira_epic',
            description: 'Get details of a Jira epic and its stories',
            inputSchema: {
              type: 'object',
              properties: {
                epicKey: {
                  type: 'string',
                  description: 'The Jira epic key (e.g., PROJ-123)',
                },
              },
              required: ['epicKey'],
            },
          },
          {
            name: 'inject_jira_context',
            description: 'Analyze text for Jira ticket references and inject relevant context',
            inputSchema: {
              type: 'object',
              properties: {
                text: {
                  type: 'string',
                  description: 'The text to analyze for Jira ticket references',
                },
              },
              required: ['text'],
            },
          },
          {
            name: 'search_cached_tickets',
            description: 'Search through cached tickets for keywords',
            inputSchema: {
              type: 'object',
              properties: {
                query: {
                  type: 'string',
                  description: 'Search query for ticket content',
                },
              },
              required: ['query'],
            },
          },
        ],
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case 'get_jira_ticket':
            return await this.handleGetTicket((args as any)?.ticketKey);

          case 'search_jira_tickets':
            return await this.handleSearchTickets((args as any)?.jql, (args as any)?.maxResults);

          case 'get_recent_jira_tickets':
            return await this.handleGetRecentTickets((args as any)?.hours, (args as any)?.maxResults);

          case 'get_jira_epic':
            return await this.handleGetEpic((args as any)?.epicKey);

          case 'inject_jira_context':
            return await this.handleInjectContext((args as any)?.text);

          case 'search_cached_tickets':
            return await this.handleSearchCached((args as any)?.query);

          default:
            throw new Error(`Unknown tool: ${name}`);
        }
      } catch (error) {
        logger.error(`Error handling tool ${name}:`, error);
        return {
          content: [
            {
              type: 'text',
              text: `Error: ${error instanceof Error ? error.message : 'Unknown error'}`,
            },
          ],
        };
      }
    });

    this.server.setRequestHandler(ListPromptsRequestSchema, async () => {
      return {
        prompts: [
          {
            name: 'jira_context_injection',
            description: 'Automatically inject Jira ticket context into prompts',
          },
          {
            name: 'recent_jira_activity',
            description: 'Show recent Jira activity summary',
          },
        ],
      };
    });

    this.server.setRequestHandler(GetPromptRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      switch (name) {
        case 'jira_context_injection':
          const text = args?.text || '';
          const result = await this.contextInjector.injectContext(text);
          return {
            description: 'Jira context injection result',
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: result.enhancedPrompt,
                },
              },
            ],
          };

        case 'recent_jira_activity':
          const hours = Number((args as any)?.hours) || 24;
          const recentContext = await this.contextInjector.getRecentContext(hours);
          return {
            description: 'Recent Jira activity summary',
            messages: [
              {
                role: 'assistant',
                content: {
                  type: 'text',
                  text: recentContext || 'No recent Jira activity found.',
                },
              },
            ],
          };

        default:
          throw new Error(`Unknown prompt: ${name}`);
      }
    });
  }

  private async handleGetTicket(ticketKey: string) {
    logger.info(`Getting ticket: ${ticketKey}`);
    
    const ticket = await this.jiraClient.getTicket(ticketKey);
    
    if (!ticket) {
      return {
        content: [
          {
            type: 'text',
            text: `Ticket ${ticketKey} not found`,
          },
        ],
      };
    }

    await this.cache.cacheTicket(ticket);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(ticket, null, 2),
        },
      ],
    };
  }

  private async handleSearchTickets(jql: string, maxResults: number = 20) {
    logger.info(`Searching tickets with JQL: ${jql}`);
    
    const tickets = await this.jiraClient.searchTickets(jql, maxResults);
    
    for (const ticket of tickets) {
      await this.cache.cacheTicket(ticket);
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ 
            query: jql,
            results: tickets.length,
            tickets 
          }, null, 2),
        },
      ],
    };
  }

  private async handleGetRecentTickets(hours: number = 24, maxResults: number = 20) {
    logger.info(`Getting recent tickets from last ${hours} hours`);
    
    const tickets = await this.jiraClient.getRecentTickets(hours);
    const limitedTickets = tickets.slice(0, maxResults);
    
    for (const ticket of limitedTickets) {
      await this.cache.cacheTicket(ticket);
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            timeframe: `${hours} hours`,
            results: limitedTickets.length,
            total: tickets.length,
            tickets: limitedTickets
          }, null, 2),
        },
      ],
    };
  }

  private async handleGetEpic(epicKey: string) {
    logger.info(`Getting epic: ${epicKey}`);
    
    const epic = await this.jiraClient.getEpic(epicKey);
    
    if (!epic) {
      return {
        content: [
          {
            type: 'text',
            text: `Epic ${epicKey} not found or is not an epic`,
          },
        ],
      };
    }

    await this.cache.cacheEpic(epic);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(epic, null, 2),
        },
      ],
    };
  }

  private async handleInjectContext(text: string) {
    logger.info('Injecting Jira context into text');
    
    const result = await this.contextInjector.injectContext(text);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(result, null, 2),
        },
      ],
    };
  }

  private async handleSearchCached(query: string) {
    logger.info(`Searching cached tickets for: ${query}`);
    
    const tickets = await this.cache.searchTickets(query);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            query,
            results: tickets.length,
            tickets
          }, null, 2),
        },
      ],
    };
  }

  async start(): Promise<void> {
    const connectionOk = await this.jiraClient.testConnection();
    if (!connectionOk) {
      throw new Error('Failed to connect to Jira. Please check your configuration.');
    }

    logger.info('Jira connection established successfully');

    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    
    logger.info('Jira MCP server started successfully');
  }

  async stop(): Promise<void> {
    this.cache.close();
    logger.info('Jira MCP server stopped');
  }
}
