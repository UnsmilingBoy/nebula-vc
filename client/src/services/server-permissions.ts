import type { Server, ServerMember, User } from '@/types/models';

export type EffectiveRole = 'admin' | 'member' | 'none';

export function effectiveServerRole(server: Server | undefined, user: User | null | undefined): EffectiveRole {
  if (!server || !user) return 'none';
  if (user.isSuperuser || server.ownerId === user.id || server.role === 'admin' || server.role === 'owner') return 'admin';
  if (server.role === 'member' || server.joined) return 'member';
  return 'none';
}

export function canManageServer(server: Server | undefined, user: User | null | undefined): boolean {
  return effectiveServerRole(server, user) === 'admin';
}

export function canManageRolesOnServer(server: Server | undefined, user: User | null | undefined): boolean {
  if (!server || !user || user.isGuest) return false;
  return canManageServer(server, user);
}

export function canChangeTargetRole(server: Server | undefined, me: User | null | undefined, target: ServerMember): boolean {
  if (!canManageRolesOnServer(server, me)) return false;
  // Server creator is permanently an admin of their server.
  if (target.isOwner || target.userId === server?.ownerId) return false;
  // Guests are temporary visitors and cannot hold or receive server roles.
  if (target.role === 'guest' || target.isGuest) return false;
  if (target.isSuperuser && !me?.isSuperuser) return false;
  return true;
}

export function canKickTarget(server: Server | undefined, me: User | null | undefined, target: ServerMember): boolean {
  if (!canChangeTargetRole(server, me, target)) return false;
  return true;
}
