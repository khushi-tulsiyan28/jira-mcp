import fetch from 'node-fetch';
import { JiraConfig, JiraTicket, JiraEpic } from './types.js';
import { logger } from './logger.js';

export class JiraClient {
  private config: JiraConfig;
  private authHeader: string;

  constructor(config: JiraConfig) {
    this.config = config;
    const auth = Buffer.from(`${config.email}:${config.apiToken}`).toString('base64');
    this.authHeader = `Basic ${auth}`;
  }

  private async makeRequest(endpoint: string, options: any = {}) {
    const url = `${this.config.baseUrl}/rest/api/3/${endpoint}`;
    
    const response = await fetch(url, {
      ...options,
      headers: {
        'Authorization': this.authHeader,
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });

    if (!response.ok) {
      const error = await response.text();
      logger.error(`Jira API error: ${response.status} - ${error}`);
      throw new Error(`Jira API error: ${response.status} - ${error}`);
    }

    return response.json();
  }

  async getTicket(ticketKey: string): Promise<JiraTicket | null> {
    try {
      logger.info(`Fetching ticket: ${ticketKey}`);
      
      const issue = await this.makeRequest(`issue/${ticketKey}`, {
        method: 'GET',
      });

      return this.transformIssueToTicket(issue);
    } catch (error) {
      logger.error(`Error fetching ticket ${ticketKey}:`, error);
      return null;
    }
  }

  async searchTickets(jql: string, maxResults: number = 50): Promise<JiraTicket[]> {
    try {
      logger.info(`Searching tickets with JQL: ${jql}`);
      
      const response = await this.makeRequest('search', {
        method: 'POST',
        body: JSON.stringify({
          jql,
          maxResults,
          fields: [
            'summary', 'description', 'status', 'assignee', 'reporter',
            'priority', 'issuetype', 'project', 'created', 'updated',
            'labels', 'components', 'fixVersions', 'customfield_10014', // Epic Link
            'customfield_10016', // Story Points
            'customfield_10020'  // Sprint
          ]
        })
      }) as any;

      return response.issues.map((issue: any) => this.transformIssueToTicket(issue));
    } catch (error) {
      logger.error('Error searching tickets:', error);
      return [];
    }
  }

  async getRecentTickets(hours: number = 24): Promise<JiraTicket[]> {
    const jql = `updated >= -${hours}h ORDER BY updated DESC`;
    return this.searchTickets(jql, 100);
  }

  async getEpic(epicKey: string): Promise<JiraEpic | null> {
    try {
      logger.info(`Fetching epic: ${epicKey}`);
      
      const epic = await this.makeRequest(`issue/${epicKey}`, {
        method: 'GET',
      }) as any;

      if (epic.fields.issuetype.name !== 'Epic') {
        logger.warn(`Issue ${epicKey} is not an epic`);
        return null;
      }

      const storiesResponse = await this.searchTickets(`"Epic Link" = ${epicKey}`);
      
      return {
        id: epic.id,
        key: epic.key,
        summary: epic.fields.summary,
        description: epic.fields.description || '',
        status: epic.fields.status.name,
        project: epic.fields.project.key,
        stories: storiesResponse.map(story => story.key),
        created: epic.fields.created,
        updated: epic.fields.updated,
        lastFetched: new Date().toISOString()
      };
    } catch (error) {
      logger.error(`Error fetching epic ${epicKey}:`, error);
      return null;
    }
  }

  async getProjectKeys(): Promise<string[]> {
    try {
      const projects = await this.makeRequest('project') as any[];
      return projects.map((project: any) => project.key);
    } catch (error) {
      logger.error('Error fetching projects:', error);
      return [];
    }
  }

  private transformIssueToTicket(issue: any): JiraTicket {
    const fields = issue.fields;
    
    return {
      id: issue.id,
      key: issue.key,
      summary: fields.summary,
      description: fields.description || '',
      status: fields.status.name,
      assignee: fields.assignee?.displayName || 'Unassigned',
      reporter: fields.reporter?.displayName || 'Unknown',
      priority: fields.priority?.name || 'None',
      issueType: fields.issuetype.name,
      project: fields.project.key,
      created: fields.created,
      updated: fields.updated,
      labels: fields.labels || [],
      components: fields.components?.map((c: any) => c.name) || [],
      fixVersions: fields.fixVersions?.map((v: any) => v.name) || [],
      epic: fields.customfield_10014 || undefined, // Epic Link
      storyPoints: fields.customfield_10016 || undefined, // Story Points
      sprint: fields.customfield_10020?.[0]?.name || undefined, // Sprint
      lastFetched: new Date().toISOString()
    };
  }

  async testConnection(): Promise<boolean> {
    try {
      await this.makeRequest('serverInfo');
      logger.info('Jira connection test successful');
      return true;
    } catch (error) {
      logger.error('Jira connection test failed:', error);
      return false;
    }
  }
}
