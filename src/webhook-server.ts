import express, { Request, Response } from 'express';
import { WebhookPayload } from './types.js';
import { JiraClient } from './jira-client.js';
import { TicketCache } from './cache.js';
import { logger } from './logger.js';

export class WebhookServer {
  private app: express.Application;
  private jiraClient: JiraClient;
  private cache: TicketCache;
  private webhookSecret?: string;

  constructor(jiraClient: JiraClient, cache: TicketCache, webhookSecret?: string) {
    this.app = express();
    this.jiraClient = jiraClient;
    this.cache = cache;
    this.webhookSecret = webhookSecret;
    this.setupMiddleware();
    this.setupRoutes();
  }

  private setupMiddleware(): void {
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true }));
    
    this.app.use((req, res, next) => {
      logger.info(`${req.method} ${req.path} - ${req.ip}`);
      next();
    });
  }

  private setupRoutes(): void {
    this.app.get('/health', (req: Request, res: Response) => {
      res.json({ status: 'ok', timestamp: new Date().toISOString() });
    });

    this.app.post('/webhook/jira', this.handleJiraWebhook.bind(this));

    this.app.get('/cache/stats', this.getCacheStats.bind(this));

    this.app.post('/cache/refresh/:ticketKey', this.refreshTicket.bind(this));
  }

  private async handleJiraWebhook(req: Request, res: Response): Promise<void> {
    try {
      if (this.webhookSecret) {
        const receivedSecret = req.headers['x-webhook-secret'];
        if (receivedSecret !== this.webhookSecret) {
          logger.warn('Webhook received with invalid secret');
          res.status(401).json({ error: 'Invalid webhook secret' });
          return;
        }
      }

      const payload: WebhookPayload = req.body;
      logger.info(`Received webhook: ${payload.webhookEvent} for issue ${payload.issue?.key}`);

      await this.processWebhookEvent(payload);

      res.status(200).json({ status: 'processed' });
    } catch (error) {
      logger.error('Error processing webhook:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }

  private async processWebhookEvent(payload: WebhookPayload): Promise<void> {
    const { webhookEvent, issue } = payload;

    if (!issue) {
      logger.debug('Webhook event without issue data, skipping');
      return;
    }

    const ticketKey = issue.key;

    switch (webhookEvent) {
      case 'jira:issue_created':
        logger.info(`New issue created: ${ticketKey}`);
        await this.refreshTicketInCache(ticketKey);
        break;

      case 'jira:issue_updated':
        logger.info(`Issue updated: ${ticketKey}`);
        await this.refreshTicketInCache(ticketKey);
        break;

      case 'jira:issue_deleted':
        logger.info(`Issue deleted: ${ticketKey}`);
        break;

      case 'jira:issue_comment_created':
      case 'jira:issue_comment_updated':
        logger.info(`Comment activity on issue: ${ticketKey}`);
        await this.refreshTicketInCache(ticketKey);
        break;

      default:
        logger.debug(`Unhandled webhook event: ${webhookEvent}`);
    }
  }

  private async refreshTicketInCache(ticketKey: string): Promise<void> {
    try {
      const ticket = await this.jiraClient.getTicket(ticketKey);
      if (ticket) {
        await this.cache.cacheTicket(ticket);
        logger.debug(`Refreshed ticket ${ticketKey} in cache`);
      } else {
        logger.warn(`Could not fetch ticket ${ticketKey} for cache refresh`);
      }
    } catch (error) {
      logger.error(`Error refreshing ticket ${ticketKey} in cache:`, error);
    }
  }

  private async getCacheStats(req: Request, res: Response): Promise<void> {
    try {
      const stats = await this.cache.getCacheStats();
      res.json({
        ...stats,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      logger.error('Error getting cache stats:', error);
      res.status(500).json({ error: 'Error retrieving cache stats' });
    }
  }

  private async refreshTicket(req: Request, res: Response): Promise<void> {
    try {
      const { ticketKey } = req.params;
      
      if (!ticketKey) {
        res.status(400).json({ error: 'Ticket key is required' });
        return;
      }

      await this.refreshTicketInCache(ticketKey);
      res.json({ 
        status: 'refreshed', 
        ticketKey,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      logger.error(`Error manually refreshing ticket ${req.params.ticketKey}:`, error);
      res.status(500).json({ error: 'Error refreshing ticket' });
    }
  }

  start(port: number): Promise<void> {
    return new Promise((resolve) => {
      this.app.listen(port, () => {
        logger.info(`Webhook server listening on port ${port}`);
        resolve();
      });
    });
  }

  getApp(): express.Application {
    return this.app;
  }
}
