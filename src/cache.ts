import sqlite3 from 'sqlite3';
import { JiraTicket, JiraEpic, CacheEntry } from './types.js';
import { logger } from './logger.js';

export class TicketCache {
  private db: sqlite3.Database;
  private dbPath: string;

  constructor(dbPath: string = './jira_cache.db') {
    this.dbPath = dbPath;
    this.db = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        logger.error('Error opening database:', err);
      } else {
        logger.info(`Connected to SQLite database at ${dbPath}`);
        this.initializeTables();
      }
    });
  }

  private initializeTables(): void {
    const createTicketsTable = `
      CREATE TABLE IF NOT EXISTS tickets (
        key TEXT PRIMARY KEY,
        id TEXT NOT NULL,
        data TEXT NOT NULL,
        last_updated TEXT NOT NULL,
        last_fetched TEXT NOT NULL
      )
    `;

    const createEpicsTable = `
      CREATE TABLE IF NOT EXISTS epics (
        key TEXT PRIMARY KEY,
        id TEXT NOT NULL,
        data TEXT NOT NULL,
        last_updated TEXT NOT NULL,
        last_fetched TEXT NOT NULL
      )
    `;

    const createIndexes = `
      CREATE INDEX IF NOT EXISTS idx_tickets_updated ON tickets(last_updated);
      CREATE INDEX IF NOT EXISTS idx_epics_updated ON epics(last_updated);
    `;

    this.db.serialize(() => {
      this.db.run(createTicketsTable);
      this.db.run(createEpicsTable);
      this.db.run(createIndexes);
    });
  }

  async cacheTicket(ticket: JiraTicket): Promise<void> {
    return new Promise((resolve, reject) => {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO tickets (key, id, data, last_updated, last_fetched)
        VALUES (?, ?, ?, ?, ?)
      `);

      stmt.run([
        ticket.key,
        ticket.id,
        JSON.stringify(ticket),
        ticket.updated,
        ticket.lastFetched
      ], function(err) {
        if (err) {
          logger.error(`Error caching ticket ${ticket.key}:`, err);
          reject(err);
        } else {
          logger.debug(`Cached ticket ${ticket.key}`);
          resolve();
        }
      });

      stmt.finalize();
    });
  }

  async getTicket(ticketKey: string): Promise<JiraTicket | null> {
    return new Promise((resolve, reject) => {
      this.db.get(
        'SELECT data FROM tickets WHERE key = ?',
        [ticketKey],
        (err, row: any) => {
          if (err) {
            logger.error(`Error retrieving ticket ${ticketKey}:`, err);
            reject(err);
          } else if (row) {
            try {
              const ticket: JiraTicket = JSON.parse(row.data);
              resolve(ticket);
            } catch (parseErr) {
              logger.error(`Error parsing ticket data for ${ticketKey}:`, parseErr);
              resolve(null);
            }
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  async cacheEpic(epic: JiraEpic): Promise<void> {
    return new Promise((resolve, reject) => {
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO epics (key, id, data, last_updated, last_fetched)
        VALUES (?, ?, ?, ?, ?)
      `);

      stmt.run([
        epic.key,
        epic.id,
        JSON.stringify(epic),
        epic.updated,
        epic.lastFetched
      ], function(err) {
        if (err) {
          logger.error(`Error caching epic ${epic.key}:`, err);
          reject(err);
        } else {
          logger.debug(`Cached epic ${epic.key}`);
          resolve();
        }
      });

      stmt.finalize();
    });
  }

  async getEpic(epicKey: string): Promise<JiraEpic | null> {
    return new Promise((resolve, reject) => {
      this.db.get(
        'SELECT data FROM epics WHERE key = ?',
        [epicKey],
        (err, row: any) => {
          if (err) {
            logger.error(`Error retrieving epic ${epicKey}:`, err);
            reject(err);
          } else if (row) {
            try {
              const epic: JiraEpic = JSON.parse(row.data);
              resolve(epic);
            } catch (parseErr) {
              logger.error(`Error parsing epic data for ${epicKey}:`, parseErr);
              resolve(null);
            }
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  async getRecentTickets(hours: number = 24): Promise<JiraTicket[]> {
    return new Promise((resolve, reject) => {
      const cutoffTime = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
      
      this.db.all(
        'SELECT data FROM tickets WHERE last_updated >= ? ORDER BY last_updated DESC',
        [cutoffTime],
        (err, rows: any[]) => {
          if (err) {
            logger.error('Error retrieving recent tickets:', err);
            reject(err);
          } else {
            try {
              const tickets = rows.map(row => JSON.parse(row.data));
              resolve(tickets);
            } catch (parseErr) {
              logger.error('Error parsing recent tickets data:', parseErr);
              resolve([]);
            }
          }
        }
      );
    });
  }

  async searchTickets(query: string): Promise<JiraTicket[]> {
    return new Promise((resolve, reject) => {
      this.db.all(
        `SELECT data FROM tickets 
         WHERE data LIKE ? OR data LIKE ? OR data LIKE ?
         ORDER BY last_updated DESC
         LIMIT 50`,
        [`%${query}%`, `%${query.toUpperCase()}%`, `%${query.toLowerCase()}%`],
        (err, rows: any[]) => {
          if (err) {
            logger.error('Error searching tickets:', err);
            reject(err);
          } else {
            try {
              const tickets = rows.map(row => JSON.parse(row.data));
              resolve(tickets);
            } catch (parseErr) {
              logger.error('Error parsing search results:', parseErr);
              resolve([]);
            }
          }
        }
      );
    });
  }

  async isTicketStale(ticketKey: string, maxAgeHours: number = 1): Promise<boolean> {
    return new Promise((resolve, reject) => {
      this.db.get(
        'SELECT last_fetched FROM tickets WHERE key = ?',
        [ticketKey],
        (err, row: any) => {
          if (err) {
            reject(err);
          } else if (!row) {
            resolve(true); // Not in cache, so it's stale
          } else {
            const lastFetched = new Date(row.last_fetched);
            const cutoff = new Date(Date.now() - maxAgeHours * 60 * 60 * 1000);
            resolve(lastFetched < cutoff);
          }
        }
      );
    });
  }

  async cleanOldEntries(maxAgeHours: number = 168): Promise<void> {
    return new Promise((resolve, reject) => {
      const cutoffTime = new Date(Date.now() - maxAgeHours * 60 * 60 * 1000).toISOString();
      
      this.db.serialize(() => {
        this.db.run(
          'DELETE FROM tickets WHERE last_fetched < ?',
          [cutoffTime],
          function(err) {
            if (err) {
              logger.error('Error cleaning old tickets:', err);
            } else {
              logger.info(`Cleaned ${this.changes} old tickets from cache`);
            }
          }
        );

        this.db.run(
          'DELETE FROM epics WHERE last_fetched < ?',
          [cutoffTime],
          function(err) {
            if (err) {
              logger.error('Error cleaning old epics:', err);
              reject(err);
            } else {
              logger.info(`Cleaned ${this.changes} old epics from cache`);
              resolve();
            }
          }
        );
      });
    });
  }

  async getCacheStats(): Promise<{ tickets: number; epics: number }> {
    return new Promise((resolve, reject) => {
      this.db.serialize(() => {
        let ticketCount = 0;
        let epicCount = 0;

        this.db.get('SELECT COUNT(*) as count FROM tickets', (err, row: any) => {
          if (err) {
            reject(err);
            return;
          }
          ticketCount = row.count;

          this.db.get('SELECT COUNT(*) as count FROM epics', (err, row: any) => {
            if (err) {
              reject(err);
              return;
            }
            epicCount = row.count;
            resolve({ tickets: ticketCount, epics: epicCount });
          });
        });
      });
    });
  }

  close(): void {
    this.db.close((err) => {
      if (err) {
        logger.error('Error closing database:', err);
      } else {
        logger.info('Database connection closed');
      }
    });
  }
}
