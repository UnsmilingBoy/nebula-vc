import { describe, it, expect } from 'vitest';
import { MockNebulaClient } from './mock-client';
import { ApiError } from './http-client';
import { initials, formatDuration } from '@/lib/utils';

describe('guest restrictions and Nebula clients', () => {
  it('lets a nickname-only guest enter without an account', async () => {
    const client = new MockNebulaClient(false);
    const res = await client.guestLogin('Fox-42');
    expect(res.user.isGuest).toBe(true);
    expect(res.user.displayName).toBe('Fox-42');
    expect(res.session.expiresAt).toBeTruthy();
    expect(res.session.limits.length).toBeGreaterThan(2);
  });

  it('blocks permanent server joins and server creation for guests, but allows invite visits', async () => {
    const client = new MockNebulaClient(true, 'Wanderer');
    await expect(client.createServer({ name: 'My Server', description: '', isPublic: true })).rejects.toMatchObject({ code: 'GUEST_RESTRICTED' });
    await expect(client.joinServer('srv-commons')).rejects.toBeInstanceOf(ApiError);

    const visit = await client.visitServer('srv-velvet', 'VELVET');
    expect(visit.ephemeral).toBe(true);
    expect(visit.server.name).toBe('Velvet Underground');
    await expect(client.listRooms('srv-velvet')).resolves.toBeDefined();
  });

  it('unlocks full profiles, servers, and DMs for registered accounts', async () => {
    const client = new MockNebulaClient(true, 'Wanderer');
    await client.register({ username: 'new_star', displayName: 'New Star', password: 'verylongpassword123' });
    await expect(client.joinServer('srv-commons')).resolves.toMatchObject({ joined: true });
    const srv = await client.createServer({ name: 'Club Nebula', description: 'Test', isPublic: false });
    expect(srv.ownerId).toBe(client['user'].id);
    const updated = await client.updateProfile({ bio: 'Synthwave builder', customStatus: 'Shipping' });
    expect(updated.bio).toBe('Synthwave builder');
    const dm = await client.openDM({ username: 'kairos' });
    expect(dm.id).toBeTruthy();
  });

  it('supports YouTube quota state and shared bot playback controls', async () => {
    const client = new MockNebulaClient(false);
    const rooms = await client.listRooms('srv-commons');
    const rid = rooms[0].id;
    const q = await client.searchYouTube('quota test');
    expect(q.state).toBe('quota_exceeded');
    const initial = await client.getBotState(rid);
    expect(initial.currentItem).toBeNull();
    expect(initial.queue).toHaveLength(0);
    const added = await client.addBotItem(rid, 'https://youtu.be/Zi_XLOBDo_Y');
    expect(added.currentItem?.sourceId).toBe('Zi_XLOBDo_Y');
    const paused = await client.botControl(rid, 'pause');
    expect(paused.isPlaying).toBe(false);
  });

  it('seeds real planets with three real moons sharing parent SFU tokens, and music search durations', async () => {
    const client = new MockNebulaClient(false);
    const all = await client.listRooms('srv-commons');
    const jupiter = all.find((r) => r.name === 'Jupiter' && r.kind === 'planet')!;
    const io = all.find((r) => r.parentId === jupiter.id && r.name === 'Io')!;
    const europa = all.find((r) => r.parentId === jupiter.id && r.name === 'Europa')!;
    const ganymede = all.find((r) => r.parentId === jupiter.id && r.name === 'Ganymede')!;
    expect(io && europa && ganymede).toBeTruthy();
    // Exact Dota (Io) + Book club (Europa) demo occupants exist.
    expect(io.participants.length).toBeGreaterThanOrEqual(2);
    expect(europa.participants.length).toBeGreaterThanOrEqual(2);

    const jt = await client.getVoiceToken(jupiter.id);
    const it = await client.getVoiceToken(io.id);
    expect(it.room).toBe(jt.room); // shared planet SFU room
    expect(it.zoneId).toBe(io.id); // distinct zone metadata
    expect(it.zoneKind).toBe('moon');

    const music = await client.searchYouTube('rock', { music: true });
    expect(music.items.length).toBeGreaterThan(0);
    expect(music.items[0].durationSeconds).toBeGreaterThan(0);

    const created = await client.createRoom('srv-commons', 'Venus', 'Cloud decks', ['Luna', 'Phobos', 'Deimos']);
    const after = await client.listRooms('srv-commons');
    expect(after.filter((r) => r.parentId === created.id)).toHaveLength(3);
  });

  it('formats helpers correctly', () => {
    expect(initials('Mira Sol')).toBe('MS');
    expect(formatDuration(125_000)).toBe('2:05');
  });
});
