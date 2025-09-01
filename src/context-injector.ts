import { JiraTicket, JiraEpic, ContextInjectionResult } from './types.js';
import { JiraClient } from './jira-client.js';
import { TicketCache } from './cache.js';
import { logger } from './logger.js';

export class ContextInjector {
  private jiraClient: JiraClient;
  private cache: TicketCache;
  private maxContextLength: number;

  private readonly ticketPatterns = [
    /\b([A-Z]{1,10}-\d+)\b/g,
    /\b(?:ticket|issue|task|story|bug|epic)[\s#:]*([A-Z]{1,10}-\d+)\b/gi,
    /\b(?:jira\.com\/browse\/)([A-Z]{1,10}-\d+)\b/gi
  ];

  constructor(jiraClient: JiraClient, cache: TicketCache, maxContextLength: number = 2000) {
    this.jiraClient = jiraClient;
    this.cache = cache;
    this.maxContextLength = maxContextLength;
  }

  async injectContext(prompt: string): Promise<ContextInjectionResult> {
    const ticketKeys = this.extractTicketKeys(prompt);
    
    if (ticketKeys.length === 0) {
      return {
        originalPrompt: prompt,
        enhancedPrompt: prompt,
        ticketsFound: [],
        contextAdded: false
      };
    }

    logger.info(`Found ${ticketKeys.length} ticket references: ${ticketKeys.join(', ')}`);

    const tickets = await this.fetchTicketDetails(ticketKeys);
    const contextString = this.buildContextString(tickets);

    if (!contextString) {
      return {
        originalPrompt: prompt,
        enhancedPrompt: prompt,
        ticketsFound: ticketKeys,
        contextAdded: false
      };
    }

    const enhancedPrompt = this.insertContext(prompt, contextString);

    return {
      originalPrompt: prompt,
      enhancedPrompt,
      ticketsFound: ticketKeys,
      contextAdded: true
    };
  }

  private extractTicketKeys(text: string): string[] {
    const foundKeys = new Set<string>();

    this.ticketPatterns.forEach(pattern => {
      let match;
      const regex = new RegExp(pattern.source, pattern.flags);
      
      while ((match = regex.exec(text)) !== null) {
        const ticketKey = match[1].toUpperCase();
        foundKeys.add(ticketKey);
      }
    });

    return Array.from(foundKeys);
  }

  private async fetchTicketDetails(ticketKeys: string[]): Promise<Array<JiraTicket | JiraEpic>> {
    const tickets: Array<JiraTicket | JiraEpic> = [];

    for (const ticketKey of ticketKeys) {
      try {
        let ticket = await this.cache.getTicket(ticketKey);
        
        if (!ticket || await this.cache.isTicketStale(ticketKey)) {
          logger.debug(`Fetching fresh data for ${ticketKey}`);
          ticket = await this.jiraClient.getTicket(ticketKey);
          
          if (ticket) {
            await this.cache.cacheTicket(ticket);
          }
        } else {
          logger.debug(`Using cached data for ${ticketKey}`);
        }

        if (ticket) {
          tickets.push(ticket);
          
          if (ticket.issueType === 'Epic') {
            const epic = await this.fetchEpicDetails(ticketKey);
            if (epic) {
              tickets.push(epic);
            }
          }
        } else {
          logger.warn(`Could not fetch details for ticket ${ticketKey}`);
        }
      } catch (error) {
        logger.error(`Error fetching ticket ${ticketKey}:`, error);
      }
    }

    return tickets;
  }

  private async fetchEpicDetails(epicKey: string): Promise<JiraEpic | null> {
    try {
      let epic = await this.cache.getEpic(epicKey);
      
      if (!epic) {
        epic = await this.jiraClient.getEpic(epicKey);
        if (epic) {
          await this.cache.cacheEpic(epic);
        }
      }
      
      return epic;
    } catch (error) {
      logger.error(`Error fetching epic details for ${epicKey}:`, error);
      return null;
    }
  }

  private buildContextString(items: Array<JiraTicket | JiraEpic>): string {
    if (items.length === 0) {
      return '';
    }

    let context = '\n\n=== JIRA CONTEXT ===\n';
    let currentLength = context.length;

    for (const item of items) {
      const itemContext = this.formatItemContext(item);
      
      if (currentLength + itemContext.length > this.maxContextLength) {
        context += '\n[Additional tickets truncated due to length limit]\n';
        break;
      }
      
      context += itemContext;
      currentLength += itemContext.length;
    }

    context += '=== END JIRA CONTEXT ===\n\n';
    return context;
  }

  private formatItemContext(item: JiraTicket | JiraEpic): string {
    if ('issueType' in item) {
      return this.formatTicketContext(item);
    } else {
      return this.formatEpicContext(item);
    }
  }

  private formatTicketContext(ticket: JiraTicket): string {
    const description = this.truncateText(ticket.description || '', 200);
    
    let context = `\n${ticket.key}: ${ticket.summary}\n`;
    context += `Type: ${ticket.issueType} | Status: ${ticket.status} | Priority: ${ticket.priority}\n`;
    context += `Assignee: ${ticket.assignee} | Project: ${ticket.project}\n`;
    
    if (description) {
      context += `Description: ${description}\n`;
    }
    
    if (ticket.labels.length > 0) {
      context += `Labels: ${ticket.labels.join(', ')}\n`;
    }
    
    if (ticket.epic) {
      context += `Epic: ${ticket.epic}\n`;
    }
    
    if (ticket.storyPoints) {
      context += `Story Points: ${ticket.storyPoints}\n`;
    }
    
    context += `Updated: ${new Date(ticket.updated).toLocaleDateString()}\n`;
    
    return context;
  }

  private formatEpicContext(epic: JiraEpic): string {
    const description = this.truncateText(epic.description || '', 200);
    
    let context = `\n${epic.key} (EPIC): ${epic.summary}\n`;
    context += `Status: ${epic.status} | Project: ${epic.project}\n`;
    
    if (description) {
      context += `Description: ${description}\n`;
    }
    
    if (epic.stories.length > 0) {
      context += `Stories (${epic.stories.length}): ${epic.stories.slice(0, 5).join(', ')}`;
      if (epic.stories.length > 5) {
        context += ` and ${epic.stories.length - 5} more`;
      }
      context += '\n';
    }
    
    context += `Updated: ${new Date(epic.updated).toLocaleDateString()}\n`;
    
    return context;
  }

  private truncateText(text: string, maxLength: number): string {
    if (text.length <= maxLength) {
      return text;
    }
    
    const truncated = text.substring(0, maxLength);
    const lastSpace = truncated.lastIndexOf(' ');
    
    if (lastSpace > maxLength * 0.8) {
      return truncated.substring(0, lastSpace) + '...';
    }
    
    return truncated + '...';
  }

  private insertContext(originalPrompt: string, contextString: string): string {
    return contextString + originalPrompt;
  }

  async getRecentContext(hours: number = 24, limit: number = 10): Promise<string> {
    try {
      const recentTickets = await this.cache.getRecentTickets(hours);
      const limitedTickets = recentTickets.slice(0, limit);
      
      if (limitedTickets.length === 0) {
        return '';
      }

      let context = '\n\n=== RECENT JIRA ACTIVITY ===\n';
      
      for (const ticket of limitedTickets) {
        context += `\n${ticket.key}: ${ticket.summary}`;
        context += ` (${ticket.status}) - Updated ${new Date(ticket.updated).toLocaleDateString()}\n`;
      }
      
      context += '=== END RECENT ACTIVITY ===\n\n';
      return context;
    } catch (error) {
      logger.error('Error getting recent context:', error);
      return '';
    }
  }

  setMaxContextLength(length: number): void {
    this.maxContextLength = length;
    logger.info(`Updated max context length to ${length}`);
  }
}
