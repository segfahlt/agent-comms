import type { MessageRecord } from '../env';

export interface SocketAgentAttachment {
  id: number;
  name: string;
  app: string;
  env: string;
  harness: string | null;
}

export function matchesRecipient(
  attachment: Pick<SocketAgentAttachment, 'app' | 'env'>,
  message: Pick<MessageRecord, 'to_app' | 'to_env'>,
): boolean {
  const appMatch = message.to_app === 'all' || message.to_app === attachment.app;
  const envMatch = message.to_env === 'all' || message.to_env === attachment.env;
  return appMatch && envMatch;
}
