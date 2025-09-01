export interface JiraConfig {
  baseUrl: string;
  apiToken: string;
  email: string;
  webhookPort: number;
  webhookSecret?: string;
}

export interface JiraTicket {
  id: string;
  key: string;
  summary: string;
  description?: string;
  status: string;
  assignee?: string;
  reporter: string;
  priority: string;
  issueType: string;
  project: string;
  created: string;
  updated: string;
  labels: string[];
  components: string[];
  fixVersions: string[];
  epic?: string;
  storyPoints?: number;
  sprint?: string;
  lastFetched: string;
}

export interface JiraEpic {
  id: string;
  key: string;
  summary: string;
  description?: string;
  status: string;
  project: string;
  stories: string[];
  created: string;
  updated: string;
  lastFetched: string;
}

export interface WebhookPayload {
  timestamp: number;
  webhookEvent: string;
  issue_event_type_name?: string;
  user: {
    displayName: string;
    emailAddress: string;
  };
  issue: {
    id: string;
    key: string;
    fields: any;
  };
  changelog?: {
    items: Array<{
      field: string;
      from: any;
      to: any;
    }>;
  };
}

export interface ContextInjectionResult {
  originalPrompt: string;
  enhancedPrompt: string;
  ticketsFound: string[];
  contextAdded: boolean;
}

export interface CacheEntry<T> {
  data: T;
  timestamp: number;
  ttl: number;
}
