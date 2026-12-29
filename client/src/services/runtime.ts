import { HttpNebulaClient } from './http-client';
import { MockNebulaClient } from './mock-client';
import type { NebulaClient } from './types';

let current: NebulaClient = new HttpNebulaClient();
let liveHttp = current as HttpNebulaClient;
let mockInstance: MockNebulaClient | null = null;

export function getClient(): NebulaClient {
  return current;
}

export function getLiveClient(): HttpNebulaClient {
  return liveHttp;
}

export function useLiveMode(origin?: string): HttpNebulaClient {
  if (origin !== undefined && origin !== liveHttp.getOrigin()) {
    liveHttp = new HttpNebulaClient(origin);
  }
  current = liveHttp;
  return liveHttp;
}

export function useDemoMode(asGuest = false, nickname = 'Wanderer'): MockNebulaClient {
  mockInstance = new MockNebulaClient(asGuest, nickname);
  current = mockInstance;
  return mockInstance;
}
