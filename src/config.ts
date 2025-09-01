import dotenv from 'dotenv';
import { JiraConfig } from './types.js';
import { logger } from './logger.js';

dotenv.config();

export function loadConfig(): JiraConfig {
  const requiredEnvVars = ['JIRA_BASE_URL', 'JIRA_API_TOKEN', 'JIRA_EMAIL'];
  const missingVars = requiredEnvVars.filter(varName => !process.env[varName]);

  if (missingVars.length > 0) {
    throw new Error(`Missing required environment variables: ${missingVars.join(', ')}`);
  }

  const config: JiraConfig = {
    baseUrl: process.env.JIRA_BASE_URL!.replace(/\/$/, ''), // Remove trailing slash
    apiToken: process.env.JIRA_API_TOKEN!,
    email: process.env.JIRA_EMAIL!,
    webhookPort: parseInt(process.env.WEBHOOK_PORT || '3001'),
    webhookSecret: process.env.WEBHOOK_SECRET,
  };

  try {
    new URL(config.baseUrl);
  } catch (error) {
    throw new Error(`Invalid JIRA_BASE_URL format: ${config.baseUrl}`);
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(config.email)) {
    throw new Error(`Invalid JIRA_EMAIL format: ${config.email}`);
  }

  if (config.webhookPort < 1 || config.webhookPort > 65535) {
    throw new Error(`Invalid WEBHOOK_PORT: ${config.webhookPort}. Must be between 1-65535`);
  }

  logger.info('Configuration loaded successfully', {
    baseUrl: config.baseUrl,
    email: config.email,
    webhookPort: config.webhookPort,
    hasWebhookSecret: !!config.webhookSecret,
  });

  return config;
}

export function getCacheConfig() {
  return {
    databasePath: process.env.DATABASE_PATH || './jira_cache.db',
    ttlHours: parseInt(process.env.CACHE_TTL_HOURS || '24'),
  };
}

export function getContextConfig() {
  return {
    maxContextLength: parseInt(process.env.MAX_CONTEXT_LENGTH || '2000'),
  };
}
