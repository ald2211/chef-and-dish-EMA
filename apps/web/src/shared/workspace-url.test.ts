import { describe, expect, it } from 'vitest';
import { getPublicWorkspaceUrl } from './workspace-url.js';

describe('getPublicWorkspaceUrl', () => {
  it('uses the configured workspace origin and strips page-specific URL parts', () => {
    expect(getPublicWorkspaceUrl('http://localhost:5173', ' https://workspace.example.com/events?view=open#details '))
      .toBe('https://workspace.example.com/');
  });

  it('falls back to the current public HTTPS origin when the setting is blank', () => {
    expect(getPublicWorkspaceUrl('https://app.example.com', ' ')).toBe('https://app.example.com/');
    expect(getPublicWorkspaceUrl('http://localhost:5173', '')).toBeNull();
  });

  it.each([
    'invalid',
    'http://workspace.example.com',
    'https://localhost:5173',
    'https://app.localhost',
    'https://workspace.local',
    'https://127.0.0.1',
    'https://user:pass@workspace.example.com'
  ])('rejects an unusable configured URL (%s)', (configured) => {
    expect(getPublicWorkspaceUrl('https://app.example.com', configured)).toBeNull();
  });
});
