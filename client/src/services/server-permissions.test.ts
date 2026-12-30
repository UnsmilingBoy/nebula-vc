import { describe, expect, it } from 'vitest';
import { effectiveServerRole, canChangeTargetRole, canManageRolesOnServer } from './server-permissions';
import type { Server, ServerMember, User } from '@/types/models';

const mkUser = (id: string, extra: Partial<User> = {}): User => ({
  id, username: id, displayName: id, avatarUrl: '', bannerUrl: '', bio: '', pronouns: '',
  customStatus: '', accentColor: '#3A9A6C', isGuest: false, lastSeenAt: '', createdAt: '', ...extra,
});
const mkServer = (extra: Partial<Server> = {}): Server => ({
  id: 's1', name: 'Test', slug: 'test', description: '', iconUrl: '', isPublic: true, inviteCode: 'CODE1234',
  ownerId: 'creator', joined: true, memberCount: 3, createdAt: '', ...extra,
});
const mkMember = (uid: string, role: string, extra: Partial<ServerMember> = {}): ServerMember => ({
  userId: uid, username: uid, displayName: uid, avatarUrl: '', accentColor: '#fff', customStatus: '', role, joinedAt: '', ...extra,
});

describe('server role permissions', () => {
  it('makes server creator and superuser admins', () => {
    const s = mkServer();
    expect(effectiveServerRole(s, mkUser('creator'))).toBe('admin');
    expect(effectiveServerRole(s, mkUser('boss', { isSuperuser: true }))).toBe('admin');
    expect(effectiveServerRole(s, mkUser('adminUser'))).toBe('member');
    expect(effectiveServerRole(mkServer({ role: 'admin' }), mkUser('adminUser'))).toBe('admin');
    expect(effectiveServerRole(mkServer({ role: 'member' }), mkUser('memberUser'))).toBe('member');
  });

  it('protects the server creator and restricts non-superuser admins', () => {
    const s = mkServer({ role: 'admin' });
    const admin = mkUser('admin1');
    expect(canManageRolesOnServer(s, admin)).toBe(true);
    expect(canChangeTargetRole(s, admin, mkMember('creator', 'admin', { isOwner: true }))).toBe(false);
    expect(canChangeTargetRole(s, admin, mkMember('m1', 'member'))).toBe(true);
    expect(canChangeTargetRole(s, admin, mkMember('su', 'member', { isSuperuser: true }))).toBe(false);
    expect(canChangeTargetRole(mkServer({ role: 'member' }), mkUser('m2'), mkMember('m1', 'member'))).toBe(false);
    expect(canChangeTargetRole(mkServer({ role: '' }), mkUser('guest', { isGuest: true }), mkMember('m1', 'member'))).toBe(false);
    expect(canChangeTargetRole(s, mkUser('super', { isSuperuser: true }), mkMember('su', 'member', { isSuperuser: true }))).toBe(true);
  });
});
