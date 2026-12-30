import { neon } from '@neondatabase/serverless';

let client: any = null;

/**
 * The serverless driver's tagged-template return type is a union that TypeScript
 * cannot index; at runtime it is always an array of plain row objects, so the
 * client is typed loosely here and rows are read as records at each call site.
 */
export function db() {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    client = neon(url);
  }
  return client;
}
