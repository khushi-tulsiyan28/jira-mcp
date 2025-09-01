#!/usr/bin/env node

import { JiraMCPServer } from './mcp-server.js';
import { WebhookServer } from './webhook-server.js';
import { TicketCache } from './cache.js';
import { JiraClient } from './jira-client.js';
import { loadConfig, getCacheConfig, getContextConfig } from './config.js';
import { logger } from './logger.js';
import cron from 'node-cron';

async function main() {
  try {
    logger.info('Starting Jira MCP Server...');

    const config = loadConfig();
    const cacheConfig = getCacheConfig();
    const contextConfig = getContextConfig();

    const jiraClient = new JiraClient(config);
    const cache = new TicketCache(cacheConfig.databasePath);
    
    const webhookServer = new WebhookServer(jiraClient, cache, config.webhookSecret);
    await webhookServer.start(config.webhookPort);

    const mcpServer = new JiraMCPServer(config);
    
    cron.schedule('0 2 * * *', async () => {
      try {
        logger.info('Running scheduled cache cleanup...');
        await cache.cleanOldEntries(168); // 7 days
        logger.info('Cache cleanup completed');
      } catch (error) {
        logger.error('Error during cache cleanup:', error);
      }
    });

    const cleanup = async () => {
      logger.info('Shutting down Jira MCP Server...');
      await mcpServer.stop();
      process.exit(0);
    };

    process.on('SIGINT', cleanup);
    process.on('SIGTERM', cleanup);

    await mcpServer.start();

    logger.info('Jira MCP Server is running');
    logger.info(`Webhook server listening on port ${config.webhookPort}`);
    logger.info('Waiting for MCP client connections...');

  } catch (error) {
    logger.error('Failed to start Jira MCP Server:', error);
    process.exit(1);
  }
}

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  process.exit(1);
});

main();
