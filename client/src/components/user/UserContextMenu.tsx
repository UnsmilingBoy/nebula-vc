import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Volume2, VolumeX, MessageCircle, UserPlus, UserMinus, User, Copy, Hash, Orbit, Shield, ShieldCheck, RotateCcw } from 'lucide-react';
import { canChangeTargetRole, canManageRolesOnServer } from '@/services/server-permissions';
import { useStore } from '@/store/useStore';
import { getClient } from '@/services/runtime';
import { Avatar } from '@/components/ui/avatar';
import { Tip } from '@/components/ui/tooltip';
import { cn, uiScale, appViewport } from '@/lib/utils';
import type { User as ModelUser } from '@/types/models';

export function openUserMenuAt(x: number, y: number, u: { userId: string; username?: string; displayName: string; avatarUrl?: string; accentColor?: string; isGuest?: boolean; roomId?: string }) {
  useStore.getState().openUserMenu(x, y, {
    userId: u.userId,
    username: u.username || u.displayName.toLowerCase().replace(/\s+/g, '.'),
    displayName: u.displayName,
    avatarUrl: u.avatarUrl || '',
    accentColor: u.accentColor || '#3A9A6C',
    isGuest: Boolean(u.isGuest),
    roomId: u.roomId,
  });
}

export function userMenuTriggerProps(u: { userId: string; username?: string; displayName: string; avatarUrl?: string; accentColor?: string; isGuest?: boolean; roomId?: string }) {
  return {
    'data-user-menu-trigger': 'true',
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      openUserMenuAt(e.clientX, e.clientY, u);
    },
  };
}

type ActiveMenu = NonNullable<ReturnType<typeof useStore.getState>['userMenu']>;

export function UserContextMenuHost() {
  const menu = useStore((s) => s.userMenu);
  return createPortal(
    <AnimatePresence>
      {menu && <ContextMenuCard key="user-context-menu" menu={menu} />}
    </AnimatePresence>,
    document.body,
  );
}

function ContextMenuCard({ menu }: { menu: ActiveMenu }) {
  const closeUserMenu = useStore((s) => s.closeUserMenu);
  const me = useStore((s) => s.user);
  const rooms = useStore((s) => s.rooms);
  const friends = useStore((s) => s.friends);
  const prefs = useStore((s) => s.userAudioPrefs[menu.user.userId]);
  const setUserVolume = useStore((s) => s.setUserVolume);
  const toggleUserMute = useStore((s) => s.toggleUserMute);
  const addFriend = useStore((s) => s.addFriend);
  const removeFriend = useStore((s) => s.removeFriend);
  const openDMWithUser = useStore((s) => s.openDMWithUser);
  const openProfile = useStore((s) => s.openProfile);
  const joinRoom = useStore((s) => s.joinRoom);
  const showToast = useStore((s) => s.showToast);
  const activeServer = useStore((s) => s.servers.find((sv) => sv.id === s.activeServerId));
  const targetMember = useStore((s) => s.members.find((m) => m.userId === menu.user.userId));
  const setMemberRole = useStore((s) => s.setMemberRole);
  const assignRole = useStore((s) => s.assignRole);
  const canRolesHere = activeServer ? canManageRolesOnServer(activeServer, me) : false;
  const canEditTarget = Boolean(activeServer && targetMember && canChangeTargetRole(activeServer, me, targetMember));

  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: menu.x, y: menu.y });
  const isSelf = menu.user.userId === me?.id;
  const isFriend = friends.some((f) => f.id === menu.user.userId);
  const volume = prefs?.volume ?? 1;
  const muted = Boolean(prefs?.muted);
  const zoneRoom = menu.user.roomId ? rooms.find((r) => r.id === menu.user.roomId) : undefined;
  const showRoleActions = Boolean(!isSelf && activeServer && !menu.user.isGuest && !targetMember?.isOwner && (canEditTarget || (canRolesHere && me?.isSuperuser)));

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The menu sits inside the zoomed page: convert screen pixels to app layout pixels.
    const scale = uiScale();
    const { width: vw, height: vh } = appViewport();
    const rect = el.getBoundingClientRect();
    const width = rect.width / scale;
    const height = rect.height / scale;
    const x = Math.max(8, Math.min(menu.x / scale, vw - width - 10));
    const y = Math.max(48, Math.min(menu.y / scale, vh - height - 10));
    setPos({ x, y });
  }, [menu.x, menu.y]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeUserMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeUserMenu(); }
    };
    const onBlur = () => closeUserMenu();
    const onScroll = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      closeUserMenu();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [closeUserMenu]);

  const copyText = (text: string, label: string) => {
    if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).catch(() => {});
    showToast(`${label} copied`, 'success');
    closeUserMenu();
  };

  const openProfileView = () => {
    closeUserMenu();
    const fallback: ModelUser = {
      id: menu.user.userId, username: menu.user.username, displayName: menu.user.displayName,
      avatarUrl: menu.user.avatarUrl, bannerUrl: '', bio: '', pronouns: '', customStatus: '',
      accentColor: menu.user.accentColor, isGuest: Boolean(menu.user.isGuest),
      lastSeenAt: new Date().toISOString(), createdAt: new Date().toISOString(),
    };
    getClient().getUser(menu.user.userId).then(openProfile).catch(() => openProfile(fallback));
  };

  return (
    <motion.div
      ref={ref}
      data-context-menu-panel="true"
      initial={{ opacity: 0, scale: 0.96, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97, y: -4 }}
      transition={{ duration: 0.14, ease: 'easeOut' }}
      style={{ left: pos.x, top: pos.y }}
      className="glass fixed z-[95] w-[268px] rounded-2xl border border-white/10 bg-[#151815]/95 p-1.5 text-ink shadow-[0_20px_60px_rgba(0,0,0,0.6)] backdrop-blur-2xl"
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
      role="menu"
      aria-label={`Options for ${menu.user.displayName}`}
      data-testid="user-context-menu"
    >
      <div className="flex items-center gap-2.5 rounded-xl bg-white/[0.03] px-2.5 py-2.5">
        <Avatar name={menu.user.displayName} avatarUrl={menu.user.avatarUrl} accentColor={menu.user.accentColor} size="md" isGuest={menu.user.isGuest} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-ink">{menu.user.displayName}</p>
          <p className="truncate text-[11px] text-muted">@{menu.user.username}</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {targetMember?.isOwner && <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[9px] font-medium text-ink">Creator</span>}
            {isFriend && <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[9px] font-medium text-accent">Friend</span>}
            {menu.user.isGuest && <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-200">Guest</span>}
            {targetMember?.role === 'admin' && !targetMember.isOwner && <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[9px] font-medium text-accent">Admin</span>}
            {targetMember && targetMember.role !== 'admin' && !targetMember.isOwner && <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] text-muted">Member</span>}
            {muted && !isSelf && <span className="rounded bg-danger/15 px-1.5 py-0.5 text-[9px] font-medium text-danger">Muted locally</span>}
          </div>
        </div>
      </div>

      {!isSelf && (
        <>
          <div className="mx-1 my-1.5 h-px bg-white/[0.06]" />
          <div className="rounded-xl bg-white/[0.025] p-2">
            <div className="flex items-center justify-between px-0.5 pb-1.5 text-[10px] font-medium text-muted">
              <Tip content="Only changes what you hear on this device.">
                <span className="cursor-help">Volume</span>
              </Tip>
              <span className={cn('tabular-nums', volume !== 1 && 'font-semibold text-accent')}>{Math.round(volume * 100)}%</span>
            </div>
            <div className="flex items-center gap-2">
              <Tip content={volume === 1 ? 'Volume is at 100%' : 'Reset volume to 100%'} wrapTrigger>
                <button
                  onClick={() => setUserVolume(menu.user.userId, 1)}
                  disabled={Math.abs(volume - 1) < 0.001}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-white/5 hover:text-ink disabled:opacity-40"
                  aria-label="Reset user volume"
                >
                  {volume === 1 ? <Volume2 className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
                </button>
              </Tip>
              <input
                type="range" min={0} max={2} step={0.05} value={volume}
                onChange={(e) => setUserVolume(menu.user.userId, Number(e.target.value))}
                className="h-1.5 flex-1 cursor-pointer"
                aria-label={`Volume for ${menu.user.displayName}`}
                data-testid="user-volume-slider"
              />
            </div>
            <button
              onClick={() => toggleUserMute(menu.user.userId)}
              className={cn('mt-1.5 flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium transition-colors', muted ? 'bg-danger/12 text-danger hover:bg-danger/20' : 'text-ink/90 hover:bg-white/[0.06]')}
              data-testid="user-mute-toggle"
            >
              <span className="flex items-center gap-1.5"><VolumeX className="h-3.5 w-3.5" /> {muted ? 'Unmute locally' : 'Mute locally'}</span>
            </button>
          </div>

          <div className="mt-1 space-y-0.5">
            <MenuItem icon={MessageCircle} label="Message" onClick={() => void openDMWithUser(menu.user.userId, menu.user.username)} testId="user-menu-message" />
            {isFriend ? (
              <MenuItem icon={UserMinus} label="Remove friend" tone="danger" onClick={() => { closeUserMenu(); void removeFriend(menu.user.userId); }} testId="user-menu-remove-friend" />
            ) : (
              <MenuItem icon={UserPlus} label="Add friend" accent onClick={() => { closeUserMenu(); void addFriend(menu.user.userId); }} testId="user-menu-add-friend" />
            )}
            {zoneRoom && zoneRoom.id !== useStore.getState().activeRoomId && (
              <MenuItem icon={Orbit} label={`Go to ${zoneRoom.parentId ? `${zoneRoom.name}` : `${zoneRoom.name} surface`}`} onClick={() => { closeUserMenu(); void joinRoom(zoneRoom.id); }} />
            )}
            <MenuItem icon={User} label="View profile" onClick={openProfileView} />
          </div>

          {activeServer && (showRoleActions || (canRolesHere && !menu.user.isGuest)) && (
            <>
              <div className="mx-1 my-1.5 h-px bg-white/[0.06]" />
              <div className="space-y-0.5 px-1 pb-1 pt-1">
                {targetMember && targetMember.role !== 'admin' && canEditTarget && (
                  <MenuItem icon={ShieldCheck} accent label="Promote to Admin" testId="user-menu-make-admin" onClick={() => { closeUserMenu(); void setMemberRole(activeServer.id, menu.user.userId, 'admin'); }} />
                )}
                {targetMember?.role === 'admin' && canEditTarget && (
                  <MenuItem icon={Shield} label="Demote to Member" testId="user-menu-make-member" onClick={() => { closeUserMenu(); void setMemberRole(activeServer.id, menu.user.userId, 'member'); }} />
                )}
                {!targetMember && canRolesHere && me?.isSuperuser && (
                  <>
                    <MenuItem icon={ShieldCheck} accent label="Give Admin on this server" testId="user-menu-grant-admin" onClick={() => { closeUserMenu(); void assignRole(activeServer.id, menu.user.username, 'admin'); }} />
                    <MenuItem icon={Shield} label="Give Member on this server" testId="user-menu-grant-member" onClick={() => { closeUserMenu(); void assignRole(activeServer.id, menu.user.username, 'member'); }} />
                  </>
                )}
                {canRolesHere && (
                  <MenuItem icon={Shield} label="Server roles page" onClick={() => { closeUserMenu(); useStore.getState().openServerSettings('roles'); }} testId="user-menu-open-roles" />
                )}
              </div>
            </>
          )}
        </>
      )}

      {isSelf && <MenuItem icon={User} label="View profile" onClick={openProfileView} />}

      <div className="mx-1 my-1.5 h-px bg-white/[0.06]" />
      <div className="space-y-0.5">
        <MenuItem icon={Copy} label={`Copy username (@${menu.user.username})`} onClick={() => copyText(`@${menu.user.username}`, 'Username')} />
        <MenuItem icon={Hash} label="Copy user ID" onClick={() => copyText(menu.user.userId, 'User ID')} />
      </div>
    </motion.div>
  );
}

function MenuItem({ icon: Icon, label, onClick, accent, tone, testId, disabled }: {
  icon: typeof User; label: string; onClick: () => void; accent?: boolean; tone?: 'danger'; testId?: string; disabled?: boolean;
}) {
  return (
    <button
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        'flex min-h-[34px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        tone === 'danger' ? 'text-danger hover:bg-danger/12' : accent ? 'text-accent hover:bg-accent/12' : 'text-ink/90 hover:bg-white/[0.07]',
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0 opacity-85" />
      <span className="truncate">{label}</span>
    </button>
  );
}
