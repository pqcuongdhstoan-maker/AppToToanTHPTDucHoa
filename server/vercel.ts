import type { Express } from 'express';
import type { IncomingMessage, ServerResponse } from 'http';
import { createApiApp } from '../server.ts';

let appPromise: Promise<Express> | null = null;

function getApp(): Promise<Express> {
  if (!appPromise) {
    appPromise = createApiApp().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const app = await getApp();
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      res.off('finish', onDone);
      res.off('close', onDone);
    };
    const onDone = () => {
      cleanup();
      resolve();
    };
    res.once('finish', onDone);
    res.once('close', onDone);
    try {
      // Omit the 3rd `next` argument so Express invokes its built-in error/404 finalhandler.
      app(req as never, res as never);
    } catch (err) {
      cleanup();
      reject(err);
    }
  });
}
