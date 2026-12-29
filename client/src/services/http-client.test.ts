import { describe, expect, it } from 'vitest';
import { normalizeServerOrigin } from './http-client';

describe('normalizeServerOrigin', () => {
  it('adds https to bare domains and strips trailing slash', () => {
    expect(normalizeServerOrigin('nebula.example.com/')).toBe('https://nebula.example.com');
  });
  it('strips pasted /api/v1 and /health suffixes', () => {
    expect(normalizeServerOrigin('https://nebula.example.com/api/v1')).toBe('https://nebula.example.com');
    expect(normalizeServerOrigin('http://192.168.1.50:8080/health')).toBe('http://192.168.1.50:8080');
  });
  it('keeps explicit http and port for LAN testing', () => {
    expect(normalizeServerOrigin('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
  });
  it('rejects empty or invalid input', () => {
    expect(normalizeServerOrigin('   ')).toBe('');
    expect(() => normalizeServerOrigin('http://')).toThrow();
  });
});
