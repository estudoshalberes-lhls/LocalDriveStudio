import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleGoogleDriveAuthRequest } from '../../../server/googleDriveOAuth.ts';

type VercelRequest = IncomingMessage & {
  query?: Record<string, string | string[] | undefined>;
};

export default async function handler(
  req: VercelRequest,
  res: ServerResponse
) {
  const rawAction = req.query?.action;
  const action = Array.isArray(rawAction) ? rawAction[0] : rawAction;
  await handleGoogleDriveAuthRequest(req, res, action);
}
