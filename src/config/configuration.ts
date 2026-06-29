/**
 * Single place that turns validated env vars into a structured, typed config
 * object. Everything else reads `config.get('kafka.brokers')` etc. via
 * ConfigService — no module parses process.env directly anymore, so there's one
 * source of truth and no duplicated `?? 'default'` scattered across modules.
 */
export interface AppConfig {
  port: number;
  database: {
    host: string;
    port: number;
    username: string;
    password: string;
    name: string;
  };
  kafka: {
    brokers: string[];
  };
}

export default (): AppConfig => ({
  port: parseInt(process.env.PORT as string, 10),
  database: {
    host: process.env.DB_HOST as string,
    port: parseInt(process.env.DB_PORT as string, 10),
    username: process.env.DB_USER as string,
    password: process.env.DB_PASSWORD as string,
    name: process.env.DB_NAME as string,
  },
  kafka: {
    // Comma-separated list -> array, trimmed. Parsed in exactly one place.
    brokers: (process.env.KAFKA_BROKERS as string)
      .split(',')
      .map((b) => b.trim())
      .filter(Boolean),
  },
});
